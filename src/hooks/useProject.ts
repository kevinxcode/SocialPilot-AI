import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSettings } from './useSettings';
import { activeBrand } from '@/services/storage/activeBrand';
import { ownedBy } from '@/services/projects/scope';

const NONE = () => false;

/**
 * The project open in the dashboard. `owns(row)` keeps only its rows and is false for every row until the project is
 * known, so data of another project never flashes on screen.
 */
export function useProject() {
  const { settings, update } = useSettings();
  const wanted = settings ? settings.activeBrandId || settings.homeProjectId || '' : undefined;
  const brand = useLiveQuery(async () => (wanted === undefined ? undefined : ((await activeBrand(wanted)) ?? null)), [wanted]);
  const home = settings?.homeProjectId;
  const ready = !!settings && brand !== undefined;
  const projectId = brand?.id;
  const owns = useMemo(() => (ready ? ownedBy(projectId, home) : NONE), [ready, projectId, home]);
  return { settings, update, brand: brand ?? undefined, projectId, owns, ready, tz: settings?.timezone ?? 'Asia/Jakarta' };
}
