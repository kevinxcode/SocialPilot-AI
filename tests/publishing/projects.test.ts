import { fingerprint } from '@/services/publishing/fingerprint';
import { autoReorder, processDue, type QueueDeps } from '@/services/publishing/PublishingQueue';
import { createDraft } from '@/services/publishing/posts';
import { nextGroup, postsForGroups } from '@/services/publishing/groupRotation';
import { queueIdeas, runIdeaJob, stopIdeaJob } from '@/services/content/ideasToQueue';
import { pickMedia } from '@/services/media/pick';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { PublishResult } from '@/services/publishing/Publisher';
import type { FbGroup, MediaItem, Post } from '@/types/models';

const MIN = 60_000;
const T0 = Date.parse('2026-11-10T03:00:00Z');
const publish = vi.fn(async (post: Post): Promise<PublishResult> => (post ? { status: 'published' } : { status: 'failed', reason: 'kosong' }));
const findExisting = vi.fn(async () => ({ found: false }));
const pub = { platform: 'threads' as const, preflight: async () => ({ ok: true }), publish, findExisting };
const deps: QueueDeps = { publishers: { threads: pub, facebook: pub, fbgroup: pub, instagram: pub }, notify: () => {}, loadMedia: async () => [] };

async function add(id: string, p: Partial<Post>, runAt = T0) {
  await db.posts.add({ id, platform: 'threads', accountId: 'a1', brandId: 'b1', text: `teks ${id}`, mediaIds: [], status: 'scheduled', scheduledAt: runAt, fingerprint: fingerprint(p.text ?? `teks ${id}`), source: 'manual', attempts: 0, createdAt: 0, updatedAt: 0, ...p });
  if ((p.status ?? 'scheduled') !== 'published') await db.queue.add({ id: `q-${id}`, kind: 'post', platform: p.platform ?? 'threads', postId: id, brandId: p.brandId ?? 'b1', runAt });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await resetDb();
  await chrome.storage.local.clear();
  for (const id of ['b1', 'b2']) await db.brands.add({ ...CUCIQU_SEED, id, name: id, createdAt: 0, updatedAt: 0 });
  await db.accounts.bulkAdd([
    { id: 'a1', brandId: 'b1', platform: 'threads', name: 'x', profileUrl: 'https://www.threads.com/@sama' },
    { id: 'a2', brandId: 'b2', platform: 'threads', name: 'x', profileUrl: 'https://threads.com/@Sama/' },
    { id: 'f1', brandId: 'b1', platform: 'facebook', name: 'p', profileUrl: 'https://www.facebook.com/satu' },
    { id: 'f2', brandId: 'b2', platform: 'facebook', name: 'q', profileUrl: 'https://www.facebook.com/dua' },
  ]);
  await updateSettings({ homeProjectId: 'b1', minGapMinutes: 60 });
  await updateSettings({ minGapMinutes: 20 }, 'b2');
});

test('two projects on the same account share one gap, and the longer gap counts', async () => {
  await add('live', { status: 'published', publishedAt: T0 - 30 * MIN });
  await add('next', { brandId: 'b2', accountId: 'a2' });
  await processDue(T0, deps);
  expect(publish).not.toHaveBeenCalled();
  expect((await db.queue.get('q-next'))?.runAt).toBe(T0 + 30 * MIN);
});

test('different accounts on one platform do not hold each other up', async () => {
  await add('live', { platform: 'facebook', accountId: 'f1', status: 'published', publishedAt: T0 - MIN });
  await add('next', { platform: 'facebook', accountId: 'f2', brandId: 'b2' });
  await processDue(T0, deps);
  expect(publish).toHaveBeenCalledTimes(1);
});

test('automatic re-ordering spaces a shared account across projects, not separate accounts', async () => {
  await add('one', {});
  await add('two', { brandId: 'b2', accountId: 'a2', createdAt: 1 });
  await add('p1', { platform: 'facebook', accountId: 'f1' });
  await add('p2', { platform: 'facebook', accountId: 'f2', brandId: 'b2' });
  await autoReorder(T0);
  const at = async (id: string) => (await db.queue.get(`q-${id}`))!.runAt;
  expect([await at('one'), await at('two')]).toEqual([T0, T0 + 60 * MIN]);
  expect([await at('p1'), await at('p2')]).toEqual([T0, T0]);
});

test('the same text is stopped on a shared account but allowed on another account', async () => {
  await add('live', { text: 'Sama persis', status: 'published', publishedAt: T0 - 5 * 3600_000 });
  await add('copy', { text: 'Sama persis', brandId: 'b2', accountId: 'a2' });
  await add('fb', { text: 'Sama persis', platform: 'facebook', accountId: 'f1', status: 'published', publishedAt: T0 - 5 * 3600_000 });
  await add('fb2', { text: 'Sama persis', platform: 'facebook', accountId: 'f2', brandId: 'b2' });
  await processDue(T0, deps);
  expect(publish.mock.calls.map(([p]) => p.id)).toEqual(['fb2']);
});

