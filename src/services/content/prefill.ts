import type { ContentCategory } from '@/types/models';

/** A topic handed from the Research Center to the Content Studio (same tab only). */
export interface StudioPrefill {
  brandId: string;
  topic: string;
  audience?: string;
  productId?: string;
  category?: ContentCategory;
  topicId?: string;
}

const KEY = 'studioPrefill';

export function savePrefill(p: StudioPrefill): void {
  sessionStorage.setItem(KEY, JSON.stringify(p));
}

/** Reads without removing: React may mount a page twice. Call clearPrefill once it has been used. */
export function readPrefill(): StudioPrefill | undefined {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as StudioPrefill | null;
    return p?.brandId && p.topic ? p : undefined;
  } catch {
    return undefined;
  }
}

export const clearPrefill = () => sessionStorage.removeItem(KEY);
