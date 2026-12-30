/**
 * Inbox Autopilot for WhatsApp Web: answers every unread private chat, one at a time.
 *
 * Each cycle: if the open chat ends with a new customer message, answer it; otherwise open the first unread private
 * chat from the chat list. Every reply goes through the same checks as single-chat Autopilot (answerChat: knowledge
 * only, transactions/complaints/sensitive data → admin) and the same send guard (inspectChat 'send': the snapshot must
 * still match and the last message must be incoming).
 *
 * Limits: one reply per customer message, a gap between sends, per-contact and per-hour caps. Chats marked Admin,
 * groups, and customers who wrote STOP/ADMIN are skipped. The stop button overlay and the session limits still apply.
 *
 * Messages that were already waiting when the session started are left to the user unless `answerPending` is on.
 */
import type { Snapshot, WhatsAppChat } from '@/content/whatsapp';
import type { ChatAnswer } from './engine';
import { STOP_WORDS, type ReplyLimit } from './inbox';
import { SIGNATURE } from './text';

export { SIGNATURE };

export const OPT_OUT = /\b(?:stop|admin|berhenti|unsubscribe|opt[\s-]?out|jangan (?:hubungi|balas|kirim)|do not (?:contact|reply)|human agent|agen manusia)\b/i;
/** Short closing acknowledgements (with emoji or repeated letters) that do not ask anything. */
const ACK_WORDS = /^(?:o+k+[eiy]*|oke+|sip+|siap+|baik|noted|done|mantap+|thanks?|thx|tq|ty|makasih+|teri?ma? ?kasih|trims)(?:\s*(?:ya|kak|ka|bang|abang|pak|bu|min|banyak))*$/i;
export function isAck(text: string): boolean {
  // Emoji (with skin tones / joiners) and punctuation removed first: "Terima kasih banyak ya ka🙏" → words only.
  const words = text.replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\uFE0F/gu, ' ').replace(/[.!,~]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words === '' ? text.trim() !== '' : ACK_WORDS.test(words);
}

export interface InboxLimits {
  /** wait between two sends */
  gapMs: number;
  perHour: number;
  perContactPerHour: number;
  /** a customer message must stay unchanged this long before it is answered */
  settleMs: number;
  maxReplies: number;
  answerPending: boolean;
}
export interface Unread { title: string; count: number; pinned?: boolean }
/** unclear: the message may have been sent; it is never sent again and a person must check */
export interface SendResult { ok: boolean; reason?: string; unclear?: boolean }
export const DEFAULT_LIMITS: InboxLimits = { gapMs: 20_000, perHour: 30, perContactPerHour: 5, settleMs: 3_000, maxReplies: 15, answerPending: false };

