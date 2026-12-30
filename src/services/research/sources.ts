import { inbox } from '@/services/whatsapp/inbox';
import { customerThemes } from './customer';
import { listProducts, productFacts } from '@/services/products/products';
import { terms } from '@/services/knowledge/similarity';
import { db } from '@/services/storage/db';
import { uid } from '@/lib/utils';
import type { Brand, Product, ResearchSource } from '@/types/models';
import { eventEnd, upcomingEvents, wibDay } from './calendar';
import { fetchText, hasOrigin, htmlToPlain, pageTitle, parseFeed, publicUrl } from './fetchText';
import { topicHistory } from './history';
import { getSearchApi, searchWeb } from './searchApi';

const DAY = 86_400_000;
export const TRENDS_URL = 'https://trends.google.com/trending/rss?geo=ID';
export const TREND_KINDS: ResearchSource['kind'][] = ['trends', 'threads'];
/** Read from the internet (now, or by the daily Threads research). Everything else is the project's own data. */
export const LIVE_KINDS: ResearchSource['kind'][] = ['website', 'monitor', 'article', 'trends', 'search', 'threads'];

/** Which sources a project uses. Saved per project; the competitor text is used once and not saved. */
export interface ResearchConfig {
  knowledge: boolean;
  calendar: boolean;
  performance: boolean;
  threads: boolean;
  trends: boolean;
  search: boolean;
  /** public pages and RSS/Atom feeds typed by the user */
  urls: string[];
  competitorUrls?: string[];
  customer?: boolean;
}
export const DEFAULT_CONFIG: ResearchConfig = { knowledge: true, calendar: true, performance: true, threads: true, trends: true, search: false, urls: [] };

const configKey = (brandId: string) => `researchConfig:${brandId}`;
export async function getResearchConfig(brandId: string): Promise<ResearchConfig> {
  const k = configKey(brandId);
  return { ...DEFAULT_CONFIG, ...((await chrome.storage.local.get(k))[k] as Partial<ResearchConfig> | undefined) };
}
export const saveResearchConfig = (brandId: string, c: ResearchConfig) => chrome.storage.local.set({ [configKey(brandId)]: c });

export interface FoundSource extends ResearchSource {
  publishedAt?: number;
}
export interface SourceReport {
  kind: ResearchSource['kind'];
  /** host name for user-entered addresses */
  name?: string;
  status: 'ok' | 'empty' | 'denied' | 'failed';
  count: number;
  /** short error code, never an address or a key */
  detail?: string;
}

/** Phone numbers and e-mail addresses never leave the device as research material. */
export const redact = (s: string) =>
  s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]').replace(/(?:\+?62|\b0)[\s-]?8\d(?:[\s-]?\d){6,11}/g, '[telepon]');

const COMMON = new Set(
  ('dan per ini itu ada app and for the all via tim yang untuk dengan dari atau pada adalah akan bisa dapat lebih juga serta oleh dalam agar para semua aplikasi software management manajemen system sistem ' +
    'digital mobile online indonesia usaha bisnis business businesses pemilik owner owners layanan service services produk product pelanggan customer membantu help ' +
    'kecil baru that this with from your small people solusi').split(' '),
);
/** Words that identify the project's field; everyday business words match any trend and are left out. */
export function fieldTerms(brand: Brand, products: Product[]): Set<string> {
  const text = [brand.industry, brand.products, brand.audience, brand.description, ...products.flatMap((p) => [p.name, p.category ?? '', p.audience ?? '', ...(p.keywords ?? [])])].join(' ');
  return new Set([...terms(text)].filter((w) => !COMMON.has(w)));
}

export const projectText = (b: Brand, products: Product[]) =>
  [b.name, b.industry, b.description, b.products, b.features, b.audience, b.strategy, ...products.map(productFacts)].join('\n');

/** Only the field and audience of the business: no names, no customer data. */
export const searchQuery = (b: Brand, products: Product[]) =>
  `${b.industry || products[0]?.category || b.products} tips masalah ${b.audience.split(/[,.;\n]/)[0]}`.replace(/\s+/g, ' ').trim().slice(0, 150);

