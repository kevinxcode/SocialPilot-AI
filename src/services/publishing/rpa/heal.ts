/**
 * Self-repair for renamed buttons (content-script side, no chrome.* APIs).
 *
 * When the built-in selectors miss a control, a local model picks one from a short list of elements. The model never
 * decides alone: `collect` offers only visible, enabled elements in the right place whose name is not on a deny list,
 * and a stored rule goes through the same filter every time it is used.
 */
import { isHidden, labelOf, visibleText } from './dom';
import { FBGROUP } from './selectors/fbgroup';
import { THREADS } from './selectors/threads';

/** Where the self-repair is used. */
export const HEAL_PLATFORMS = ['threads', 'fbgroup'] as const;
export type HealPlatform = (typeof HEAL_PLATFORMS)[number];
export const canHeal = (p: string): p is HealPlatform => (HEAL_PLATFORMS as readonly string[]).includes(p);
const POSTS: Record<HealPlatform, string> = { threads: THREADS.postContainer, fbgroup: FBGROUP.postContainer };

export const HEAL_STEPS = ['composerOpen', 'textbox', 'postButton', 'replyButton', 'replyExpand', 'replySend'] as const;
export type HealStep = (typeof HEAL_STEPS)[number];
export const HEAL_BY = ['label', 'text', 'tag'] as const;
/** How an element is recognised again: its accessible name, its visible text, or (text fields) its kind. */
export interface HealRef {
  step: HealStep;
  by: (typeof HEAL_BY)[number];
  name: string;
}
export interface StoredRef extends HealRef {
  id: string;
}
/** What the model sees of one element. */
export interface HealElement {
  id: number;
  role: string;
  name: string;
}
export interface HealReport {
  /** ids of stored rules that found an element */
  used: string[];
  /** new rules, not proven yet */
  healed: HealRef[];
}
export type HealAsk = (step: HealStep, elements: HealElement[]) => Promise<number>;

interface Candidate extends HealRef {
  el: HTMLElement;
  /** shown to the model */
  shown: string;
}

const words = (list: string) => new RegExp(`(^|[^\\p{L}])(${list})($|[^\\p{L}])`, 'iu');
const NEVER = words(
  'hapus|delete|remove|batal|batalkan|cancel|tutup|close|buang|discard|simpan|save|draf|draft|laporkan|report|blokir|block|bisukan|mute|keluar|log ?out|masuk|log ?in|sign (in|up|out)|daftar|ikuti|mengikuti|follow|following|unfollow|pengaturan|settings|lainnya|more|menu|kembali|back|beli|buy|bayar|pay',
);
const SEND_NEVER = words(
  'tambah|tambahkan|add|attach|lampirkan|media|gif|emoji|poll|polling|jajak|topik|topic|tag|lokasi|location|jadwal|jadwalkan|schedule|expand|perluas|siapa|anyone|everyone|semua orang|options|opsi|gambar|foto|image|photo|video|audio|voice|suara|teks|text|markdown|alt|spoiler|undo|urungkan|tandai|orang|people|perasaan|feeling|check in|anonim|anonymous|anonymously|latar|background|acara|event|undang|invite|gabung|join|jual|sell|publik|public|privat|private|teman|friends|audiens|audience',
);
const STEP_NEVER: Record<HealStep, RegExp | null> = {
  textbox: null,
  postButton: SEND_NEVER,
  replySend: SEND_NEVER,
  replyButton: words('suka|like|unlike|disukai|repost|posting ulang|bagikan|share|kirim|send|terjemahkan|translate|quote|kutip|lihat|view'),
  replyExpand: words('kirim|send|post|posting|balas|reply|terbitkan|publish|bagikan|share|tambah|tambahkan|add|attach|lampirkan|media|gif|emoji|poll|polling|gambar|foto|image|photo|video|suka|like|repost|terjemahkan|translate'),
  composerOpen: words(
    'cari|search|beranda|home|profil|profile|aktivitas|activity|notifikasi|notifications?|pesan|messages?|suka|like|repost|posting ulang|balas|reply|edit|insights?|refresh|muat|kolom|column|feed|untuk anda|for you|terjemahkan|translate|beralih|switch|foto|photo|video|polling|poll|undang|invite|gabung|bergabung|join|joined|anonim|anonymous|anonymously|anggota|members|tentang|about|diskusi|discussion|acara|events?|file|files|berkas|unggulan|featured|reels?|jual|sell|komentar|comment|jawab|answer|perasaan|feeling',
  ),
};

