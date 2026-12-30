// @vitest-environment jsdom
import { commentBlockReason, commentBudget, automaticComments } from '@/services/autopilot/comments';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';
import { db, resetDb, seedIfEmpty } from '@/services/storage/db';
import type { RouterLike } from '@/services/content/generate';
import type { Post } from '@/types/models';

const now = Date.parse('2026-11-09T05:00:00Z');
const settings = () => ({ ...structuredClone(DEFAULT_SETTINGS), autopilot: { ...structuredClone(DEFAULT_SETTINGS.autopilot), enabled: true } });
function reply(patch: Partial<Post> = {}): Post {
  return { id: 'r', accountId: 'a', platform: 'threads', text: 'Useful reply', mediaIds: [], status: 'published', fingerprint: 'usefulreply', source: 'autopilot', attempts: 1, createdAt: now - 2 * 3600_000, updatedAt: now, replyTo: 'https://www.threads.com/@x/post/abc', ...patch };
}

test('automatic comments follow master pause, platform; comments run outside the working window', () => {
  const s = settings();
  expect(commentBudget(s, [], now)).toBe(true);
  s.autopilot.paused = true;
  expect(commentBudget(s, [], now)).toBe(false);
  s.autopilot.paused = false;
  s.autopilot.platforms.threads = false;
  expect(commentBudget(s, [], now)).toBe(false);
  expect(commentBudget(settings(), [], Date.parse('2026-11-09T21:00:00Z'))).toBe(true);
});

test('daily cap, gap and unresolved replies prevent another comment', () => {
  const capped = { ...settings(), comments: { ...settings().comments, dailyLimit: 3 } };
  expect(commentBudget(capped, [reply(), reply(), reply()], now)).toBe(false);
  expect(commentBudget(settings(), Array.from({ length: 20 }, () => reply()), now)).toBe(false); // default: 20 per day
  expect(commentBudget(settings(), [reply({ publishedAt: now - 1000 })], now)).toBe(false);
  expect(commentBudget(settings(), [reply({ status: 'verifying', lastAttemptAt: now - 60_000 })], now)).toBe(false);
  expect(commentBudget(settings(), [reply()], now)).toBe(true);
});

test('malformed limits fail closed', () => {
  const s = settings();
  s.comments.dailyLimit = NaN;
  expect(commentBudget(s, [], now)).toBe(false);
});

test('crawler schedules one validated reply and overlapping scans cannot duplicate it', async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await seedIfEmpty();
  await chrome.storage.local.set({ settings: settings() });
  await db.accounts.add({ id: 'a', platform: 'threads', name: 'me', profileUrl: 'https://www.threads.com/@me' });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const router: RouterLike = { generate: async () => ({ text: JSON.stringify({ relevant: true, confidence: 0.98, comment: 'Pisahkan catatan setiap pelanggan agar mudah dicek.' }), providerId: 'ollama', modelId: 'test', latencyMs: 1 }) };
  const scrape = async () => [{ query: 'laundry', posts: [
    { text: 'Own post should never be a reply target', url: 'https://www.threads.com/@me/post/own', engagement: 100 },
    { text: 'Bagaimana mencatat cucian agar tidak tertukar?', url: 'https://www.threads.com/@owner/post/abc', engagement: 10 },
  ] }];
  try {
    await Promise.all([automaticComments(now, { router, scrape }), automaticComments(now, { router, scrape })]);
    const posts = await db.posts.toArray();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ replyTo: 'https://www.threads.com/@owner/post/abc', status: 'scheduled', mediaIds: [] });
    expect(await db.queue.count()).toBe(1);
    await automaticComments(now + 31 * 60_000, { router, scrape });
    expect(await db.posts.count()).toBe(1);
  } finally { clock.mockRestore(); }
});

test('automatic comments reply to a top result even without a strong match', async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await seedIfEmpty();
  await chrome.storage.local.set({ settings: settings() });
  await db.accounts.add({ id: 'a', platform: 'threads', name: 'me', profileUrl: 'https://www.threads.com/@me' });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const router: RouterLike = { generate: async () => ({ text: JSON.stringify({ relevant: true, confidence: 0.6, comment: 'Semoga lancar, catat tiap order supaya rapi.' }), providerId: 'ollama', modelId: 'test', latencyMs: 1 }) };
  const scrape = async () => [{ query: 'laundry', posts: [{ text: 'Hari ini laundry ramai sekali', url: 'https://www.threads.com/@owner/post/xyz', engagement: 1 }] }];
  try {
    await automaticComments(now, { router, scrape });
    expect(await db.posts.count()).toBe(1);
  } finally { clock.mockRestore(); }
});

