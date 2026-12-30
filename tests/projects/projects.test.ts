import { beforeEach, describe, expect, it } from 'vitest';
import { db, resetDb } from '@/services/storage/db';
import { getActiveSettings, getSettings, updateSettings } from '@/services/storage/settings';
import {
  archiveProject, createProject, deleteProject, duplicateProject, exportProject, importProject, PROJECT_TABLES, projectHealth, restoreProject, switchProject, updateProject,
} from '@/services/projects/projects';
import { capture, handToAdmin, inbox } from '@/services/whatsapp/inbox';
import type { Brand } from '@/types/models';

let a: Brand;
let b: Brand;

/** Two projects with one row in every table, all cross-references filled. */
async function fill(id: string) {
  const own = { brandId: id, createdAt: 1, updatedAt: 1 };
  await db.products.add({ ...own, id: `prod-${id}`, name: 'P', type: 'saas', active: true, priority: 1, weight: 60, mediaIds: [`med-${id}`] });
  await db.knowledge.bulkAdd([
    { ...own, id: `wa-training:k-${id}`, title: 'Harga', content: `rahasia ${id}`, productId: `prod-${id}` },
    { ...own, id: `pending-${id}`, title: 'Belum', content: 'x', approvalStatus: 'pending' },
  ]);
  await db.knowledgeVersions.add({ id: `kv-${id}`, knowledgeId: `wa-training:k-${id}`, brandId: id, version: 1, title: 't', content: 'c', at: 1 });
  await db.embeddings.add({ id: `knowledge:${id}`, brandId: id, model: 'm', hash: 'h', vector: [1] });
  await db.accounts.add({ id: `acc-${id}`, brandId: id, platform: 'threads', name: id, profileUrl: `https://www.threads.com/@${id}` });
  await db.groups.add({ id: `grp-${id}`, brandId: id, name: 'g', url: 'https://www.facebook.com/groups/g', rules: '', enabled: true });
  await db.topics.add({ ...own, id: `${id}:laundry`, name: 'Laundry', source: 'manual', enabled: true, uses: 0 });
  await db.media.add({ ...own, id: `med-${id}`, name: 'a.png', type: 'image/png', size: 3, blob: new Blob(['png'], { type: 'image/png' }), tags: [], usedCount: 0, productId: `prod-${id}` });
  await db.researchSources.add({ id: `src-${id}`, brandId: id, kind: 'faq', title: 's', excerpt: 'e', fetchedAt: 1 });
  await db.topicCandidates.add({ ...own, id: `cand-${id}`, title: 'c', problem: '', audience: '', reason: '', angle: '', platforms: ['threads'], sourceIds: [`src-${id}`], confidence: 1, factors: {} as never, penalties: [], score: 1, status: 'new', origin: 'live', productId: `prod-${id}` });
  await db.ideas.add({ ...own, id: `idea-${id}`, title: 'i', body: 'b', kind: 'tips', topicId: `cand-${id}` });
  await db.campaigns.add({ id: `camp-${id}`, brandId: id, name: 'c', objective: '', productIds: [`prod-${id}`], startAt: 1, endAt: 2, active: true, createdAt: 1 });
  const post = { ...own, platform: 'threads' as const, accountId: `acc-${id}`, text: `t ${id}`, mediaIds: [`med-${id}`], fingerprint: 'f', source: 'manual' as const, attempts: 1, productId: `prod-${id}`, topicId: `cand-${id}` };
  await db.posts.bulkAdd([
    { ...post, id: `sch-${id}`, status: 'scheduled', scheduledAt: 9e12 },
    { ...post, id: `pub-${id}`, status: 'published', platform: 'fbgroup', groupId: `grp-${id}`, groupsTried: [`grp-${id}`, 'gone'] },
    { ...post, id: `fail-${id}`, status: 'failed', error: 'x', nextRetryAt: 5 },
  ]);
  await db.queue.bulkAdd([
    { id: `q-${id}`, kind: 'post', brandId: id, platform: 'threads', postId: `sch-${id}`, runAt: 9e12 },
    { id: `slot-${id}`, kind: 'slot', brandId: id, platform: 'threads', slotKey: 'x', runAt: 9e12 },
  ]);
  await db.aiUsage.add({ id: `u-${id}`, brandId: id, at: 1, providerId: 'ollama', modelId: 'm', purpose: 'interactive', inTokens: 1, outTokens: 1, costUsd: 0, ok: true, latencyMs: 1 });
  await db.logs.add({ id: `l-${id}`, brandId: id, at: 1, level: 'info', scope: 's', message: 'm' });
  await db.agentRuns.add({ id: `r-${id}`, brandId: id, agent: 'writer', status: 'completed', note: '', at: 1, ms: 1 });
}

