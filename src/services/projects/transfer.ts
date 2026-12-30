import { z } from 'zod';
import { db } from '@/services/storage/db';
import { fromDataUrl, toDataUrl } from '@/services/storage/exportImport';
import { DEFAULT_SETTINGS, getSettings, removeProjectSettings, updateSettings, type DeepPartial } from '@/services/storage/settings';
import { uid } from '@/lib/utils';
import { PROJECT_KEYS, type Brand, type MediaItem, type Settings } from '@/types/models';
import { migrateToProjects } from './migrate';
import { freshId, projectSettings, refuseWhilePublishing } from './projects';
import { ProjectError } from './validate';

// Queue, logs, AI usage, agent runs and embeddings stay out: they describe this device, and usage counts towards limits.
const TABLES = ['products', 'knowledge', 'knowledgeVersions', 'accounts', 'groups', 'topics', 'media', 'researchSources', 'topicCandidates', 'ideas', 'campaigns', 'posts'] as const;
type TransferTable = (typeof TABLES)[number];
type Row = Record<string, unknown> & { id: string };

const text = z.string();
const time = z.number().finite();
const ids = z.array(z.string());
const platform = z.enum(['threads', 'facebook', 'fbgroup', 'instagram']);
const base = { id: z.string().min(1), brandId: z.string().optional() };
const link = text.refine((v) => !/^\s*(javascript|data|vbscript|file):/i.test(v), 'unsafe link').optional();
const logo = text.regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i).optional();
const rows = <T extends z.ZodRawShape>(shape: T) =>
  z.array(z.object({ ...base, ...shape }).passthrough()).default([]).refine((l) => new Set(l.map((r) => r.id)).size === l.length, 'duplicate id');

const schema = z.object({
  kind: z.literal('socialpilot-project'),
  version: z.literal(1),
  exportedAt: time.optional(),
  project: z.object({
    id: z.string().min(1), name: text.trim().min(1).max(200), website: link, affiliateUrl: link, logo,
    industry: text.default(''), description: text.default(''), products: text.default(''), features: text.default(''), pricing: text.default(''),
    audience: text.default(''), voice: text.default(''), strategy: text.default(''), cta: text.default(''), prohibitedClaims: text.default(''),
    createdAt: time, updatedAt: time,
  }).passthrough(),
  products: rows({
    name: text.min(1), type: text, active: z.boolean(), priority: time, weight: time.nonnegative(), mediaIds: ids.optional(), keywords: ids.optional(),
    logo, website: link, landingPage: link, signupUrl: link, purchaseUrl: link, createdAt: time, updatedAt: time,
  }),
  knowledge: rows({ title: text, content: text, createdAt: time, productId: text.optional(), sourceUrl: link }),
  knowledgeVersions: rows({ knowledgeId: text, version: time, title: text, content: text, at: time }),
  accounts: rows({ platform, name: text, profileUrl: link }),
  groups: rows({ name: text, url: link, rules: text.default(''), enabled: z.boolean() }),
  topics: rows({ name: text, enabled: z.boolean(), uses: time, createdAt: time }),
  media: rows({ name: text, type: text, size: time, tags: ids, usedCount: time, createdAt: time, productId: text.optional(), data: text.regex(/^data:/).optional() }),
  researchSources: rows({ kind: text, title: text, url: link, excerpt: text, fetchedAt: time }),
  topicCandidates: rows({ title: text, sourceIds: ids, productId: text.optional(), platforms: z.array(platform), status: text, score: time, createdAt: time }),
  ideas: rows({ title: text, body: text, kind: text, createdAt: time, productId: text.optional(), topicId: text.optional() }),
  campaigns: rows({ name: text, productIds: ids, startAt: time, endAt: time, active: z.boolean() }),
  posts: rows({
    platform, text, accountId: text.default(''), mediaIds: ids.default([]), createdAt: time, updatedAt: time, fingerprint: text, url: link,
    groupId: text.optional(), groupsTried: ids.optional(), productId: text.optional(), topicId: text.optional(),
    status: z.enum(['draft', 'scheduled', 'processing', 'verifying', 'published', 'failed', 'cancelled']),
  }),
  settings: z.record(z.unknown()).default({}),
});

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Same types as the defaults: a damaged file must not be able to break the settings. */
function fits(v: unknown, d: unknown): boolean {
  if (v === undefined || d === undefined) return true;
  if (Array.isArray(d)) return Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (isRecord(d)) return isRecord(v) && Object.entries(v).every(([k, x]) => fits(x, d[k]));
  return typeof v === typeof d;
}

