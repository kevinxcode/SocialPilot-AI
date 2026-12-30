export type Platform = 'threads' | 'facebook' | 'fbgroup' | 'instagram';
export type ProviderId = 'openrouter' | 'ollama' | 'nvidia';
export type RouterMode = 'manual' | 'auto' | 'freeOnly' | 'offline';
export type PostStatus = 'draft' | 'scheduled' | 'processing' | 'verifying' | 'published' | 'failed' | 'cancelled';
export type Language = 'id' | 'en';

/**
 * A PROJECT. One row = one business. The table is still called `brands` so existing data, ids, backups and cloud
 * sync keep working; every other table points to it with `brandId` (= projectId).
 */
export interface Brand {
  id: string;
  name: string;
  website: string;
  affiliateUrl?: string;
  industry: string;
  description: string;
  products: string;
  features: string;
  pricing: string;
  audience: string;
  voice: string;
  strategy: string;
  cta: string;
  prohibitedClaims: string;
  /** small data-URL image */
  logo?: string;
  language?: Language;
  competitors?: string;
  /** set = archived: hidden from the switcher and never automated; nothing is deleted */
  archivedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export type KnowledgeSource = 'website' | 'file' | 'manual' | 'faq' | 'correction';

/** Knowledge levels: no productId = project; productId = product; channel = one channel; sourceType 'correction' = approved correction. */
export interface BrandKnowledge {
  id: string;
  brandId: string;
  title: string;
  content: string;
  createdAt: number;
  productId?: string;
  channel?: Platform | 'whatsapp';
  sourceType?: KnowledgeSource;
  sourceUrl?: string;
  category?: string;
  language?: Language;
  /** starts at 1, +1 on every change (old text goes to knowledgeVersions) */
  version?: number;
  updatedAt?: number;
  verifiedAt?: number;
  expiresAt?: number;
  /** missing = approved (rows saved before this field existed were all approved by the user) */
  approvalStatus?: 'approved' | 'pending' | 'rejected';
  /** 1 = strongest: 1 correction, 2 official product data, 3 website, 4 document, 5 FAQ */
  sourcePriority?: number;
  contentHash?: string;
}

/** Previous text of a knowledge row, for history and rollback. */
export interface KnowledgeVersion {
  id: string;
  knowledgeId: string;
  brandId: string;
  version: number;
  title: string;
  content: string;
  at: number;
}

/** Local embedding cache (device only: never synced or exported, rebuilt when hash or model changes). */
export interface Embedding {
  /** `${ownerType}:${ownerId}` */
  id: string;
  brandId: string;
  model: string;
  hash: string;
  vector: number[];
}

export type ProductType = 'saas' | 'digital' | 'physical' | 'service' | 'subscription' | 'membership' | 'consulting' | 'marketplace' | 'custom';

export interface Product {
  id: string;
  /** project */
  brandId: string;
  name: string;
  type: ProductType;
  active: boolean;
  category?: string;
  summary?: string;
  description?: string;
  logo?: string;
  mediaIds?: string[];
  website?: string;
  landingPage?: string;
  signupUrl?: string;
  purchaseUrl?: string;
  audience?: string;
  problems?: string;
  benefits?: string;
  features?: string;
  usp?: string;
  /** free text exactly as published, e.g. "Rp99.000 / bulan" */
  pricing?: string;
  plans?: string;
  trial?: string;
  promo?: string;
  tutorial?: string;
  competitors?: string;
  keywords?: string[];
  cta?: string;
  /** marketing priority, 1 = first */
  priority: number;
  /** share in weighted content rotation (any non-negative number; shares are relative) */
  weight: number;
  /** last time the user confirmed that price and features are right */
  verifiedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ResearchSource {
  id: string;
  brandId: string;
  kind: 'website' | 'article' | 'trends' | 'search' | 'threads' | 'performance' | 'calendar' | 'faq' | 'competitor' | 'local' | 'customer' | 'monitor';
  productId?: string;
  title: string;
  url?: string;
  excerpt: string;
  fetchedAt: number;
  expiresAt?: number;
}

export type TopicFactor = 'audience' | 'pain' | 'useful' | 'engagement' | 'freshness' | 'brand' | 'commercial';

export interface TopicCandidate {
  id: string;
  brandId: string;
  productId?: string;
  title: string;
  problem: string;
  audience: string;
  reason: string;
  angle: string;
  featureLink?: string;
  platforms: Platform[];
  /** researchSources ids; empty = the topic has no source (penalised and labelled) */
  sourceIds: string[];
  /** 0-1 */
  confidence: number;
  forecast?: { average: number; count: number };
  /** each 0-100 */
  factors: Record<TopicFactor, number>;
  penalties: { reason: string; points: number }[];
  /** 0-100 after penalties */
  score: number;
  status: 'new' | 'approved' | 'used' | 'rejected';
  /** 'local' = no internet source was available */
  origin: 'live' | 'local';
  createdAt: number;
  expiresAt?: number;
  usedAt?: number;
}

export interface Campaign {
  id: string;
  brandId: string;
  name: string;
  objective: string;
  productIds: string[];
  startAt: number;
  endAt: number;
  active: boolean;
  createdAt: number;
}

export type AgentId =
  | 'supervisor' | 'researcher' | 'audience' | 'strategist' | 'writer' | 'knowledge' | 'editor' | 'factchecker'
  | 'platform' | 'visual' | 'publisher' | 'analyst'
  | 'wa-supervisor' | 'wa-service' | 'wa-sales' | 'wa-support' | 'wa-validator' | 'product';

/** One finished (or failed) agent step, for the monitoring pages. Device only. */
export interface AgentRun {
  id: string;
  brandId: string;
  agent: AgentId;
  status: 'completed' | 'rejected' | 'failed' | 'skipped';
  /** decision in plain words; never contains customer messages or keys */
  note: string;
  modelId?: string;
  at: number;
  ms: number;
  inTokens?: number;
  outTokens?: number;
  costUsd?: number | null;
}

/** Health/status of a provider (config incl. keys lives in chrome.storage settings). */
export interface ProviderStatus {
  id: ProviderId;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastLatencyMs?: number;
  lastSuccessAt?: number;
  lastError?: string;
}

export interface AIModel {
  /** compound key `${providerId}:${id}` */
  key?: string;
  id: string;
  providerId: ProviderId;
  name: string;
  isFree: boolean;
  vision: boolean;
  contextLength?: number;
  pricing?: { inPerM: number; outPerM: number };
}

export interface Account {
  id: string;
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  platform: Platform;
  name: string;
  profileUrl: string;
  lastCheckOk?: boolean;
  lastCheckAt?: number;
  lastCheckMessage?: string;
}

/** A Threads "Community or topic" tag. id = normalised name (home project) or `${brandId}:${normalised name}`. */
export interface ThreadsTopic {
  id: string;
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  name: string;
  source: 'ai' | 'manual';
  enabled: boolean;
  uses: number;
  lastUsedAt?: number;
  createdAt: number;
}

/** A Facebook Group the user is a member of. */
export interface FbGroup {
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  /** set when posting failed for a reason that will not fix itself (paused, not a member); the group is switched off */
  disabledReason?: string;
  id: string;
  name: string;
  url: string;
  /** the group's posting rules, given to the AI and shown before posting */
  rules: string;
  enabled: boolean;
  lastCheckOk?: boolean;
  lastCheckMessage?: string;
}

export interface MediaItem {
  id: string;
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  productId?: string;
  name: string;
  type: string;
  size: number;
  /** the file itself (stored on this device only; the Media Library is not synced) */
  blob?: Blob;
  thumb?: string;
  tags: string[];
  category?: string;
  width?: number;
  height?: number;
  lastUsedAt?: number;
  usedCount: number;
  createdAt: number;
}

export interface ContentIdea {
  id: string;
  brandId?: string;
  productId?: string;
  /** topicCandidates id this idea came from */
  topicId?: string;
  title: string;
  body: string;
  kind: string;
  createdAt: number;
}

export interface Post {
  id: string;
  platform: Platform;
  accountId: string;
  /** platform 'fbgroup' only */
  groupId?: string;
  /** fbgroup: groups this post already failed in (moved at most once) */
  groupsTried?: string[];
  brandId?: string;
  productId?: string;
  topicId?: string;
  title?: string;
  text: string;
  mediaIds: string[];
  status: PostStatus;
  scheduledAt?: number;
  publishedAt?: number;
  url?: string;
  /** informational, e.g. "Pending admin approval in the group" */
  note?: string;
  /** Threads topic / community tag */
  topic?: string;
  /** Threads reply target. Preserved across retries; never treat a reply as a root post. */
  replyTo?: string;
  replyTargetText?: string;
  fingerprint: string;
  source: 'manual' | 'autopilot';
  /** paused by the user: stays in the queue but is not published until resumed */
  paused?: boolean;
  attempts: number;
  /** when sending last started; unlike updatedAt it is not moved by later feed checks */
  lastAttemptAt?: number;
  nextRetryAt?: number;
  error?: string;
  contentType?: string;
  providerId?: ProviderId;
  modelId?: string;
  /** Threads only: likes + replies + reposts read from the profile (never estimated) */
  engagement?: number;
  engagementAt?: number;
  /** set when this post was used as the base of a recycled post */
  recycledAt?: number;
  /** autopilot slotKey that recycled this post (Threads + Facebook of that slot share it) */
  recycledSlot?: string;
  /** 'own': a reply to a comment on the brand's own post (not counted as an outreach comment) */
  replyKind?: 'own';
  createdAt: number;
  updatedAt: number;
}

export interface QueueItem {
  id: string;
  kind: 'post' | 'slot';
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  productId?: string;
  platform: Platform;
  postId?: string;
  /** autopilot: `${yyyy-MM-dd}#${index}` — same slotKey is shared by both platforms */
  slotKey?: string;
  contentType?: string;
  runAt: number;
  lockedUntil?: number;
  /** autopilot slot carried over after it was missed: the original time (drops after 3 days) */
  missedAt?: number;
  /** "Publish now": skip the minimum-gap wait */
  immediate?: boolean;
}

export type AgentRole = AgentId;

export interface AIUsage {
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  agent?: AgentRole;
  /** Budget held while in flight or when provider usage is unavailable. */
  estimated?: boolean;
  id: string;
  at: number;
  providerId: ProviderId;
  modelId: string;
  purpose: 'interactive' | 'autopilot';
  inTokens: number;
  outTokens: number;
  costUsd: number | null;
  ok: boolean;
  latencyMs: number;
}

export interface ActivityLog {
  id: string;
  /** project; missing only on rows written by an older version (= home project) */
  brandId?: string;
  at: number;
  level: 'info' | 'warn' | 'error';
  scope: string;
  message: string;
}

export interface ProviderConfig {
  enabled: boolean;
  apiKey?: string;
  baseUrl: string;
  model?: string;
  timeoutMs: number;
  /** NVIDIA: the developer tier is free (rate-limited); treat its models as free */
  freeTier?: boolean;
}

export interface AutopilotSettings {
  multiAgent: boolean;
  agentModels?: Partial<Record<AgentRole, { providerId: ProviderId; modelId: string } | null>>;
  enabled: boolean;
  paused: boolean;
  platforms: Record<Platform, boolean>;
  postsPerDay: number;
  /** own daily target for a platform (threads/facebook); missing or 0 = postsPerDay */
  platformTargets?: Partial<Record<Platform, number>>;
  /** Facebook Group posts per day (each to a different group) */
  groupPostsPerDay?: number;
  windowStart: string; // 'HH:mm'
  windowEnd: string;
  contentTypes: string[];
  language: Language;
  attachMedia: boolean;
  model?: { providerId: ProviderId; modelId: string };
  allowPaid: boolean;
  dailyCapUsd: number;
  facebookOffsetMinutes: number;
  reviewWindowMinutes: number;
  /** Threads: append the brand website with UTM tags to autopilot posts */
  ctaLink?: boolean;
  /** daily: read own Threads profile engagement and reuse the best angles */
  learnFromEngagement?: boolean;
  /** notification with the day's results after the window ends */
  dailySummary?: boolean;
  /** move half the slots to the hours with the best engagement */
  bestTimes?: boolean;
  /** rewrite top posts older than 30 days with a fresh angle */
  recycle?: boolean;
  /** let the AI choose the image that matches the post text */
  aiImagePick?: boolean;
  /** reply to comments on the brand's own Threads posts */
  ownReplies?: boolean;
  ownRepliesPerDay?: number;
}

export type ProductMode = 'single' | 'all' | 'weighted' | 'campaign' | 'ai' | 'educational' | 'awareness';
export type ContentCategory = 'education' | 'problem' | 'discussion' | 'story' | 'tips' | 'soft' | 'promo';

/** What autopilot writes about (per project). */
export interface ContentStrategy {
  /** relative shares; default 30/20/15/10/10/10/5 */
  mix: Record<ContentCategory, number>;
  productMode: ProductMode;
  /** productMode 'single' */
  productId?: string;
  /** topic scoring weights; default 25/20/15/15/10/10/5 */
  topicWeights: Record<TopicFactor, number>;
  topicCooldownDays: number;
  /** research and score topics before writing (autopilot) */
  researchFirst: boolean;
}

export interface Personality {
  preset: 'friendly-pro' | 'casual' | 'consultant' | 'service' | 'sales' | 'educator' | 'custom';
  assistantName: string;
  greeting: string;
  /** 0-100 each */
  formality: number;
  warmth: number;
  humor: number;
  emoji: number;
  cta: number;
  softSelling: number;
  length: 'short' | 'medium' | 'long';
  style: string;
  avoidWords: string;
  goodExamples: string;
  badExamples: string;
}

/** Overrides for one agent; anything missing falls back to the router defaults. */
export interface AgentConfig {
  enabled?: boolean;
  model?: { providerId: ProviderId; modelId: string } | null;
  temperature?: number;
  maxTokens?: number;
  contextLength?: number;
  timeoutMs?: number;
  retries?: number;
}

export interface WhatsAppSettings {
  /** WhatsApp number/account label of this project, chosen by the user */
  accountId?: string;
  /** also answer messages that were already waiting when a session starts (default off) */
  answerPending: boolean;
  maxReplies: number;
  maxMinutes: number;
}

/** Settings each project has for itself. Everything else in Settings is shared by the whole app. */
export const PROJECT_KEYS = [
  'timezone', 'minGapMinutes', 'groupGapMinutes', 'autoPickMedia', 'autoTopic', 'trendingResearch', 'comments',
  'autopilot', 'strategy', 'personality', 'agents', 'whatsapp',
] as const;
export type ProjectKey = (typeof PROJECT_KEYS)[number];

export interface Settings {
  /** The project that owns the top-level project settings (the one that existed before multi-project). Never reassigned. */
  homeProjectId?: string;
  /** Project settings of every other project: only what differs from the defaults. Read through getSettings(projectId). */
  projects?: Record<string, Partial<Pick<Settings, ProjectKey>>>;
  /** Shared limits for all projects together. */
  automation: { pausedAll: boolean; maxConcurrentAi: number; dailyCapUsd: number };
  strategy: ContentStrategy;
  personality: Personality;
  agents: Partial<Record<AgentId, AgentConfig>>;
  whatsapp: WhatsAppSettings;
  language: Language;
  theme: 'light' | 'dark' | 'system';
  timezone: string;
  minGapMinutes: number;
  /** minimum gap between posts to different Facebook Groups */
  groupGapMinutes: number;
  /** pick an image from the Media Library when a post has none */
  autoPickMedia: boolean;
  /** Threads: let the AI choose a topic for each post */
  autoTopic: boolean;
  /** once a day: read trending Threads posts and create post ideas for autopilot */
  trendingResearch: boolean;
  comments: { enabled: boolean; dailyLimit: number; gapMinutes: number };
  /** MolmoWeb vision agent as a fallback when a Threads selector misses a button */
  molmoweb: MolmoSettings;
  /** a local Ollama model finds renamed buttons (Threads, Facebook groups); proven answers are remembered (see learnedRules.ts) */
  selfHeal: { enabled: boolean; model: string };
  activeBrandId?: string;
  router: {
    mode: RouterMode;
    priority: ProviderId[];
    manualProvider?: ProviderId;
    allowPaid: boolean;
    dailyCapUsd: number;
  };
  providers: Record<ProviderId, ProviderConfig>;
  autopilot: AutopilotSettings;
}

export interface MolmoSettings {
  enabled: boolean;
  /** molmoweb extension/server/agent_server.py */
  serverUrl: string;
  maxSteps: number;
  /** send every Threads comment with MolmoWeb (not only when a selector fails); the target post is still verified */
  alwaysForReplies?: boolean;
}
