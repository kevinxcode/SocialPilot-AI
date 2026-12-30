import { projectScope } from '@/services/projects/scope';
import { db } from '@/services/storage/db';
import type { HistoryItem } from './score';

const DAY = 86_400_000;
const POST_STATES = ['scheduled', 'processing', 'verifying', 'published'];

/** What the project already wrote about in the last 90 days: posts (never replies) and used topics, newest first. */
export async function topicHistory(brandId: string, now = Date.now(), limit = 60): Promise<HistoryItem[]> {
  const mine = await projectScope(brandId);
  const posts = await db.posts.where('createdAt').above(now - 90 * DAY)
    .filter((p) => !p.replyTo && POST_STATES.includes(p.status) && mine(p)).toArray();
  const used = await db.topicCandidates.where('brandId').equals(brandId).filter((c) => c.status === 'used' && now - (c.usedAt ?? 0) < 90 * DAY).toArray();
  return [
    ...posts.map((p) => ({
      text: `${p.title ? `${p.title}. ` : ''}${p.text}`.replace(/https?:\/\/\S+/g, '').slice(0, 600),
      at: p.publishedAt ?? p.scheduledAt ?? p.createdAt, engagement: p.engagement, productId: p.productId,
    })),
    ...used.map((c) => ({ text: `${c.title} ${c.problem} ${c.angle}`, at: c.usedAt! })),
  ].sort((a, b) => b.at - a.at).slice(0, limit);
}
