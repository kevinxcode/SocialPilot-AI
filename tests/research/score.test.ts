import {
  brandRelevance, currentFactors, dedupe, engagementFromHistory, FACTORS, normalizeWeights, PENALTY, scoreTopic, type ScoreContext,
} from '@/services/research/score';
import { simulateProducts, split } from '@/services/research/simulate';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';
import type { Product, TopicCandidate } from '@/types/models';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 23);
const topic = (p: Partial<TopicCandidate> = {}): TopicCandidate => ({
  id: 't', brandId: 'b', title: 'Pesanan kue tertukar di jam ramai', problem: 'Nama pemesan mirip', audience: 'toko kue', reason: '', angle: 'Label warna per jam ambil',
  platforms: [], sourceIds: ['s'], confidence: 0.6, factors: Object.fromEntries(FACTORS.map((f) => [f, 80])) as TopicCandidate['factors'],
  penalties: [], score: 0, status: 'new', origin: 'local', createdAt: NOW, ...p,
});
const ctx = (p: Partial<ScoreContext> = {}): ScoreContext => ({ weights: DEFAULT_SETTINGS.strategy.topicWeights, now: NOW, cooldownDays: 14, history: [], ...p });
const reasons = (c: TopicCandidate) => c.penalties.map((p) => p.reason);

test('weights are normalised to 100; unusable weights fall back to the defaults', () => {
  const w = normalizeWeights({ audience: 1, pain: 1 });
  expect(w.audience).toBe(50);
  expect(FACTORS.reduce((a, f) => a + normalizeWeights({ audience: 3, brand: 7, pain: -5 })[f], 0)).toBeCloseTo(100);
  expect(normalizeWeights({})).toEqual(normalizeWeights(DEFAULT_SETTINGS.strategy.topicWeights));
});

test('score is the weighted mean of the factors', () => {
  expect(scoreTopic(topic(), ctx()).score).toBe(80);
  const only = topic({ factors: { ...topic().factors, pain: 100, audience: 0 } });
  expect(scoreTopic(only, ctx({ weights: { pain: 3, audience: 1 } })).score).toBe(75);
});

test('each penalty is found, explained and subtracted; the score never leaves 0-100', () => {
  const noSource = scoreTopic(topic({ sourceIds: [] }), ctx());
  expect(reasons(noSource)).toEqual([PENALTY.noSource]);
  expect(noSource.score).toBe(60);
  expect(reasons(scoreTopic(topic({ title: 'Promo kue ulang tahun' }), ctx()))).toContain(PENALTY.promo);
  expect(reasons(scoreTopic(topic({ title: 'Rahasia besar toko kue yang laris' }), ctx()))).toContain(PENALTY.clickbait);
  expect(reasons(scoreTopic(topic({ title: 'Kue yang sedang viral' }), ctx()))).toContain(PENALTY.claim);
  expect(reasons(scoreTopic(topic({ title: 'Kue yang sedang viral' }), ctx({ hasTrendSource: true })))).not.toContain(PENALTY.claim);
  const expired = scoreTopic(topic({ expiresAt: NOW - 1 }), ctx());
  expect(reasons(expired)).toContain(PENALTY.expired);
  expect(expired.score).toBe(0);
  const opening = scoreTopic(topic(), ctx({ history: [{ text: 'Pesanan kue tertukar? Begini cara toko tetangga mengatur rak pendingin supaya hemat listrik setiap malam', at: 0 }] }));
  expect(reasons(opening)).toContain(PENALTY.opening);
});

test('similar content: within the cooldown it counts as recent, later only as similar', () => {
  const text = 'Pesanan kue tertukar di jam ramai';
  expect(reasons(scoreTopic(topic(), ctx({ history: [{ text, at: NOW - 3 * DAY }] })))).toContain(PENALTY.recent);
  const old = reasons(scoreTopic(topic(), ctx({ history: [{ text, at: NOW - 40 * DAY }] })));
  expect(old).toContain(PENALTY.similar);
  expect(old).not.toContain(PENALTY.recent);
  expect(reasons(scoreTopic(topic(), ctx({ history: [{ text: 'Cara menghitung modal warung kopi', at: NOW }] })))).toEqual([]);
});

test('embedding similarities replace word overlap when given', () => {
  const history = [{ text: 'kata yang sama sekali berbeda', at: NOW - DAY }];
  expect(reasons(scoreTopic(topic(), ctx({ history, similarities: [0.95] })))).toContain(PENALTY.recent);
  expect(reasons(scoreTopic(topic(), ctx({ history, similarities: [0.5] })))).toEqual([]);
});

test('freshness fades with age', () => {
  expect(currentFactors(topic(), NOW + 5 * DAY).freshness).toBe(60);
  expect(currentFactors(topic(), NOW + 90 * DAY).freshness).toBe(0);
});

test('engagement: 0 counts, unknown does not, and nothing comparable means no value', () => {
  const like = 'Pesanan kue tertukar jam ramai';
  expect(engagementFromHistory(topic(), [{ text: like, at: 0, engagement: 10 }, { text: like, at: 0, engagement: 0 }, { text: like, at: 0 }])).toEqual({ value: 50, average: 5, count: 2 });
  expect(engagementFromHistory(topic(), [{ text: like, at: 0 }])).toBeUndefined();
  expect(engagementFromHistory(topic(), [{ text: 'hal lain', at: 0, engagement: 9 }])).toBeUndefined();
});

test('brand relevance follows the project vocabulary', () => {
  expect(brandRelevance(topic(), 'Toko kue pesanan pemesan ramai label warna ambil nama')).toBeGreaterThan(brandRelevance(topic(), 'Bengkel motor'));
  expect(brandRelevance(topic(), '')).toBe(0);
});

test('dedupe keeps the best of near-identical topics', () => {
  const list = [topic({ id: 'a', score: 40 }), topic({ id: 'b', score: 70 }), topic({ id: 'c', title: 'Lain', score: 10 })];
  expect(dedupe(list, (x, y) => x.title === y.title).map((c) => c.id)).toEqual(['b', 'c']);
});

test('simulation adds up and follows the product mode', () => {
  expect(split(20, [30, 20, 15, 10, 10, 10, 5]).reduce((a, b) => a + b, 0)).toBe(20);
  const p = (id: string, weight: number, active = true) => ({ id, weight, active, name: id }) as Product;
  const s = DEFAULT_SETTINGS.strategy;
  const products = [p('a', 3), p('b', 1), p('off', 9, false)];
  expect(simulateProducts({ ...s, productMode: 'weighted' }, products, [], 20)?.map((x) => x.posts)).toEqual([15, 5]);
  expect(simulateProducts({ ...s, productMode: 'ai' }, products, [], 20)).toBeUndefined();
  expect(simulateProducts({ ...s, productMode: 'educational' }, products, [], 20)).toEqual([{ posts: 20 }]);
  expect(simulateProducts({ ...s, productMode: 'single', productId: 'off' }, products, [], 20)).toEqual([{ posts: 20 }]);
});
