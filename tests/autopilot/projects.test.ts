import { AutomationStoppedError } from '@/services/ai/stop';
import { findConflicts } from '@/services/autopilot/conflicts';
import { ensurePlanned, replan } from '@/services/autopilot/planner';
import { stateKey, workingProjects } from '@/services/autopilot/projects';
import { runSlot } from '@/services/autopilot/runner';
import { processDue, recoverOnStartup } from '@/services/publishing/PublishingQueue';
import { recordTopic } from '@/services/content/topics';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import type { GenerateRequest } from '@/services/ai/AIRouter';
import type { Publisher } from '@/services/publishing/Publisher';
import type { Product, QueueItem, TopicCandidate } from '@/types/models';

const NOW = Date.parse('2026-11-10T04:30:00Z'); // 11:30 WIB
const MIDNIGHT = Date.parse('2026-11-09T17:01:00Z');
const caption = 'Nota laundry sering hilang waktu pesanan ramai. Coba tulis nomor urut di plastik dan di buku, lalu cocokkan sebelum cucian diambil pelanggan.';
const reply = JSON.stringify({ variations: [{ title: 't', hook: '', body: '', cta: '', hashtags: [], caption, suggestedTime: '', imagePrompt: '' }] });
const answer = { text: reply, providerId: 'ollama' as const, modelId: 'm' };
const notify = vi.fn();
const slot = (p: Partial<QueueItem> = {}): QueueItem => ({ id: 's', kind: 'slot', platform: 'threads', brandId: 'b2', slotKey: '2026-11-10#0', contentType: 'educational', runAt: NOW, ...p });

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await db.brands.bulkAdd([
    { ...CUCIQU_SEED, id: 'b1', name: 'Satu', createdAt: 0, updatedAt: 0 },
    { ...CUCIQU_SEED, id: 'b2', name: 'Dua', createdAt: 0, updatedAt: 0 },
  ]);
  await db.accounts.bulkAdd([
    { id: 'a1', brandId: 'b1', platform: 'threads', name: 'satu', profileUrl: 'https://www.threads.com/@satu' },
    { id: 'a2', brandId: 'b2', platform: 'threads', name: 'dua', profileUrl: 'https://www.threads.com/@dua' },
  ]);
  await updateSettings({ homeProjectId: 'b1', activeBrandId: 'b1' });
  const autopilot = { enabled: true, postsPerDay: 2, attachMedia: false, platforms: { threads: true, facebook: false } };
  await updateSettings({ autopilot }, 'b1');
  await updateSettings({ autopilot: { ...autopilot, postsPerDay: 3 } }, 'b2');
});

test('each project gets its own slots; re-planning one leaves the other untouched', async () => {
  await ensurePlanned(MIDNIGHT);
  const of = async (id: string) => (await db.queue.where('brandId').equals(id).toArray()).filter((q) => q.slotKey!.startsWith('2026-11-10'));
  expect([(await of('b1')).length, (await of('b2')).length]).toEqual([2, 3]);
  const before = (await of('b1')).map((q) => q.id).sort();
  await updateSettings({ autopilot: { postsPerDay: 5 } }, 'b2');
  await replan(MIDNIGHT, ['b2']);
  expect((await of('b1')).map((q) => q.id).sort()).toEqual(before);
  expect(await of('b2')).toHaveLength(5);
});

test('the home project keeps its old state keys', async () => {
  expect([await stateKey('x', 'b1'), await stateKey('x', 'b2'), await stateKey('x')]).toEqual(['x', 'x:b2', 'x']);
  await recordTopic('Bisnis Laundry', 'manual', false, 1, 'b1');
  await recordTopic('Bisnis Laundry', 'manual', false, 1, 'b2');
  expect((await db.topics.toCollection().primaryKeys()).sort()).toEqual(['b2:bisnislaundry', 'bisnislaundry']);
});

test('before the migration only the open project runs', async () => {
  await chrome.storage.local.clear();
  await updateSettings({ activeBrandId: 'b2' });
  expect((await workingProjects()).map((p) => p.id)).toEqual(['b2']);
});

test('weighted products reach the slots and the post', async () => {
  const product = (id: string, weight: number) => ({ id, brandId: 'b2', type: 'saas', name: id, active: true, priority: 1, weight, createdAt: 0, updatedAt: 0 }) as Product;
  await db.products.bulkAdd([product('p1', 60), product('p2', 25), product('p3', 15)]);
  await updateSettings({ minGapMinutes: 10, strategy: { productMode: 'weighted' }, autopilot: { postsPerDay: 20 } }, 'b2');
  await ensurePlanned(MIDNIGHT);
  const slots = (await db.queue.where('brandId').equals('b2').toArray()).filter((q) => q.slotKey!.startsWith('2026-11-10'));
  const n = (id: string) => slots.filter((q) => q.productId === id).length;
  expect([n('p1'), n('p2'), n('p3')]).toEqual([12, 5, 3]);
  await db.queue.clear();
  await db.queue.add(slot({ productId: 'p2' }));
  await runSlot(slot({ productId: 'p2' }), NOW, { notify, router: { generate: async () => answer } });
  expect((await db.posts.toArray())[0]).toMatchObject({ brandId: 'b2', productId: 'p2' });
  expect((await db.queue.toArray())[0]).toMatchObject({ kind: 'post', brandId: 'b2', productId: 'p2' });
});

