import { isPrivateHost, limited } from './net';
import { chunkText } from './similarity';
import type { Lesson } from './store';

/** Everything read from a website is data: it is parsed inertly, never attached to the page and never executed. */
const MAX_BYTES = 2_000_000;
export const MAX_PAGES = 200;
const MAX_SITEMAPS = 20;
/** Less visible text than this on a page means it is drawn by JavaScript. */
const THIN = 200;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** The key of a page: what `sourceUrl` stores and incremental sync compares. */
export function canonical(url: string): string {
  const u = new URL(url);
  u.hash = '';
  return u.href;
}

/** One address per line, as typed. https:// may be left out. */
export function parseUrls(text: string): { urls: string[]; invalid: string[] } {
  const urls = new Set<string>();
  const invalid: string[] = [];
  for (const line of text.split(/\s+/).filter(Boolean)) {
    try {
      const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(line) ? line : `https://${line}`);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || !u.hostname) throw new Error('url');
      // "kontak" alone is a typing mistake, "localhost:3000" is not.
      if (!u.hostname.includes('.') && !u.port && u.hostname !== 'localhost' && !u.hostname.startsWith('[')) throw new Error('url');
      urls.add(canonical(u.href));
    } catch {
      invalid.push(line);
    }
  }
  return { urls: [...urls], invalid };
}

/** The site itself plus its www/non-www and https address, because sites commonly redirect between those. */
function siblings(url: string): string[] {
  const u = new URL(url);
  const hosts = [u.host];
  if (!isPrivateHost(u.hostname) && !/^\d+(\.\d+){3}$/.test(u.hostname)) {
    const parts = bare(u.hostname).split('.');
    if (/^www\./i.test(u.host)) hosts.push(u.host.slice(4));
    // example.com and example.co.id, not app.example.com
    else if (parts.length === 2 || (parts.length === 3 && parts[1].length <= 3)) hosts.push(`www.${u.host}`);
  }
  const protocols = u.protocol === 'http:' && !isPrivateHost(u.hostname) ? ['http:', 'https:'] : [u.protocol];
  return hosts.flatMap((h) => protocols.map((p) => `${p}//${h}`));
}

/** Call directly in the click handler, before any other await: Chrome only shows the question during a user gesture. */
export function requestAccess(urls: string[]): Promise<boolean> {
  return chrome.permissions.request({ origins: [...new Set(urls.flatMap(siblings))].map((o) => `${o}/*`) });
}

export const sameSite = (a: string, b: string) => {
  const [x, y] = [new URL(a), new URL(b)];
  return bare(x.hostname) === bare(y.hostname) && x.port === y.port;
};

async function readLimited(res: Response): Promise<string> {
  if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('size');
  const charset = res.headers.get('content-type')?.match(/charset="?([\w-]+)/i)?.[1] ?? 'utf-8';
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
  if (!res.body) {
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_BYTES) throw new Error('size');
    return decoder.decode(buffer);
  }
  const reader = res.body.getReader();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error('size');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * Reads one address. The browser hides where a redirect goes, so instead of following it blindly (possibly to another site
 * or into the local network) only the usual variants of the same address are tried: www, https and the final slash.
 * `typed`: hosts the user entered; private addresses are refused unless they are among them.
 */
export async function fetchPage(url: string, opts: { accept: RegExp; typed: string[]; signal?: AbortSignal }): Promise<string> {
  const u = new URL(url);
  if (isPrivateHost(u.hostname) && !opts.typed.includes(u.host)) throw new Error('private');
  const slash = u.pathname === '/' ? [u.pathname] : [u.pathname, u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : `${u.pathname}/`];
  const [self, ...others] = siblings(url).flatMap((o) => slash.map((p) => `${o}${p}${u.search}`));
  if (!(await chrome.permissions.contains({ origins: [`${u.origin}/*`] }))) throw new Error('permission');
  for (const address of [self, ...others]) {
    if (address !== self && !(await chrome.permissions.contains({ origins: [`${new URL(address).origin}/*`] }))) continue;
    const limit = limited(20_000, opts.signal);
    let res: Response;
    try {
      res = await fetch(address, {
        credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer', signal: limit.signal,
      });
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      if (address !== self) continue;
      throw new Error(limit.timedOut() ? 'timeout' : 'network');
    }
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) continue;
    // A guess that leads nowhere: the real problem is still the redirect.
    if (address !== self && (!res.ok || !opts.accept.test(res.headers.get('content-type') ?? ''))) continue;
    if (!res.ok) throw new Error(`status-${res.status}`);
    if (!opts.accept.test(res.headers.get('content-type') ?? '')) throw new Error('type');
    return readLimited(res);
  }
  throw new Error('redirect');
}

