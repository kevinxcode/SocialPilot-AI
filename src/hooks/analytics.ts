import { formatInTimeZone } from 'date-fns-tz';
import { contentTypeName, number } from '@/components/labels';
import { tr } from '@/i18n';
import type { Post } from '@/types/models';

/** A comparison is only made with this many measured posts in every group … */
export const MIN_GROUP = 5;
/** … this many measured posts in total … */
export const MIN_TOTAL = 15;
/** … and at least this relative difference between best and worst. */
export const MIN_DIFFERENCE = 0.25;

export type Dimension = 'type' | 'hour' | 'length' | 'media' | 'cta' | 'product';
export interface Group {
  key: string;
  label: string;
  published: number;
  /** posts whose engagement was really read; only Threads reports it */
  measured: number;
  /** average engagement of the measured posts; null = not measured (which is not 0) */
  average: number | null;
}

const CTA = /https?:\/\/|www\.|\b(coba(in)?|daftar|hubungi|klik|kunjungi|cek|pesan sekarang|chat|unduh|download|link di bio|komen|try|sign up|contact|visit|click|dm)\b/i;
/** A post asks for an action when it has a link or a common call-to-action word. */
export const hasCta = (text: string) => CTA.test(text);

function bucket(p: Post, d: Dimension, tz: string, products: Map<string, string>): [string, string] {
  switch (d) {
    case 'type':
      return p.contentType ? [p.contentType, contentTypeName(p.contentType)] : ['', tr('Tidak tercatat', 'Not recorded')];
    case 'hour': {
      const h = Math.floor(Number(formatInTimeZone(p.publishedAt!, tz, 'H')) / 3) * 3;
      const pad = (n: number) => String(n).padStart(2, '0');
      return [pad(h), `${pad(h)}.00–${pad(h + 2)}.59`];
    }
    case 'length': {
      const n = [...p.text].length;
      return n < 150 ? ['1', tr('Pendek (<150 karakter)', 'Short (<150 characters)')] : n <= 300 ? ['2', tr('Sedang (150–300)', 'Medium (150–300)')] : ['3', tr('Panjang (>300)', 'Long (>300)')];
    }
    case 'media':
      return p.mediaIds.length ? ['1', tr('Dengan gambar', 'With image')] : ['0', tr('Tanpa gambar', 'Without image')];
    case 'cta':
      return hasCta(p.text) ? ['1', tr('Dengan ajakan', 'With call to action')] : ['0', tr('Tanpa ajakan', 'Without call to action')];
    case 'product':
      return p.productId ? [p.productId, products.get(p.productId) ?? tr('Produk terhapus', 'Deleted product')] : ['', tr('Tanpa produk tertentu', 'No specific product')];
  }
}

/** Published posts grouped by one property. `posts` = published root posts of the period. */
export function groupPosts(posts: Post[], d: Dimension, tz: string, products = new Map<string, string>()): Group[] {
  const m = new Map<string, { label: string; posts: Post[] }>();
  for (const p of posts) {
    const [key, label] = bucket(p, d, tz, products);
    const g = m.get(key) ?? { label, posts: [] };
    g.posts.push(p);
    m.set(key, g);
  }
  const rows = [...m].map(([key, g]) => {
    const measured = g.posts.filter((p) => p.engagement != null);
    return {
      key, label: g.label, published: g.posts.length, measured: measured.length,
      average: measured.length ? measured.reduce((s, p) => s + p.engagement!, 0) / measured.length : null,
    };
  });
  return rows.sort((a, b) => (d === 'hour' || d === 'length' ? a.key.localeCompare(b.key) : b.published - a.published));
}

export interface Advice {
  dimension: Dimension;
  best: Group;
  worst: Group;
  sample: number;
  /** what was measured, with sample sizes */
  evidence: string;
  /** what to try */
  action: string;
}

/**
 * Compares the best and worst group of a property. Null when there is not enough data or the difference is small:
 * then no conclusion is shown.
 */
export function advise(groups: Group[], dimension: Dimension): Advice | null {
  const solid = groups.filter((g) => g.key !== '' && g.measured >= MIN_GROUP).sort((a, b) => b.average! - a.average!);
  const sample = solid.reduce((s, g) => s + g.measured, 0);
  if (solid.length < 2 || sample < MIN_TOTAL) return null;
  const best = solid[0];
  const worst = solid[solid.length - 1];
  if (best.average! <= 0 || (best.average! - worst.average!) / best.average! < MIN_DIFFERENCE) return null;
  const evidence = tr(
    `${best.label}: rata-rata ${number(best.average!)} interaksi (${best.measured} postingan). ${worst.label}: ${number(worst.average!)} (${worst.measured} postingan).`,
    `${best.label}: ${number(best.average!)} interactions on average (${best.measured} posts). ${worst.label}: ${number(worst.average!)} (${worst.measured} posts).`,
  );
  const what: Record<Dimension, string> = {
    type: tr(`Coba lebih sering membuat konten jenis “${best.label}”.`, `Try more “${best.label}” content.`),
    hour: tr(`Coba lebih sering posting pada pukul ${best.label}.`, `Try posting more often between ${best.label}.`),
    length: tr(`Coba lebih sering menulis dengan panjang: ${best.label}.`, `Try this length more often: ${best.label}.`),
    media: best.key === '1' ? tr('Coba lebih sering menyertakan gambar.', 'Try adding an image more often.') : tr('Coba lebih banyak postingan teks tanpa gambar.', 'Try more text posts without an image.'),
    cta: best.key === '1' ? tr('Coba lebih sering menutup dengan ajakan yang jelas.', 'Try ending with a clear call to action more often.') : tr('Coba kurangi ajakan atau tautan di postingan.', 'Try fewer calls to action or links.'),
    product: tr(`Coba lebih sering membahas ${best.label}.`, `Try writing about ${best.label} more often.`),
  };
  return { dimension, best, worst, sample, evidence, action: what[dimension] };
}
