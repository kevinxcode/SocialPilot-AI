import { db } from '@/services/storage/db';
import { isExpired, priorityOf, TRAINING_PREFIX } from '@/services/knowledge/rows';
import { retrieveKnowledge, scopedRows } from '@/services/knowledge/retrieve';
import { chunkText } from '@/services/knowledge/similarity';
import { getProduct, listProducts, productFacts } from '@/services/products/products';
import type { Brand, BrandKnowledge, Platform, Product } from '@/types/models';

import { extractFacts } from './facts';
export { extractFacts };

/** Knowledge characters in one prompt. */
const BUDGET = 6000;
const PRODUCT_BUDGET = 4000;
const PRICE = /^(?:rp|usd)\d/;

export interface ContextOptions { query?: string; productId?: string; channel?: Platform | 'whatsapp' }

interface Scope { brand: Brand; product?: Product; products: Product[]; rows: BrandKnowledge[]; foreign: (text: string) => boolean; foreignPrices: Set<string> }

/** Everything one post may use. With a product: the project level plus that product, and no price of another product. */
async function loadScope(brandId: string, { productId, channel }: ContextOptions): Promise<Scope> {
  const brand = await db.brands.get(brandId);
  if (!brand) throw new Error('Brand not found');
  const [all, product, rows] = await Promise.all([listProducts(brandId), getProduct(brandId, productId), scopedRows(brandId, { productId, channel })]);
  const prices = (p: Product) => [...extractFacts(productFacts(p))].filter((f) => PRICE.test(f));
  const own = new Set(product ? prices(product) : []);
  const foreignPrices = new Set(productId ? all.filter((p) => p.id !== productId).flatMap(prices).filter((f) => !own.has(f)) : []);
  return {
    brand, product, products: productId ? (product ? [product] : []) : all, foreignPrices,
    // Project-level texts may list prices of every product.
    foreign: (text) => foreignPrices.size > 0 && [...extractFacts(text)].some((f) => foreignPrices.has(f)),
    rows: rows.filter((k) => !isExpired(k)),
  };
}

const isTraining = (k: BrandKnowledge) => k.id.startsWith(TRAINING_PREFIX);

/** Complete when it fits the budget; otherwise what matches the query, corrections, then the project's own short notes and recent lessons. */
async function pickKnowledge(brandId: string, scope: Scope, opts: ContextOptions): Promise<string[]> {
  const names = new Map(scope.products.map((p) => [p.id, p.name]));
  const usable = scope.rows.filter((k) => !scope.foreign(`${k.title} ${k.content}`)).sort((a, b) => b.createdAt - a.createdAt);
  const line = (k: Pick<BrandKnowledge, 'title' | 'content' | 'productId'>) => `- ${!opts.productId && k.productId ? `[${names.get(k.productId) ?? '?'}] ` : ''}${k.title}: ${k.content}`;
  const complete = usable.map(line);
  if (complete.reduce((n, l) => n + l.length + 1, 0) <= BUDGET) return complete;

  let left = BUDGET;
  const picked: string[] = [];
  const add = (text: string) => {
    if (text.length + 1 > left) return false;
    left -= text.length + 1;
    picked.push(text);
    return true;
  };
  const done = new Set<string>();
  const query = opts.query?.trim();
  if (query) {
    const ids = new Set(usable.map((k) => k.id));
    // Leaves room for the corrections and notes below.
    for (const h of await retrieveKnowledge({ brandId, query, productId: opts.productId, channel: opts.channel, limit: 12, maxChars: BUDGET * 0.75 })) {
      if (ids.has(h.id) && add(line(h))) done.add(h.id);
    }
  }
  const rest = usable.filter((k) => !done.has(k.id));
  const corrections = rest.filter((k) => priorityOf(k) === 1);
  const notes = rest.filter((k) => priorityOf(k) !== 1 && !isTraining(k) && (!query || k.content.length <= 600));
  const lessons = query && done.size ? [] : rest.filter((k) => priorityOf(k) !== 1 && isTraining(k));
  for (const k of [...corrections, ...notes, ...lessons]) {
    // A long manual note used to be included whole: keep at least its beginning.
    if (!add(line(k)) && !isTraining(k)) add(line({ ...k, content: chunkText(k.content)[0] }));
  }
  return picked;
}

function brandText(b: Brand): string {
  return [b.description, b.products, b.features, b.pricing, b.audience, b.strategy, b.cta, b.website, b.affiliateUrl ?? ''].join('\n');
}

const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, text.lastIndexOf('\n', max) > 0 ? text.lastIndexOf('\n', max) : max)}`);

/** System-prompt block that grounds generation in the knowledge base. */
export async function buildBrandContext(brandId: string, opts: ContextOptions = {}): Promise<string> {
  const scope = await loadScope(brandId, opts);
  const { brand: b, product, products } = scope;
  const knowledge = await pickKnowledge(brandId, scope, opts);
  const line = (label: string, v?: string) => (v && v.trim() ? `${label}: ${v.trim()}` : '');
  const general = (label: string, v?: string) => (v && scope.foreign(v) ? '' : line(label, v));
  const active = products.filter((p) => p.active);
  const priced = products.some((p) => p.pricing?.trim() || p.plans?.trim());
  return [
    `BRAND KNOWLEDGE BASE — ${b.name}`,
    line('Website', b.website),
    line('Affiliate / sign-up link', b.affiliateUrl),
    line('Industry', b.industry),
    general('Description', b.description),
    general('Products', b.products),
    general('Features', b.features),
    general('Pricing', b.pricing) || (priced ? '' : line('Pricing', '(no pricing in knowledge base — do not mention prices)')),
    line('Target audience', b.audience),
    line('Brand voice', b.voice),
    general('Marketing strategy', b.strategy),
    line('Call to action', b.cta),
    product ? `THIS TEXT IS ABOUT ONE PRODUCT — ${product.name} (never mention prices or features of another product):\n${cut(productFacts(product), PRODUCT_BUDGET)}` : '',
    !opts.productId && active.length
      ? cut(`Products of this brand (each price and feature belongs to its own product only):\n${active.map((p) =>
        `- ${p.name}: ${[p.summary, p.pricing && `Harga: ${p.pricing}`, p.plans && `Paket: ${p.plans}`].filter(Boolean).join(' | ').replace(/\s*\n\s*/g, '; ')}`).join('\n')}`, PRODUCT_BUDGET)
      : '',
    knowledge.length ? `Additional knowledge:\n${knowledge.join('\n')}` : '',
    '',
    'RULES:',
    '- Use only the facts above. Never invent prices, features, statistics or testimonials.',
    '- Do not mention numbers, prices, percentages or discounts unless they appear above.',
    line('- Prohibited claims', b.prohibitedClaims),
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/**
 * Numbers and prices a post may contain: everything approved and not expired in the same scope as buildBrandContext, also
 * what did not fit in the prompt. A price of another product is never allowed when productId is given.
 */
export async function allowedFacts(brandId: string, productId?: string, channel?: ContextOptions['channel']): Promise<Set<string>> {
  const { brand, products, rows, foreignPrices } = await loadScope(brandId, { productId, channel });
  const facts = extractFacts([brandText(brand), ...products.map(productFacts), ...rows.map((k) => `${k.title}: ${k.content}`)].join('\n'));
  for (const price of foreignPrices) facts.delete(price);
  return facts;
}
