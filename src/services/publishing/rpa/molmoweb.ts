/**
 * MolmoWeb fallback (service-worker side).
 *
 * When a Threads selector cannot find the "create post" / Reply / Post button (Meta changed its UI), the step is
 * retried by MolmoWeb, a vision web agent served by molmoweb's `extension/server/agent_server.py`:
 * POST /step {session, goal, url, screenshot} → {thought, action}. The model looks at a screenshot and says what to
 * click next; this module executes that through the RPA content script, one step at a time.
 *
 * Safety rules (the model is small and can be wrong):
 * - only Threads, only text (MolmoWeb cannot upload files), never in dry runs;
 * - the model never chooses the words: a "type" action always inserts the exact post text, and only once;
 * - navigation actions (goto, back/forward, drag) and leaving threads.com stop the run;
 * - a hard step limit; the outcome is never trusted — the caller confirms the post on the feed as usual.
 */
import type { MolmoSettings } from '@/types/models';

export type MolmoAction =
  | { kind: 'mouse_click'; x: number; y: number; button?: string; clickType?: string }
  | { kind: 'mouse_move'; x: number; y: number }
  | { kind: 'scroll'; deltaX: number; deltaY: number }
  | { kind: 'type'; text: string }
  | { kind: 'keypress'; key: string }
  | { kind: 'noop'; reason?: string }
  | { kind: 'answer'; msg?: string }
  | { kind: 'goto'; url: string }
  | { kind: 'browser_nav' }
  | { kind: 'drag_and_drop' }
  | { kind: 'memorize_fact' }
  | { kind: 'ask_user_question'; question?: string }
  | { kind: 'report_infeasible'; reason?: string };

/** What the content script executes. `type` carries our exact text, never the model's. */
export type MolmoExec =
  | { kind: 'click'; x: number; y: number }
  | { kind: 'scroll'; deltaX: number; deltaY: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; key: string };

export interface MolmoDeps {
  /** PNG data URL of the visible tab at its CSS-pixel size */
  screenshot(): Promise<string>;
  /** current tab URL */
  url(): Promise<string>;
  exec(a: MolmoExec): Promise<{ ok: boolean; reason?: string }>;
  fetch: typeof fetch;
  sleep?(ms: number): Promise<void>;
}

export interface MolmoTask {
  kind: 'post' | 'reply';
  /** exact text to post */
  text: string;
  /** reply: the post being replied to (for the goal wording) */
  targetUrl?: string;
}

export type MolmoOutcome = { done: true; steps: number; note: string } | { done: false; steps: number; reason: string };

export const DEFAULT_MOLMO: MolmoSettings = { enabled: false, serverUrl: 'http://localhost:8001', maxSteps: 12 };

/** Engine failures where a selector missed a control before anything was sent: safe to retry with MolmoWeb. */
const RETRYABLE = [
  /could not find the "create post" button/i,
  /composer did not open/i,
  /post button not found/i,
  /reply button not found/i,
  /reply composer did not open/i,
];
export function isSelectorFailure(reason: string | undefined): boolean {
  return !!reason && RETRYABLE.some((r) => r.test(reason));
}

const KEYS = new Set(['Enter', 'Tab', 'Escape']);
const THREADS_HOST = /(^|\.)threads\.(com|net)$/i;

export function buildGoal(t: MolmoTask): string {
  const quoted = `"${t.text.replace(/\s+/g, ' ').trim()}"`;
  return t.kind === 'reply'
    ? `On this Threads post, open the reply box for the main post, type exactly ${quoted}, then click the Post button to send the reply. Do not open any other page. When the reply has been sent, say done.`
    : `On Threads, open the box for creating a new post (if it is not already open), type exactly ${quoted}, then click the Post button. Do not open any other page. When the post has been published, say done.`;
}

function onThreads(url: string): boolean {
  try {
    return THREADS_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function call<T>(deps: MolmoDeps, base: string, path: string, body: unknown): Promise<T> {
  const res = await deps.fetch(new URL(path, base).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(`MolmoWeb ${path} ${res.status}: ${json.error ?? res.statusText}`);
  return json;
}

/** Server reachable and a model loaded? */
export async function molmoHealth(serverUrl: string, f: typeof fetch = fetch): Promise<{ ok: boolean; reason?: string; model?: string }> {
  try {
    const res = await f(new URL('/health', serverUrl).toString());
    const j = (await res.json()) as { ok?: boolean; config?: { model_name?: string } };
    return j.ok ? { ok: true, model: j.config?.model_name } : { ok: false, reason: 'Server answered without ok' };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

/**
 * Runs MolmoWeb on the current tab until it says it is done, gives up, or breaks a rule.
 * `done: true` only means the model believes it finished: the caller must still confirm the post on the feed.
 */
export async function runMolmoFallback(task: MolmoTask, cfg: MolmoSettings, deps: MolmoDeps): Promise<MolmoOutcome> {
  const session = `socialpilot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const goal = buildGoal(task);
  const wait = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let typed = false;
  let steps = 0;
  const stop = (reason: string): MolmoOutcome => ({ done: false, steps, reason: `MolmoWeb: ${reason}` });
  try {
    while (steps < cfg.maxSteps) {
      const url = await deps.url();
      if (!onThreads(url)) return stop(`left Threads (${url}); stopped`);
      const step = await call<{ action: MolmoAction; thought?: string }>(deps, cfg.serverUrl, '/step', {
        session, goal, url, screenshot: await deps.screenshot(),
      });
      steps++;
      const a = step.action;
      let exec: MolmoExec | undefined;
      switch (a?.kind) {
        case 'answer':
          return { done: true, steps, note: `MolmoWeb fallback finished in ${steps} step(s)` };
        case 'noop':
        case 'mouse_move':
        case 'memorize_fact':
          break;
        case 'mouse_click':
          exec = { kind: 'click', x: a.x, y: a.y };
          break;
        case 'scroll':
          exec = { kind: 'scroll', deltaX: a.deltaX, deltaY: a.deltaY };
          break;
        case 'type':
          if (typed) return stop('tried to type a second time; stopped to avoid a wrong post');
          typed = true;
          exec = { kind: 'type', text: task.text };
          break;
        case 'keypress':
          if (!KEYS.has(a.key)) return stop(`key "${a.key}" not allowed`);
          exec = { kind: 'key', key: a.key };
          break;
        case 'ask_user_question':
          return stop(`asked a question (${a.question ?? ''})`);
        case 'report_infeasible':
          return stop(`reported infeasible (${a.reason ?? ''})`);
        default:
          return stop(`action "${a?.kind ?? 'none'}" not allowed`);
      }
      if (exec) {
        const r = await deps.exec(exec);
        if (!r.ok) return stop(`step ${steps} failed: ${r.reason ?? 'unknown'}`);
      }
      await wait(1200);
    }
    return stop(`no result after ${cfg.maxSteps} steps`);
  } catch (e) {
    return stop((e as Error).message);
  } finally {
    await call(deps, cfg.serverUrl, '/reset', { session }).catch(() => undefined);
  }
}