export interface Robots { sitemaps: string[]; delayMs: number; allows: (url: string) => boolean }

export function parseRobots(text: string): Robots {
  const sitemaps: string[] = [];
  const rules: { allow: boolean; path: string }[] = [];
  let delayMs = 0;
  let applies = false;
  let inAgents = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'sitemap') sitemaps.push(m[2]);
    else if (key === 'user-agent') {
      // Consecutive user-agent lines share one group.
      applies = (inAgents && applies) || m[2] === '*';
      inAgents = true;
    } else {
      inAgents = false;
      if (!applies) continue;
      if ((key === 'disallow' || key === 'allow') && m[2]) rules.push({ allow: key === 'allow', path: m[2] });
      if (key === 'crawl-delay') delayMs = Math.min(10_000, (Number(m[2]) || 0) * 1000);
    }
  }
  const matches = (path: string, rule: string) => {
    const end = rule.endsWith('$');
    const pattern = (end ? rule.slice(0, -1) : rule).split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${pattern}${end ? '$' : ''}`).test(path);
  };
  return {
    sitemaps, delayMs,
    allows: (url) => {
      const u = new URL(url);
      const hit = rules.filter((r) => matches(u.pathname + u.search, r.path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
      return hit?.allow ?? true;
    },
  };
}

/** No robots.txt (or a page served in its place) means no restrictions; a broken server means: do not crawl it now. */
export async function loadRobots(url: string, typed: string[], signal?: AbortSignal): Promise<Robots> {
  try {
    const text = await fetchPage(`${new URL(url).origin}/robots.txt`, { accept: /text\/plain/i, typed, signal });
    return parseRobots(text);
  } catch (e) {
    if (signal?.aborted || /^(status-5|network|timeout|permission|private)/.test((e as Error).message)) throw e;
    return parseRobots('');
  }
}

export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out = { pages: [] as string[], sitemaps: [] as string[] };
  for (const loc of doc.getElementsByTagNameNS('*', 'loc')) {
    const url = loc.textContent?.trim();
    const parent = loc.parentElement?.localName;
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (parent === 'sitemap') out.sitemaps.push(url);
    else if (parent === 'url') out.pages.push(url);
  }
  return out;
}

const isPageUrl = (url: string) => !/\.(?:pdf|jpe?g|png|gif|webp|svg|ico|css|js|json|xml|zip|gz|mp4|mp3|docx?|xlsx?|pptx?|apk)$/i.test(new URL(url).pathname);

/** Pages of a website: from its sitemaps, else from the links on the given page. Only the same site is ever visited. */
export async function discoverPages(start: string, signal?: AbortSignal): Promise<{ urls: string[]; from: 'sitemap' | 'links'; truncated: boolean }> {
  const typed = [new URL(start).host];
  const robots = await loadRobots(start, typed, signal);
  const queue = [...robots.sitemaps, new URL('/sitemap.xml', start).href];
  const visited = new Set<string>();
  const found = new Set<string>();
  const usable = (url: string) => {
    try { return sameSite(url, start) && isPageUrl(url) && robots.allows(url); } catch { return false; }
  };
  while (queue.length && visited.size < MAX_SITEMAPS && found.size <= MAX_PAGES) {
    const next = queue.shift()!;
    try {
      const url = canonical(next);
      if (visited.has(url) || !sameSite(url, start) || !robots.allows(url)) continue;
      visited.add(url);
      const { pages, sitemaps } = parseSitemap(await fetchPage(url, { accept: /xml|text\/plain/i, typed, signal }));
      queue.push(...sitemaps);
      for (const p of pages) if (usable(p)) found.add(canonical(p));
    } catch (e) {
      if (signal?.aborted) throw e; // one missing sitemap is normal: go on with the next
    }
  }
  const from = found.size ? 'sitemap' : 'links';
  if (!found.size) {
    if (!robots.allows(start)) throw new Error('robots');
    const template = document.createElement('template');
    template.innerHTML = await fetchPage(start, { accept: /text\/html|xhtml/i, typed, signal });
    found.add(canonical(start));
    for (const a of template.content.querySelectorAll('a[href]')) {
      try {
        const url = canonical(new URL(a.getAttribute('href')!, start).href);
        if (/^https?:/.test(url) && usable(url)) found.add(url);
      } catch { /* not an address */ }
    }
  }
  return { urls: [...found].slice(0, MAX_PAGES), from, truncated: found.size > MAX_PAGES };
}

export function splitLessons(title: string, text: string, extra: Omit<Lesson, 'title' | 'content'> = {}): Lesson[] {
  return chunkText(text).map((part) => ({ title: title.slice(0, 180), content: clean(part), ...extra }));
}

const WORD = /[\p{L}\d]/u;
/** Visible text of an element. Neighbouring elements do not glue their words together, prices split over spans stay whole. */
function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE && child.nodeType !== Node.ELEMENT_NODE) continue;
    const part = textOf(child);
    const block = child instanceof Element && /^(?:P|DIV|LI|TR|TD|TH|BR|UL|OL|H\d|DT|DD|SECTION)$/.test(child.tagName);
    out += (block || (WORD.test(out.at(-1) ?? '') && WORD.test(part[0] ?? '')) ? ' ' : '') + part + (block ? ' ' : '');
  }
  return out;
}

function faqFromJsonLd(root: ParentNode): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  const strip = (html: string) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    t.content.querySelectorAll('script,style').forEach((el) => el.remove());
    return clean(textOf(t.content));
  };
  const visit = (value: unknown, depth: number) => {
    if (!value || typeof value !== 'object' || depth > 8 || out.length >= 200) return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, depth + 1));
    const node = value as Record<string, unknown>;
    if ([node['@type']].flat().includes('Question')) {
      const answer = [node.acceptedAnswer].flat()[0] as { text?: unknown } | undefined;
      if (typeof node.name === 'string' && typeof answer?.text === 'string') out.push({ q: strip(node.name), a: strip(answer.text) });
      return;
    }
    visit(node['@graph'], depth + 1);
    visit(node.mainEntity, depth + 1);
  };
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try { visit(JSON.parse(script.textContent ?? ''), 0); } catch { /* invalid data on the page: skip it */ }
  }
  return out.filter((f) => f.q && f.a);
}

export interface ParsedPage { lessons: Lesson[]; chars: number; /** too little text: the page is built by JavaScript */ thin: boolean }

export function parsePage(html: string, url: string): ParsedPage {
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content;
  const site = bare(new URL(url).hostname);
  const source = { sourceUrl: canonical(url) };
  const lessons: Lesson[] = [];
  const questions = new Map<string, string>();
  const addFaq = (q: string, a: string) => {
    const key = q.toLowerCase();
    // The visible copy of a structured question often carries a badge in front: "Harga Bisa dicoba gratis?".
    if (!q || !a || questions.has(key) || [...questions].some(([k, answer]) => key.endsWith(` ${k}`) && answer === a)) return;
    questions.set(key, a);
    lessons.push(...splitLessons(`${site} · ${q}`, a, { sourceType: 'faq', ...source }));
  };
  for (const f of faqFromJsonLd(root)) addFaq(f.q, f.a);
  let title = clean(root.querySelector('title')?.textContent ?? '') || site;
  root.querySelectorAll('title,meta,script,style,link,iframe,noscript,svg,nav,footer,form,button,select,template,[hidden],[aria-hidden="true"]').forEach((el) => el.remove());
  for (const el of root.querySelectorAll('details')) {
    if (el.querySelector('details') || !el.querySelector('summary')) continue;
    const summary = el.querySelector('summary')!;
    const q = clean(textOf(summary));
    summary.remove();
    addFaq(q, clean(textOf(el)));
    el.remove();
  }

  const lines = new Set<string>();
  const flush = () => {
    lessons.push(...splitLessons(`${site} · ${title}`, [...lines].join(' '), { sourceType: 'website', ...source }));
    lines.clear();
  };
  const HEADING = 'h1,h2,h3,h4,summary';
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = clean(node.textContent ?? '');
      if (text) lines.add(text);
      return;
    }
    if (!(node instanceof Element) && !(node instanceof DocumentFragment)) return;
    if (node instanceof Element && node.matches(HEADING)) {
      const text = clean(textOf(node));
      if (!text) return;
      flush();
      title = text;
      return;
    }
    const whole = node instanceof Element && !node.querySelector(HEADING)
      && (node.matches('li,tr') || !node.querySelector('p,li,tr,dd,dt,div,section,article,blockquote'));
    if (whole) {
      const text = clean(textOf(node));
      if (text) lines.add(text);
    } else node.childNodes.forEach(visit);
  };
  visit(root.querySelector('main') ?? root);
  flush();
  const chars = lessons.reduce((n, l) => n + l.content.length, 0);
  return { lessons, chars, thin: chars < THIN };
}
