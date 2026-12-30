import { reviewCaption } from '@/services/autopilot/editor';
import { ensureTopics, rankedSubjects } from '@/services/research/select';
import { DEFAULT_CONFIG, saveResearchConfig } from '@/services/research/sources';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { GenerateRequest } from '@/services/ai/AIRouter';
import type { Post, TopicCandidate } from '@/types/models';

const now = Date.UTC(2026, 9, 20);
const day = 86_400_000;
const q = { brandId: 'a', platform: 'threads' as const, now };
const candidate = (id: string): TopicCandidate => ({
  id, brandId: 'a', title: 'Keluhan pelanggan ' + id, problem: 'Nota hilang', angle: 'Cara menyimpan bukti',
  status: 'new', createdAt: now, audience: '', reason: '', origin: 'local', confidence: 1, platforms: [],
  sourceIds: ['customer'], penalties: [], score: 0,
  factors: { audience: 80, pain: 80, useful: 80, engagement: 70, freshness: 75, brand: 75, commercial: 15 },
});
const post: Post = {
  id: 'old', platform: 'threads', brandId: 'a', accountId: '1', text: 'Kiat memilih pewangi',
  mediaIds: [], status: 'published', publishedAt: now - 40 * day, createdAt: 0, updatedAt: 0, engagement: 20,
  source: 'manual', fingerprint: 'old', attempts: 0,
};

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await db.brands.add({ ...CUCIQU_SEED, id: 'a', createdAt: 0, updatedAt: 0 });
  await db.products.bulkAdd(['A', 'B'].map((name) => ({
    id: name, name: 'Product ' + name, brandId: 'a', type: 'saas' as const, priority: 1, weight: 1, active: true,
    pricing: name === 'A' ? 'Rp123' : 'Rp456', createdAt: 0, updatedAt: 0,
  })));
});

test('compares all four sources, respects consent, product scope and recent titles without consuming trends', async () => {
  const s = await getSettings('a');
  await db.researchSources.add({ id: 'customer', brandId: 'a', kind: 'customer', productId: 'A', title: 'FAQ', excerpt: '', fetchedAt: now });
  await db.topicCandidates.bulkAdd([{ ...candidate('good'), productId: 'A' }, { ...candidate('bad'), productId: 'B' }]);
  const saved = { id: 'saved', brandId: 'a', title: 'Cara mencegah pakaian tertukar', body: '', kind: 'tips', createdAt: now };
  await db.ideas.bulkAdd([saved, { ...saved, id: 'trend', title: 'Promo diskon', kind: 'trending' },
    { ...saved, id: 'foreign', productId: 'B' }, { ...saved, id: 'linked', topicId: 'good' }]);
  const query = { ...q, productId: 'A' };
  expect((await rankedSubjects(query, s, [post])).map((r) => r.kind)).toEqual(['saved', 'recycled', 'trending']);
  await saveResearchConfig('a', { ...DEFAULT_CONFIG, customer: true });
  const ranked = await rankedSubjects(query, s, [post]);
  expect(ranked.map((r) => r.kind)).toEqual(['research', 'saved', 'recycled', 'trending']);
  expect(ranked[0].reasons.join(' ')).toMatch(/masukan pelanggan/);
  expect((await db.ideas.get('trend'))?.kind).toBe('trending');
  const recent = { ...post, title: saved.title, publishedAt: now };
  expect((await rankedSubjects(query, s, [recent])).some((r) => r.kind === 'saved')).toBe(false);
  expect((await rankedSubjects({ ...q, productId: 'B' }, s, [])).some((r) => r.topic)).toBe(false);
});

test('weekly monitor refreshes a full topic pool only once per week, even if AI fails', async () => {
  await db.topicCandidates.bulkAdd(Array.from({ length: 5 }, (_, i) => ({ ...candidate(String(i)), sourceIds: [] })));
  await saveResearchConfig('a', { ...DEFAULT_CONFIG, competitorUrls: ['https://example.org'] });
  const generate = vi.fn(async () => { throw new Error('offline'); });
  const deps = { allowed: async () => false, router: { generate } };
  for (const days of [0, 1, 6, 7]) await ensureTopics('a', now + days * day, deps);
  expect(generate).toHaveBeenCalledTimes(2);
});

test('editor receives the selected product facts only', async () => {
  const generate = vi.fn(async (req: GenerateRequest) => {
    expect(req.agent).toBe('editor');
    return { text: '{"verdict":"approve"}', providerId: 'ollama' as const, modelId: 'test' };
  });
  await reviewCaption({ generate }, { brandId: 'a', productId: 'A', platform: 'threads', language: 'id', caption: 'Halo!' });
  const evidence = generate.mock.calls[0][0].messages[1].content;
  expect(evidence).toContain('Rp123');
  expect(evidence).not.toContain('Rp456');
});