/** Per command; each question may take up to a minute. */
const MAX_ASKS = 2;
const MAX_NAME = 40;
/** "Bagikan pendapat Anda…" opens the composer of a group; a bare "Bagikan" shares the page. */
const BARE_SHARE = /^(bagikan|share)$/i;
const MAX_ELEMENTS = 40;
const BUTTONS = 'button, [role="button"], a:not([href])'; // real links leave the page
const FIELDS = 'textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]:not(input)';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** "Balas 12" → "Balas": counters change. */
const stable = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/(^|\s)\d[\d.,]*\s?(rb|jt|k|m)?$/i, '').trim();

/** Elements that may fulfil a step inside `scope`. Everything unsafe is left out here, before any model or rule. */
export function collect(step: HealStep, scope: ParentNode, platform: HealPlatform = 'threads'): Candidate[] {
  const field = step === 'textbox';
  const out: Candidate[] = [];
  for (const el of Array.from(scope.querySelectorAll<HTMLElement>(field ? FIELDS : BUTTONS))) {
    if (isHidden(el) || el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled) continue;
    if (field) {
      const name = el.tagName === 'TEXTAREA' ? 'textarea' : el.hasAttribute('contenteditable') ? 'contenteditable' : 'textbox';
      out.push({ el, step, by: 'tag', name, shown: stable(labelOf(el) || el.getAttribute('placeholder') || name).slice(0, 80) });
      continue;
    }
    // Opening the composer never happens from inside a window or somebody's post.
    if (step === 'composerOpen' && el.closest(`[role="dialog"], ${POSTS[platform]}`)) continue;
    const label = stable(labelOf(el));
    const name = label || stable(visibleText(el));
    if (!name || name.length > MAX_NAME || NEVER.test(name) || STEP_NEVER[step]?.test(name)) continue;
    if (step === 'composerOpen' && BARE_SHARE.test(name)) continue;
    out.push({ el, step, by: label ? 'label' : 'text', name, shown: name });
  }
  const twin = (a: Candidate, b: Candidate) => a !== b && a.by === b.by && same(a.name, b.name);
  // Two equal names: for opening either will do, for typing and sending it would be a guess.
  const opens = step === 'composerOpen' || step === 'replyButton' || step === 'replyExpand';
  return out.filter((c, i) => !out.some((o, j) => twin(c, o) && (!opens || j < i))).slice(0, MAX_ELEMENTS);
}

export class Healer {
  private used = new Set<string>();
  private healed: HealRef[] = [];
  constructor(
    private rules: StoredRef[],
    private ask: HealAsk,
    readonly platform: HealPlatform = 'threads',
  ) {}
  private asksLeft = MAX_ASKS;
  /** A new command on the same page: what was found stays known, the questions start again. */
  refill(): this {
    this.asksLeft = MAX_ASKS;
    return this;
  }

  /** The element a learned rule points at, if it is on the page. */
  known(step: HealStep, scope: ParentNode): HTMLElement | null {
    const refs: (HealRef & { id?: string })[] = [...this.healed, ...this.rules].filter((r) => r.step === step);
    if (!refs.length) return null;
    const list = collect(step, scope, this.platform);
    for (const r of refs) {
      const hit = list.find((c) => c.by === r.by && same(c.name, r.name));
      if (!hit) continue;
      if (r.id) this.used.add(r.id);
      return hit.el;
    }
    return null;
  }

  /** Asks the model. Null when it is unsure, unreachable, or the page changed meanwhile. */
  async heal(step: HealStep, scope: ParentNode): Promise<HTMLElement | null> {
    const list = collect(step, scope, this.platform);
    if (!list.length || this.asksLeft <= 0) return null;
    this.asksLeft--;
    const id = await this.ask(step, list.map((c, i) => ({ id: i, role: step === 'textbox' ? 'textbox' : 'button', name: c.shown }))).catch(() => -1);
    const c = list[id];
    if (!c || !collect(step, scope, this.platform).some((now) => now.el === c.el && now.by === c.by && same(now.name, c.name))) return null;
    this.healed.push({ step, by: c.by, name: c.name });
    return c.el;
  }

  report(): HealReport {
    return { used: [...this.used], healed: this.healed };
  }
}
