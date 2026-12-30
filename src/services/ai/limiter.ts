/**
 * Shared limit of AI calls running at the same time, across the service worker, dashboard, popup and side panel.
 * Numbered Web Locks are used as places: the browser frees one when its context dies, so no place can stay taken.
 */
const LOCK = 'socialpilot-ai-';
export const MAX_CONCURRENT = 8;
/** Someone is looking at the screen: after this wait the call goes ahead anyway, so a long job never blocks them. */
export const INTERACTIVE_WAIT_MS = 30_000;
export const AUTOPILOT_WAIT_MS = 15 * 60_000;

type Release = () => void;
interface WaitOptions {
  waitMs: number;
  signal?: AbortSignal;
}

const aborted = () => new DOMException('Aborted', 'AbortError');

/** Takes the first free place; undefined when the wait ran out. */
function fromLocks(locks: LockManager, places: number, { waitMs, signal }: WaitOptions): Promise<Release | undefined> {
  return new Promise((resolve, reject) => {
    const ctrl = new AbortController();
    let settled = false;
    const settle = (done: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      done();
    };
    const onAbort = () => settle(() => { ctrl.abort(); reject(aborted()); });
    const timer = setTimeout(() => settle(() => { ctrl.abort(); resolve(undefined); }), waitMs);
    signal?.addEventListener('abort', onAbort);
    for (let i = 0; i < places; i++) {
      locks
        .request(LOCK + i, { signal: ctrl.signal }, () => {
          if (settled) return undefined; // another place was free first
          return new Promise<void>((free) => settle(() => { resolve(free); ctrl.abort(); }));
        })
        .catch(() => undefined); // waiting for this place was given up
    }
  });
}

let busy = 0;
const waiting: (() => void)[] = [];
/** Without Web Locks the limit holds inside this page or worker only. */
function fromMemory(places: number, { waitMs, signal }: WaitOptions): Promise<Release | undefined> {
  const take = (): Release => {
    busy++;
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      busy--;
      waiting.shift()?.();
    };
  };
  if (busy < places) return Promise.resolve(take());
  return new Promise((resolve, reject) => {
    const leave = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const i = waiting.indexOf(next);
      if (i >= 0) waiting.splice(i, 1);
    };
    const next = () => { leave(); resolve(take()); };
    const onAbort = () => { leave(); reject(aborted()); };
    const timer = setTimeout(() => { leave(); resolve(undefined); }, waitMs);
    signal?.addEventListener('abort', onAbort);
    waiting.push(next);
  });
}

/** Runs `work` in one of the places. Rejects only when `signal` is aborted while waiting, or when the work fails. */
export async function withAiPlace<T>(max: number, opts: WaitOptions, work: () => Promise<T>): Promise<T> {
  if (opts.signal?.aborted) throw aborted();
  const places = Math.min(MAX_CONCURRENT, Math.max(1, Math.floor(max) || 1));
  const locks = globalThis.navigator?.locks;
  const release = await (locks ? fromLocks(locks, places, opts) : fromMemory(places, opts));
  try {
    return await work();
  } finally {
    release?.();
  }
}
