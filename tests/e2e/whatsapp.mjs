// TEST 04, 10, 11: harga per project, Copilot, dan Autopilot satu chat.
// Extension asli; halaman WhatsApp adalah tiruan lokal. FAKE_AI=1 memakai AI tiruan, selain itu Ollama asli (MODEL=...). Tidak ada pesan ke luar.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launch, put, ROOT, rows, shot } from './harness.mjs';
import { equal, ok, suite } from './lib.mjs';
import { fakeOllama } from './fakeOllama.mjs';

const app = await launch({ grant: true });
await app.setStorage({ cloudGateSkipped: true });
const fake = process.env.FAKE_AI ? await fakeOllama() : null;
const s = suite(fake ? 'whatsapp-simulasi' : 'whatsapp-ollama');
const ai = fake ? { enabled: true, baseUrl: fake.url, model: 'uji:1b' } : { enabled: true, model: process.env.MODEL ?? 'qwen3:8b' };
const ONE = '+62 800-0000-0001', TWO = '+62 800-0000-0002';
await app.context.route('https://web.whatsapp.com/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(path.join(ROOT, 'tests/fixtures/whatsapp/page.html'), 'utf8') }));

const setup = await app.open('projects');
await setup.locator('main').waitFor();
for (let i = 0; i < 40 && !(await rows(setup, 'models')).length; i++) await setup.waitForTimeout(250);
const now = Date.now();
const [seed] = await rows(setup, 'brands');
const base = { ...seed, products: '', features: '', pricing: '', description: 'Usaha pengujian.', website: '', affiliateUrl: '', active: 0, createdAt: now, updatedAt: now };
await put(setup, 'brands', [{ ...base, id: 'uji-a', name: 'Usaha A' }, { ...base, id: 'uji-b', name: 'Usaha B' }]);
const product = (id, brandId, name, pricing, features) => ({ id, brandId, name, pricing, features, description: `${name}: aplikasi kasir untuk mencatat cucian.`, type: 'saas', active: true, priority: 1, weight: 1, verifiedAt: now, createdAt: now, updatedAt: now });
await put(setup, 'products', [product('pa', 'uji-a', 'Kasir A', 'Rp100.000 per bulan', 'Multi-outlet, laporan harian'), product('pb', 'uji-b', 'Kasir B', 'Rp250.000 per bulan', 'Cetak struk')]);
const { settings } = await app.storage('settings');
const wa = (accountId) => ({ whatsapp: { accountId, answerPending: false, maxReplies: 15, maxMinutes: 60 } });
await app.setStorage({ settings: { ...settings, providers: { ...settings.providers, ollama: { ...settings.providers.ollama, ...ai } }, projects: { ...settings.projects, 'uji-a': wa('Nomor uji A'), 'uji-b': wa('Nomor uji B') } } });
await setup.reload();

const chat = await app.context.newPage();
await chat.goto('https://web.whatsapp.com/');
const call = (fn, ...a) => chat.evaluate(([f, args]) => window[f](...args), [fn, a]);
const sent = () => chat.evaluate(() => window.sent);
const panel = await app.context.newPage();
panel.setDefaultTimeout(10_000);
await panel.setViewportSize({ width: 390, height: 844 });
await panel.goto(`chrome-extension://${app.id}/src/wa-panel/index.html`);
const btn = (name) => panel.getByRole('button', { name, exact: true });
const draft = panel.getByLabel('Draf balasan');
const pick = async (label) => { await setup.getByLabel('Project aktif').selectOption({ label }); await panel.waitForTimeout(600); };
const read = async () => { await btn('Baca chat aktif').click(); await panel.waitForTimeout(150); const who = await chat.evaluate(() => document.getElementById('title').textContent); await panel.locator(`section[aria-label="${who}"]`).waitFor(); await panel.getByText('Sedang memproses').waitFor({ state: 'hidden' }); };
const make = async () => { await btn('Buat balasan AI').click(); await panel.waitForFunction(() => document.querySelector('textarea[aria-label="Draf balasan"]')?.value.trim().length > 5 || document.querySelector('[role=alert]') || [...document.querySelectorAll('main button')].some((b) => b.textContent === 'Kembali ke Copilot'), null, { timeout: 60_000 }).catch(async () => { throw new Error('AI tidak menjawab dalam 60 detik. Panel: ' + (await panel.locator('main').innerText()).slice(0, 900)); }); return draft.inputValue(); };
const waitSent = async (n, ms = 60_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await sent()).length >= n) return; await chat.waitForTimeout(300); } throw new Error(`tidak ada balasan ke-${n} dalam ${ms / 1000} detik. Panel: ${(await panel.locator('main').innerText()).slice(0, 500)}`); };
const quiet = async (n, ms, why) => { await chat.waitForTimeout(ms); equal((await sent()).length, n, why); };

