import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { db, log } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { markUsed } from '@/services/media/pick';
import { uid } from '@/lib/utils';
import { ownedBy } from '@/services/projects/scope';
import type { Platform, Post, QueueItem, Settings } from '@/types/models';
import { accountKeys, groupKeys } from './accountKey';
import type { Publisher, PublishResult } from './Publisher';
import { MAX_ATTEMPTS, nextRetryAt } from './RetryManager';
import { mayBeLive } from './failure';
import { normalizeText } from './fingerprint';
import { platformLabel } from '@/lib/platform';

export const LOCK_MS = 5 * 60_000;
/** One RPA run (open, preflight, compose, confirm) can take several minutes. */
export const PUBLISH_LOCK_MS = 15 * 60_000;
export const MISSED_TOLERANCE_MS = 5 * 60_000;
export const SKIP_LATE_MS = 2 * 60 * 60_000;
const DEDUPE_MS = 7 * 24 * 60 * 60_000;
/** Minimum gap between two replies (replies don't count toward the gap of normal posts). */
const REPLY_GAP_MINUTES = 10;
/** Duplicates only matter in the same place: root posts vs root posts, a reply vs replies to the same comment. */
const sameTarget = (a: Post, b: Post) => (a.replyTo ?? '') === (b.replyTo ?? '');
const DAY_MS = 24 * 60 * 60_000;

export interface QueueDeps {
  publishers: Record<Platform, Publisher>;
  notify: (title: string, message: string) => void;
  loadMedia: (ids: string[]) => Promise<Blob[]>;
  /** autopilot slot runner (Task 13); slot items are ignored when absent */
  runSlot?: (item: QueueItem, now: number) => Promise<void>;
  /** Threads: choose a topic for a post that has none (AI); undefined = no topic */
  pickTopic?: (post: Post) => Promise<string | undefined>;
  /** cloud: re-checks/renews the single-publisher lease right before each post; false = do not post */
  canPublish?: () => Promise<boolean>;
  /** a post's image is not on this computer: let the AI choose a fitting one from the Media Library (ids), or undefined */
  replaceMissingMedia?: (post: Post) => Promise<string[] | undefined>;
}

export function zonedToUtc(local: string, timezone: string): Date {
  return fromZonedTime(local, timezone);
}

const label = (p: Platform) => platformLabel(p);
/** Project and product of a post, for its queue entry. */
const ownerOf = (p: Post) => ({ ...(p.brandId ? { brandId: p.brandId } : {}), ...(p.productId ? { productId: p.productId } : {}) });
/** The emergency stop for every project. */
const stopped = async () => !!(await getSettings()).automation?.pausedAll;

/** Instagram feed posts need exactly one image or video (no text-only posts, no carousel yet). */
/** Shortest caption fingerprint that can safely identify our own Instagram post on the profile. */
export const MIN_VERIFY_CHARS = 20;

export function instagramMediaError(post: Pick<Post, 'platform' | 'mediaIds'> & { fingerprint?: string }): string | null {
  if (post.platform !== 'instagram') return null;
  if (post.mediaIds.length === 0) return 'Instagram posts need an image — pick one first';
  if (post.mediaIds.length > 1) return 'Instagram: only one image per post for now (no carousel yet)';
  if (post.fingerprint !== undefined && post.fingerprint.length < MIN_VERIFY_CHARS) {
    return `Instagram caption needs at least ${MIN_VERIFY_CHARS} letters of normal text (not only hashtags, emoji or links) — it is used to confirm the post on your profile`;
  }
  return null;
}

export async function schedulePost(postId: string, at: Date, opts: { immediate?: boolean } = {}): Promise<void> {
  await db.transaction('rw', db.posts, db.queue, async () => {
    const post = await db.posts.get(postId);
    if (!post) throw new Error('Post not found');
    if (post.status === 'published') throw new Error('Post is already published');
    const igError = instagramMediaError(post);
    if (igError) throw new Error(igError);
    await db.queue.where('postId').equals(postId).delete();
    await db.posts.update(postId, { status: 'scheduled', scheduledAt: at.getTime(), attempts: 0, error: undefined, nextRetryAt: undefined, updatedAt: Date.now() });
    await db.queue.add({ ...ownerOf(post), id: uid(), kind: 'post', platform: post.platform, postId, runAt: at.getTime(), ...(opts.immediate ? { immediate: true } : {}) });
  });
}

/**
 * Retry of a failed post. When it may already be live it goes back to 'verifying': the queue looks at the feed first and
 * sends it again only where a missing post is proof (Threads and Facebook Page), never for replies, groups or Instagram.
 */
export async function retryFailed(postId: string, at: Date): Promise<'resend' | 'check'> {
  return db.transaction('rw', db.posts, db.queue, async () => {
    const uncertain = mayBeLive((await db.posts.get(postId))?.error);
    await schedulePost(postId, at);
    if (uncertain) await db.posts.update(postId, { status: 'verifying' });
    return uncertain ? 'check' : 'resend';
  });
}

export async function cancel(postId: string): Promise<void> {
  await db.transaction('rw', db.posts, db.queue, async () => {
    const post = await db.posts.get(postId);
    if (!post) return;
    if (post.status === 'processing' || (await isBeingWorkedOn(postId))) throw new Error('Post is being published right now and cannot be cancelled');
    // 'verifying' (waiting for a feed check) may be cancelled: nothing is posted again, the checks just stop.
    await db.queue.where('postId').equals(postId).delete();
    if (post.status !== 'published') await db.posts.update(postId, { status: 'cancelled', updatedAt: Date.now() });
  });
}

