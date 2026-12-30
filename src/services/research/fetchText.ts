/** Reading public pages and feeds. No DOMParser: this also runs in the service worker. Everything read is untrusted text. */

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 20_000;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
export const decodeEntities = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (m, dec?: string, hex?: string, name?: string) =>
    dec ? codePoint(Number(dec)) : hex ? codePoint(parseInt(hex, 16)) : (NAMED[name!.toLowerCase()] ?? m));

export function htmlToPlain(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|nav|footer|template|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim();
}

export const pageTitle = (html: string) => htmlToPlain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').slice(0, 200);

export interface FeedItem {
  title: string;
  url?: string;
  excerpt: string;
  publishedAt?: number;
  /** Google Trends only, exactly as published (e.g. "500+") */
  traffic?: string;
}

const raw = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi'))].map((m) => m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
// Feeds may hold escaped HTML: decode first, then strip the tags.
const text = (v?: string) => (v ? htmlToPlain(decodeEntities(v)) : '');

/** RSS 2.0 or Atom. Undefined when the text is not a feed. */
export function parseFeed(xml: string): FeedItem[] | undefined {
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 2000))) return undefined;
  const blocks = [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].map((m) => m[2]);
  return blocks
    .map((b) => {
      const news = raw(b, 'ht:news_item_title').map(text);
      const href = b.match(/<link\b[^>]*\bhref=["']([^"']+)["']/i)?.[1];
      const link = publicUrl(decodeEntities(text(raw(b, 'ht:news_item_url')[0] ?? raw(b, 'link')[0]) || href || ''));
      const at = Date.parse(text(raw(b, 'pubDate')[0] ?? raw(b, 'published')[0] ?? raw(b, 'updated')[0] ?? raw(b, 'dc:date')[0]));
      return {
        title: text(raw(b, 'title')[0]).slice(0, 200),
        url: link?.href,
        excerpt: (news.length ? news.join('. ') : text(raw(b, 'description')[0] ?? raw(b, 'summary')[0] ?? raw(b, 'content')[0])).slice(0, 600),
        publishedAt: Number.isFinite(at) ? at : undefined,
        traffic: text(raw(b, 'ht:approx_traffic')[0]) || undefined,
      };
    })
    .filter((i) => i.title);
}

/** http(s) address on the public internet, or undefined. */
export function publicUrl(value: string): URL | undefined {
  try {
    const u = new URL(value.trim());
    const h = u.hostname.toLowerCase();
    const local = h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') || h.startsWith('[')
      || /^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(h);
    return /^https?:$/.test(u.protocol) && !local && !u.username && !u.password ? u : undefined;
  } catch {
    return undefined;
  }
}

export const originPattern = (url: string) => {
  const u = publicUrl(url);
  return u ? `${u.protocol}//${u.hostname}/*` : undefined;
};

/** Call inside the click handler, before any other await. Granted origins do not prompt again. */
export async function requestOrigins(urls: string[]): Promise<boolean> {
  const origins = [...new Set(urls.map(originPattern).filter((o): o is string => !!o))];
  return !origins.length || chrome.permissions.request({ origins });
}

export async function hasOrigin(url: string): Promise<boolean> {
  const o = originPattern(url);
  return !!o && !!globalThis.chrome?.permissions && chrome.permissions.contains({ origins: [o] });
}

/** Short error codes only: the address may hold a key, so it never goes into a message. */
export async function fetchText(url: string, opts: { fetch?: typeof fetch; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<string> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal, headers: opts.headers });
  } catch {
    opts.signal?.throwIfAborted();
    throw new Error(timeout.aborted ? 'timeout' : 'network');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (type && !/text|xml|json|html/i.test(type)) throw new Error('not text');
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('too large');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder(type.match(/charset=["']?([\w-]+)/i)?.[1] === 'iso-8859-1' ? 'iso-8859-1' : 'utf-8');
  let out = '';
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error('too large');
    }
    out += decoder.decode(value, { stream: true });
  }
}
