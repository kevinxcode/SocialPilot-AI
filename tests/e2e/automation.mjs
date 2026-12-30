// TEST 07, 12, 13 (tanpa AI) dan migrasi data dari build lama. OLD_DIST = folder build versi sebelumnya.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launch, put, rows, shot } from './harness.mjs';
import { equal, ok, suite } from './lib.mjs';

const s = suite('automation');
const profile = mkdtempSync(path.join(tmpdir(), 'socialpilot-migrasi-'));
const now = Date.now();
let app;

await s.test('MIGRASI', 'Data build lama tetap utuh setelah pembaruan', async () => {
  if (!process.env.OLD_DIST) return 'BLOCKED: OLD_DIST tidak diisi';
  // Profil uji Google Chrome tanpa Mode Pengembang menonaktifkan extension setelah dimuat ulang.
  if (process.env.BROWSER === 'chrome') return 'BLOCKED: hanya diuji di Chromium';
  const old = await launch({ profile, dist: process.env.OLD_DIST });
  await old.setStorage({ cloudGateSkipped: true });
  const p = await old.open('dashboard');
  await p.waitForTimeout(2500);
  const [brand] = await rows(p, 'brands');
  ok(brand, 'build lama tidak membuat merek awal');
  const post = (i, x = {}) => ({ id: `lama-${i}`, platform: i % 2 ? 'threads' : 'facebook', accountId: 'akun', text: `Postingan lama ${i}`, mediaIds: [], status: 'draft', fingerprint: `postingan lama ${i}`, source: 'manual', attempts: 0, createdAt: now - i, updatedAt: now - i, ...x });
  await put(p, 'posts', [...Array.from({ length: 40 }, (_, i) => post(i)), post(100, { status: 'published', publishedAt: now - 9e7 }), post(101, { status: 'scheduled', scheduledAt: now + 9e7 })]);
  await put(p, 'queue', [{ id: 'q-lama', kind: 'post', platform: 'threads', postId: 'lama-101', runAt: now + 9e7 }]);
  await put(p, 'accounts', [{ id: 'akun', platform: 'threads', name: 'uji', profileUrl: 'https://www.threads.com/@akun_uji' }]);
  await put(p, 'knowledge', Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, brandId: brand.id, title: `Materi ${i}`, content: `Isi materi ${i}`, type: 'note', createdAt: now })));
  const cur = (await old.storage('settings')).settings ?? {};
  await old.setStorage({ settings: { ...cur, activeBrandId: brand.id, minGapMinutes: 25, autopilot: { ...(cur.autopilot ?? {}), postsPerDay: 7, windowStart: '08:30' }, providers: { ...cur.providers, openrouter: { ...(cur.providers?.openrouter ?? {}), apiKey: 'kunci-uji-bukan-asli' } } } });
  const count = async (page) => { const o = {}; for (const t of ['brands', 'posts', 'queue', 'accounts', 'knowledge', 'topics', 'ideas', 'groups', 'media']) o[t] = await rows(page, t).then((r) => r.length, () => 0); return o; };
  const before = await count(p);
  await old.close({ keep: true });

  app = await launch({ profile });
  let page = await app.open('dashboard');
  // Chrome bisa tetap menjalankan service worker lama: dasbor harus memberi tahu dan memuat ulang.
  const stale = page.getByText('Chrome masih menjalankan versi lama');
  if (await stale.waitFor({ timeout: 6000 }).then(() => true, () => false)) {
    await shot(page, 'migrasi-worker-lama');
    await page.getByRole('button', { name: 'Muat ulang extension' }).click();
    await new Promise((r) => setTimeout(r, 2500));
    await app.close({ keep: true }); // Playwright kehilangan extension yang dimuat ulang: buka browser lagi dengan profil yang sama
    app = await launch({ profile });
    page = await app.open('dashboard');
    await page.waitForTimeout(4000);
    equal(await page.getByText('Chrome masih menjalankan versi lama').count(), 0, 'peringatan worker lama setelah dimuat ulang');
  }
  await page.waitForTimeout(1500);
  equal(await count(page), before, 'jumlah baris');
  const [b] = await rows(page, 'brands');
  equal(b.id, brand.id, 'ID project');
  for (const t of ['posts', 'accounts', 'knowledge']) equal((await rows(page, t)).filter((r) => r.brandId !== brand.id).length, 0, `${t} tanpa project`);
  equal((await rows(page, 'queue')).find((q) => q.id === 'q-lama')?.brandId, brand.id, 'project pada antrean');
  const { settings } = await app.storage('settings');
  equal([settings.homeProjectId, settings.minGapMinutes, settings.autopilot.postsPerDay, settings.autopilot.windowStart, settings.providers.openrouter.apiKey === 'kunci-uji-bukan-asli'], [brand.id, 25, 7, '08:30', true], 'pengaturan');
  await page.reload();
  await page.waitForTimeout(1500);
  equal(await count(page), before, 'jumlah baris setelah dibuka dua kali');
  await page.close();
  return JSON.stringify(before);
});

