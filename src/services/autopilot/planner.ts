import { addDays } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { db, log } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { projectScope } from '@/services/projects/scope';
import { listProducts } from '@/services/products/products';
import { uid } from '@/lib/utils';
import type { Campaign, Platform, Post, Product, QueueItem, Settings } from '@/types/models';
import { bestMinutes, slotMinutes } from './insights';
import { stateKey, workingProjects, type WorkProject } from './projects';
import { contentTypeCycle, productCycle } from './rotation';

const PLANNED_KEY = 'autopilotPlanned';
export const MAX_POSTS_PER_DAY = 144;
const DAY_MS = 86_400_000;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Posts per day wanted on a platform: its own target, else the general one. */
export function platformTarget(s: Settings, platform: Platform): number {
  const a = s.autopilot;
  if (!a.platforms[platform]) return 0;
  const wanted = platform === 'fbgroup' ? (a.groupPostsPerDay ?? 1) : a.platformTargets?.[platform] || a.postsPerDay;
  return Math.max(0, Math.min(MAX_POSTS_PER_DAY, Math.floor(wanted) || 0));
}

/**
 * How many slots fit in a day. Paired slots must leave room for Facebook before the exclusive end of the window.
 * `count` = slots planned per day: the larger target of Threads and Facebook, never above the capacity.
 */
export function dailyCapacity(s: Settings) {
  const a = s.autopilot;
  const start = toMinutes(a.windowStart);
  const offset = a.platforms.threads && a.platforms.facebook ? Math.max(0, Math.ceil(a.facebookOffsetMinutes)) : 0;
  const end = toMinutes(a.windowEnd) - offset;
  const gap = Math.max(10, Math.ceil(s.minGapMinutes));
  const capacity = Math.max(0, Math.min(Math.floor(1440 / gap), Math.ceil((end - start) / gap)));
  const target = Math.max(platformTarget(s, 'threads'), platformTarget(s, 'facebook'));
  return { start, end, offset, gap, capacity, target, count: Math.min(capacity, target) };
}

/** What the slots of a project are about. Without it the slots carry no project or product. */
export interface PlanContext {
  brandId?: string;
  products?: Product[];
  campaigns?: Campaign[];
}

/** `m` of `n` places, evenly spread: a platform with a lower target uses some of the shared slots. */
const spread = (wanted: number, n: number) => {
  const m = Math.min(wanted, n);
  return new Set(Array.from({ length: m }, (_, j) => Math.floor(((j + 0.5) * n) / m)));
};

/**
 * Slots for one day (yyyy-MM-dd in the settings timezone): N posts spread evenly across the
 * window (centred in N equal segments). Facebook follows each Threads slot by the configured offset.
 */
