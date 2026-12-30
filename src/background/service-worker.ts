import { migrateToProjects } from '@/services/projects/migrate';
import { projectScope } from '@/services/projects/scope';
import { openProjectId, stateKey, workingProjects, type WorkProject } from '@/services/autopilot/projects';
import { accountFor } from '@/services/publishing/posts';
import { projectRouter } from '@/services/ai/projectRouter';
import { abortAutopilotCalls } from '@/services/ai/stop';
import { ensureTopics } from '@/services/research/select';
import { IDEA_JOB_KEY, jobIsLive, runIdeaJob, stopIdeaJob, type IdeaJob } from '@/services/content/ideasToQueue';
import { cleanGroupName } from '@/services/publishing/rpa/engine';
import { automaticComments, commentNow } from '@/services/autopilot/comments';
import { uid } from '@/lib/utils';
import { formatInTimeZone } from 'date-fns-tz';
import { maybeDailyTrending, researchTrending } from '@/services/content/trending';
import { scrapeJoinedGroups, scrapeThreadsProfile, scrapeThreadsSearch } from '@/services/publishing/rpa/RpaPublisher';
import { refreshEngagement } from '@/services/analytics/engagement';
import { ownReplies } from '@/services/autopilot/ownReplies';
import { installSyncHooks, markSettingsDirty, syncNow } from '@/services/cloud/sync';
import { holdsPublisherLease } from '@/services/cloud/leader';

installSyncHooks();
import { dailySummary } from '@/services/autopilot/insights';
/**
 * Service worker: owns alarms, the publishing queue, autopilot planning and RPA publishers.
 */
import { topicForPost } from '@/services/content/topics';
import { aiRouter } from '@/services/ai/AIRouter';
import { markUsed, pickMediaForText } from '@/services/media/pick';
import { db, log, seedIfEmpty } from '@/services/storage/db';
import { autoReorder, removeDuplicates, repairOrphans, processDue, recoverOnStartup, schedulePost, type QueueDeps } from '@/services/publishing/PublishingQueue';
import { askLocator, type HealRequest } from '@/services/publishing/rpa/healAsk';
import { publishers } from '@/services/publishing/rpa/RpaPublisher';
import { fingerprint } from '@/services/publishing/fingerprint';
import { autopilotHooks } from './autopilotHooks';
import { changedProjects } from './cadence';
import { syncOllamaOriginRule } from './ollamaOrigin';
import { isTrustedSender } from './sender';
import { ModelRegistry } from '@/services/ai/ModelRegistry';
import { getSettings, updateSettings } from '@/services/storage/settings';
import { BUILD, type SwRequest, type SwResponse } from './messages';
import type { Brand, Post, Settings } from '@/types/models';

const TICK = 'queue-tick';

