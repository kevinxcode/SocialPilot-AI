import { checkReply, claimMessage, finishReply, inbox, wasHandled } from '@/services/whatsapp/inbox';
import { DEFAULT_LIMITS } from '@/services/whatsapp/inboxAutopilot';

let now = 10_000_000;
beforeEach(async () => {
  await inbox.handled.clear();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

test('one transaction takes the last slot, persists across restarts and never stores contact or account names', async () => {
  const results = await Promise.all(['A', 'B'].map((id) => checkReply('CS X', 'private-user', DEFAULT_LIMITS, id)));
  expect(results).toContain(undefined);
  expect(results).toContain('gap');
  const id = results[0] ? 'B' : 'A';
  now += 400;
  await finishReply('private-user', id);
  inbox.close();
  await inbox.open();
  now += 19_999;
  expect(await checkReply(' cs   X ', 'other', DEFAULT_LIMITS, 'C')).toBe('gap');
  expect(await wasHandled('other', 'C')).toBe(false);
  expect(await checkReply('CS Y', 'other', DEFAULT_LIMITS, 'D')).toBeUndefined();
  now++;
  expect(await checkReply('cs x', 'other', DEFAULT_LIMITS, 'C')).toBeUndefined();
  expect(JSON.stringify(await inbox.handled.toArray())).not.toMatch(/private-user|cs x|other/i);
  expect(await checkReply('CS X', 'private-user', DEFAULT_LIMITS, id)).toBe('duplicate');
});

test('rolling hour includes uncertain reservations but not non-sending handoffs', async () => {
  const limits = { ...DEFAULT_LIMITS, gapMs: 0, perHour: 2, perContactPerHour: 1 };
  await claimMessage('A', 'admin');
  expect(await checkReply('CS', 'A', limits, '1')).toBeUndefined();
  expect(await checkReply('CS', 'A', limits, '2')).toBe('contact');
  now += 500;
  expect(await checkReply('CS', 'B', limits, '3')).toBeUndefined();
  now += 3_599_499;
  expect(await checkReply('CS', 'C', limits, '4')).toBe('account');
  now++;
  expect(await checkReply('CS', 'A', limits, '2')).toBeUndefined();
  expect(await checkReply('CS', 'A', limits, '1')).toBe('duplicate');
});
