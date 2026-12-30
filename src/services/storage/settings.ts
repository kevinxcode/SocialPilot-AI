import { PROJECT_KEYS, type Settings } from '@/types/models';

const KEY = 'settings';

export const DEFAULT_SETTINGS: Settings = {
  automation: { pausedAll: false, maxConcurrentAi: 1, dailyCapUsd: 1 },
  strategy: {
    mix: { education: 30, problem: 20, discussion: 15, story: 10, tips: 10, soft: 10, promo: 5 },
    productMode: 'all',
    topicWeights: { audience: 25, pain: 20, useful: 15, engagement: 15, freshness: 10, brand: 10, commercial: 5 },
    topicCooldownDays: 14,
    researchFirst: true,
  },
  personality: {
    preset: 'friendly-pro', assistantName: '', greeting: 'Kak', formality: 40, warmth: 75, humor: 20, emoji: 20, cta: 30, softSelling: 30,
    length: 'short', style: '', avoidWords: '', goodExamples: '', badExamples: '',
  },
  agents: {},
  whatsapp: { answerPending: false, maxReplies: 15, maxMinutes: 60 },
  language: 'id',
  theme: 'system',
  timezone: 'Asia/Jakarta',
  minGapMinutes: 60,
  groupGapMinutes: 30,
  autoPickMedia: true,
  autoTopic: true,
  trendingResearch: true,
  comments: { enabled: true, dailyLimit: 20, gapMinutes: 60 },
  molmoweb: { enabled: false, serverUrl: 'http://localhost:8001', maxSteps: 12, alwaysForReplies: false },
  selfHeal: { enabled: true, model: 'qwen3.8:27b' },
  router: {
    mode: 'auto',
    priority: ['ollama', 'nvidia', 'openrouter'],
    allowPaid: false,
    dailyCapUsd: 1,
  },
  providers: {
    ollama: { enabled: true, baseUrl: 'http://localhost:11434', timeoutMs: 180_000, model: 'qwen3:8b' },
    nvidia: { enabled: false, baseUrl: 'https://integrate.api.nvidia.com/v1', timeoutMs: 60_000 },
    openrouter: { enabled: false, baseUrl: 'https://openrouter.ai/api/v1', timeoutMs: 60_000, model: 'openrouter/free' },
  },
  autopilot: {
    multiAgent: false,
    enabled: false,
    paused: false,
    // Instagram is scheduled by hand for now (not part of autopilot).
    platforms: { threads: true, facebook: true, fbgroup: false, instagram: false },
    postsPerDay: 2,
    groupPostsPerDay: 1,
    windowStart: '09:00',
    windowEnd: '19:00',
    contentTypes: ['educational', 'tips', 'pain-point', 'soft-selling'],
    language: 'id',
    attachMedia: true,
    allowPaid: false,
    dailyCapUsd: 0.5,
    facebookOffsetMinutes: 30,
    reviewWindowMinutes: 0,
    ctaLink: true,
    learnFromEngagement: true,
    dailySummary: true,
    bestTimes: true,
    recycle: true,
    aiImagePick: true,
    ownReplies: true,
    ownRepliesPerDay: 10,
  },
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] };

