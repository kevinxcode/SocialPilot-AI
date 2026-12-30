/** A page of the project's own website for a question the material does not answer. Chosen by code, never written by AI. */
import { retrieveKnowledge, scopedRows } from '@/services/knowledge/retrieve';
import { sourceUrlOf } from '@/services/knowledge/rows';
import { db } from '@/services/storage/db';
import { unsafe } from './text';

/** Measured with bge-m3: fitting pages score 0.41-0.56, others at most 0.30. */
const RELEVANT = 0.4;

/** A plain public https address, or undefined. */
function publicUrl(raw?: string): URL | undefined {
  try {
    const u = new URL(raw ?? '');
    if (u.protocol !== 'https:' || u.username || u.password || u.port || unsafe(u.href)) return undefined;
    u.search = '';
    u.hash = '';
    return u;
  } catch {
    return undefined;
  }
}
const host = (u: URL) => u.hostname.replace(/^www\./, '');

/** The imported page about this question, else the blog (when pages of it were imported), else the website. */
export async function helpLink(brandId: string, query: string, signal?: AbortSignal): Promise<string | undefined> {
  const site = publicUrl((await db.brands.get(brandId))?.website);
  if (!site) return undefined;
  // Imported material may come from other websites: customers are only sent to our own.
  const own = (raw?: string) => {
    const u = publicUrl(raw);
    return u && host(u) === host(site) && u.pathname !== '/' ? u : undefined;
  };
  try {
    const hits = await retrieveKnowledge({ brandId, query, channel: 'whatsapp', signal });
    const page = hits.find((h) => !h.expired && h.score >= RELEVANT && own(h.sourceUrl));
    if (page) return own(page.sourceUrl)!.href;
    const blog = (await scopedRows(brandId, { channel: 'whatsapp' })).map((k) => own(sourceUrlOf(k))).find((u) => u?.pathname.startsWith('/blog/'));
    if (blog) return new URL('/blog/', blog).href;
  } catch {
    /* the website itself is still a useful answer */
  }
  return site.href;
}
