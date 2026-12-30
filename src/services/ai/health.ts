import type { ProviderId } from '@/types/models';

/**
 * Remembers AI providers/models that keep failing, so the router stops wasting minutes on them.
 * Real-world 2026-11-29: free OpenRouter models failed 94% of 5,000 calls in a week (2 s each, ~175 min wasted) while
 * Ollama — last in the priority list — succeeded every time.
 *
 * A model or provider that failed {@link STRIKES} times in a row rests for a while; one success clears it.
 * Stored in chrome.storage.local so it survives the service worker being restarted between alarms.
 */
const KEY = 'aiHealth';
export const STRIKES = 2;
export const MODEL_REST_MS = 30 * 60_000;
export const PROVIDER_REST_MS = 15 * 60_000;

interface Entry {
  fails: number;
  restUntil?: number;
}
type Health = Record<string, Entry>;

const modelKey = (p: ProviderId, model: string) => `m:${p}:${model}`;
const providerKey = (p: ProviderId) => `p:${p}`;

async function read(): Promise<Health> {
  return ((await chrome.storage.local.get(KEY))[KEY] as Health | undefined) ?? {};
}

async function update(key: string, ok: boolean, restMs: number, now: number): Promise<void> {
  const h = await read();
  if (ok) {
    if (!h[key]) return;
    delete h[key];
  } else {
    const fails = (h[key]?.fails ?? 0) + 1;
    h[key] = { fails, ...(fails >= STRIKES ? { restUntil: now + restMs } : {}) };
  }
  await chrome.storage.local.set({ [KEY]: h });
}

export interface Resting {
  provider(p: ProviderId): boolean;
  model(p: ProviderId, model: string): boolean;
}

/** Snapshot of what is resting right now (read once per request). */
export async function resting(now = Date.now()): Promise<Resting> {
  const h = await read();
  const on = (k: string) => (h[k]?.restUntil ?? 0) > now;
  return { provider: (p) => on(providerKey(p)), model: (p, m) => on(modelKey(p, m)) };
}

export const recordModel = (p: ProviderId, model: string, ok: boolean, now = Date.now()) => update(modelKey(p, model), ok, MODEL_REST_MS, now);
export const recordProvider = (p: ProviderId, ok: boolean, now = Date.now()) => update(providerKey(p), ok, PROVIDER_REST_MS, now);

/** "Test connection" / a new key: give everything of this provider a fresh chance. */
export async function clearHealth(p?: ProviderId): Promise<void> {
  const h = await read();
  for (const k of Object.keys(h)) if (!p || k === providerKey(p) || k.startsWith(`m:${p}:`)) delete h[k];
  await chrome.storage.local.set({ [KEY]: h });
}