app ??= await launch({ profile });
await app.setStorage({ cloudGateSkipped: true });
const page = await app.open('autopilot');
page.setDefaultTimeout(8000);
const main = page.locator('main');
const auto = async () => (await app.storage('settings')).settings.autopilot;
const daily = main.getByLabel(/^Postingan per hari/);

await s.test('TEST-07a', 'Target 1–144 tersimpan dan bertahan setelah muat ulang', async () => {
  for (const n of [1, 5, 10, 15, 20, 30, 50, 100, 144]) {
    await daily.fill('');
    await daily.pressSequentially(String(n));
    await daily.press(n % 2 ? 'Tab' : 'Enter');
    await page.waitForTimeout(150);
    equal((await auto()).postsPerDay, n, `target ${n}`);
    await page.reload();
    equal(await daily.inputValue(), String(n), `target ${n} setelah muat ulang`);
  }
});

await s.test('TEST-07b', 'Isian salah ditolak, nilai lama tetap', async () => {
  for (const bad of ['', '-3', '2.5', '0', '145', '999']) {
    await daily.fill(bad);
    await daily.press('Tab');
    await page.waitForTimeout(120);
    equal((await auto()).postsPerDay, 144, `target setelah mengisi "${bad}"`);
    await page.getByText(/Masukkan 1–144/).waitFor();
  }
  await page.reload();
});

await s.test('TEST-07c', '09:00–19:00, jeda 10, target 20, jeda Facebook 3 menit', async () => {
  const { settings } = await app.storage('settings');
  await app.setStorage({ settings: { ...settings, minGapMinutes: 10, autopilot: { ...settings.autopilot, windowStart: '09:00', windowEnd: '19:00', postsPerDay: 20, facebookOffsetMinutes: 3, bestTimes: false, platforms: { ...settings.autopilot.platforms, threads: true, facebook: true, fbgroup: false } } } });
  await page.reload();
  const text = await main.locator('#daily-capacity').innerText();
  await main.getByRole('button', { name: 'Pratinjau jadwal harian' }).click();
  const region = page.getByRole('region', { name: 'Pratinjau jadwal harian' });
  await region.waitFor();
  const slots = await region.locator('li').allInnerTexts();
  const mins = (p) => slots.filter((x) => x.includes(p)).map((x) => { const [h, m] = x.match(/(\d\d):(\d\d)/).slice(1).map(Number); return h * 60 + m; }).sort((a, b) => a - b);
  for (const p of ['Threads', 'Facebook']) {
    const t = mins(p);
    equal(t.length, 20, `slot ${p}`);
    ok(t.every((x, i) => !i || x - t[i - 1] >= 10), `jeda ${p} kurang dari 10 menit: ${t}`);
    ok(t[0] >= 540 && t.at(-1) <= 1140, `slot ${p} di luar jam aktif: ${t[0]}–${t.at(-1)}`);
  }
  await shot(page, 'test07-jadwal');
  return `${slots.length} slot. ${text.split('\n')[0]}`;
});

const home = (await app.storage('settings')).settings.homeProjectId;
const brands = await rows(page, 'brands');
await put(page, 'brands', [{ ...brands[0], id: 'uji-2', name: 'Project Dua', active: 0 }]);
await put(page, 'accounts', [{ id: 'ak1', brandId: home, platform: 'threads', name: 'sama', profileUrl: 'https://www.threads.com/@akun_uji' }, { id: 'ak2', brandId: 'uji-2', platform: 'threads', name: 'sama', profileUrl: 'https://www.threads.com/@akun_uji' }]);
const set = async (fn) => { const { settings } = await app.storage('settings'); await app.setStorage({ settings: fn(settings) }); };
const slots = async (id) => (await rows(page, 'queue')).filter((q) => q.kind === 'slot' && q.brandId === id);

