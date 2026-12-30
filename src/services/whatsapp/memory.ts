/** Customer memory: short facts found with plain rules (no AI call). Never stores sensitive text or whole messages. */
import { inbox, newCustomer, saveCustomer, type Customer } from './inbox';
import { clean, redact, sensitive, injection } from './text';

const TOPICS: [RegExp, string][] = [
  [/\b(?:harga|biaya|tarif|berapa|price|cost)/i, 'harga'],
  [/\b(?:cabang|outlet|gerai|branch)/i, 'multi-cabang'],
  [/\b(?:qris|pembayaran|bayar)/i, 'pembayaran'],
  [/\b(?:trial|uji coba|coba gratis|demo)/i, 'uji coba'],
  [/\b(?:cara|gimana|bagaimana|tutorial|how)\b/i, 'cara pakai'],
  [/\b(?:karyawan|pegawai|kasir|staff)/i, 'karyawan'],
  [/\b(?:laporan|report|omzet|keuangan)/i, 'laporan'],
  [/\b(?:order|orderan|pesanan|nota)/i, 'pencatatan order'],
  [/\b(?:printer|cetak|struk)/i, 'cetak nota'],
  [/\b(?:fitur|feature)/i, 'fitur'],
];
const WORDS: Record<string, number> = { satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9, sepuluh: 10 };
const NOT_NAME = /^(?:dari|di|punya|mau|ingin|pemilik|owner|yang|dan|sedang|lagi|dengan|kak|admin|from|and|the)$/i;

export function extractMemory(text: string): Partial<Pick<Customer, 'nickname' | 'needs' | 'outlets'>> & { questions: string[] } {
  const line = clean(text);
  // A message with a code, password or card in it is not remembered at all.
  if (sensitive.test(line) || injection.test(line)) return { questions: [] };
  const out: ReturnType<typeof extractMemory> = { questions: TOPICS.filter(([re]) => re.test(line)).map(([, topic]) => topic) };
  const name = line.match(/\b(?:nama saya|nama aku|panggil(?: saja| saya| aku)?|my name is|call me)\s+([\p{L}.' ]{2,40})/iu)?.[1].split(' ');
  if (name) {
    const end = name.findIndex((w) => NOT_NAME.test(w));
    const nickname = name.slice(0, end < 0 ? 2 : Math.min(end, 2)).join(' ').trim();
    if (nickname) out.nickname = nickname;
  }
  const outlets = line.match(/\b(\d{1,3}|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\s+(?:outlet|cabang|toko|gerai|branch)/i)?.[1].toLowerCase();
  if (outlets) out.outlets = WORDS[outlets] ?? Number(outlets);
  const need = line.match(/\b(?:butuh|perlu|cari|mencari|need|looking for)\s+([^.!?,]{4,80})/i)?.[1];
  if (need && !redact(need).includes('[redacted]')) out.needs = need.trim();
  return out;
}

/** Adds to the record; anything already filled in (possibly by the user) stays. */
export async function rememberCustomer(brandId: string, contactKey: string, contact: string, text: string, product?: string): Promise<void> {
  const found = extractMemory(text);
  const old = (await inbox.customers.get([brandId, contactKey])) ?? newCustomer(brandId, contactKey, contact);
  await saveCustomer({
    ...old, contact,
    nickname: old.nickname || found.nickname || '',
    needs: old.needs || found.needs || '',
    outlets: old.outlets ?? found.outlets,
    productInterest: [...new Set([...old.productInterest, ...(product ? [product] : [])])].slice(-8),
    questions: [...new Set([...old.questions, ...found.questions])].slice(-10),
  });
}

/** Context for the answer agent. The name and the admin note stay on this device. */
export function customerContext(c?: Customer): string {
  if (!c) return '';
  return [
    c.needs && `Kebutuhan: ${c.needs}`, c.outlets && `Jumlah outlet: ${c.outlets}`,
    c.productInterest.length && `Minat: ${c.productInterest.join(', ')}`, c.questions.length && `Pernah bertanya: ${c.questions.join(', ')}`,
  ].filter(Boolean).join('; ').slice(0, 400);
}
