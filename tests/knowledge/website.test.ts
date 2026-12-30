// @vitest-environment jsdom
import {
  applyChanges, clearImport, getImport, importedLessons, knownSources, recordSync, retryFailed, runImport, startImport, syncChanges,
} from '@/services/knowledge/importJob';
import { isPrivateHost } from '@/services/knowledge/net';
import { approveKnowledge, knowledgeHistory } from '@/services/knowledge/store';
import { discoverPages, fetchPage, parsePage, parseRobots, parseSitemap, parseUrls, requestAccess } from '@/services/knowledge/website';
import { importWebsite } from '@/services/whatsapp/training';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';

type Page = { body?: string; type?: string; status?: number; redirect?: boolean; headers?: Record<string, string> };
let site: Record<string, Page | string>;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
  const p = site[url];
  if (p === undefined) return new Response('', { status: 404 });
  const page: Page = typeof p === 'string' ? { body: p } : p;
  if (page.redirect) return { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() } as Response;
  return new Response(page.body ?? '', { status: page.status ?? 200, headers: { 'content-type': page.type ?? 'text/html; charset=utf-8', ...page.headers } });
});
type Ask = (p: { origins: string[] }) => Promise<boolean>;
const permissions = { request: vi.fn<Ask>(async () => true), contains: vi.fn<Ask>(async () => true) };
const long = (s: string) => `${s} `.repeat(Math.ceil(250 / s.length));
const html = (title: string, text: string) => `<main><h1>${title}</h1><p>${text}</p></main>`;

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  site = {};
  fetchMock.mockClear();
  permissions.request.mockReset().mockResolvedValue(true);
  permissions.contains.mockReset().mockResolvedValue(true);
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(chrome, { permissions });
  await db.brands.add({ ...CUCIQU_SEED, id: 'A', createdAt: 0, updatedAt: 0 });
});
afterEach(() => vi.unstubAllGlobals());

test('addresses: https by default, only http(s), no credentials', () => {
  expect(parseUrls('laundry.id\nhttp://a.com/x#y\nlaundry.id\nlocalhost:3000')).toEqual({ urls: ['https://laundry.id/', 'http://a.com/x', 'https://localhost:3000/'], invalid: [] });
  expect(parseUrls('javascript://x ftp://a.com kontak https://u:p@a.com').invalid).toHaveLength(4);
});

