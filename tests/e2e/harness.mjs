// Memuat extension hasil build (dist) di Chromium dengan profil pengujian sementara. Tidak menyentuh profil Chrome Anda.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const SHOTS = path.join(ROOT, 'docs/qa/screenshots');
export const OLLAMA = 'http://localhost:11434';

/** Chrome bermerek tidak lagi menerima --load-extension, jadi dipakai Chromium / Chrome for Testing. */
function browserPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const base = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : path.join(homedir(), '.cache/ms-playwright');
  for (const dir of readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
    for (const exe of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux64/chrome', 'chrome-linux/chrome'])
      if (existsSync(path.join(base, dir, exe))) return path.join(base, dir, exe);
  }
  throw new Error('Chromium tidak ditemukan. Jalankan: npx playwright-core install chromium');
}

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);

/** Google Chrome asli: extension dipasang lewat pipa DevTools (Extensions.loadUnpacked), lalu Playwright menyambung ke port-nya. */
async function googleChrome(dir, ext, headless) {
  const child = spawn(CHROME, [`--user-data-dir=${dir}`, '--remote-debugging-pipe', '--remote-debugging-port=0', '--enable-unsafe-extension-debugging', OFFLINE, '--auto-select-tab-capture-source-by-title=Simulasi WhatsApp', '--no-first-run', '--no-default-browser-check', '--lang=id-ID', '--window-size=1366,900', ...(headless ? ['--headless=new', '--screen-info={1600x900}'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  await new Promise((ok, no) => {
    let buf = '';
    const t = setTimeout(() => no(new Error('Chrome tidak memuat extension')), 20_000);
    child.stdio[4].on('data', (d) => {
      buf += d;
      if (!buf.includes('\0')) return;
      clearTimeout(t);
      const m = JSON.parse(buf.slice(0, buf.indexOf('\0')));
      if (m.error) no(new Error(m.error.message));
      else ok(m.result);
    });
    child.stdio[3].write(`${JSON.stringify({ id: 1, method: 'Extensions.loadUnpacked', params: { path: ext } })}\0`);
  });
  const port = readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const exited = new Promise((r) => child.on('exit', r));
  return { context: browser.contexts()[0], version: browser.version(), stop: async () => { child.stdio[3].write(`${JSON.stringify({ id: 9, method: 'Browser.close' })}\0`); await exited; } };
}

/** Situs media sosial dialihkan ke alamat mati di tingkat DNS, jadi tab yang dibuka extension sendiri pun tidak sampai ke sana. */
const OFFLINE = `--host-resolver-rules=${['threads.com', 'threads.net', 'facebook.com', 'instagram.com', 'web.whatsapp.com'].flatMap((h) => [h, `*.${h}`]).map((h) => `MAP ${h} 127.0.0.1:9`).join(',')}`;

/** Dialog izin website milik Chrome tidak bisa diklik otomatis. `grant` menguji salinan build yang izinnya sudah diberikan; kode tetap sama. */
function granted(ext) {
  const copy = mkdtempSync(path.join(tmpdir(), 'socialpilot-dist-'));
  cpSync(ext, copy, { recursive: true });
  const file = path.join(copy, 'manifest.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  m.host_permissions = [...new Set([...m.host_permissions, ...m.optional_host_permissions])];
  writeFileSync(file, JSON.stringify(m));
  return copy;
}

export async function launch({ profile, headless = process.env.HEADED !== '1', dist = 'dist', grant = false } = {}) {
  const source = path.resolve(ROOT, process.env.DIST ?? dist);
  const ext = grant ? granted(source) : source;
  const dir = profile ?? mkdtempSync(path.join(tmpdir(), 'socialpilot-e2e-'));
  const real = process.env.BROWSER === 'chrome' ? await googleChrome(dir, ext, headless) : null;
  const context = real?.context ?? await chromium.launchPersistentContext(dir, {
    executablePath: browserPath(), headless: false, viewport: { width: 1366, height: 768 }, locale: 'id-ID', timezoneId: 'Asia/Jakarta',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, OFFLINE, '--auto-select-tab-capture-source-by-title=Simulasi WhatsApp', '--no-first-run', ...(headless ? ['--headless=new'] : [])],
  });
  // Pengaman: halaman media sosial dan WhatsApp asli tidak pernah dibuka selama uji. Tes yang butuh memasang fixture sendiri.
  await context.route(/^https:\/\/([\w-]+\.)*(threads\.(net|com)|facebook\.com|instagram\.com|web\.whatsapp\.com)\//, (r) => r.abort());
  // Chrome punya service worker bawaan sendiri: ambil yang berasal dari build kita.
  const ours = (w) => /service-worker-loader\.js$/.test(w.url());
  // Profil lama yang dibuka lagi tidak selalu menyalakan worker: buka dasbor sekali untuk membangunkannya.
  const wake = async () => {
    const page = await context.newPage();
    const started = context.waitForEvent('serviceworker', { predicate: ours, timeout: 15_000 });
    await page.goto('chrome-extension://mdjihdkmmmghahnaknndeohgkelicoee/src/dashboard/index.html');
    const w = await started.catch(() => context.serviceWorkers().find(ours));
    await page.close();
    if (!w) throw new Error('Service worker extension tidak menyala');
    return w;
  };
  const sw = context.serviceWorkers().find(ours) ?? (await context.waitForEvent('serviceworker', { predicate: ours, timeout: 6_000 }).catch(wake));
  const worker = () => context.serviceWorkers().filter(ours).at(-1) ?? sw; // setelah extension dimuat ulang, worker-nya baru
  const id = new URL(sw.url()).host;
  const errors = [];
  const watch = (page) => {
    page.on('pageerror', (e) => errors.push(`pageerror ${page.url()}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console ${page.url()}: ${m.text()}`); });
  };
  context.on('page', watch);
  context.pages().forEach(watch);
  const url = (hash = 'dashboard') => `chrome-extension://${id}/src/dashboard/index.html#/${hash}`;
  return {
    context, sw, id, dir, errors, url,
    version: real?.version ?? context.browser()?.version() ?? (await sw.evaluate(() => navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1])),
    async open(hash) {
      const page = await context.newPage();
      if (real) await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(url(hash));
      return page;
    },
    storage: (key) => worker().evaluate((k) => chrome.storage.local.get(k), key),
    setStorage: (value) => worker().evaluate((v) => chrome.storage.local.set(v), value),
    async close({ keep = false } = {}) {
      await (real ? real.stop() : context.close());
      if (grant) rmSync(ext, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      if (!keep && !profile) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

/** Baca/tulis IndexedDB extension dari halaman dasbor. */
export const rows = (page, table, dbName = 'socialpilot') => page.evaluate(([t, n]) => new Promise((ok, no) => {
  const r = indexedDB.open(n);
  r.onerror = () => no(r.error);
  r.onsuccess = () => {
    const q = r.result.transaction(t).objectStore(t).getAll();
    q.onsuccess = () => { r.result.close(); ok(q.result.map((x) => ({ ...x, blob: undefined }))); };
    q.onerror = () => no(q.error);
  };
}), [table, dbName]);

export const put = (page, table, items, dbName = 'socialpilot') => page.evaluate(([t, list, n]) => new Promise((ok, no) => {
  const r = indexedDB.open(n);
  r.onerror = () => no(r.error);
  r.onsuccess = () => {
    const tx = r.result.transaction(t, 'readwrite');
    for (const x of list) tx.objectStore(t).put(x);
    tx.oncomplete = () => { r.result.close(); ok(true); };
    tx.onerror = () => no(tx.error);
  };
}), [table, items, dbName]);

export async function shot(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

/** Elemen yang keluar dari lebar layar (di luar wadah yang memang bisa digulir). */
export const overflow = (page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const out = [];
  if (document.documentElement.scrollWidth > w + 1) out.push(`halaman ${document.documentElement.scrollWidth}px > ${w}px`);
  for (const el of document.querySelectorAll('main *')) {
    const b = el.getBoundingClientRect();
    if (!b.width || b.right <= w + 1) continue;
    let p = el.parentElement;
    while (p && !/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) p = p.parentElement;
    if (!p || p === document.body || p === document.documentElement) out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}" kanan=${Math.round(b.right)}`);
  }
  return out.slice(0, 6);
});
