import { learnedRules, settleRules } from '@/services/publishing/rpa/learnedRules';
import { db, seedIfEmpty, resetDb } from '@/services/storage/db';
import { exportAll, importAll } from '@/services/storage/exportImport';
import { getSettings, updateSettings } from '@/services/storage/settings';
import type { Post } from '@/types/models';

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
});

const post = (id: string): Post => ({
  id,
  platform: 'threads',
  accountId: 'a1',
  text: 'Halo laundry 🧺\nbaris dua',
  mediaIds: [],
  status: 'draft',
  fingerprint: 'halo laundry baris dua',
  source: 'manual',
  attempts: 0,
  createdAt: 1,
  updatedAt: 1,
});

test('seed creates one CuciQu Pro brand', async () => {
  await seedIfEmpty();
  await seedIfEmpty();
  const brands = await db.brands.toArray();
  expect(brands).toHaveLength(1);
  expect(brands[0].name).toBe('CuciQu Pro');
  expect(brands[0].website).toBe('https://cuciqu.com/');
  expect(brands[0].affiliateUrl).toBe('https://app.cuciqu.com/');
});

test('export then import round-trips posts', async () => {
  await db.posts.add(post('p1'));
  const blob = await exportAll();
  await resetDb();
  expect(await db.posts.count()).toBe(0);
  await importAll(blob);
  const p = await db.posts.get('p1');
  expect(p?.text).toBe('Halo laundry 🧺\nbaris dua');
});

test('invalid import rejects without writing', async () => {
  await db.posts.add(post('keep'));
  const bad = new Blob([JSON.stringify({ version: 1, posts: [{ id: 5 }] })]);
  await expect(importAll(bad)).rejects.toThrow();
  expect(await db.posts.count()).toBe(1);
});

test('settings defaults and partial update', async () => {
  const s = await getSettings();
  expect(s.timezone).toBe('Asia/Jakarta');
  expect(s.minGapMinutes).toBe(60);
  expect(s.router.mode).toBe('auto');
  expect(s.router.priority).toEqual(['ollama', 'nvidia', 'openrouter']);
  expect(s.autopilot.enabled).toBe(false);
  await updateSettings({ language: 'en' });
  const s2 = await getSettings();
  expect(s2.language).toBe('en');
  expect(s2.timezone).toBe('Asia/Jakarta');
});

describe('full backup (move to the new extension ID)', () => {
  test('posts, media files and settings round-trip; API keys only when chosen', async () => {
    await db.posts.add(post('p1'));
    await db.media.add({ id: 'm1', name: 'a.png', type: 'image/png', size: 3, blob: new Blob(['png'], { type: 'image/png' }), tags: ['x'], usedCount: 0, createdAt: 1 });
    await updateSettings({ minGapMinutes: 77, providers: { nvidia: { apiKey: 'nvapi-SECRET' } } } as never);

    const plain = await exportAll();
    const text = await plain.text();
    expect(text).not.toContain('nvapi-SECRET');

    await resetDb();
    await chrome.storage.local.clear();
    const r = await importAll(plain);
    expect(r).toEqual({ posts: 1, media: 1, settings: true });
    expect((await db.posts.get('p1'))?.text).toBe('Halo laundry 🧺\nbaris dua');
    const m = await db.media.get('m1');
    expect(m?.tags).toEqual(['x']);
    expect(await new Response(m!.blob!).text()).toBe('png');
    expect((await getSettings()).minGapMinutes).toBe(77);
    expect((await getSettings()).providers.nvidia.apiKey).toBeUndefined();

    await updateSettings({ providers: { nvidia: { apiKey: 'nvapi-SECRET' } } } as never);
    const withKeys = await exportAll({ includeApiKeys: true });
    await chrome.storage.local.clear();
    await importAll(withKeys);
    expect((await getSettings()).providers.nvidia.apiKey).toBe('nvapi-SECRET');
  });

  test('a backup without keys never wipes the keys already on this device', async () => {
    const backup = await exportAll();
    await updateSettings({ providers: { nvidia: { apiKey: 'already-here' } } } as never);
    await importAll(backup);
    expect((await getSettings()).providers.nvidia.apiKey).toBe('already-here');
  });

  test('old (version 1) backups still import', async () => {
    const v1 = new Blob([JSON.stringify({ version: 1, posts: [post('old')] })]);
    expect((await importAll(v1)).posts).toBe(1);
    expect(await db.posts.get('old')).toBeDefined();
  });
});

describe('full backup with several projects', () => {
  const brand = (id: string) => ({ id, name: id, createdAt: 1, updatedAt: 1 }) as never;

  test('settings of every project come back', async () => {
    await db.brands.bulkAdd([brand('a'), brand('b')]);
    await updateSettings({ homeProjectId: 'a', autopilot: { postsPerDay: 7 } });
    await updateSettings({ autopilot: { postsPerDay: 3 } }, 'b');
    const file = await exportAll();
    await resetDb();
    await chrome.storage.local.clear();
    await importAll(file);
    expect((await getSettings('a')).autopilot.postsPerDay).toBe(7);
    expect((await getSettings('b')).autopilot.postsPerDay).toBe(3);
  });

  test('restoring onto a device with another home project keeps the settings and rows of both', async () => {
    await db.brands.add(brand('a'));
    await updateSettings({ homeProjectId: 'a', activeBrandId: 'a', autopilot: { postsPerDay: 7 } });
    const file = await exportAll();
    await resetDb();
    await chrome.storage.local.clear();
    await db.brands.add(brand('z'));
    await db.posts.add(post('mine'));
    await updateSettings({ homeProjectId: 'z', autopilot: { postsPerDay: 5 } });
    await updateSettings({ autopilot: { postsPerDay: 2 } }, 'y');
    await importAll(file);
    expect((await Promise.all(['a', 'z', 'y'].map(getSettings))).map((s) => s.autopilot.postsPerDay)).toEqual([7, 5, 2]);
    expect((await db.posts.get('mine'))?.brandId).toBe('z');
  });

  test('a backup from before multi-project belongs to its active brand', async () => {
    await db.brands.add(brand('new'));
    await updateSettings({ homeProjectId: 'new', autopilot: { postsPerDay: 5 } });
    const old = { version: 2, brands: [brand('b1'), brand('b2')], posts: [post('p')], settings: { activeBrandId: 'b2', autopilot: { postsPerDay: 20 } } };
    await importAll(new Blob([JSON.stringify(old)]));
    expect((await getSettings('b2')).autopilot.postsPerDay).toBe(20);
    expect((await getSettings('new')).autopilot.postsPerDay).toBe(5);
    expect((await db.posts.get('p'))?.brandId).toBe('b2');
  });
});

test('learned button rules travel with the backup; damaged ones and doubles are dropped', async () => {
  await settleRules('threads', { used: [], healed: [{ step: 'postButton', by: 'text', name: 'Bagikan sekarang' }] }, true, 'q');
  const data = JSON.parse(await (await exportAll()).text());
  data.learnedRules.push({ id: 'x', step: 'bukan-langkah' });
  await chrome.storage.local.clear();
  await importAll(new Blob([JSON.stringify(data)]));
  await importAll(new Blob([JSON.stringify(data)]));
  expect(await learnedRules()).toMatchObject([{ step: 'postButton', name: 'Bagikan sekarang', ok: 1 }]);
});