test('private addresses', () => {
  for (const h of ['localhost', '127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '[::1]', '[fd00::1]', 'printer.local', 'router']) expect(isPrivateHost(h)).toBe(true);
  for (const h of ['cuciqu.com', '8.8.8.8', '172.32.0.1', '[2606:4700::1]']) expect(isPrivateHost(h)).toBe(false);
});

test('permission is asked for the exact site, first thing in the click', async () => {
  void requestAccess(['https://laundry.id/harga', 'https://app.laundry.id/']);
  expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://laundry.id/*', 'https://www.laundry.id/*', 'https://app.laundry.id/*'] });
  permissions.request.mockResolvedValue(false);
  await expect(importWebsite('https://laundry.id/')).rejects.toThrow('permission');
  expect(fetchMock).not.toHaveBeenCalled();
});

describe('reading one page', () => {
  const read = (url: string, typed = [new URL(url).host]) => fetchPage(url, { accept: /text\/html/, typed });
  test('sends no cookies or referrer and never follows a redirect blindly', async () => {
    site['https://a.com/x'] = { redirect: true };
    site['https://a.com/x/'] = 'isi';
    expect(await read('https://a.com/x')).toBe('isi');
    expect(fetchMock.mock.calls.every(([, init]) => init?.credentials === 'omit' && init.redirect === 'manual' && init.referrerPolicy === 'no-referrer')).toBe(true);
    site['https://b.com/'] = { redirect: true };
    await expect(read('https://b.com/')).rejects.toThrow('redirect');
    expect(fetchMock.mock.calls.every(([url]) => /^https:\/\/(www\.)?[ab]\.com\//.test(url))).toBe(true);
  });
  test('www is only tried with permission', async () => {
    site['https://a.com/'] = { redirect: true };
    site['https://www.a.com/'] = 'www';
    expect(await read('https://a.com/')).toBe('www');
    permissions.contains.mockImplementation(async ({ origins }) => origins[0] === 'https://a.com/*');
    await expect(read('https://a.com/')).rejects.toThrow('redirect');
  });
  test('type, size, status and private limits', async () => {
    site['https://a.com/pdf'] = { type: 'application/pdf' };
    site['https://a.com/big'] = 'x'.repeat(2_000_001);
    site['http://192.168.1.5/'] = 'router';
    await expect(read('https://a.com/pdf')).rejects.toThrow('type');
    await expect(read('https://a.com/big')).rejects.toThrow('size');
    await expect(read('https://a.com/none')).rejects.toThrow('status-404');
    await expect(read('http://192.168.1.5/', ['a.com'])).rejects.toThrow('private');
    expect(await read('http://192.168.1.5/')).toBe('router');
  });
});

test('robots.txt: group for everyone, longest rule wins, wildcards', () => {
  const r = parseRobots('User-agent: Other\nDisallow: /\n\nUser-agent: X\nUser-agent: *\nDisallow: /admin # private\nAllow: /admin/help\nDisallow: /*.php$\nDisallow:\nCrawl-delay: 2\nSitemap: https://a.com/s.xml');
  expect(['/', '/admin/x', '/admin/help', '/a.php', '/a.php?x'].map((p) => r.allows(`https://a.com${p}`))).toEqual([true, false, true, false, true]);
  expect(r).toMatchObject({ delayMs: 2000, sitemaps: ['https://a.com/s.xml'] });
});

const urlset = (...urls: string[]) => ({ type: 'application/xml', body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>` });

describe('finding pages', () => {
  test('sitemap index, same site only, robots and files left out', async () => {
    site['https://a.com/robots.txt'] = { type: 'text/plain', body: 'User-agent: *\nDisallow: /secret\nSitemap: https://a.com/index.xml' };
    site['https://a.com/index.xml'] = { type: 'text/xml', body: '<sitemapindex><sitemap><loc>https://a.com/one.xml</loc></sitemap><sitemap><loc>https://evil.com/two.xml</loc></sitemap></sitemapindex>' };
    site['https://a.com/one.xml'] = urlset('https://a.com/harga', 'https://www.a.com/fitur', 'https://evil.com/x', 'https://a.com/secret/1', 'https://a.com/logo.png');
    expect(await discoverPages('https://a.com/')).toEqual({ urls: ['https://a.com/harga', 'https://www.a.com/fitur'], from: 'sitemap', truncated: false });
    expect(fetchMock.mock.calls.some(([u]) => u.includes('evil.com'))).toBe(false);
  });
  test('at most 200 pages; links of the page when there is no sitemap', async () => {
    site['https://a.com/sitemap.xml'] = urlset(...Array.from({ length: 250 }, (_, i) => `https://a.com/${i}`));
    const many = await discoverPages('https://a.com/');
    expect(many.urls).toHaveLength(200);
    expect(many.truncated).toBe(true);
    site = { 'https://a.com/': '<a href="/harga">x</a><a href="https://evil.com/">y</a><a href="mailto:a@a.com">z</a><a href="javascript:alert(1)">j</a>' };
    expect(await discoverPages('https://a.com/')).toEqual({ urls: ['https://a.com/', 'https://a.com/harga'], from: 'links', truncated: false });
  });
  test('parseSitemap survives broken XML', () => expect(parseSitemap('<urlset><url>')).toEqual({ pages: [], sitemaps: [] }));
});

describe('page text', () => {
  test('FAQ from structured data and details, plain containers, no scripts', () => {
    const page = parsePage(`<html><head><title>Toko</title><script type="application/ld+json">{"@graph":[{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Ada aplikasi?","acceptedAnswer":{"text":"<p>Ada, <b>Android</b>.</p><script>x()<\\/script>"}}]}]}</script></head>
      <body><nav>Menu</nav><main><div>Selamat datang<br>di toko</div><h2>Harga</h2><div><span>Rp99</span><span>.000</span><span>/bulan</span></div>
      <details><summary>Ada aplikasi?</summary>Ada</details><details><summary><i>Unduh</i> Ada aplikasi?</summary>Ada, Android.</details><details><summary>Bisa antar?</summary><div>Bisa, gratis.</div></details><script>alert(1)</script></main></body></html>`, 'https://www.toko.id/');
    expect(page.lessons.map((l) => [l.sourceType, l.title, l.content])).toEqual([
      ['faq', 'toko.id · Ada aplikasi?', 'Ada, Android.'], ['faq', 'toko.id · Bisa antar?', 'Bisa, gratis.'],
      ['website', 'toko.id · Toko', 'Selamat datang di toko'], ['website', 'toko.id · Harga', 'Rp99.000/bulan'],
    ]);
    expect(page.lessons[0].sourceUrl).toBe('https://www.toko.id/');
  });
  test('a JavaScript page is reported as thin', () => expect(parsePage('<div id="root"></div><script src="a.js"></script>', 'https://a.com/')).toMatchObject({ thin: true, lessons: [] }));
});

describe('import job', () => {
  const urls = ['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/no'];
  beforeEach(() => {
    for (const n of [1, 2, 3]) site[`https://a.com/${n}`] = html(`Judul ${n}`, long(`isi ${n}`));
    site['https://a.com/robots.txt'] = { type: 'text/plain', body: 'User-agent: *\nDisallow: /no' };
  });
  test('stops, survives and continues where it was, without reading a page twice', async () => {
    await startImport('A', urls);
    const stop = new AbortController();
    await runImport('A', { delayMs: 0, signal: stop.signal, onProgress: (j) => { if (j.pages[1].status === 'done') stop.abort(); } });
    expect((await getImport('A'))?.pages.map((p) => p.status)).toEqual(['done', 'done', 'pending', 'pending']);
    expect(await importedLessons('A')).toHaveLength(2);
    const job = await runImport('A', { delayMs: 0 });
    expect(job?.pages.map((p) => [p.status, p.error])).toEqual([['done', undefined], ['done', undefined], ['done', undefined], ['error', 'robots']]);
    expect(fetchMock.mock.calls.filter(([u]) => u === 'https://a.com/1')).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([u]) => u === 'https://a.com/no')).toBe(false);
    expect(await db.knowledge.count()).toBe(0);
    await clearImport('A');
    expect(Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith('knowledgeImport'))).toEqual([]);
  });
  test('failed pages can be tried again; empty pages are reported', async () => {
    site['https://a.com/2'] = { status: 503 };
    site['https://a.com/3'] = '<div id="app"></div>';
    await startImport('A', urls.slice(0, 3));
    expect((await runImport('A', { delayMs: 0 }))?.pages.map((p) => p.error ?? p.status)).toEqual(['done', 'status-503', 'thin']);
    site['https://a.com/2'] = html('Judul 2', long('isi 2'));
    await retryFailed('A');
    expect((await runImport('A', { delayMs: 0 }))?.pages[1].status).toBe('done');
  });
});

