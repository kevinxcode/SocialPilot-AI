/** What an Autopilot session is bound to, and everything that must end it. */
import type { WhatsAppChat } from '@/content/whatsapp';
import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { uid } from '@/lib/utils';
import type { WhatsAppSettings } from '@/types/models';

export const MAX_REPLIES = 15;
export const MAX_MINUTES = 60;

/** Fixed at start. Switching project in the dashboard never changes it. */
export interface SessionLock {
  id: string;
  projectId: string;
  projectName: string;
  accountId: string;
  contactKey?: string;
  contact?: string;
  startedAt: number;
  until: number;
  maxReplies: number;
  maxMinutes: number;
  answerPending: boolean;
}

const clamp = (n: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(1, Math.round(n))) : max);
export const sessionLimits = (w: WhatsAppSettings) => ({ maxReplies: clamp(w.maxReplies, MAX_REPLIES), maxMinutes: clamp(w.maxMinutes, MAX_MINUTES) });

const label = (s?: string) => (s ?? '').trim();
/** Names of other projects that use the same WhatsApp account label. */
export async function accountClaims(projectId: string, accountId?: string): Promise<string[]> {
  if (!label(accountId)) return [];
  const others = (await db.brands.toArray()).filter((b) => b.id !== projectId && !b.archivedAt);
  const used = await Promise.all(others.map(async (b) => label((await getSettings(b.id)).whatsapp.accountId).toLowerCase() === label(accountId).toLowerCase()));
  return others.filter((_, i) => used[i]).map((b) => b.name);
}

export async function lockSession(projectId: string, chat?: WhatsAppChat): Promise<SessionLock> {
  const brand = projectId ? await db.brands.get(projectId) : undefined;
  if (!brand) throw new Error('Project tidak dapat ditentukan. Hubungi admin.');
  const { whatsapp } = await getSettings(projectId);
  if (!label(whatsapp.accountId)) throw new Error('Akun WhatsApp project ini belum ditentukan. Isi label akun di Pengaturan WhatsApp.');
  if (chat && !chat.contactKey) throw new Error('Kontak tidak dapat dikenali. Balas langsung di WhatsApp.');
  const limits = sessionLimits(whatsapp);
  const startedAt = Date.now();
  const lock: SessionLock = {
    id: uid(), projectId, projectName: brand.name, accountId: label(whatsapp.accountId), contactKey: chat?.contactKey, contact: chat?.contact,
    startedAt, until: startedAt + limits.maxMinutes * 60_000, ...limits, answerPending: whatsapp.answerPending === true,
  };
  const problem = await lockProblem(lock);
  if (problem) throw new Error(problem);
  return lock;
}

/** Why this session may not continue; '' when it may. */
export async function lockProblem(lock: SessionLock): Promise<string> {
  const brand = await db.brands.get(lock.projectId);
  if (!brand) return 'Project sesi ini sudah dihapus. Percakapan perlu admin.';
  if (brand.archivedAt) return 'Project sesi ini diarsipkan. Percakapan perlu admin.';
  const s = await getSettings(lock.projectId);
  if (s.automation.pausedAll) return 'Semua automation sedang dijeda.';
  if (label(s.whatsapp.accountId) !== lock.accountId) return 'Akun WhatsApp project ini berubah. Mulai sesi baru.';
  if (isManual(lock.projectId)) return 'Mode Manual aktif.';
  if (Date.now() >= lock.until) return `Sesi berakhir setelah ${lock.maxMinutes} menit.`;
  return '';
}

/** The old switch applied to every project; it stays the default until a project chooses for itself. */
export function isManual(projectId: string): boolean {
  return (localStorage.getItem(`wa-manual:${projectId}`) ?? localStorage.getItem('wa-manual')) === 'true';
}
export const setManual = (projectId: string, on: boolean) => localStorage.setItem(`wa-manual:${projectId}`, String(on));

/**
 * One signal for every way to stop: the user's stop button, pause-all, an archived project, the time limit, or `alive`
 * turning false (the stop button inside WhatsApp Web). It aborts at once, also while the model is still writing.
 */
export function guardSession(lock: SessionLock, outer: AbortSignal, alive: () => Promise<boolean>, everyMs = 1500) {
  const inner = new AbortController();
  let reason = '';
  const stop = (why: string) => {
    if (inner.signal.aborted) return;
    reason = why;
    inner.abort();
  };
  const onOuter = () => stop('Autopilot dihentikan.');
  const check = async () => {
    if (inner.signal.aborted) return false;
    const why = await lockProblem(lock).catch(() => 'Status project tidak dapat dibaca.');
    if (why) stop(why);
    else if (!(await alive().catch(() => false))) stop('Autopilot dihentikan dari WhatsApp Web atau tabnya tidak lagi aktif.');
    return !inner.signal.aborted;
  };
  const onStorage = (c: Record<string, unknown>) => { if (c.settings) void lockProblem(lock).then((why) => { if (why) stop(why); }, () => stop('Status project tidak dapat dibaca.')); };
  const onManual = () => { if (isManual(lock.projectId)) stop('Mode Manual aktif.'); };
  window.addEventListener('storage', onManual);
  outer.addEventListener('abort', onOuter, { once: true });
  chrome.storage.onChanged.addListener(onStorage);
  const timer = setInterval(() => void check(), everyMs);
  if (outer.aborted) onOuter();
  return {
    signal: inner.signal,
    check,
    reason: () => reason,
    dispose() {
      clearInterval(timer);
      window.removeEventListener('storage', onManual);
      outer.removeEventListener('abort', onOuter);
      chrome.storage.onChanged.removeListener(onStorage);
    },
  };
}