export function planDay(date: string, s: Settings, best: number[] | null = null, about: PlanContext = {}): QueueItem[] {
  const a = s.autopilot;
  if (!a.enabled || a.paused) return [];
  const start = toMinutes(a.windowStart);
  const end = Math.max(toMinutes(a.windowEnd), start + 1);
  const { gap, count, end: latest, offset: facebookDelay, target } = dailyCapacity(s);
  // Reserve room for the remaining slots even when learned hours cluster together.
  const minutes = slotMinutes(count, start, end, best);
  for (let i = 0; i < count; i++) {
    const earliest = i ? minutes[i - 1] + gap : start;
    const boundary = i ? Math.min(latest - 1, minutes[0] + 1440 - gap) : latest - 1;
    minutes[i] = Math.max(earliest, Math.min(minutes[i], boundary - (count - 1 - i) * gap));
  }
  const at = (minute: number) =>
    fromZonedTime(`${date}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`, s.timezone).getTime();
  const dayIndex = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
  const types = contentTypeCycle(s.strategy, a.contentTypes);
  const products = productCycle(s.strategy, about.products ?? [], about.campaigns, at(start));
  /** Same number, same subject: Threads and Facebook of one slot match, and planning again changes nothing. */
  const subject = (n: number) => ({
    // Shifted by one every product round, so a product does not get the same content types again and again.
    contentType: types[(n + (products.length > 1 ? Math.floor(n / products.length) : 0)) % types.length],
    ...(products.length ? { productId: products[n % products.length] } : {}),
    ...(about.brandId ? { brandId: about.brandId } : {}),
  });
  const out: QueueItem[] = [];
  const turns = { threads: spread(platformTarget(s, 'threads'), count), facebook: spread(platformTarget(s, 'facebook'), count) };
  for (let i = 0; i < count; i++) {
    const base = at(minutes[i]);
    const platforms: [keyof typeof turns, number][] = [
      ['threads', 0],
      ['facebook', facebookDelay],
    ];
    for (const [platform, offset] of platforms) {
      if (!turns[platform].has(i)) continue;
      out.push({ id: uid(), kind: 'slot', platform, slotKey: `${date}#${i}`, ...subject(dayIndex * count + i), runAt: base + offset * 60_000 });
    }
  }
  // Keep group cadence independent of the Threads/Page capacity limit.
  if (a.platforms.fbgroup) {
    const groupCount = Math.max(1, platformTarget(s, 'fbgroup'));
    const spreadGroups = groupCount > target;
    const groupBase = spreadGroups ? groupCount : target;
    slotMinutes(groupBase, start, end, spreadGroups ? null : best).slice(0, groupCount).forEach((minute, i) => {
      out.push({
        id: uid(),
        kind: 'slot',
        platform: 'fbgroup',
        slotKey: i === 0 ? `${date}#g` : `${date}#g${i}`,
        ...subject(dayIndex * groupBase + i),
        runAt: at(minute) + (spreadGroups ? 0 : 3_600_000),
      });
    });
  }
  return out;
}

/** Products and campaigns of a project, for planDay. */
export async function planContext(projectId: string): Promise<PlanContext> {
  return {
    brandId: projectId,
    products: await listProducts(projectId, { activeOnly: true }),
    campaigns: await db.campaigns.where('brandId').equals(projectId).toArray(),
  };
}

/** Learned best hours (Threads engagement of this project); null until there is enough data. */
export async function learnedMinutes(projectId: string, s: Settings, now: number): Promise<number[] | null> {
  if (s.autopilot.bestTimes === false) return null;
  const mine = await projectScope(projectId);
  const posts = (await db.posts.where('platform').equals('threads').toArray()).filter(mine);
  return bestMinutes(posts, s.timezone, toMinutes(s.autopilot.windowStart), toMinutes(s.autopilot.windowEnd), now);
}

/** What the schedule of a day would look like with these settings. Writes nothing. */
export async function previewDay(projectId: string, s: Settings, now = Date.now()): Promise<QueueItem[]> {
  const day = formatInTimeZone(addDays(now, 1), s.timezone, 'yyyy-MM-dd');
  const on = { ...s, autopilot: { ...s.autopilot, enabled: true, paused: false } };
  return planDay(day, on, await learnedMinutes(projectId, s, now), await planContext(projectId)).sort((a, b) => a.runAt - b.runAt);
}

// Planning and re-planning read and write the same "planned days": one at a time, or a stale write would leave a day
// without slots (tick and a settings change often come together).
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => undefined);
  return next;
}

const isAutopilotPost = (p: Post) => p.source === 'autopilot' && !p.replyTo && p.status !== 'cancelled' && p.status !== 'draft' && p.status !== 'failed';

/** Autopilot posts already made today per platform, so a changed schedule never adds up to more than the target. */
async function madeToday(mine: (r: { brandId?: string }) => boolean, dayStart: number): Promise<Map<Platform, number>> {
  const rows = await db.posts.where('createdAt').aboveOrEqual(dayStart).filter((p) => isAutopilotPost(p) && mine(p)).toArray();
  const out = new Map<Platform, number>();
  for (const p of rows) out.set(p.platform, (out.get(p.platform) ?? 0) + 1);
  return out;
}

