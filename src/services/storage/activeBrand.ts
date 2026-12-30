import { db } from './db';
import type { Brand } from '@/types/models';

/** The selected brand, or the first one when the setting is empty or points to a deleted/unsynced brand. */
export async function activeBrand(activeBrandId?: string): Promise<Brand | undefined> {
  return (activeBrandId ? await db.brands.get(activeBrandId) : undefined) ?? (await db.brands.toCollection().first());
}