test('an automatic run replies to the top 3 posts of the topic search, 2 min apart, within the daily limit', async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await seedIfEmpty();
  const s = settings();
  await chrome.storage.local.set({ settings: s });
  await db.accounts.add({ id: 'a', platform: 'threads', name: 'me', profileUrl: 'https://www.threads.com/@me' });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  let n = 0;
  const tips = ['Catat setiap order supaya tidak tertukar.', 'Beri label warna per pelanggan biar rapi.', 'Foto cucian saat masuk agar mudah dicek.', 'Kirim notifikasi saat cucian selesai.'];
  const router: RouterLike = { generate: async () => ({ text: JSON.stringify({ relevant: true, confidence: 0.9, comment: tips[n++ % tips.length] }), providerId: 'ollama', modelId: 'test', latencyMs: 1 }) };
  const scrape = async () => [{ query: 'laundry', posts: [1, 2, 3, 4, 5].map((i) => ({ text: `Post laundry nomor ${i}`, url: `https://www.threads.com/@u${i}/post/p${i}`, engagement: 10 - i })) }];
  try {
    await automaticComments(now, { router, scrape });
    const posts = (await db.posts.toArray()).sort((a, b) => a.scheduledAt! - b.scheduledAt!);
    expect(posts.map((p) => p.replyTo)).toEqual([1, 2, 3].map((i) => `https://www.threads.com/@u${i}/post/p${i}`));
    expect(posts[1].scheduledAt! - posts[0].scheduledAt!).toBe(2 * 60_000);
  } finally { clock.mockRestore(); }

  // Only 2 replies left today → only 2 are queued.
  await resetDb();
  await chrome.storage.local.clear();
  await seedIfEmpty();
  const limited = { ...s, comments: { ...s.comments, dailyLimit: 2 } };
  await chrome.storage.local.set({ settings: limited });
  await db.accounts.add({ id: 'a', platform: 'threads', name: 'me', profileUrl: 'https://www.threads.com/@me' });
  const clock2 = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    await automaticComments(now, { router, scrape });
    expect(await db.posts.count()).toBe(2);
  } finally { clock2.mockRestore(); }
});

test('a reply waiting for a retry after a failure does not hold automatic comments', () => {
  expect(commentBudget(settings(), [reply({ status: 'scheduled', error: 'Reply button not found', scheduledAt: now + 3600_000, updatedAt: now - 60_000 })], now)).toBe(true);
  expect(commentBudget(settings(), [reply({ status: 'scheduled', scheduledAt: now + 60_000, updatedAt: now - 60_000 })], now)).toBe(false);
});

test('a sent reply that stays unconfirmed stops holding comments after 30 min, but three of them do hold', () => {
  // Every feed check refreshes updatedAt; that must not extend the hold.
  const waiting = (id: string) => reply({ id, status: 'verifying', lastAttemptAt: now - 45 * 60_000, updatedAt: now - 1000 });
  expect(commentBlockReason(settings(), [waiting('1')], now)).toBeNull();
  expect(commentBlockReason(settings(), [waiting('1'), waiting('2'), waiting('3')], now)).toMatch(/not confirmed/i);
});

test('an unavailable AI is not asked again for every search result', async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await seedIfEmpty();
  await chrome.storage.local.set({ settings: settings() });
  await db.accounts.add({ id: 'a', platform: 'threads', name: 'me', profileUrl: 'https://www.threads.com/@me' });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const generate = vi.fn(async () => { throw new Error('AI down'); });
  const scrape = async () => [{ query: 'q', posts: [1, 2, 3, 4, 5].map((i) => ({ text: `Post ${i}`, url: `https://www.threads.com/@u${i}/post/p${i}`, engagement: 1 })) }];
  try {
    expect(await automaticComments(now, { router: { generate }, scrape })).toMatch(/AI failed/);
    expect(generate).toHaveBeenCalledTimes(2);
  } finally { clock.mockRestore(); }
});
