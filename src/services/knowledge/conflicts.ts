import { CURRENCY, extractFacts } from '@/services/content/facts';
import type { BrandKnowledge } from '@/types/models';
import { terms } from './similarity';
import { normalise, priorityOf } from './rows';

/** What conflict detection needs from a retrieved hit or a stored row. */
export interface PricedText { id: string; title: string; content: string; productId?: string; priority: number; expired?: boolean; sourceUrl?: string }

export interface KnowledgeConflict {
  productId?: string;
  /** what the price is for, e.g. "outlet pro"; empty = the product in general */
  label: string;
  prices: { id: string; title: string; price: string; priority: number; sourceUrl?: string }[];
}

interface Claim { words: Set<string>; period?: string; from: boolean; price: string; raw: string }

// Words around a price that do not tell WHAT is being priced.
const GENERIC = new Set(('harga biaya tarif mulai dari hanya cuma cukup paket per bulan bulanan sebulan tahun tahunan setahun hari harian minggu ' +
  'untuk dengan dan yang adalah ialah sekarang juga atau jadi menjadi sebesar seharga rupiah produk kami anda saja price prices pricing cost costs from only ' +
  'plan starting starts month monthly year yearly annual the for and now just our').split(' '));
const PERIODS: [RegExp, string][] = [
  [/\b(?:se)?tahun(?:an)?\b|\byear(?:ly)?\b|\bannual/i, 'year'], [/\b(?:se)?bulan(?:an)?\b|\bmonth(?:ly)?\b/i, 'month'],
  [/\b(?:se)?minggu(?:an)?\b|\bweek(?:ly)?\b/i, 'week'], [/\b(?:per|\/)\s*hari\b|\bharian\b|\bdaily\b/i, 'day'],
];

function claims(row: PricedText, names: Set<string>): Claim[] {
  const label = (text: string) => new Set([...terms(text)].filter((w) => !GENERIC.has(w) && !names.has(w) && !/^\d+$/.test(w)));
  const out: Claim[] = [];
  // "Rp. 99.000" is one price, not two sentences.
  for (const part of row.content.split(/\n+|(?<=[;!?]|(?<!\brp)\.)\s+/i)) {
    const found = [...part.matchAll(new RegExp(CURRENCY.source, 'gi'))];
    found.forEach((m, i) => {
      const start = i ? found[i - 1].index + found[i - 1][0].length : 0;
      const after = part.slice(m.index + m[0].length, found[i + 1]?.index);
      const near = found.length === 1 ? `${part.slice(0, m.index)} ${after}` : part.slice(start, m.index);
      const around = `${near} ${after.match(/^\s*(?:\/|per\b)\s*\p{L}+/iu)?.[0] ?? ''}`;
      const own = label(near);
      out.push({
        words: own.size ? own : label(row.title.split(' · ').pop() ?? ''),
        period: PERIODS.find(([re]) => re.test(around))?.[1],
        from: /\b(?:mulai|starting|from)\b/i.test(near),
        price: [...extractFacts(m[0])][0], raw: m[0].trim(),
      });
    });
  }
  return out;
}

function sameSubject(a: Claim, b: Claim, single: boolean): boolean {
  // No period usually means the monthly price; a yearly price next to it is not a contradiction.
  if ((a.period ?? 'month') !== (b.period ?? 'month')) return false;
  if (!a.words.size || !b.words.size) return a.words.size === b.words.size || (single && !a.from && !b.from);
  let shared = 0;
  for (const w of a.words) if (b.words.has(w)) shared++;
  return shared / (a.words.size + b.words.size - shared) >= 0.6;
}

function* contradictions(rows: PricedText[], names: string[]) {
  const ignore = terms(names.join(' '));
  const priced = rows.filter((r) => !r.expired).map((row) => ({ row, claims: claims(row, ignore) })).filter((r) => r.claims.length);
  for (let i = 0; i < priced.length; i++) {
    for (let j = i + 1; j < priced.length; j++) {
      const [x, y] = [priced[i], priced[j]];
      if (x.row.id === y.row.id || (x.row.productId && y.row.productId && x.row.productId !== y.row.productId)) continue;
      const single = x.claims.length === 1 && y.claims.length === 1;
      for (const a of x.claims) {
        for (const b of y.claims) {
          if (a.price === b.price || !sameSubject(a, b, single)) continue;
          // "dari Rp150.000 jadi Rp99.000" agrees with a source that only says Rp99.000.
          if (x.claims.some((c) => c.price === b.price && sameSubject(c, b, single))) continue;
          if (y.claims.some((c) => c.price === a.price && sameSubject(c, a, single))) continue;
          yield { a, b, x: x.row, y: y.row };
        }
      }
    }
  }
}

/**
 * Different prices for the same thing in different sources. Callers must hand off to an admin instead of choosing one.
 * An approved correction (priority 1) settles a price, so it is not reported. `names`: project/product names, ignored when
 * comparing what a price is for.
 */
export function findConflicts(hits: PricedText[], names: string[] = []): KnowledgeConflict[] {
  const out = new Map<string, KnowledgeConflict>();
  for (const { a, b, x, y } of contradictions(hits, names)) {
    if ((x.priority === 1) !== (y.priority === 1)) continue;
    const productId = x.productId ?? y.productId;
    const label = [...(a.words.size ? a : b).words].sort().join(' ');
    const key = `${productId}|${label}`;
    const c = out.get(key) ?? { ...(productId ? { productId } : {}), label, prices: [] };
    for (const [row, claim] of [[x, a], [y, b]] as const) {
      if (!c.prices.some((p) => p.id === row.id && p.price === claim.raw)) {
        c.prices.push({ id: row.id, title: row.title, price: claim.raw, priority: row.priority, ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}) });
      }
    }
    out.set(key, c);
  }
  return [...out.values()];
}

/** Rows whose text was replaced: by a correction, or by a newer copy of the same entry with another price. */
export function supersededIds(rows: BrandKnowledge[]): Set<string> {
  const out = new Set<string>();
  const corrections = rows.filter((r) => priorityOf(r) === 1);
  if (corrections.length) {
    const priced = rows.map((r) => ({ ...r, priority: priorityOf(r) }));
    for (const { x, y } of contradictions(priced, [])) {
      if (x.priority === 1 && y.priority !== 1) out.add(y.id);
      if (y.priority === 1 && x.priority !== 1) out.add(x.id);
    }
    // Longer entries may cover more than the corrected point, so only a short one is replaced by its title alone.
    for (const c of corrections) {
      for (const r of rows) {
        if (priorityOf(r) !== 1 && r.content.length <= 400 && normalise(r.title) === normalise(c.title) && (!c.productId || c.productId === r.productId)) out.add(r.id);
      }
    }
  }
  const newest = new Map<string, BrandKnowledge>();
  for (const r of rows) {
    const skeleton = r.content.replace(new RegExp(CURRENCY.source, 'gi'), '¤');
    if (skeleton === r.content) continue;
    const key = JSON.stringify([normalise(r.title), normalise(skeleton), r.productId, r.channel, r.sourceType, r.sourceUrl]);
    const other = newest.get(key);
    const age = (k: BrandKnowledge) => k.updatedAt ?? k.createdAt;
    if (other) out.add(age(other) >= age(r) ? r.id : other.id);
    if (!other || age(r) > age(other)) newest.set(key, r);
  }
  return out;
}
