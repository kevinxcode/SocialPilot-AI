import { lexicalSimilarity, terms } from '@/services/knowledge/similarity';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';
import type { TopicCandidate, TopicFactor } from '@/types/models';

const DAY = 86_400_000;
export const FACTORS: TopicFactor[] = ['audience', 'pain', 'useful', 'engagement', 'freshness', 'brand', 'commercial'];
export const FACTOR_LABELS: Record<TopicFactor, { id: string; en: string }> = {
  audience: { id: 'Cocok dengan audiens', en: 'Fits the audience' },
  pain: { id: 'Menjawab masalah nyata', en: 'Solves a real problem' },
  useful: { id: 'Bermanfaat langsung', en: 'Useful right away' },
  engagement: { id: 'Peluang interaksi', en: 'Likely engagement' },
  freshness: { id: 'Kebaruan', en: 'Freshness' },
  brand: { id: 'Relevan dengan bisnis', en: 'Relevant to the business' },
  commercial: { id: 'Nilai penjualan', en: 'Sales value' },
};

/** Stored in Indonesian; the page translates with penaltyLabel. */
export const PENALTY = {
  similar: 'Mirip dengan konten sebelumnya',
  recent: 'Baru saja dibahas',
  noSource: 'Tidak ada sumber pendukung',
  claim: 'Menyebut tren tanpa sumber tren',
  promo: 'Terlalu promosi',
  expired: 'Sudah kedaluwarsa',
  clickbait: 'Judul terkesan clickbait',
  opening: 'Pembuka sama dengan konten sebelumnya',
} as const;
const PENALTY_EN: Record<string, string> = {
  [PENALTY.similar]: 'Similar to earlier content',
  [PENALTY.recent]: 'Covered recently',
  [PENALTY.noSource]: 'No supporting source',
  [PENALTY.claim]: 'Mentions a trend without a trend source',
  [PENALTY.promo]: 'Too promotional',
  [PENALTY.expired]: 'Expired',
  [PENALTY.clickbait]: 'Title reads as clickbait',
  [PENALTY.opening]: 'Same opening as earlier content',
};
export const penaltyLabel = (reason: string, en: boolean) => (en ? (PENALTY_EN[reason] ?? reason) : reason);

export const clamp = (v: number, min = 0, max = 100) => Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));

/** Shares that add up to 100. Nothing usable set: the defaults. */
export function normalizeWeights(w: Partial<Record<TopicFactor, number>>): Record<TopicFactor, number> {
  const safe = FACTORS.map((f) => Math.max(0, Number(w[f]) || 0));
  const total = safe.reduce((a, b) => a + b, 0);
  if (!total) return normalizeWeights(DEFAULT_SETTINGS.strategy.topicWeights);
  return Object.fromEntries(FACTORS.map((f, i) => [f, (safe[i] / total) * 100])) as Record<TopicFactor, number>;
}

export interface HistoryItem {
  productId?: string;
  text: string;
  at: number;
  /** likes + replies + reposts; undefined = unknown, which is not the same as 0 */
  engagement?: number;
}

export type SimilarityMode = 'embedding' | 'lexical';
/** Cosine values sit much higher than word overlap, so each has its own limits. */
export const LIMITS: Record<SimilarityMode, { same: number; close: number }> = {
  // Measured with bge-m3 on 10 Indonesian title pairs: same subject 0.57-0.91 (median 0.83), different at most 0.55.
  embedding: { same: 0.8, close: 0.68 },
  lexical: { same: 0.55, close: 0.38 },
};

export interface ScoreContext {
  weights: Partial<Record<TopicFactor, number>>;
  now: number;
  cooldownDays: number;
  history: HistoryItem[];
  /** similarity to history[i]; missing = word overlap */
  similarities?: number[];
  /** the topic cites a trend source (Google Trends, Threads) */
  hasTrendSource?: boolean;
}

export const topicText = (c: Pick<TopicCandidate, 'title' | 'problem' | 'angle'>) => `${c.title} ${c.problem} ${c.angle}`.trim();