/** A queue item of this post is locked by a running publish / feed check right now. */
export async function isBeingWorkedOn(postId: string, now = Date.now()): Promise<boolean> {
  return (await db.queue.where('postId').equals(postId).toArray()).some((q) => !!q.lockedUntil && q.lockedUntil > now);
}

/**
 * "Mark as published": the user saw the post live (e.g. one the app cannot find on the feed). Only for posts that
 * are waiting or verifying and not being worked on right now. Returns how many were marked.
 */
export async function markPublishedByUser(postIds: string[], now = Date.now()): Promise<number> {
  return db.transaction('rw', db.posts, db.queue, async () => {
    let n = 0;
    for (const id of postIds) {
      const post = await db.posts.get(id);
      if (!post || !['verifying', 'scheduled'].includes(post.status) || (await isBeingWorkedOn(id, now))) continue;
      await db.queue.where('postId').equals(id).delete();
      await db.posts.update(id, { status: 'published', publishedAt: post.publishedAt ?? now, error: undefined, nextRetryAt: undefined, paused: undefined, note: 'Marked as published by you', updatedAt: now });
      n++;
    }
    return n;
  });
}

/** Minimum minutes between two posts on a platform (Instagram: never below its own safety minimum). */
export function gapMinutes(platform: Platform, s: { minGapMinutes: number; groupGapMinutes: number }): number {
  return platform === 'fbgroup' ? s.groupGapMinutes : platform === 'instagram' ? Math.max(s.minGapMinutes, INSTAGRAM_MIN_GAP_MINUTES) : Math.max(10, s.minGapMinutes);
}

type GapSettings = Pick<Settings, 'minGapMinutes' | 'groupGapMinutes'>;

/**
 * First moment `post` may follow the given earlier posts of the same account. Projects sharing the account may use
 * different gaps: the longer one of the two posts counts.
 */
function earliestAfter(post: Post, earlier: { at: number; gap: GapSettings }[], own: GapSettings): { until: number; gapMs: number } {
  const ms = gapMinutes(post.platform, own) * 60_000;
  let best = { until: 0, gapMs: ms };
  for (const e of earlier) {
    const gapMs = Math.max(ms, gapMinutes(post.platform, e.gap) * 60_000);
    if (e.at + gapMs > best.until) best = { until: e.at + gapMs, gapMs };
  }
  return best;
}

/** Settings of every project that owns one of these posts, by brandId. */
async function settingsOf(posts: Pick<Post, 'brandId'>[]): Promise<(p: Pick<Post, 'brandId'>) => Settings> {
  const map = new Map<string | undefined, Settings>();
  for (const id of new Set(posts.map((p) => p.brandId))) map.set(id, await getSettings(id));
  return (p) => map.get(p.brandId)!;
}

/**
 * "Auto re-order": spreads the waiting posts of each social account at its gap, starting from now (or from the last
 * published post + gap), keeping their current order. Projects that share an account are spread together. Paused posts,
 * replies, posts being published or checked, and posts already planned later than their new slot are left as they are.
 * Returns how many posts were moved.
 */
export async function autoReorder(now = Date.now()): Promise<number> {
  if (await stopped()) return 0; // waiting posts keep their time during an emergency stop
  const keyOf = await accountKeys();
  const settings = await settingsOf([{}, ...(await db.brands.toCollection().primaryKeys()).map((brandId) => ({ brandId })), ...(await db.posts.where('status').anyOf('scheduled', 'published').toArray())]);
  return db.transaction('rw', db.posts, db.queue, db.brands, async () => {
    const archived = new Set((await db.brands.toArray()).filter((b) => b.archivedAt).map((b) => b.id));
    // Autopilot posts on hold keep their own time until autopilot runs again.
    const held = (p: Post) => {
      const a = (settings(p) ?? settings({})).autopilot;
      return archived.has(p.brandId ?? '') || (p.source === 'autopilot' && (!a.enabled || a.paused));
    };
    const waiting = (await db.posts.where('status').equals('scheduled').toArray()).filter((p) => !p.paused && !p.replyTo && !held(p));
    const published = waiting.length ? (await db.posts.where('status').equals('published').toArray()).filter((p) => !p.replyTo && !!p.publishedAt) : [];
    let moved = 0;
    for (const key of new Set(waiting.map(keyOf))) {
      // Latest post per project: the one that decides when the next may go out.
      const last = new Map<string | undefined, number>();
      for (const p of published) if (keyOf(p) === key) last.set(p.brandId, Math.max(last.get(p.brandId) ?? 0, p.publishedAt!));
      const list = waiting.filter((p) => keyOf(p) === key).sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0) || a.createdAt - b.createdAt);
      for (const p of list) {
        const q = await db.queue.where('postId').equals(p.id).first();
        if (!q || (q.lockedUntil && q.lockedUntil > now)) continue; // being worked on right now
        if (q.immediate) continue; // "Publish now": the user asked for it now — never move it later
        const own = settings(p) ?? settings({});
        const { until } = earliestAfter(p, [...last].map(([brandId, at]) => ({ at, gap: settings({ brandId }) ?? own })), own);
        // First slot is NOW (not later): this runs every scheduler cycle, so a due post must stay due.
        // A post already planned later than its slot keeps its own (later) time.
        const at = Math.max(now, until, p.scheduledAt ?? 0);
        if (at !== q.runAt || at !== p.scheduledAt) {
          await db.queue.update(q.id, { runAt: at });
          await db.posts.update(p.id, { scheduledAt: at, nextRetryAt: undefined, error: p.error?.startsWith('Waiting:') ? undefined : p.error, updatedAt: now });
          moved++;
        }
        last.set(p.brandId, at);
      }
    }
    return moved;
  });
}