export async function collectSources(
  brand: Brand,
  config: ResearchConfig & { competitor?: string },
  deps: { fetch?: typeof fetch; signal?: AbortSignal; now?: number; allowed?: (url: string) => Promise<boolean> } = {},
): Promise<{ sources: FoundSource[]; report: SourceReport[] }> {
  const now = deps.now ?? Date.now();
  const brandId = brand.id;
  const allowed = deps.allowed ?? hasOrigin;
  const products = await listProducts(brandId, { activeOnly: true });
  const active = (id?: string) => !id || products.some(p => p.id === id);
  const sources: FoundSource[] = [];
  const report: SourceReport[] = [];
  const make = (s: Omit<FoundSource, 'id' | 'brandId' | 'fetchedAt'>): FoundSource => ({
    ...s, id: uid(), brandId, fetchedAt: now, title: redact(s.title).slice(0, 200), excerpt: redact(s.excerpt).slice(0, 1200),
  });
  const add = (kind: ResearchSource['kind'], found: FoundSource[], name?: string) => {
    sources.push(...found);
    report.push({ kind, name, status: found.length ? 'ok' : 'empty', count: found.length });
  };
  /** One source that cannot be read never stops the others. */
  const online = async (kind: ResearchSource['kind'], url: string, read: () => Promise<FoundSource[]>, name?: string) => {
    if (!(await allowed(url))) return void report.push({ kind, name, status: 'denied', count: 0 });
    try {
      add(kind, await read(), name);
    } catch (e) {
      deps.signal?.throwIfAborted();
      report.push({ kind, name, status: 'failed', count: 0, detail: (e as Error).message.slice(0, 60) });
    }
  };

  if (config.knowledge) {
    const own: FoundSource[] = [
      brand.description || brand.audience
        ? make({ kind: 'local', title: `Profil: ${brand.name}`, excerpt: [brand.industry, brand.description, brand.audience, brand.features].filter(Boolean).join('\n') })
        : undefined,
      ...products.slice(0, 6).map((p) => make({ kind: 'local', productId: p.id, title: `Produk: ${p.name}`, excerpt: productFacts(p) })),
    ].filter((s): s is FoundSource => !!s);
    const rows = (await db.knowledge.where('brandId').equals(brandId).toArray())
      .filter((k) => active(k.productId) && (k.approvalStatus ?? 'approved') === 'approved' && !(k.expiresAt && k.expiresAt <= now))
      .sort((a, b) => Number(b.sourceType === 'faq') - Number(a.sourceType === 'faq') || (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
      .slice(0, 14)
      .map((k) => make({ kind: k.sourceType === 'faq' ? 'faq' : 'local', productId: k.productId, title: k.title, url: k.sourceUrl, excerpt: k.content.slice(0, 500), expiresAt: k.expiresAt }));
    add('local', [...own, ...rows]);
  }

  if (config.calendar) {
    add('calendar', upcomingEvents(now).slice(0, 5).map((e) =>
      make({ kind: 'calendar', title: e.title.id, excerpt: `${e.start} – ${e.end}. ${e.note.id}`, expiresAt: eventEnd(e), publishedAt: Math.min(now, wibDay(e.start)) })));
  }

  if (config.performance) {
    const known = (await topicHistory(brandId, now)).filter((h) => active(h.productId) && h.engagement !== undefined);
    const best = known.filter((h) => h.engagement! > 0).sort((a, b) => b.engagement! - a.engagement!).slice(0, 3);
    add('performance', best.map((h) =>
      make({ kind: 'performance', productId: h.productId, title: h.text.slice(0, 80), excerpt: `Postingan ini mendapat ${h.engagement} interaksi (dari ${known.length} postingan yang datanya diketahui): ${h.text.slice(0, 300)}`, expiresAt: now + 7 * DAY })));
  }

  if (config.threads) {
    const ideas = (await db.ideas.where('brandId').equals(brandId).toArray())
      .filter((i) => active(i.productId) && i.kind.startsWith('trending') && now - i.createdAt < 14 * DAY).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
    add('threads', ideas.map((i) => make({ kind: 'threads', productId: i.productId, title: i.title, excerpt: i.body, expiresAt: i.createdAt + 14 * DAY, publishedAt: i.createdAt })));
  }

  if (config.customer) {
    const rows = await inbox.threads.where('brandId').equals(brandId).toArray();
    add('customer', customerThemes(rows, brandId, products.map(p => p.id), now).map(theme =>
      make({ kind: 'customer', ...theme, excerpt: 'Tema berulang dari percakapan yang diizinkan. Bukan kutipan atau bukti fitur.', expiresAt: now + 7 * DAY })));
  }
  if (config.competitor?.trim())
    add('competitor', [make({ kind: 'competitor', title: 'Teks kompetitor dari pengguna', excerpt: config.competitor.trim(), expiresAt: now + 30 * DAY })]);

  if (config.trends) {
    await online('trends', TRENDS_URL, async () => {
      const items = parseFeed(await fetchText(TRENDS_URL, deps));
      if (!items) throw new Error('not a feed');
      const field = fieldTerms(brand, products);
      return items.filter((i) => [...terms(`${i.title} ${i.excerpt}`)].some((w) => field.has(w))).slice(0, 6).map((i) =>
        make({ kind: 'trends', title: i.title, url: i.url, excerpt: [i.traffic && `Perkiraan pencarian menurut Google Trends: ${i.traffic}`, i.excerpt].filter(Boolean).join('. '), publishedAt: i.publishedAt, expiresAt: now + DAY }));
    });
  }

  if (config.search) {
    const api = await getSearchApi();
    if (api)
      await online('search', api.endpoint, async () =>
        (await searchWeb(api, searchQuery(brand, products), deps)).map((h) => make({ kind: 'search', ...h, expiresAt: now + 7 * DAY })));
  }

  const monitored = new Set(config.competitorUrls ?? []);
  for (const address of [...new Set([...monitored, ...config.urls])].slice(0, 10)) {
    const kind = monitored.has(address) ? 'monitor' : 'website';
    const u = publicUrl(address);
    if (!u) {
      report.push({ kind, name: address.slice(0, 60), status: 'failed', count: 0, detail: 'address' });
      continue;
    }
    await online(kind, u.href, async () => {
      const body = await fetchText(u.href, deps);
      const feed = parseFeed(body);
      if (feed) return feed.slice(0, 6).map((i) => make({ kind: kind === 'monitor' ? kind : 'article', title: i.title, url: i.url, excerpt: i.excerpt, publishedAt: i.publishedAt, expiresAt: now + 14 * DAY }));
      const text = htmlToPlain(body);
      return text.length < 80 ? [] : [make({ kind, title: pageTitle(body) || u.hostname, url: u.href, excerpt: text, expiresAt: now + 14 * DAY })];
    }, u.hostname);
  }
  return { sources, report };
}

/** Saves what was found. The same source found again keeps its row, so topics that cite it stay linked. */
export async function saveSources(brandId: string, found: FoundSource[]): Promise<FoundSource[]> {
  const key = (s: Pick<ResearchSource, 'kind' | 'title' | 'url' | 'productId'>) => `${s.productId ?? ''}|${s.kind}|${s.url ?? ''}|${s.title}`;
  return db.transaction('rw', db.researchSources, db.topicCandidates, async () => {
    const old = await db.researchSources.where('brandId').equals(brandId).toArray();
    const known = new Map(old.map((s) => [key(s), s.id]));
    const out = [...new Map(found.map((s) => [key(s), { ...s, id: known.get(key(s)) ?? s.id }])).values()];
    await db.researchSources.bulkPut(out.map((s) => {
      const row = { ...s };
      delete row.publishedAt;
      return row;
    }));
    // Old evidence stays while a topic refers to it.
    const cited = new Set((await db.topicCandidates.where('brandId').equals(brandId).toArray()).flatMap((c) => c.sourceIds));
    const now = found[0]?.fetchedAt ?? Date.now();
    await db.researchSources.bulkDelete(old.filter((s) => !cited.has(s.id) && !out.some((o) => o.id === s.id) && now - s.fetchedAt > 60 * DAY).map((s) => s.id));
    return out;
  });
}
