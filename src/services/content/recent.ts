import { projectScope } from '@/services/projects/scope';
import { db } from '@/services/storage/db';

/** Texts of the project's latest posts (not replies, not cancelled), newest first. */
export async function recentTexts(brandId: string, n = 20): Promise<string[]> {
  const mine = await projectScope(brandId);
  const rows = await db.posts.orderBy('createdAt').reverse()
    .filter((p) => !p.replyTo && p.status !== 'cancelled' && mine(p))
    .limit(n).toArray();
  return rows.map((p) => p.text);
}
