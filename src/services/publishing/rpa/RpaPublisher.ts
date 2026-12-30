import { noLinkPlatform, stripLinks } from '@/services/content/noLinks';
import { db, log } from '@/services/storage/db';
import { fingerprint } from '../fingerprint';
import type { Account, Platform, Post } from '@/types/models';
import type { FeedTarget, HealSetup, Publisher, PublishResult } from '../Publisher';
import { projectScope } from '@/services/projects/scope';
import { canHeal, type HealReport } from './heal';
import { learnedRules, parkRules, settleParked, settleRules } from './learnedRules';
import type { EngineResult, PreflightResult, ScrapedPost } from './engine';
import { TabDriver, exclusive } from './tabDriver';
import { canonicalThreadUrl } from '@/services/content/comments';
import { getSettings } from '@/services/storage/settings';
import { isSelectorFailure, runMolmoFallback, type MolmoOutcome, type MolmoTask } from './molmoweb';

const CONFIRM_WINDOW_MS = 90_000;
/** A sending step that may also wait for the self-repair model (up to twice a minute-long question). */
const HEAL_STEP_MS = 390_000;

/** The post's account/group is gone or disabled: retrying cannot help until the user fixes Social Accounts. */
export class TargetMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetMissingError';
  }
}
/** How many of the newest Instagram posts are opened to look for ours. */
const INSTAGRAM_RECENT_CHECK = 6;

