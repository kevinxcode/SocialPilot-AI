import { accountIdentity, ownedBy } from '@/services/projects/scope';
import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { FbGroup, Post } from '@/types/models';

type Target = Pick<Post, 'platform' | 'brandId'> & { accountId?: string };

/**
 * Tells which social account a post goes out from. Equal keys share one gap, even across projects. Reads
 * chrome.storage: get it BEFORE opening a Dexie transaction.
 */
export async function accountKeys(): Promise<(p: Target) => string> {
  const home = (await getSettings()).homeProjectId;
  const accounts = (await db.accounts.toArray()).filter((a) => a.profileUrl);
  return (p) => {
    // Every group post is written by the one Facebook user logged in to this browser.
    if (p.platform === 'fbgroup') return 'fbgroup';
    const own = ownedBy(p.brandId ?? home, home);
    const acc = accounts.find((a) => a.id === p.accountId) ?? accounts.find((a) => a.platform === p.platform && own(a));
    // Account unknown (removed, or saved again under a new id): be careful and share the gap of the platform.
    return acc ? accountIdentity(p.platform, acc.profileUrl) : p.platform;
  };
}

/** Same Facebook Group = same address, also when two projects each saved it. */
export const groupKey = (g: Pick<FbGroup, 'id' | 'url'>) => (g.url ? accountIdentity('fbgroup', g.url) : g.id);

/** Group key of a post's groupId. */
export function groupKeys(groups: FbGroup[]): (groupId?: string) => string {
  const byId = new Map(groups.map((g) => [g.id, groupKey(g)]));
  return (id) => byId.get(id ?? '') ?? id ?? '';
}
