import { activeBrand } from '@/services/storage/activeBrand';
import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { Brand, Settings } from '@/types/models';

export interface WorkProject {
  id: string;
  brand: Brand;
  settings: Settings;
}

/** Projects that background work may touch, home project first. Archived projects are left out. */
export async function workingProjects(): Promise<WorkProject[]> {
  const base = await getSettings();
  const home = base.homeProjectId;
  if (!home) {
    // Before the migration every project resolves to the same settings: only the open one may run, as before.
    const brand = await activeBrand(base.activeBrandId);
    return brand && !brand.archivedAt ? [{ id: brand.id, brand, settings: base }] : [];
  }
  const brands = (await db.brands.toArray()).filter((b) => !b.archivedAt).sort((a, b) => Number(b.id === home) - Number(a.id === home));
  return Promise.all(brands.map(async (brand) => ({ id: brand.id, brand, settings: await getSettings(brand.id) })));
}

/** The project open in the dashboard: only for work the user starts there. */
export async function openProjectId(): Promise<string | undefined> {
  const s = await getSettings();
  return (await activeBrand(s.activeBrandId ?? s.homeProjectId))?.id;
}

/** chrome.storage key of one project's state. The home project keeps the old key, so nothing starts over after the update. */
export async function stateKey(base: string, projectId?: string): Promise<string> {
  const home = (await getSettings()).homeProjectId;
  return !projectId || !home || home === projectId ? base : `${base}:${projectId}`;
}
