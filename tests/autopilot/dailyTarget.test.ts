import { dailyPlanStatus, ensurePlanned, planDay, previewDay, replan } from '@/services/autopilot/planner';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import type { Post } from '@/types/models';

const MIN = 60_000;
const DAY = '2026-11-10';
const at = (hhmm: string) => Date.parse(`${DAY}T${hhmm}:00+07:00`);
const MIDNIGHT = at('00:01');

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await db.brands.add({ ...CUCIQU_SEED, id: 'b1', createdAt: 0, updatedAt: 0 });
  await updateSettings({
    homeProjectId: 'b1', minGapMinutes: 10,
    autopilot: { enabled: true, postsPerDay: 20, windowStart: '09:00', windowEnd: '19:00', facebookOffsetMinutes: 3, platforms: { threads: true, facebook: true } },
  });
});
const post = (id: string, p: Partial<Post>): Post => ({
  id, brandId: 'b1', platform: 'threads', accountId: '', text: id, mediaIds: [], status: 'published', fingerprint: id, source: 'autopilot', attempts: 0, createdAt: 0, updatedAt: 0, ...p,
});

test('09:00–19:00, gap 10, target 20, Facebook +3 min: 20 Threads and 20 Facebook slots, all inside the window', async () => {
  const slots = planDay(DAY, await getSettings());
  const threads = slots.filter((q) => q.platform === 'threads');
  const facebook = slots.filter((q) => q.platform === 'facebook');
  expect([threads.length, facebook.length]).toEqual([20, 20]);
  expect(slots.every((q) => q.runAt >= at('09:00') && q.runAt < at('19:00'))).toBe(true);
  for (const f of facebook) expect(f.runAt - threads.find((q) => q.slotKey === f.slotKey)!.runAt).toBe(3 * MIN);
  for (let i = 1; i < 20; i++) expect(threads[i].runAt - threads[i - 1].runAt).toBeGreaterThanOrEqual(10 * MIN);
});

test.each([1, 5, 10, 15, 20, 30, 50, 100, 144])('target %i is planned in full when the day has room', async (n) => {
  await updateSettings({ autopilot: { postsPerDay: n, windowStart: '00:00', windowEnd: '24:00', facebookOffsetMinutes: 0 } });
  await ensurePlanned(at('00:00') - 1);
  for (const platform of ['threads', 'facebook'] as const) {
    const slots = (await db.queue.where('platform').equals(platform).toArray()).filter((q) => q.slotKey?.startsWith(DAY)).sort((a, b) => a.runAt - b.runAt);
    expect(slots).toHaveLength(n);
    expect(new Set(slots.map((q) => q.slotKey)).size).toBe(n);
    for (let i = 1; i < n; i++) expect(slots[i].runAt - slots[i - 1].runAt).toBeGreaterThanOrEqual(10 * MIN);
  }
  expect(await dailyPlanStatus('b1', at('00:00'))).toMatchObject({ target: n, platforms: { threads: { target: n, planned: n }, facebook: { planned: n } } });
});

test('a platform can have its own target; 0 follows the general one', async () => {
  await updateSettings({ autopilot: { platformTargets: { threads: 0, facebook: 5 } } });
  const slots = planDay(DAY, await getSettings());
  expect(slots.filter((q) => q.platform === 'threads')).toHaveLength(20);
  const facebook = slots.filter((q) => q.platform === 'facebook');
  expect(facebook).toHaveLength(5);
  expect(facebook.at(-1)!.runAt - facebook[0].runAt).toBeGreaterThan(6 * 60 * MIN); // spread over the day, not all in the morning
});

test('status explains why the target is not reached and counts real rows only', async () => {
  await updateSettings({ autopilot: { postsPerDay: 100 } });
  await db.posts.bulkAdd([
    post('p', { publishedAt: at('10:00') }), post('w', { status: 'scheduled', scheduledAt: at('12:00') }), post('f', { status: 'failed', updatedAt: at('09:30') }),
    post('manual', { source: 'manual', publishedAt: at('10:00') }), post('other', { brandId: 'b2', publishedAt: at('10:00') }), post('old', { publishedAt: at('10:00') - 86_400_000 }),
  ]);
  const st = await dailyPlanStatus('b1', at('11:00'));
  expect(st).toMatchObject({ target: 100, capacity: 60, gap: 10, windowStart: '09:00', platforms: { threads: { target: 100, published: 1, waiting: 1, failed: 1 } } });
  expect(st.reason).toMatch(/hanya 60 slot/);
  await updateSettings({ automation: { pausedAll: true } });
  expect((await dailyPlanStatus('b1', at('11:00'))).reason).toMatch(/Berhenti darurat/);
});

test('changing settings at midday never plans more than the target together with posts already made', async () => {
  await ensurePlanned(MIDNIGHT);
  // 8 slots already became posts, one is being written right now
  const threads = (await db.queue.where('platform').equals('threads').toArray()).filter((q) => q.slotKey!.startsWith(DAY)).sort((a, b) => a.runAt - b.runAt);
  await db.queue.bulkDelete(threads.slice(0, 8).map((q) => q.id));
  await db.posts.bulkAdd(threads.slice(0, 8).map((q) => post(`t${q.slotKey}`, { createdAt: q.runAt, publishedAt: q.runAt })));
  const now = threads[8].runAt;
  await db.queue.update(threads[8].id, { lockedUntil: now + 5 * MIN });
  await updateSettings({ autopilot: { windowEnd: '21:00' } });
  await replan(now, ['b1']);
  const left = (await db.queue.where('platform').equals('threads').toArray()).filter((q) => q.slotKey!.startsWith(DAY));
  expect(left.filter((q) => q.id === threads[8].id)).toHaveLength(1); // the running slot is kept, once
  expect(left.filter((q) => q.slotKey === threads[8].slotKey)).toHaveLength(1);
  expect(left.length + 8).toBeLessThanOrEqual(20);
});

test('planning and re-planning at the same moment leave exactly one full schedule', async () => {
  await ensurePlanned(MIDNIGHT);
  await Promise.all([ensurePlanned(MIDNIGHT), replan(MIDNIGHT), ensurePlanned(MIDNIGHT)]);
  const slots = (await db.queue.toArray()).filter((q) => q.slotKey!.startsWith(DAY));
  expect(slots).toHaveLength(40);
});

test('preview shows a full day and writes nothing', async () => {
  await updateSettings({ autopilot: { enabled: false } });
  expect(await previewDay('b1', await getSettings('b1'), MIDNIGHT)).toHaveLength(40);
  expect(await db.queue.count()).toBe(0);
});