export interface InboxDeps {
  /** chats with an unread badge, top first; null while the list is not readable yet */
  listUnread(): Promise<Unread[] | null>;
  /** opens the chat whose title is exactly `title`; false when not found or ambiguous */
  open(title: string): Promise<boolean>;
  /** the open chat; throws with a readable message (group, no chat, not text…) */
  read(): Promise<Snapshot>;
  send(expected: Snapshot, text: string): Promise<SendResult>;
  answer(messages: WhatsAppChat['messages'], key: string): Promise<ChatAnswer>;
  /** saves the chat in the local inbox, returns its key */
  capture(chat: WhatsAppChat): Promise<string>;
  isAdmin(key: string): Promise<boolean>;
  markAdmin(key: string, reason: string, status?: 'admin' | 'stopped' | 'check'): Promise<void>;
  /** was this message answered before (also before a restart)? */
  wasHandled(snap: Snapshot): Promise<boolean>;
  /** takes the message; false when it was already taken */
  claim(snap: Snapshot): Promise<boolean>;
  /** Production storage checks both rolling limits and takes the message atomically. */
  quota?(snap: Snapshot, reserve: boolean): Promise<ReplyLimit | undefined>;
  /** false once the user stopped (overlay button, Stop, manual mode) */
  active(): Promise<boolean>;
  /** can WhatsApp be seen? Its page does not work out of sight; the session then pauses. Absent = always. */
  visible?(): Promise<boolean>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export type InboxEvent =
  | { kind: 'idle' }
  | { kind: 'opening'; contact: string }
  | { kind: 'writing'; contact: string }
  | { kind: 'sent'; contact: string; count: number }
  | { kind: 'skipped'; contact: string; reason: string }
  | { kind: 'waiting'; reason: string };

export const PAUSED = 'Dijeda: tab WhatsApp tidak terlihat. Lanjut otomatis saat tabnya terlihat lagi.';

/** True only when the time WhatsApp shows is certainly before `start` (day/month order is unknown, minutes are rounded). */
export function sentBefore(shown: string | undefined, start: number): boolean {
  const t = shown?.match(/(\d{1,2})[.:](\d{2})(?:[.:]\d{2})?\s*([ap])?\.?m?/i);
  const d = shown?.match(/(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})/);
  if (!t || !d) return false;
  const hour = (Number(t[1]) % (t[3] ? 12 : 24)) + (t[3]?.toLowerCase() === 'p' ? 12 : 0);
  const [a, b, c] = d.slice(1).map(Number);
  const options = a > 31 ? [[a, b, c]] : [[c, b, a], [c, a, b]];
  const times = options.filter(([, m, day]) => m >= 1 && m <= 12 && day >= 1 && day <= 31)
    .map(([y, m, day]) => new Date(y < 100 ? 2000 + y : y, m - 1, day, hour, Number(t[2]), 59, 999).getTime());
  return times.length > 0 && times.every((x) => x < start);
}

/** Below this many rows WhatsApp shows the whole list, so a chat that is missing was read by someone. */
const FULL_LIST = 12;

export class InboxAutopilot {
  /** contactKey → the last customer message id we handled (answered, handed off or skipped) */
  private handled = new Map<string, string>();
  /** chats opened by this session because of a new message */
  private mine = new Set<string>();
  /** title → unread count of chats that were already waiting when the session started */
  private pending = new Map<string, number>();
  private started?: number;
  /** title → time until which it is not opened again (groups, unreadable chats) */
  private skipUntil = new Map<string, number>();
  private sent: { at: number; key: string }[] = [];
  private halted = '';
  count = 0;

  constructor(private deps: InboxDeps, private limits: InboxLimits = DEFAULT_LIMITS, private report: (e: InboxEvent) => void = () => {}) {}

  /** Runs until `active()` turns false. Returns why it stopped. */
  async run(): Promise<string> {
    while (await this.deps.active()) {
      if (this.count >= this.limits.maxReplies) return `Batas ${this.limits.maxReplies} balasan per sesi tercapai.`;
      try {
        await this.cycle();
      } catch (e) {
        this.report({ kind: 'waiting', reason: (e as Error).message });
      }
      if (this.halted) return this.halted;
      await this.deps.sleep(4_000);
    }
    return 'Autopilot semua chat berhenti.';
  }

  /** Reads the open chat, waiting while WhatsApp is out of sight. Undefined when the session ended meanwhile. */
  private async look(): Promise<Snapshot | undefined> {
    const hidden = async () => !!this.deps.visible && !(await this.deps.visible());
    for (;;) {
      let paused = false;
      while (await hidden()) {
        paused = true;
        this.report({ kind: 'waiting', reason: PAUSED });
        if (!(await this.deps.active())) return undefined;
        await this.deps.sleep(1_500);
      }
      if (paused) {
        await this.deps.sleep(1_500); // the page catches up on what it missed
        if (!(await this.deps.active())) return undefined;
      }
      try {
        return await this.deps.read();
      } catch (e) {
        if (!(await hidden())) throw e; // else it went out of sight just now
      }
    }
  }

