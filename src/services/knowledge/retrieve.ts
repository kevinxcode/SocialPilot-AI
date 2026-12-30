import { db } from '@/services/storage/db';
import { extractFacts } from '@/services/content/facts';
import { listProducts, productFacts } from '@/services/products/products';
import type { BrandKnowledge, Platform } from '@/types/models';
import { findConflicts, supersededIds, type KnowledgeConflict } from './conflicts';
import { embedTexts, passageVectors } from './embed';
import { isExpired, priorityOf, sourceUrlOf, statusOf } from './rows';
import { chunkText, cosine, lexicalSimilarity, terms } from './similarity';

export { findConflicts, type KnowledgeConflict };

export interface KnowledgeHit {
  id: string;
  title: string;
  content: string;
  productId?: string;
  sourceUrl?: string;
  /** 1 = strongest source */
  priority: number;
  expired: boolean;
  /** 0-1 */
  score: number;
}

const STOP = new Set(('yang dan atau untuk dengan dari pada apa apakah ada itu ini saya kamu anda aku kak bisa tidak ngga nggak gak bagaimana gimana kalau ' +
  'mau dong nih sih juga sudah belum akan the and for what how can does with your you are').split(' '));
const stem = (w: string) => (w.length > 5 ? w.replace(/(?:nya|kah|lah)$/, '') : w);

/**
 * Approved rows one conversation or post may use: one project, and with productId only that product plus the project level.
 * Channel rows appear only for their own channel. Expired rows are included; check isExpired.
 */
export async function scopedRows(brandId: string, scope: { productId?: string; channel?: Platform | 'whatsapp' } = {}): Promise<BrandKnowledge[]> {
  const rows = (await db.knowledge.where('brandId').equals(brandId).toArray()).filter((k) =>
    statusOf(k) === 'approved' && (!k.productId || !scope.productId || k.productId === scope.productId) && (!k.channel || k.channel === scope.channel));
  const replaced = supersededIds(rows.filter((k) => !isExpired(k)));
  return rows.filter((k) => !replaced.has(k.id));
}

/** Embeds everything that has no vector yet, so the first question is not slow. Safe to call often. */
export async function indexKnowledge(brandId: string, signal?: AbortSignal): Promise<void> {
  const rows = (await db.knowledge.where('brandId').equals(brandId).toArray()).filter((k) => statusOf(k) === 'approved');
  await passageVectors(brandId, passages(rows).map((p) => ({ id: p.id, text: p.text })), { max: Infinity, signal });
}

function passages(rows: BrandKnowledge[]) {
  return rows.flatMap((row) => chunkText(row.content).map((content, i) => ({ id: `knowledge:${row.id}#${i}`, row, content, text: `${row.title}\n${content}` })));
}

/** Relevant approved knowledge of ONE project (and, with productId, never of another product). Expired rows are only flagged. */
export async function retrieveKnowledge(q: {
  brandId: string; query: string; productId?: string; channel?: Platform | 'whatsapp'; limit?: number; maxChars?: number;
  /** also return the product's own official data (id `product:<id>`), e.g. to compare prices with findConflicts */
  includeProducts?: boolean; signal?: AbortSignal;
}): Promise<KnowledgeHit[]> {
  const { brandId, limit = 6, maxChars = 6000 } = q;
  const rows = await scopedRows(brandId, q);
  if (q.includeProducts) {
    for (const p of await listProducts(brandId, { activeOnly: !q.productId })) {
      if (q.productId && p.id !== q.productId) continue;
      rows.push({ id: `product:${p.id}`, brandId, productId: p.id, title: p.name, content: productFacts(p), createdAt: p.createdAt, updatedAt: p.updatedAt, sourcePriority: 2 });
    }
  }
  const words = [...terms(q.query)].filter((w) => !STOP.has(w)).map(stem);
  if (!rows.length || (!words.length && !q.query.trim())) return [];
  const list = passages(rows);
  const texts = list.map((p) => p.text.toLowerCase());
  // Rare words say more about what is asked than words found in every entry.
  const weight = new Map(words.map((w) => [w, Math.log(1 + list.length / (1 + texts.filter((t) => t.includes(w)).length))]));
  const total = [...weight.values()].reduce((a, b) => a + b, 0);

  const query = await embedTexts([q.query], { signal: q.signal });
  const vectors = query && (await passageVectors(brandId, list.filter((p) => !p.row.id.startsWith('product:')), { signal: q.signal }));

  const ranked = list.flatMap((p, i) => {
    const covered = words.reduce((n, w) => n + (texts[i].includes(w) ? weight.get(w)! : 0), 0) / (total || 1);
    const lexical = 0.8 * covered + 0.2 * lexicalSimilarity(q.query, p.text);
    const vector = vectors?.get(p.id);
    const near = vector && query ? cosine(query[0], vector) : 0;
    // bge-m3 gives unrelated texts about 0.3-0.4.
    if (!lexical && near < 0.45) return [];
    const relevance = vector ? 0.65 * Math.max(0, Math.min(1, (near - 0.3) / 0.6)) + 0.35 * lexical : lexical;
    const priority = priorityOf(p.row);
    return [{ ...p, priority, score: Math.min(1, 0.9 * relevance + 0.025 * (5 - priority)) }];
  }).sort((a, b) => b.score - a.score || a.priority - b.priority || (b.row.updatedAt ?? b.row.createdAt) - (a.row.updatedAt ?? a.row.createdAt));

  const hits: KnowledgeHit[] = [];
  let left = maxChars;
  for (const p of ranked) {
    if (hits.length >= limit) break;
    if (p.content.length + p.row.title.length > left || hits.some((h) => h.id === p.row.id || duplicate(h.content, p.content))) continue;
    left -= p.content.length + p.row.title.length;
    const url = sourceUrlOf(p.row);
    hits.push({
      id: p.row.id, title: p.row.title, content: p.content, priority: p.priority, expired: isExpired(p.row), score: p.score,
      ...(p.row.productId ? { productId: p.row.productId } : {}), ...(url ? { sourceUrl: url } : {}),
    });
  }
  return hits;
}

/** Same words AND same numbers: two texts that differ only in the price are a conflict, not a copy. */
function duplicate(a: string, b: string): boolean {
  if (lexicalSimilarity(a, b) < 0.9) return false;
  const x = extractFacts(a);
  const y = extractFacts(b);
  return x.size === y.size && [...x].every((f) => y.has(f));
}

/** Price conflicts in everything the project knows, official product data included. */
export async function projectConflicts(brandId: string): Promise<KnowledgeConflict[]> {
  const [brand, rows, products] = await Promise.all([
    db.brands.get(brandId), db.knowledge.where('brandId').equals(brandId).toArray(), listProducts(brandId),
  ]);
  return findConflicts([
    ...rows.filter((k) => statusOf(k) === 'approved').map((k) => ({
      id: k.id, title: k.title, content: k.content, productId: k.productId, priority: priorityOf(k), expired: isExpired(k), sourceUrl: sourceUrlOf(k),
    })),
    ...products.map((p) => ({ id: `product:${p.id}`, title: p.name, content: productFacts(p), productId: p.id, priority: 2 })),
  ], [brand?.name ?? '', ...products.map((p) => p.name)]);
}
