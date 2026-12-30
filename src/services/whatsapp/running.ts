/** The Autopilot session of this window. Kept outside React so it stays with its project when another one is opened. */
import type { WhatsAppChat } from '@/content/whatsapp';
import type { InboxEvent } from './inboxAutopilot';
import { release } from './awake';
import { lockSession, type SessionLock } from './session';
import { monitorWebChat, monitorWebInbox, type WebProgress } from './webAutopilot';

export interface Running {
  lock: SessionLock;
  kind: 'chat' | 'inbox';
  count: number;
  event: InboxEvent | WebProgress;
}
/** Visible to the other extension pages. No contact names or messages. */
export interface SharedSession { projectId: string; projectName: string; accountId: string; kind: Running['kind']; count: number; maxReplies: number; until: number; beat: number }
export const SESSION_KEY = 'waSession';
const STOP_KEY = 'waStop';

/** How the last session of this window ended, shown on the page of its own project. */
export interface Outcome { projectId: string; message: string; failed: boolean }

let running: Running | undefined;
let outcome: Outcome | undefined;
let controller: AbortController | undefined;
const listeners = new Set<() => void>();
export const subscribeRunning = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getRunning = () => running;
export const getOutcome = () => outcome;
export function clearOutcome() { outcome = undefined; listeners.forEach((fn) => fn()); }

const share = async () => {
  const r = running;
  if (!r) return chrome.storage.local.remove(SESSION_KEY);
  const { projectId, projectName, accountId, maxReplies, until } = r.lock;
  const shared: SharedSession = { projectId, projectName, accountId, kind: r.kind, count: r.count, maxReplies, until, beat: Date.now() };
  await chrome.storage.local.set({ [SESSION_KEY]: shared });
};
function set(next: Running | undefined) {
  running = next;
  listeners.forEach((fn) => fn());
  void share().catch(() => undefined);
}

/** A session in any window; one whose window was closed without saying so is ignored after a while. */
export async function sharedSession(now = Date.now()): Promise<SharedSession | undefined> {
  const s = (await chrome.storage.local.get(SESSION_KEY))[SESSION_KEY] as SharedSession | undefined;
  return s && s.until > now && now - s.beat < 150_000 ? s : undefined;
}

/** Resolves with the reason the session ended; the same text is kept in getOutcome(). */
async function start(kind: Running['kind'], projectId: string, work: (lock: SessionLock, signal: AbortSignal) => Promise<string>, chat?: WhatsAppChat): Promise<string> {
  if (controller) throw new Error('Autopilot sudah berjalan di halaman ini.');
  const own = (controller = new AbortController());
  outcome = undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  const onStop = (c: Record<string, unknown>) => { if (c[STOP_KEY]) own.abort(); };
  try {
    const lock = await lockSession(projectId, chat);
    set({ lock, kind, count: 0, event: kind === 'chat' ? { phase: 'waiting', count: 0 } : { kind: 'idle' } });
    chrome.storage.onChanged.addListener(onStop);
    beat = setInterval(() => void share().catch(() => undefined), 20_000);
    outcome = { projectId, message: await work(lock, own.signal), failed: false };
  } catch (e) {
    outcome = { projectId, message: (e as Error).message, failed: true };
  } finally {
    clearInterval(beat);
    chrome.storage.onChanged.removeListener(onStop);
    controller = undefined;
    release();
    // `own.abort()` lets a late callback see that this session is over.
    own.abort();
    set(undefined);
  }
  return outcome.message;
}

export const startInboxSession = (projectId: string) => start('inbox', projectId, (lock, signal) =>
  monitorWebInbox(lock, signal, (event) => { if (running && !signal.aborted) set({ ...running, event, count: event.kind === 'sent' ? event.count : running.count }); }));

export const startChatSession = (projectId: string, key: string, chat: WhatsAppChat) => start('chat', projectId, (lock, signal) =>
  monitorWebChat(lock, key, chat, signal, (event) => { if (running && !signal.aborted) set({ ...running, event, count: event.count }); }), chat);

export function stopSession() { controller?.abort(); }
/** Also reaches a session in the side panel or another dashboard tab. */
export async function stopEverywhere() {
  stopSession();
  await chrome.storage.local.set({ [STOP_KEY]: Date.now() });
}

// A closed page cannot watch its session any more.
globalThis.addEventListener?.('pagehide', stopSession);