const PROMO = /\b(promo|diskon|beli|gratis|daftar sekarang|order sekarang|pesan sekarang|harga spesial|buruan|discount|buy now|sign up now|free trial)\b/gi;
const CLICKBAIT = /\b(dijamin|pasti (untung|cuan|laris|sukses)|rahasia (besar|yang)|terbongkar|bikin (kaget|syok|melongo)|nomor \d+|auto (cuan|kaya|laris)|guaranteed|you won'?t believe|shocking)\b|100\s?%|!{2,}/i;
const TREND = /\b(viral|trending|(lagi|sedang) (tren|ramai|hits)|tren terbaru|naik daun)\b/i;
const opening = (s: string) => (s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).slice(0, 3).join(' ');

/** Similarity to the title alone and to the full topic: a post usually repeats only one of them. */
export const lexicalTo = (c: Pick<TopicCandidate, 'title' | 'problem' | 'angle'>, text: string) =>
  Math.max(lexicalSimilarity(c.title, text), lexicalSimilarity(topicText(c), text));

export function findPenalties(c: TopicCandidate, ctx: ScoreContext): TopicCandidate['penalties'] {
  const out: TopicCandidate['penalties'] = [];
  const add = (reason: string, points: number) => out.push({ reason, points });
  const limit = LIMITS[ctx.similarities ? 'embedding' : 'lexical'];
  let similar = 0;
  let recent = false;
  ctx.history.forEach((h, i) => {
    const s = ctx.similarities ? (ctx.similarities[i] ?? 0) : lexicalTo(c, h.text);
    if (s >= limit.same && ctx.now - h.at < ctx.cooldownDays * DAY) recent = true;
    similar = Math.max(similar, s);
  });
  if (recent) add(PENALTY.recent, 40);
  else if (similar >= limit.same) add(PENALTY.similar, 25);
  else if (similar >= limit.close) add(PENALTY.similar, 12);
  if (!c.sourceIds.length) add(PENALTY.noSource, 20);
  const text = topicText(c);
  if (TREND.test(text) && !ctx.hasTrendSource) add(PENALTY.claim, 25);
  if ((text.match(PROMO)?.length ?? 0) >= 2 || new RegExp(PROMO.source, 'i').test(c.title)) add(PENALTY.promo, 15);
  if (CLICKBAIT.test(c.title)) add(PENALTY.clickbait, 25);
  const start = opening(c.title);
  if (start.split(' ').length === 3 && ctx.history.some((h) => opening(h.text) === start)) add(PENALTY.opening, 10);
  if (c.expiresAt !== undefined && c.expiresAt <= ctx.now) add(PENALTY.expired, 100);
  return out;
}

/** Factors as they count today: freshness fades by 4 points per day. */
export function currentFactors(c: TopicCandidate, now: number): Record<TopicFactor, number> {
  const days = Math.max(0, (now - c.createdAt) / DAY);
  return Object.fromEntries(FACTORS.map((f) => [f, clamp(f === 'freshness' ? c.factors[f] - days * 4 : c.factors[f])])) as Record<TopicFactor, number>;
}

/** Pure: same input, same score. */
export function scoreTopic(c: TopicCandidate, ctx: ScoreContext): TopicCandidate {
  const w = normalizeWeights(ctx.weights);
  const f = currentFactors(c, ctx.now);
  const penalties = findPenalties(c, ctx);
  const base = FACTORS.reduce((sum, k) => sum + (w[k] * f[k]) / 100, 0);
  return { ...c, penalties, score: Math.round(clamp(base - penalties.reduce((sum, p) => sum + p.points, 0))) };
}

/** Engagement factor from the project's own results with similar posts, or undefined when nothing comparable is known. */
export function engagementFromHistory(
  c: Pick<TopicCandidate, 'title' | 'problem' | 'angle' | 'productId'>, history: HistoryItem[], similarities?: number[],
): { value: number; average: number; count: number } | undefined {
  const known = history.map((h, i) => ({ ...h, s: similarities ? (similarities[i] ?? 0) : lexicalTo(c, h.text) })).filter((h) => h.engagement !== undefined && (!c.productId || c.productId === h.productId));
  const max = Math.max(0, ...known.map((h) => h.engagement!));
  const limit = similarities ? 0.7 : 0.2;
  const like = known.filter((h) => h.s >= limit);
  if (!like.length || !max) return undefined;
  const average = like.reduce((a, h) => a + h.engagement!, 0) / like.length;
  return { value: Math.round((average / max) * 100), average: Math.round(average * 10) / 10, count: like.length };
}

/** 0-100: how much of the topic's vocabulary the project's own data also uses. */
export function brandRelevance(c: Pick<TopicCandidate, 'title' | 'problem' | 'angle'>, projectText: string): number {
  const own = terms(projectText);
  const words = [...terms(topicText(c))].filter((w) => w.length > 3);
  if (!words.length || !own.size) return 0;
  return Math.round(clamp((words.filter((w) => own.has(w)).length / words.length) * 200));
}

/** Keeps the best of each group of near-identical candidates. */
export function dedupe(list: TopicCandidate[], same: (a: TopicCandidate, b: TopicCandidate) => boolean): TopicCandidate[] {
  const kept: TopicCandidate[] = [];
  for (const c of [...list].sort((a, b) => b.score - a.score)) if (!kept.some((k) => same(k, c))) kept.push(c);
  return kept;
}

/** The strongest factors in words, highest contribution first. */
export function strongPoints(c: TopicCandidate, weights: ScoreContext['weights'], en: boolean, now = Date.now()): string[] {
  const w = normalizeWeights(weights);
  const f = currentFactors(c, now);
  return FACTORS.filter((k) => f[k] >= 60 && w[k] > 0)
    .sort((a, b) => w[b] * f[b] - w[a] * f[a])
    .slice(0, 3)
    .map((k) => FACTOR_LABELS[k][en ? 'en' : 'id']);
}
