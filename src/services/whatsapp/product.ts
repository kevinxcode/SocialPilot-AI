/** Product intelligence: which product and what kind of question. Deterministic; the engine asks AI only when this is unsure. */
import { clean } from './text';

export interface ProductInfo {
  id: string; name: string; keywords?: string[]; /** productFacts() text */ facts: string;
  /** Only populated from the active, recently verified product. Never infer this from prose. */
  verifiedSignupUrl?: string;
}
export const SIGNUP = /\b(?:daftar(?:nya)?|mendaftar|pendaftaran|registrasi|register|sign[ -]?up|create an account|buat akun)\b/i;
export type Intent = 'greeting' | 'identity' | 'price' | 'howto' | 'feature' | 'compare' | 'general';

export interface ProductDecision {
  projectId: string;
  productId?: string;
  intent: Intent;
  /** 0-1 */
  confidence: number;
  customerNeed: string;
  recommendedProduct?: string;
  /** titles of the sources the answer cites */
  knowledgeSources: string[];
  requiresClarification: boolean;
  requiresHuman: boolean;
  /** products being compared */
  compare?: string[];
}

const GREETING = /^(?:(?:hal+o+|hai+|hi+|hey|hello|permisi|p|tes|test|ass?alamu ?'?alaikum(?: w\w*\.? ?w\w*\.?)?|selamat (?:pagi|siang|sore|malam)|good (?:morning|afternoon|evening)|pagi|siang|sore|malam)(?:\s+(?:kak|ka|min|admin|bang|pak|bu|gan|sis|there))?[\s,.!🙏👋]*)+$/iu;
const OPENING = new RegExp(String.raw`^(?:(?:hal+o+|hai+|hi+|permisi|p|ass?alamu ?'?alaikum|selamat (?:pagi|siang|sore|malam)|pagi|siang|sore|malam|kak|ka|min|admin|bang|pak|bu)[\s,.!]+)*` +
  String.raw`(?:(?:saya|aku|sy|kami)\s+)?(?:(?:mau|ingin|pengen|izin|ijin|boleh|numpang|bisa)\s+)+(?:ber)?tanya(?:[\s-]*tanya)?(?:\s+(?:dong|dulu|kak|ka|min|ya|sedikit|nih))*` +
  String.raw`(?:\s+(?:tentang|soal|mengenai|seputar|terkait)\s+(.{1,60}?))?[\s.!?🙏]*$`, 'iu');
const FILLER = new Set('aplikasi aplikasinya app produk produknya layanan ini nya kak ka min dong ya dulu'.split(' '));
/** "Saya mau tanya tentang <our product>": announces a question without asking one. */
export function isOpening(message: string, names: string[]): boolean {
  const m = clean(message).match(OPENING);
  if (!m) return false;
  const known = new Set(names.flatMap((n) => norm(n).trim().split(' ')));
  return !m[1] || norm(m[1]).trim().split(' ').every((w) => known.has(w) || FILLER.has(w));
}

const IDENTITY = /\b(?:ini|kamu|anda|kakak|kak|lagi (?:chat|bicara) sama)\b.{0,20}\b(?:bot|robot|ai|manusia|mesin|orang asli)\b.{0,12}$|\b(?:are you|is this)\b.{0,15}\b(?:bot|robot|ai|human|real person)\b/iu;

/** A cue for a human operator only. Never authorises outreach or changes a sale stage. */
export function buyingSignal(text: string) {
  if (/\b(?:tidak|gak|nggak|ga|jangan|batal|sudah|udah|gagal|refund|stop|cancel|already|not)\b/i.test(text)) return;
  if (/\b(?:mau|ingin|siap|pengen|want to|ready to)\s+(?:langsung\s+)?(?:beli|pesan|daftar|langganan|berlangganan|order|buy|subscribe|sign up)\b/i.test(text)) return 'buy';
  if (/\b(?:trial|demo|coba dulu|uji coba|mau coba)\b/i.test(text)) return 'trial';
  if (SIGNUP.test(text)) return 'signup';
  if (/\b(?:harga|biaya|tarif|price|pricing|cost)(?:nya)?\b/i.test(text)) return 'price';
}

export function classifyIntent(message: string): Intent {
  const text = clean(message);
  if (GREETING.test(text)) return 'greeting';
  if (text.length < 80 && IDENTITY.test(text)) return 'identity';
  if (/\b(?:beda(?:nya)?|perbedaan|banding\w*|dibanding\w*|vs|versus|difference|compare)\b/i.test(text)) return 'compare';
  if (/\b(?:harga(?:nya)?|biaya(?:nya)?|tarif(?:nya)?|berapa(?:an)?|paket(?:nya)?|langganan|price|pricing|cost|how much)\b/i.test(text)) return 'price';
  if (SIGNUP.test(text) || /\b(?:trial|uji coba|mau coba|ingin coba|tertarik|berlangganan|subscribe|interested|qris|payment methods?|metode pembayaran)\b/i.test(text)) return 'feature';
  if (/\b(?:cara(?:nya)?|bagaimana|gimana|tutorial|langkah(?:nya)?|setting|how (?:do|to|can))\b/i.test(text)) return 'howto';
  // Training, opening hours, address and policies are service or support questions: the supervisor decides.
  if (/\b(?:pelatihan|training|jam|buka|alamat|lokasi|kontak|garansi|kebijakan|privasi|policy|warranty|hours)\b/i.test(text)) return 'general';
  if (/\b(?:bisa|apakah|ada|fitur(?:nya)?|support|mendukung|feature|can|does)\b/i.test(text)) return 'feature';
  return 'general';
}

/** Things only a person or the AI supervisor may judge: never routed by keywords alone. */
export const NEEDS_JUDGEMENT = /\b(?:kecewa|marah|parah|penipu\w*|lambat|rusak|hilang|error|gagal|bug|kesal|jelek|payah|bicara|ngobrol|telepon|telpon|orang|cs|angry|broken|scam)\b|\b(?:akun|saldo|data|nota|pesanan|langganan|aplikasi)\s*(?:saya|aku|ku|kami)\b|\bmy (?:account|order|data)\b/i;

const norm = (s: string) => ` ${clean(s).toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()} `;

/** Products named in a text. Longest names first, so "CuciQu Pro" is not also counted as "CuciQu". */
export function matchProducts(text: string, products: ProductInfo[]): { list: ProductInfo[]; byName: boolean } {
  let rest = norm(text);
  const named: ProductInfo[] = [];
  for (const p of [...products].sort((a, b) => b.name.length - a.name.length)) {
    const name = norm(p.name);
    if (name.trim() && rest.includes(name)) { named.push(p); rest = rest.split(name).join(' | '); }
  }
  // A word that only one product has in its name identifies it ("yang Pro berapa?").
  const words = new Map<string, ProductInfo[]>();
  for (const p of products) for (const w of new Set(norm(p.name).trim().split(' '))) words.set(w, [...(words.get(w) ?? []), p]);
  for (const [w, owners] of words) {
    if (w.length >= 3 && owners.length === 1 && !named.includes(owners[0]) && rest.includes(` ${w} `)) named.push(owners[0]);
  }
  if (named.length) return { list: products.filter((p) => named.includes(p)), byName: true };
  const scored = products.map((p) => ({ p, n: (p.keywords ?? []).filter((k) => k.trim().length >= 3 && rest.includes(norm(k))).length }));
  const best = Math.max(0, ...scored.map((s) => s.n));
  return { list: best ? scored.filter((s) => s.n === best).map((s) => s.p) : [], byName: false };
}

export interface Routing { intent: Intent; picked: ProductInfo[]; confidence: number; ambiguous: boolean }

export function routeProduct(messages: { text: string }[], products: ProductInfo[], lastProductId?: string): Routing {
  const latest = messages.at(-1)?.text ?? '';
  const intent = classifyIntent(latest);
  if (products.length === 1) return { intent, picked: products, confidence: 1, ambiguous: false };
  if (!products.length) return { intent, picked: [], confidence: 1, ambiguous: false };
  const { list: now, byName } = matchProducts(latest, products);
  if (intent === 'compare') {
    const picked = now.length > 1 ? now : products.length === 2 ? products : [];
    return { intent, picked, confidence: picked.length ? 0.95 : 0.3, ambiguous: !picked.length };
  }
  if (now.length === 1) return { intent, picked: now, confidence: 0.95, ambiguous: false };
  if (now.length > 1) {
    return byName ? { intent: 'compare', picked: now, confidence: 0.9, ambiguous: false } : { intent, picked: [], confidence: 0.4, ambiguous: true };
  }
  // "Harganya berapa?" after talking about one product means that product.
  for (const m of messages.slice(0, -1).reverse()) {
    const before = matchProducts(m.text, products).list;
    if (before.length === 1) return { intent, picked: before, confidence: 0.8, ambiguous: false };
    if (before.length > 1) break;
  }
  const last = products.find((p) => p.id === lastProductId);
  if (last) return { intent, picked: [last], confidence: 0.7, ambiguous: false };
  const specific = intent === 'price' || intent === 'feature' || intent === 'howto';
  return { intent, picked: [], confidence: specific ? 0.3 : 0.7, ambiguous: specific };
}
