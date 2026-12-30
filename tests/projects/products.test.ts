import { beforeEach, expect, it } from 'vitest';
import { db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import { createProject } from '@/services/projects/projects';
import { createProduct, deleteProduct, duplicateProduct, isStale, listProducts, markVerified, setProductActive, simulateRotation, updateProduct } from '@/services/products/products';

let a: string;
let b: string;
beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  a = (await createProject({ name: 'A' })).id;
  b = (await createProject({ name: 'B' })).id;
});

it('splits 20 posts 60/25/15 into 12/5/3, and always adds up', () => {
  const of = (weights: number[], n: number) => simulateRotation(weights.map((weight, i) => ({ id: String(i), name: '', weight })), n).map((x) => x.count);
  expect(of([60, 25, 15], 20)).toEqual([12, 5, 3]);
  expect(of([1, 1, 1], 10)).toEqual([4, 3, 3]);
  expect(of([0, 5], 3)).toEqual([0, 3]);
  expect(of([0, 0], 3)).toEqual([0, 0]);
  for (let n = 0; n < 50; n++) expect(of([33, 33, 34, 0.5], n).reduce((x, y) => x + y, 0)).toBe(n);
});

it('saves, lists by priority and keeps projects apart', async () => {
  const p = await createProduct(a, { name: ' Kasir ', website: 'cuciqu.com', keywords: ['x', ' x', ''] });
  await createProduct(b, { name: 'Lain' });
  expect(await listProducts(a)).toEqual([expect.objectContaining({ id: p.id, name: 'Kasir', website: 'https://cuciqu.com', keywords: ['x'], priority: 1 })]);
  await expect(updateProduct(b, p.id, { name: 'dicuri' })).rejects.toMatchObject({ code: 'product' });
  await expect(deleteProduct(b, p.id)).rejects.toMatchObject({ code: 'product' });
  expect((await db.products.get(p.id))?.name).toBe('Kasir');
});

it('validates input', async () => {
  await expect(createProduct(a, { name: '' })).rejects.toMatchObject({ code: 'name' });
  await expect(createProduct(a, { name: 'x', weight: -1 })).rejects.toMatchObject({ code: 'weight' });
  await expect(createProduct(a, { name: 'x', purchaseUrl: 'ftp://x.com' })).rejects.toMatchObject({ code: 'url' });
  expect(await db.products.count()).toBe(0);
});

it('verified date goes stale after 90 days; a copy is inactive and unverified', async () => {
  const p = await createProduct(a, { name: 'x' });
  expect(isStale(p)).toBe(true);
  await markVerified(a, p.id, 1000);
  const v = (await db.products.get(p.id))!;
  expect(isStale(v, 1000 + 90 * 86_400_000)).toBe(false);
  expect(isStale(v, 1001 + 90 * 86_400_000)).toBe(true);
  const copy = await duplicateProduct(a, p.id);
  expect(copy).toMatchObject({ active: false, name: 'x (salinan)' });
  expect(copy.verifiedAt).toBeUndefined();
  await setProductActive(a, p.id, false);
  expect(await listProducts(a, { activeOnly: true })).toEqual([]);
});

it('deleting a product keeps posts, and knowledge unless the user agreed', async () => {
  const [p, q] = [await createProduct(a, { name: 'p' }), await createProduct(a, { name: 'q' })];
  for (const x of [p, q]) await db.knowledge.add({ id: `k-${x.name}`, brandId: a, productId: x.id, title: 't', content: 'c', createdAt: 1 });
  await db.posts.add({ id: 'post', brandId: a, productId: p.id } as never);
  await db.campaigns.add({ id: 'c', brandId: a, name: '', objective: '', productIds: [p.id, q.id], startAt: 0, endAt: 1, active: true, createdAt: 1 });
  await updateSettings({ strategy: { productMode: 'single', productId: p.id } }, a);
  await deleteProduct(a, p.id);
  expect(await db.knowledge.count()).toBe(2);
  expect(await db.posts.get('post')).toBeDefined();
  expect((await db.campaigns.get('c'))?.productIds).toEqual([q.id]);
  expect((await getSettings(a)).strategy).toMatchObject({ productMode: 'all' });
  expect((await getSettings(a)).strategy.productId).toBeUndefined();
  await deleteProduct(a, q.id, { deleteKnowledge: true });
  expect((await db.knowledge.toArray()).map((k) => k.id)).toEqual(['k-p']);
});