  /** One step: answer the open chat if needed, else open the next unread chat. */
  async cycle(): Promise<void> {
    if (this.halted || this.count >= this.limits.maxReplies || !(await this.deps.active())) return;
    // Not a wait here: the caller comes back every few seconds anyway.
    if (this.deps.visible && !(await this.deps.visible())) return this.report({ kind: 'waiting', reason: PAUSED });
    let unreadable = '';
    const open = await this.deps.read().catch((e: Error) => { unreadable = e.message; return undefined; });
    const unread = await this.deps.listUnread();
    if (this.started === undefined) {
      if (!unread) return this.report({ kind: 'waiting', reason: 'Menunggu daftar chat WhatsApp.' });
      this.started = this.deps.now();
      if (!this.limits.answerPending) for (const u of unread) this.pending.set(u.title, u.count);
    }
    const id = open?.chat.contactKey;
    if (open && id) {
      // A chat somebody else opened: what is in it was there before we looked.
      if (!this.limits.answerPending && !this.mine.has(id) && !this.handled.has(id)) this.handled.set(id, open.latestId);
      if (this.needsAnswer(open)) return this.process(open);
    }

    // An unreadable list is not an empty one: chats that were already waiting would count as new afterwards.
    if (!unread) return this.report({ kind: 'waiting', reason: 'Menunggu daftar chat WhatsApp.' });
    const now = this.deps.now();
    const title = this.fresh(unread).find((t) => (this.skipUntil.get(t) ?? 0) <= now);
    // No chat or a group being open is normal; a private chat that cannot be read must not look like "nothing new".
    if (!title) return this.report(/^(?:Gulir|Pesan terakhir|Arah)/.test(unreadable) ? { kind: 'waiting', reason: `Chat yang terbuka tidak dapat dibaca. ${unreadable}` } : { kind: 'idle' });
    this.report({ kind: 'opening', contact: title });
    if (!(await this.deps.active())) return;
    if (!(await this.deps.open(title))) return this.skip(title, 'Chat tidak dapat dibuka.');
    await this.deps.sleep(2_500);
    let snap: Snapshot | undefined;
    try {
      snap = await this.look();
    } catch (e) {
      return this.skip(title, (e as Error).message);
    }
    if (!snap) return;
    if (snap.chat.contact !== title) return this.skip(title, 'Chat yang terbuka berbeda.');
    if (snap.chat.contactKey) this.mine.add(snap.chat.contactKey);
    if (!this.needsAnswer(snap)) return;
    if (!this.limits.answerPending && sentBefore(snap.latestTime, this.started)) {
      this.handled.set(snap.chat.contactKey!, snap.latestId);
      return this.report({ kind: 'skipped', contact: title, reason: 'Pesan sudah ada sebelum sesi dimulai.' });
    }
    await this.process(snap);
  }

  /** Titles with a message that arrived during this session. */
  private fresh(list: Unread[]): string[] {
    const titles = new Set(list.map((u) => u.title));
    if (list.length < FULL_LIST) for (const t of this.pending.keys()) if (!titles.has(t)) this.pending.delete(t);
    let belowOld = false;
    return list.filter((u) => {
      const before = this.pending.get(u.title);
      if (before !== undefined && u.count > before) this.pending.delete(u.title);
      else if (before !== undefined) {
        belowOld ||= !u.pinned;
        return false;
      } else if (belowOld && !u.pinned) {
        // The list is sorted by time and only shows part of it: anything under a waiting chat is older still.
        this.pending.set(u.title, u.count);
        return false;
      }
      return true;
    }).map((u) => u.title);
  }

  private skip(title: string, reason: string) {
    this.skipUntil.set(title, this.deps.now() + 30 * 60_000);
    this.report({ kind: 'skipped', contact: title, reason });
  }

  private needsAnswer({ chat, latestId }: Snapshot): boolean {
    const last = chat.messages.at(-1);
    return !!chat.contactKey && !!last && !last.fromMe && this.handled.get(chat.contactKey) !== latestId;
  }

  private async done(snap: Snapshot) {
    this.handled.set(snap.chat.contactKey!, snap.latestId);
    await this.deps.claim(snap);
  }

