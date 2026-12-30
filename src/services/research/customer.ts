import { STOP_WORDS, type Thread } from '@/services/whatsapp/inbox';

// Only these fixed categories can leave the local inbox. Never interpolate message text.
const subscription = 'Bagaimana memilih paket langganan yang sesuai anggaran?';
const recurring = /\b(langganan|berlangganan|subscription|per bulan|bulanan)\b/i;
const price = 'Bagaimana memperkirakan biaya sebelum memilih paket?';
const themes: [RegExp, string][] = [
  [recurring, subscription],
  [/\b(harga|biaya|mahal|budget|tarif|bayar berapa)\b/i, price],
  [/\b(daftar|registrasi|mulai|trial|coba|demo)\b/i, 'Apa yang perlu disiapkan saat pertama kali mencoba?'],
  [/\b(migrasi|impor|pindah|data lama)\b/i, 'Bagaimana pindah tanpa kehilangan data lama?'],
  [/\b(qris|transfer|metode pembayaran|cara bayar)\b/i, 'Cara bayar mana yang paling praktis untuk pelanggan?'],
  [/\b(cabang|outlet|karyawan|akses|shift)\b/i, 'Bagaimana membagi tugas saat tim makin besar?'],
  [/\b(offline|internet|sinyal|koneksi)\b/i, 'Apa yang bisa dilakukan saat koneksi terputus?'],
  [/\b(pengiriman|ongkir|antar|sampai kapan)\b/i, 'Bagaimana memastikan pesanan tiba tepat waktu?'],
];

export function matchesTheme(theme: string, title: string) {
  return theme !== subscription || /langganan|bulanan|paket|subscription|monthly|pricing plan/i.test(title);
}

export function customerThemes(rows: Thread[], brandId: string, products: string[], now: number) {
  const groups = new Map<string, { productId?: string; title: string; people: Set<string> }>();
  const stopped = new Set(rows.filter(r => r.consentStatus === 'stopped' || r.messages.some(m => !m.fromMe && STOP_WORDS.test(m.text))).map(r => r.contactId));
  for (const r of rows) {
    if (r.brandId !== brandId || !r.contactId || !r.researchConsent || stopped.has(r.contactId) ||
        r.at < now - 30 * 86400000 || (r.productId && !products.includes(r.productId)) || (!r.productId && products.length > 1)) continue;
    for (const [pattern, title] of themes) {
      if (!r.messages.some(m => !m.fromMe && pattern.test(m.text) &&
        (title !== price || !recurring.test(m.text)))) continue;
      const productId = r.productId || products[0];
      const key = JSON.stringify([productId, title]);
      const group = groups.get(key) ?? { productId, title, people: new Set<string>() };
      group.people.add(r.contactId);
      groups.set(key, group);
    }
  }
  return [...groups.values()].filter(g => g.people.size >= 3).sort((a,b) => b.people.size - a.people.size)
    .slice(0, 10).map(({ productId, title }) => ({ productId, title }));
}
