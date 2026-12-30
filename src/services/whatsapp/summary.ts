import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { inbox } from './inbox';
import { sharedSession, type SharedSession } from './running';
import { isManual } from './session';

export type WaMode = 'manual' | 'copilot' | 'autopilot';
export interface WhatsAppSummary { needsAdmin: number; newLeads: number; conversations: number; mode: WaMode }

const modeOf = (brandId: string, session?: SharedSession): WaMode => (session?.projectId === brandId ? 'autopilot' : isManual(brandId) ? 'manual' : 'copilot');

/** Counts for one project's dashboard card. newLeads: interested customers nobody has moved further yet. */
export async function whatsappSummary(brandId: string): Promise<WhatsAppSummary> {
  const [rows, session] = await Promise.all([inbox.threads.where('brandId').equals(brandId).toArray(), sharedSession()]);
  return {
    needsAdmin: rows.filter((t) => t.admin).length, newLeads: rows.filter((t) => t.leadStage === 'interested').length,
    conversations: rows.length, mode: modeOf(brandId, session),
  };
}

export interface WaProjectMode { brandId: string; name: string; mode: WaMode; accountId?: string; session?: SharedSession }
/** Reply mode of every project that is not archived. */
export async function waModes(): Promise<WaProjectMode[]> {
  const [brands, session] = await Promise.all([db.brands.toArray(), sharedSession()]);
  return Promise.all(brands.filter((b) => !b.archivedAt).map(async (b) => ({
    brandId: b.id, name: b.name, mode: modeOf(b.id, session), accountId: (await getSettings(b.id)).whatsapp.accountId || undefined,
    ...(session?.projectId === b.id ? { session } : {}),
  })));
}
