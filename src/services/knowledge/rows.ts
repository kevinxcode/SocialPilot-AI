import type { BrandKnowledge, KnowledgeSource, Platform } from '@/types/models';
import { textHash } from './similarity';

export type Channel = Platform | 'whatsapp';
/** Prefix of rows saved through training. Older versions of the app and synced computers rely on it. */
export const TRAINING_PREFIX = 'wa-training:';
const PRIORITY: Record<KnowledgeSource, number> = { correction: 1, manual: 2, website: 3, file: 4, faq: 5 };
/** Imported before sourceUrl existed, when cuciqu.com was the only website that could be imported. */
const LEGACY_SITE = { title: 'cuciqu.com · ', url: 'https://cuciqu.com/' };

export const normalise = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export const hashOf = (k: Pick<BrandKnowledge, 'title' | 'content'>) => textHash(`${normalise(k.title)}\n${normalise(k.content)}`);

export function sourceUrlOf(k: BrandKnowledge): string | undefined {
  return k.sourceUrl ?? (k.id.startsWith(TRAINING_PREFIX) && !k.sourceType && k.title.startsWith(LEGACY_SITE.title) ? LEGACY_SITE.url : undefined);
}

/** Rows without a sourceType come from older versions. */
export function sourceOf(k: BrandKnowledge): KnowledgeSource {
  return k.sourceType ?? (sourceUrlOf(k) ? 'website' : k.id.startsWith(TRAINING_PREFIX) ? 'file' : 'manual');
}

export const priorityForSource = (s: KnowledgeSource) => PRIORITY[s];
export const priorityOf = (k: BrandKnowledge) => k.sourcePriority ?? PRIORITY[sourceOf(k)];
export const statusOf = (k: BrandKnowledge) => k.approvalStatus ?? 'approved';
export const isExpired = (k: BrandKnowledge, now = Date.now()) => k.expiresAt != null && k.expiresAt <= now;
