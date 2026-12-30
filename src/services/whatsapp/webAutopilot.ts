import { isEnglish } from './text';
import { inspectChat, type Snapshot, type WhatsAppChat } from '@/content/whatsapp';
import { answerChat, type ChatAnswer } from './answer';
import { activateBoundChat, activateWhatsAppTab } from './web';
import { DEFAULT_LIMITS, InboxAutopilot, SIGNATURE, UNSEEN, confirmedReply, listUnreadInPage, openChatInPage, toLatestInPage, type InboxEvent, type SendResult } from './inboxAutopilot';
import { STOP_WORDS, applyAnswer, capture, checkReply, claimMessage, finishReply, handToAdmin, inbox, isBlocked, wasHandled } from './inbox';
import { helpLink } from './helpLink';
import { rememberCustomer } from './memory';
import { guardSession, type SessionLock } from './session';
import { WebSession } from './webSession';

// Runs in Chrome's isolated world. The stop button invalidates pending sends locally,
// including when the extension dashboard is throttled in a background tab.
export function sessionControl(id: string, action: 'start' | 'check' | 'stop', ms = 3_600_000) {
  const state = globalThis as typeof globalThis & { socialPilotSession?: string; waCleanup?: () => void };
  if (action === 'start') {
    state.waCleanup?.();
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:70px;right:18px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'closed' });
    const button = document.createElement('button');
    button.style.cssText = 'font:600 14px system-ui;color:white;background:#9f1239;border:2px solid white;border-radius:22px;padding:9px 16px;cursor:pointer;box-shadow:0 3px 12px #0004';
    button.textContent = '■ Hentikan Autopilot · SocialPilot';
    root.append(button);
    document.body.append(host);
    state.socialPilotSession = id;
    const cleanup = () => {
      if (state.socialPilotSession !== id) return;
      delete state.socialPilotSession;
      delete state.waCleanup;
      host.remove();
      clearTimeout(timer);
      window.removeEventListener('pagehide', cleanup);
    };
    const timer = setTimeout(cleanup, ms);
    state.waCleanup = cleanup;
    button.addEventListener('click', cleanup);
    window.addEventListener('pagehide', cleanup);
  }
  if (action === 'stop' && state.socialPilotSession === id) state.waCleanup?.();
  return state.socialPilotSession === id;
}

type Target = { tabId: number; documentIds?: string[] };

/** The bound WhatsApp tab: everything a session does in the page goes through here. */
function pageOf(target: Target, lock: SessionLock) {
  const inPage = async <A extends unknown[], R>(func: (...a: A) => R, ...args: A): Promise<Awaited<R>> => {
    const [run] = await chrome.scripting.executeScript({ target: target as chrome.scripting.InjectionTarget, func: func as never, args: args as never });
    return run?.result as Awaited<R>;
  };
  return {
    inPage,
    control: async (action: 'start' | 'check' | 'stop') => (await inPage(sessionControl, lock.id, action, lock.maxMinutes * 60_000)) === true,
    /** Out of sight the page can neither be read nor answered: the session pauses. */
    visible: () => inPage(() => document.visibilityState === 'visible').then((v) => v === true, () => false),
    async read(): Promise<Snapshot> {
      let r = await inPage(inspectChat, { mode: 'read' } as const);
      if (r && 'error' in r && r.error.startsWith('Gulir ke')) {
        await inPage(toLatestInPage);
        await new Promise((done) => setTimeout(done, 800));
        r = await inPage(inspectChat, { mode: 'read' } as const);
      }
      if (!r || !('snapshot' in r)) throw new Error(r && 'error' in r ? r.error : 'Chat tidak tersedia.');
      return r.snapshot;
    },
    /** One attempt. No answer from the page, or text left in the reply box, is an unclear result. */
    async send(expected: Snapshot, text: string): Promise<SendResult> {
      try {
        const r = await inPage(inspectChat, { mode: 'send', expected, text, sessionId: lock.id } as const);
        await finishReply(expected.chat.contactKey!, expected.latestId);
        if (r && 'sent' in r) return { ok: true };
        return r && 'error' in r ? { ok: false, reason: r.error, unclear: !!r.touched } : { ok: false, reason: 'WhatsApp tidak memberi hasil.', unclear: true };
      } catch {
        return { ok: false, reason: 'Koneksi ke tab WhatsApp terputus.', unclear: true };
      }
    },
  };
}

