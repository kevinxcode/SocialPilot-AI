import { contentTypeCycle, productCycle, weightedCycle } from '@/services/autopilot/rotation';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';
import type { Campaign, ContentStrategy, Product } from '@/types/models';

const strategy = (p: Partial<ContentStrategy> = {}): ContentStrategy => ({ ...DEFAULT_SETTINGS.strategy, ...p });
const product = (id: string, weight: number, active = true) => ({ id, brandId: 'b', name: id, weight, active, priority: 1 }) as Product;
const count = <T,>(list: T[]) => list.reduce<Record<string, number>>((o, v) => ({ ...o, [String(v)]: (o[String(v)] ?? 0) + 1 }), {});
const DEFAULT_TYPES = DEFAULT_SETTINGS.autopilot.contentTypes;

test('60/25/15 over 20 posts gives 12/5/3, spread out and the same every time', () => {
  const run = () => weightedCycle([{ value: 'a', weight: 60 }, { value: 'b', weight: 25 }, { value: 'c', weight: 15 }]);
  const cycle = run();
  expect(cycle).toHaveLength(20);
  expect(count(cycle)).toEqual({ a: 12, b: 5, c: 3 });
  expect(cycle.join('')).not.toMatch(/aaa|bb|cc/);
  expect(run()).toEqual(cycle);
});

test('zero weights: equal turns when all are zero, no turn when only some are', () => {
  expect(count(weightedCycle([{ value: 'a', weight: 0 }, { value: 'b', weight: 0 }]))).toEqual({ a: 1, b: 1 });
  expect(weightedCycle([{ value: 'a', weight: 0 }, { value: 'b', weight: 3 }])).toEqual(['b']);
  expect(weightedCycle([])).toEqual([]);
});

test('the default content mix keeps its shares', () => {
  const cycle = contentTypeCycle(strategy(), DEFAULT_TYPES);
  const share = (t: string[]) => cycle.filter((x) => t.includes(x)).length / cycle.length;
  expect(share(['educational'])).toBeCloseTo(0.3);
  expect(share(['question', 'engagement'])).toBeCloseTo(0.15);
  expect(share(['promotional'])).toBeCloseTo(0.05);
});

test('content types the user picked stay the only ones used', () => {
  expect(new Set(contentTypeCycle(strategy(), ['tips', 'storytelling']))).toEqual(new Set(['tips', 'storytelling']));
  expect(contentTypeCycle(strategy({ mix: { ...strategy().mix, promo: 0 } }), ['promotional'])).toEqual(['promotional']);
});

test('educational and awareness modes never promote', () => {
  const edu = contentTypeCycle(strategy({ productMode: 'educational' }), DEFAULT_TYPES);
  expect(edu).not.toContain('soft-selling');
  expect(edu).not.toContain('promotional');
  expect(contentTypeCycle(strategy({ productMode: 'awareness' }), DEFAULT_TYPES)).not.toContain('promotional');
});

test('product modes', () => {
  const list = [product('a', 60), product('b', 25), product('c', 15), product('off', 100, false)];
  const now = 1000;
  const campaign = (productIds: string[], endAt: number) => ({ id: 'k', brandId: 'b', productIds, startAt: 0, endAt, active: true }) as Campaign;
  expect(count(productCycle(strategy({ productMode: 'weighted' }), list))).toEqual({ a: 12, b: 5, c: 3 });
  expect(count(productCycle(strategy({ productMode: 'all' }), list))).toEqual({ a: 1, b: 1, c: 1 });
  expect(productCycle(strategy({ productMode: 'single', productId: 'b' }), list)).toEqual(['b']);
  expect(productCycle(strategy({ productMode: 'single', productId: 'off' }), list)).toEqual([]);
  expect(productCycle(strategy({ productMode: 'campaign' }), list, [campaign(['c'], 2000)], now)).toEqual(['c']);
  expect(productCycle(strategy({ productMode: 'campaign' }), list, [campaign(['c'], 500)], now)).toHaveLength(3); // over: all take turns
  for (const productMode of ['ai', 'educational', 'awareness'] as const) expect(productCycle(strategy({ productMode }), list)).toEqual([]);
});
