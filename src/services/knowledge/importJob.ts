import { db } from '@/services/storage/db';
import { uid } from '@/lib/utils';
import type { BrandKnowledge } from '@/types/models';
import { hashOf, normalise, sourceOf, sourceUrlOf, statusOf } from './rows';
import { lexicalSimilarity } from './similarity';
import { approveKnowledge, reviseKnowledge, updateMany, type Lesson } from './store';
import { canonical, fetchPage, loadRobots, parsePage, type Robots } from './website';

export interface ImportPage { url: string; status: 'pending' | 'done' | 'thin' | 'error'; error?: string; items?: number }
/** Kept in chrome.storage.local (one key per page for the text), so closing the tab loses nothing. */
export interface ImportJob { id: string; brandId: string; kind: 'import' | 'sync'; typed: string[]; pages: ImportPage[]; startedAt: number }

const jobKey = (brandId: string) => `knowledgeImport:${brandId}`;
const pageKey = (brandId: string, n: number) => `${jobKey(brandId)}:${n}`;
const syncKey = (brandId: string) => `knowledgeSync:${brandId}`;
const read = async <T>(key: string) => (await chrome.storage.local.get(key))[key] as T | undefined;

export const getImport = (brandId: string) => read<ImportJob>(jobKey(brandId));

export async function startImport(brandId: string, urls: string[], opts: { kind?: ImportJob['kind']; typed?: string[] } = {}): Promise<ImportJob> {
  await clearImport(brandId);
  const list = [...new Set(urls.map(canonical))];
  const job: ImportJob = {
    id: uid(), brandId, kind: opts.kind ?? 'import', typed: opts.typed ?? [...new Set(list.map((u) => new URL(u).host))],
    pages: list.map((url) => ({ url, status: 'pending' })), startedAt: Date.now(),
  };
  await chrome.storage.local.set({ [jobKey(brandId)]: job });
  return job;
}

export async function clearImport(brandId: string): Promise<void> {
  const job = await getImport(brandId);
  await chrome.storage.local.remove([jobKey(brandId), ...(job?.pages ?? []).map((_, i) => pageKey(brandId, i))]);
}

/** Failed pages go back in line. */
export async function retryFailed(brandId: string): Promise<void> {
  const job = await getImport(brandId);
  if (!job) return;
  await chrome.storage.local.set({ [jobKey(brandId)]: { ...job, pages: job.pages.map((p) => (p.status === 'error' ? { url: p.url, status: 'pending' } : p)) } });
}

