import { activeBrand } from '@/services/storage/activeBrand';
/**
 * Saved ideas → generated posts scheduled in the queue, spaced by the minimum gap inside the autopilot window.
 */
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { db, log } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { generateVariations, type RouterLike } from './generate';
import { validatePost } from './validate';
import { createDraft } from '@/services/publishing/posts';
import { schedulePost } from '@/services/publishing/PublishingQueue';
import { postsForGroups, rankGroups } from '@/services/publishing/groupRotation';
import { accountKeys } from '@/services/publishing/accountKey';
import { projectScope } from '@/services/projects/scope';
import type { ContentIdea, Platform } from '@/types/models';

/** Next allowed times: ≥ start, spaced by gapMs, only inside [windowStart, windowEnd] in tz. */
export function spreadTimes(start: number, count: number, gapMs: number, tz: string, windowStart: string, windowEnd: string): number[] {
  const out: number[] = [];
  let t = start;
  for (let guard = 0; out.length < count && guard < 1000; guard++) {
    const day = formatInTimeZone(t, tz, 'yyyy-MM-dd');
    const hm = formatInTimeZone(t, tz, 'HH:mm');
    if (hm < windowStart) t = fromZonedTime(`${day}T${windowStart}`, tz).getTime();
    else if (hm > windowEnd) {
      const next = formatInTimeZone(t + 24 * 3600_000, tz, 'yyyy-MM-dd');
      t = fromZonedTime(`${next}T${windowStart}`, tz).getTime();
    } else {
      out.push(t);
      t += gapMs;
    }
  }
  return out;
}

interface QueueIdeasOpts {
  platform: Platform;
  router?: RouterLike;
  now?: number;
  onProgress?: (done: number) => void;
  /** asked before and after each idea is written */
  stopped?: () => boolean | Promise<boolean>;
}
interface QueuedIdeas {
  queued: number;
  failed: string[];
  queuedIds: string[];
}

/** Writes and schedules a post per idea, each in the idea's own project with that project's settings. */
export async function queueIdeas(ideaIds: string[], opts: QueueIdeasOpts): Promise<QueuedIdeas> {
  const fallback = (await activeBrand((await getSettings()).activeBrandId))?.id;
  const byProject = new Map<string | undefined, ContentIdea[]>();
  for (const idea of await db.ideas.bulkGet(ideaIds)) {
    if (!idea) continue;
    const id = idea.brandId ?? fallback;
    byProject.set(id, [...(byProject.get(id) ?? []), idea]);
  }
  const total: QueuedIdeas = { queued: 0, failed: [], queuedIds: [] };
  for (const [projectId, ideas] of byProject) {
    const before = total.queued;
    try {
      const r = await queueProject(projectId, ideas, { ...opts, onProgress: (n) => opts.onProgress?.(before + n) });
      total.queued += r.queued;
      total.failed.push(...r.failed);
      total.queuedIds.push(...r.queuedIds);
    } catch (e) {
      if (byProject.size === 1) throw e;
      total.failed.push(...ideas.map((i) => `${i.title}: ${(e as Error).message}`)); // the other projects still get theirs
    }
  }
  return total;
}

