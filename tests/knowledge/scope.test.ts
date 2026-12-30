import { allowedFacts, buildBrandContext } from '@/services/content/brandContext';
import { validatePost } from '@/services/content/validate';
import { resetEmbeddingCheck, embedTexts } from '@/services/knowledge/embed';
import { findConflicts, indexKnowledge, projectConflicts, retrieveKnowledge } from '@/services/knowledge/retrieve';
import { chunkText } from '@/services/knowledge/similarity';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { BrandKnowledge, Product } from '@/types/models';

let n = 0;
const row = (brandId: string, title: string, content: string, extra: Partial<BrandKnowledge> = {}): BrandKnowledge =>
  ({ id: `k${++n}`, brandId, title, content, createdAt: n, ...extra });
const product = (id: string, brandId: string, name: string, pricing: string): Product =>
  ({ id, brandId, name, pricing, type: 'saas', active: true, priority: 1, weight: 1, createdAt: 1, updatedAt: 1 });
const fetchMock = vi.fn();

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  resetEmbeddingCheck();
  fetchMock.mockReset().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', fetchMock);
  for (const id of ['A', 'B']) await db.brands.add({ ...CUCIQU_SEED, id, name: `Project ${id}`, pricing: '', createdAt: 0, updatedAt: 0 });
});
afterEach(() => vi.unstubAllGlobals());

describe('isolation between projects', () => {
  beforeEach(async () => {
    await db.knowledge.bulkAdd([row('A', 'Harga', 'Harga langganan Rp100.000 per bulan'), row('B', 'Harga', 'Harga langganan Rp250.000 per bulan')]);
  });
  test('A sells for Rp100.000 and B for Rp250.000: neither ever sees the other price', async () => {
    for (const [mine, own, other, ownFact, otherFact] of [['A', '100.000', '250.000', 'rp100000', 'rp250000'], ['B', '250.000', '100.000', 'rp250000', 'rp100000']]) {
      const hits = await retrieveKnowledge({ brandId: mine, query: 'berapa harga langganan' });
      expect(hits).toHaveLength(1);
      expect(hits[0].content).toContain(own);
      const context = await buildBrandContext(mine, { query: 'harga langganan' });
      expect(context).toContain(own);
      expect(context).not.toContain(other);
      const facts = await allowedFacts(mine);
      expect(facts.has(ownFact)).toBe(true);
      expect(facts.has(otherFact)).toBe(false);
      expect((await validatePost(`Cuma Rp${other}`, 'threads', mine)).ok).toBe(false);
    }
  });
  test('a product id of another project gives access to nothing', async () => {
    await db.products.add(product('pB', 'B', 'Produk B', 'Rp777.000'));
    expect(await buildBrandContext('A', { productId: 'pB' })).not.toContain('777');
    expect((await allowedFacts('A', 'pB')).has('rp777000')).toBe(false);
  });
});

describe('isolation between products', () => {
  beforeEach(async () => {
    await db.products.bulkAdd([product('p1', 'A', 'Kasir', 'Rp99.000 / bulan'), product('p2', 'A', 'Antar Jemput', 'Rp199.000 / bulan')]);
    await db.knowledge.bulkAdd([
      row('A', 'Fitur kasir', 'Fitur struk digital 58 mm', { productId: 'p1' }), row('A', 'Fitur antar', 'Fitur lacak kurir 24 jam', { productId: 'p2' }),
      row('A', 'Fitur umum', 'Fitur bantuan lewat chat'), row('A', 'Daftar harga', 'Fitur kasir Rp99.000, antar jemput Rp199.000'),
    ]);
  });
  test('retrieval and context hold the product and the project level only', async () => {
    const titles = (await retrieveKnowledge({ brandId: 'A', productId: 'p2', query: 'fitur' })).map((h) => h.title);
    expect(titles).toEqual(expect.arrayContaining(['Fitur antar', 'Fitur umum']));
    expect(titles).not.toContain('Fitur kasir');
    const context = await buildBrandContext('A', { productId: 'p2' });
    expect(context).toContain('199.000');
    expect(context).not.toContain('99.000 / bulan\nHarga');
    expect(context.replaceAll('199.000', '')).not.toContain('99.000');
  });
  test('the price of product 1 is rejected in a post for product 2, even when a project-level text lists both', async () => {
    expect((await validatePost('Hanya Rp99.000', 'threads', 'A', 'p2')).ok).toBe(false);
    expect((await validatePost('Hanya Rp199.000', 'threads', 'A', 'p2')).ok).toBe(true);
    expect((await validatePost('Hanya Rp99.000', 'threads', 'A', 'p1')).ok).toBe(true);
    expect((await validatePost('Rp99.000 atau Rp199.000', 'threads', 'A')).ok).toBe(true);
  });
});

