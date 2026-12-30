import { db } from '@/services/storage/db';
import { uid } from '@/lib/utils';
import type { AgentRun } from '@/types/models';

const KEEP = 1000;

/** Never throws: monitoring must not change what an agent does. Do not put customer messages or keys in `note`. */
export async function recordRun(run: Omit<AgentRun, 'id' | 'at'> & { at?: number }): Promise<void> {
  try {
    await db.agentRuns.add({ ...run, note: run.note.slice(0, 500), id: uid(), at: run.at ?? Date.now() });
    const extra = (await db.agentRuns.count()) - KEEP;
    if (extra > 100) await db.agentRuns.bulkDelete(await db.agentRuns.orderBy('at').limit(extra).primaryKeys());
  } catch {
    /* monitoring only */
  }
}
