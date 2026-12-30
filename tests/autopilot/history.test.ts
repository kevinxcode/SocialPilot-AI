import { listDecisions, recordDecision } from '@/services/autopilot/history';
import { db, log } from '@/services/storage/db';

beforeEach(async () => { await db.logs.clear(); });

test('history keeps newest decisions, preserves normal logs and tolerates invalid imports', async () => {
  await log('info', 'dashboard', 'keep me');
  await db.logs.bulkAdd(Array.from({ length: 200 }, (_, i) => ({
    id: 'agent-decision:' + String(i).padStart(16, '0'), at: i, level: 'info' as const, scope: 'old', message: 'old',
  })));
  await recordDecision('writer', 'completed', 'draft', 'test model');
  await recordDecision('editor', 'rejected', 'x'.repeat(1000));
  expect(await db.logs.count()).toBe(201);
  expect(await db.logs.filter((r) => r.scope === 'dashboard').count()).toBe(1);
  expect(await listDecisions()).toMatchObject([
    { role: 'editor', status: 'rejected', message: 'x'.repeat(500) },
    { role: 'writer', status: 'completed', model: 'test model' },
  ]);
});

test('storage failures do not interrupt agent work', async () => {
  const add = vi.spyOn(db.logs, 'add').mockRejectedValueOnce(new Error('quota'));
  try {
    await expect(recordDecision('analyst', 'failed', 'no report')).resolves.toBeUndefined();
    expect(add).toHaveBeenCalled();
  } finally { add.mockRestore(); }
});
