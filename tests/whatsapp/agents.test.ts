import { answerChat, productInfo } from '@/services/whatsapp/answer';
import { answerWithKnowledge, type AnswerOptions, type ProductInfo } from '@/services/whatsapp/engine';
import { matchProducts, routeProduct } from '@/services/whatsapp/product';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import type { GenerateRequest } from '@/services/ai/AIRouter';
import type { Product } from '@/types/models';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); })); });
afterEach(() => { vi.unstubAllGlobals(); });

const brand = { ...CUCIQU_SEED, id: 'p1', name: 'Laundry Suite', products: '', features: '', pricing: '', createdAt: 0, updatedAt: 0 };
const kasir: ProductInfo = { id: 'kasir', name: 'Kasir Pro', keywords: ['catat order', 'kasir'], facts: 'Produk: Kasir Pro\nFitur: catat order dan QRIS\nHarga: Rp100.000 per bulan' };
const antar: ProductInfo = { id: 'antar', name: 'Antar Go', keywords: ['kurir'], facts: 'Produk: Antar Go\nFitur: jadwal kurir\nHarga: Rp250.000 per bulan' };
const ask = (text: string) => [{ text, fromMe: false }];

type Call = { system: string; data: { knowledge?: { sources: { index: number; title: string; content: string }[] } }; req: GenerateRequest };
/** Answers per agent; a function sees what the agent was given. */
function agents(by: Partial<Record<string, unknown>>) {
  const calls: Call[] = [];
  const router = { generate: vi.fn(async (req: GenerateRequest) => {
    const call = { system: String(req.messages[0].content), data: JSON.parse(String(req.messages[1].content)), req };
    calls.push(call);
    const v = by[req.agent!];
    return { text: JSON.stringify(typeof v === 'function' ? v(call) : v), providerId: 'ollama' as const, modelId: 'm' };
  }) };
  return { router, calls, used: () => calls.map((c) => c.req.agent) };
}
const cite = (needle: string, text: string) => (c: Call) => ({ text, sources: [c.data.knowledge!.sources.find((s) => s.content.includes(needle))!.index] });
const approved = { approved: true };
const run = (text: string, router: ReturnType<typeof agents>['router'], opts: AnswerOptions = {}, messages = ask(text)) =>
  answerWithKnowledge(brand, [], messages, router, { fast: true, products: [kasir, antar], ...opts });

test('a named product is answered from its own facts only, in two AI calls that carry project and agent', async () => {
  const a = agents({ 'wa-sales': cite('Rp100.000', 'Kasir Pro Rp100.000 per bulan.'), 'wa-validator': approved });
  const r = await run('Harga Kasir Pro berapa?', a.router);
  expect(r).toMatchObject({ handoff: false, text: 'Kasir Pro Rp100.000 per bulan.', decision: { projectId: 'p1', productId: 'kasir', intent: 'price', requiresClarification: false } });
  expect(a.used()).toEqual(['wa-sales', 'wa-validator']);
  expect(a.calls.every((c) => c.req.projectId === 'p1')).toBe(true);
  expect(JSON.stringify(a.calls[0].data)).not.toContain('250.000');
});

test('order recording and QRIS route to the product that has them', () => {
  expect(routeProduct(ask('Bisa catat order harian?'), [kasir, antar]).picked).toEqual([kasir]);
  expect(routeProduct(ask('Ada jadwal kurir?'), [kasir, antar]).picked).toEqual([antar]);
  expect(matchProducts('yang go berapa', [kasir, antar]).list).toEqual([]); // two letters say nothing
  const both = [{ ...kasir, name: 'CuciQu' }, { ...antar, name: 'CuciQu Pro' }];
  expect(matchProducts('harga cuciqu pro', both).list.map((p) => p.name)).toEqual(['CuciQu Pro']);
});

test('a supported method can be described, payment problems still require an admin', async () => {
  const a = agents({ 'wa-sales': cite('QRIS', 'Bisa, Kak. Kasir Pro mendukung pembayaran QRIS.'), 'wa-validator': approved });
  expect(await run('Kasir Pro bisa bayar pakai QRIS?', a.router)).toMatchObject({ handoff: false, role: 'sales' });
  for (const question of ['QRIS sudah terpotong?', 'Tolong cek pembayaran QRIS', 'Can I pay with QRIS? I paid yesterday', 'Transfer QRIS gagal']) {
    expect(await run(question, a.router)).toMatchObject({ handoff: true, text: '' });
  }
  expect(a.used()).toEqual(['wa-sales', 'wa-validator']);
});

test('only the verified product registration field can supply a signup URL', async () => {
  const a = agents({});
  const signupUrl = 'https://app.example.org/register';
  const base = { id: 'p', name: 'Kasir Pro', active: true, signupUrl, verifiedAt: Date.now(), description: 'Daftar di https://other.example.org/' } as Product;
  const signup = (p: Product) => run('Cara daftarnya gimana?', a.router, { products: [productInfo(p)] });
  expect((await signup(base)).text).toMatch(/https:\/\/app\.example\.org\/register$/);
  for (const patch of [{ verifiedAt: 1 }, { active: false }, { signupUrl: undefined }, { signupUrl: 'http://unsafe.example' }, { signupUrl: 'https://name:pw@example.org/' }]) {
    expect(await signup({ ...base, ...patch })).toMatchObject({ handoff: true, text: '' });
  }
  expect(a.used()).toEqual([]);
});

