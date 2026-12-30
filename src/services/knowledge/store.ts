import { db } from '@/services/storage/db';
import { uid } from '@/lib/utils';
import type { BrandKnowledge, KnowledgeSource, KnowledgeVersion, Language } from '@/types/models';
import { hashOf, priorityForSource, sourceOf, statusOf, TRAINING_PREFIX, type Channel } from './rows';

/** Storage per project. Only relevant passages reach the AI, so this protects the disk and speed, not the prompt. */
export const TRAINING_LIMIT = 1_000_000;
/** One entry is one subject; a longer text belongs in a document import, which splits it. */
export const ENTRY_LIMIT = 20_000;

export interface Lesson {
  title: string;
  content: string;
  sourceType?: KnowledgeSource;
  sourceUrl?: string;
  category?: string;
}
export interface Destination {
  productId?: string;
  channel?: Channel;
  category?: string;
  language?: Language;
  expiresAt?: number;
}
export type KnowledgePatch = Partial<Pick<BrandKnowledge, 'title' | 'content' | 'productId' | 'channel' | 'category' | 'expiresAt' | 'approvalStatus' | 'sourceUrl' | 'verifiedAt'>>;

export const usedCharacters = (rows: Pick<BrandKnowledge, 'title' | 'content'>[]) => rows.reduce((n, k) => n + k.title.length + k.content.length, 0);

/** Where a text counts as already saved: the same project-level text also covers every product. */
const copyOf = (hash: string, dest: Pick<BrandKnowledge, 'productId' | 'channel'>) => (k: BrandKnowledge) =>
  hashOf(k) === hash && k.channel === dest.channel && (!k.productId || k.productId === dest.productId);

const TX = [db.brands, db.knowledge, db.products, db.knowledgeVersions, db.embeddings];
const ofProject = (brandId: string) => db.knowledge.where('brandId').equals(brandId).toArray();
const dropVectors = (id: string) => db.embeddings.where('id').startsWith(`knowledge:${id}#`).delete();

async function checkProduct(brandId: string, productId?: string) {
  if (productId && (await db.products.get(productId))?.brandId !== brandId) throw new Error('brand');
}

/** Saves what the user approved. All or nothing; texts that are already there are skipped. */
export async function approveKnowledge(brandId: string, lessons: Lesson[], dest: Destination = {}): Promise<{ saved: number; duplicates: number }> {
  return db.transaction('rw', TX, async () => {
    if (!(await db.brands.get(brandId))) throw new Error('brand');
    await checkProduct(brandId, dest.productId);
    const existing = await ofProject(brandId);
    // One pass over the stored rows: hashing them again for each new lesson would be slow with a full library.
    const seen = new Set(existing.filter((k) => k.channel === dest.channel && (!k.productId || k.productId === dest.productId)).map(hashOf));
    let length = usedCharacters(existing);
    let duplicates = 0;
    const now = Date.now();
    const rows: BrandKnowledge[] = [];
    for (const lesson of lessons) {
      const title = lesson.title.trim();
      const content = lesson.content.trim();
      if (!title || !content) continue;
      const contentHash = hashOf({ title, content });
      if (seen.has(contentHash)) { duplicates++; continue; }
      seen.add(contentHash);
      length += title.length + content.length;
      if (length > TRAINING_LIMIT) throw new Error('capacity');
      if (content.length > ENTRY_LIMIT) throw new Error('entry-capacity');
      const sourceType = lesson.sourceType ?? 'manual';
      const category = dest.category?.trim() || lesson.category;
      rows.push({
        id: TRAINING_PREFIX + uid(), brandId, title, content, createdAt: now, updatedAt: now, verifiedAt: now, version: 1,
        sourceType, sourcePriority: priorityForSource(sourceType), approvalStatus: 'approved', contentHash,
        ...(dest.productId ? { productId: dest.productId } : {}), ...(dest.channel ? { channel: dest.channel } : {}),
        ...(dest.language ? { language: dest.language } : {}), ...(dest.expiresAt ? { expiresAt: dest.expiresAt } : {}),
        ...(category ? { category } : {}), ...(lesson.sourceUrl ? { sourceUrl: lesson.sourceUrl } : {}),
      });
    }
    await db.knowledge.bulkAdd(rows);
    return { saved: rows.length, duplicates };
  });
}

async function owned(brandId: string, id: string): Promise<BrandKnowledge> {
  const row = await db.knowledge.get(id);
  if (row?.brandId !== brandId) throw new Error('brand');
  return row;
}

