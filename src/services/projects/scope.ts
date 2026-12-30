import { getSettings } from '@/services/storage/settings';

type Owned = { brandId?: string };

/**
 * Tells whether a row belongs to a project. Rows without a project were written by an older version (possibly on
 * another synced computer) and belong to the home project. Get it BEFORE opening a Dexie transaction: it reads
 * chrome.storage. Without projectId every row matches (single-project behaviour).
 */
export async function projectScope(projectId?: string): Promise<(row: Owned) => boolean> {
  const home = (await getSettings()).homeProjectId;
  return ownedBy(projectId, home);
}

export function ownedBy(projectId?: string, home?: string): (row: Owned) => boolean {
  return (row) => !projectId || (row.brandId ? row.brandId === projectId : !home || home === projectId);
}

/** Same social account = same normalised address, even when two projects each saved it. */
export function accountIdentity(platform: string, profileUrl?: string): string {
  let path = (profileUrl ?? '').trim().toLowerCase();
  try {
    const u = new URL(path);
    path = u.pathname.replace(/\/+$/, '') + (u.searchParams.get('id') ? `?id=${u.searchParams.get('id')}` : '');
  } catch {
    /* not a full URL: compare the text itself */
  }
  return `${platform}|${path}`;
}