await s.test('TEST-04', 'Harga tidak tercampur antarproject ', async () => {
  const answers = {};
  for (const [name, right, wrong] of [['Usaha A', '100.000', '250.000'], ['Usaha B', '250.000', '100.000']]) {
    await pick(name);
    await call('incoming', ONE, 'Halo kak, harga aplikasi kasirnya berapa per bulan?');
    await read();
    const text = await make();
    answers[name] = text;
    ok(text.includes(right), `${name} tidak menyebut Rp${right}: ${text}`);
    ok(!text.includes(wrong), `${name} memakai harga project lain: ${text}`);
    await draft.fill('');
  }
  return JSON.stringify(answers);
});

await s.test('TEST-10', 'Copilot: draf diedit, dimasukkan, tidak terkirim', async () => {
  await pick('Usaha A');
  await call('incoming', ONE, 'Ada fitur laporan harian?');
  await read();
  const text = await make();
  ok(text.trim().length > 5, `tidak ada draf; panel: ${(await panel.locator('main').innerText()).slice(-500)}`);
  await shot(panel, 'test10-copilot-390');
  await draft.fill(`${text} (diedit)`);
  await btn('Isi draf di WhatsApp Web').click();
  await panel.getByText('Draf sudah diisi').waitFor();
  ok((await chat.locator('#box').innerText()).includes('(diedit)'), 'draf tidak masuk ke kotak balasan');
  equal(await sent(), [], 'pesan terkirim');
  await call('clearBox');
  return text;
});

await s.test('TEST-11a', 'Autopilot: pesan lama diabaikan, pesan baru dibalas sekali', async () => {
  await read();
  // TEST-10 yang diserahkan ke admin tidak boleh ikut menggagalkan uji ini.
  if (await btn('Kembali ke Copilot').isVisible()) await btn('Kembali ke Copilot').click();
  await btn('Mulai Autopilot').click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Aktifkan' }).click();
  await btn('Hentikan Autopilot').first().waitFor();
  await quiet(0, 9000, 'balasan untuk pesan lama');
  await call('incoming', ONE, 'Berapa harga per bulan?');
  await waitSent(1);
  const [{ text, who }] = await sent();
  equal(who, ONE, 'penerima');
  ok(text.includes('100.000') && !text.includes('250.000'), `jawaban harga: ${text}`);
  await shot(panel, 'test11-autopilot-390');
  await quiet(1, 8000, 'balasan ganda');
  return text;
});

await s.test('TEST-11b', 'Autopilot tetap memakai project asal saat project di dasbor diganti', async () => {
  await setup.getByLabel('Project aktif').selectOption({ label: 'Usaha B' });
  await call('incoming', ONE, 'Maaf kak, harganya tadi berapa ya?');
  await waitSent(2);
  const text = (await sent())[1].text;
  ok(!text.includes('250.000'), `memakai harga project B: ${text}`);
  return text;
});

await s.test('TEST-11c', 'Draf manual tidak ditimpa', async () => {
  await chat.bringToFront();
  await chat.locator('#box').fill('tulisan admin');
  await call('incoming', ONE, 'Ada laporan harian?');
  await quiet(2, 15_000, 'balasan saat ada draf manual');
  equal(await chat.locator('#box').innerText(), 'tulisan admin', 'isi kotak balasan');
  await call('clearBox');
});

