import { formatInTimeZone } from 'date-fns-tz';
import { db, log } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { ContentIdea, Platform, Post, Settings, TopicCandidate } from '@/types/models';
import { lexicalSimilarity } from '@/services/knowledge/similarity';
import { TRENDING_KIND } from '@/services/content/trending';
import { pickRecyclable } from '@/services/autopilot/insights';
import { runResearch } from './engine';
import { topicHistory } from './history';
import { PENALTY, scoreTopic } from './score';
import { getResearchConfig, TREND_KINDS } from './sources';

const LOW = 5;

/** Usable topics of a project, best first, scored against what was posted since. No AI and no network. */
export async function usableTopics(q: { brandId: string; productId?: string; platform?: Platform; now?: number }): Promise<TopicCandidate[]> {
  const now = q.now ?? Date.now();
  const rows = (await db.topicCandidates.where('brandId').equals(q.brandId).toArray()).filter(
    (c) =>
      (c.status === 'approved' || c.status === 'new') &&
      (c.expiresAt === undefined || c.expiresAt > now) &&
      (!q.platform || !c.platforms.length || c.platforms.includes(q.platform)) &&
      (!q.productId || !c.productId || c.productId === q.productId),
  );
  if (!rows.length) return [];
  const active = new Set((await db.products.where('brandId').equals(q.brandId).toArray()).filter((p) => p.active).map((p) => p.id));
  const { strategy } = await getSettings(q.brandId);
  const history = await topicHistory(q.brandId, now);
  const config = await getResearchConfig(q.brandId);
  const sources = new Map((await db.researchSources.where('brandId').equals(q.brandId).toArray()).map((s) => [s.id, s]));
  const trends = new Set([...sources.values()].filter((s) => TREND_KINDS.includes(s.kind)).map((s) => s.id));
  return rows
    .filter((c) => !c.productId || active.has(c.productId))
    .filter((c) => c.sourceIds.every((id) => {
      const source = sources.get(id);
      if (source?.productId && source.productId !== c.productId) return false;
      return source?.kind !== 'customer' || (config.customer && (!source.expiresAt || source.expiresAt > now));
    }))
    .map((c) =>
      scoreTopic(c, { weights: strategy.topicWeights, now, cooldownDays: strategy.topicCooldownDays, history, hasTrendSource: c.sourceIds.some((id) => trends.has(id)) }))
    .filter((c) => c.score > 0 && !c.penalties.some((p) => p.reason === PENALTY.recent))
    .sort((a, b) => Number(b.status === 'approved') - Number(a.status === 'approved') || b.score - a.score || a.createdAt - b.createdAt);
}

interface SubjectQuery { brandId: string; productId?: string; platform: Platform; slotKey?: string; now: number }
export interface RankedSubject {
  title: string;
  kind: 'research' | 'trending' | 'saved' | 'recycled';
  score: number;
  reasons: string[];
  topic?: TopicCandidate;
  idea?: ContentIdea;
  recycled?: Post;
}