await s.test('TEST-12a', 'Akun bersama diperingatkan sebelum automation dijalankan', async () => {
  await set((x) => ({ ...x, autopilot: { ...x.autopilot, enabled: true, paused: false, postsPerDay: 4, platforms: { threads: true, facebook: false, fbgroup: false }, windowStart: '00:00', windowEnd: '23:59', reviewWindowMinutes: 240 }, projects: { ...x.projects, 'uji-2': { timezone: x.timezone, autopilot: { postsPerDay: 3, platforms: { threads: true, facebook: false, fbgroup: false }, windowStart: '00:00', windowEnd: '23:59', reviewWindowMinutes: 240 } } } }));
  await page.goto(app.url('automation'));
  await page.getByRole('button', { name: 'Aktifkan Project Dua' }).click();
  const d = page.getByRole('dialog');
  ok(/Project Dua/.test(await d.innerText()), 'dialog konflik tidak menyebut project');
  await shot(page, 'test12-konflik-akun');
  await d.getByRole('button', { name: 'Tetap jalankan' }).click();
  await page.waitForTimeout(2500);
});

await s.test('TEST-12b', 'Slot dibuat per project dan tidak berubah saat project diganti', async () => {
  const key = (l) => l.map((q) => `${q.slotKey}@${q.runAt}`).sort();
  const [a, b] = [key(await slots(home)), key(await slots('uji-2'))];
  ok(a.length > 0 && b.length > 0, `tidak ada slot: ${a.length}/${b.length}. ${JSON.stringify([(await rows(page, 'logs')).slice(-6).map((l) => l.message), (await rows(page, 'queue')).map((q) => [q.kind, q.brandId, q.slotKey]).slice(0, 5), (await app.storage('settings')).settings.autopilot, Object.keys(await app.storage(null))])}`);
  await page.reload(); // proyek uji ditulis langsung ke database
  const menu = page.getByLabel('Project aktif');
  await menu.locator('option[value="uji-2"]').waitFor({ state: 'attached' });
  ok((await menu.locator('option').allInnerTexts()).includes('Project Dua'), `pilihan: ${await menu.locator('option').allInnerTexts()}`);
  await menu.selectOption('uji-2');
  await page.waitForTimeout(1500);
  equal([key(await slots(home)), key(await slots('uji-2'))], [a, b], 'slot setelah ganti project');
  return `${a.length} slot project awal, ${b.length} slot Project Dua`;
});

await s.test('TEST-12c', 'Jeda satu project tidak menyentuh project lain; berhenti darurat bertahan', async () => {
  await page.getByRole('button', { name: 'Jeda Project Dua' }).click();
  await page.waitForTimeout(2000);
  const { settings } = await app.storage('settings');
  equal([settings.projects['uji-2'].autopilot.paused, settings.autopilot.paused], [true, false], 'status jeda');
  await page.getByRole('button', { name: 'Berhenti darurat' }).click();
  await page.waitForTimeout(800);
  await page.reload();
  await page.getByRole('button', { name: 'Lanjutkan otomatisasi' }).first().waitFor();
  equal((await app.storage('settings')).settings.automation.pausedAll, true, 'berhenti darurat');
  await shot(page, 'test12-automation-manager');
});

await s.test('TEST-13a', 'Service worker dihentikan paksa: antrean tetap, tidak berganda', async () => {
  const before = (await rows(page, 'queue')).map((q) => q.id).sort();
  const cdp = await app.context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.waitForTimeout(1000);
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'tick' }));
  await page.waitForTimeout(2500);
  equal((await rows(page, 'queue')).map((q) => q.id).sort(), before, 'antrean');
  const alarms = await page.evaluate(() => chrome.alarms.getAll());
  ok(alarms.length > 0, 'alarm penjadwal hilang');
});

await s.test('TEST-13b', 'Project diarsipkan: slotnya tidak dijalankan', async () => {
  await page.goto(app.url('projects'));
  const card = page.locator('article[aria-label="Project Dua"]');
  await card.getByRole('button', { name: 'Arsipkan', exact: true }).click();
  const d = page.getByRole('dialog');
  if (await d.waitFor({ timeout: 1500 }).then(() => true, () => false)) await d.getByRole('button', { name: /Arsipkan/ }).click();
  await page.waitForTimeout(1500);
  ok((await rows(page, 'brands')).find((x) => x.id === 'uji-2')?.archivedAt, 'project tidak diarsipkan');
  equal((await slots('uji-2')).length, 0, 'slot project arsip');
});

await s.test('CONSOLE', 'Tidak ada kesalahan di console', async () => { equal(app.errors.filter((e) => !/ERR_|favicon|chrome-error/.test(e)), [], 'kesalahan console'); });
await s.test('TANPA-PUBLIKASI', 'Tidak ada postingan yang terbit selama uji', async () => {
  equal((await rows(page, 'posts')).filter((p) => p.status === 'published' && p.id !== 'lama-100').length, 0, 'terbit');
});
s.finish({ browser: `${process.env.BROWSER === 'chrome' ? 'Google Chrome' : 'Chromium'} ${app.version}` });
await app.close({ keep: true });
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
