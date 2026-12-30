import type { GenerateRequest } from '@/services/ai/AIRouter';
import { runAdvisor } from '@/services/autopilot/advisors';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import type { Post } from '@/types/models';

const now = Date.now();
const old = now - 31 * 86_400_000;
const generate = vi.fn(async (req: GenerateRequest) => ({
  text: '<think>notes</think> ' + req.agent, providerId: 'ollama' as const, modelId: 'test', latencyMs: 4,
}));
const router = { generate };

beforeEach(async () => {
  generate.mockClear();
  await resetDb();
  await chrome.storage.local.clear();
  await db.brands.add({ ...CUCIQU_SEED, id: 'b', createdAt: now, updatedAt: now });
});

test('missing evidence or missing brand does not incur a model call', async () => {
  await expect(runAdvisor('researcher', 'b', '', router)).rejects.toThrow(/kompetitor/);
  await expect(runAdvisor('analyst', 'b', '', router)).rejects.toThrow(/30 hari/);
  await expect(runAdvisor('researcher', 'missing', 'example', router)).rejects.toThrow(/merek/);
  expect(generate).not.toHaveBeenCalled();
});

test('research uses recent saved trend ideas for the selected brand and manual observations', async () => {
  const idea = { id: 'a', brandId: 'b', kind: 'trending-used', title: 'wash', body: 'quick wash', createdAt: now };
  await db.ideas.bulkAdd([idea, { ...idea, id: 'c', title: 'old', createdAt: old }, { ...idea, id: 'd', title: 'private', brandId: 'd' }]);
  expect(await runAdvisor('researcher', 'b', 'example', router)).toBe('researcher');
  const req = generate.mock.calls[0][0];
  expect(req).toMatchObject({ purpose: 'autopilot', agent: 'researcher' });
  expect(JSON.parse(req.messages[1].content).evidence).toMatchObject({ competitorNotes: 'example', savedIdeas: [{ title: 'wash' }] });
  expect(await db.ideas.get('a')).toEqual(idea);
});

test('performance includes zero scores but excludes missing measurements, replies, stale and other brands', async () => {
  const post: Post = {
    id: '1', platform: 'threads', text: 'wash', accountId: 'a', mediaIds: [], status: 'published',
    source: 'manual', brandId: 'b', createdAt: now, publishedAt: now, updatedAt: now, attempts: 0, fingerprint: '1', engagement: 8,
  };
  await db.posts.bulkAdd([
    post, { ...post, id: '2', engagement: 0 }, { ...post, id: '3', engagement: undefined },
    { ...post, id: '4', brandId: 'c' }, { ...post, id: '5', publishedAt: old }, { ...post, id: '6', replyTo: 'p' },
  ]);
  expect(await runAdvisor('analyst', 'b', 'private', router)).toBe('analyst');
  const req = generate.mock.calls[0][0];
  expect(req.messages[1].content).not.toContain('private');
  expect(JSON.parse(req.messages[1].content).evidence).toMatchObject({
    published: 3, byPlatformAndFormat: [{ measured: 2, meanEngagement: 4 }],
  });
});