/** One project as a JSON file: only its own rows, with the media files. Never API keys. */
export async function exportProject(id: string): Promise<Blob> {
  await migrateToProjects();
  const settings = projectSettings(await getSettings(id));
  const out: Record<string, unknown> = { kind: 'socialpilot-project', version: 1, exportedAt: Date.now(), settings };
  const { project, data } = await db.transaction('r', [db.brands, ...TABLES.map((t) => db.table(t))], async () => {
    const data: Record<string, Row[]> = {};
    for (const t of TABLES) data[t] = await db.table(t).where('brandId').equals(id).toArray();
    return { project: await db.brands.get(id), data };
  });
  if (!project) throw new ProjectError('missing', 'Project tidak ditemukan');
  Object.assign(out, data, { project });
  const media: unknown[] = [];
  for (const m of data.media as unknown as MediaItem[]) {
    const { blob, ...meta } = m;
    media.push({ ...meta, data: blob ? await toDataUrl(blob) : undefined });
  }
  out.media = media;
  return new Blob([JSON.stringify(out)], { type: 'application/json' });
}

export interface ImportProjectResult {
  project: Brand;
  counts: Record<TransferTable, number>;
}

/**
 * Validates the whole file first, then writes everything or nothing. 'new': a separate project with new ids.
 * 'replace': overwrites the project with the same id. Rows of other projects are never touched, waiting posts become
 * drafts and Autopilot is off, so an import can never publish anything by itself.
 */
