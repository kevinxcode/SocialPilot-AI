import type { RouterLike } from '@/services/content/generate';
import { personalityPrompt } from '@/services/content/personality';
import { retrieveKnowledge, scopedRows } from '@/services/knowledge/retrieve';
import { isStale, listProducts, productFacts } from '@/services/products/products';
import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { Product } from '@/types/models';
import { answerWithKnowledge, type ChatAnswer, type ProductInfo } from './engine';
import { inbox } from './inbox';
import { customerContext } from './memory';
import { waRouter } from './privacy';
export type { ChatAnswer } from './engine';

export const productInfo = (p: Product): ProductInfo => ({
  id: p.id, name: p.name, keywords: p.keywords, facts: productFacts(p),
  verifiedSignupUrl: p.active && !isStale(p) ? p.signupUrl : undefined,
});

/** Answers for the given project only, whatever project is open in the dashboard. */
export async function answerChat(
  brandId: string, messages: { text: string; fromMe: boolean }[], router: RouterLike = waRouter,
  opts: { signal?: AbortSignal; threadKey?: string } = {},
): Promise<ChatAnswer> {
  const brand = await db.brands.get(brandId);
  if (!brand || brand.archivedAt) {
    return { text: '', role: 'service', handoff: true, reason: brand ? 'Project ini diarsipkan.' : 'Merek belum tersedia.', sources: [] };
  }
  const thread = opts.threadKey ? await inbox.threads.get(opts.threadKey) : undefined;
  const known = thread?.brandId === brandId ? thread : undefined;
  const [docs, products, settings, customer] = await Promise.all([
    scopedRows(brandId, { channel: 'whatsapp' }), listProducts(brandId, { activeOnly: true }), getSettings(brandId),
    known ? inbox.customers.get([brandId, known.contactId]) : undefined,
  ]);
  return answerWithKnowledge(brand, docs, messages, router, {
    fast: true, signal: opts.signal, products: products.map(productInfo), lastProductId: known?.productId, customer: customerContext(customer),
    personality: personalityPrompt(settings.personality, 'chat'), assistantName: settings.personality.assistantName,
    knowledge: (productId, query) => retrieveKnowledge({ brandId, productId, query, channel: 'whatsapp', signal: opts.signal }),
  });
}