const group = (id: string, brandId: string, url: string): FbGroup => ({ id, brandId, name: id, url, rules: '', enabled: true });
test('one post per 24 h counts for the group address, also when two projects saved it', async () => {
  const groups = [group('g1', 'b1', 'https://www.facebook.com/groups/9'), group('g2', 'b2', 'https://facebook.com/groups/9/')];
  await db.groups.bulkAdd(groups);
  await add('live', { platform: 'fbgroup', groupId: 'g1', status: 'published', publishedAt: T0 - 3 * 3600_000 });
  await add('next', { platform: 'fbgroup', groupId: 'g2', brandId: 'b2' });
  await processDue(T0, deps);
  expect(publish).not.toHaveBeenCalled();
  expect((await db.queue.get('q-next'))?.runAt).toBe(T0 + 21 * 3600_000);
  expect(nextGroup([groups[1]], postsForGroups([groups[1]], groups, [(await db.posts.get('live'))!]), T0)).toBeUndefined();
});

test('emergency stop: nothing goes out and times stay; a post that may be live is still checked', async () => {
  await updateSettings({ automation: { pausedAll: true } });
  await add('wait', {});
  await add('late', { status: 'verifying', attempts: 1, platform: 'facebook', accountId: 'f1' });
  await db.queue.add({ id: 'slot', kind: 'slot', platform: 'threads', brandId: 'b1', slotKey: 'x#0', runAt: T0 });
  await db.queue.update('q-wait', { immediate: true });
  const runSlot = vi.fn();
  expect(await autoReorder(T0 + MIN)).toBe(0);
  await processDue(T0 + MIN, { ...deps, runSlot });
  expect(publish).not.toHaveBeenCalled();
  expect(runSlot).not.toHaveBeenCalled();
  expect(findExisting).toHaveBeenCalledTimes(1);
  expect(await db.queue.get('q-wait')).toMatchObject({ runAt: T0 });
  expect(await db.queue.get('slot')).toMatchObject({ runAt: T0 });
  await updateSettings({ automation: { pausedAll: false } });
  await processDue(T0 + 2 * MIN, deps);
  expect(publish.mock.calls.map(([p]) => p.id)).toContain('wait');
});

test('stopped just before the click: the post waits and no attempt is counted', async () => {
  publish.mockResolvedValueOnce({ status: 'held', reason: 'stop' });
  await add('p', {});
  await processDue(T0, deps);
  expect(await db.posts.get('p')).toMatchObject({ status: 'scheduled', attempts: 0, scheduledAt: T0 });
  expect(await db.queue.get('q-p')).toMatchObject({ runAt: T0 });
});

test('waiting posts of an archived project are held, not published', async () => {
  await db.brands.update('b2', { archivedAt: 1 });
  await add('p', { brandId: 'b2', accountId: 'a2' });
  await processDue(T0, deps);
  expect(publish).not.toHaveBeenCalled();
  expect((await db.posts.get('p'))?.status).toBe('scheduled');
});

test('drafts take the account and images of their own project', async () => {
  const media = (id: string, brandId: string, productId?: string) => ({ id, brandId, productId, name: id, type: 'image/png', size: 1, tags: [], usedCount: 0, createdAt: 0 }) as MediaItem;
  await db.media.bulkAdd([media('m1', 'b1'), media('m2', 'b2'), media('m2p', 'b2', 'p')]);
  const d = await createDraft({ platform: 'threads', text: 'halo', brandId: 'b2', productId: 'p', topicId: 't' });
  expect(d).toMatchObject({ accountId: 'a2', mediaIds: ['m2p'], productId: 'p', topicId: 't' });
  expect((await pickMedia([], { projectId: 'b1' }))?.id).toBe('m1');
});

describe('ideas to queue', () => {
  const caption = 'Tulis nomor urut di plastik dan di buku nota, lalu cocokkan sebelum cucian diambil pelanggan supaya tidak tertukar.';
  const text = JSON.stringify({ variations: [{ title: 't', hook: '', body: '', cta: '', hashtags: [], caption, suggestedTime: '', imagePrompt: '' }] });
  const router = { generate: vi.fn(async () => ({ text, providerId: 'ollama' as const, modelId: 'm' })) };
  beforeEach(async () => {
    await db.ideas.bulkAdd(['b1', 'b2'].map((brandId) => ({ id: `i-${brandId}`, brandId, title: brandId, body: '', kind: 'x', createdAt: 0 })));
  });

  test('each idea becomes a post of its own project', async () => {
    const r = await queueIdeas(['i-b1', 'i-b2'], { platform: 'threads', router, now: T0 });
    expect(r.queued).toBe(2);
    expect((await db.posts.toArray()).map((p) => [p.brandId, p.accountId]).sort()).toEqual([['b1', 'a1'], ['b2', 'a2']]);
  });

  test('Stop during the job is not undone by its next progress write', async () => {
    router.generate.mockImplementationOnce(async () => { await stopIdeaJob(); return { text, providerId: 'ollama', modelId: 'm' }; });
    const job = await runIdeaJob(['i-b1', 'i-b2'], ['threads'], false, router);
    expect(job).toMatchObject({ stopped: true, running: false, queued: 0 });
    expect(await db.posts.count()).toBe(0);
  });
});