test('opening another project while a job runs does not change the project of the job', async () => {
  await db.queue.add(slot());
  const seen: (string | undefined)[] = [];
  const generate = async (req: GenerateRequest) => {
    seen.push(req.projectId);
    await updateSettings({ activeBrandId: 'b1' });
    return answer;
  };
  await updateSettings({ activeBrandId: 'b2' });
  await runSlot(slot(), NOW, { notify, router: { generate } });
  expect(await db.posts.toArray()).toMatchObject([{ brandId: 'b2', accountId: 'a2' }]);
  expect(new Set(seen)).toEqual(new Set(['b2']));
});

test('a researched topic of the project is used once and stored on the post', async () => {
  const topic = (id: string, brandId: string) => ({
    id, brandId, title: `Topik ${id}`, problem: 'nota hilang', audience: '', reason: '', angle: 'cara mencatat', platforms: [], sourceIds: [], confidence: 1,
    factors: { audience: 90, pain: 90, useful: 90, engagement: 90, freshness: 90, brand: 90, commercial: 90 }, penalties: [], score: 90, status: 'approved', origin: 'live', createdAt: NOW - 1000,
  }) as TopicCandidate;
  await db.topicCandidates.bulkAdd([topic('mine', 'b2'), topic('other', 'b1')]);
  await db.queue.add(slot());
  await runSlot(slot(), NOW, { notify, router: { generate: async () => answer } });
  expect((await db.posts.toArray())[0]).toMatchObject({ topicId: 'mine', title: 'Topik mine' });
  expect((await db.topicCandidates.get('mine'))?.status).toBe('used');
  expect((await db.topicCandidates.get('other'))?.status).toBe('approved');
});

test('a project archived while its post is being written: nothing is scheduled, the slot is dropped with a reason', async () => {
  await db.queue.add(slot());
  await runSlot(slot(), NOW, { notify, router: { generate: async () => { await db.brands.update('b2', { archivedAt: NOW }); return answer; } } });
  expect(await db.posts.count()).toBe(0);
  expect(await db.queue.count()).toBe(0);
  expect((await db.logs.toArray()).some((l) => /archived/.test(l.message) && l.brandId === 'b2')).toBe(true);
});

test('slots of an archived or deleted project are removed by the planner', async () => {
  await ensurePlanned(MIDNIGHT);
  await db.brands.update('b2', { archivedAt: 1 });
  await ensurePlanned(MIDNIGHT);
  expect(await db.queue.where('brandId').equals('b2').count()).toBe(0);
  expect(await db.queue.where('brandId').equals('b1').count()).toBeGreaterThan(0);
  await db.brands.delete('b1');
  await db.brands.update('b2', { archivedAt: undefined });
  await ensurePlanned(MIDNIGHT);
  expect(await db.queue.where('brandId').equals('b1').count()).toBe(0);
  expect(await db.queue.where('brandId').equals('b2').count()).toBeGreaterThan(0); // restored: planned again
});

test.each([['the reply arrives anyway', false], ['the call is aborted', true]])('emergency stop during writing keeps the slot and its time (%s)', async (_, aborts) => {
  await db.ideas.add({ id: 'i', brandId: 'b2', title: 'Tren', body: '', kind: 'trending', createdAt: NOW - 1000 });
  await db.queue.add(slot({ lockedUntil: NOW + 60_000 }));
  const generate = async () => {
    await updateSettings({ automation: { pausedAll: true } });
    if (aborts) throw new AutomationStoppedError();
    return answer;
  };
  await runSlot(slot(), NOW, { notify, router: { generate } });
  expect(await db.posts.count()).toBe(0);
  const kept = (await db.queue.get('s'))!;
  expect(kept.runAt).toBe(NOW);
  expect(kept.lockedUntil).toBeUndefined();
  expect((await db.ideas.get('i'))?.kind).toBe('trending'); // the idea is free again
});

test('worker restart: a slot that was being written runs again for its own project, once', async () => {
  await db.queue.add(slot({ lockedUntil: NOW - 1 }));
  await recoverOnStartup(NOW);
  const publisher = { platform: 'threads', preflight: vi.fn(), publish: vi.fn(async () => ({ status: 'published', url: 'https://www.threads.com/@dua/post/1' })), findExisting: vi.fn(async () => ({ found: false })) };
  const deps = {
    publishers: { threads: publisher } as unknown as Record<'threads', Publisher> as never, notify, loadMedia: async () => [],
    runSlot: (q: QueueItem, t: number) => runSlot(q, t, { notify, router: { generate: async () => answer } }),
  };
  await processDue(NOW, deps);
  await processDue(NOW + 1000, deps);
  await processDue(NOW + 2000, deps);
  expect(publisher.publish).toHaveBeenCalledTimes(1);
  expect(await db.posts.toArray()).toMatchObject([{ brandId: 'b2', status: 'published' }]);
});

test('conflicts: shared accounts are found before a project is switched on', async () => {
  expect(await findConflicts()).toEqual([]);
  await db.accounts.update('a2', { profileUrl: 'https://www.threads.com/@Satu/' });
  await updateSettings({ autopilot: { enabled: false } }, 'b2');
  expect(await findConflicts()).toEqual([]);
  const [c] = await findConflicts(['b2']);
  expect(c).toMatchObject({ kind: 'account', platform: 'threads', total: 5, capacity: 10 });
  expect(c.projects.map((p) => p.id).sort()).toEqual(['b1', 'b2']);
  expect((await getSettings('b2')).autopilot.enabled).toBe(false); // asking changes nothing
});