/**
 * Pauses or resumes posts. A paused post keeps its place in the queue but is never published until resumed.
 * Only waiting posts are changed (one being published right now cannot be paused). Returns how many changed.
 */
export async function setPaused(postIds: string[], paused: boolean, now = Date.now()): Promise<number> {
  return db.transaction('rw', db.posts, db.queue, async () => {
    let n = 0;
    for (const id of postIds) {
      const post = await db.posts.get(id);
      if (!post || post.status !== 'scheduled' || !!post.paused === paused) continue;
      await db.posts.update(id, { paused: paused || undefined, updatedAt: now });
      // Resumed: due again right away (the gap rules still apply).
      if (!paused) await db.queue.where('postId').equals(id).modify((q) => { if (q.runAt > now && (post.scheduledAt ?? 0) <= now) q.runAt = now; });
      n++;
    }
    return n;
  });
}

/** Atomically claims due, unlocked items. Concurrent callers never get the same item. */
async function claimDue(now: number, checksOnly: boolean): Promise<QueueItem[]> {
  return db.transaction('rw', db.queue, db.posts, async () => {
    let due = await db.queue.where('runAt').belowOrEqual(now).toArray();
    // Emergency stop: only posts that may already be live are looked at; everything else keeps its time.
    if (checksOnly) {
      const posts = await db.posts.bulkGet(due.map((q) => q.postId ?? ''));
      due = due.filter((_, i) => posts[i]?.status === 'verifying' || posts[i]?.status === 'processing');
    }
    const free = due.filter((q) => !q.lockedUntil || q.lockedUntil <= now).sort((a, b) => a.runAt - b.runAt);
    for (const q of free) await db.queue.update(q.id, { lockedUntil: now + LOCK_MS });
    return free.map((q) => ({ ...q, lockedUntil: now + LOCK_MS }));
  });
}

/**
 * Items are claimed together but processed one by one, each taking minutes (browser automation, AI). By the time an
 * item's turn comes its lock may have expired and another run (a "stuck" restart) may have taken it — processing it
 * twice let a stale run overwrite the newer status (e.g. a reply marked failed came back as verifying, again and again).
 * Right before processing: still ours → extend the lock; taken or gone → skip.
 */
async function stillOurs(item: QueueItem): Promise<boolean> {
  return db.transaction('rw', db.queue, async () => {
    const cur = await db.queue.get(item.id);
    if (!cur || cur.lockedUntil !== item.lockedUntil) return false;
    const lockedUntil = Date.now() + LOCK_MS;
    await db.queue.update(item.id, { lockedUntil });
    item.lockedUntil = lockedUntil;
    return true;
  });
}

async function finish(itemId: string) {
  await db.queue.delete(itemId);
}
async function release(itemId: string, runAt?: number) {
  await db.queue.update(itemId, { lockedUntil: undefined, ...(runAt ? { runAt } : {}) });
  // Keep the post's shown time in step with when it will really be tried.
  if (runAt) {
    const q = await db.queue.get(itemId);
    if (q?.postId) await db.posts.update(q.postId, { scheduledAt: runAt, updatedAt: Date.now() });
  }
}
/** Puts an item back without changing when it is due. */
async function unlock(itemId: string) {
  await db.queue.update(itemId, { lockedUntil: undefined });
}
async function setPost(id: string, patch: Partial<Post>) {
  await db.posts.update(id, { ...patch, updatedAt: Date.now() });
}

/** Group failures that will not fix themselves on retry. */
/** Minimum time between two Instagram posts, whatever the general gap setting says. */
export const INSTAGRAM_MIN_GAP_MINUTES = 120;

export const PERMANENT_GROUP_FAILURE = /paused|dijeda|not a member|join the group|not found or disabled|posting is turned off/i;

/**
 * A group that can't be posted to is switched off, and its waiting posts move to another enabled group
 * (or are cancelled when there is none), so the queue never retries a dead group.
 */
export async function retireGroup(groupId: string, reason: string, now = Date.now()): Promise<{ moved: number; cancelled: number }> {
  await db.groups.update(groupId, { enabled: false, disabledReason: reason, lastCheckOk: false, lastCheckMessage: reason });
  const all = await db.groups.toArray();
  const home = (await getSettings()).homeProjectId;
  const owner = all.find((g) => g.id === groupId)?.brandId ?? home;
  const others = all.filter((g) => g.enabled && g.id !== groupId && ownedBy(owner, home)(g)); // never another project's group
  const waiting = (await db.posts.where('groupId').equals(groupId).toArray()).filter((p) => p.status === 'scheduled' || (p.status === 'failed' && !mayBeLive(p.error)));
  let moved = 0;
  let cancelled = 0;
  for (const [i, p] of waiting.entries()) {
    if (others.length) {
      await db.posts.update(p.id, { groupId: others[i % others.length].id, status: p.status === 'failed' ? 'scheduled' : p.status, error: undefined, updatedAt: now });
      if (p.status === 'failed') await schedulePost(p.id, new Date(now));
      moved++;
    } else {
      await db.posts.update(p.id, { status: 'cancelled', error: `Group switched off: ${reason}`, updatedAt: now });
      await db.queue.where('postId').equals(p.id).delete();
      cancelled++;
    }
  }
  await log('warn', 'groups', `Group switched off (${reason}); ${moved} posts moved to other groups, ${cancelled} cancelled`, owner);
  return { moved, cancelled };
}

/**
 * A group post that failed every retry with a clear (non-ambiguous) error gets ONE more chance in another enabled
 * group that has not had a post in the last 24 h. Ambiguous posts never move: the text might already be live.
 */
