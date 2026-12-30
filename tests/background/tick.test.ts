import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];

const m = vi.hoisted(() => ({ dueCount: 0, pausedAll: false }));

vi.mock('@/services/cloud/sync', () => ({
  installSyncHooks: () => {},
  markSettingsDirty: () => {},
  syncNow: vi.fn(async (budget?: number) => { calls.push(budget ? `sync:${budget}` : 'sync'); }),
}));
vi.mock('@/services/cloud/leader', () => ({ holdsPublisherLease: vi.fn(async () => true) }));
vi.mock('@/services/projects/migrate', () => ({ migrateToProjects: vi.fn(async () => null) }));
vi.mock('@/services/research/select', () => ({ ensureTopics: vi.fn(async () => 0) }));
vi.mock('@/services/publishing/PublishingQueue', () => ({
  autoReorder: async () => 0,
  removeDuplicates: async () => 0,
  repairOrphans: async () => 0,
  recoverOnStartup: async () => {},
  schedulePost: async () => {},
  processDue: vi.fn(async () => { calls.push('publish'); }),
}));
vi.mock('@/services/autopilot/comments', () => ({ automaticComments: vi.fn(async () => { calls.push('comments'); }), commentNow: vi.fn() }));
vi.mock('@/services/autopilot/ownReplies', () => ({ ownReplies: vi.fn(async () => { calls.push('replies'); }) }));
vi.mock('@/services/publishing/rpa/RpaPublisher', () => ({ publishers: {}, scrapeJoinedGroups: vi.fn(), scrapeThreadsProfile: vi.fn(), scrapeThreadsSearch: vi.fn() }));
vi.mock('@/services/publishing/rpa/engine', () => ({ cleanGroupName: (s: string) => s }));
vi.mock('@/services/analytics/engagement', () => ({ refreshEngagement: vi.fn() }));
vi.mock('@/services/content/trending', () => ({ maybeDailyTrending: vi.fn(), researchTrending: vi.fn() }));
vi.mock('@/background/autopilotHooks', () => ({ autopilotHooks: { ensurePlanned: async () => { if (m.pausedAll) calls.push('plan'); }, runSlot: vi.fn(), reviewDecision: vi.fn() } }));
vi.mock('@/services/storage/settings', () => ({
  getSettings: async () => ({ homeProjectId: 'b1', automation: { pausedAll: m.pausedAll }, strategy: { researchFirst: false }, timezone: 'UTC', providers: { ollama: { baseUrl: '' } }, autopilot: { enabled: false, paused: false, windowStart: '00:00', windowEnd: '23:59', dailySummary: false, learnFromEngagement: false }, trendingResearch: false }),
}));
vi.mock('@/services/storage/db', () => ({
  log: async () => {},
  seedIfEmpty: async () => {},
  db: {
    queue: { where: () => ({ belowOrEqual: () => ({ count: async () => m.dueCount }) }) },
    posts: { toArray: async () => [] },
    accounts: { where: () => ({ equals: () => ({ first: async () => undefined }) }) },
    brands: { toArray: async () => [{ id: 'b1', name: 'B' }], get: async () => undefined, toCollection: () => ({ first: async () => undefined }) },
  },
}));

const ev = () => ({ addListener: () => {}, removeListener: () => {} });
const c = globalThis.chrome as unknown as Record<string, Record<string, unknown>>;
Object.assign(c.runtime, { onInstalled: ev(), onStartup: ev(), getPlatformInfo: () => {} });
Object.assign(c.notifications, { onButtonClicked: ev() });

const { tick } = await import('@/background/service-worker');

describe('queue tick order', () => {
  beforeEach(() => {
    calls.length = 0;
    m.dueCount = 0;
    m.pausedAll = false;
  });

  it('publishes after a short sync, then runs the full sync and background work', async () => {
    await tick();
    expect(calls).toEqual(['sync:8000', 'publish', 'sync', 'comments', 'replies']);
  });

  it('skips background scraping while posts are still due', async () => {
    m.dueCount = 1;
    await tick();
    expect(calls).toEqual(['sync:8000', 'publish', 'sync']);
  });

  it('emergency stop: posts that may be live are still checked, no planning and no background work', async () => {
    m.pausedAll = true;
    await tick();
    expect(calls).toEqual(['sync:8000', 'publish', 'sync']);
  });
});
