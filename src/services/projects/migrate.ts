import { db, log } from '@/services/storage/db';
import { activeBrand } from '@/services/storage/activeBrand';
import { getSettings, updateSettings } from '@/services/storage/settings';

const OWNED = ['accounts', 'media', 'groups', 'topics', 'posts', 'ideas', 'queue', 'aiUsage', 'logs'] as const;
export const MIGRATION_KEY = 'projectMigration';

export interface MigrationReport {
  version: 1;
  at: number;
  homeProjectId: string;
  /** rows per table before and after: must be equal, nothing is ever removed */
  before: Record<string, number>;
  after: Record<string, number>;
  assigned: Record<string, number>;
}

const counts = async () => Object.fromEntries(await Promise.all(OWNED.map(async (t) => [t, await db.table(t).count()] as const)));

/**
 * Gives every row without a project to the home project. Safe to run any number of times: a second run finds nothing.
 * One transaction: either every table is assigned or none. Never deletes or re-ids a row.
 */
export async function migrateToProjects(now = Date.now()): Promise<MigrationReport | null> {
  const s = await getSettings();
  let home = s.homeProjectId;
  if (!home) {
    home = (await activeBrand(s.activeBrandId))?.id;
    if (!home) return null; // no project yet: nothing to own the rows
    await updateSettings({ homeProjectId: home });
  }
  const done = (await chrome.storage.local.get(MIGRATION_KEY))[MIGRATION_KEY] as MigrationReport | undefined;
  // The home project may have been deleted since; unowned rows then go to the project that is open.
  const target = (await db.brands.get(home)) ? home : (await activeBrand(s.activeBrandId))?.id;
  if (!target) return null;

  const report = await db.transaction('rw', [db.brands, ...OWNED.map((t) => db.table(t))], async () => {
    const before = await counts();
    const known = new Set(await db.brands.toCollection().primaryKeys());
    const assigned: Record<string, number> = {};
    for (const t of OWNED) {
      // Posts of a brand deleted long ago were visible everywhere before: keep them visible (first run only).
      const orphan = (id?: string) => !id || (!done && t === 'posts' && !known.has(id));
      const indexed = t === 'ideas' ? undefined : await db.table(t).where('brandId').above('').count();
      if (done && indexed === before[t]) { assigned[t] = 0; continue; } // cheap exit for the per-minute call
      // A queued post keeps the project of its post.
      const postOwner = t === 'queue' ? new Map((await db.posts.toArray()).map((p) => [p.id, p.brandId])) : undefined;
      assigned[t] = await db.table(t).toCollection().filter((r: { brandId?: string }) => orphan(r.brandId)).modify((r: { brandId?: string; postId?: string }) => {
        r.brandId = (r.postId ? postOwner?.get(r.postId) : undefined) ?? target;
      });
    }
    const after = await counts();
    for (const t of OWNED) if (before[t] !== after[t]) throw new Error(`Migrasi dibatalkan: jumlah ${t} berubah`); // rolls back
    return { version: 1 as const, at: now, homeProjectId: home!, before, after, assigned };
  });
  const total = Object.values(report.assigned).reduce((a, b) => a + b, 0);
  if (!done) await chrome.storage.local.set({ [MIGRATION_KEY]: report });
  if (total) await log('info', 'migration', `${total} data lama dimasukkan ke project awal`, target);
  return report;
}
