import { TRENDING_KIND } from '@/services/content/trending';
import { db, log } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { generateVariations, type RouterLike } from '@/services/content/generate';
import { LIMITS, validatePost } from '@/services/content/validate';
import { qualityIssues } from '@/services/content/quality';
import { recentAngleHints } from '@/services/analytics/engagement';
import { appendLink, withUtm } from '@/lib/utm';
import { groupInstructions } from '@/services/content/groupPrompt';
export { groupInstructions };
import { categoryOf, contentTypeLabel, isSelling } from '@/services/content/prompts';
import { projectScope } from '@/services/projects/scope';
import { activeBrand } from '@/services/storage/activeBrand';
import { getProduct } from '@/services/products/products';
import { markTopicUsed, rankedSubjects } from '@/services/research/select';
import { AutomationStoppedError } from '@/services/ai/stop';
import { projectRouter } from '@/services/ai/projectRouter';
import { pickMedia, pickMediaForText } from '@/services/media/pick';
import { pickRecyclable } from './insights';
import { reviewCaption } from './editor';
import { recordDecision } from './history';
import { approvedAdvice } from './reports';
import { planContext } from './planner';
import { productCycle } from './rotation';
import { accountFor, createDraft } from '@/services/publishing/posts';
import { cancel, schedulePost } from '@/services/publishing/PublishingQueue';
import { nextGroup, postsForGroups } from '@/services/publishing/groupRotation';
import { aiRouter } from '@/services/ai/AIRouter';
import type { ContentIdea, FbGroup, Platform, Post, Product, ProviderId, QueueItem, Settings } from '@/types/models';
import { platformLabel } from '@/lib/platform';

type Notify = (title: string, message: string, id?: string, buttons?: { title: string }[]) => void;
export interface RunnerCtx {
  notify: Notify;
  router?: RouterLike;
  onScheduled?: () => void;
}

const label = (p: Platform) => platformLabel(p);

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

const RECENT_IDEA_MS = 14 * 86_400_000;

async function skip(item: QueueItem, reason: string, ctx: RunnerCtx) {
  await db.queue.delete(item.id);
  await log('warn', 'autopilot', `${label(item.platform)} slot ${item.slotKey}: skipped — ${reason}`, item.brandId);
  ctx.notify(`Autopilot skipped a ${label(item.platform)} post`, reason.slice(0, 200));
}

/**
 * True when the slot must not go on: its project is gone, archived, off or paused, or the emergency stop is on. Asked
 * again before every AI call and before scheduling, because writing takes minutes. An emergency stop keeps the slot and
 * its time; every other reason drops it.
 */
async function blocked(item: QueueItem, projectId: string): Promise<boolean> {
  const s = await getSettings(projectId);
  const a = s.autopilot;
  if (s.automation.pausedAll) {
    await db.queue.update(item.id, { lockedUntil: undefined });
    await log('info', 'autopilot', `${label(item.platform)} slot ${item.slotKey} waits: emergency stop is on`, projectId);
    return true;
  }
  const brand = await db.brands.get(projectId);
  const reason = !brand
    ? 'its project no longer exists'
    : brand.archivedAt
      ? `project “${brand.name}” is archived`
      : !a.enabled || a.paused || !a.platforms[item.platform]
        ? 'autopilot off or paused'
        : undefined;
  if (!reason) return false;
  await db.queue.delete(item.id);
  await log('info', 'autopilot', `${label(item.platform)} slot ${item.slotKey} dropped (${reason})`, projectId);
  return true;
}

/** The slot's product. When it was removed or switched off since planning, the rotation gives another one. */
async function slotProduct(item: QueueItem, projectId: string, s: Settings, now: number): Promise<Product | undefined> {
  if (!item.productId) return undefined;
  const planned = await getProduct(projectId, item.productId);
  if (planned?.active) return planned;
  const about = await planContext(projectId);
  const turns = productCycle(s.strategy, about.products ?? [], about.campaigns, now);
  return turns.length ? getProduct(projectId, turns[hash(item.slotKey ?? item.id) % turns.length]) : undefined;
}