/** Everything a project owns, media as text, for "unchanged" comparisons. */
async function snapshot(id: string) {
  const rows: Record<string, unknown> = { brand: await db.brands.get(id), settings: (await getSettings()).projects?.[id] };
  for (const t of PROJECT_TABLES) rows[t] = (await db.table(t).where('brandId').equals(id).toArray()).map((r) => ({ ...r, blob: r.blob ? 'file' : undefined }));
  return JSON.stringify(rows);
}
const rowsOf = async (t: string, id: string) => db.table(t).where('brandId').equals(id).toArray();

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  a = await createProject({ name: 'A', description: 'd', audience: 'x', website: 'cuciqu.com' });
  b = await createProject({ name: 'B' });
  await fill(a.id);
  await fill(b.id);
  await switchProject(a.id);
  await updateSettings({ autopilot: { enabled: true, postsPerDay: 9 }, strategy: { productMode: 'single', productId: `prod-${a.id}` } }, a.id);
  await updateSettings({ autopilot: { enabled: true, postsPerDay: 4 }, whatsapp: { accountId: '0812' }, strategy: { productMode: 'single', productId: `prod-${b.id}` } }, b.id);
});

describe('project lifecycle', () => {
  it('first project becomes the home project, later ones start with autopilot off', async () => {
    expect((await getSettings()).homeProjectId).toBe(a.id);
    expect(a.website).toBe('https://cuciqu.com');
    const c = await createProject({ name: 'C' });
    expect((await getSettings(c.id)).autopilot.enabled).toBe(false);
    expect((await getSettings()).activeBrandId).toBe(a.id);
  });
  it('validates name and addresses', async () => {
    await expect(createProject({ name: ' ' })).rejects.toMatchObject({ code: 'name' });
    await expect(updateProject(a.id, { website: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'url' });
  });
  it('switching only changes which project is open', async () => {
    const before = [await snapshot(a.id), await snapshot(b.id)];
    await switchProject(b.id);
    expect((await getActiveSettings()).autopilot.postsPerDay).toBe(4);
    expect([await snapshot(a.id), await snapshot(b.id)]).toEqual(before);
  });
  it('duplicates profile, products, approved knowledge and settings only', async () => {
    const before = await snapshot(b.id);
    const c = await duplicateProject(b.id);
    const [p] = await rowsOf('products', c.id);
    const knowledge = await rowsOf('knowledge', c.id);
    expect(p.id).not.toBe(`prod-${b.id}`);
    expect(knowledge).toHaveLength(1);
    expect(knowledge[0]).toMatchObject({ productId: p.id, content: `rahasia ${b.id}` });
    expect(knowledge[0].id).toMatch(/^wa-training:/);
    for (const t of ['accounts', 'posts', 'queue', 'media', 'groups', 'aiUsage']) expect(await rowsOf(t, c.id)).toEqual([]);
    const s = await getSettings(c.id);
    expect(s.autopilot).toMatchObject({ enabled: false, postsPerDay: 4 });
    expect(s.strategy.productId).toBe(p.id);
    expect(s.whatsapp.accountId).toBeUndefined();
    expect(await snapshot(b.id)).toBe(before);
  });
  it('archive stops automation but keeps every post; restore does not start it again', async () => {
    const other = await snapshot(b.id);
    await archiveProject(a.id);
    expect((await rowsOf('posts', a.id)).map((p) => [p.id, p.status, !!p.paused])).toEqual(expect.arrayContaining([[`sch-${a.id}`, 'scheduled', true], [`pub-${a.id}`, 'published', false]]));
    expect((await rowsOf('queue', a.id)).map((q) => q.id)).toEqual([`q-${a.id}`]);
    expect((await getSettings(a.id)).autopilot.paused).toBe(true);
    expect((await getSettings()).activeBrandId).toBe(b.id);
    expect((await projectHealth(a.id)).autopilot).toBe('archived');
    await expect(switchProject(a.id)).rejects.toMatchObject({ code: 'archived' });
    await expect(archiveProject(b.id)).rejects.toMatchObject({ code: 'last' });
    await restoreProject(a.id);
    expect((await projectHealth(a.id)).autopilot).toBe('paused');
    expect(await snapshot(b.id)).toBe(other);
  });
  it.each([['home', 0], ['second', 1]])('deletes the %s project completely and leaves the other untouched', async (_n, i) => {
    const [gone, kept] = i ? [b, a] : [a, b];
    await chrome.storage.local.set({ [`advisor:researcher:${gone.id}`]: 1, [`advisor:researcher:${kept.id}`]: 1, [`dirty:brands:${gone.id}`]: 1 });
    const before = await snapshot(kept.id);
    await deleteProject(gone.id);
    for (const t of PROJECT_TABLES) expect(await rowsOf(t, gone.id), t).toEqual([]);
    expect(await db.brands.get(gone.id)).toBeUndefined();
    expect((await getSettings(gone.id)).autopilot.enabled).toBe(false);
    expect((await getSettings()).activeBrandId).toBe(kept.id);
    const keys = Object.keys(await chrome.storage.local.get(null));
    expect(keys).not.toContain(`advisor:researcher:${gone.id}`);
    expect(keys).toEqual(expect.arrayContaining([`advisor:researcher:${kept.id}`, `dirty:brands:${gone.id}`]));
    await db.logs.filter((l) => l.scope === 'project').delete();
    expect(await snapshot(kept.id)).toBe(before);
    await expect(deleteProject(kept.id)).rejects.toMatchObject({ code: 'last' });
  });
  it('removes the stored keys of the deleted project by exact id suffix only', async () => {
    const gone = ['researchConfig', 'researchLastRun', 'activeProduct', 'waExternalConsent'].map((k) => `${k}:${b.id}`);
    const keep = [`researchConfig:${a.id}`, `researchConfig:x${b.id}`, `note:${b.id}:other`, `dirty:brands:${b.id}`, `dirty:posts:${b.id}`, 'aiHealth'];
    const job = { id: 'j', brandId: b.id, pages: [{ url: 'https://a.com', status: 'done' }] };
    await chrome.storage.local.set({ ...Object.fromEntries([...gone, ...keep].map((k) => [k, 1])), [`knowledgeImport:${b.id}`]: job, [`knowledgeImport:${b.id}:0`]: [] });
    await deleteProject(b.id);
    const left = Object.keys(await chrome.storage.local.get(null));
    expect(left).toEqual(expect.arrayContaining(keep));
    expect(left.filter((k) => gone.includes(k) || k.startsWith(`knowledgeImport:${b.id}`))).toEqual([]);
  });
  it('deletes the customers of the project, and remembers an opt-out without its content', async () => {
    const chat = (contactKey: string) => ({ contact: 'Budi', contactKey, messages: [{ text: 'halo', fromMe: false }] }) as never;
    await inbox.threads.clear();
    await capture(b.id, chat('1'));
    await handToAdmin(await capture(b.id, chat('2')), 'stop', 'stopped');
    await capture(a.id, chat('1'));
    await deleteProject(b.id);
    const left = await inbox.threads.toArray();
    expect(left.filter((t) => t.brandId === a.id)).toHaveLength(1);
    expect(left.filter((t) => t.brandId === b.id)).toEqual([expect.objectContaining({ contactId: '2', consentStatus: 'stopped', messages: [], contact: '' })]);
  });
  it('refuses to delete while a post is being published', async () => {
    await db.posts.update(`sch-${b.id}`, { status: 'processing' });
    const before = await snapshot(b.id);
    await expect(deleteProject(b.id)).rejects.toMatchObject({ code: 'busy' });
    expect(await snapshot(b.id)).toBe(before);
  });
  it('health reflects the data of that project only', async () => {
    const c = await createProject({ name: 'C' });
    const empty = await projectHealth(c.id);
    expect(Object.fromEntries(empty.checks.map((x) => [x.id, x.ok]))).toEqual({ profile: false, product: false, knowledge: false, account: false, ai: false, failures: true });
    await db.posts.update(`fail-${a.id}`, { updatedAt: Date.now() });
    await db.providers.put({ id: 'ollama', lastTestOk: true });
    const h = await projectHealth(a.id);
    expect(h.autopilot).toBe('on');
    expect(Object.fromEntries(h.checks.map((x) => [x.id, x.ok]))).toEqual({ profile: true, product: true, knowledge: true, account: true, ai: true, failures: false });
  });
});

describe('export and import', () => {
  it('as a new project: every relation is remapped and nothing can publish', async () => {
    await updateSettings({ providers: { nvidia: { apiKey: 'nvapi-SECRET' } } });
    const file = await exportProject(a.id);
    const raw = await file.text();
    expect(raw).not.toContain('nvapi-SECRET');
    expect(raw).not.toContain(b.id);
    const before = [await snapshot(a.id), await snapshot(b.id)];
    const { project: c } = await importProject(file, { as: 'new' });
    expect(await snapshot(b.id)).toBe(before[1]);
    expect((await snapshot(a.id))).toBe(before[0]);

    const one = async (t: string) => (await rowsOf(t, c.id))[0];
    const [prod, media, acc, grp, cand, src] = await Promise.all(['products', 'media', 'accounts', 'groups', 'topicCandidates', 'researchSources'].map(one));
    const know = (await rowsOf('knowledge', c.id)).find((k) => k.title === 'Harga');
    expect(c.name).toBe('A (impor)');
    expect(prod.mediaIds).toEqual([media.id]);
    expect(media.productId).toBe(prod.id);
    expect(await new Response(media.blob).text()).toBe('png');
    expect(know).toMatchObject({ productId: prod.id });
    expect(know.id).toMatch(/^wa-training:/);
    expect((await one('knowledgeVersions')).knowledgeId).toBe(know.id);
    expect((await one('topics')).id).toBe(`${c.id}:laundry`);
    expect(cand).toMatchObject({ productId: prod.id, sourceIds: [src.id] });
    expect((await one('ideas')).topicId).toBe(cand.id);
    expect((await one('campaigns')).productIds).toEqual([prod.id]);
    const posts = await rowsOf('posts', c.id);
    expect(posts.map((p) => p.status).sort()).toEqual(['draft', 'draft', 'published']);
    for (const p of posts) expect(p).toMatchObject({ mediaIds: [media.id], accountId: acc.id, productId: prod.id, topicId: cand.id });
    const pub = posts.find((p) => p.status === 'published');
    expect(pub.groupId).toBe(grp.id);
    expect(pub.groupsTried[0]).toBe(grp.id);
    expect(posts.some((p) => p.scheduledAt || p.nextRetryAt)).toBe(false);
    expect(await rowsOf('queue', c.id)).toEqual([]);
    const s = await getSettings(c.id);
    expect(s.autopilot).toMatchObject({ enabled: false, postsPerDay: 9 });
    expect(s.strategy.productId).toBe(prod.id);
  });
  it('replace restores the project itself and never takes a row of another project', async () => {
    const file = await exportProject(b.id);
    await db.posts.delete(`pub-${b.id}`);
    await db.products.update(`prod-${b.id}`, { name: 'changed' });
    await db.accounts.update(`acc-${b.id}`, { brandId: a.id }); // the id in the file now belongs to project A
    const before = await snapshot(a.id);
    await importProject(file, { as: 'replace' });
    expect((await db.products.get(`prod-${b.id}`))?.name).toBe('P');
    expect(await db.posts.get(`pub-${b.id}`)).toBeDefined();
    const [acc] = await rowsOf('accounts', b.id);
    expect(acc.id).not.toBe(`acc-${b.id}`);
    expect((await db.posts.get(`pub-${b.id}`))?.accountId).toBe(acc.id);
    expect(await rowsOf('queue', b.id)).toEqual([]);
    expect((await getSettings(b.id)).autopilot).toMatchObject({ enabled: false, postsPerDay: 4 });
    expect(await snapshot(a.id)).toBe(before);
  });
  it('a reference to a row outside the file never resolves to another project', async () => {
    await db.knowledge.update(`wa-training:k-${a.id}`, { productId: `prod-${b.id}` });
    const { project } = await importProject(await exportProject(a.id), { as: 'new' });
    const k = (await rowsOf('knowledge', project.id)).find((x) => x.title === 'Harga');
    expect(k.productId).toBeTruthy();
    expect(await db.products.get(k.productId)).toBeUndefined();
  });
  it.each<[string, (j: Record<string, never>) => unknown]>([
    ['not a project file', () => ({ version: 2, posts: [] })],
    ['rows of another project', (j) => ({ ...j, posts: [{ ...(j.posts as object[])[0], brandId: 'other' }] })],
    ['a broken row', (j) => ({ ...j, posts: [{ id: 'x', text: 5 }] })],
    ['broken media', (j) => ({ ...j, media: [{ ...(j.media as object[])[0], data: 'data:image/png;base64,%%%' }] })],
    ['broken settings', (j) => ({ ...j, settings: { autopilot: { postsPerDay: 'banyak' } } })],
    ['an unsafe link', (j) => ({ ...j, products: [{ ...(j.products as object[])[0], website: 'javascript:alert(1)' }] })],
  ])('writes nothing for %s', async (_n, damage) => {
    const json = JSON.parse(await (await exportProject(a.id)).text());
    const all = async () => JSON.stringify([await snapshot(a.id), await snapshot(b.id), await db.brands.count(), await getSettings()]);
    const before = await all();
    const file = new Blob([JSON.stringify(damage(json))]);
    await expect(importProject(file, { as: 'new' })).rejects.toMatchObject({ code: 'file' });
    await expect(importProject(file, { as: 'replace' })).rejects.toMatchObject({ code: 'file' });
    expect(await all()).toBe(before);
  });
  it('rolls back rows and settings when the write itself fails', async () => {
    const file = await exportProject(b.id);
    await db.posts.update(`sch-${b.id}`, { status: 'processing' });
    const before = [await snapshot(a.id), (await getSettings(b.id)).autopilot, (await rowsOf('posts', b.id)).length];
    await expect(importProject(file, { as: 'replace' })).rejects.toMatchObject({ code: 'busy' });
    expect([await snapshot(a.id), (await getSettings(b.id)).autopilot, (await rowsOf('posts', b.id)).length]).toEqual(before);
  });
});
