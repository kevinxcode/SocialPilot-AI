import { RpaPublisher, type Driver } from '@/services/publishing/rpa/RpaPublisher';
import { db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { Post } from '@/types/models';

function driver() {
  const opened: string[] = [];
  const sent: string[] = [];
  const d: Driver = {
    open: async (url) => { opened.push(url); return 1; },
    send: (async (_: number, m: { cmd: string }) => {
      sent.push(m.cmd);
      return m.cmd === 'preflight' ? { ok: true } : { status: 'clicked', seen: true, url: 'https://www.threads.com/@dua/post/1' };
    }) as Driver['send'],
    close: async () => undefined,
  };
  return { d, opened, sent };
}
const post = (p: Partial<Post>): Post => ({ id: 'p', platform: 'threads', accountId: 'a2', brandId: 'b2', text: 'halo', mediaIds: [], status: 'processing', fingerprint: 'halo', source: 'manual', attempts: 1, createdAt: 0, updatedAt: 0, ...p });

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await updateSettings({ homeProjectId: 'b1' });
  await db.accounts.bulkAdd([
    { id: 'a1', brandId: 'b1', platform: 'threads', name: 'satu', profileUrl: 'https://www.threads.com/@satu' },
    { id: 'a2', brandId: 'b2', platform: 'threads', name: 'dua', profileUrl: 'https://www.threads.com/@dua' },
  ]);
});

test('a post goes out from its own account, not the first one of the platform', async () => {
  const { d, opened } = driver();
  expect((await new RpaPublisher('threads', d, 0).publish(post({}), [])).status).toBe('published');
  expect(opened[0]).toBe('https://www.threads.com/@dua');
});

test('an account of another project is never used, not even when the post names it', async () => {
  await db.accounts.delete('a2');
  const { d, opened } = driver();
  const r = await new RpaPublisher('threads', d, 0).publish(post({ accountId: 'a1' }), []);
  expect(r).toMatchObject({ status: 'failed', reason: expect.stringMatching(/No Threads account configured/) });
  expect(opened).toEqual([]);
});

test('emergency stop just before the click: nothing is sent; a dry run is still allowed', async () => {
  await updateSettings({ automation: { pausedAll: true } });
  const { d, sent } = driver();
  expect((await new RpaPublisher('threads', d, 0).publish(post({}), [])).status).toBe('held');
  expect(sent).toEqual(['preflight']);
  await new RpaPublisher('threads', d, 0).publish(post({}), [], { dryRun: true });
  expect(sent).toContain('publish');
});