async function tryAnotherGroup(item: QueueItem, post: Post, reason: string, now: number): Promise<boolean> {
  if (post.platform !== 'fbgroup' || !post.groupId || post.status === 'verifying' || /could not confirm/i.test(reason)) return false;
  const tried = [...(post.groupsTried ?? []), post.groupId];
  if (tried.length > 1) return false;
  const since = now - 24 * 3600_000;
  const groups = await db.groups.toArray();
  const keyOf = groupKeys(groups);
  const home = (await getSettings()).homeProjectId;
  const mine = ownedBy(post.brandId ?? home, home);
  const recent = new Set(
    (await db.posts.where('platform').equals('fbgroup').toArray())
      .filter((p) => p.id !== post.id && ((p.status === 'published' && (p.publishedAt ?? 0) > since) || ['scheduled', 'processing', 'verifying'].includes(p.status)))
      .map((p) => keyOf(p.groupId)),
  );
  const next = groups.find((g) => g.enabled && mine(g) && !tried.includes(g.id) && !recent.has(keyOf(g.id)));
  if (!next) return false;
  await finish(item.id);
  await schedulePost(post.id, new Date(now));
  await db.posts.update(post.id, { groupId: next.id, groupsTried: tried, error: undefined, note: `Moved from another group after: ${reason}`.slice(0, 300) });
  await log('warn', 'groups', `Group post failed ${MAX_ATTEMPTS}× (${reason}) — moved to “${next.name}”`, post.brandId);
  return true;
}

async function fail(item: QueueItem, post: Post, reason: string, deps: QueueDeps, now: number) {
  if (post.platform === 'fbgroup' && post.groupId && PERMANENT_GROUP_FAILURE.test(reason)) {
    await finish(item.id);
    await setPost(post.id, { status: 'failed', error: reason }); // so retireGroup moves this post too
    await retireGroup(post.groupId, reason, now);
    deps.notify('Facebook Group switched off', reason);
    return;
  }
  if (await tryAnotherGroup(item, post, reason, now)) return;
  await setPost(post.id, { status: 'failed', error: reason });
  await finish(item.id);
  await log('error', 'publish', `${label(post.platform)}: ${reason}`, post.brandId);
  deps.notify(`${label(post.platform)} post failed`, reason);
}

/** Why a slot's project cannot be worked on any more, or null. */
async function projectGone(projectId?: string): Promise<string | null> {
  if (!projectId) return null;
  const b = await db.brands.get(projectId);
  return !b ? 'its project no longer exists' : b.archivedAt ? `project “${b.name}” is archived` : null;
}

export async function processDue(now: number, deps: QueueDeps): Promise<void> {
  const claimed = await claimDue(now, await stopped());
  if (!claimed.length) return;
  const home = (await getSettings()).homeProjectId;

  // Missed-slot rule: among fresh (never attempted) items that are late, keep only the latest per project and platform.
  const postsById = new Map((await db.posts.bulkGet(claimed.map((c) => c.postId ?? ''))).filter(Boolean).map((p) => [p!.id, p!]));
  const isFreshLate = (q: QueueItem) => {
    if (now - q.runAt <= MISSED_TOLERANCE_MS) return false;
    if (q.kind === 'slot') return true;
    const p = postsById.get(q.postId ?? '');
    return !!p && p.status === 'scheduled' && p.attempts === 0;
  };
  const lateKey = (q: QueueItem) => `${q.platform}|${q.kind}|${q.brandId ?? home ?? ''}`;
  const latestLate = new Map<string, QueueItem>();
  for (const q of claimed.filter(isFreshLate)) {
    const cur = latestLate.get(lateKey(q));
    if (!cur || q.runAt > cur.runAt) latestLate.set(lateKey(q), q);
  }

  for (const item of claimed) {
    try {
      if (!(await stillOurs(item))) continue;
      if (item.kind === 'slot') {
        if (await stopped()) {
          await unlock(item.id);
          continue;
        }
        const gone = await projectGone(item.brandId);
        if (gone) {
          await finish(item.id);
          await log('warn', 'autopilot', `${label(item.platform)} slot ${item.slotKey} dropped: ${gone}`, item.brandId);
          continue;
        }
      }
      if (isFreshLate(item)) {
        const tooLate = now - item.runAt > SKIP_LATE_MS;
        // "Only the latest missed slot" applies to autopilot cadence; manual posts are kept and spaced by the min gap.
        const superseded = item.kind === 'slot' && latestLate.get(lateKey(item)) !== item;
        // Late autopilot slots are dropped (a fresh one comes tomorrow); late posts you wrote are still published,
        // spaced by the minimum gap, and their time moves forward.
        if (item.kind === 'slot' && (tooLate || superseded)) {
          // Catch up instead of losing the post: move it to a free catch-up place (max 2 per platform per day).
          const moved = await carryOver(item, now, await getSettings(item.brandId));
          if (moved) {
            await log('info', 'autopilot', `${label(item.platform)} slot ${item.slotKey}: missed (Chrome closed or asleep) — moved to ${new Date(moved).toLocaleString()}`, item.brandId);
            continue;
          }
          // Nothing is lost: a slot has no content yet (it is written when the slot runs). Catch-up places are capped
          // so the cadence never doubles; when they are full the missed slot is simply not used.
          const reason = tooLate
            ? `Skipped: more than 2 h late (Chrome was closed or asleep) and the catch-up places (max ${CATCH_UP_PER_DAY}/day) are full — keep Chrome open during the autopilot window to post every slot`
            : 'Skipped: missed slot superseded by a later one (only the latest missed slot is posted)';
          await finish(item.id);
          await log('info', 'autopilot', `${label(item.platform)} slot ${item.slotKey}: ${reason}`, item.brandId);
          continue;
        }
      }
      if (item.kind === 'slot') {
        if (deps.runSlot) await deps.runSlot(item, now);
        else await release(item.id);
        continue;
      }
      await processPostItem(item, now, deps);
    } catch (e) {
      await log('error', 'queue', `Queue item ${item.id}: ${(e as Error).message}`, item.brandId);
      await release(item.id, now + 2 * 60_000);
    }
  }
}

