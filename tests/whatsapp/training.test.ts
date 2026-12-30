// @vitest-environment jsdom
import { db, seedIfEmpty } from '@/services/storage/db';
import { allowedFacts, buildBrandContext } from '@/services/content/brandContext';
import { approveLessons, parseCuciqu, readLessons, reviseLesson, splitLessons, trainingEntries } from '@/services/whatsapp/training';

test('website preview contains distinct visible text and writes nothing', async () => {
  const html = '<main><h1>Fitur</h1><script>malicious()</script><p hidden>secret</p><p>Kasir</p><p>Kasir</p><footer><p>skip</p></footer></main>';
  expect(parseCuciqu(html)).toEqual([{ title: 'cuciqu.com · Fitur', content: 'Kasir' }]);
  expect(await db.knowledge.count()).toBe(0);
});

test('large text splits and oversized PDFs are rejected before parsing', async () => {
  expect(splitLessons('title', 'a'.repeat(2401)).map((k) => k.content.length)).toEqual([1200, 1200, 1]);
  await expect(readLessons({ name: 'file.pdf', size: 11 * 1024 * 1024 } as File)).rejects.toThrow('size');
});

test('marketing uses complete recent lessons within budget and validates the same facts', async () => {
  await seedIfEmpty();
  const brandId = (await db.brands.toArray())[0].id;
  const base = await buildBrandContext(brandId);
  await db.knowledge.bulkAdd([1, 2].map((n) => ({
    id: 'wa-training:' + n, title: 'FAQ', brandId, createdAt: n,
    content: 'Rp 98765' + n + ' ' + 'x'.repeat(3600),
  })));
  try {
    const context = await buildBrandContext(brandId);
    expect(context.length - base.length).toBeLessThan(6000);
    expect(context).toContain('987652');
    expect(context).not.toContain('987651');
    const facts = await allowedFacts(brandId);
    expect(facts.has('rp987652')).toBe(true);
    expect(facts.has('rp987651')).toBe(false);
  } finally { await db.knowledge.bulkDelete(['wa-training:1', 'wa-training:2']); }
});

test('approved material is deduplicated, scoped to its brand and editable', async () => {
  await seedIfEmpty();
  const brand = (await db.brands.toArray())[0].id;
  const faq = { title: 'Jam buka?', content: '09.00' };
  expect(await approveLessons(brand, [faq, faq])).toBe(1);
  expect(await approveLessons(brand, [faq])).toBe(0);
  const [entry] = await trainingEntries(brand);
  await expect(reviseLesson('other', entry.id)).rejects.toThrow('brand');
  await reviseLesson(brand, entry.id, { ...faq, content: '08.00' });
  expect((await db.knowledge.get(entry.id))?.content).toBe('08.00');
  await reviseLesson(brand, entry.id);
  expect(await trainingEntries(brand)).toHaveLength(0);
  await expect(approveLessons(brand, [faq, { title: 'huge', content: 'a'.repeat(48000) }])).rejects.toThrow('capacity');
  expect(await trainingEntries(brand)).toHaveLength(0);
});