const pain = /\b(?:sulit|bingung|bingungnya|susah|lupa|hilang|telat|terlambat|tertukar|salah|gagal|rusak|boros|antre\w*|menunggu|habis|selisih|keluhan|takut|khawatir|error|stuck|confused|struggle|missing|delay\w*|lost|waste\w*|mistake\w*|cannot|can't)\b/i;
const action = /\b(?:cara|langkah|cek|tips|solusi|atasi|mengatasi|hindari|coba|contoh|panduan|bagaimana|how to|steps|checklist|avoid|fix|try)\b/i;
const promo = /\b(?:promo|diskon|gratis|buruan|beli sekarang|daftar sekarang|buy now|discount|limited offer|free trial)\b/i;

/** One pool, no side effects. Posts must already belong to the project, including migrated home-project posts. */
export async function rankedSubjects(q: SubjectQuery, s: Settings, posts: Post[]): Promise<RankedSubject[]> {
  const { brandId, productId, now } = q;
  const active = new Set((await db.products.where('brandId').equals(brandId).toArray()).filter((p) => p.active).map((p) => p.id));
  const fits = (id?: string) => !id || (active.has(id) && (productId ? id === productId : s.strategy.productMode === 'ai'));
  const own = posts.filter((p) => (!p.brandId || p.brandId === brandId) && fits(p.productId) && !p.replyTo);
  const recent = own.filter((p) => p.status !== 'cancelled' && p.status !== 'failed' &&
    now - (p.publishedAt ?? p.scheduledAt ?? p.createdAt) < s.strategy.topicCooldownDays * 86_400_000);
  const pool: RankedSubject[] = [];
  const add = (entry: RankedSubject, text: string) => {
    const title = entry.title.trim().toLowerCase();
    if (!title || recent.some((p) => p.title?.trim().toLowerCase() === title)) return;
    const similar = recent.reduce((max, p) => Math.max(max, lexicalSimilarity(title, p.title || p.text.slice(0, 110))), 0);
    if (similar >= 0.7) return;
    const adjust = (n: number, label: string) => {
      entry.score += n;
      entry.reasons.push(label + ' ' + (n > 0 ? '+' : '') + n);
    };
    if (pain.test(text)) adjust(14, 'masalah konkret');
    if (action.test(text)) adjust(9, 'langkah praktis');
    if (promo.test(text)) adjust(-24, 'promosi');
    if (similar >= 0.4) adjust(-20, 'mirip topik terkini');
    if (entry.topic?.status === 'approved') adjust(8, 'disetujui');
    if (entry.score > 0) pool.push(entry);
  };
  const topics = await usableTopics(q);
  const customer = new Set((await db.researchSources.where('brandId').equals(brandId).toArray()).filter((r) => r.kind === 'customer').map((r) => r.id));
  for (const topic of topics) {
    if (!fits(topic.productId)) continue;
    const direct = topic.sourceIds.some((id) => customer.has(id));
    const reasons = ['riset berbobot ' + topic.score];
    if (direct) reasons.push('masukan pelanggan +8');
    add({ title: topic.title, kind: 'research', topic, reasons, score: topic.score + (direct ? 8 : 0) },
      [topic.title, topic.problem, topic.angle].join(' '));
  }
  for (const idea of await db.ideas.where('brandId').equals(brandId).toArray()) {
    // An exported research idea must not bypass its original status, product or cooldown.
    if (idea.topicId || !fits(idea.productId)) continue;
    const trending = idea.kind === TRENDING_KIND;
    if (idea.kind.startsWith(TRENDING_KIND) && (!trending || !s.trendingResearch || now - idea.createdAt >= 48 * 3600_000)) continue;
    add({ title: idea.title, kind: trending ? 'trending' : 'saved', idea, score: trending ? 55 : 50,
      reasons: [trending ? 'tren 48 jam 55' : 'ide tersimpan 50'] }, idea.title + ' ' + idea.body);
  }
  if (q.platform !== 'fbgroup' && s.autopilot.recycle !== false) {
    for (const recycled of own) {
      const paired = q.slotKey && recycled.recycledSlot === q.slotKey;
      if (!paired && !pickRecyclable([recycled], 'threads', now)) continue;
      const title = recycled.title || recycled.text.slice(0, 80);
      if (paired) return [{ title, kind: 'recycled', recycled, score: 100, reasons: ['pasangan slot yang sama'] }];
      const bonus = Math.min(20, Math.round(4 * Math.log2(1 + recycled.engagement!)));
      add({ title, kind: 'recycled', recycled, score: 42 + bonus, reasons: ['konten lama 42', 'interaksi +' + bonus] }, recycled.text);
    }
  }
  return pool.sort((a, b) => b.score - a.score || (b.recycled?.engagement ?? 0) - (a.recycled?.engagement ?? 0) ||
    (b.idea?.createdAt ?? 0) - (a.idea?.createdAt ?? 0));
}

/** Best usable topic for the next post of a project, or undefined. Marks nothing: call markTopicUsed after writing. */
export async function nextTopic(q: { brandId: string; productId?: string; platform: Platform; now?: number }): Promise<TopicCandidate | undefined> {
  return (await usableTopics(q))[0];
}

export async function markTopicUsed(id: string, now = Date.now()): Promise<void> {
  await db.topicCandidates.update(id, { status: 'used', usedAt: now });
}

/**
 * Refill a low pool daily, or refresh monitored competitors after a week with a full pool.
 * Only sources that need no permission prompt are used.
 */
export async function ensureTopics(brandId: string, now = Date.now(), deps: Parameters<typeof runResearch>[2] = {}): Promise<number> {
  const work = async (): Promise<number> => {
    const brand = await db.brands.get(brandId);
    if (!brand || brand.archivedAt) return 0;
    const { timezone } = await getSettings(brandId);
    const key = `researchLastRun:${brandId}`;
    const day = formatInTimeZone(now, timezone, 'yyyy-MM-dd');
    const monitoredAt = `researchMonitorAt:${brandId}`;
    const state = await chrome.storage.local.get([key, monitoredAt]);
    if (state[key] === day) return 0;
    const monitor = (await getResearchConfig(brandId)).competitorUrls?.length;
    const due = monitor && (!state[monitoredAt] || now - state[monitoredAt] >= 7 * 86_400_000);
    if (!due && (await usableTopics({ brandId, now })).length >= LOW) return 0;
    // Marked before the run, so a failing provider is not called again on every tick.
    await chrome.storage.local.set({ [key]: day });
    try {
      return (await runResearch(brandId, { purpose: 'autopilot' }, { ...deps, now })).topics.length;
    } finally {
      if (monitor) await chrome.storage.local.set({ [monitoredAt]: now });
    }
  };
  try {
    if (!globalThis.navigator?.locks) return await work();
    return await navigator.locks.request(`socialpilot-research:${brandId}`, { ifAvailable: true }, (lock) => (lock ? work() : 0));
  } catch (e) {
    await log('warn', 'research', `Riset topik otomatis gagal: ${(e as Error).message}`, brandId);
    return 0;
  }
}
