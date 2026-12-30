import { describe, expect, it, beforeEach } from 'vitest';
import { db } from '@/services/storage/db';
import { retryPosts } from '@/pages/Calendar';
import type { Post } from '@/types/models';

const post = (id: string, status: Post['status']) =>
  ({ id, platform: 'facebook', accountId: 'a', brandId: 'b', text: `t ${id}`, mediaIds: [], status, attempts: 5, error: 'Post button not found or disabled', createdAt: 1, updatedAt: 1, scheduledAt: 1 }) as unknown as Post;

describe('retryPosts', () => {
  beforeEach(async () => {
    await db.posts.clear();
    await db.queue.clear();
  });

  it('re-queues failed posts staggered and reports ones that cannot be retried', async () => {
    await db.posts.bulkAdd([post('a', 'failed'), post('b', 'failed'), post('c', 'published')]);
    const now = 1_800_000_000_000;
    const r = await retryPosts(['a', 'b', 'c'], now);
    expect(r.ok).toBe(2);
    expect(r.errors).toEqual(['Post is already published']);
    const a = await db.posts.get('a');
    expect(a).toMatchObject({ status: 'scheduled', attempts: 0, scheduledAt: now + 60_000 });
    expect(a!.error).toBeUndefined();
    expect((await db.posts.get('b'))!.scheduledAt).toBe(now + 180_000);
    expect(await db.queue.count()).toBe(2);
  });

  it('checks the feed first when the post may already be live', async () => {
    await db.posts.bulkAdd([post('a', 'failed'), { ...post('b', 'failed'), error: 'Not found after several checks. Check the thread before posting again.' }]);
    expect(await retryPosts(['a', 'b'])).toMatchObject({ ok: 2, checking: 1 });
    expect((await db.posts.get('a'))!.status).toBe('scheduled');
    expect((await db.posts.get('b'))!.status).toBe('verifying');
  });
});
