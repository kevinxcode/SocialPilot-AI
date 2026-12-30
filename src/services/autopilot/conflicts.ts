import { groupKey } from '@/services/publishing/accountKey';
import { gapMinutes } from '@/services/publishing/PublishingQueue';
import { accountIdentity, ownedBy } from '@/services/projects/scope';
import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { Platform } from '@/types/models';
import { platformTarget } from './planner';
import { workingProjects } from './projects';

export interface ScheduleConflict {
  /** the same social account, or the same Facebook Group, in several running projects */
  kind: 'account' | 'group';
  platform: Platform;
  name: string;
  projects: { id: string; name: string; target: number }[];
  /** posts per day all these projects want together */
  total: number;
  /** posts per day that fit on it with the longest gap of the projects; a group takes one a day */
  capacity: number;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/**
 * Running projects that post to the same account or group. They share one gap, so together they can want more posts
 * than fit. `consider`: projects to count as running too, to warn before they are switched on.
 */
export async function findConflicts(consider: string[] = []): Promise<ScheduleConflict[]> {
  const home = (await getSettings()).homeProjectId;
  const running = (await workingProjects()).filter((p) => consider.includes(p.id) || (p.settings.autopilot.enabled && !p.settings.autopilot.paused));
  const [accounts, groups] = [await db.accounts.toArray(), await db.groups.toArray()];
  const users = new Map<string, { kind: ScheduleConflict['kind']; platform: Platform; name: string; projects: typeof running }>();
  const add = (key: string, kind: ScheduleConflict['kind'], platform: Platform, name: string, p: (typeof running)[number]) => {
    const row = users.get(key) ?? { kind, platform, name, projects: [] };
    if (!row.projects.includes(p)) row.projects.push(p);
    users.set(key, row);
  };
  for (const p of running) {
    const mine = ownedBy(p.id, home);
    for (const platform of ['threads', 'facebook'] as const) {
      // The first account of the project is the one its autopilot posts from.
      const acc = p.settings.autopilot.platforms[platform] ? accounts.find((a) => a.platform === platform && a.profileUrl && mine(a)) : undefined;
      if (acc) add(accountIdentity(platform, acc.profileUrl), 'account', platform, acc.name, p);
    }
    if (p.settings.autopilot.platforms.fbgroup) for (const g of groups.filter((x) => x.enabled && mine(x))) add(groupKey(g), 'group', 'fbgroup', g.name, p);
  }
  return [...users.values()].filter((u) => u.projects.length > 1).map(({ kind, platform, name, projects }) => {
    const rows = projects.map((p) => ({ id: p.id, name: p.brand.name, target: platformTarget(p.settings, platform) }));
    const start = Math.min(...projects.map((p) => minutes(p.settings.autopilot.windowStart)));
    const end = Math.max(...projects.map((p) => minutes(p.settings.autopilot.windowEnd)));
    const gap = Math.max(...projects.map((p) => gapMinutes(platform, p.settings)));
    return { kind, platform, name, projects: rows, total: rows.reduce((n, r) => n + r.target, 0), capacity: kind === 'group' ? 1 : Math.max(0, Math.ceil((end - start) / gap)) };
  });
}