test('only approved rows of the right channel; expired rows are flagged and allow no facts', async () => {
  await db.knowledge.bulkAdd([
    row('A', 'Promo lama', 'Promo diskon 35%', { expiresAt: Date.now() - 1000 }), row('A', 'Promo baru', 'Promo diskon 15%', { expiresAt: Date.now() + 1e6 }),
    row('A', 'Promo tunda', 'Promo diskon 45%', { approvalStatus: 'pending' }), row('A', 'Promo chat', 'Promo diskon 55%', { channel: 'whatsapp' }),
  ]);
  const hits = await retrieveKnowledge({ brandId: 'A', query: 'promo diskon' });
  expect(hits.map((h) => [h.title, h.expired]).sort()).toEqual([['Promo baru', false], ['Promo lama', true]]);
  expect((await retrieveKnowledge({ brandId: 'A', query: 'promo diskon', channel: 'whatsapp' })).map((h) => h.title)).toContain('Promo chat');
  expect([...(await allowedFacts('A'))].filter((f) => f.endsWith('%'))).toEqual(['15%']);
  expect(await buildBrandContext('A')).not.toContain('35%');
});

test('stronger sources come first on equal relevance and copies are dropped', async () => {
  const text = 'Outlet tambahan bisa dibuka kapan saja lewat menu cabang';
  await db.knowledge.bulkAdd([
    row('A', 'Cabang', text, { sourceType: 'faq' }), row('A', 'Cabang', `${text}.`, { sourceType: 'website' }),
    row('A', 'Cabang', 'Outlet cabang hanya dibuka oleh admin pusat', { sourceType: 'correction', productId: 'x' }),
  ]);
  const hits = await retrieveKnowledge({ brandId: 'A', query: 'outlet cabang' });
  expect(hits.map((h) => h.priority)).toEqual([1, 3]);
});

test('limit and maxChars are respected', async () => {
  await db.knowledge.bulkAdd(Array.from({ length: 20 }, (_, i) => row('A', `Laundry ${i}`, `laundry topik${i} ${`kata${i} `.repeat(60)}`)));
  expect(await retrieveKnowledge({ brandId: 'A', query: 'laundry', limit: 3 })).toHaveLength(3);
  const hits = await retrieveKnowledge({ brandId: 'A', query: 'laundry', limit: 20, maxChars: 1000 });
  expect(hits.reduce((s, h) => s + h.title.length + h.content.length, 0)).toBeLessThanOrEqual(1000);
});

test('a large library is not dumped in the prompt, but the relevant part is there', async () => {
  await db.knowledge.bulkAdd(Array.from({ length: 200 }, (_, i) => row('A', `Materi ${i}`, `isi${i} ${`umum${i} `.repeat(40)}`, { id: `wa-training:${i}` })));
  await db.knowledge.add(row('A', 'Struk bluetooth', 'Printer struk bluetooth didukung', { id: 'wa-training:old', createdAt: 0 }));
  const context = await buildBrandContext('A', { query: 'printer struk' });
  expect(context).toContain('Printer struk bluetooth didukung');
  expect(context.length).toBeLessThan(8500);
});