test('sync shows added, changed and removed text and applies only what is approved', async () => {
  const url = 'https://a.com/';
  const section = (title: string, text: string) => `<h2>${title}</h2><p>${text}</p>`;
  const old = [section('Harga', long('Harga Rp99.000')), section('Lama', long('segera dihapus')), section('Tetap', long('tidak berubah'))].join('');
  await approveKnowledge('A', parsePage(old, url).lessons);
  await recordSync('A', [url], 5);
  expect(await knownSources('A')).toEqual([{ url, items: 3, syncedAt: 5 }]);

  site[url] = [section('Harga', long('Harga Rp120.000')), section('Baru', long('cabang kedua')), section('Tetap', long('tidak berubah'))].join('');
  await startImport('A', [url], { kind: 'sync' });
  await runImport('A', { delayMs: 0 });
  const changes = await syncChanges('A');
  expect(changes.map((c) => [c.kind, c.title]).sort()).toEqual([['added', 'a.com · Baru'], ['changed', 'a.com · Harga'], ['removed', 'a.com · Lama']]);
  expect(changes.find((c) => c.kind === 'changed')).toMatchObject({ old: expect.stringContaining('99.000'), next: { content: expect.stringContaining('120.000') } });

  await applyChanges('A', changes.filter((c) => c.kind !== 'added'));
  const rows = await db.knowledge.toArray();
  expect(rows).toHaveLength(3);
  const price = rows.find((k) => k.title.endsWith('Harga'))!;
  expect(price.content).toContain('120.000');
  expect((await knowledgeHistory('A', price.id))[0].content).toContain('99.000');
  expect(rows.find((k) => k.title.endsWith('Lama'))?.approvalStatus).toBe('rejected');
  expect((await syncChanges('A')).map((c) => c.kind)).toEqual(['added']);

  site[url] = { status: 500 };
  await startImport('A', [url], { kind: 'sync' });
  await runImport('A', { delayMs: 0 });
  expect(await syncChanges('A')).toEqual([]); // a broken website removes nothing
});
