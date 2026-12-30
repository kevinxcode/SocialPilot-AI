import { migrateToProjects } from '@/services/projects/migrate';
import { seedIfEmpty } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';

/**
 * First thing every window does: there is a project, old rows belong to it, and one project is open. A failed
 * migration must not lock the user out: nothing was changed, and it runs again next time.
 */
export async function prepareProjects(): Promise<void> {
  try {
    await seedIfEmpty();
    await migrateToProjects();
    const s = await getSettings();
    if (!s.activeBrandId && s.homeProjectId) await updateSettings({ activeBrandId: s.homeProjectId });
  } catch (e) {
    console.error('Project migration failed', e);
  }
}