async function queueProject(brandId: string | undefined, ideas: ContentIdea[], opts: QueueIdeasOpts): Promise<QueuedIdeas> {
  const s = await getSettings(brandId);
  const mine = await projectScope(brandId);
  const keyOf = await accountKeys();
  const now = opts.now ?? Date.now();
  const onPlatform = await db.posts.where('platform').equals(opts.platform).toArray();
  const key = keyOf({ platform: opts.platform, brandId });
  const existing = onPlatform.filter((p) => keyOf(p) === key);
  // Longest-waiting groups first, so each batch continues where the last one stopped.
  const allGroups = opts.platform === 'fbgroup' ? await db.groups.toArray() : [];
  const ownGroups = allGroups.filter(mine);
  const groups = rankGroups(ownGroups, postsForGroups(ownGroups, allGroups, onPlatform));
  if (opts.platform === 'fbgroup' && !groups.length) throw new Error('No enabled Facebook Group — switch some on in Grup Facebook first');
  const gapMs = (opts.platform === 'fbgroup' ? s.groupGapMinutes : s.minGapMinutes) * 60_000;
  // Start after everything already scheduled/published from this account.
  const latest = Math.max(
    0,
    ...existing.filter((p) => p.status === 'scheduled' && p.scheduledAt).map((p) => p.scheduledAt!),
    ...existing.filter((p) => p.publishedAt).map((p) => p.publishedAt!),
  );
  const start = Math.max(now + 5 * 60_000, latest ? latest + gapMs : 0);
  const times = spreadTimes(start, ideas.length, gapMs, s.timezone, s.autopilot.windowStart, s.autopilot.windowEnd);

  let queued = 0;
  const queuedIds: string[] = [];
  const failed: string[] = [];
  for (const idea of ideas) {
    if (await opts.stopped?.()) break;
    try {
      if (!brandId) throw new Error('No brand');
      // Groups: rotate through enabled groups, one post per group (the queue enforces max 1 per group per 24 h).
      const group = groups.length ? groups[queued % groups.length] : undefined;
      const out = await generateVariations(
        {
          brandId,
          productId: idea.productId,
          topic: `${idea.title}${idea.body ? ` — ${idea.body}` : ''}`,
          objective: 'awareness and engagement',
          audience: '',
          language: s.autopilot.language,
          platform: opts.platform,
          contentType: 'educational',
          tone: '',
          cta: '',
          hashtags: '',
          extra: group ? `Facebook Group "${group.name}".${group.rules ? ` Group rules you MUST follow: ${group.rules}` : ''} Write a helpful community post, no hard selling.` : undefined,
        },
        1,
        { router: opts.router, purpose: 'interactive' },
      );
      if (await opts.stopped?.()) break; // stopped while writing: nothing is scheduled
      const text = out[0]?.caption ?? '';
      const v = await validatePost(text, opts.platform, brandId, idea.productId);
      if (!v.ok) throw new Error(v.errors.join('; '));
      const post = await createDraft({ platform: opts.platform, text, brandId, productId: idea.productId, topicId: idea.topicId, title: idea.title, contentType: 'educational', groupId: group?.id });
      await schedulePost(post.id, new Date(times[queued]));
      queued++;
      queuedIds.push(idea.id);
      opts.onProgress?.(queued);
    } catch (e) {
      failed.push(`${idea.title}: ${(e as Error).message}`);
    }
  }
  await log('info', 'research', `Queued ${queued} posts from ideas${failed.length ? `, ${failed.length} failed` : ''}`, brandId);
  return { queued, failed, queuedIds };
}

export const IDEA_JOB_KEY = 'ideaQueueJob';
export interface IdeaJob {
  running: boolean;
  total: number;
  done: number;
  queued: number;
  failed: string[];
  removed: number;
  startedAt: number;
  /** last progress write; a running job without progress for 5 min is considered dead (worker restarted) */
  updatedAt?: number;
  finishedAt?: number;
  stopped?: boolean;
}

export const IDEA_JOB_STALE_MS = 5 * 60_000;
export const jobIsLive = (j?: IdeaJob | null) => !!j?.running && Date.now() - (j.updatedAt ?? j.startedAt) < IDEA_JOB_STALE_MS;

/** Set by Stop. The job and the Stop message both run in the service worker, so progress writes cannot undo it. */
let stopRequested = false;
export async function stopIdeaJob(): Promise<void> {
  stopRequested = true;
  const cur = (await chrome.storage.local.get(IDEA_JOB_KEY))[IDEA_JOB_KEY] as IdeaJob | undefined;
  if (cur) await chrome.storage.local.set({ [IDEA_JOB_KEY]: { ...cur, running: false, stopped: true, finishedAt: Date.now() } });
}

/** Runs in the service worker so it survives page navigation; progress lives in chrome.storage.local. */
export async function runIdeaJob(ids: string[], platforms: Platform[], removeAfter: boolean, router?: RouterLike): Promise<IdeaJob> {
  const job: IdeaJob = { running: true, total: ids.length * platforms.length, done: 0, queued: 0, failed: [], removed: 0, startedAt: Date.now() };
  stopRequested = false;
  const save = () => {
    if (stopRequested) Object.assign(job, { stopped: true, running: false });
    return chrome.storage.local.set({ [IDEA_JOB_KEY]: { ...job, updatedAt: Date.now() } });
  };
  const stopped = async () => {
    if ((await getSettings()).automation?.pausedAll) stopRequested = true; // emergency stop
    return stopRequested;
  };
  await save();
  const ok = new Set<string>();
  for (const platform of platforms) {
    if (await stopped()) break;
    const base = job.done;
    try {
      const r = await queueIdeas(ids, {
        platform,
        router,
        stopped,
        onProgress: (n) => {
          job.done = base + n;
          void save();
        },
      });
      job.queued += r.queued;
      job.failed.push(...r.failed.map((f) => `${platform}: ${f}`));
      r.queuedIds.forEach((x) => ok.add(x));
    } catch (e) {
      job.failed.push(`${platform}: ${(e as Error).message}`);
    }
    if (!stopRequested) job.done = base + ids.length;
    await save();
  }
  if (removeAfter && ok.size) {
    await db.ideas.bulkDelete([...ok]);
    job.removed = ok.size;
  }
  job.running = false;
  job.finishedAt = Date.now();
  await save();
  return job;
}
