import type { Snapshot } from '@/content/whatsapp';

export interface WebLimits { maxReplies: number; maxMinutes: number; answerPending: boolean; settleMs?: number }

const optOut = /\b(?:stop|admin|berhenti|unsubscribe|opt[\s-]?out|jangan (?:hubungi|balas|kirim)|do not (?:contact|reply)|human agent|agen manusia)\b/i;

/** One explicitly armed conversation. Every reply grant consumes its slot before any external work. */
export class WebSession {
  private readonly key: string | undefined;
  private readonly contact: string;
  private readonly expires: number;
  private readonly seen = new Set<string>();
  private pending?: { id: string; text: string; since: number };
  private grants = 0;
  private stopped = '';

  constructor(initial: Snapshot, now: number, private limits: WebLimits = { maxReplies: 15, maxMinutes: 60, answerPending: false }) {
    this.key = initial.chat.contactKey;
    this.contact = initial.chat.contact;
    this.expires = now + limits.maxMinutes * 60_000;
    // What was already in the chat stays for the user, unless they asked to have waiting messages answered as well.
    if (!limits.answerPending || initial.chat.messages.at(-1)?.fromMe) this.seen.add(initial.latestId);
    this.observe(initial, now);
  }

  get reason(): string {
    return this.stopped;
  }

  private stop(reason: string): 'stop' {
    this.stopped = reason;
    return 'stop';
  }

  observe({ chat, latestId }: Snapshot, now: number, waitingForGap = false): 'ignore' | 'reply' | 'stop' {
    if (this.stopped) return 'stop';
    if (now >= this.expires) return this.stop(`Sesi berakhir setelah ${this.limits.maxMinutes} menit.`);
    if (this.grants >= this.limits.maxReplies) return this.stop(`Batas ${this.limits.maxReplies} balasan per sesi tercapai.`);
    if (!this.contact || chat.contact !== this.contact || chat.contactKey !== this.key) {
      return this.stop('Percakapan berubah.');
    }
    const last = chat.messages.at(-1);
    if (!last?.text.trim() || !latestId) return this.stop('Pesan terakhir tidak dapat dikenali.');
    // A second incoming message between polls must not obscure a STOP.
    for (let i = chat.messages.length - 1; i >= 0 && !chat.messages[i].fromMe; i--) {
      if (optOut.test(chat.messages[i].text.normalize('NFKC').replace(/[\u200B-\u200F\uFEFF]/g, ''))) {
        return this.stop('Pelanggan meminta berhenti atau berbicara dengan admin.');
      }
    }
    if (this.pending && this.pending.id !== latestId) {
      this.seen.add(this.pending.id);
      this.pending = undefined;
    }
    if (last.fromMe || this.seen.has(latestId)) {
      this.seen.add(latestId);
      this.pending = undefined;
      return 'ignore';
    }
    if (!this.pending || this.pending.text !== last.text) {
      this.pending = { id: latestId, text: last.text, since: now };
      return 'ignore';
    }
    if (waitingForGap || now - this.pending.since < (this.limits.settleMs ?? 3000)) return 'ignore';
    this.seen.add(latestId);
    this.pending = undefined;
    this.grants++;
    return 'reply';
  }
}
