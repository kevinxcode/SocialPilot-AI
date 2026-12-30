import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { Embedding } from '@/types/models';
import { isPrivateHost, limited } from './net';
import { textHash } from './similarity';

export const EMBED_MODEL = 'bge-m3';
const BATCH = 32;
const RETRY_AFTER = 5 * 60_000;
/** Result of the last check, also when it failed: a stopped Ollama must not slow down every reply. */
let checked: { base: string; model: string | null; at: number } | undefined;

export function resetEmbeddingCheck(): void {
  checked = undefined;
}

async function request(url: string, init: RequestInit, ms: number, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { ...init, credentials: 'omit', signal: limited(ms, signal).signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The user's own Ollama only. Knowledge never goes to a public server, even when that server speaks the Ollama API. */
async function localBase(): Promise<string | null> {
  const cfg = (await getSettings()).providers.ollama;
  if (!cfg.enabled) return null;
  try {
    return isPrivateHost(new URL(cfg.baseUrl).hostname) ? cfg.baseUrl.replace(/\/$/, '') : null;
  } catch {
    return null;
  }
}

async function installedModel(base: string, signal?: AbortSignal): Promise<string | null> {
  if (checked?.base === base && Date.now() - checked.at < RETRY_AFTER) return checked.model;
  let model: string | null = null;
  try {
    const j = (await request(`${base}/api/tags`, {}, 4000, signal)) as { models?: { name?: string }[] };
    model = j.models?.map((m) => m.name ?? '').find((n) => n.split(':')[0].split('/').pop() === EMBED_MODEL) ?? null;
  } catch {
    if (signal?.aborted) return null; // stopped by the caller: says nothing about Ollama
  }
  checked = { base, model, at: Date.now() };
  return model;
}

async function embedWith(base: string, model: string, texts: string[], signal?: AbortSignal): Promise<number[][] | null> {
  const out: number[][] = [];
  try {
    for (let i = 0; i < texts.length; i += BATCH) {
      const input = texts.slice(i, i + BATCH);
      const j = (await request(`${base}/api/embed`, { method: 'POST', body: JSON.stringify({ model, input }) }, 30_000, signal)) as { embeddings?: number[][] };
      if (j.embeddings?.length !== input.length || j.embeddings.some((v) => !Array.isArray(v) || !v.length)) throw new Error('shape');
      out.push(...j.embeddings);
    }
    return out;
  } catch {
    if (!signal?.aborted) checked = { base, model: null, at: Date.now() };
    return null;
  }
}

/** Local embeddings through Ollama. Returns null when unavailable: callers then use lexicalSimilarity. */
export async function embedTexts(texts: string[], opts: { signal?: AbortSignal } = {}): Promise<number[][] | null> {
  if (!texts.length) return [];
  const base = await localBase();
  const model = base && (await installedModel(base, opts.signal));
  return base && model ? embedWith(base, model, texts, opts.signal) : null;
}

/**
 * Vectors of knowledge passages, from the cache when text and model are unchanged. At most `max` new ones are computed;
 * the rest stay without a vector (ranked by words) until indexKnowledge or a later query gets to them.
 */
export async function passageVectors(
  brandId: string, passages: { id: string; text: string }[], opts: { max?: number; signal?: AbortSignal } = {},
): Promise<Map<string, number[]> | null> {
  const base = await localBase();
  const model = base && (await installedModel(base, opts.signal));
  if (!base || !model) return null;
  const cached = new Map((await db.embeddings.where('brandId').equals(brandId).toArray()).map((e) => [e.id, e]));
  const out = new Map<string, number[]>();
  const missing: { id: string; text: string; hash: string }[] = [];
  for (const p of passages) {
    const hash = textHash(p.text);
    const hit = cached.get(p.id);
    if (hit?.hash === hash && hit.model === model) out.set(p.id, hit.vector);
    else missing.push({ ...p, hash });
  }
  const todo = missing.slice(0, opts.max ?? 64);
  for (let i = 0; i < todo.length; i += BATCH) {
    const part = todo.slice(i, i + BATCH);
    const vectors = await embedWith(base, model, part.map((p) => p.text), opts.signal);
    if (!vectors) break;
    const rows: Embedding[] = part.map((p, n) => ({ id: p.id, brandId, model, hash: p.hash, vector: vectors[n] }));
    await db.embeddings.bulkPut(rows);
    for (const r of rows) out.set(r.id, r.vector);
  }
  return out;
}