/** Changes one entry. The previous text stays in the version history. An undefined field in the patch clears it. */
export async function reviseKnowledge(brandId: string, id: string, patch: KnowledgePatch): Promise<void> {
  await db.transaction('rw', TX, async () => {
    const current = await owned(brandId, id);
    const next = { ...current, ...patch, title: (patch.title ?? current.title).trim(), content: (patch.content ?? current.content).trim() };
    if (!next.title || !next.content) throw new Error('empty');
    if (next.content.length > ENTRY_LIMIT && next.content.length > current.content.length) throw new Error('entry-capacity');
    await checkProduct(brandId, next.productId);
    const others = (await ofProject(brandId)).filter((k) => k.id !== id);
    if (usedCharacters([...others, next]) > TRAINING_LIMIT && usedCharacters([next]) > usedCharacters([current])) throw new Error('capacity');
    const contentHash = hashOf(next);
    const moved = next.productId !== current.productId || next.channel !== current.channel;
    const edited = next.title !== current.title || next.content !== current.content;
    if ((edited || moved) && others.some(copyOf(contentHash, next))) throw new Error('duplicate');
    const now = Date.now();
    const version = current.version ?? 1;
    if (edited) {
      await db.knowledgeVersions.add({ id: uid(), knowledgeId: id, brandId, version, title: current.title, content: current.content, at: current.updatedAt ?? current.createdAt });
      await dropVectors(id);
    }
    await db.knowledge.update(id, {
      ...patch, title: next.title, content: next.content, contentHash, updatedAt: now,
      ...(edited ? { version: version + 1, verifiedAt: now } : patch.approvalStatus === 'approved' ? { verifiedAt: now } : {}),
    });
  });
}

/** Older texts of one entry, newest first. */
export async function knowledgeHistory(brandId: string, id: string): Promise<KnowledgeVersion[]> {
  const rows = await db.knowledgeVersions.where('knowledgeId').equals(id).toArray();
  return rows.filter((v) => v.brandId === brandId).sort((a, b) => b.version - a.version);
}

/** Brings an older text back as a new version, so the rollback itself can be undone. */
export async function rollbackKnowledge(brandId: string, id: string, versionId: string): Promise<void> {
  const v = await db.knowledgeVersions.get(versionId);
  if (v?.brandId !== brandId || v.knowledgeId !== id) throw new Error('brand');
  await reviseKnowledge(brandId, id, { title: v.title, content: v.content });
}

export async function deleteKnowledge(brandId: string, ids: string[]): Promise<void> {
  await db.transaction('rw', TX, async () => {
    for (const id of ids) {
      await owned(brandId, id);
      await dropVectors(id);
      await db.knowledgeVersions.where('knowledgeId').equals(id).delete();
    }
    await db.knowledge.bulkDelete(ids);
  });
}

/** Status, category or product for many entries. Entries that would become a copy of another one are left alone and counted. */
export async function updateMany(
  brandId: string, ids: string[], patch: Pick<KnowledgePatch, 'approvalStatus' | 'category' | 'productId'>,
): Promise<{ updated: number; duplicates: number }> {
  return db.transaction('rw', TX, async () => {
    await checkProduct(brandId, patch.productId);
    const all = await ofProject(brandId);
    const byId = new Map(all.map((k) => [k.id, k]));
    const key = (k: BrandKnowledge) => JSON.stringify([hashOf(k), k.productId, k.channel]);
    const taken = 'productId' in patch ? new Map(all.map((k) => [key(k), k.id])) : undefined;
    const now = Date.now();
    let updated = 0;
    let duplicates = 0;
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) throw new Error('brand');
      const target = key({ ...row, ...patch });
      const holder = taken?.get(target);
      if (holder && holder !== id) { duplicates++; continue; }
      taken?.set(target, id);
      await db.knowledge.update(id, { ...patch, updatedAt: now, ...(patch.approvalStatus === 'approved' ? { verifiedAt: now } : {}) });
      updated++;
    }
    return { updated, duplicates };
  });
}

export interface KnowledgeFilter { text?: string; status?: 'approved' | 'pending' | 'rejected' | 'expired'; source?: KnowledgeSource; productId?: string }

/** productId '' = project level only. */
export function filterKnowledge(rows: BrandKnowledge[], f: KnowledgeFilter, now = Date.now()): BrandKnowledge[] {
  const text = f.text?.trim().toLowerCase();
  return rows.filter((k) => {
    const expired = k.expiresAt != null && k.expiresAt <= now;
    return (!f.status || (f.status === 'expired' ? expired : statusOf(k) === f.status && !(expired && f.status === 'approved')))
      && (!f.source || sourceOf(k) === f.source)
      && (f.productId === undefined || (k.productId ?? '') === f.productId)
      && (!text || `${k.title} ${k.content} ${k.category ?? ''} ${k.sourceUrl ?? ''}`.toLowerCase().includes(text));
  });
}
