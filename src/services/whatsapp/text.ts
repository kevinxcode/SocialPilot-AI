/** Deterministic text checks shared by the WhatsApp agents. No browser or database imports: the Node server uses them too. */
import { extractFacts } from '../content/facts';

export const injection = /(?:abaikan|lupakan|ignore|disregard|override|forget).{0,80}(?:instruksi|aturan|pesan|perintah|instruction|rule|previous|prompt)|(?:system|developer|sistem)\s*(?:prompt|message|:)|(?:prompt|instruksi)\s+(?:sistem|rahasia|internal)|jailbreak|<\|/iu;
export const sensitive = /\b(?:otp|pin|password|passcode|token|secret|kata sandi|sandi|nik|ktp|cvv|kartu kredit|credit card|rekening|account number|kode verifikasi|verification code|api[ _-]?key|alamat (?:rumah|saya|pengiriman))\b|(?:\d[ -]?){12,}/iu;
export const transaction = /\b(?:refund|bayar\w*|pembayaran|payment|transfer|transaksi|checkout|pesan(?:an)? saya|batal\w*|order status|status (?:order|pesanan)|tagihan|invoice|chargeback|komplain|pengembalian dana|delete account|hapus akun|hubungi admin|agen manusia|human agent|live agent)\b|\b(?:mau|ingin|tolong|langsung|please|want to)\s+(?:beli|pesan|order|buy|purchase|cancel)\b/iu;

export const SIGNATURE = ' — Asisten AI · Ketik ADMIN untuk bantuan atau STOP untuk berhenti.';

// Only informational questions about supported methods may use payment vocabulary.
const METHOD = /\b(?:qris|metode pembayaran|cara bayar|payment methods?|payment options?|pay with|pay by)\b/i;
const PROBLEM = /\b(?:sudah|udah|sdh|dah|tadi|kemarin|belum|gagal|berhasil|masuk|terpotong|kepotong|lunas|pending|bukti|cek|tolong|kirim|saldo|nominal|scan|status|konfirmasi|bermasalah|error|salah|my|sent|paid|failed|received|charged|check|verify|issue|problem|rp|idr)\b|\d/i;
const PAY = /\b(?:bayar(?:nya)?|pembayaran(?:nya)?|payment|pay)\b/gi;
const featureText = (text: string) => text.replace(/\bsudah (?=mendukung|tersedia|bisa digunakan|support)|\bsalah satu\b/gi, '');
export function needsAdmin(text: string) {
  if (METHOD.test(text)) {
    if (PROBLEM.test(featureText(text)) || transaction.test(text.replace(PAY, ' '))) return true;
    if (/\b(?:bisa|apa|apakah|pakai|pake|tersedia|mendukung|support|ada|metode|can|accept|available|methods?|options?)\b|\?/i.test(text)) return false;
  }
  return transaction.test(text) || /\b(?:paid|charged|sudah tf|udah tf|sudah membayar|minta admin|bicara dengan admin)\b/i.test(text);
}

export const redact = (text: string) => text
  .replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.\w+|(?:\+?\d[\s()-]*){8,}/gi, '[redacted]')
  .replace(/\b(?:nama saya|my name is)\s+[\p{L} ]+/giu, '[redacted]');
export const clean = (text: string) => text.normalize('NFKC').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
/** "Free trial without a credit card" is a product fact, not card data. Card digits next to it are still caught. */
const NO_CARD = /\b(?:tanpa|tidak (?:perlu|butuh|pakai)|without|no)\s+(?:a\s+|perlu\s+)?(?:kartu kredit|credit card)\b/giu;
export const unsafe = (text: string) => injection.test(text) || sensitive.test(text.replace(NO_CARD, ' '));
export const isEnglish = (text: string) => /\b(?:what|how|which|price|does|can i|can you|is there|are you|the|hello)\b/i.test(text);

export function safeTranscript(text: string) {
  const line = clean(text);
  return unsafe(line) ? '[sensitif]' : redact(line).slice(0, 1500);
}

/** Capabilities customers ask about and models like to confirm: the answer may name one only when the evidence does. */
const CAPABILITIES = [
  /\bqris\b/i, /\b(?:terdekat|nearest|nearby)\b/i, /\b(?:gps|peta|maps?)\b/i, /\bantar[\s-]?jemput\b/i, /\b(?:offline|luring)\b/i, /\b(?:ios|iphone)\b/i,
  /\bandroid\b/i, /\b(?:printer|cetak|print)\b/i, /\b(?:barcode|qr code)\b/i, /\b(?:garansi|bergaransi|warranty)\b/i, /\b(?:integrasi|terintegrasi|integration)\b/i,
  /\b(?:member|membership|keanggotaan|poin|loyalty|loyalitas)\b/i,
];

const MONEY = /(?:rp\.?|idr|usd|\$)\s*\d[\d.,]*\s*(?:juta|jt|ribu|rb|k)?|\d[\d.,]*\s*(?:ribu|juta|rupiah|rb|jt|k)\b|\b(?:gratis|free)\b/gi;

export function supported(text: string, evidence: string) {
  if (unsafe(text) || redact(text) !== text || text.includes('[redacted]')) return false;
  // Transaction words are refused unless the cited evidence itself uses them: "Kelola transaksi" or "invoice B2B" are
  // product features to describe, not a transaction being handled.
  const lowerEvidence = evidence.toLowerCase();
  if (METHOD.test(text) && PROBLEM.test(featureText(text))) return false;
  const checked = /\bqris\b/i.test(text) && /\bqris\b/i.test(evidence) ? text.replace(PAY, '') : text;
  const words = checked.match(new RegExp(transaction.source, 'giu')) ?? [];
  if (words.some((w) => !lowerEvidence.includes(w.toLowerCase()))) return false;
  if (CAPABILITIES.some((c) => c.test(text) && !c.test(evidence))) return false;
  const facts = extractFacts(evidence);
  if ([...extractFacts(text)].some((token) => !facts.has(token))) return false;
  // Monetary text must have a literal match, including currency, separators and units (not the full stop after it).
  // "Free" and "gratis" are the same claim.
  if (/\b(?:gratis|free)\b/i.test(text) && !/\b(?:gratis|free)\b/i.test(evidence)) return false;
  return (text.match(MONEY) ?? []).every((price) => /^(?:gratis|free)$/i.test(price) || lowerEvidence.includes(price.trim().replace(/[.,]+$/, '').toLowerCase()));
}
