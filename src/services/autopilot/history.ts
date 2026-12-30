import { z } from 'zod';
import { uid } from '@/lib/utils';
import { db } from '@/services/storage/db';
import { projectScope } from '@/services/projects/scope';
import type { ActivityLog } from '@/types/models';

const prefix = 'agent-decision:';
const limit = 200;
const schema = z.object({
  id: z.string(),
  at: z.number().int().nonnegative().max(8640000000000000),
  role: z.enum(['writer', 'editor', 'researcher', 'analyst']),
  status: z.enum(['approved', 'rejected', 'failed', 'completed']),
  message: z.string(),
  model: z.string().optional(),
  brandId: z.string().optional(),
});
type Decision = z.infer<typeof schema>;

// Query the primary key prefix so normal activity logs never need a full scan.
const recent = () => db.logs.where('id').startsWith(prefix).reverse().limit(limit);

export async function listDecisions(projectId?: string): Promise<Decision[]> {
  const mine = await projectScope(projectId);
  return (await recent().filter(mine).toArray()).flatMap((row) => {
    const result = schema.safeParse(row);
    return result.success ? [result.data] : [];
  });
}

export async function recordDecision(
  role: Decision['role'], status: Decision['status'], detail: string, model?: string, brandId?: string,
): Promise<void> {
  try {
    await db.transaction('rw', db.logs, async () => {
      // Preserve insertion order even when multiple decisions share a millisecond.
      const last = await recent().first();
      const at = Date.now();
      const sequence = Number(last?.id.split(':')[1]);
      const key = Number.isSafeInteger(sequence) ? Math.max(at, sequence + 1) : at;
      const row: ActivityLog & Decision = {
        id: prefix + String(key).padStart(16, '0') + ':' + uid(),
        at, role, status, model: model?.slice(0, 160), ...(brandId ? { brandId } : {}),
        scope: role + ' · ' + status,
        level: status === 'failed' ? 'error' : status === 'rejected' ? 'warn' : 'info',
        message: detail.trim().slice(0, 500),
      };
      await db.logs.add(row);
      await db.logs.where('id').startsWith(prefix).reverse().offset(limit).delete();
    });
  } catch {
    // A failed audit write must never change publication or trigger an AI retry.
  }
}
