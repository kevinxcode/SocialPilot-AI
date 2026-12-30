import { db } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import { checkLogo, normalizeUrl, ProjectError, requireName } from '@/services/projects/validate';
import { split } from '@/services/research/simulate';
import { uid } from '@/lib/utils';
import type { Brand, Product, ProductType } from '@/types/models';

/** Products of one project, highest marketing priority first. */
export async function listProducts(brandId: string, opts: { activeOnly?: boolean } = {}): Promise<Product[]> {
  const rows = await db.products.where('brandId').equals(brandId).toArray();
  return rows.filter((p) => !opts.activeOnly || p.active).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

/** A product only when it belongs to the project (guards against mixing projects). */
export async function getProduct(brandId: string, productId?: string): Promise<Product | undefined> {
  const p = productId ? await db.products.get(productId) : undefined;
  return p?.brandId === brandId ? p : undefined;
}

/** Verified facts of a product as text, for prompts and fact checks. */
export function productFacts(p: Product): string {
  const line = (label: string, v?: string) => (v?.trim() ? `${label}: ${v.trim()}` : '');
  return [
    line('Produk', p.name), line('Ringkasan', p.summary), line('Deskripsi', p.description), line('Target pengguna', p.audience),
    line('Masalah yang diselesaikan', p.problems), line('Manfaat', p.benefits), line('Fitur', p.features), line('Keunggulan', p.usp),
    line('Harga', p.pricing), line('Paket', p.plans), line('Masa percobaan', p.trial), line('Promo', p.promo), line('Tutorial', p.tutorial),
    line('Website', p.website), line('Landing page', p.landingPage), line('Pendaftaran', p.signupUrl), line('Pembelian', p.purchaseUrl),
  ].filter(Boolean).join('\n');
}

export type ProductDraft = Partial<Omit<Product, 'id' | 'brandId' | 'createdAt' | 'updatedAt'>>;
export const PRODUCT_TYPES: ProductType[] = ['saas', 'digital', 'physical', 'service', 'subscription', 'membership', 'consulting', 'marketplace', 'custom'];
export const VERIFY_AFTER_DAYS = 90;
const URLS = ['website', 'landingPage', 'signupUrl', 'purchaseUrl'] as const;

const needsCheck = (at: number | undefined, now: number) => !at || now - at > VERIFY_AFTER_DAYS * 86_400_000;
/** Price and features were never confirmed, or too long ago to be trusted. */
export const isStale = (p: Pick<Product, 'verifiedAt'>, now = Date.now()) => needsCheck(p.verifiedAt, now);

function clean(draft: ProductDraft): ProductDraft {
  const out = { ...draft };
  if ('name' in out) out.name = requireName(out.name);
  for (const k of URLS) if (k in out) out[k] = normalizeUrl(out[k]) || undefined;
  if ('logo' in out) out.logo = checkLogo(out.logo);
  if ('type' in out && !PRODUCT_TYPES.includes(out.type!)) throw new ProjectError('type', 'Jenis produk tidak dikenal');
  if ('weight' in out && !(Number.isFinite(out.weight) && out.weight! >= 0)) throw new ProjectError('weight', 'Porsi konten harus angka 0 atau lebih');
  if ('priority' in out && !(Number.isInteger(out.priority) && out.priority! >= 1)) throw new ProjectError('priority', 'Prioritas harus bilangan bulat mulai dari 1');
  if (out.keywords) out.keywords = [...new Set(out.keywords.map((k) => k.trim()).filter(Boolean))];
  return out;
}

export async function createProduct(brandId: string, draft: ProductDraft): Promise<Product> {
  const data = clean(draft);
  const name = requireName(data.name);
  return db.transaction('rw', db.brands, db.products, async () => {
    if (!(await db.brands.get(brandId))) throw new ProjectError('missing', 'Project tidak ditemukan');
    const now = Date.now();
    const count = await db.products.where('brandId').equals(brandId).count();
    const product: Product = { type: 'custom', active: true, priority: count + 1, weight: 1, ...data, name, id: uid(), brandId, createdAt: now, updatedAt: now };
    await db.products.add(product);
    return product;
  });
}

async function mustOwn(brandId: string, id: string): Promise<Product> {
  const p = await getProduct(brandId, id);
  if (!p) throw new ProjectError('product', 'Produk tidak ditemukan di project ini');
  return p;
}

export async function updateProduct(brandId: string, id: string, patch: ProductDraft): Promise<void> {
  const data = clean(patch);
  await db.transaction('rw', db.products, async () => {
    await mustOwn(brandId, id);
    await db.products.update(id, { ...data, updatedAt: Date.now() });
  });
}

export const setProductActive = (brandId: string, id: string, active: boolean) => updateProduct(brandId, id, { active });
/** The user confirms that price and features are right today. */
export const markVerified = (brandId: string, id: string, now = Date.now()) => updateProduct(brandId, id, { verifiedAt: now });

/** The copy starts inactive, so it does not change the content rotation until the user has edited it. */
export async function duplicateProduct(brandId: string, id: string): Promise<Product> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, brandId: _b, createdAt: _c, updatedAt: _u, verifiedAt: _v, priority: _p, ...rest } = await mustOwn(brandId, id);
  return createProduct(brandId, { ...rest, name: `${rest.name.slice(0, 105)} (salinan)`, active: false });
}

/** Posts always keep their rows; knowledge of the product is removed only when the user asked for that. */
export async function deleteProduct(brandId: string, id: string, opts: { deleteKnowledge?: boolean } = {}): Promise<void> {
  await db.transaction('rw', db.products, db.knowledge, db.knowledgeVersions, db.embeddings, db.campaigns, async () => {
    await mustOwn(brandId, id);
    await db.products.delete(id);
    await db.campaigns.where('brandId').equals(brandId).filter((c) => c.productIds.includes(id)).modify((c) => { c.productIds = c.productIds.filter((x) => x !== id); });
    if (!opts.deleteKnowledge) return;
    const gone = await db.knowledge.where('productId').equals(id).filter((k) => k.brandId === brandId).primaryKeys();
    await db.knowledge.bulkDelete(gone);
    await db.knowledgeVersions.where('knowledgeId').anyOf(gone).delete();
    for (const k of gone) await db.embeddings.where('id').startsWith(`knowledge:${k}#`).delete();
  });
  const { strategy } = await getSettings(brandId);
  if (strategy.productId === id) {
    await updateSettings({ strategy: { productId: undefined, ...(strategy.productMode === 'single' ? { productMode: 'all' } : {}) } }, brandId);
  }
}

/** Splits `total` posts over the products by weight (largest remainder), e.g. 60/25/15 of 20 = 12/5/3. */
export function simulateRotation<T extends Pick<Product, 'id' | 'name' | 'weight'>>(products: T[], total: number): { product: T; count: number; share: number }[] {
  const sum = products.reduce((n, p) => n + Math.max(0, p.weight), 0);
  const counts = split(Math.max(0, Math.floor(total) || 0), products.map((p) => p.weight));
  return products.map((product, i) => ({ product, count: counts[i], share: sum ? Math.max(0, product.weight) / sum : 0 }));
}

/** Prefills the product editor from the project's own profile. The user reviews and saves it. */
export function draftFromProject(b: Brand): ProductDraft {
  return {
    name: b.name, description: b.products || b.description, features: b.features, pricing: b.pricing, audience: b.audience,
    website: b.website, signupUrl: b.affiliateUrl, cta: b.cta, logo: b.logo, active: true, weight: 1, priority: 1,
  };
}
