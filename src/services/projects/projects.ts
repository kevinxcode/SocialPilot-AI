import { db, log } from '@/services/storage/db';
import { getSettings, removeProjectSettings, updateSettings } from '@/services/storage/settings';
import { clearImport } from '@/services/knowledge/importJob';
import { inbox } from '@/services/whatsapp/inbox';
import { uid } from '@/lib/utils';
import { PROJECT_KEYS, type Brand, type BrandKnowledge, type Product, type ProjectKey, type ProviderId, type Settings } from '@/types/models';
import { migrateToProjects } from './migrate';
import { ownedBy } from './scope';
import { checkLogo, normalizeUrl, ProjectError, requireName } from './validate';

export { ProjectError } from './validate';
export { exportProject, importProject, type ImportProjectResult } from './transfer';

/** Every table whose rows belong to one project. */
export const PROJECT_TABLES = [
  'knowledge', 'knowledgeVersions', 'products', 'accounts', 'groups', 'topics', 'media', 'ideas', 'posts', 'queue',
  'researchSources', 'topicCandidates', 'campaigns', 'embeddings', 'agentRuns', 'aiUsage', 'logs',
] as const;

export type ProjectInput = Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt' | 'archivedAt'>>;
const TEXT_FIELDS = ['website', 'industry', 'description', 'products', 'features', 'pricing', 'audience', 'voice', 'strategy', 'cta', 'prohibitedClaims'] as const;

function clean(input: ProjectInput): ProjectInput {
  const out = { ...input };
  if ('name' in out) out.name = requireName(out.name);
  if ('website' in out) out.website = normalizeUrl(out.website);
  if ('affiliateUrl' in out) out.affiliateUrl = normalizeUrl(out.affiliateUrl);
  if ('logo' in out) out.logo = checkLogo(out.logo);
  return out;
}

export const listProjects = async (opts: { archived?: boolean } = {}): Promise<Brand[]> =>
  (await db.brands.orderBy('name').toArray()).filter((b) => opts.archived || !b.archivedAt);

async function mustGet(id: string): Promise<Brand> {
  const b = await db.brands.get(id);
  if (!b) throw new ProjectError('missing', 'Project tidak ditemukan');
  return b;
}

/** Settings a project has for itself, as plain data. */
export function projectSettings(s: Settings): Pick<Settings, ProjectKey> {
  return Object.fromEntries(PROJECT_KEYS.map((k) => [k, s[k]])) as Pick<Settings, ProjectKey>;
}

/** Autopilot is off by default for a new project (see getSettings). Does not open the project. */
export async function createProject(input: ProjectInput): Promise<Brand> {
  // The home project must be known before a second project exists, or rows and settings without an owner become ambiguous.
  await migrateToProjects();
  const now = Date.now();
  const blank = Object.fromEntries(TEXT_FIELDS.map((k) => [k, ''])) as Pick<Brand, (typeof TEXT_FIELDS)[number]>;
  const brand: Brand = { ...blank, ...clean(input), name: requireName(input.name), id: uid(), createdAt: now, updatedAt: now };
  await db.brands.add(brand);
  if (!(await getSettings()).homeProjectId) await migrateToProjects();
  return brand;
}

export async function updateProject(id: string, patch: ProjectInput): Promise<void> {
  const next = clean(patch);
  if (!(await db.brands.update(id, { ...next, updatedAt: Date.now() }))) throw new ProjectError('missing', 'Project tidak ditemukan');
}

export async function switchProject(id: string): Promise<void> {
  const b = await mustGet(id);
  if (b.archivedAt) throw new ProjectError('archived', 'Pulihkan project ini sebelum membukanya');
  await updateSettings({ activeBrandId: id });
}

/** New id that keeps a meaningful prefix such as "wa-training:". */
export const freshId = (old: string) => (old.includes(':') ? old.slice(0, old.lastIndexOf(':') + 1) : '') + uid();

const isApproved = (k: BrandKnowledge) => !k.approvalStatus || k.approvalStatus === 'approved';

