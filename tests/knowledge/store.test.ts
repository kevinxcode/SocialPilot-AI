import {
  approveKnowledge, deleteKnowledge, filterKnowledge, knowledgeHistory, reviseKnowledge, rollbackKnowledge, TRAINING_LIMIT, updateMany, usedCharacters,
} from '@/services/knowledge/store';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import type { Product } from '@/types/models';

const all = () => db.knowledge.where('brandId').equals('A').toArray();
beforeEach(async () => {
  await resetDb();
  for (const id of ['A', 'B']) await db.brands.add({ ...CUCIQU_SEED, id, createdAt: 0, updatedAt: 0 });
  await db.products.bulkAdd([{ id: 'p1', brandId: 'A', name: 'P1' }, { id: 'pB', brandId: 'B', name: 'PB' }] as Product[]);
});

test('92 lessons of 26,010 characters are saved at once, next to an existing full 48,000 character library', async () => {
  await db.knowledge.bulkAdd(Array.from({ length: 40 }, (_, i) => ({ id: `wa-training:${i}`, brandId: 'A', title: 'lama', content: `${i}`.padEnd(1196, 'x'), createdAt: i })));
  const lessons = Array.from({ length: 92 }, (_, i) => {
    const title = `Materi ${String(i).padStart(2, '0')}`; // 9 characters
    return { title, content: `isi ${i} `.padEnd((i < 66 ? 283 : 282) - title.length, 'a') };
  });
  expect(usedCharacters(lessons)).toBe(26_010);
  expect(await approveKnowledge('A', lessons)).toEqual({ saved: 92, duplicates: 0 });
  expect(await approveKnowledge('A', lessons)).toEqual({ saved: 0, duplicates: 92 });
  expect(await all()).toHaveLength(132);
});

test('the storage quota is all or nothing', async () => {
  await db.knowledge.add({ id: 'big', brandId: 'A', title: 't', content: 'x'.repeat(TRAINING_LIMIT - 10), createdAt: 1 });
  await expect(approveKnowledge('A', [{ title: 'a', content: 'b' }, { title: 'c', content: 'd'.repeat(50) }])).rejects.toThrow('capacity');
  expect(await all()).toHaveLength(1);
});

test('metadata is stored and a product of another project is refused', async () => {
  await approveKnowledge('A', [{ title: 'Harga', content: 'Rp1.000', sourceType: 'website', sourceUrl: 'https://a.id/' }], { productId: 'p1', category: 'harga', channel: 'whatsapp', expiresAt: 5 });
  expect((await all())[0]).toMatchObject({ productId: 'p1', category: 'harga', channel: 'whatsapp', expiresAt: 5, sourceUrl: 'https://a.id/', sourcePriority: 3, version: 1, approvalStatus: 'approved' });
  await expect(approveKnowledge('A', [{ title: 'x', content: 'y' }], { productId: 'pB' })).rejects.toThrow('brand');
});

test('the same text is a duplicate at the project level and in the same product, also with other spacing', async () => {
  await approveKnowledge('A', [{ title: 'Jam buka', content: 'Setiap hari' }]);
  expect(await approveKnowledge('A', [{ title: 'jam  buka', content: 'Setiap  hari ' }], { productId: 'p1' })).toEqual({ saved: 0, duplicates: 1 });
  expect((await approveKnowledge('B', [{ title: 'Jam buka', content: 'Setiap hari' }])).saved).toBe(1);
});

test('every change is a version; rollback restores the old text and can be undone', async () => {
  await approveKnowledge('A', [{ title: 'Harga', content: 'satu' }, { title: 'Lain', content: 'lain' }]);
  const id = (await all()).find((k) => k.title === 'Harga')!.id;
  await db.embeddings.add({ id: `knowledge:${id}#0`, brandId: 'A', model: 'm', hash: 'h', vector: [1] });
  await reviseKnowledge('A', id, { content: 'dua' });
  expect(await db.embeddings.count()).toBe(0);
  await reviseKnowledge('A', id, { category: 'x' }); // metadata only: no new version
  expect((await knowledgeHistory('A', id)).map((v) => v.content)).toEqual(['satu']);
  await rollbackKnowledge('A', id, (await knowledgeHistory('A', id))[0].id);
  expect(await db.knowledge.get(id)).toMatchObject({ content: 'satu', version: 3 });
  expect((await knowledgeHistory('A', id)).map((v) => v.content)).toEqual(['dua', 'satu']);
  expect(await knowledgeHistory('B', id)).toEqual([]);
  await expect(reviseKnowledge('B', id, { content: 'x' })).rejects.toThrow('brand');
  await expect(reviseKnowledge('A', id, { title: 'Lain', content: 'lain' })).rejects.toThrow('duplicate');
  await deleteKnowledge('A', [id]);
  expect(await db.knowledgeVersions.count()).toBe(0);
});

test('bulk approve, categorise and move; copies in the target are skipped', async () => {
  await approveKnowledge('A', [{ title: 'a', content: '1' }], { productId: 'p1' });
  await approveKnowledge('A', [{ title: 'a', content: '1' }, { title: 'b', content: '2' }]);
  const general = (await all()).filter((k) => !k.productId).map((k) => k.id);
  expect(await updateMany('A', general, { productId: 'p1' })).toEqual({ updated: 1, duplicates: 1 });
  await updateMany('A', general, { approvalStatus: 'rejected', category: 'c' });
  expect((await all()).filter((k) => k.approvalStatus === 'rejected' && k.category === 'c')).toHaveLength(2);
  await expect(updateMany('B', general, { category: 'x' })).rejects.toThrow('brand');
});

test('filters combine', () => {
  const rows = [
    { id: '1', brandId: 'A', title: 'Harga', content: 'x', createdAt: 1 },
    { id: '2', brandId: 'A', title: 'Harga', content: 'x', createdAt: 1, productId: 'p1', expiresAt: 5 },
    { id: '3', brandId: 'A', title: 'Fitur', content: 'x', createdAt: 1, sourceType: 'website' as const, approvalStatus: 'pending' as const },
  ];
  const ids = (f: Parameters<typeof filterKnowledge>[1]) => filterKnowledge(rows, f).map((k) => k.id);
  expect(ids({ text: 'HARGA' })).toEqual(['1', '2']);
  expect(ids({ productId: '' })).toEqual(['1', '3']);
  expect(ids({ status: 'approved' })).toEqual(['1']);
  expect(ids({ status: 'expired', text: 'harga' })).toEqual(['2']);
  expect(ids({ source: 'website', status: 'pending' })).toEqual(['3']);
});