interface Subject {
  title: string;
  body?: string;
  /** researched topic */
  topicId?: string;
  topicProductId?: string;
  recycled?: Post;
  /** gives the idea back when the slot stops before it is used */
  release?: () => Promise<unknown>;
}

async function reserveTrend(idea: ContentIdea): Promise<Subject | undefined> {
  const take = await db.transaction('rw', db.ideas, async () => {
    const latest = await db.ideas.get(idea.id);
    if (latest?.kind !== TRENDING_KIND || latest.brandId !== idea.brandId || latest.productId !== idea.productId) return false;
    return db.ideas.update(idea.id, { kind: TRENDING_KIND + '-used' });
  });
  if (take) return { title: idea.title, body: idea.body, topicProductId: idea.productId, release: () => db.ideas.update(idea.id, { kind: idea.kind }) };
}

function recycle(recycled: Post): Subject {
  return {
    recycled, topicProductId: recycled.productId,
    title: recycled.title ?? 'Recycled winner',
    body: `This earlier post got high engagement. Write a NEW post on the same idea with a fresh angle, new hook and new wording — never copy its sentences: "${recycled.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 400)}"`,
  };
}

async function pickSubject(item: QueueItem, projectId: string, s: Settings, productId: string | undefined, now: number): Promise<Subject | undefined> {
  const posts = (await db.posts.toArray()).filter(await projectScope(projectId));
  if (s.strategy.researchFirst) {
    const ranked = await rankedSubjects({ brandId: projectId, productId, platform: item.platform, slotKey: item.slotKey, now }, s, posts);
    for (const choice of ranked) {
      const { topic, idea, recycled } = choice;
      const subject = topic ? {
        title: topic.title, body: [topic.problem, topic.angle].filter(Boolean).join(' '), topicId: topic.id, topicProductId: topic.productId,
      } : recycled ? recycle(recycled) : idea && (choice.kind === 'trending' ? await reserveTrend(idea) :
        { title: idea.title, body: idea.body, topicProductId: idea.productId });
      if (!subject) continue;
      await log('info', 'research', `${label(item.platform)} · ${choice.kind} · ${choice.score} (${choice.reasons.join(', ')})`, projectId);
      return subject;
    }
    return undefined;
  }
  const all = (await db.ideas.where('brandId').equals(projectId).toArray()).filter((i) => !i.productId || i.productId === productId);
  if (s.trendingResearch) {
    const trending = all.filter((i) => i.kind === TRENDING_KIND && now - i.createdAt < 48 * 3600_000).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (trending) return reserveTrend(trending);
  }
  // Threads and Facebook of the same slot share one winner (whichever runs first picks it).
  if (item.platform !== 'fbgroup' && s.autopilot.recycle !== false) {
    const fits = posts.filter((p) => !p.productId || p.productId === productId);
    const recycled = fits.find((p) => item.slotKey && p.recycledSlot === item.slotKey) ?? pickRecyclable(fits, 'threads', now);
    if (recycled) return recycle(recycled);
  }
  const ideas = all.filter((i) => !i.kind.startsWith('trending') && !i.topicId);
  // A changed schedule reuses slot numbers: an idea already used on this platform lately waits while others are left.
  const used = new Set(posts.filter((p) => p.platform === item.platform && now - p.createdAt < RECENT_IDEA_MS && p.status !== 'cancelled').map((p) => p.title));
  const fresh = ideas.filter((i) => !used.has(i.title));
  const pool = fresh.length ? fresh : ideas;
  return pool.length ? pool[hash(item.slotKey ?? item.id) % pool.length] : undefined;
}