export const DONT_KNOW = {
  id: 'Maaf Kak, saya belum punya info pasti soal itu. Kalau ingin dijawab langsung oleh tim kami, ketik ADMIN ya.',
  en: 'Sorry, I do not have reliable information about that. Type ADMIN if you would like our team to answer.',
};

/** Writes an answer with the knowledge of the locked project and stores what was learned. Nothing is kept once stopped. */
async function answerFor(lock: SessionLock, key: string, chat: Pick<WhatsAppChat, 'messages'>, signal: AbortSignal, offline: (reason: string) => void, retryMs = 30_000): Promise<ChatAnswer> {
  const ask = () => answerChat(lock.projectId, chat.messages, undefined, { signal, threadKey: key });
  let reply = await ask();
  // An AI that is down says nothing about the customer: keep trying for about 5 minutes before a person gets the chat.
  for (let i = 0; reply.unavailable && i < 10 && !signal.aborted; i++) {
    offline(`AI tidak merespons, dicoba lagi otomatis. ${reply.reason}`);
    await wait(retryMs, signal);
    if (!signal.aborted) reply = await ask();
  }
  const row = await inbox.threads.get(key);
  if (signal.aborted || !row) return reply;
  await applyAnswer(key, reply);
  if (reply.noAnswer) {
    // Once an honest "I don't know" keeps the conversation open; a second one in a row goes to a person.
    const before = chat.messages.filter((m) => m.fromMe).at(-1)?.text ?? '';
    const text = isEnglish(chat.messages.at(-1)?.text ?? '') ? DONT_KNOW.en : DONT_KNOW.id;
    if (!before.startsWith(DONT_KNOW.id) && !before.startsWith(DONT_KNOW.en)) {
      const url = await helpLink(lock.projectId, chat.messages.at(-1)?.text ?? '', signal);
      if (signal.aborted) return reply;
      await inbox.threads.update(key, { reason: `Belum terjawab: ${reply.reason}` });
      reply = { ...reply, handoff: false, text: url ? `${text} ${text === DONT_KNOW.en ? 'This may help in the meantime:' : 'Sementara itu, mungkin info di sini membantu:'} ${url}` : text };
    }
  } else if (!reply.handoff && row.reason) await inbox.threads.update(key, { reason: '' });
  await rememberCustomer(lock.projectId, row.contactId, row.contact, chat.messages.at(-1)?.text ?? '', reply.decision?.recommendedProduct);
  return reply;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

const BUSY = 'Autopilot sudah aktif di jendela atau panel lain.';
export interface Timing { pollMs: number; settleMs: number; guardMs: number; retryMs?: number }
const TIMING: Timing = { pollMs: 1800, settleMs: 3000, guardMs: 1500 };

/**
 * Inbox Autopilot on the WhatsApp Web tab: answers new messages in private chats until stopped (Stop, the overlay
 * button, pause-all, manual mode) or until a session limit is reached. Shares the lock with single-chat Autopilot.
 */
export async function monitorWebInbox(lock: SessionLock, outer: AbortSignal, report: (e: InboxEvent) => void): Promise<string> {
  return navigator.locks.request('socialpilot-wa-autopilot', { ifAvailable: true }, async (free) => {
    if (!free) return BUSY;
    const page = pageOf({ tabId: await activateWhatsAppTab() }, lock);
    if (outer.aborted || !await page.control('start')) return 'Autopilot berhenti.';
    const guard = guardSession(lock, outer, () => page.control('check'));
    const release = () => { void page.control('stop').catch(() => false); };
    guard.signal.addEventListener('abort', release, { once: true });
    const pilot = new InboxAutopilot({
      listUnread: () => page.inPage(listUnreadInPage),
      open: (title) => page.inPage(openChatInPage, title),
      read: page.read,
      send: page.send,
      answer: (messages, key) => answerFor(lock, key, { messages }, guard.signal, (reason) => report({ kind: 'waiting', reason })),
      capture: async (chat) => {
        const key = await capture(lock.projectId, chat, lock.accountId);
        if (!(await isBlocked(key))) await inbox.threads.update(key, { automationStatus: 'autopilot' });
        return key;
      },
      isAdmin: isBlocked,
      markAdmin: handToAdmin,
      wasHandled: ({ chat, latestId }) => wasHandled(chat.contactKey!, latestId),
      claim: ({ chat, latestId }) => claimMessage(chat.contactKey!, latestId),
      quota: ({ chat, latestId }, reserve) => checkReply(lock.accountId, chat.contactKey!, DEFAULT_LIMITS, reserve ? latestId : undefined),
      active: guard.check,
      visible: page.visible,
      now: () => Date.now(),
      sleep: (ms) => wait(ms, guard.signal),
    }, { ...DEFAULT_LIMITS, maxReplies: lock.maxReplies, answerPending: lock.answerPending }, report);
    try {
      const why = await pilot.run();
      return guard.reason() || why;
    } finally {
      guard.dispose();
      await endThreads(lock.projectId);
      await page.control('stop').catch(() => false);
    }
  });
}

/** No thread keeps the "Autopilot" label once the session is over. */
async function endThreads(projectId: string) {
  await inbox.threads.where('brandId').equals(projectId).filter((t) => t.automationStatus === 'autopilot').modify({ automationStatus: 'copilot' });
}

export interface WebProgress { phase: 'waiting' | 'paused' | 'offline' | 'writing' | 'clicked'; count: number }

export async function monitorWebChat(
  lock: SessionLock, key: string, chat: WhatsAppChat, outer: AbortSignal, progress: (value: WebProgress) => void, timing: Timing = TIMING,
): Promise<string> {
  return navigator.locks.request('socialpilot-wa-autopilot', { ifAvailable: true }, async (free) => {
    if (!free) return BUSY;
    const page = pageOf(await activateBoundChat(chat), lock);
    const row = await inbox.threads.get(key);
    if (!row || row.brandId !== lock.projectId || row.contactId !== lock.contactKey) return 'Chat ini bukan milik project sesi. Baca ulang chat aktif.';
    if (outer.aborted || await isBlocked(key)) return outer.aborted ? 'Autopilot berhenti.' : 'Chat ini ditangani admin.';
    const initial = await page.read();
    if (!chat.contactKey || chat.contactKey !== initial.chat.contactKey || chat.contact !== initial.chat.contact) {
      return 'Chat sudah berubah. Baca ulang chat aktif.';
    }
    const session = new WebSession(initial, Date.now(), { ...lock, settleMs: timing.settleMs });
    if (session.reason) {
      if (session.reason.startsWith('Pelanggan')) await handToAdmin(key, session.reason, stopStatus(initial));
      return session.reason;
    }
    if (!await page.control('start')) return 'Autopilot berhenti.';
    const guard = guardSession(lock, outer, () => page.control('check'), timing.guardMs);
    const release = () => { void page.control('stop').catch(() => false); };
    guard.signal.addEventListener('abort', release, { once: true });
    const over = async () => !(await guard.check()) || await isBlocked(key);
    const stopped = () => guard.reason() || 'Chat ini ditangani admin.';
    let count = 0;
    /** Reads the chat, waiting while WhatsApp is out of sight. Undefined when the session ended meanwhile. */
    const look = async (): Promise<Snapshot | undefined> => {
      for (;;) {
        let paused = false;
        while (!(await page.visible())) {
          paused = true;
          progress({ phase: 'paused', count });
          if (await over()) return undefined;
          await wait(timing.guardMs, guard.signal);
        }
        if (paused) {
          await wait(timing.pollMs, guard.signal); // the page catches up on what it missed
          if (await over()) return undefined;
          progress({ phase: 'waiting', count });
        }
        try {
          return await page.read();
        } catch (e) {
          if (await page.visible()) throw e; // else it went out of sight just now
        }
      }
    };
    let previous = initial.latestId;
    try {
      await inbox.threads.update(key, { automationStatus: 'autopilot' });
      progress({ phase: 'waiting', count });
      for (;;) {
        await wait(timing.pollMs, guard.signal);
        if (await over()) return stopped();
        const snap = await look();
        if (!snap) return stopped();
        const limit = await checkReply(lock.accountId, chat.contactKey, DEFAULT_LIMITS);
        const decision = session.observe(snap, Date.now(), limit === 'gap');
        if (snap.chat.contactKey === chat.contactKey && previous !== snap.latestId) {
          await capture(lock.projectId, snap.chat, lock.accountId);
          previous = snap.latestId;
        }
        if (decision === 'stop') {
          if (session.reason.startsWith('Pelanggan')) await handToAdmin(key, session.reason, stopStatus(snap));
          return session.reason;
        }
        if (decision !== 'reply' || await wasHandled(chat.contactKey, snap.latestId)) continue;
        if (limit === 'account') return 'Batas balasan per jam untuk akun ini tercapai.';
        if (limit === 'contact') {
          const reason = 'Batas balasan per pelanggan per jam tercapai.';
          await handToAdmin(key, reason);
          return reason;
        }
        progress({ phase: 'writing', count });
        const reply = await answerFor(lock, key, snap.chat, guard.signal, () => progress({ phase: 'offline', count }), timing.retryMs);
        if (await over()) return stopped();
        if (reply.handoff || !reply.text) {
          await claimMessage(chat.contactKey, snap.latestId);
          await handToAdmin(key, reply.reason || 'Perlu admin.');
          return reply.reason || 'Perlu admin.';
        }
        const latest = await look();
        if (!latest) return stopped();
        if (latest.chat.contactKey !== chat.contactKey || latest.chat.contact !== chat.contact) {
          await handToAdmin(key, 'Balasan dibuang karena chat berpindah. Pesan ini belum dijawab.', 'check');
          return 'Chat berpindah. Balasan dibuang.';
        }
        if (latest.latestId !== snap.latestId) {
          progress({ phase: 'waiting', count });
          continue;
        }
        if (await over()) return stopped();
        // Taken before the click: whatever happens next, this message is never answered a second time.
        const denied = await checkReply(lock.accountId, chat.contactKey, DEFAULT_LIMITS, snap.latestId);
        if (denied === 'duplicate') continue;
        if (denied) return 'Batas balasan atau jeda aktif.';
        if (await over()) return stopped();
        // Keep the composer on one line. Rich text editors may add extra paragraph
        // breaks, invalidating the exact-text check before the send button is clicked.
        const sent = await page.send(snap, reply.text + SIGNATURE);
        if (!sent.ok) {
          if (sent.unclear) await handToAdmin(key, `Status kirim tidak jelas: ${sent.reason}`, 'check');
          return sent.reason ?? 'Periksa WhatsApp sebelum membalas lagi.';
        }
        count++;
        progress({ phase: 'clicked', count });
        await wait(timing.pollMs, guard.signal);
        const after = await look().catch(() => undefined);
        if (!confirmedReply(after, snap, reply.text + SIGNATURE)) {
          await handToAdmin(key, UNSEEN, 'check');
          return UNSEEN;
        }
      }
    } finally {
      guard.dispose();
      await endThreads(lock.projectId);
      await page.control('stop').catch(() => false);
    }
  });
}

const stopStatus = (snap: Snapshot) => {
  const run: string[] = [];
  for (let i = snap.chat.messages.length - 1; i >= 0 && !snap.chat.messages[i].fromMe; i--) run.push(snap.chat.messages[i].text);
  return run.some((t) => STOP_WORDS.test(t.normalize('NFKC'))) ? 'stopped' as const : 'admin' as const;
};
