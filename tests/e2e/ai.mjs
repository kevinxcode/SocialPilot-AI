// TEST 08, 09, dan ganti project di tengah pekerjaan, dengan Ollama asli dan website asli. Tidak ada yang diterbitkan.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launch, ROOT, rows, shot } from './harness.mjs';
import { equal, ok, suite } from './lib.mjs';

const MODEL = process.env.MODEL ?? 'qwen3:8b';
const app = await launch({ grant: true });
await app.setStorage({ cloudGateSkipped: true });
const PART = process.env.PART ?? 'riset'; // riset | konten
const s = suite(`ai-${PART}-${MODEL.replace(/\W+/g, '-')}`);
const page = await app.open('training');
page.setDefaultTimeout(10_000);
const main = page.locator('main');
await main.waitFor();
await page.waitForTimeout(2500);
const { settings } = await app.storage('settings');
await app.setStorage({ settings: { ...settings, providers: { ...settings.providers, ollama: { ...settings.providers.ollama, enabled: true, model: MODEL, timeoutMs: 170_000 } } } });
const btn = (name) => main.getByRole('button', { name, exact: true });

// Pengetahuan asli dari website supaya fakta dapat diperiksa.
await main.getByLabel('Alamat halaman, satu per baris').fill('https://cuciqu.com/');
await btn('Baca halaman ini').click();
await page.getByText(/Pilih materi untuk disimpan/).waitFor({ timeout: 45_000 });
await main.getByLabel(/^Pilih semua/).check();
await btn('Setujui pilihan').click();
await page.getByRole('tab', { name: /Tersimpan \([1-9]/ }).waitFor({ timeout: 20_000 });
const source = (await rows(page, 'knowledge')).map((k) => `${k.title} ${k.content}`).join('\n');

if (PART === 'riset') await s.test('TEST-09', 'Riset dari website asli: sumber, tanggal, alasan, skor', async () => {
  await page.goto(app.url('research'));
  await main.getByLabel('Alamat website atau RSS').fill('https://cuciqu.com/');
  await btn('Mulai riset').click();
  const t0 = Date.now();
  while (!(await rows(page, 'topicCandidates')).length) {
    if (Date.now() - t0 > 100_000 || (await rows(page, 'agentRuns')).some((r) => r.status === 'failed')) throw new Error(`tidak ada topik. ${JSON.stringify([(await rows(page, 'agentRuns')).slice(-2).map((r) => r.note), (await rows(page, 'aiUsage')).length, (await rows(page, 'researchSources')).map((x) => x.kind), await page.locator('[role=alert]').allInnerTexts()])}`);
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(2000);
  const [topics, sources] = [await rows(page, 'topicCandidates'), await rows(page, 'researchSources')];
  ok(sources.some((x) => x.url?.startsWith('https://cuciqu.com')), 'sumber website tidak tercatat');
  ok(sources.every((x) => x.fetchedAt > Date.now() - 36e5), 'tanggal pengambilan tidak ada');
  for (const t of topics) {
    ok(t.reason && t.title && Number.isFinite(t.score), `topik tidak lengkap: ${t.title}`);
    ok(t.sourceIds.every((i) => sources.some((x) => x.id === i)), `sumber palsu pada ${t.title}`);
  }
  await shot(page, 'test09-riset');
  return topics.sort((a, b) => b.score - a.score).map((t) => `${t.score} ${t.title}`);
});

const out = [];
const CASES = [['Kas laundry terasa kurang padahal outlet ramai', 'Threads', 'problem'], ['Menghadapi pelanggan yang mengaku bajunya hilang', 'Facebook Page', 'education'], ['Memantau dua cabang tanpa bolak-balik', 'Threads', 'soft'], ['Harga dan masa uji coba CuciQu Pro', 'Facebook Page', 'promo']];
await page.goto(app.url('studio'));
for (const [topic, platform, purpose] of PART === 'konten' ? CASES : []) {
  await s.test(`TEST-08-${purpose}`, `Konten ${platform}: ${topic}`, async () => {
    await main.getByLabel('Topik').fill(topic);
    await main.getByLabel('Platform').selectOption({ label: platform });
    await main.getByLabel('Tujuan tulisan').selectOption(purpose);
    if (purpose === 'promo') await main.getByLabel('Ajakan (CTA)').fill('Coba gratis di cuciqu.com');
    const before = await main.getByLabel('Teks postingan').allInnerTexts();
    const t0 = Date.now();
    await main.getByRole('button', { name: /^Buat/ }).first().click();
    await main.getByRole('button', { name: 'Hentikan' }).waitFor({ timeout: 5000 }).catch(() => undefined);
    await main.getByRole('button', { name: 'Hentikan' }).waitFor({ state: 'hidden', timeout: 170_000 });
    await page.waitForTimeout(400);
    const texts = await main.getByLabel('Teks postingan').evaluateAll((l) => l.map((e) => e.value));
    ok(texts.length && JSON.stringify(texts) !== JSON.stringify(before), `tidak ada hasil: ${(await page.locator('[role=alert]').allInnerTexts()).join(' ')}`);
    const issues = [];
    for (const t of texts) {
      out.push({ topic, platform, purpose, ms: Date.now() - t0, text: t });
      for (const n of t.match(/Rp\s?[\d.]+/g) ?? []) if (!source.replace(/\s/g, '').includes(n.replace(/\s/g, ''))) issues.push(`harga tidak bersumber: ${n}`);
      if (/tahukah anda|di era digital|solusi terbaik|jangan sampai ketinggalan|naik kelas/i.test(t)) issues.push('pembukaan klise');
      if (/\b(banyak|ribuan|ratusan) (\p{L}+ ){1,3}(sudah|telah) (menggunakan|memakai|pakai|percaya|beralih)/iu.test(t)) issues.push('klaim popularitas tanpa bukti');
      if (/\b(dulu (aku|saya)|laundry (saya|aku|ku)|saya (punya|pernah|pakai))\b/i.test(t)) issues.push(`mengaku pengalaman pribadi: ${t.slice(0, 60)}`);
    }
    equal(issues, [], 'masalah konten');
    const heap = await page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1e6));
    return `${texts.length} tulisan, heap ${heap} MB, ${Math.round((Date.now() - t0) / 1000)} detik`;
  });
}
if (PART === 'konten') {
await s.test('TEST-08-JUMLAH', 'Minimal 10 tulisan, semuanya berbeda', async () => {
  ok(out.length >= 10, `hanya ${out.length} tulisan`);
  equal(new Set(out.map((o) => o.text.split('\n')[0].toLowerCase())).size, out.length, 'pembukaan berbeda');
  return `${out.length} tulisan`;
});
await shot(page, 'test08-studio');
mkdirSync(path.join(ROOT, 'docs/qa/evidence'), { recursive: true });
writeFileSync(path.join(ROOT, `docs/qa/evidence/konten-${MODEL.replace(/\W+/g, '-')}.json`), JSON.stringify(out, null, 1));
}
await s.test('CONSOLE', 'Tidak ada kesalahan di console', async () => { equal(app.errors.filter((e) => !/ERR_|favicon|chrome-error/.test(e)), [], 'kesalahan console'); });
s.finish({ browser: app.version, model: MODEL });
await app.close();