describe('price conflicts', () => {
  test('different prices of the same thing are reported, different plans are not', async () => {
    await db.products.add(product('p1', 'A', 'CuciQu Pro', 'Rp100.000 / bulan'));
    await db.knowledge.bulkAdd([
      row('A', 'Harga', 'Harga CuciQu Pro Rp150.000 per bulan', { sourceType: 'website', productId: 'p1' }),
      row('A', 'Paket', 'Paket Hemat Rp50.000 per bulan. Paket Bisnis Rp300.000 per bulan', { sourceType: 'file' }),
    ]);
    const found = await projectConflicts('A');
    expect(found).toHaveLength(1);
    expect(found[0].prices.map((p) => p.price).sort()).toEqual(['Rp100.000', 'Rp150.000']);
    const hits = await retrieveKnowledge({ brandId: 'A', query: 'harga cuciqu pro', includeProducts: true });
    expect(findConflicts(hits, ['CuciQu Pro'])).toHaveLength(1);
  });
  test('an old price struck through, a yearly price and another product do not count', () => {
    const hit = (id: string, content: string, productId?: string) => ({ id, title: 'Harga', content, productId, priority: 3 });
    expect(findConflicts([hit('1', 'Dari Rp150.000 jadi Rp99.000 per bulan'), hit('2', 'Harga Rp99.000 per bulan')])).toEqual([]);
    expect(findConflicts([hit('1', 'Rp99.000 per bulan'), hit('2', 'Rp990.000 per tahun')])).toEqual([]);
    expect(findConflicts([hit('1', 'Rp99.000', 'a'), hit('2', 'Rp50.000', 'b')])).toEqual([]);
    expect(findConflicts([hit('1', 'Rp99.000', 'a'), hit('2', 'Rp50.000', 'a')])).toHaveLength(1);
  });
  test('an approved correction settles the price everywhere', async () => {
    await db.knowledge.bulkAdd([row('A', 'Harga', 'Harga Rp150.000 per bulan', { sourceType: 'website' }), row('A', 'Harga', 'Harga Rp120.000 per bulan', { sourceType: 'correction' })]);
    expect(await projectConflicts('A')).toEqual([]);
    expect((await retrieveKnowledge({ brandId: 'A', query: 'harga' })).map((h) => h.content)).toEqual(['Harga Rp120.000 per bulan']);
    expect((await allowedFacts('A')).has('rp150000')).toBe(false);
  });
});

describe('embeddings', () => {
  const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const online = () => fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) return answer({ models: [{ name: 'qwen3:8b' }, { name: 'bge-m3:latest' }] });
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    return answer({ embeddings: input.map((t) => (/karyawan|pegawai/i.test(t) ? [1, 0] : [0, 1])) });
  });
  const embeds = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/embed')).length;

  test('meaning finds what words do not; vectors are cached until the text changes', async () => {
    online();
    await db.knowledge.bulkAdd([row('A', 'Absensi', 'Pegawai mencatat jam masuk', { id: 'x' }), row('A', 'Struk', 'Cetak nota')]);
    expect((await retrieveKnowledge({ brandId: 'A', query: 'karyawan' })).map((h) => h.id)).toEqual(['x']);
    expect(await db.embeddings.count()).toBe(2);
    const before = embeds();
    await retrieveKnowledge({ brandId: 'A', query: 'karyawan' });
    expect(embeds()).toBe(before + 1); // only the query
    await db.knowledge.update('x', { content: 'Pegawai libur' });
    await indexKnowledge('A');
    expect(embeds()).toBe(before + 2);
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('http://localhost:11434/'))).toBe(true);
  });
  test('without Ollama the words decide, and the failure is remembered', async () => {
    await db.knowledge.add(row('A', 'Struk', 'Cetak nota'));
    expect(await retrieveKnowledge({ brandId: 'A', query: 'cetak struk' })).toHaveLength(1);
    await retrieveKnowledge({ brandId: 'A', query: 'cetak struk' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test('not installed, wrong answer, or a public server: null', async () => {
    fetchMock.mockResolvedValue(answer({ models: [{ name: 'qwen3:8b' }] }));
    expect(await embedTexts(['a'])).toBeNull();
    resetEmbeddingCheck();
    fetchMock.mockImplementation(async (url: string) => answer(url.endsWith('/api/tags') ? { models: [{ name: 'bge-m3' }] } : { embeddings: [] }));
    expect(await embedTexts(['a'])).toBeNull();
    resetEmbeddingCheck();
    fetchMock.mockClear();
    await updateSettings({ providers: { ollama: { baseUrl: 'https://ollama.example.com' } } });
    expect(await embedTexts(['a'])).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

test('chunks end at a paragraph or a sentence', () => {
  const chunks = chunkText(`${'Kalimat pertama yang utuh. '.repeat(30)}\n\n${'Bagian kedua. '.repeat(60)}`, 1000);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.every((c) => c.length <= 1000 && c.endsWith('.'))).toBe(true);
  expect(chunks[1].startsWith('Bagian kedua')).toBe(true);
});