export async function importProject(file: Blob, opts: { as: 'new' | 'replace' }): Promise<ImportProjectResult> {
  let parsed: z.infer<typeof schema>;
  try {
    parsed = schema.parse(JSON.parse(await new Response(file).text()));
  } catch {
    throw new ProjectError('file', 'File ini bukan ekspor project SocialPilot yang utuh');
  }
  const oldId = parsed.project.id;
  if (TABLES.some((t) => parsed[t].some((r) => r.brandId && r.brandId !== oldId))) {
    throw new ProjectError('file', 'File berisi data project lain sehingga tidak dapat diimpor');
  }
  const incoming = Object.fromEntries(PROJECT_KEYS.filter((k) => k in parsed.settings).map((k) => [k, parsed.settings[k]]));
  if (!fits(incoming, DEFAULT_SETTINGS)) throw new ProjectError('file', 'Pengaturan di dalam file rusak');
  const blobs = new Map<string, Blob>();
  for (const m of parsed.media) {
    try {
      if (m.data) blobs.set(m.id, await fromDataUrl(m.data));
    } catch {
      throw new ProjectError('file', `Berkas media "${m.name}" di dalam file rusak`);
    }
  }

  await migrateToProjects();
  const replace = opts.as === 'replace';
  const id = replace ? oldId : uid();
  const existing = await db.brands.get(id);
  if (replace && !existing) throw new ProjectError('missing', 'Project di dalam file belum ada di perangkat ini. Impor sebagai project baru');

  // Ids are chosen before the settings are written because the strategy points to a product.
  const maps = new Map<TransferTable, Map<string, string>>();
  const local = new Map<string, Row>();
  for (const t of TABLES) {
    const list = parsed[t] as Row[];
    const present = replace ? ((await db.table(t).bulkGet(list.map((r) => r.id))) as (Row | undefined)[]) : [];
    maps.set(t, new Map(list.map((r, i) => {
      const cur = present[i];
      if (cur && t === 'media') local.set(r.id, cur);
      if (replace && (!cur || cur.brandId === id)) return [r.id, r.id];
      if (t === 'topics') return [r.id, `${id}:${r.id.startsWith(`${oldId}:`) ? r.id.slice(oldId.length + 1) : r.id}`];
      return [r.id, freshId(r.id.split(oldId).join(id))];
    })));
  }
  // A reference to something that is not in the file gets an id nobody has: it must not hit a row of another project,
  // and dropping it would change its meaning (product knowledge would turn into project knowledge).
  const lost = new Map<string, string>();
  const ref = (t: TransferTable, old: string): string => {
    const hit = maps.get(t)!.get(old) ?? lost.get(old);
    if (hit) return hit;
    lost.set(old, uid());
    return lost.get(old)!;
  };
  const known = (t: TransferTable, list: string[]) => list.flatMap((x) => maps.get(t)!.get(x) ?? []);

  const convert = (t: TransferTable, r: Row): Row => {
    const out: Row = { ...r, id: maps.get(t)!.get(r.id)!, brandId: id };
    if (r.productId) out.productId = ref('products', r.productId as string);
    if (r.topicId) out.topicId = ref('topicCandidates', r.topicId as string);
    if (r.knowledgeId) out.knowledgeId = ref('knowledge', r.knowledgeId as string);
    if (r.sourceIds) out.sourceIds = known('researchSources', r.sourceIds as string[]);
    if (r.productIds) out.productIds = known('products', r.productIds as string[]);
    if (t === 'products' && r.mediaIds) out.mediaIds = known('media', r.mediaIds as string[]);
    if (t === 'media') {
      delete out.data;
      const blob = blobs.get(r.id) ?? local.get(r.id)?.blob;
      if (blob) out.blob = blob;
    }
    if (t === 'posts') {
      out.mediaIds = (r.mediaIds as string[]).map((m) => ref('media', m));
      out.accountId = maps.get('accounts')!.get(r.accountId as string) ?? '';
      if (r.groupId) out.groupId = ref('groups', r.groupId as string);
      if (r.groupsTried) out.groupsTried = (r.groupsTried as string[]).map((g) => ref('groups', g));
      // A failed post is included: it may be live already, or be picked up again by the queue repair.
      if (r.status !== 'published' && r.status !== 'cancelled') {
        out.status = 'draft';
        for (const k of ['scheduledAt', 'nextRetryAt', 'paused', 'error']) delete out[k];
        out.attempts = 0;
      }
    }
    return out;
  };

  const settings = incoming as DeepPartial<Settings>;
  const productId = settings.strategy?.productId && maps.get('products')!.get(settings.strategy.productId);
  const patch: DeepPartial<Settings> = {
    ...settings,
    autopilot: { ...settings.autopilot, enabled: false, paused: false },
    ...(settings.strategy ? { strategy: { ...settings.strategy, productId: productId || undefined } } : {}),
  };
  const now = Date.now();
  const taken = new Set((await db.brands.toArray()).filter((b) => b.id !== id).map((b) => b.name));
  const project = { ...parsed.project, id, website: parsed.project.website ?? '', updatedAt: now } as unknown as Brand;
  if (!replace && taken.has(project.name)) project.name = `${project.name} (impor)`;
  if (existing?.archivedAt) project.archivedAt = existing.archivedAt;
  else delete project.archivedAt;

  const home = (await getSettings()).homeProjectId;
  const before = replace ? projectSettings(await getSettings(id)) : undefined;
  if (home) await updateSettings(patch, id);
  try {
    await db.transaction('rw', [db.brands, db.queue, db.embeddings, ...TABLES.map((t) => db.table(t))], async () => {
      if (replace) {
        await refuseWhilePublishing(id, now);
        for (const t of [...TABLES, 'queue', 'embeddings']) await db.table(t).where('brandId').equals(id).delete();
      }
      await db.brands.put(project);
      // add, not put: an id that turns out to be taken aborts the import instead of overwriting a row.
      for (const t of TABLES) await db.table(t).bulkAdd((parsed[t] as Row[]).map((r) => convert(t, r)));
    });
  } catch (e) {
    if (home) await (before ? updateSettings(before, id) : removeProjectSettings(id));
    throw e;
  }
  if (!home) {
    // The very first project of this device.
    await migrateToProjects();
    await updateSettings(patch, id);
  }
  return { project, counts: Object.fromEntries(TABLES.map((t) => [t, parsed[t].length])) as ImportProjectResult['counts'] };
}
