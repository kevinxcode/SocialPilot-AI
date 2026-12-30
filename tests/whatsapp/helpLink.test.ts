import { helpLink } from '@/services/whatsapp/helpLink';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';

vi.mock('@/services/knowledge/embed', () => ({ embedTexts: async () => undefined, passageVectors: async () => undefined }));

const page = (id: string, title: string, sourceUrl: string, more = {}) =>
  db.knowledge.add({ id, brandId: 'A', title, content: `${title}. Penjelasan singkat.`, sourceType: 'website', sourceUrl, createdAt: 0, ...more });

beforeEach(async () => {
  await resetDb();
  await db.brands.add({ ...CUCIQU_SEED, id: 'A', website: 'https://cuciqu.com/?utm_source=x', createdAt: 0, updatedAt: 0 });
});

test('nothing imported: the website, without tracking parameters', async () => {
  expect(await helpLink('A', 'cara setting data service')).toBe('https://cuciqu.com/');
});

test('the imported page about the question; the blog when no page fits', async () => {
  await page('1', 'Cara import data customer', 'https://cuciqu.com/blog/import-data-customer.html');
  await page('2', 'Absensi karyawan', 'https://cuciqu.com/blog/absensi.html');
  expect(await helpLink('A', 'cara import data customer gimana kak')).toBe('https://cuciqu.com/blog/import-data-customer.html');
  expect(await helpLink('A', 'printer bluetooth tidak terhubung')).toBe('https://cuciqu.com/blog/');
});

test('never another website, a page waiting for approval, or an unusable address', async () => {
  await page('1', 'Cara import data customer', 'https://pesaing.com/blog/import.html');
  await page('2', 'Cara import data customer', 'https://cuciqu.com/blog/draf.html', { approvalStatus: 'draft' });
  expect(await helpLink('A', 'cara import data customer')).toBe('https://cuciqu.com/');
  await db.brands.update('A', { website: 'http://cuciqu.com' });
  expect(await helpLink('A', 'cara import data customer')).toBeUndefined();
  await db.brands.update('A', { website: '' });
  expect(await helpLink('A', 'cara import data customer')).toBeUndefined();
});