async function processPostItem(item: QueueItem, now: number, deps: QueueDeps): Promise<void> {
  const post = await db.posts.get(item.postId ?? '');
  // A failed post leaves the queue (Retry / Schedule re-queue it as 'scheduled'); a leftover item must never revive it.
  if (!post || post.status === 'cancelled' || post.status === 'published' || post.status === 'draft' || post.status === 'failed') {
    await finish(item.id);
    return;
  }
  const pub = deps.publishers[post.platform];
  // Paused by the user, or an autopilot post while autopilot is paused/off: keep it waiting, never publish it.
  // (An ambiguous attempt in 'verifying' is still checked below, so it is never lost; it is just not reposted.)
  const s = await getSettings(post.brandId);
  if (s.automation?.pausedAll && post.status === 'scheduled') {
    await unlock(item.id); // emergency stop: keeps its time, also for "Publish now"
    return;
  }
  const archived = !!post.brandId && !!(await db.brands.get(post.brandId))?.archivedAt;
  // "Publish now" / "Comment now": the user asked for it explicitly, so autopilot being off/paused does not hold it.
  const held = !!post.paused || (!item.immediate && (archived || (post.source === 'autopilot' && (!s.autopilot.enabled || s.autopilot.paused))));
  if (post.status === 'scheduled' && held) {
    // Re-check in 5 minutes, but keep the post's own scheduled time (it is shown, and used on resume).
    await db.queue.update(item.id, { lockedUntil: undefined, runAt: now + 5 * 60_000 });
    return;
  }
  if (post.replyTo && post.status === 'scheduled' && !item.immediate) {
    // Replies on our own posts have their own switch; "Automatic comments" covers replies on other people's posts.
    const replySwitchOn = post.replyKind === 'own' ? s.autopilot.ownReplies !== false : s.comments.enabled;
    if (!replySwitchOn || !s.autopilot.enabled || s.autopilot.paused || !s.autopilot.platforms.threads) {
      await release(item.id, now + 5 * 60_000);
      return;
    }
  }

  // Ambiguous previous attempt (unknown result, or a run that died mid-publish): look before (re)posting.
  const ambiguous = post.status === 'verifying' || post.status === 'processing';
  if (ambiguous) {
    let f: { found: boolean; url?: string; pending?: boolean };
    try {
      f = await pub.findExisting(post);
    } catch (e) {
      if ((e as Error).name === 'TabClosedError') {
        await userCancelled(item, post, 'Cancelled: you closed the SocialPilot tab during the feed check. It may already be posted — check your profile.');
        return;
      }
      if ((e as Error).name === 'TargetMissingError') {
        // The group/account was removed or disabled: the feed can never be checked, so stop instead of looping.
        await setPost(post.id, { status: 'failed', error: `${(e as Error).message}. It may already be posted — check before posting again.` });
        await finish(item.id);
        return;
      }
      // Could not look at the feed: never treat that as "not posted". Try the check again later.
      await setPost(post.id, { status: 'verifying', error: `Feed check failed: ${(e as Error).message}` });
      await release(item.id, now + 2 * 60_000);
      return;
    }
    if (f.found) {
      await markPublished(item, post, now, f.url, deps);
      if (f.pending) await setPost(post.id, { note: 'Pending admin approval in the group' });
      return;
    }
    // A missing reply / group post / Instagram post is not proof it was never submitted (collapsed replies, admin
    // moderation, Instagram still processing or pinned posts hiding it): never resend automatically — check again a
    // few times, then ask the user to look.
    if (post.replyTo || post.platform === 'fbgroup' || post.platform === 'instagram' || archived) {
      const checks = post.attempts + 1;
      if (checks > MAX_ATTEMPTS) {
        const where = post.platform === 'instagram' ? 'Check your Instagram profile' : post.replyTo ? 'Check the thread' : post.platform !== 'fbgroup' ? 'Check your profile' : 'It may be waiting for admin approval — check the group';
        await setPost(post.id, { status: 'failed', error: `Not found after several checks. ${where} before posting again.` });
        await finish(item.id);
        await log('warn', 'publish', `${label(post.platform)}: not confirmed; not resent to avoid duplicates`, post.brandId);
        return;
      }
      const what = post.replyTo ? 'Reply' : post.platform === 'fbgroup' ? 'Group post' : `${label(post.platform)} post`;
      await setPost(post.id, { status: 'verifying', attempts: checks, error: `${what} not yet visible; automatic resend disabled to prevent duplicates`, nextRetryAt: now + 30 * 60_000 });
      await release(item.id, now + 30 * 60_000);
      return;
    }
    // Not found while its automation is paused or stopped: keep looking, never post it again now.
    if (held || (await stopped())) {
      await db.queue.update(item.id, { lockedUntil: undefined, runAt: now + 30 * 60_000 });
      return;
    }
    if (post.attempts >= MAX_ATTEMPTS) {
      await fail(item, post, `Could not confirm the post after ${MAX_ATTEMPTS} attempts — check the profile manually before reposting`, deps, now);
      return;
    }
  }

  // Minimum gap between posts of the same account, whichever project they belong to (groups: shorter gap across groups,
  // max 1 per group per 24 h). Replies and root posts keep separate gaps, so replies never hold up scheduled posts.
  const isReply = !!post.replyTo;
  const keyOf = await accountKeys();
  const key = keyOf(post);
  const last = (await db.posts.where('platform').equals(post.platform).filter((p) => p.status === 'published' && !!p.publishedAt && !!p.replyTo === isReply).reverse().sortBy('publishedAt')).filter((p) => keyOf(p) === key);
  if (post.platform === 'fbgroup') {
    const placeOf = groupKeys(await db.groups.toArray());
    const sameGroup = last.find((p) => placeOf(p.groupId) === placeOf(post.groupId));
    if (sameGroup && now - sameGroup.publishedAt! < DAY_MS) {
      const until = sameGroup.publishedAt! + DAY_MS;
      // Shown in Details: without it a deferred "Publish now" looks like nothing happened.
      await setPost(post.id, { scheduledAt: until, nextRetryAt: until, error: `Waiting: this group already got a post in the last 24 h (max 1 per group per day) — next try ${new Date(until).toLocaleString()}. Move it to another group to post now.` });
      await release(item.id, until);
      await log('info', 'queue', 'Facebook Group: deferred — max 1 post per group per 24 h', post.brandId);
      return;
    }
  }
  const latest = [...new Map([...last].reverse().map((p) => [p.brandId, p])).values()]; // newest per project
  const settings = await settingsOf(latest);
  // A reply that was sent but is not confirmed yet is probably live, so it counts for the gap too.
  const unconfirmed = isReply ? (await db.posts.where('status').equals('verifying').toArray()).filter((p) => p.id !== post.id && p.replyTo && keyOf(p) === key) : [];
  const lastReplyAt = Math.max(last[0]?.publishedAt ?? 0, ...unconfirmed.map((p) => p.lastAttemptAt ?? 0));
  const { until: free, gapMs } = isReply
    ? { until: lastReplyAt ? lastReplyAt + REPLY_GAP_MINUTES * 60_000 : 0, gapMs: REPLY_GAP_MINUTES * 60_000 }
    : earliestAfter(post, latest.map((p) => ({ at: p.publishedAt!, gap: settings(p) })), s);
  // "Publish now" skips the gap — except on Instagram, where the 2-hour minimum always applies (account safety).
  if (now < free && (!item.immediate || post.platform === 'instagram')) {
    await setPost(post.id, { nextRetryAt: free, error: `Waiting: min ${gapMs / 60_000} min gap after the last ${label(post.platform)} post` });
    await release(item.id, free);
    await log('info', 'queue', `${label(post.platform)}: deferred to respect ${gapMs / 60_000} min gap`, post.brandId);
    return;
  }

  // An identical post whose outcome is still unclear may already be live: wait for it to resolve.
  const pendingTwin = await db.posts
    .where('fingerprint')
    .equals(post.fingerprint)
    .filter((p) => p.id !== post.id && p.platform === post.platform && keyOf(p) === key && sameTarget(p, post) && (p.status === 'verifying' || p.status === 'processing'))
    .first();
  if (pendingTwin) {
    await release(item.id, now + 5 * 60_000);
    await log('info', 'queue', `${label(post.platform)}: identical post is still being verified — waiting`, post.brandId);
    return;
  }

  // Dedupe against recently published identical content.
  const dup = await db.posts
    .where('fingerprint')
    .equals(post.fingerprint)
    .filter((p) => p.id !== post.id && p.platform === post.platform && keyOf(p) === key && sameTarget(p, post) && p.status === 'published' && (p.publishedAt ?? 0) > now - DEDUPE_MS)
    .first();
  if (dup) {
    // Not a failure: the content is already live, so this copy is simply dropped.
    await setPost(post.id, { status: 'cancelled', error: `Duplicate removed: same text was published ${new Date(dup.publishedAt!).toLocaleString()}`, nextRetryAt: undefined });
    await finish(item.id);
    await log('warn', 'queue', `${label(post.platform)}: duplicate of a published post — removed from the queue`, post.brandId);
    return;
  }

  if (post.platform === 'threads' && !post.replyTo && !post.topic && deps.pickTopic) {
    const topic = await deps.pickTopic(post).catch(() => undefined);
    if (topic) {
      post.topic = topic;
      await setPost(post.id, { topic });
      await log('info', 'topic', `Threads topic: ${topic}`, post.brandId);
    } else {
      // A topic is nice to have, never a reason to stop the post: publish without one.
      await log('warn', 'topic', 'No Threads topic could be chosen (AI unavailable) — posting without a topic.', post.brandId);
    }
  }

  // Writing the topic takes a while: the emergency stop may have been pressed meanwhile.
  if (await stopped()) {
    await unlock(item.id);
    return;
  }

  // Cloud: renew the publishing lease right before posting; if another device took over, do not post.
  if (deps.canPublish && !(await deps.canPublish())) {
    await release(item.id, now + 5 * 60_000);
    await log('info', 'queue', `${label(post.platform)}: another device is publishing now — skipped on this device`, post.brandId);
    return;
  }

  // Facebook Page / Group: look at the feed first. A copy of this text can already be live (an earlier attempt that
  // looked failed, or a twin post) — posting again would create a visible duplicate.
  if ((post.platform === 'facebook' || post.platform === 'fbgroup') && !post.replyTo) {
    const seen = await pub.findExisting(post).catch(() => ({ found: false as const, url: undefined, pending: undefined }));
    if (seen.found) {
      await log('warn', 'queue', `${label(post.platform)}: same text already live — marked published, not posted again`, post.brandId);
      await markPublished(item, post, now, seen.url, deps);
      return;
    }
  }

  const attempts = post.attempts + 1;
  await db.queue.update(item.id, { lockedUntil: Date.now() + PUBLISH_LOCK_MS });
  await setPost(post.id, { status: 'processing', attempts, lastAttemptAt: Date.now(), error: undefined });
  // Media is loaded BEFORE posting: if it cannot be loaded nothing was posted, so this is a plain failure (retried).
  // Replies are sent as text only, so an image on one is neither loaded nor able to stop it.
  let media = await deps.loadMedia(isReply ? [] : post.mediaIds).then(
    (m) => ({ ok: true as const, m }),
    (e: Error) => ({ ok: false as const, reason: e.message }),
  );
  const missing = (m: typeof media) => !m.ok && /not on this computer/i.test(m.reason);
  if (missing(media)) {
    // The image is not on this computer: try once with one the AI picks from this computer's Media Library.
    const ids = await deps.replaceMissingMedia?.(post).catch(() => undefined);
    const again = ids?.length ? await deps.loadMedia(ids).then((m) => m, () => null) : null;
    if (ids && again) {
      post.mediaIds = ids;
      await setPost(post.id, { mediaIds: ids, note: 'Original image was not on this computer — AI picked a matching one from the Media Library' });
      await log('info', 'media', `${label(post.platform)}: missing image replaced by an AI-picked one`, post.brandId);
      media = { ok: true as const, m: again };
    }
  }
  let res: PublishResult;
  if (!media.ok) {
    // Still missing: it will be just as missing on the next try, so stop now instead of retrying 3 times.
    if (missing(media)) {
      await fail(item, { ...post, attempts }, media.reason, deps, now);
      return;
    }
    res = { status: 'failed', reason: media.reason };
  }
  else {
    try {
      res = await pub.publish({ ...post, attempts }, media.m, {});
    } catch (e) {
      res = { status: 'unknown', reason: (e as Error).message };
    }
  }

  if (res.status === 'published') {
    if (res.note) {
      await setPost(post.id, { note: res.note });
      await log('warn', 'topic', `${label(post.platform)}: ${res.note}`, post.brandId);
    }
    await markPublished(item, { ...post, attempts }, now, res.url, deps);
    return;
  }
  if (res.status === 'cancelled') {
    await userCancelled(item, post, res.reason);
    return;
  }
  if (res.status === 'held') {
    // Nothing was sent: not an attempt, and the post keeps its time.
    await setPost(post.id, { status: ambiguous ? 'verifying' : 'scheduled', attempts: post.attempts });
    await unlock(item.id);
    await log('info', 'publish', `${label(post.platform)}: ${res.reason}`, post.brandId);
    return;
  }
  if (res.status === 'dry-run') {
    await fail(item, post, 'Unexpected dry-run result', deps, now);
    return;
  }
  const retryAt = nextRetryAt(attempts, now);
  if (res.status === 'unknown') {
    await setPost(post.id, { status: 'verifying', error: res.reason ?? 'Outcome unclear — will check the feed before retrying', nextRetryAt: retryAt ?? now + 2 * 60_000 });
    await release(item.id, retryAt ?? now + 2 * 60_000);
    await log('warn', 'publish', `${label(post.platform)}: outcome unknown (${res.reason ?? ''}) — verifying`, post.brandId);
    return;
  }
  const permanent = post.platform === 'fbgroup' && PERMANENT_GROUP_FAILURE.test(res.reason ?? '');
  if (retryAt && !permanent) {
    // After an ambiguous attempt every later attempt must look at the feed first, so stay in 'verifying'.
    await setPost(post.id, { status: ambiguous ? 'verifying' : 'scheduled', error: res.reason, nextRetryAt: retryAt });
    await release(item.id, retryAt);
    await log('warn', 'publish', `${label(post.platform)}: attempt ${attempts} failed (${res.reason}); retrying at ${new Date(retryAt).toLocaleTimeString()}`, post.brandId);
  } else {
    await fail(item, { ...post, attempts }, res.reason, deps, now);
  }
}

