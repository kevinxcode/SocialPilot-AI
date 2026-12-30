import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, resetDb } from '@/services/storage/db';
import { DEFAULT_SETTINGS, getActiveSettings, getSettings, updateActiveSettings, updateSettings } from '@/services/storage/settings';
import { migrateToProjects } from '@/services/projects/migrate';
import { accountIdentity, ownedBy } from '@/services/projects/scope';
import type { Brand } from '@/types/models';

const brand = (id: string) => ({ id, name: id, website: '', industry: '', description: '', products: '', features: '', pricing: '', audience: '', voice: '', strategy: '', cta: '', prohibitedClaims: '', createdAt: 1, updatedAt: 1 }) as Brand;

beforeEach(async () => { await resetDb(); await chrome.storage.local.clear(); });

describe('settings per project', () => {
  it('keeps the settings of two projects apart, and shares the app-wide ones', async () => {
    await updateSettings({ homeProjectId: 'a', autopilot: { postsPerDay: 20, enabled: true } });
    await updateSettings({ autopilot: { postsPerDay: 5 }, theme: 'dark' }, 'b');
    expect((await getSettings('a')).autopilot).toMatchObject({ postsPerDay: 20, enabled: true });
    expect((await getSettings('b')).autopilot).toMatchObject({ postsPerDay: 5, enabled: false });
    expect((await getSettings('a')).theme).toBe('dark');
  });
  it('a project never inherits the running autopilot of the home project', async () => {
    await updateSettings({ homeProjectId: 'a', autopilot: { enabled: true } });
    expect((await getSettings('new')).autopilot.enabled).toBe(false);
  });
  it('the dashboard edits the open project only', async () => {
    await updateSettings({ homeProjectId: 'a', activeBrandId: 'b' });
    await updateActiveSettings({ minGapMinutes: 25 });
    expect((await getActiveSettings()).minGapMinutes).toBe(25);
    expect((await getSettings('a')).minGapMinutes).toBe(DEFAULT_SETTINGS.minGapMinutes);
  });
  it('clearing the autopilot model works for a second project too', async () => {
    await updateSettings({ homeProjectId: 'a' });
    await updateSettings({ autopilot: { model: { providerId: 'ollama', modelId: 'x' } } }, 'b');
    await updateSettings({ autopilot: { model: undefined } }, 'b');
    expect((await getSettings('b')).autopilot.model).toBeUndefined();
  });
});

describe('migration', () => {
  it('assigns old rows to the active brand, keeps every row and id, and is idempotent', async () => {
    await db.brands.bulkAdd([brand('cuci'), brand('other')]);
    await updateSettings({ activeBrandId: 'cuci' });
    await db.accounts.add({ id: 'acc', platform: 'threads', name: 'x', profileUrl: 'https://threads.net/@x' });
    await db.queue.add({ id: 'q', kind: 'post', platform: 'threads', postId: 'p', runAt: 1 });
    await db.posts.bulkAdd([{ id: 'p', brandId: 'other' }, { id: 'p2' }, { id: 'p3', brandId: 'deleted' }] as never);
    const r = await migrateToProjects(5);
    expect(r?.before).toEqual(r?.after);
    expect((await db.accounts.get('acc'))?.brandId).toBe('cuci');
    expect((await db.posts.bulkGet(['p', 'p2', 'p3'])).map((p) => p?.brandId)).toEqual(['other', 'cuci', 'cuci']);
    expect((await db.queue.get('q'))?.brandId).toBe('other');
    const again = await migrateToProjects(6);
    expect(Object.values(again!.assigned).every((n) => n === 0)).toBe(true);
    expect((await getSettings()).homeProjectId).toBe('cuci');
  });
  it('upgrades a real version-3 database without losing rows', async () => {
    db.close();
    await Dexie.delete('socialpilot');
    const old = new Dexie('socialpilot');
    old.version(3).stores({ brands: 'id, name', knowledge: 'id, brandId', providers: 'id', models: 'key, providerId', accounts: 'id, platform', media: 'id, name, createdAt, lastUsedAt, *tags, category', ideas: 'id, brandId, createdAt', posts: 'id, status, scheduledAt, platform, fingerprint, createdAt, publishedAt, groupId', queue: 'id, runAt, postId, slotKey, platform, kind', aiUsage: 'id, at, providerId, purpose', logs: 'id, at, level', groups: 'id, enabled', topics: 'id, enabled, uses' });
    await old.table('brands').add(brand('cuci'));
    await old.table('knowledge').bulkAdd(Array.from({ length: 92 }, (_, i) => ({ id: `wa-training:${i}`, brandId: 'cuci', title: `t${i}`, content: 'c', createdAt: i })));
    await old.table('posts').bulkAdd(Array.from({ length: 300 }, (_, i) => ({ id: `p${i}`, platform: 'threads', status: 'published', text: `t${i}`, createdAt: i })));
    await old.table('topics').add({ id: 'laundry', name: 'Laundry', enabled: true, uses: 3 });
    old.close();
    await db.open();
    await migrateToProjects();
    expect(await db.knowledge.count()).toBe(92);
    expect(await db.posts.where('brandId').equals('cuci').count()).toBe(300);
    expect((await db.topics.get('laundry'))?.brandId).toBe('cuci');
  });
});

it('unowned rows belong to the home project only', () => {
  expect(ownedBy('b', 'a')({})).toBe(false);
  expect(ownedBy('a', 'a')({})).toBe(true);
  expect(ownedBy('a', 'a')({ brandId: 'b' })).toBe(false);
});
it('recognises one social account saved in two projects', () => {
  expect(accountIdentity('threads', 'https://www.threads.net/@Cuci/')).toBe(accountIdentity('threads', 'https://threads.com/@cuci'));
});
