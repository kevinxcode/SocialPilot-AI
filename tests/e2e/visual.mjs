// TEST 15: semua halaman pada 7 ukuran, 5 tingkat zoom, terang dan gelap. Mencari luapan, teks kecil, kontras rendah, dan kesalahan.
import { launch, overflow, put, rows, shot } from './harness.mjs';
import { equal, suite } from './lib.mjs';

const PAGES = ['dashboard', 'activity', 'notifications', 'studio', 'research', 'ideas', 'calendar', 'scheduled', 'media', 'autopilot', 'agents', 'automation', 'whatsapp', 'wa-customers', 'wa-leads', 'wa-settings', 'training', 'projects', 'products', 'brand', 'personality', 'analytics', 'accounts', 'groups', 'topics', 'instagram', 'providers', 'models', 'cloud', 'settings', 'onboarding'];
const SIZES = [[1920, 1080], [1600, 900], [1366, 768], [1280, 720], [1024, 768], [768, 1024], [390, 844]];
const app = await launch({ grant: true });
await app.setStorage({ cloudGateSkipped: true });
const s = suite('visual');
const page = await app.open('dashboard');
await page.locator('main').waitFor();
await page.waitForTimeout(1500);
// Isi contoh supaya halaman tidak kosong (hanya di profil uji).
const [b] = await rows(page, 'brands');
const now = Date.now();
await put(page, 'products', [1, 2, 3].map((i) => ({ id: `p${i}`, brandId: b.id, name: `Produk uji dengan nama cukup panjang ${i}`, type: 'saas', active: true, priority: i, weight: i, pricing: 'Rp100.000 per bulan', features: 'Laporan', createdAt: now, updatedAt: now })));
await put(page, 'posts', Array.from({ length: 14 }, (_, i) => ({ id: `v${i}`, brandId: b.id, platform: ['threads', 'facebook', 'instagram'][i % 3], accountId: '', text: `Contoh postingan uji ${i}. Kadang yang bikin uang kas cepat habis justru pengeluaran kecil yang tidak pernah dicatat.`, mediaIds: [], status: ['draft', 'scheduled', 'published', 'failed'][i % 4], scheduledAt: now + i * 36e5, ...(i % 4 === 2 ? { publishedAt: now - i * 36e5 } : {}), ...(i % 4 === 3 ? { error: 'Contoh kesalahan uji' } : {}), fingerprint: `v${i}`, source: 'manual', attempts: 0, createdAt: now, updatedAt: now })));
await put(page, 'knowledge', Array.from({ length: 30 }, (_, i) => ({ id: `kv${i}`, brandId: b.id, title: `Materi uji ${i}`, content: 'Isi materi uji untuk memeriksa tampilan.', type: 'note', sourceType: 'manual', approvalStatus: 'approved', createdAt: now, updatedAt: now })));

await page.reload();
await page.waitForTimeout(1500);

const theme = async (t) => { const { settings } = await app.storage('settings'); await app.setStorage({ settings: { ...settings, theme: t } }); await page.waitForTimeout(200); };
const visit = async (name) => { await page.evaluate((h) => { location.hash = h; }, `#/${name}`); await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 5000 }).catch(() => undefined); await page.waitForTimeout(170); };

/** Teks < 12px dan kontras < 4,5 (atau 3 untuk teks besar). */
const readable = () => page.evaluate(() => {
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const parse = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return [m[0], m[1], m[2], m[3] ?? 1]; };
  const over = (a, u) => [0, 1, 2].map((i) => a[i] * a[3] + u[i] * (1 - a[3]));
  const back = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] === 1) break; } let u = [255, 255, 255]; for (const c of stack.reverse()) u = over(c, u); return u; };
  const out = new Set();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement; const text = walk.currentNode.textContent.trim();
    if (!text || !el || el.closest('[aria-hidden="true"], :disabled, option, .sr-only, [aria-disabled="true"]')) continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const st = getComputedStyle(el); const size = parseFloat(st.fontSize);
    if (size < 12) out.add(`kecil ${size}px "${text.slice(0, 25)}"`);
    const bg = back(el); const fg = over(parse(st.color), bg);
    const [x, y] = [lum(fg), lum(bg)].sort((a, c) => c - a); const ratio = (x + 0.05) / (y + 0.05);
    if (ratio < (size >= 24 || (size >= 18.6 && Number(st.fontWeight) >= 700) ? 3 : 4.5)) out.add(`kontras ${ratio.toFixed(1)} "${text.slice(0, 25)}"`);
  }
  return [...out].slice(0, 5);
});

for (const [w, h] of SIZES) {
  await s.test(`TEST-15-${w}x${h}`, `${PAGES.length} halaman tanpa luapan`, async () => {
    await page.setViewportSize({ width: w, height: h });
    await theme(w === 1600 || w === 1024 ? 'dark' : 'light');
    const bad = [];
    for (const p of PAGES) {
      await visit(p);
      const o = await overflow(page);
      if (o.length) bad.push(`${p}: ${o.slice(0, 2).join('; ')}`);
      if (w === 1920 || w === 390) await shot(page, `visual-${w}-${p}`);
    }
    equal(bad, [], 'luapan');
  });
}
await page.setViewportSize({ width: 1366, height: 768 });
for (const t of ['light', 'dark']) {
  await s.test(`TEST-15-BACA-${t}`, `Kontras dan ukuran huruf, tema ${t}`, async () => {
    await theme(t);
    const bad = [];
    for (const p of PAGES) { await visit(p); const r = await readable(); if (r.length) bad.push(`${p}: ${r.join('; ')}`); if (t === 'dark') await shot(page, `visual-dark-${p}`); }
    equal(bad, [], 'sulit dibaca');
  });
}
await s.test('TEST-15-ZOOM', 'Zoom 80–125% pada 1366×768', async () => {
  const bad = [];
  for (const z of [0.8, 0.9, 1.1, 1.25]) { // zoom browser = lebar CSS lebih kecil/besar
    await page.setViewportSize({ width: Math.round(1366 / z), height: Math.round(768 / z) });
    for (const p of PAGES) { await visit(p); const o = await overflow(page); if (o.length) bad.push(`${z} ${p}: ${o[0]}`); }
  }
  equal(bad, [], 'luapan');
});
await s.test('CONSOLE', 'Tidak ada kesalahan di console', async () => { equal([...new Set(app.errors.filter((e) => !/ERR_|favicon|chrome-error/.test(e)))].slice(0, 8), [], 'kesalahan console'); });
s.finish({ browser: `${process.env.BROWSER === 'chrome' ? 'Google Chrome' : 'Chromium'} ${app.version}` });
await app.close();
