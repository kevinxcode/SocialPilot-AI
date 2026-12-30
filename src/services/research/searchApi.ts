import { fetchText, publicUrl } from './fetchText';

/** Optional web search, configured by the user. Kept outside `settings`, so it is never exported or synced. */
export interface SearchApi {
  provider: 'brave' | 'serpapi';
  endpoint: string;
  key: string;
}

const KEY = 'searchApi';
export const SEARCH_ENDPOINTS: Record<SearchApi['provider'], string> = {
  brave: 'https://api.search.brave.com/res/v1/web/search',
  serpapi: 'https://serpapi.com/search.json',
};

export async function getSearchApi(): Promise<SearchApi | undefined> {
  const v = (await chrome.storage.local.get(KEY))[KEY] as SearchApi | undefined;
  return v?.key && v.endpoint ? v : undefined;
}

export async function saveSearchApi(v: SearchApi | undefined): Promise<void> {
  if (!v) return chrome.storage.local.remove(KEY);
  const u = publicUrl(v.endpoint);
  if (u?.protocol !== 'https:') throw new Error('endpoint');
  await chrome.storage.local.set({ [KEY]: { ...v, endpoint: v.endpoint.trim(), key: v.key.trim() } });
}

export interface SearchHit {
  title: string;
  url?: string;
  excerpt: string;
}

export async function searchWeb(api: SearchApi, query: string, opts: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<SearchHit[]> {
  const u = new URL(api.endpoint);
  u.searchParams.set('q', query.slice(0, 200));
  if (api.provider === 'brave') {
    u.searchParams.set('country', 'ID');
    u.searchParams.set('count', '8');
  } else {
    u.searchParams.set('engine', 'google');
    u.searchParams.set('hl', 'id');
    u.searchParams.set('gl', 'id');
    u.searchParams.set('api_key', api.key);
  }
  const body = await fetchText(u.href, {
    ...opts,
    headers: api.provider === 'brave' ? { Accept: 'application/json', 'X-Subscription-Token': api.key } : undefined,
  });
  let j: { web?: { results?: unknown }; organic_results?: unknown };
  try {
    j = JSON.parse(body);
  } catch {
    throw new Error('not JSON');
  }
  const rows = (api.provider === 'brave' ? j.web?.results : j.organic_results) ?? [];
  const s = (v: unknown) => (typeof v === 'string' ? v.replace(/<[^>]+>/g, '').trim() : '');
  return (Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [])
    .map((r) => ({ title: s(r.title).slice(0, 200), url: publicUrl(s(r.url) || s(r.link))?.href, excerpt: (s(r.description) || s(r.snippet)).slice(0, 600) }))
    .filter((r) => r.title)
    .slice(0, 8);
}