  private async process(snap: Snapshot): Promise<void> {
    const contact = snap.chat.contact;
    if (await this.deps.wasHandled(snap)) {
      this.handled.set(snap.chat.contactKey!, snap.latestId);
      return this.report({ kind: 'skipped', contact, reason: 'Pesan ini sudah pernah ditangani.' });
    }
    const key = await this.deps.capture(snap.chat);
    if (await this.deps.isAdmin(key)) {
      await this.done(snap);
      return this.report({ kind: 'skipped', contact, reason: 'Ditandai perlu admin.' });
    }
    // Any customer message since our last reply asking to stop or for a person ends automatic replies for this chat.
    for (let i = snap.chat.messages.length - 1; i >= 0 && !snap.chat.messages[i].fromMe; i--) {
      const text = snap.chat.messages[i].text.normalize('NFKC').replace(/[\u200B-\u200F\uFEFF]/g, '');
      if (OPT_OUT.test(text)) {
        await this.deps.markAdmin(key, 'Pelanggan meminta berhenti atau berbicara dengan admin.', STOP_WORDS.test(text) ? 'stopped' : 'admin');
        await this.done(snap);
        return this.report({ kind: 'skipped', contact, reason: 'Pelanggan meminta admin atau STOP.' });
      }
    }
    // "Siap", "ok", "terima kasih": a closing acknowledgement needs no reply (a sales pitch there reads like a bot).
    const lastText = snap.chat.messages.at(-1)!.text.trim();
    if (isAck(lastText)) {
      await this.done(snap);
      return this.report({ kind: 'skipped', contact, reason: 'Hanya ucapan singkat; tidak perlu dibalas.' });
    }
    // The customer may still be typing a second message: wait until the chat is unchanged.
    await this.deps.sleep(this.limits.settleMs);
    const settled = await this.deps.read();
    if (settled.latestId !== snap.latestId || settled.chat.contactKey !== snap.chat.contactKey || !(await this.deps.active())) return;

    const now = this.deps.now();
    this.sent = this.sent.filter((s) => now - s.at < 3_600_000);
    const last = this.sent.at(-1);
    const limit = await this.deps.quota?.(settled, false);
    if (limit === 'account' || this.sent.length >= this.limits.perHour) return this.report({ kind: 'waiting', reason: `Batas ${this.limits.perHour} balasan per jam tercapai.` });
    if (limit === 'contact' || this.sent.filter((s) => s.key === key).length >= this.limits.perContactPerHour) {
      await this.deps.markAdmin(key, `Lebih dari ${this.limits.perContactPerHour} balasan otomatis dalam 1 jam.`);
      await this.done(snap);
      return this.report({ kind: 'skipped', contact, reason: 'Terlalu banyak balasan otomatis; diserahkan ke admin.' });
    }
    if (limit || (last && now - last.at < this.limits.gapMs)) return this.report({ kind: 'waiting', reason: 'Jeda antar-balasan.' });

    this.report({ kind: 'writing', contact });
    const reply = await this.deps.answer(settled.chat.messages, key);
    if (!(await this.deps.active())) return;
    if (reply.handoff || !reply.text) {
      await this.deps.markAdmin(key, reply.reason || 'Perlu admin.');
      await this.done(settled);
      return this.report({ kind: 'skipped', contact, reason: reply.reason || 'Perlu admin.' });
    }
    // The chat must be exactly as it was when the answer was written.
    const latest = await this.look().catch(() => null);
    if (latest === undefined) return;
    if (!latest || latest.chat.contactKey !== settled.chat.contactKey || latest.chat.contact !== settled.chat.contact) {
      await this.deps.markAdmin(key, 'Balasan dibuang karena chat berpindah. Pesan ini belum dijawab.', 'check');
      await this.done(settled);
      return this.report({ kind: 'skipped', contact, reason: 'Chat berpindah; balasan dibuang.' });
    }
    if (latest.latestId !== settled.latestId) return;
    if (await this.deps.isAdmin(key) || !(await this.deps.active())) return;
    // Taken before the click: whatever happens next, this message is never answered a second time.
    const denied = this.deps.quota ? await this.deps.quota(latest, true) : await this.deps.claim(latest) ? undefined : 'duplicate';
    if (denied && denied !== 'duplicate') return this.report({ kind: 'waiting', reason: 'Batas balasan atau jeda aktif.' });
    this.handled.set(latest.chat.contactKey!, latest.latestId);
    if (denied) return this.report({ kind: 'skipped', contact, reason: 'Pesan ini sudah pernah ditangani.' });
    if (await this.deps.isAdmin(key) || !(await this.deps.active())) return;
    const r = await this.deps.send(settled, reply.text + SIGNATURE).catch((): SendResult => ({ ok: false, unclear: true, reason: UNSEEN }));
    if (!r.ok) {
      const reason = r.reason ?? 'Pengiriman dibatalkan.';
      if (r.unclear) {
        this.halted = `Status kirim tidak jelas: ${reason}`;
        await this.deps.markAdmin(key, this.halted, 'check');
      }
      return this.report({ kind: 'skipped', contact, reason });
    }
    this.sent.push({ at: this.deps.now(), key });
    this.count++;
    this.report({ kind: 'sent', contact, count: this.count });
    await this.deps.sleep(2_500);
    const after = await this.look().catch(() => undefined);
    if (!confirmedReply(after, latest, reply.text + SIGNATURE)) {
      this.halted = UNSEEN;
      await this.deps.markAdmin(key, UNSEEN, 'check');
    } else await this.deps.capture(after!.chat);
  }
}
export function confirmedReply(after: Snapshot | undefined, before: Snapshot, text: string): boolean {
  if (!after || after.chat.contactKey !== before.chat.contactKey || after.latestId === before.latestId) return false;
  const last = after.chat.messages.at(-1);
  return !!last?.fromMe && last.text.includes(text.trim());
}
export const UNSEEN = 'Tombol kirim diklik, tetapi pesannya belum terlihat di chat. Periksa WhatsApp; pesan tidak dikirim ulang.';

