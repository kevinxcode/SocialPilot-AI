import { db, resetDb, CUCIQU_SEED } from '@/services/storage/db';
import { activeBrand } from '@/services/storage/activeBrand';

beforeEach(async () => { await resetDb(); });

test('a stale active brand id falls back to the first brand (was "No brand configured")', async () => {
  await db.brands.add({ ...CUCIQU_SEED, id: 'b1', createdAt: 0, updatedAt: 0 });
  expect((await activeBrand('deleted-id'))?.id).toBe('b1');
  expect((await activeBrand(undefined))?.id).toBe('b1');
  expect((await activeBrand('b1'))?.id).toBe('b1');
});