async function userCancelled(item: QueueItem, post: Post, reason: string) {
  await setPost(post.id, { status: 'cancelled', error: reason, nextRetryAt: undefined });
  await finish(item.id);
  await log('info', 'publish', `${label(post.platform)}: ${reason}`, post.brandId);
}

async function markPublished(item: QueueItem, post: Post, now: number, url: string | undefined, deps: QueueDeps) {
  await setPost(post.id, { status: 'published', publishedAt: Math.max(now, Date.now()), url, error: undefined, attempts: post.attempts, nextRetryAt: undefined });
  await finish(item.id);
  for (const m of post.mediaIds) await markUsed(m);
  await log('info', 'publish', `${label(post.platform)}: published${url ? ` ${url}` : ''}`, post.brandId);
  deps.notify(`Published to ${label(post.platform)}`, post.text.slice(0, 90));
}

/** After a browser/service-worker restart: processing → verifying, stale locks cleared. */
export async function recoverOnStartup(now: number): Promise<void> {
  await db.transaction('rw', db.posts, db.queue, async () => {
    const stuck = await db.posts.where('status').equals('processing').toArray();
    for (const p of stuck) {
      await db.posts.update(p.id, { status: 'verifying', error: 'Interrupted (browser restarted) — checking the feed before retrying', updatedAt: now });
      if (!(await db.queue.where('postId').equals(p.id).count())) {
        await db.queue.add({ ...ownerOf(p), id: uid(), kind: 'post', platform: p.platform, postId: p.id, runAt: now });
      }
    }
    await db.queue.toCollection().modify((q) => {
      delete q.lockedUntil;
    });
  });
}