/** Generates and checks up to three drafts, picks media and schedules an autopilot post for the slot's own project. */
export async function runSlot(slot: QueueItem, now: number, ctx: RunnerCtx): Promise<void> {
  const base = await getSettings();
  // Slots planned by an older version have no project: they belong to the home project.
  const brandId = slot.brandId ?? base.homeProjectId ?? (await activeBrand(base.activeBrandId))?.id;
  if (!brandId) return skip(slot, 'No brand in the knowledge base', ctx);
  const item = { ...slot, brandId };
  if (await blocked(item, brandId)) return;
  const s = await getSettings(brandId);
  const a = s.autopilot;
  let group: FbGroup | undefined;
  if (item.platform === 'fbgroup') {
    group = await pickGroup(now, brandId);
    if (!group) return skip(item, 'No enabled Facebook Group available (each group gets at most 1 post per 24 h)', ctx);
  } else if (!(await accountFor(item.platform, brandId))) return skip(item, `No ${label(item.platform)} configured`, ctx);

  const router = projectRouter(ctx.router ?? aiRouter, brandId);
  const planned = await slotProduct(item, brandId, s, now);
  const idea = await pickSubject(item, brandId, s, planned?.id, now);
  // Mode "AI decides": the chosen topic brings the product.
  const product = planned ?? (s.strategy.productMode === 'ai' ? await getProduct(brandId, idea?.topicProductId) : undefined);
  const contentType = item.contentType ?? 'educational';
  const brand = (await db.brands.get(brandId))!;
  // Only selling posts carry a call to action or link; group posts are never salesy.
  const selling = !group && isSelling(categoryOf(contentType));
  const hints = a.learnFromEngagement !== false ? await recentAngleHints(now, brandId) : '';
  const input = {
    brandId,
    productId: product?.id,
    category: group && isSelling(categoryOf(contentType)) ? ('education' as const) : categoryOf(contentType),
    topic: idea ? `${idea.title}${idea.body ? ` — ${idea.body}` : ''}` : '',
    objective: selling ? 'awareness and engagement' : 'help the reader and start a conversation',
    audience: '',
    language: a.language,
    platform: item.platform,
    contentType,
    tone: '',
    cta: selling ? (product?.cta?.trim() || brand.cta || '').trim() : '',
    hashtags: '',
    extra:
      [
        idea ? '' : `Pick a fresh, specific ${contentTypeLabel(contentType)} topic relevant to the audience of this brand.`,
        group ? groupInstructions(group) : '',
        s.strategy.researchFirst ? 'Start with a concrete situation the reader recognizes. Offer one practical action and explain why it helps. Do not invent anecdotes or customer quotes.' : '',
        hints,
        await approvedAdvice(brandId, now),
        'Do not put any URL in the text.',
      ]
        .filter(Boolean)
        .join('\n') || undefined,
  };
  const stop = async () => {
    if (!(await blocked(item, brandId))) return false;
    await idea?.release?.();
    return true;
  };

  let caption = '';
  let meta: { providerId?: ProviderId; modelId?: string } = {};
  let errors: string[] = [];
  // Up to 3 drafts: each rejected draft's problems are fed back so the next one fixes them.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await stop()) return;
    const extra =
      attempt === 0
        ? input.extra
        : `${input.extra ?? ''}\nThe previous draft was rejected: ${errors.join('; ')}. Fix this — do not include any number, price or percentage that is not in the knowledge base.`;
    try {
      const out = await generateVariations({ ...input, extra }, 1, { router, purpose: 'autopilot' });
      caption = out[0]?.caption ?? '';
      meta = { providerId: out.meta?.providerId, modelId: out.meta?.modelId };
    } catch (e) {
      if (e instanceof AutomationStoppedError && (await stop())) return;
      await recordDecision('writer', 'failed', label(item.platform) + ' · ' + contentType, undefined, brandId);
      return skip(item, `AI generation failed: ${(e as Error).message}`, ctx);
    }
    const site = product?.landingPage || product?.website || brand.website;
    if (selling && item.platform === 'threads' && a.ctaLink !== false && site) {
      const link = withUtm(site, 'threads');
      if (link) caption = appendLink(caption, link, LIMITS.threads);
    }
    const v = await validatePost(caption, item.platform, brandId, product?.id);
    errors = [...v.errors, ...qualityIssues(caption, a.language)];
    await recordDecision('writer', errors.length ? 'rejected' : 'completed',
      [label(item.platform), contentType, '#' + (attempt + 1), ...errors].join(' · '),
      meta.modelId && meta.providerId + '/' + meta.modelId, brandId);
    if (!errors.length && a.multiAgent === true) {
      try {
        const revision = await reviewCaption(router, { brandId, productId: product?.id, platform: item.platform, language: a.language, caption });
        if (revision) errors.push('Editor: ' + revision);
      } catch (e) {
        if (e instanceof AutomationStoppedError && (await stop())) return;
        await recordDecision('editor', 'failed', label(item.platform) + ' · ' + contentType, undefined, brandId);
        return skip(item, 'Editor review failed: ' + (e instanceof SyntaxError ? 'Invalid JSON' : (e as Error).message), ctx);
      }
    }
    if (!errors.length) break;
    await log('info', 'autopilot', `${label(item.platform)} draft ${attempt + 1} rejected: ${errors.join('; ')}`, brandId);
  }
  if (errors.length) return skip(item, `Generated text failed checks 3 times: ${errors.join('; ')}`, ctx);

  const tags = [contentType, ...contentType.split('-'), ...(idea?.title.toLowerCase().split(/\s+/) ?? [])];
  const scope = { projectId: brandId, productId: product?.id };
  const media = !a.attachMedia ? null : a.aiImagePick !== false ? await pickMediaForText(caption, tags, router, scope) : await pickMedia(tags, scope);
  if (await stop()) return; // paused, archived or stopped while writing: nothing may be scheduled now
  const post = await createDraft({
    autoMedia: false,
    groupId: group?.id,
    platform: item.platform,
    text: caption,
    brandId,
    productId: product?.id,
    topicId: idea?.topicId,
    title: idea?.title,
    mediaIds: media ? [media.id] : [],
    source: 'autopilot',
    contentType,
    providerId: meta.providerId,
    modelId: meta.modelId,
  });
  if (idea?.topicId) await markTopicUsed(idea.topicId, now);
  const review = a.reviewWindowMinutes > 0;
  await schedulePost(post.id, new Date(review ? now + a.reviewWindowMinutes * 60_000 : now));
  await db.queue.delete(item.id);
  const recycled = idea?.recycled;
  if (recycled && !recycled.recycledAt) await db.posts.update(recycled.id, { recycledAt: now, recycledSlot: item.slotKey });
  await log('info', 'autopilot', `${label(item.platform)} post generated for slot ${item.slotKey}${recycled ? ' (recycled winner)' : ''}${review ? ` (review window ${a.reviewWindowMinutes} min)` : ''}`, brandId);
  if (review) {
    ctx.notify(
      `Autopilot ${label(item.platform)} post — review`,
      `Posts in ${a.reviewWindowMinutes} min unless rejected: ${caption.slice(0, 120)}`,
      `review:${post.id}`,
      [{ title: 'Approve now' }, { title: 'Reject' }],
    );
  }
  ctx.onScheduled?.();
}

async function pickGroup(now: number, projectId: string): Promise<FbGroup | undefined> {
  const all = await db.groups.toArray();
  const own = all.filter(await projectScope(projectId));
  return nextGroup(own, postsForGroups(own, all, await db.posts.where('platform').equals('fbgroup').toArray()), now);
}

export async function reviewDecision(postId: string, approve: boolean, ctx: RunnerCtx): Promise<void> {
  const p = await db.posts.get(postId);
  if (!p || p.status !== 'scheduled') return;
  if (approve) {
    await schedulePost(postId, new Date());
    ctx.onScheduled?.();
  } else {
    await cancel(postId);
    await log('info', 'autopilot', `${label(p.platform)} autopilot post rejected by user`, p.brandId);
  }
}
