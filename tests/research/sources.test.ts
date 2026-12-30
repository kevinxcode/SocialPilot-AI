import { ESTIMATE_NOTE, upcomingEvents } from '@/services/research/calendar';
import { fetchText, htmlToPlain, parseFeed, publicUrl } from '@/services/research/fetchText';
import { getSearchApi, saveSearchApi, searchWeb } from '@/services/research/searchApi';
import { redact } from '@/services/research/sources';

const at = (d: string) => Date.parse(`${d}T09:00:00+07:00`);
const titles = (d: string) => upcomingEvents(at(d)).map((e) => e.title.id);

test('calendar: seasons and Ramadan estimates, also across the new year', () => {
  expect(titles('2026-12-23')).toEqual(['Musim hujan', 'Akhir tahun']);
  expect(titles('2027-01-20')).toContain('Ramadan');
  expect(titles('2026-08-10')).toContain('Hari Kemerdekaan RI (17 Agustus)');
  expect(titles('2030-12-28')).toContain('Ramadan');
  const lunar = [2026, 2027, 2028, 2029, 2030].flatMap((y) => upcomingEvents(at(`${y}-01-01`), 120)).filter((e) => /Ramadan|Lebaran/.test(e.title.id));
  expect(new Set(lunar.map((e) => e.start.slice(0, 4))).size).toBe(5);
  expect(lunar.every((e) => e.estimated && e.note === ESTIMATE_NOTE)).toBe(true);
});

test('Google Trends RSS and Atom are parsed without a DOM', () => {
  const rss = `<?xml version="1.0"?><rss xmlns:ht="x"><channel><title>Daily</title><item><title>harga kue &amp; roti</title><ht:approx_traffic>500+</ht:approx_traffic><description/><link>https://trends.google.com/x</link><pubDate>Tue, 22 Dec 2026 10:00:00 +0700</pubDate><ht:news_item><ht:news_item_title><![CDATA[Harga <b>tepung</b> naik]]></ht:news_item_title><ht:news_item_url>https://news.example.com/a</ht:news_item_url></ht:news_item></item></channel></rss>`;
  expect(parseFeed(rss)).toEqual([{ title: 'harga kue & roti', url: 'https://news.example.com/a', excerpt: 'Harga tepung naik', publishedAt: Date.parse('2026-12-22T03:00:00Z'), traffic: '500+' }]);
  const atom = '<feed><entry><title>Judul</title><link href="javascript:alert(1)"/><summary>&lt;p&gt;Isi&lt;/p&gt;</summary></entry></feed>';
  expect(parseFeed(atom)?.[0]).toMatchObject({ title: 'Judul', url: undefined, excerpt: 'Isi' });
  expect(parseFeed('<html><body>hai</body></html>')).toBeUndefined();
});

test('page text drops scripts and tags', () => {
  expect(htmlToPlain('<head><title>x</title></head><p>Satu&nbsp;dua</p><script>jahat()</script>')).toBe('Satu dua');
});

test('only public web addresses are accepted', () => {
  expect(publicUrl('https://contoh.com/feed')?.hostname).toBe('contoh.com');
  for (const bad of ['http://localhost:3000', 'http://192.168.1.1', 'http://127.0.0.1', 'file:///etc', 'http://[::1]/', 'https://u:p@contoh.com', 'abc']) expect(publicUrl(bad)).toBeUndefined();
});

test('fetchText omits credentials, limits size and refuses binary files', async () => {
  const f = vi.fn(async () => new Response('halo', { headers: { 'content-type': 'text/plain' } }));
  expect(await fetchText('https://a.com', { fetch: f as never })).toBe('halo');
  expect((f.mock.calls[0] as unknown[])[1]).toMatchObject({ credentials: 'omit' });
  await expect(fetchText('https://a.com', { fetch: (async () => new Response('x'.repeat(1_600_000))) as never })).rejects.toThrow('too large');
  await expect(fetchText('https://a.com', { fetch: (async () => new Response('x', { headers: { 'content-type': 'image/png' } })) as never })).rejects.toThrow('not text');
});

test('search API: https only, key in the header, never in errors', async () => {
  await expect(saveSearchApi({ provider: 'brave', endpoint: 'http://a.com', key: 'k' })).rejects.toThrow('endpoint');
  await saveSearchApi({ provider: 'serpapi', endpoint: 'https://serpapi.com/search.json', key: 'kunci-uji' });
  const api = (await getSearchApi())!;
  const error = await searchWeb(api, 'kue', { fetch: (async () => { throw new Error('gagal https://serpapi.com?api_key=kunci-uji'); }) as never }).catch((e: Error) => e.message);
  expect(error).toBe('network');
  const f = vi.fn(async () => new Response(JSON.stringify({ web: { results: [{ title: '<b>Kue</b>', url: 'https://x.com/a', description: 'isi' }] } })));
  expect(await searchWeb({ ...api, provider: 'brave' }, 'kue', { fetch: f as never })).toEqual([{ title: 'Kue', url: 'https://x.com/a', excerpt: 'isi' }]);
  expect(String((f.mock.calls[0] as unknown[])[0])).not.toContain('kunci-uji');
  await saveSearchApi(undefined);
  expect(await getSearchApi()).toBeUndefined();
});

test('phone numbers and e-mail addresses are masked', () => {
  expect(redact('Hubungi 0812-3456-7890 atau +62 812 3456 7890, budi@contoh.com. Harga 99000')).toBe('Hubungi [telepon] atau [telepon], [email]. Harga 99000');
});