// ---- Page functions (run inside web.whatsapp.com by chrome.scripting; keep them self-contained) ----

export function listUnreadInPage(): Unread[] | null {
  const pane = document.querySelector('#pane-side');
  if (!pane || document.visibilityState !== 'visible') return null;
  // The chat list only renders ~20 rows, so unread chats further down are never seen (checked live 2026-12-21).
  // Switch WhatsApp's own "Unread" filter on; the list re-renders, so read it on the next cycle.
  const unreadFilter = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .find((b) => !b.closest('#pane-side, #main') && /^(unread|belum dibaca)\s*\d*$/i.test(b.textContent?.trim() ?? ''));
  if (unreadFilter && unreadFilter.getAttribute('aria-pressed') === 'false') {
    unreadFilter.click();
    return null;
  }
  return Array.from(pane.querySelectorAll('[role="row"]'))
    .filter((r) => r.querySelector('[data-testid="icon-unread-count"]') && !r.querySelector('[data-testid="message-yourself-row"]'))
    .map((r) => ({
      title: (r.querySelector('[data-testid="cell-frame-title"] span[title], span[title]')?.getAttribute('title') ?? '').trim(),
      count: Number(r.querySelector('[data-testid="icon-unread-count"]')?.textContent?.replace(/\D/g, '')) || 1,
      pinned: !!r.querySelector('[data-icon^="pinned"], [data-testid*="pinned"]'),
    }))
    .filter((u) => u.title);
}

/** Presses WhatsApp's own "scroll to latest" button; the open chat can only be read at its end. */
export function toLatestInPage(): void {
  const icon = document.querySelector('#main [data-icon="down"], #main [data-testid="down"]');
  icon?.closest<HTMLElement>('button, [role="button"]')?.click();
}

export function openChatInPage(title: string): boolean {
  const pane = document.querySelector('#pane-side');
  if (!pane) return false;
  const rows = Array.from(pane.querySelectorAll('[role="row"]')).filter((r) =>
    (r.querySelector('[data-testid="cell-frame-title"] span[title], span[title]')?.getAttribute('title') ?? '').trim() === title);
  if (rows.length !== 1) return false;
  const target = (rows[0].querySelector('[data-testid="cell-frame-container"]') ?? rows[0]) as HTMLElement;
  const r = target.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, button: 0, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
  for (const type of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, at));
  return true;
}