/** Copies profile, products, approved knowledge and settings. Never accounts, posts, queue or customers. */
export async function duplicateProject(id: string, name?: string): Promise<Brand> {
  await migrateToProjects();
  const settings = projectSettings(await getSettings(id));
  const now = Date.now();
  const copyId = uid();
  const productIds = new Map<string, string>();
  const own = {
    ...settings,
    autopilot: { ...settings.autopilot, enabled: false, paused: false },
    whatsapp: { ...settings.whatsapp },
    strategy: { ...settings.strategy },
  };
  delete own.whatsapp.accountId; // one WhatsApp number belongs to one project
  const copy = await db.transaction('rw', db.brands, db.products, db.knowledge, async () => {
    const source = await mustGet(id);
    const brand: Brand = { ...source, id: copyId, name: requireName(name ?? `${source.name.slice(0, 105)} (salinan)`), createdAt: now, updatedAt: now };
    delete brand.archivedAt;
    const products = (await db.products.where('brandId').equals(id).toArray()).map((p): Product => {
      const next = uid();
      productIds.set(p.id, next);
      return { ...p, id: next, brandId: copyId, mediaIds: [], createdAt: now, updatedAt: now };
    });
    const knowledge = (await db.knowledge.where('brandId').equals(id).toArray())
      // Knowledge of a product that no longer exists has nothing to belong to in the copy.
      .filter((k) => isApproved(k) && (!k.productId || productIds.has(k.productId)))
      .map((k): BrandKnowledge => ({ ...k, id: freshId(k.id), brandId: copyId, version: 1, ...(k.productId ? { productId: productIds.get(k.productId) } : {}) }));
    await db.brands.add(brand);
    await db.products.bulkAdd(products);
    await db.knowledge.bulkAdd(knowledge);
    return brand;
  });
  const productId = own.strategy.productId && productIds.get(own.strategy.productId);
  if (productId) own.strategy.productId = productId;
  else delete own.strategy.productId;
  await updateSettings(own, copyId);
  return copy;
}

/** The project to open instead of `id`; archived projects are not candidates. */
async function otherProject(id: string): Promise<Brand | undefined> {
  return (await listProjects()).find((b) => b.id !== id);
}

async function leave(id: string, next: Brand): Promise<void> {
  const s = await getSettings();
  if (!s.activeBrandId || s.activeBrandId === id) await updateSettings({ activeBrandId: next.id });
}

/** Hides the project and stops its automation. Waiting posts stay in the queue but are paused. Nothing is deleted. */
export async function archiveProject(id: string): Promise<void> {
  await migrateToProjects();
  const next = await otherProject(id);
  if (!next) throw new ProjectError('last', 'Buat atau pulihkan project lain terlebih dahulu');
  await updateSettings({ autopilot: { paused: true } }, id);
  const now = Date.now();
  await db.transaction('rw', db.brands, db.queue, db.posts, async () => {
    if (!(await db.brands.update(id, { archivedAt: now, updatedAt: now }))) throw new ProjectError('missing', 'Project tidak ditemukan');
    await db.queue.where('brandId').equals(id).filter((q) => q.kind === 'slot' && !(q.lockedUntil && q.lockedUntil > now)).delete();
    await db.posts.where('brandId').equals(id).filter((p) => p.status === 'scheduled' && !p.paused).modify({ paused: true, updatedAt: now });
  });
  await leave(id, next);
}

/** Automation and waiting posts stay paused: the user decides when they run again. */
export async function restoreProject(id: string): Promise<void> {
  await mustGet(id);
  await db.brands.update(id, { archivedAt: undefined, updatedAt: Date.now() });
}

/** Call inside a transaction that includes posts and queue. */
export async function refuseWhilePublishing(id: string, now = Date.now()): Promise<void> {
  const busy =
    (await db.posts.where('brandId').equals(id).filter((p) => p.status === 'processing').count()) +
    (await db.queue.where('brandId').equals(id).filter((q) => !!q.lockedUntil && q.lockedUntil > now).count());
  if (busy) throw new ProjectError('busy', 'Postingan project ini sedang diterbitkan. Coba lagi beberapa menit lagi');
}

