import { categoryOf } from '@/services/content/prompts';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';
import type { Campaign, ContentCategory, ContentStrategy, Product } from '@/types/models';

interface Share<T> {
  value: T;
  weight: number;
}

/** Longest cycle: enough for whole percentages and for tenths. */
const MAX_CYCLE = 1000;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * One full cycle of smooth weighted round-robin: every value appears exactly in its share and spread out, never in a
 * block. 60/25/15 gives a cycle of 20 with 12, 5 and 3. Same input, same order: nothing has to be remembered.
 */
export function weightedCycle<T>(shares: Share<T>[]): T[] {
  let live = shares.filter((s) => Number.isFinite(s.weight) && s.weight > 0);
  if (!live.length) live = shares.map((s) => ({ ...s, weight: 1 })); // nothing has a share: equal turns
  if (!live.length) return [];
  let units = live.map((s) => Math.max(1, Math.round(s.weight * (live.every((x) => Number.isInteger(x.weight)) ? 1 : 100))));
  const divide = units.reduce(gcd);
  units = units.map((u) => u / divide);
  const sum = units.reduce((a, b) => a + b, 0);
  if (sum > MAX_CYCLE) units = units.map((u) => Math.max(1, Math.round((u * MAX_CYCLE) / sum)));
  const total = units.reduce((a, b) => a + b, 0);
  const score = units.map(() => 0);
  return Array.from({ length: total }, () => {
    let best = 0;
    units.forEach((u, i) => {
      score[i] += u;
      if (score[i] > score[best]) best = i;
    });
    score[best] -= total;
    return live[best].value;
  });
}

const SELLING_FREE: ContentCategory[] = ['education', 'problem', 'discussion', 'story', 'tips'];
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Content types written for a category when the user did not choose their own list. */
const TYPES: Record<ContentCategory, string[]> = {
  education: ['educational'],
  problem: ['pain-point'],
  discussion: ['question', 'engagement'],
  story: ['storytelling'],
  tips: ['tips'],
  soft: ['soft-selling'],
  promo: ['promotional'],
};

/**
 * Content types of consecutive posts, following the category shares. A content-type list the user changed stays the
 * allowed set: categories without an allowed type get no turn.
 */
export function contentTypeCycle(strategy: ContentStrategy, contentTypes: string[]): string[] {
  const custom = contentTypes.length > 0 && !sameSet(contentTypes, DEFAULT_SETTINGS.autopilot.contentTypes);
  const mode = strategy.productMode;
  const categories = (Object.keys(TYPES) as ContentCategory[]).filter((c) =>
    mode === 'educational' ? SELLING_FREE.includes(c) : mode === 'awareness' ? c !== 'promo' : true);
  const allowed = new Map(categories.map((c) => [c, custom ? contentTypes.filter((t) => categoryOf(t) === c) : TYPES[c]]));
  const shares = categories.filter((c) => allowed.get(c)!.length).map((c) => ({ value: c, weight: strategy.mix[c] ?? 0 }));
  const cycle = weightedCycle(shares);
  if (!cycle.length) return custom ? contentTypes : ['educational'];
  // Several types in one category take turns; repeat the cycle so each of them gets one.
  const rounds = Math.max(...shares.map((s) => allowed.get(s.value)!.length));
  const turn = new Map<ContentCategory, number>();
  return Array.from({ length: rounds }, () => cycle).flat().map((c) => {
    const n = turn.get(c) ?? 0;
    turn.set(c, n + 1);
    return allowed.get(c)![n % allowed.get(c)!.length];
  });
}

/**
 * Products of consecutive posts; empty = the post is about the business in general. Mode 'ai' returns nothing here:
 * the chosen topic decides the product when the post is written.
 */
export function productCycle(strategy: ContentStrategy, products: Product[], campaigns: Campaign[] = [], at = Date.now()): string[] {
  const active = products.filter((p) => p.active);
  const ids = (list: Product[]) => weightedCycle(list.map((p) => ({ value: p.id, weight: 1 })));
  switch (strategy.productMode) {
    case 'single':
      return ids(active.filter((p) => p.id === strategy.productId));
    case 'weighted':
      return weightedCycle(active.map((p) => ({ value: p.id, weight: p.weight })));
    case 'campaign': {
      const running = campaigns.filter((c) => c.active && c.startAt <= at && c.endAt >= at).flatMap((c) => c.productIds);
      const chosen = active.filter((p) => running.includes(p.id));
      return ids(chosen.length ? chosen : active); // no campaign now: every product takes turns
    }
    case 'all':
      return ids(active);
    default:
      return [];
  }
}
