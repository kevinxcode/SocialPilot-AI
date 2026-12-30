/**
 * Threads topic master list: topics the AI picks are added automatically; the user can add, disable or delete.
 */
import { db } from '@/services/storage/db';
import type { Post, ThreadsTopic } from '@/types/models';
import { projectScope } from '@/services/projects/scope';
import { projectRouter } from '@/services/ai/projectRouter';
import { getSettings } from '@/services/storage/settings';
import type { RouterLike } from './generate';
import { cleanTopic, pickTopic } from './topic';

export const topicKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Row id of a topic. The home project keeps the plain name, as saved before there were several projects. */
async function topicId(name: string, projectId?: string): Promise<string> {
  const key = topicKey(name);
  const home = (await getSettings()).homeProjectId;
  return !key || !projectId || !home || projectId === home ? key : `${projectId}:${key}`;
}

/** Adds a topic to the project's master list (or bumps its use count). Returns the stored spelling. */
export async function recordTopic(name: string, source: ThreadsTopic['source'], used = true, now = Date.now(), projectId?: string): Promise<string> {
  const id = await topicId(name, projectId);
  if (!id) return name;
  const cur = await db.topics.get(id);
  if (cur) {
    if (used) await db.topics.update(id, { uses: cur.uses + 1, lastUsedAt: now });
    return cur.name;
  }
  await db.topics.put({ id, ...(projectId ? { brandId: projectId } : {}), name: name.trim(), source, enabled: true, uses: used ? 1 : 0, lastUsedAt: used ? now : undefined, createdAt: now });
  return name.trim();
}

/** Enabled topics of a project, most used first. */
export async function enabledTopics(projectId?: string): Promise<string[]> {
  const all = (await db.topics.toArray()).filter(await projectScope(projectId));
  return all.filter((t) => t.enabled).sort((a, b) => b.uses - a.uses).map((t) => t.name);
}

/**
 * Without AI (free models down / rate-limited): the topic whose words appear most in the post, else the first
 * preferred one, so a post is never held only because the AI is unavailable.
 */
export function fallbackTopic(text: string, preferred: string[]): string | undefined {
  const body = text.toLowerCase();
  const score = (name: string) =>
    name.split(/(?=[A-Z])|[\s_-]+/).map((w) => w.toLowerCase()).filter((w) => w.length >= 3 && body.includes(w)).length;
  let best: string | undefined;
  let top = 0;
  for (const p of preferred) {
    const s = score(p);
    if (s > top) [best, top] = [p, s];
  }
  return best ?? preferred[0];
}

/** Picks a topic for a post with the AI (preferring the project's master list) and records it. */
export async function topicForPost(post: Pick<Post, 'text'> & Partial<Pick<Post, 'brandId'>>, router: RouterLike, now = Date.now()): Promise<string | undefined> {
  // Variety: topics used in the last 20 h are not offered again (unless every topic was used).
  const all = (await db.topics.toArray()).filter(await projectScope(post.brandId)).filter((t) => t.enabled).sort((a, b) => b.uses - a.uses);
  const fresh = all.filter((t) => !t.lastUsedAt || now - t.lastUsedAt > 20 * 3600_000);
  const preferred = (fresh.length ? fresh : all).map((t) => t.name);
  const t = (await pickTopic(post.text, preferred, projectRouter(router, post.brandId)).catch(() => undefined)) ?? fallbackTopic(post.text, preferred);
  if (!t) return undefined;
  const known = preferred.some((p) => topicKey(p) === topicKey(t));
  return recordTopic(t, known ? 'manual' : 'ai', true, now, post.brandId);
}

/** Asks the AI for topic ideas for the brand and adds new ones to the master list. Returns the added names. */
export async function researchTopics(brandSummary: string, router: RouterLike, count = 10, projectId?: string): Promise<string[]> {
  const r = await projectRouter(router, projectId).generate({
    purpose: 'interactive',
    temperature: 0.6,
    maxTokens: 300,
    messages: [
      {
        role: 'system',
        content: `List ${count} Threads topics (community tags) where this brand's audience is active. One per line, 1-3 words each, no #, no numbering, no explanation. Mix Indonesian and widely used English tags.`,
      },
      { role: 'user', content: brandSummary.slice(0, 3000) },
    ],
  });
  const names = r.text
    .split('\n')
    .map((l) => cleanTopic(l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '')))
    .filter((t): t is string => !!t);
  const added: string[] = [];
  for (const n of names) {
    if (await db.topics.get(await topicId(n, projectId))) continue;
    await recordTopic(n, 'ai', false, Date.now(), projectId);
    added.push(n);
  }
  return added;
}