async function blobToDataUrl(b: Blob): Promise<string> {
  const buf = new Uint8Array(await new Response(b).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${b.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}

export interface Driver {
  open(url: string, opts?: { focus?: boolean; reload?: boolean }): Promise<number>;
  send<T>(tabId: number, msg: unknown, timeoutMs?: number): Promise<T>;
  close(): Promise<void>;
  /** bring the automation tab to the front (Facebook's composer does not open in a throttled background tab) */
  focus?(tabId: number): Promise<void>;
  /** MolmoWeb fallback: screenshot (CSS pixels) and current URL of the tab */
  capture?(tabId: number): Promise<string>;
  url?(tabId: number): Promise<string>;
}

/** Runs the MolmoWeb fallback on a tab; undefined when it is turned off or unavailable. */
export type MolmoRunner = (task: MolmoTask, tabId: number, driver: Driver) => Promise<MolmoOutcome | undefined>;

const defaultMolmo: MolmoRunner = async (task, tabId, driver) => {
  const cfg = (await getSettings()).molmoweb;
  if (!cfg?.enabled || !driver.capture || !driver.url) return undefined;
  return runMolmoFallback(task, cfg, {
    screenshot: () => driver.capture!(tabId),
    url: () => driver.url!(tabId),
    exec: (action) => driver.send<{ ok: boolean; reason?: string }>(tabId, { cmd: 'molmoAct', action }, 60_000),
    fetch: (...a) => fetch(...a),
  });
};

export class RpaPublisher implements Publisher {
  constructor(
    public readonly platform: Platform,
    private driver: Driver = TabDriver as unknown as Driver,
    private confirmWindowMs = CONFIRM_WINDOW_MS,
    private molmo: MolmoRunner = defaultMolmo,
    private molmoAlways: () => Promise<boolean> = async () => {
      const m = (await getSettings()).molmoweb;
      return !!m?.enabled && !!m.alwaysForReplies;
    },
  ) {}

  /**
   * A Threads selector missed a button before anything was sent: reopen the page and let MolmoWeb try.
   * The result is never trusted on its own — 'clicked' and 'unknown' both go through the usual feed check.
   */
  private async molmoRetry(post: Post, acc: Account, failed: string): Promise<{ r: EngineResult; tabId?: number }> {
    const url = post.replyTo ? canonicalThreadUrl(post.replyTo)! : new URL('/intent/post', acc.profileUrl).toString();
    const tabId = await this.driver.open(url, { focus: true });
    const out = await this.molmo({ kind: post.replyTo ? 'reply' : 'post', text: post.text, targetUrl: post.replyTo }, tabId, this.driver);
    if (!out) return { r: { status: 'failed', reason: failed } };
    const r = await this.fromMolmo(post, out, `selector failed (${failed})`, failed);
    return r.status === 'failed' ? { r } : { r, tabId };
  }

  /** MolmoWeb's outcome as an engine result; 'clicked' and 'unknown' still go through the usual feed/reply check. */
  private async fromMolmo(post: Post, out: MolmoOutcome, why: string, prefix?: string): Promise<EngineResult> {
    await log(out.done ? 'info' : 'warn', 'publish', `threads ${post.id}: ${why}; ${out.done ? out.note : out.reason}`).catch(() => undefined);
    if (out.done) return { status: 'clicked', note: out.note };
    const reason = prefix ? `${prefix}; ${out.reason}` : out.reason;
    // Steps were taken: something may have been posted, so check rather than report a failure.
    return out.steps > 0 ? { status: 'unknown', reason } : { status: 'failed', reason };
  }

  /** Where to post: the configured account/Page, or the post's Facebook Group (as a pseudo-account). */
  private async target(post?: Pick<FeedTarget, 'groupId' | 'accountId' | 'brandId'>): Promise<Account> {
    if (this.platform === 'fbgroup') {
      const g = post?.groupId ? await db.groups.get(post.groupId) : undefined;
      if (!g || !g.enabled) throw new TargetMissingError('Facebook Group not found or disabled in Social Accounts');
      return { id: g.id, platform: 'fbgroup', name: g.name, profileUrl: g.url };
    }
    return this.account(post);
  }

  /** The post's own account; when that one was removed, the account its project uses now. Never another project's. */
  private async account(post?: Pick<FeedTarget, 'accountId' | 'brandId'>): Promise<Account> {
    const mine = await projectScope(post?.brandId ?? (await getSettings()).homeProjectId);
    const own = (await db.accounts.where('platform').equals(this.platform).toArray()).filter(mine);
    const acc = own.find((a) => a.id === post?.accountId) ?? own[0];
    const what = this.platform === 'threads' ? 'Threads account' : this.platform === 'instagram' ? 'Instagram account' : 'Facebook Page';
    if (!acc?.profileUrl) throw new Error(`No ${what} configured in Social Accounts`);
    return acc;
  }

  /** Self-repair for this platform, when switched on: the rules for the page, and more time for the step. */
  private async healing(): Promise<{ heal: { heal?: HealSetup }; limit: number[] }> {
    if (!canHeal(this.platform) || !(await getSettings()).selfHeal.enabled) return { heal: {}, limit: [] };
    return { heal: { heal: { rules: (await learnedRules()).filter((r) => r.platform === this.platform) } }, limit: [HEAL_STEP_MS] };
  }

  private async preflightOn(acc: Account): Promise<{ tabId: number; res: PreflightResult }> {
    const { heal, limit } = this.platform === 'fbgroup' ? await this.healing() : { heal: {}, limit: [] };
    let tabId = await this.driver.open(acc.profileUrl);
    let res = await this.driver.send<PreflightResult>(tabId, { cmd: 'preflight', platform: this.platform, account: { profileUrl: acc.profileUrl, pageName: acc.name }, ...heal }, ...limit);
    if (res.switched) {
      tabId = await this.driver.open(acc.profileUrl);
      res = await this.driver.send<PreflightResult>(tabId, { cmd: 'preflight', platform: this.platform, account: { profileUrl: acc.profileUrl, pageName: acc.name } });
      if (res.switched) res = { ok: false, reason: 'Could not switch into the Facebook Page' };
    }
    return { tabId, res };
  }

  preflight(acc: Account): Promise<{ ok: boolean; reason?: string }> {
    return exclusive(async () => {
      try {
        const { res } = await this.preflightOn(acc);
        if (this.platform === 'fbgroup') await db.groups.update(acc.id, { lastCheckOk: res.ok, lastCheckMessage: res.reason ?? 'OK' });
        else await db.accounts.update(acc.id, { lastCheckOk: res.ok, lastCheckAt: Date.now(), lastCheckMessage: res.reason ?? 'OK' });
        return { ok: res.ok, reason: res.reason };
      } catch (e) {
        return { ok: false, reason: (e as Error).message };
      } finally {
        await this.driver.close();
      }
    });
  }

  async publish(post: Post, media: Blob[], opts: { dryRun?: boolean } = {}): Promise<PublishResult> {
    const seen: { report?: HealReport; byMolmo?: boolean } = {};
    const r = await this.publishOnce(post, media, opts, seen);
    // Learned rules are kept only when the post is proven live, and only when they (not MolmoWeb) sent it.
    if (seen.report && canHeal(this.platform) && (r.status === 'published' || r.status === 'failed' || r.status === 'unknown')) {
      const model = (await getSettings()).selfHeal.model;
      const saving = r.status === 'unknown' && !seen.byMolmo
        ? parkRules(post.id, this.platform, seen.report, model)
        : settleRules(this.platform, seen.report, r.status === 'published' && !seen.byMolmo, model);
      await saving.catch((e: Error) => log('warn', 'publish', `learned rules not saved: ${e.message}`));
    }
    return r;
  }

  private publishOnce(post: Post, media: Blob[], opts: { dryRun?: boolean }, seen: { report?: HealReport; byMolmo?: boolean }): Promise<PublishResult> {
    return exclusive(async () => {
      let keepOpen = false;
      let commandSent = false;
      try {
        // Instagram cannot post text only: refuse before opening anything.
        if (this.platform === 'instagram' && media.length === 0) return { status: 'failed', reason: 'Instagram posts need an image or video — add one from the Media Library' };
        if (this.platform === 'instagram' && post.replyTo) return { status: 'failed', reason: 'Replies are not supported on Instagram' };
        const acc = await this.target(post);
        if (post.replyTo && acc.id !== post.accountId) return { status: 'failed', reason: 'Reply account changed; skipped' };
        const startedAt = Date.now(); // our post cannot be older than this
        const pre = await this.preflightOn(acc);
        let tabId = pre.tabId;
        const res = pre.res;
        if (!res.ok) return { status: 'failed', reason: res.reason ?? 'Preflight failed' };
        if (post.replyTo) {
          const target = canonicalThreadUrl(post.replyTo);
          if (this.platform !== 'threads' || !target || !post.replyTargetText) return { status: 'failed', reason: 'Invalid reply target' };
          tabId = await this.driver.open(target, { focus: true });
        } else if (this.platform === 'threads') {
          // Official compose intent: opens the composer directly, independent of where the "create" button sits.
          tabId = await this.driver.open(new URL('/intent/post', acc.profileUrl).toString());
        }
        const files = await Promise.all(
          media.map(async (b, i) => ({ name: `media-${i + 1}.${(b.type.split('/')[1] ?? 'bin').replace('jpeg', 'jpg')}`, type: b.type, dataUrl: await blobToDataUrl(b) })),
        );
        if (this.platform !== 'threads') await this.driver.focus?.(tabId);
        // Last moment to stop: nothing has been sent yet.
        if (!opts.dryRun && (await getSettings()).automation?.pausedAll) return { status: 'held', reason: 'Emergency stop is on — nothing was posted' };
        // "Always MolmoWeb" for comments: the target post is verified first (read-only), then MolmoWeb sends the reply.
        let viaMolmo: EngineResult | undefined;
        let molmoBroken = false;
        if (post.replyTo && this.platform === 'threads' && !opts.dryRun && (await this.molmoAlways())) {
          const v = await this.driver.send<{ ok: boolean; reason?: string }>(tabId, { cmd: 'verifyReply', targetUrl: post.replyTo, targetText: post.replyTargetText! });
          if (!v.ok) return { status: 'failed', reason: v.reason ?? 'Original post could not be verified; reply skipped' };
          commandSent = true;
          const out = await this.molmo({ kind: 'reply', text: post.text, targetUrl: post.replyTo }, tabId, this.driver);
          const viaResult = out && (await this.fromMolmo(post, out, 'MolmoWeb mode'));
          if (viaResult && viaResult.status !== 'failed') viaMolmo = viaResult;
          else {
            // Turned off, or broke before its first step (server down, no screenshot permission): the page is
            // untouched, so the normal selector path below sends the reply.
            commandSent = false;
            molmoBroken = !!out;
          }
        }
        const { heal, limit } = await this.healing();
        commandSent = !opts.dryRun;
        let r = viaMolmo ?? await this.driver.send<EngineResult>(tabId, post.replyTo ? {
          cmd: 'reply',
          input: { targetUrl: post.replyTo, targetText: post.replyTargetText!, text: post.text, dryRun: !!opts.dryRun },
          ...heal,
        } : {
          cmd: 'publish',
          platform: this.platform,
          input: { text: noLinkPlatform(this.platform) ? stripLinks(post.text) : post.text, files, dryRun: !!opts.dryRun, pageName: acc.name, topic: this.platform === 'threads' ? post.topic : undefined },
          ...heal,
        }, ...limit);
        seen.report = r.heal;
        // MolmoWeb fallback: Threads, text only (it cannot upload files), real runs only.
        if (!viaMolmo && !molmoBroken && r.status === 'failed' && this.platform === 'threads' && !opts.dryRun && media.length === 0 && isSelectorFailure(r.reason)) {
          const retry = await this.molmoRetry(post, acc, r.reason);
          r = retry.r;
          seen.byMolmo = true;
          if (retry.tabId != null) tabId = retry.tabId;
        }
        if (r.status === 'dry-run') {
          keepOpen = true; // leave the filled composer for the user to inspect
          if (r.note) return { status: 'dry-run', note: r.note };
          return { status: 'dry-run', note: post.topic ? (r.topicIssue ? `Topic "${post.topic}" not set: ${r.topicIssue}` : `Topic "${post.topic}" set`) : 'No topic chosen' };
        }
        if (r.status === 'failed') return { status: 'failed', reason: r.reason };
        // Evidence written immediately after Share (survives a closed tab during the profile check).
        if (r.status === 'clicked' && r.note) await log('info', 'publish', `${this.platform} ${post.id}: shared — ${r.note}`).catch(() => undefined);
        if (r.status === 'clicked' && r.pending) return { status: 'published', note: 'Pending admin approval in the group' };
        // Instagram safety net: open the newest post; if it went out with an EMPTY caption, add it via ⋯ → Edit.
        if (this.platform === 'instagram' && r.status === 'clicked' && post.text.trim()) {
          const fixed = await this.fixInstagramCaption(acc, noLinkPlatform(this.platform) ? stripLinks(post.text) : post.text, startedAt).catch((e: Error) => ({ ok: false, url: undefined, reason: e.message }));
          if (fixed.ok) return { status: 'published', url: fixed.url, ...(fixed.reason ? { note: fixed.reason } : r.note ? { note: r.note } : {}) };
          await log('warn', 'publish', `instagram ${post.id}: caption check — ${fixed.reason ?? 'not confirmed'}`).catch(() => undefined);
        }
        // Seen in the feed right after Post (same tab) → confirmed now, no extra feed load.
        if (r.status === 'clicked' && r.seen) return { status: 'published', url: r.url };
        // clicked or unknown: confirm on the feed before claiming success
        const found = post.replyTo
          ? await this.driver.send<{ found: boolean; url?: string }>(tabId, { cmd: 'findReply', targetUrl: post.replyTo, profileUrl: acc.profileUrl, fingerprint: post.fingerprint })
          : await this.confirm(acc, post.fingerprint, startedAt);
        if (found.found && 'pending' in found && found.pending) return { status: 'published', note: 'Pending admin approval in the group' };
        if (found.found && r.status === 'clicked' && r.note) return { status: 'published', url: found.url, note: r.note };
        if (found.found) return { status: 'published', url: found.url, ...(post.topic && r.status === 'clicked' && r.topicSet === false ? { note: `Topic "${post.topic}" not set: ${r.topicIssue ?? 'Threads UI'}` } : {}) };
        return { status: 'unknown', reason: r.status === 'unknown' ? r.reason : 'Post not yet visible on the profile/page feed' };
      } catch (e) {
        // Before the publish command nothing can have been posted → failed.
        // After it, the outcome is ambiguous → unknown, and the queue checks the feed before any retry.
        const reason = (e as Error).message;
        if ((e as Error).name === 'TabClosedError') {
          return {
            status: 'cancelled',
            reason: commandSent
              ? 'Cancelled: you closed the SocialPilot tab. It may already have been posted — check your profile.'
              : 'Cancelled: you closed the SocialPilot tab before posting.',
          };
        }
        return commandSent ? { status: 'unknown', reason } : { status: 'failed', reason };
      } finally {
        if (!keepOpen) await this.driver.close();
      }
    });
  }

  /**
   * Feed check. Groups: besides the group feed, "Your content" in the group is checked —
   * Pending (waiting for admin approval) and Published (approved; in a busy group it may be far down the feed).
   * Found in either one counts as success.
   */
  private async lookFor(acc: Account, fp: string, since?: number): Promise<{ found: boolean; url?: string; pending?: boolean }> {
    if (this.platform === 'instagram') return this.lookForInstagram(acc, fp, since);
    // Facebook: the activity log first (newest first, full text), then the feed.
    const fb = this.platform === 'facebook' || this.platform === 'fbgroup';
    if (fb) {
      const cat = this.platform === 'fbgroup' ? 'GROUPPOSTS' : 'MANAGEPOSTSPHOTOSANDVIDEOS';
      const logTab = await this.driver.open(`https://www.facebook.com/me/allactivity?category_key=${cat}`, { reload: true });
      const a = await this.driver
        .send<{ found: boolean; url?: string }>(logTab, { cmd: 'findInActivity', platform: this.platform, fingerprint: fp, groupName: this.platform === 'fbgroup' ? acc.name : undefined })
        .catch(() => ({ found: false as const, url: undefined }));
      if (a.found) return a;
    }
    // Not in the log yet: reload the feed once so a post made seconds ago is really on the page before we look for it.
    const tabId = await this.driver.open(acc.profileUrl, fb ? { reload: true } : undefined);
    const r = await this.driver.send<{ found: boolean; url?: string }>(tabId, { cmd: 'findExisting', platform: this.platform, fingerprint: fp });
    if (r.found || this.platform !== 'fbgroup') return r;
    const base = acc.profileUrl.replace(/\/$/, '');
    const pendingTab = await this.driver.open(`${base}/my_pending_content`);
    const p = await this.driver.send<{ found: boolean; url?: string }>(pendingTab, { cmd: 'findExisting', platform: this.platform, fingerprint: fp });
    if (p.found) return { found: true, pending: true };
    const postedTab = await this.driver.open(`${base}/my_posted_content`);
    const done = await this.driver.send<{ found: boolean; url?: string }>(postedTab, { cmd: 'findExisting', platform: this.platform, fingerprint: fp });
    return done.found ? { found: true, url: done.url } : { found: false };
  }

  /**
   * Instagram's profile grid shows only images, so the newest posts are opened one by one and their caption is
   * compared with the post's fingerprint.
   */
  private async lookForInstagram(acc: Account, fp: string, since?: number, newest = INSTAGRAM_RECENT_CHECK): Promise<{ found: boolean; url?: string }> {
    const tabId = await this.driver.open(acc.profileUrl);
    const { urls } = await this.driver.send<{ urls: string[] }>(tabId, { cmd: 'recentPosts', platform: 'instagram', max: newest });
    for (const url of urls ?? []) {
      const postTab = await this.driver.open(url);
      const r = await this.driver.send<{ found: boolean }>(postTab, { cmd: 'findExisting', platform: 'instagram', fingerprint: fp, since });
      if (r.found) return { found: true, url };
    }
    return { found: false };
  }

  /**
   * Newest Instagram posts (a pinned post can come first): caption already there → ok; otherwise the new post with an
   * EMPTY caption gets it via Edit (fixCaption refuses posts with another caption or older than 10 min).
   */
  private async fixInstagramCaption(acc: Account, text: string, since: number): Promise<{ ok: boolean; url?: string; reason?: string }> {
    const fp = fingerprint(text);
    const tabId = await this.driver.open(acc.profileUrl, { reload: true });
    const { urls } = await this.driver.send<{ urls: string[] }>(tabId, { cmd: 'recentPosts', platform: 'instagram', max: INSTAGRAM_RECENT_CHECK });
    const list = (urls ?? []).slice(0, 3);
    for (const url of list) {
      const t = await this.driver.open(url);
      const r = await this.driver.send<{ found: boolean }>(t, { cmd: 'findExisting', platform: 'instagram', fingerprint: fp, since });
      if (r.found) return { ok: true, url };
    }
    let last = 'newest post not found on the profile';
    for (const url of list) {
      const t = await this.driver.open(url, { focus: true });
      const r = await this.driver.send<{ ok: boolean; reason?: string }>(t, { cmd: 'fixCaption', platform: 'instagram', text }, 120_000);
      if (r.ok) return { ok: true, url, reason: 'Instagram dropped the caption on Share — added afterwards via Edit' };
      last = r.reason ?? last;
    }
    return { ok: false, reason: last };
  }

  private async confirm(acc: Account, fp: string, since?: number): Promise<{ found: boolean; url?: string; pending?: boolean }> {
    const end = Date.now() + this.confirmWindowMs;
    do {
      const r = await this.lookFor(acc, fp, since);
      if (r.found) return r;
      if (Date.now() + 5_000 > end) break;
      await new Promise((res) => setTimeout(res, 5_000));
    } while (Date.now() < end);
    return { found: false };
  }

  async findExisting(post: FeedTarget): Promise<{ found: boolean; url?: string }> {
    const r = await this.lookForExisting(post);
    if (post.id) await settleParked(post.id, r.found).catch((e: Error) => log('warn', 'publish', `learned rules not saved: ${e.message}`));
    return r;
  }

  private lookForExisting(post: FeedTarget): Promise<{ found: boolean; url?: string }> {
    return exclusive(async () => {
      try {
        const acc = await this.target(post);
        if (post.replyTo && !canonicalThreadUrl(post.replyTo)) throw new Error('Invalid reply target');
        if (post.replyTo) {
          const tabId = await this.driver.open(post.replyTo);
          const what = { targetUrl: post.replyTo, profileUrl: acc.profileUrl, fingerprint: post.fingerprint };
          const there = await this.driver.send<{ found: boolean; url?: string }>(tabId, { cmd: 'findReply', ...what });
          if (there.found) return there;
          // A busy conversation shows only some of its replies: our own replies tab lists the newest ones first.
          try {
            const own = await this.driver.open(`${acc.profileUrl.replace(/[?#].*$/, '').replace(/\/$/, '')}/replies`);
            return await this.driver.send<{ found: boolean; url?: string }>(own, { cmd: 'findOwnReply', ...what });
          } catch (e) {
            if ((e as Error).name === 'TabClosedError') throw e;
            await log('warn', 'publish', `threads: replies tab could not be checked (${(e as Error).message})`, post.brandId).catch(() => undefined);
            return { found: false };
          }
        }
        return await this.lookFor(acc, post.fingerprint);
      } finally {
        await this.driver.close();
      }
    });
  }
}

/** Opens a Threads search for each query and reads the top posts (read-only, never posts). */
export function scrapeThreadsSearch(queries: string[], perQuery = 8, driver: Driver = TabDriver as unknown as Driver): Promise<{ query: string; posts: ScrapedPost[] }[]> {
  return exclusive(async () => {
    const out: { query: string; posts: ScrapedPost[] }[] = [];
    try {
      for (const q of queries) {
        const tabId = await driver.open(`https://www.threads.com/search?q=${encodeURIComponent(q)}&serp_type=default`);
        const r = await driver.send<{ posts: ScrapedPost[] }>(tabId, { cmd: 'scrapeFeed', platform: 'threads', max: perQuery });
        out.push({ query: q, posts: r.posts ?? [] });
      }
    } finally {
      await driver.close();
    }
    return out;
  });
}

/** Reads the brand's own Threads profile posts with their counters (read-only, never posts). */
export function scrapeThreadsProfile(profileUrl: string, max = 25, driver: Driver = TabDriver as unknown as Driver): Promise<ScrapedPost[]> {
  return exclusive(async () => {
    try {
      const tabId = await driver.open(profileUrl);
      const r = await driver.send<{ posts: ScrapedPost[] }>(tabId, { cmd: 'scrapeFeed', platform: 'threads', max });
      return r.posts ?? [];
    } finally {
      await driver.close();
    }
  });
}

/** Reads the list of Facebook groups the logged-in user has joined (read-only). */
export function scrapeJoinedGroups(driver: Driver = TabDriver as unknown as Driver): Promise<{ name: string; url: string }[]> {
  return exclusive(async () => {
    try {
      const tabId = await driver.open('https://www.facebook.com/groups/joins/?nav_source=tab');
      const r = await driver.send<{ groups: { name: string; url: string }[] }>(tabId, { cmd: 'scrapeGroups', platform: 'fbgroup' }, 120_000);
      return r.groups ?? [];
    } finally {
      await driver.close();
    }
  });
}

export const publishers: Record<Platform, Publisher> = {
  threads: new RpaPublisher('threads'),
  facebook: new RpaPublisher('facebook'),
  fbgroup: new RpaPublisher('fbgroup'),
  instagram: new RpaPublisher('instagram'),
};