function merge<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (!patch) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    const b = out[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
      out[k] = merge(b, v as DeepPartial<typeof b>);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

async function baseSettings(): Promise<Settings> {
  const r = await chrome.storage.local.get([KEY, 'commentsLimit20']);
  const stored = r[KEY] as DeepPartial<Settings> | undefined;
  // 2026-12-20: the comment limit default went from 3 to 20 per day. Settings saved with the old default move to the
  // new one; any other value the user chose is kept.
  // Runs once, so a 3 chosen later stays 3.
  if (stored && !r.commentsLimit20) {
    if (stored.comments?.dailyLimit === 3) {
      const next = merge(DEFAULT_SETTINGS, { ...stored, comments: { ...stored.comments, dailyLimit: DEFAULT_SETTINGS.comments.dailyLimit } });
      await chrome.storage.local.set({ [KEY]: next, commentsLimit20: true });
      return next;
    }
    await chrome.storage.local.set({ commentsLimit20: true });
  }
  return merge(DEFAULT_SETTINGS, stored);
}

const pickProject = (s: DeepPartial<Settings>) =>
  Object.fromEntries(PROJECT_KEYS.filter((k) => k in s).map((k) => [k, s[k]])) as DeepPartial<Settings>;

/** Another project than the home one, i.e. one with its own entry in settings.projects. */
const ownsEntry = (base: Settings, projectId?: string): projectId is string =>
  !!projectId && !!base.homeProjectId && projectId !== base.homeProjectId;

function resolve(base: Settings, projectId?: string): Settings {
  if (!ownsEntry(base, projectId)) return base;
  // Never inherits the home project's autopilot, accounts or strategy: a new project starts from the safe defaults.
  const defaults = { ...base, ...pickProject(DEFAULT_SETTINGS), timezone: base.timezone } as Settings;
  return merge(defaults, base.projects?.[projectId] as DeepPartial<Settings> | undefined);
}

/**
 * Settings as seen by one project. Background work MUST pass the projectId stored on its job, never the project that
 * happens to be open in the dashboard. Without projectId: the home project (behaviour before multi-project).
 */
export async function getSettings(projectId?: string): Promise<Settings> {
  return resolve(await baseSettings(), projectId);
}

/** Settings of the project open in the dashboard (UI only). */
export async function getActiveSettings(): Promise<Settings> {
  const base = await baseSettings();
  return resolve(base, base.activeBrandId);
}

/** Project keys in `patch` are saved for `projectId` (default: home project), everything else for the whole app. */
export async function updateSettings(patch: DeepPartial<Settings>, projectId?: string): Promise<Settings> {
  return locked(() => savePatch(patch, projectId));
}

export async function updateActiveSettings(patch: DeepPartial<Settings>): Promise<Settings> {
  return locked(async () => savePatch(patch, (await baseSettings()).activeBrandId));
}

/** Forgets the settings of a deleted project. The home project's settings stay: they are the app's top-level settings. */
export async function removeProjectSettings(projectId: string): Promise<void> {
  await locked(async () => {
    const base = await baseSettings();
    if (!base.projects?.[projectId]) return;
    const projects = { ...base.projects };
    delete projects[projectId];
    await chrome.storage.local.set({ [KEY]: { ...base, projects } });
  });
}

// Coordinate read-modify-write across the dashboard and extension worker.
function locked<T>(work: () => Promise<T>): Promise<T> {
  return globalThis.navigator?.locks ? (navigator.locks.request('socialpilot-settings', work) as Promise<T>) : work();
}

/** An explicit `undefined` clears these optional choices (merge alone ignores undefined). */
function clearUnset(target: DeepPartial<Settings>, patch: DeepPartial<Settings>) {
  if (patch.autopilot && 'model' in patch.autopilot && patch.autopilot.model === undefined) delete target.autopilot?.model;
  if (patch.strategy && 'productId' in patch.strategy && patch.strategy.productId === undefined) delete target.strategy?.productId;
}

async function savePatch(patch: DeepPartial<Settings>, projectId?: string): Promise<Settings> {
  const base = await baseSettings();
  let next: Settings;
  if (ownsEntry(base, projectId)) {
    const shared = Object.fromEntries(Object.entries(patch).filter(([k]) => !(PROJECT_KEYS as readonly string[]).includes(k)));
    const own = merge((base.projects?.[projectId] ?? {}) as DeepPartial<Settings>, pickProject(patch));
    clearUnset(own, patch);
    next = merge(base, shared as DeepPartial<Settings>);
    next = { ...next, projects: { ...next.projects, [projectId]: own as NonNullable<Settings['projects']>[string] } };
  } else {
    next = merge(base, patch);
    clearUnset(next, patch);
  }
  await chrome.storage.local.set({ [KEY]: next });
  return resolve(next, projectId);
}

export type { DeepPartial };