test('QRIS and "find nearest" are confirmed only when the material says so', async () => {
  const yes = agents({ 'wa-sales': cite('QRIS', 'Bisa, Kasir Pro mendukung QRIS.'), 'wa-validator': approved });
  expect(await run('Kasir Pro mendukung QRIS?', yes.router)).toMatchObject({ handoff: false });
  // The validator is fooled on purpose: the deterministic check must still refuse.
  const qris = agents({ 'wa-sales': cite('jadwal', 'Bisa, Antar Go mendukung QRIS.'), 'wa-validator': approved });
  expect(await run('Antar Go mendukung QRIS?', qris.router)).toMatchObject({ handoff: true, text: '' });
  const near = agents({ 'wa-sales': cite('catat', 'Bisa mencari laundry terdekat.'), 'wa-validator': approved });
  expect(await run('Kasir Pro bisa cari laundry terdekat?', near.router)).toMatchObject({ handoff: true, text: '' });
  const docs = [{ id: 'n', brandId: 'p1', productId: 'kasir', title: 'Pencarian', content: 'Pelanggan dapat mencari laundry terdekat.', createdAt: 0 }];
  const ok = agents({ 'wa-sales': cite('terdekat', 'Bisa mencari laundry terdekat.'), 'wa-validator': approved });
  expect(await answerWithKnowledge(brand, docs, ask('Kasir Pro bisa cari laundry terdekat?'), ok.router, { fast: true, products: [kasir, antar] })).toMatchObject({ handoff: false });
});

test('an ambiguous question asks which product, once, then goes to an admin', async () => {
  const a = agents({ product: { product: null, confidence: 0.2 } });
  const first = await run('Harganya berapa?', a.router);
  expect(first).toMatchObject({ handoff: false, decision: { requiresClarification: true } });
  expect(first.text).toBe('Boleh tahu produk mana yang dimaksud: Kasir Pro atau Antar Go?');
  expect(a.used()).toEqual(['product']);
  const again = await run('', agents({ product: { product: null, confidence: 0.2 } }).router, {}, [...ask('Harganya berapa?'), { text: first.text, fromMe: true }, ...ask('ya itu berapa')]);
  expect(again).toMatchObject({ handoff: true });
});

test('a follow-up keeps the product of the conversation', () => {
  const chat = [...ask('Antar Go itu apa?'), { text: 'Aplikasi jadwal.', fromMe: true }, ...ask('Harganya berapa?')];
  expect(routeProduct(chat, [kasir, antar]).picked).toEqual([antar]);
  expect(routeProduct(ask('Harganya berapa?'), [kasir, antar], 'kasir').picked).toEqual([kasir]);
});

test('a comparison checks each claim against its own product', async () => {
  const items = (a: string, b: string) => (c: Call) => {
    const at = (n: string) => c.data.knowledge!.sources.find((s) => s.content.includes(n))!.index;
    return { items: [{ product: 0, text: a, sources: [at('Rp100.000')] }, { product: 1, text: b, sources: [at('Rp250.000')] }] };
  };
  const good = agents({ 'wa-sales': items('Kasir Pro Rp100.000 per bulan.', 'Antar Go Rp250.000 per bulan.'), 'wa-validator': approved });
  expect(await run('Bedanya Kasir Pro dan Antar Go?', good.router)).toMatchObject({ handoff: false, text: 'Kasir Pro Rp100.000 per bulan. Antar Go Rp250.000 per bulan.', decision: { compare: ['kasir', 'antar'] } });
  const swapped = agents({ 'wa-sales': items('Kasir Pro Rp250.000 per bulan.', 'Antar Go Rp100.000 per bulan.'), 'wa-validator': approved });
  expect(await run('Bedanya Kasir Pro dan Antar Go?', swapped.router)).toMatchObject({ handoff: true, text: '' });
});

test('conflicting prices hand off without guessing; an approved correction settles them', async () => {
  const doc = { id: 'd', brandId: 'p1', productId: 'kasir', title: 'Brosur', content: 'Harga Kasir Pro Rp120.000 per bulan', createdAt: 0 };
  const a = agents({});
  const r = await answerWithKnowledge(brand, [doc], ask('Harga Kasir Pro?'), a.router, { fast: true, products: [kasir, antar] });
  expect(r.reason).toMatch(/Harga berbeda.*Brosur/);
  expect(a.router.generate).not.toHaveBeenCalled();
  const old = agents({ 'wa-sales': cite('Fitur', 'Rp100.000 per bulan.'), 'wa-validator': approved });
  expect(await answerWithKnowledge(brand, [{ ...doc, sourcePriority: 1 }], ask('Harga Kasir Pro?'), old.router, { fast: true, products: [kasir, antar] })).toMatchObject({ handoff: true, text: '' });
  const fresh = agents({ 'wa-sales': cite('Rp120.000', 'Rp120.000 per bulan.'), 'wa-validator': approved });
  expect(await answerWithKnowledge(brand, [{ ...doc, sourcePriority: 1 }], ask('Harga Kasir Pro?'), fresh.router, { fast: true, products: [kasir, antar] })).toMatchObject({ handoff: false });
});