export async function importedLessons(brandId: string): Promise<Lesson[]> {
  const job = await getImport(brandId);
  if (!job) return [];
  const keys = job.pages.map((_, i) => pageKey(brandId, i));
  const stored = await chrome.storage.local.get(keys);
  // Menus and banners repeat on every page: show them once.
  const seen = new Set<string>();
  return keys.flatMap((k) => (stored[k] as Lesson[] | undefined) ?? []).filter((l) => {
    const hash = hashOf(l);
    if (job.kind === 'import' && seen.has(hash)) return false;
    seen.add(hash);
    return true;
  });
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** Reads the pages that are still pending, one at a time. Returns undefined when another tab is already doing it. */
export async function runImport(
  brandId: string, opts: { signal?: AbortSignal; onProgress?: (job: ImportJob) => void; delayMs?: number } = {},
): Promise<ImportJob | undefined> {
  const work = () => crawl(brandId, opts);
  if (!globalThis.navigator?.locks) return work();
  return navigator.locks.request(jobKey(brandId), { ifAvailable: true }, (lock) => (lock ? work() : undefined));
}

async function crawl(brandId: string, opts: { signal?: AbortSignal; onProgress?: (job: ImportJob) => void; delayMs?: number }) {
  const { signal, onProgress, delayMs = 800 } = opts;
  let job = await getImport(brandId);
  const robots = new Map<string, Promise<Robots>>();
  let first = true;
  for (let i = 0; job && i < job.pages.length && !signal?.aborted; i++) {
    if (job.pages[i].status !== 'pending') continue;
    const { url } = job.pages[i];
    const { origin } = new URL(url);
    let page: ImportPage;
    let lessons: Lesson[] = [];
    try {
      if (!robots.has(origin)) robots.set(origin, loadRobots(url, job.typed, signal));
      const rules = await robots.get(origin)!;
      if (!rules.allows(url)) throw new Error('robots');
      if (!first) await wait(Math.max(delayMs, rules.delayMs), signal);
      first = false;
      const parsed = parsePage(await fetchPage(url, { accept: /text\/html|xhtml/i, typed: job.typed, signal }), url);
      lessons = parsed.lessons;
      page = { url, status: parsed.thin ? 'thin' : 'done', items: lessons.length };
    } catch (e) {
      if (signal?.aborted) break; // stays pending and continues next time
      page = { url, status: 'error', error: (e as Error).message };
    }
    const latest = await getImport(brandId);
    if (latest?.id !== job.id) return latest; // discarded or replaced meanwhile
    job = { ...job, pages: job.pages.map((p, n) => (n === i ? page : p)) };
    await chrome.storage.local.set({ [pageKey(brandId, i)]: lessons, [jobKey(brandId)]: job });
    onProgress?.(job);
  }
  return job;
}

/* ---------- incremental sync ---------- */

export interface KnownSource { url: string; items: number; syncedAt?: number }

export async function recordSync(brandId: string, urls: string[], at = Date.now()): Promise<void> {
  const old = (await read<Record<string, number>>(syncKey(brandId))) ?? {};
  await chrome.storage.local.set({ [syncKey(brandId)]: { ...old, ...Object.fromEntries(urls.map((u) => [u, at])) } });
}

const isWeb = (k: BrandKnowledge) => sourceUrlOf(k) && (sourceOf(k) === 'website' || sourceOf(k) === 'faq');

/** Website pages this project learned from. */
export async function knownSources(brandId: string): Promise<KnownSource[]> {
  const synced = (await read<Record<string, number>>(syncKey(brandId))) ?? {};
  const count = new Map<string, number>();
  for (const k of await db.knowledge.where('brandId').equals(brandId).toArray()) {
    if (isWeb(k)) count.set(sourceUrlOf(k)!, (count.get(sourceUrlOf(k)!) ?? 0) + 1);
  }
  return [...count].map(([url, items]) => ({ url, items, ...(synced[url] ? { syncedAt: synced[url] } : {}) })).sort((a, b) => a.url.localeCompare(b.url));
}

export interface SyncChange {
  id: string;
  kind: 'added' | 'changed' | 'removed';
  url: string;
  productId?: string;
  title: string;
  old?: string;
  next?: Lesson;
  rowId?: string;
}

/** Compares stored entries of the pages just read with their text now. Pages that failed or came back empty change nothing. */
export async function syncChanges(brandId: string): Promise<SyncChange[]> {
  const job = await getImport(brandId);
  if (!job) return [];
  const lessons = await importedLessons(brandId);
  const rows = (await db.knowledge.where('brandId').equals(brandId).toArray()).filter(isWeb);
  const out: SyncChange[] = [];
  for (const { url, status } of job.pages) {
    if (status !== 'done') continue;
    const now = lessons.filter((l) => l.sourceUrl === url);
    const stored = rows.filter((k) => sourceUrlOf(k) === url);
    // The same page may be saved for several products or channels; each copy is compared on its own.
    for (const place of new Set(stored.map((k) => JSON.stringify([k.productId, k.channel])))) {
      out.push(...compare(url, stored.filter((k) => JSON.stringify([k.productId, k.channel]) === place), now));
    }
  }
  return out;
}

function compare(url: string, stored: BrandKnowledge[], now: Lesson[]): SyncChange[] {
  const productId = stored[0]?.productId;
  const base = { url, ...(productId ? { productId } : {}) };
  const hashes = new Set(stored.map(hashOf));
  const fresh = now.filter((l) => !hashes.has(hashOf(l)));
  const present = new Set(now.map(hashOf));
  // A rejected entry was switched off on purpose: its disappearance is no news.
  const gone = stored.filter((k) => !present.has(hashOf(k)) && statusOf(k) !== 'rejected');
  const out: SyncChange[] = [];
  const pair = (match: (l: Lesson, k: BrandKnowledge) => boolean) => {
    for (const l of [...fresh]) {
      const at = gone.findIndex((k) => match(l, k));
      if (at < 0) continue;
      const [k] = gone.splice(at, 1);
      fresh.splice(fresh.indexOf(l), 1);
      out.push({ ...base, id: `changed:${k.id}`, kind: 'changed', title: k.title, old: k.content, next: l, rowId: k.id });
    }
  };
  pair((l, k) => normalise(l.title) === normalise(k.title));
  pair((l, k) => lexicalSimilarity(l.content, k.content) > 0.6);
  out.push(...fresh.map((next): SyncChange => ({ ...base, id: `added:${url}:${productId ?? ''}:${hashOf(next)}`, kind: 'added', title: next.title, next })));
  out.push(...gone.map((k): SyncChange => ({ ...base, id: `removed:${k.id}`, kind: 'removed', title: k.title, old: k.content, rowId: k.id })));
  return out;
}

/** Applies what the user approved. Removed text is switched off, not deleted, so it can be restored from the list. */
export async function applyChanges(brandId: string, changes: SyncChange[]): Promise<void> {
  await db.transaction('rw', [db.brands, db.knowledge, db.products, db.knowledgeVersions, db.embeddings], async () => {
    const rows = await db.knowledge.where('brandId').equals(brandId).toArray();
    const removed = changes.filter((c) => c.kind === 'removed').map((c) => c.rowId!);
    for (const c of changes) {
      if (c.kind !== 'changed') continue;
      const hash = hashOf(c.next!);
      const row = rows.find((k) => k.id === c.rowId);
      const saved = rows.some((k) => k.id !== c.rowId && hashOf(k) === hash && k.channel === row?.channel && (!k.productId || k.productId === row?.productId));
      if (saved) removed.push(c.rowId!); // the new text is already there: only switch the old one off
      else await reviseKnowledge(brandId, c.rowId!, { title: c.next!.title, content: c.next!.content, sourceUrl: c.url });
    }
    if (removed.length) await updateMany(brandId, removed, { approvalStatus: 'rejected' });
    for (const productId of new Set(changes.filter((c) => c.kind === 'added').map((c) => c.productId))) {
      await approveKnowledge(brandId, changes.filter((c) => c.kind === 'added' && c.productId === productId).map((c) => c.next!), { productId });
    }
  });
}