function notify(title: string, message: string, id?: string, buttons?: { title: string }[]) {
  chrome.notifications.create(id ?? `sp-${Date.now()}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title,
    message: message || ' ',
    ...(buttons ? { buttons, requireInteraction: true } : {}),
  });
}

async function loadMedia(ids: string[]): Promise<Blob[]> {
  // Media files are stored on this device only (not synced). A post is never published with media silently missing:
  // that happens when the post was made on another computer, or the file was removed from the Media Library.
  const items = await db.media.bulkGet(ids);
  const blobs = items.map((m) => m?.blob);
  if (blobs.some((b) => !b)) {
    throw new Error('Media file not on this computer — publish this post from the computer where its image/video was added, or add the file to the Media Library here');
  }
  return blobs as Blob[];
}

export const deps: QueueDeps = {
  publishers,
  notify: (t, m) => notify(t, m),
  loadMedia,
  runSlot: (item, now) => autopilotHooks.runSlot(item, now, { notify }),
  pickTopic: (post) => topicForPost(post, aiRouter),
  canPublish: () => holdsPublisherLease(),
  // A post whose image is not on this computer: the AI picks the best-fitting image from this computer's Media Library.
  replaceMissingMedia: async (post) => {
    const m = await pickMediaForText(post.text, post.topic ? [post.topic] : [], projectRouter(aiRouter, post.brandId), { projectId: post.brandId, productId: post.productId });
    if (!m) return undefined;
    await markUsed(m.id);
    return [m.id];
  },
};

/** Keeps the worker alive while a long RPA run is in progress. */
function keepAlive(): () => void {
  const t = setInterval(() => chrome.runtime.getPlatformInfo(() => undefined), 20_000);
  return () => clearInterval(t);
}

/** Inside the project's autopilot hours, and only while its autopilot runs. */
function inWindow({ settings: s }: WorkProject, now: number): boolean {
  if (!s.autopilot.enabled || s.autopilot.paused) return false;
  const hm = formatInTimeZone(now, s.timezone, 'HH:mm');
  return hm >= s.autopilot.windowStart && hm <= s.autopilot.windowEnd;
}

const trendingFor = (b: Brand, now?: number) =>
  researchTrending(
    { scrape: (q) => scrapeThreadsSearch(q), router: aiRouter },
    { id: b.id, name: b.name, industry: b.industry, summary: `${b.industry}\n${b.description}\nAudience: ${b.audience}` },
    now,
  );

/** Once a day per project, inside the autopilot window, after the queue is idle: trending research → ideas. */
async function dailyTrending(p: WorkProject) {
  const now = Date.now();
  if (!p.settings.trendingResearch || !inWindow(p, now)) return;
  await maybeDailyTrending(formatInTimeZone(now, p.settings.timezone, 'yyyy-MM-dd'), () => trendingFor(p.brand, now), p.id);
}

const ENGAGEMENT_DAY_KEY = 'engagementLastRun';
/** Once a day per project, inside the autopilot window, when the queue is idle: read own Threads profile counters. */
async function dailyEngagement(p: WorkProject) {
  const now = Date.now();
  if (p.settings.autopilot.learnFromEngagement === false || !inWindow(p, now)) return;
  const day = formatInTimeZone(now, p.settings.timezone, 'yyyy-MM-dd');
  const key = await stateKey(ENGAGEMENT_DAY_KEY, p.id);
  if ((await chrome.storage.local.get(key))[key] === day) return;
  const acc = await accountFor('threads', p.id);
  if (!acc?.profileUrl) return;
  await chrome.storage.local.set({ [key]: day });
  await refreshEngagement(() => scrapeThreadsProfile(acc.profileUrl), now, p.id);
}

const SUMMARY_DAY_KEY = 'summaryLastDay';
/** Once a day per project, after its autopilot window ends: a notification with the day's results. */
async function dailySummaryNotice({ id, brand, settings: s }: WorkProject, several: boolean) {
  if (s.autopilot.dailySummary === false || !s.autopilot.enabled) return;
  const now = Date.now();
  if (formatInTimeZone(now, s.timezone, 'HH:mm') < s.autopilot.windowEnd) return;
  const day = formatInTimeZone(now, s.timezone, 'yyyy-MM-dd');
  const key = await stateKey(SUMMARY_DAY_KEY, id);
  if ((await chrome.storage.local.get(key))[key] === day) return;
  await chrome.storage.local.set({ [key]: day });
  const sum = dailySummary((await db.posts.toArray()).filter(await projectScope(id)), day, s.timezone);
  if (sum) notify(several ? `${brand.name} — ${sum.title}` : sum.title, sum.message, several ? `summary:${id}` : 'summary');
}

/** Rows that arrive from another computer or an older version get their project. Runs after every sync. */
const adoptRows = () => migrateToProjects().catch((e: Error) => log('error', 'migration', e.message));

/** The emergency stop for every project. */
const pausedAll = async () => !!(await getSettings()).automation?.pausedAll;

let ticking: Promise<void> | null = null;
let tickStartedAt = 0;
/** A run that hangs (e.g. a stuck browser API call) must not block the queue forever. */
const TICK_STALE_MS = 12 * 60_000;
/** Time budget for the sync that runs before publishing; the rest of the sync runs after. */
const PRE_PUBLISH_SYNC_MS = 8_000;
let tickAgain = false;
export function tick(): Promise<void> {
  if (ticking && Date.now() - tickStartedAt < TICK_STALE_MS) {
    // A run is busy (e.g. a feed check): run once more right after it, so "Publish now" does not wait for the next alarm.
    tickAgain = true;
    return ticking;
  }
  if (ticking) void log('warn', 'scheduler', 'Previous queue run looked stuck — starting a new one');
  tickStartedAt = Date.now();
  const started = tickStartedAt;
  const stop = keepAlive();
  ticking = (async () => {
    try {
      // Cloud: a short sync first (deletions/edits from other devices), then only the device holding the publisher
      // lease posts (never two browsers at once). The full sync runs after publishing, so it never delays a due post.
      await syncNow(PRE_PUBLISH_SYNC_MS);
      await adoptRows();
      if (!(await holdsPublisherLease())) {
        await syncNow();
        await adoptRows();
        return;
      }
      if (await pausedAll()) {
        // Emergency stop: nothing is planned, written or published. Posts that may already be live are still checked.
        await processDue(Date.now(), deps);
        await syncNow().catch((e: Error) => log('warn', 'cloud', e.message));
        await adoptRows();
        return;
      }
      await autopilotHooks.ensurePlanned(Date.now());
      await removeDuplicates(Date.now());
      const fixed = await repairOrphans(Date.now());
      if (fixed) await log('warn', 'queue', `Re-queued ${fixed} scheduled posts that had lost their queue entry`);
      // Automatic queue: posts that collide on the same platform are spread out (only ever moved later).
      const spread = await autoReorder(Date.now());
      if (spread) await log('info', 'queue', `Automatic queue: ${spread} post(s) moved so they do not collide`);
      await processDue(Date.now(), deps);
      await syncNow().catch((e: Error) => log('warn', 'cloud', e.message));
      await adoptRows();
      // Background work (Threads searches, profile scrapes) uses the same automation tab as publishing: it only runs
      // when nothing is due and no "Publish now" is waiting, and stops between steps as soon as that changes.
      const busy = async () => tickAgain || (await db.queue.where('runAt').belowOrEqual(Date.now()).count()) > 0;
      const projects = await workingProjects();
      const background: [string, (p: WorkProject) => Promise<unknown>][] = [
        ['comments', (p) => automaticComments(Date.now(), undefined, { projectId: p.id })],
        ['replies', (p) => ownReplies(Date.now(), { router: aiRouter, scrape: (u) => scrapeThreadsProfile(u, 30) }, p.id)],
        ['summary', (p) => dailySummaryNotice(p, projects.length > 1)],
        ['trending', (p) => dailyTrending(p)],
        ['research', async (p) => (p.settings.strategy.researchFirst && inWindow(p, Date.now()) ? ensureTopics(p.id) : undefined)],
        ['analytics', (p) => dailyEngagement(p)],
      ];
      steps: for (const [area, run] of background) {
        for (const p of projects) {
          if ((await busy()) || (await pausedAll())) break steps;
          await run(p).catch((e: Error) => log('warn', area, e.message, p.id));
        }
      }
    } catch (e) {
      await log('error', 'scheduler', (e as Error).message);
    } finally {
      stop();
      if (tickStartedAt === started) ticking = null;
      if (tickStartedAt === started && tickAgain) {
        tickAgain = false;
        void tick();
      }
    }
  })();
  return ticking;
}

async function setup(startup: boolean) {
  await seedIfEmpty();
  await adoptRows();
  await syncOllamaOriginRule((await getSettings()).providers.ollama.baseUrl).catch((e: Error) => log('warn', 'ollama', e.message));
  if (startup) await recoverOnStartup(Date.now());
  // First run: load local models so Ollama works without visiting AI Providers.
  await ModelRegistry.refresh('ollama').catch(() => undefined);
  const existing = await chrome.alarms.get(TICK);
  if (!existing) await chrome.alarms.create(TICK, { periodInMinutes: 1, delayInMinutes: 0.1 });
  void tick();
}

chrome.runtime.onInstalled.addListener(() => void setup(true));
chrome.runtime.onStartup.addListener(() => void setup(true));
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === TICK) void tick();
});

chrome.notifications.onButtonClicked.addListener((id, idx) => {
  if (id.startsWith('review:')) void autopilotHooks.reviewDecision(id.slice(7), idx === 0, { notify }).then(() => tick());
});

// Re-plan autopilot slots whenever its settings change (pause/resume, cadence, windows…).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  markSettingsDirty(changes.settings.newValue);
  type S = { providers?: { ollama?: { baseUrl?: string } } } | undefined;
  const oldHost = (changes.settings.oldValue as S)?.providers?.ollama?.baseUrl;
  const newHost = (changes.settings.newValue as S)?.providers?.ollama?.baseUrl;
  if (newHost && newHost !== oldHost) void syncOllamaOriginRule(newHost);
  const before = changes.settings.oldValue as Settings | undefined;
  const after = changes.settings.newValue as Settings | undefined;
  if (after?.automation?.pausedAll && !before?.automation?.pausedAll) abortAutopilotCalls();
  if (before?.automation?.pausedAll && after && !after.automation?.pausedAll) void tick();
  const changed = changedProjects(before, after);
  if (!changed || changed.length) void autopilotHooks.replan(Date.now(), changed);
});

async function stopRefusal(): Promise<SwResponse | undefined> {
  const s = await getSettings();
  if (!s.automation?.pausedAll) return undefined;
  return { ok: false, message: s.language === 'en' ? 'Emergency stop is on. Resume automation first.' : 'Berhenti darurat sedang aktif. Lanjutkan otomatisasi dulu.' };
}

async function handle(msg: SwRequest): Promise<SwResponse> {
  switch (msg.type) {
    case 'checkLogin': {
      const acc = await accountFor(msg.platform, msg.brandId ?? (await openProjectId()));
      if (!acc) return { ok: false, message: 'Save the account first' };
      const r = await publishers[msg.platform].preflight(acc);
      return { ok: r.ok, message: r.ok ? 'Logged in as the configured account' : r.reason };
    }
    case 'checkGroup': {
      const g = await db.groups.get(msg.groupId);
      if (!g) return { ok: false, message: 'Group not found' };
      const r = await publishers.fbgroup.preflight({ id: g.id, platform: 'fbgroup', name: g.name, profileUrl: g.url });
      return { ok: r.ok, message: r.ok ? 'You can post in this group' : r.reason };
    }
    case 'dryRun': {
      const brandId = (msg.groupId ? (await db.groups.get(msg.groupId))?.brandId : undefined) ?? msg.brandId ?? (await openProjectId());
      const acc =
        msg.platform === 'fbgroup'
          ? msg.groupId
            ? { id: '' }
            : undefined
          : await accountFor(msg.platform, brandId);
      if (!acc) return { ok: false, message: msg.platform === 'fbgroup' ? 'Pick a group first' : 'Save the account first' };
      const now = Date.now();
      const temp: Post = {
        id: 'dry-run',
        platform: msg.platform,
        accountId: acc.id,
        brandId,
        groupId: msg.groupId,
        text: msg.text,
        mediaIds: msg.mediaIds ?? [],
        status: 'processing',
        fingerprint: fingerprint(msg.text),
        source: 'manual',
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      };
      if (msg.platform === 'threads') temp.topic = await topicForPost(temp, aiRouter).catch(() => undefined);
      const r = await publishers[msg.platform].publish(temp, await loadMedia(temp.mediaIds), { dryRun: true });
      await log('info', 'dry-run', `${msg.platform}: ${r.status}${'reason' in r && r.reason ? ` — ${r.reason}` : ''}`);
      return r.status === 'dry-run'
        ? { ok: true, message: `Composer filled, Post was NOT clicked. ${'note' in r && r.note ? `${r.note}. ` : ''}Check the automation tab, then close it.` }
        : { ok: false, message: 'reason' in r ? r.reason : r.status };
    }
    case 'commentNow': {
      const refused = await stopRefusal();
      if (refused) return refused;
      const stop = keepAlive();
      try {
        const message = await commentNow(msg.ideaId, undefined, msg.brandId ?? (await openProjectId()));
        void tick();
        return { ok: message.startsWith('Reply queued'), message };
      } finally {
        stop();
      }
    }
    case 'publishNow': {
      const refused = await stopRefusal();
      if (refused) return refused;
      await schedulePost(msg.postId, new Date(), { immediate: true });
      void tick();
      return { ok: true, message: 'Publishing started — you will get a notification' };
    }
    case 'queueIdeas': {
      const refused = await stopRefusal();
      if (refused) return refused;
      const cur = (await chrome.storage.local.get(IDEA_JOB_KEY))[IDEA_JOB_KEY] as IdeaJob | undefined;
      if (jobIsLive(cur)) return { ok: false, message: 'A queue job is already running — wait, or press Stop' };
      const stop = keepAlive();
      void runIdeaJob(msg.ids, msg.platforms, msg.removeAfter, aiRouter)
        .then((j) => notify('Ideas queued', `Scheduled ${j.queued} posts${j.failed.length ? `, ${j.failed.length} failed` : ''}`))
        .catch((e: Error) => log('error', 'research', e.message))
        .finally(stop);
      return { ok: true, message: 'Started in the background' };
    }
    case 'stopIdeaJob':
      await stopIdeaJob();
      return { ok: true };
    case 'scanGroups': {
      try {
        const brandId = msg.brandId ?? (await openProjectId()); // fixed before the scan: another project may be opened meanwhile
        const mine = await projectScope(brandId);
        const found = await scrapeJoinedGroups();
        // Tidy names saved by an earlier scan ("…Last active 3 days ago").
        for (const g of await db.groups.toArray()) {
          const n = cleanGroupName(g.name);
          if (n && n !== g.name) await db.groups.update(g.id, { name: n });
        }
        if (!found.length) return { ok: false, message: 'No groups found — are you logged in to Facebook and a member of any group?' };
        const existing = new Set((await db.groups.toArray()).filter(mine).map((g) => g.url.replace(/\/$/, '').toLowerCase()));
        const fresh = found.filter((g) => !existing.has(g.url.toLowerCase()));
        // Saved disabled: nothing is posted to a group until you switch it on.
        await db.groups.bulkAdd(fresh.map((g) => ({ id: uid(), ...(brandId ? { brandId } : {}), name: g.name, url: g.url, rules: '', enabled: false })));
        return { ok: true, message: `Found ${found.length} joined groups, ${fresh.length} new saved (disabled — switch on the ones to post in).` };
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
    }
    case 'researchTrending': {
      const brandId = msg.brandId ?? (await openProjectId());
      const b = brandId ? await db.brands.get(brandId) : undefined;
      if (!b) return { ok: false, message: 'Add a brand in Brand Knowledge first' };
      try {
        const ideas = await trendingFor(b);
        return { ok: true, message: `${ideas.length} trending ideas saved (autopilot uses them next): ${ideas.map((i) => i.title).join(' · ')}` };
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
    }
    case 'build':
      return { ok: true, status: BUILD };
    case 'tick':
      void tick();
      return { ok: true };
    case 'replanAutopilot':
      await autopilotHooks.replan(Date.now(), msg.brandId ? [msg.brandId] : undefined);
      return { ok: true };
    case 'pauseAll':
      await updateSettings({ automation: { pausedAll: true } });
      abortAutopilotCalls();
      await log('warn', 'autopilot', 'Emergency stop: all automation stopped');
      return { ok: true };
    case 'resumeAll':
      await updateSettings({ automation: { pausedAll: false } });
      await log('info', 'autopilot', 'Automation resumed');
      void tick();
      return { ok: true };
    case 'reviewDecision':
      await autopilotHooks.reviewDecision(msg.postId, msg.approve, { notify });
      return { ok: true };
  }
}

// This shortcut has exactly one destination and no access to privileged dashboard commands.
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg?.type !== 'open-whatsapp-assistant' || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !sender.tab?.active || !sender.url?.startsWith('https://web.whatsapp.com/')) return false;
  const windowId = sender.tab.windowId;
  const url = chrome.runtime.getURL('src/dashboard/index.html#/whatsapp');
  const fallback = () => chrome.tabs.query({ windowId }).then((tabs) => {
    const existing = tabs.find((tab) => tab.url === url);
    return existing?.id == null ? chrome.tabs.create({ windowId, url }) : chrome.tabs.update(existing.id, { active: true });
  });
  const opening = chrome.sidePanel?.open ? chrome.sidePanel.open({ windowId }).catch(fallback) : fallback();
  void opening.then(() => respond(true), () => respond(false));
  return true;
});

const HEAL_SITES: Partial<Record<string, RegExp>> = {
  threads: /^https:\/\/([\w-]+\.)*threads\.(com|net)\//,
  fbgroup: /^https:\/\/([\w-]+\.)*facebook\.com\/groups\//,
};
/** The only request a social-media page script may make: which element is the renamed button? The answer is a number. */
chrome.runtime.onMessage.addListener((msg: HealRequest, sender, respond) => {
  if (msg?.type !== 'rpa-heal' || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !HEAL_SITES[msg.platform]?.test(sender.url ?? '') || !Array.isArray(msg.elements)) return false;
  void askLocator(msg.platform, msg.step, msg.elements.slice(0, 40)).then(respond, () => respond(-1));
  return true;
});

chrome.runtime.onMessage.addListener((msg: SwRequest & { __rpa?: true }, sender, sendResponse) => {
  // RPA traffic goes SW → content script only; accept requests only from our own extension pages.
  if (msg?.__rpa || !isTrustedSender(sender, chrome.runtime.id, chrome.runtime.getURL(''))) return false;
  handle(msg)
    .then(sendResponse)
    .catch((e: Error) => sendResponse({ ok: false, message: e.message }));
  return true;
});