/**
 * Scheduled/verifying posts whose queue item went missing (e.g. an interrupted run) would wait forever.
 * Re-queue them now; the gap and duplicate rules still apply.
 */
/** Missed autopilot slots are carried over at most this many per platform per day (never doubles the cadence). */
export const CATCH_UP_PER_DAY = 2;
/** Older missed slots are dropped: the content would be stale and the backlog never ends. */
export const CATCH_UP_MAX_AGE_MS = 3 * DAY_MS;

/**
 * Moves a missed autopilot slot to the first free catch-up place inside the autopilot window, today or on one of the
 * next 3 days: places are spread evenly in the window (between the normal slots), max CATCH_UP_PER_DAY per platform
 * per day. Returns the new run time, or null when the slot is too old / autopilot is off / no place is free.
 */
async function carryOver(item: QueueItem, now: number, s: Settings): Promise<number | null> {
  const a = s.autopilot;
  const missedAt = item.missedAt ?? item.runAt;
  if (!a.enabled || a.paused || !a.platforms[item.platform] || now - missedAt > CATCH_UP_MAX_AGE_MS) return null;
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const start = toMin(a.windowStart);
  const end = Math.max(toMin(a.windowEnd), start + 1);
  const taken = (await db.queue.where('platform').equals(item.platform).toArray()).filter(ownedBy(item.brandId ?? s.homeProjectId, s.homeProjectId));
  for (let d = 0; d < 4; d++) {
    const day = formatInTimeZone(now + d * DAY_MS, s.timezone, 'yyyy-MM-dd');
    const used = new Set(taken.filter((q) => q.slotKey?.startsWith(`${day}#c`)).map((q) => q.slotKey));
    for (let k = 0; k < CATCH_UP_PER_DAY; k++) {
      const slotKey = `${day}#c${k}`;
      if (used.has(slotKey)) continue;
      // Catch-up places sit at 1/3 and 2/3 of the window (+20 min so they don't collide with normal slots).
      const minute = Math.round(start + ((k + 1) * (end - start)) / (CATCH_UP_PER_DAY + 1)) + 20;
      let at = fromZonedTime(`${day}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`, s.timezone).getTime();
      if (at <= now) {
        // Today's place already passed: run soon if we are still inside the window, else try the next place/day.
        const endAt = fromZonedTime(`${day}T${a.windowEnd}:00`, s.timezone).getTime();
        if (d > 0 || now + (k + 1) * 15 * 60_000 >= endAt) continue;
        at = now + (k + 1) * 15 * 60_000;
      }
      await db.queue.update(item.id, { runAt: at, slotKey, missedAt, lockedUntil: undefined });
      return at;
    }
  }
  return null;
}

