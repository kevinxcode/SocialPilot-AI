// TEST 01–06 dan 14: project, produk, isolasi, training dari website asli, ekspor/impor.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launch, rows, shot } from './harness.mjs';
import { equal, ok, suite } from './lib.mjs';

const app = await launch({ grant: true });
await app.setStorage({ cloudGateSkipped: true });
const s = suite('core');
const page = await app.open('projects');
page.setDefaultTimeout(8000);
const main = page.locator('main');
const btn = (name, root = main) => root.getByRole('button', { name, exact: true });
const go = async (hash) => { await page.goto(app.url(hash)); await main.waitFor(); };
const reload = async () => { await page.reload(); await main.waitFor(); };
const card = (name) => page.locator(`article[aria-label="${name}"]`);
const pick = async (name) => { await page.getByLabel('Project aktif').selectOption({ label: name }); await page.waitForTimeout(400); };

async function addProject(name) {
  await go('projects');
  await btn('Project baru').click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Nama usaha / project *').fill(name);
  await d.getByLabel('Bidang usaha').fill('Pengujian');
  await d.getByRole('button', { name: 'Buat dan buka', exact: true }).click();
  await card(name).waitFor();
}
async function addProduct(name, price) {
  await btn('Tambah produk').first().click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Nama produk *').fill(name);
  await d.getByLabel(/^Harga/).first().fill(price);
  await d.getByRole('button', { name: 'Simpan produk', exact: true }).click();
  await d.waitFor({ state: 'hidden' });
}
const id = async (name) => (await rows(page, 'brands')).find((b) => b.name === name)?.id;

await s.test('TEST-01', 'Buat project A, B, C dan muat ulang', async () => {
  for (const n of ['Project Test A', 'Project Test B', 'Project Test C']) await addProject(n);
  await reload();
  for (const n of ['Project Test A', 'Project Test B', 'Project Test C']) await card(n).waitFor();
  await shot(page, 'test01-project-manager');
});

await s.test('TEST-02', 'Tiga produk di A, dua di B, ubah nama dan harga', async () => {
  await pick('Project Test A');
  await go('products');
  await addProduct('Kasir A', 'Rp100.000');
  await addProduct('Inventori A', 'Rp75.000');
  await addProduct('Absensi A', 'Rp50.000');
  await pick('Project Test B');
  await go('products');
  await addProduct('Kasir B', 'Rp250.000');
  await addProduct('Laporan B', 'Rp90.000');
  const [a, b] = [await id('Project Test A'), await id('Project Test B')];
  let all = await rows(page, 'products');
  equal([all.filter((p) => p.projectId === a || p.brandId === a).length, all.filter((p) => p.projectId === b || p.brandId === b).length], [3, 2], 'jumlah produk');
  await main.getByLabel('Cari produk').fill('Laporan');
  await btn('Ubah').first().click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Nama produk *').fill('Laporan B Plus');
  await d.getByLabel(/^Harga/).first().fill('Rp95.000');
  await d.getByRole('button', { name: 'Simpan produk', exact: true }).click();
  await d.waitFor({ state: 'hidden' });
  await reload();
  await page.getByText('Laporan B Plus').first().waitFor();
  all = await rows(page, 'products');
  ok(JSON.stringify(all.find((p) => p.name === 'Laporan B Plus')).includes('95.000'), 'harga baru tidak tersimpan');
  equal(await page.getByText('Kasir A', { exact: true }).count(), 0, 'produk A terlihat di B');
  await shot(page, 'test02-product-manager');
});

await s.test('TEST-03', 'Knowledge A tidak terlihat di B', async () => {
  await pick('Project Test A');
  await go('training');
  await main.getByLabel('Pertanyaan').fill('Kode rahasia A?');
  await main.getByLabel('Jawaban', { exact: true }).fill('Outlet A memakai kode mawar untuk pengujian.');
  await main.locator('form').getByRole('button').last().click();
  await page.getByRole('tab', { name: /Tersimpan \(1\)/ }).click();
  await page.getByText('Kode rahasia A?').first().waitFor();
  await pick('Project Test B');
  await page.getByRole('tab', { name: /Tersimpan \(0\)/ }).click();
  equal(await page.getByText('Kode rahasia A?').count(), 0, 'knowledge A di project B');
  await pick('Project Test A');
  await page.getByRole('tab', { name: /Tersimpan \(1\)/ }).waitFor();
});