/** WhatsApp chats live in their own local database. An opt-out also counts for other projects, so only that fact is kept. */
async function deleteCustomers(id: string): Promise<void> {
  await inbox.transaction('rw', inbox.threads, inbox.customers, async () => {
    const mine = () => inbox.threads.where('brandId').equals(id);
    await mine().filter((t) => t.consentStatus !== 'stopped').delete();
    await mine().modify((t) => {
      Object.assign(t, { messages: [], note: '', contact: '' });
      delete t.reason;
      delete t.intent;
      delete t.productId;
    });
    await inbox.customers.where('brandId').equals(id).delete();
  });
}

/** Permanently removes a project with everything that belongs to it, in one transaction. */
export async function deleteProject(id: string): Promise<void> {
  await migrateToProjects();
  await mustGet(id);
  const next = await otherProject(id);
  if (!next) throw new ProjectError('last', 'Buat atau pulihkan project lain terlebih dahulu');
  await db.transaction('rw', [db.brands, ...PROJECT_TABLES.map((t) => db.table(t))], async () => {
    await refuseWhilePublishing(id);
    for (const t of PROJECT_TABLES) await db.table(t).where('brandId').equals(id).delete();
    await db.brands.delete(id);
  });
  await leave(id, next);
  if ((await getSettings()).homeProjectId === id) {
    // Its settings are the app's top-level ones and stay, but they must not keep running for a deleted project.
    await updateSettings({ autopilot: { enabled: false, paused: false } }, id);
  } else await removeProjectSettings(id);
  await clearImport(id); // also its page texts, stored as knowledgeImport:<id>:<n>
  // Everything else stored per project ends with its id. Pending sync marks must survive: they delete the cloud copy.
  const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => !k.startsWith('dirty:') && k.endsWith(`:${id}`));
  if (keys.length) await chrome.storage.local.remove(keys);
  await deleteCustomers(id); // last: another database, so it cannot be part of the transaction above
  await log('info', 'project', 'Project dihapus beserta seluruh datanya', next.id);
}

export type AutopilotState = 'on' | 'paused' | 'off' | 'archived';
export interface ProjectHealth {
  checks: { id: 'profile' | 'product' | 'knowledge' | 'account' | 'ai' | 'failures'; ok: boolean; count?: number }[];
  autopilot: AutopilotState;
  products: number;
}

/** A provider that is set up and whose last connection test passed. */
function aiUsable(s: Settings, passed: Set<ProviderId>): boolean {
  return (Object.keys(s.providers) as ProviderId[]).some((id) => {
    const p = s.providers[id];
    return p.enabled && !!p.model && (id === 'ollama' || (!!p.apiKey && s.router.mode !== 'offline')) && passed.has(id);
  });
}

export async function projectHealth(id: string): Promise<ProjectHealth> {
  return readHealth(id, await getSettings(id));
}

/** Database part of projectHealth, usable inside a live query. `s` = settings of that project. */
export async function readHealth(id: string, s: Settings, now = Date.now()): Promise<ProjectHealth> {
  const brand = await db.brands.get(id);
  if (!brand) throw new ProjectError('missing', 'Project tidak ditemukan');
  const own = ownedBy(id, s.homeProjectId);
  const products = await db.products.where('brandId').equals(id).count();
  const knowledge = await db.knowledge.where('brandId').equals(id).filter(isApproved).count();
  const accounts = await db.accounts.filter(own).count();
  const passed = new Set((await db.providers.toArray()).filter((p) => p.lastTestOk).map((p) => p.id));
  const failed = await db.posts.where('status').equals('failed').filter((p) => own(p) && p.updatedAt >= now - 86_400_000).count();
  return {
    products,
    autopilot: brand.archivedAt ? 'archived' : !s.autopilot.enabled ? 'off' : s.autopilot.paused ? 'paused' : 'on',
    checks: [
      { id: 'profile', ok: [brand.name, brand.description, brand.audience].every((v) => v?.trim()) },
      { id: 'product', ok: products > 0, count: products },
      { id: 'knowledge', ok: knowledge > 0, count: knowledge },
      { id: 'account', ok: accounts > 0, count: accounts },
      { id: 'ai', ok: aiUsable(s, passed) },
      { id: 'failures', ok: failed === 0, count: failed },
    ],
  };
}
