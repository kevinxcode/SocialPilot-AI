import type { Campaign, ContentStrategy, Product } from '@/types/models';

/** Splits `total` by relative shares into whole numbers that add up to `total` (largest remainder). */
export function split(total: number, shares: number[]): number[] {
  const safe = shares.map((s) => Math.max(0, Number(s) || 0));
  const sum = safe.reduce((a, b) => a + b, 0);
  if (!sum) return safe.map(() => 0);
  const exact = safe.map((s) => (s / sum) * total);
  const out = exact.map(Math.floor);
  const order = exact.map((e, i) => ({ i, rest: e - out[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let k = 0, left = total - out.reduce((a, b) => a + b, 0); k < left; k++) out[order[k].i]++;
  return out;
}

export interface ProductShare {
  /** undefined = posts without a product */
  product?: Product;
  posts: number;
}

/** Expected product distribution, or undefined when the AI decides per post and nothing can be predicted. */
export function simulateProducts(s: ContentStrategy, products: Product[], campaigns: Campaign[], total: number, now = Date.now()): ProductShare[] | undefined {
  const active = products.filter((p) => p.active);
  const spread = (list: Product[], shares: number[]): ProductShare[] => {
    const posts = split(total, shares);
    return list.length && posts.some(Boolean) ? list.map((product, i) => ({ product, posts: posts[i] })) : [{ posts: total }];
  };
  switch (s.productMode) {
    case 'ai':
      return undefined;
    case 'educational':
    case 'awareness':
      return [{ posts: total }];
    case 'single':
      return spread(active.filter((p) => p.id === s.productId), [1]);
    case 'weighted':
      return spread(active, active.map((p) => p.weight));
    case 'campaign': {
      const ids = new Set(campaigns.filter((c) => c.active && c.startAt <= now && c.endAt >= now).flatMap((c) => c.productIds));
      const list = active.filter((p) => ids.has(p.id));
      return spread(list, list.map(() => 1));
    }
    default:
      return spread(active, active.map(() => 1));
  }
}