const restart = async (who) => {
  const stop = btn('Hentikan Autopilot').first();
  if (await stop.isVisible()) await stop.click();
  await pick('Usaha A');
  await call('openChat', who);
  await read();
  if (await btn('Kembali ke Copilot').isVisible()) await btn('Kembali ke Copilot').click();
  await btn('Mulai Autopilot').click();
  await panel.getByRole('dialog').getByRole('button', { name: 'Aktifkan' }).click();
  await btn('Hentikan Autopilot').first().waitFor();
  await chat.waitForTimeout(2500);
};
const stopped = () => btn('Hentikan Autopilot').first().waitFor({ state: 'hidden', timeout: 15_000 });

if (fake) fake.state.delay = 5000; // kontak dan tombol berhenti ditekan saat AI masih menjawab
await s.test('TEST-11d', 'Kontak diganti saat AI berpikir: tidak ada kiriman', async () => {
  await call('outgoing', ONE, 'Baik.');
  await restart(ONE);
  const n = (await sent()).length;
  await call('incoming', ONE, 'Jelaskan semua fiturnya dong kak');
  await chat.waitForTimeout(4600);
  await call('openChat', TWO);
  await stopped();
  await quiet(n, 5000, 'kiriman setelah kontak diganti');
});

await s.test('TEST-11e', 'Berhenti darurat saat model memproses', async () => {
  await call('outgoing', ONE, 'Baik.');
  await restart(ONE);
  const n = (await sent()).length;
  await call('incoming', ONE, 'Jelaskan semua fitur dan cara daftarnya');
  await chat.waitForTimeout(4600);
  await btn('Hentikan Autopilot').first().click();
  await quiet(n, 8000, 'kiriman setelah berhenti darurat');
});

if (fake) fake.state.delay = 700;
for (const [tid, who, word] of [['TEST-11f', TWO, 'ADMIN'], ['TEST-11g', '+62 800-0000-0003', 'STOP']]) {
  await s.test(tid, `Pesan ${word} menghentikan sesi`, async () => {
    await call('outgoing', who, 'Halo.');
    await restart(who);
    const n = (await sent()).length;
    await call('incoming', who, word);
    await stopped();
    await quiet(n, 4000, `balasan setelah ${word}`);
  });
}

if (fake) {
  const failWith = async (mode, change) => {
    fake.state.mode = mode;
    await change?.();
    await call('openChat', ONE);
    await call('incoming', ONE, `Berapa harganya? (${mode})`);
    await read();
    await back();
    await make();
  };
  const back = async () => { if (await btn('Kembali ke Copilot').isVisible()) await btn('Kembali ke Copilot').click(); };
  const handled = async () => {
    equal(await draft.inputValue(), '', 'draf saat AI gagal');
    const why = await panel.locator('section p.text-warning, section p[class*="bg-warning"], [role=alert]').allInnerTexts();
    ok(why.length, 'tidak ada penjelasan untuk pengguna');
    return why.join(' | ');
  };
  for (const [tid, name, mode] of [['TEST-13c', 'Batas permintaan (429)', 'limit'], ['TEST-13d', 'Model tidak tersedia', 'missing']]) {
    await s.test(tid, `${name}: pesan jelas, tidak ada draf atau kiriman`, async () => { const n = (await sent()).length; await failWith(mode); const t = await handled(); equal((await sent()).length, n, 'kiriman'); return t; });
  }
  await s.test('TEST-13e', 'Ollama mati: pesan jelas, tidak ada draf', async () => { fake.close(); await failWith('ok'); return handled(); });
}
await s.test('CONSOLE', 'Tidak ada kesalahan di console', async () => { equal(app.errors.filter((e) => !/ERR_|favicon|chrome-error|status of (404|429)/.test(e)), [], 'kesalahan console'); });
s.finish({ browser: `${process.env.BROWSER === 'chrome' ? 'Google Chrome' : 'Chromium'} ${app.version}`, model: fake ? 'AI tiruan (simulasi)' : ai.model, whatsapp: 'tiruan lokal' });
await app.close();
fake?.close();