/**
 * Duplicate guard: a waiting post (scheduled / failed) whose text is EXACTLY the same (after normalising spaces,
 * case and punctuation) as another post of the same account and target is cancelled and taken out of the queue.
 * The copy that is already live / in progress, or else the oldest one, is kept. Drafts are never touched.
 * Returns the number removed.
 */
export async function removeDuplicates(now = Date.now()): Promise<number> {
  const posts = (await db.posts.toArray()).filter((p) => p.status !== 'cancelled' && p.status !== 'draft');
  const keyOf = await accountKeys();
  const groups = new Map<string, Post[]>();
  for (const p of posts) {
    const key = `${keyOf(p)}|${p.replyTo ?? ''}|${normalizeText(p.text)}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const live = (p: Post) => ['published', 'processing', 'verifying'].includes(p.status);
  let removed = 0;
  // Copies that are already live are never deleted automatically (irreversible); they are reported once in Logs.
  const reported = new Set(((await chrome.storage.local.get('dupReported')).dupReported as string[] | undefined) ?? []);
  let newReports = 0;
  for (const list of groups.values()) {
    const key = `${list[0].platform}|${list[0].replyTo ?? ''}|${normalizeText(list[0].text)}`; // as saved by older versions
    const published = list.filter((p) => p.status === 'published');
    if (published.length > 1 && !reported.has(key)) {
      reported.add(key);
      newReports++;
      await log('warn', 'queue', `Same text is live ${published.length}× on ${label(published[0].platform)} — delete the extra copies by hand: ${published.map((p) => p.url ?? (p.groupId ? `group ${p.groupId}` : p.id)).join(', ')}`);
    }
  }
  if (newReports) await chrome.storage.local.set({ dupReported: [...reported].slice(-300) });
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const keep = list.find(live) ?? [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
    for (const p of list) {
      if (p.id === keep.id || live(p)) continue;
      await db.posts.update(p.id, { status: 'cancelled', error: `Duplicate removed: same text as another ${label(p.platform)} post`, nextRetryAt: undefined, updatedAt: now });
      await db.queue.where('postId').equals(p.id).delete();
      removed++;
    }
  }
  if (removed) await log('warn', 'queue', `Duplicate guard: removed ${removed} waiting post(s) with exactly the same text on the same platform`);
  return removed;
}

export async function repairOrphans(now: number): Promise<number> {
  return db.transaction('rw', db.posts, db.queue, async () => {
    // Posts that an older version skipped for being late get another chance.
    const skipped = (await db.posts.where('status').equals('failed').toArray()).filter((p) => p.source !== 'autopilot' && /^Skipped: more than 2 h late/.test(p.error ?? ''));
    for (const p of skipped) await db.posts.update(p.id, { status: 'scheduled', error: undefined, attempts: 0, scheduledAt: now, updatedAt: now });
    const live = await db.posts.where('status').anyOf('scheduled', 'verifying').toArray();
    let n = 0;
    for (const p of live) {
      if (await db.queue.where('postId').equals(p.id).count()) continue;
      await db.queue.add({ ...ownerOf(p), id: uid(), kind: 'post', platform: p.platform, postId: p.id, runAt: Math.max(now, p.scheduledAt ?? 0) });
      n++;
    }
    return n;
  });
}