async function planProject({ id, settings: s }: WorkProject, now: number): Promise<number> {
  if (!s.autopilot.enabled || s.autopilot.paused) return 0;
  const key = await stateKey(PLANNED_KEY, id);
  const done = new Set(((await chrome.storage.local.get(key))[key] as string[] | undefined) ?? []);
  const today = formatInTimeZone(now, s.timezone, 'yyyy-MM-dd');
  const days = [today, formatInTimeZone(addDays(now, 1), s.timezone, 'yyyy-MM-dd')].filter((d) => !done.has(d));
  if (!days.length) return 0;
  const best = await learnedMinutes(id, s, now);
  const about = await planContext(id);
  const mine = await projectScope(id);
  let added = 0;
  for (const day of days) {
    let slots = planDay(day, s, best, about).filter((q) => q.runAt > now);
    if (day === today) {
      const made = await madeToday(mine, fromZonedTime(`${day}T00:00:00`, s.timezone).getTime());
      const running = await db.queue.where('slotKey').startsWith(`${day}#`).filter((q) => mine(q) && !q.missedAt).toArray();
      for (const [platform, n] of made) {
        const inQueue = running.filter((q) => q.platform === platform).length;
        const room = Math.max(0, platformTarget(s, platform) - n - inQueue);
        const own = slots.filter((q) => q.platform === platform);
        const drop = new Set(own.slice(0, Math.max(0, own.length - room)));
        slots = slots.filter((q) => !drop.has(q));
      }
    }
    await db.transaction('rw', db.queue, async () => {
      for (const q of slots) {
        const exists = await db.queue
          .where('slotKey')
          .equals(q.slotKey!)
          .filter((x) => x.platform === q.platform && mine(x))
          .count();
        if (!exists) {
          await db.queue.add(q);
          added++;
        }
      }
    });
    done.add(day);
  }
  await chrome.storage.local.set({ [key]: [...done].sort().slice(-7) });
  if (added) await log('info', 'autopilot', `Planned ${added} autopilot slot(s)`, id);
  return added;
}

/** Slots left behind by a project that was archived or deleted since they were planned. */
async function dropAbandoned(projects: WorkProject[], now: number): Promise<void> {
  const live = new Set(projects.map((p) => p.id));
  if (!live.size) return;
  const left = await db.queue.where('kind').equals('slot').filter((q) => !!q.brandId && !live.has(q.brandId) && !(q.lockedUntil && q.lockedUntil > now)).toArray();
  for (const id of new Set(left.map((q) => q.brandId!))) {
    const brand = await db.brands.get(id);
    if (brand && !brand.archivedAt) continue; // only not running yet (before the migration)
    const ids = left.filter((q) => q.brandId === id).map((q) => q.id);
    await db.queue.bulkDelete(ids);
    await chrome.storage.local.remove(await stateKey(PLANNED_KEY, id)); // planned again when it is restored
    await log('info', 'autopilot', `${ids.length} autopilot slot(s) removed: ${brand ? `project “${brand.name}” is archived` : 'the project no longer exists'}`, id);
  }
}

/** Plans today and tomorrow once each for every running project; never creates slots already in the past. */
export function ensurePlanned(now: number): Promise<number> {
  return inTurn(async () => {
    const projects = await workingProjects();
    await dropAbandoned(projects, now);
    let added = 0;
    for (const p of projects) added += await planProject(p, now);
    return added;
  });
}

/**
 * Drops future autopilot slots and plans again (after settings change or pause/resume). `projectIds`: only these
 * projects; the schedules of the others are not touched. A slot that is running now is never dropped or repeated.
 */