test('unapproved, expired and other-channel material is not evidence', async () => {
  const base = { brandId: 'p1', title: 'T', createdAt: 0 };
  const docs = [
    { ...base, id: '1', content: 'rahasia-pending', approvalStatus: 'pending' as const }, { ...base, id: '2', content: 'rahasia-lama', expiresAt: 1 },
    { ...base, id: '3', content: 'rahasia-threads', channel: 'threads' as const }, { ...base, id: '4', content: 'rahasia-antar', productId: 'antar' },
  ];
  const a = agents({ 'wa-sales': null });
  await answerWithKnowledge(brand, docs, ask('Kasir Pro bisa apa? rahasia'), a.router, {
    fast: true, products: [kasir, antar], knowledge: async () => [{ title: 'T', content: 'rahasia-hit', expired: true }],
  });
  expect(JSON.stringify(a.calls[0].data.knowledge)).not.toContain('rahasia-');
});

test('says it is an AI when asked, and greets, without an AI call', async () => {
  const a = agents({});
  expect((await run('Ini bot ya?', a.router, { assistantName: 'Rina' })).text).toBe('Saya asisten AI Rina dari Laundry Suite. Ketik ADMIN kalau ingin berbicara dengan tim kami.');
  expect((await run('Assalamualaikum kak', a.router)).text).toMatch(/^Waalaikumsalam!/);
  expect(a.router.generate).not.toHaveBeenCalled();
});

test('no second greeting in a running conversation', async () => {
  const a = agents({ 'wa-sales': cite('Rp100.000', 'Halo Kak, harga Kasir Pro Rp100.000 per bulan.'), 'wa-validator': approved });
  const r = await run('', a.router, {}, [...ask('Halo'), { text: 'Halo juga', fromMe: true }, ...ask('Harga Kasir Pro?')]);
  expect(r.text).toBe('Harga Kasir Pro Rp100.000 per bulan.');
});

test('an unhappy customer is judged by the supervisor, not by keywords', async () => {
  const a = agents({ 'wa-supervisor': { role: 'service', handoff: true } });
  expect(await run('Saya kecewa, harga Kasir Pro berapa sih?', a.router)).toMatchObject({ handoff: true });
  expect(a.used()).toEqual(['wa-supervisor']);
});

test('a stop signal reaches the provider and ends the pipeline before the next agent', async () => {
  const stop = new AbortController();
  const a = agents({ 'wa-sales': (c: Call) => { expect(c.req.signal).toBe(stop.signal); stop.abort(); return { text: 'x', sources: [0] }; } });
  expect(await run('Harga Kasir Pro?', a.router, { signal: stop.signal })).toMatchObject({ handoff: true, text: '', reason: 'Dihentikan.' });
  expect(a.used()).toEqual(['wa-sales']);
});

test('two projects never share prices: A Rp100.000, B Rp250.000', async () => {
  await resetDb();
  const product = (brandId: string, pricing: string): Product => ({ id: 'prod-' + brandId, brandId, name: 'Paket Usaha', type: 'saas', active: true, pricing, priority: 1, weight: 1, createdAt: 0, updatedAt: 0 });
  await db.brands.bulkAdd([{ ...brand, id: 'A', name: 'Usaha A' }, { ...brand, id: 'B', name: 'Usaha B' }]);
  await db.products.bulkAdd([product('A', 'Rp100.000'), product('B', 'Rp250.000')]);
  await db.knowledge.bulkAdd([
    { id: 'ka', brandId: 'A', title: 'Harga', content: 'Harga Paket Usaha Rp100.000', createdAt: 0 },
    { id: 'kb', brandId: 'B', title: 'Harga', content: 'Harga Paket Usaha Rp250.000', createdAt: 0 },
  ]);
  for (const [id, own, other] of [['A', '100.000', '250.000'], ['B', '250.000', '100.000']]) {
    const a = agents({ 'wa-sales': cite(own, `Paket Usaha Rp${own}.`), 'wa-validator': approved });
    expect(await answerChat(id, ask('Harga Paket Usaha?'), a.router)).toMatchObject({ handoff: false, text: `Paket Usaha Rp${own}.` });
    expect(JSON.stringify(a.calls.map((c) => c.data))).not.toContain(other);
    const wrong = agents({ 'wa-sales': cite(own, `Paket Usaha Rp${other}.`), 'wa-validator': approved });
    expect(await answerChat(id, ask('Harga Paket Usaha?'), wrong.router)).toMatchObject({ handoff: true, text: '' });
  }
  await db.brands.update('A', { archivedAt: 1 });
  expect(await answerChat('A', ask('Harga?'), agents({}).router)).toMatchObject({ handoff: true, reason: expect.stringContaining('diarsipkan') });
});