let imported = 0;
await s.test('TEST-05', 'Impor https://cuciqu.com/ asli, pilih semua, simpan, muat ulang, impor ulang', async () => {
  await pick('Project Test C');
  await go('training');
  const read = async () => {
    await main.getByLabel('Alamat halaman, satu per baris').fill('https://cuciqu.com/');
    await btn('Baca halaman ini').click();
    await page.getByText(/Pilih materi untuk disimpan/).waitFor({ timeout: 45_000 });
  };
  await read();
  await main.getByLabel(/^Pilih semua/).check();
  const [, n, total] = (await page.getByText(/Pilih materi untuk disimpan/).textContent()).match(/\((\d+)\/(\d+)\)/).map(Number);
  equal(n, total, 'jumlah pilihan');
  await shot(page, 'test05-pilih-semua');
  await btn('Setujui pilihan').click();
  await page.getByRole('tab', { name: /Tersimpan \([1-9]/ }).waitFor({ timeout: 20_000 });
  const c = await id('Project Test C');
  const mine = async () => (await rows(page, 'knowledge')).filter((k) => k.brandId === c);
  await page.waitForTimeout(500);
  const first = await mine();
  await reload();
  equal((await mine()).length, first.length, 'materi setelah muat ulang');
  await read();
  await main.getByLabel(/^Pilih semua/).check();
  await btn('Setujui pilihan').click();
  await page.getByText(/sudah ada dan dilewati/).first().waitFor({ timeout: 20_000 });
  equal((await mine()).length, first.length, 'materi setelah impor ulang');
  imported = first.length;
  return `${total} materi terbaca, ${first.length} tersimpan (${first.reduce((x, k) => x + k.content.length, 0)} karakter), 0 duplikat setelah impor ulang`;
});

await s.test('TEST-06', 'Pilih semua hanya untuk hasil pencarian', async () => {
  await go('training');
  await reload();
  await main.getByLabel('Alamat halaman, satu per baris').fill('https://cuciqu.com/');
  await btn('Baca halaman ini').click();
  const head = page.getByText(/Pilih materi untuk disimpan/);
  await head.waitFor({ timeout: 45_000 });
  const count = async () => Number((await head.textContent()).match(/\((\d+)\//)[1]);
  await main.getByLabel('Cari materi').fill('kasir');
  await main.getByLabel(/^Pilih semua hasil/).check();
  const n = await count();
  const total = Number((await head.textContent()).match(/\/(\d+)\)/)[1]);
  ok(n > 0 && n < total, `pilihan hasil filter ${n} dari ${total}`);
  await main.getByLabel('Cari materi').fill('');
  await main.getByLabel(/^Pilih semua(?! hasil)/).waitFor();
  equal(await count(), n, 'pilihan setelah pencarian dihapus');
  ok(await main.getByLabel(/^Pilih semua/).evaluate((e) => e.indeterminate), 'kotak pilih semua seharusnya setengah terpilih');
  await btn('Batalkan semua pilihan').click();
  equal(await count(), 0, 'setelah dibatalkan');
  await btn('Batal').click();
  return `${n} dari ${total} materi memuat "kasir"`;
});

await s.test('TEST-14', 'Ekspor A, impor sebagai project baru, B tidak berubah', async () => {
  const [a, b] = [await id('Project Test A'), await id('Project Test B')];
  const snap = async (pid) => {
    const out = {};
    for (const t of ['products', 'knowledge']) out[t] = (await rows(page, t)).filter((r) => (r.brandId ?? r.projectId) === pid).map((r) => r.name ?? r.title).sort();
    return out;
  };
  const beforeB = await snap(b);
  await go('projects');
  const [file] = await Promise.all([page.waitForEvent('download'), btn('Ekspor', card('Project Test A')).click()]);
  const to = path.join(app.dir, 'project-a.json');
  writeFileSync(to, readFileSync(await file.path()));
  ok(!/Laporan B|Kasir B/.test(readFileSync(to, 'utf8')), 'berkas ekspor A memuat data B');
  await main.locator('input[type=file]').setInputFiles(to);
  await page.getByRole('button', { name: 'Impor sebagai project baru' }).click();
  await page.waitForTimeout(1200);
  const copy = (await rows(page, 'brands')).filter((x) => x.name.startsWith('Project Test A') && x.id !== a);
  equal(copy.length, 1, 'project hasil impor');
  equal(await snap(copy[0].id), await snap(a), 'isi salinan');
  equal(await snap(b), beforeB, 'isi project B');
});

const errors = app.errors.filter((e) => !/ERR_|favicon|chrome-error/.test(e));
await s.test('CONSOLE', 'Tidak ada kesalahan di console', async () => { equal(errors, [], 'kesalahan console'); });
s.finish({ browser: `${process.env.BROWSER === 'chrome' ? 'Google Chrome' : 'Chromium'} ${app.version}`, imported });
await app.close();