export function replan(now: number, projectIds?: string[]): Promise<void> {
  return inTurn(async () => {
    const projects = await workingProjects();
    const ids = projectIds ?? projects.map((p) => p.id);
    for (const id of ids) {
      const mine = await projectScope(id);
      await db.queue
        .where('kind')
        .equals('slot')
        .filter((q) => mine(q) && q.runAt > now && !q.lockedUntil)
        .delete();
      await chrome.storage.local.set({ [await stateKey(PLANNED_KEY, id)]: [] });
      const project = projects.find((p) => p.id === id);
      if (project) await planProject(project, now);
    }
  });
}

export interface PlatformDay {
  target: number;
  /** slots not written yet */
  planned: number;
  /** written, waiting to go out or being checked */
  waiting: number;
  published: number;
  failed: number;
}

export interface DailyPlanStatus {
  target: number;
  capacity: number;
  windowStart: string;
  windowEnd: string;
  gap: number;
  platforms: Partial<Record<Platform, PlatformDay>>;
  /** why fewer posts than the target may go out today */
  reason?: string;
}

/** Autopilot numbers of today for one project, counted from its own queue and posts. */
export async function dailyPlanStatus(projectId: string, now = Date.now()): Promise<DailyPlanStatus> {
  const s = await getSettings(projectId);
  const a = s.autopilot;
  const { capacity, gap, target } = dailyCapacity(s);
  const mine = await projectScope(projectId);
  const day = formatInTimeZone(now, s.timezone, 'yyyy-MM-dd');
  const isToday = (t?: number) => t != null && formatInTimeZone(t, s.timezone, 'yyyy-MM-dd') === day;
  const posts = (await db.posts.where('status').anyOf('scheduled', 'processing', 'verifying', 'published', 'failed').toArray())
    .filter((p) => p.source === 'autopilot' && !p.replyTo && mine(p));
  const slots = (await db.queue.where('kind').equals('slot').toArray()).filter((q) => mine(q) && isToday(q.runAt));
  const platforms: DailyPlanStatus['platforms'] = {};
  for (const platform of ['threads', 'facebook', 'fbgroup'] as const) {
    const own = posts.filter((p) => p.platform === platform);
    const row: PlatformDay = {
      target: platformTarget(s, platform),
      planned: slots.filter((q) => q.platform === platform).length,
      waiting: own.filter((p) => p.status !== 'published' && p.status !== 'failed' && isToday(p.scheduledAt ?? p.createdAt)).length,
      published: own.filter((p) => p.status === 'published' && isToday(p.publishedAt)).length,
      failed: own.filter((p) => p.status === 'failed' && isToday(p.updatedAt)).length,
    };
    if (a.platforms[platform] || row.waiting + row.published + row.failed > 0) platforms[platform] = row;
  }
  const t = (id: string, en: string) => (s.language === 'en' ? en : id);
  const reason = s.automation.pausedAll
    ? t('Berhenti darurat aktif: semua otomatisasi dihentikan.', 'Emergency stop is on: all automation is stopped.')
    : (await db.brands.get(projectId))?.archivedAt
      ? t('Project ini diarsipkan.', 'This project is archived.')
      : !a.enabled
        ? t('Autopilot belum diaktifkan.', 'Autopilot is off.')
        : a.paused
          ? t('Autopilot sedang dijeda.', 'Autopilot is paused.')
          : capacity === 0
            ? t('Jam selesai harus setelah jam mulai.', 'The end time must be after the start time.')
            : target > capacity
              ? t(`Target ${target}, tetapi hanya ${capacity} slot yang muat antara ${a.windowStart} dan ${a.windowEnd} dengan jeda ${gap} menit.`,
                  `Target ${target}, but only ${capacity} slots fit between ${a.windowStart} and ${a.windowEnd} with a ${gap}-minute gap.`)
              : undefined;
  return { target, capacity, windowStart: a.windowStart, windowEnd: a.windowEnd, gap, platforms, ...(reason ? { reason } : {}) };
}
