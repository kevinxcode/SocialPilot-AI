import { projectScope } from '@/services/projects/scope';
import { db } from '@/services/storage/db';
import type { MediaItem } from '@/types/models';

const PENDING = ['draft', 'scheduled', 'processing', 'verifying'];

/**
 * Images already attached to posts that have not been published yet. Usage is only counted on publish, so without
 * this every draft created ahead of time would pick the very same "unused" image.
 */
async function reservedIds(): Promise<Set<string>> {
  const posts = await db.posts.where('status').anyOf(PENDING).toArray();
  return new Set(posts.flatMap((p) => p.mediaIds ?? []));
}

/** Use count including pending (reserved) posts. */
function load(m: MediaItem, reserved: Set<string>): number {
  return m.usedCount + (reserved.has(m.id) ? 1 : 0);
}

function shuffle<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

/** An image used this recently is not offered again (unless nothing else is left). */
const RECENT_MS = 12 * 3600_000;
const POOL_SIZE = 6;

/**
 * Candidates for the AI pick: only the least-used images (use count within 1 of the minimum), never one used in the
 * last 12 h, shuffled, at most 6. With a big list the AI always went for the same generic image (e.g. "home").
 */
export function rotationPool(all: MediaItem[], reserved: Set<string>, now = Date.now()): MediaItem[] {
  if (!all.length) return [];
  const notRecent = all.filter((m) => !m.lastUsedAt || now - m.lastUsedAt > RECENT_MS);
  const base = notRecent.length >= 2 ? notRecent : all;
  const min = Math.min(...base.map((m) => load(m, reserved)));
  let pool = base.filter((m) => load(m, reserved) <= min + 1);
  if (pool.length < 2) pool = [...base].sort((a, b) => load(a, reserved) - load(b, reserved)).slice(0, 3);
  return shuffle(pool).slice(0, POOL_SIZE);
}

export interface MediaScope {
  projectId?: string;
  productId?: string;
}

/** Images of one project. For a product post: images of that product, else images not tied to a product, else any. */
async function images({ projectId, productId }: MediaScope = {}): Promise<MediaItem[]> {
  const all = (await db.media.toArray()).filter((m) => m.type.startsWith('image/')).filter(await projectScope(projectId));
  if (!productId) return all;
  const own = all.filter((m) => m.productId === productId);
  const general = all.filter((m) => !m.productId);
  return own.length ? own : general.length ? general : all;
}

/**
 * Autopilot media choice (images only): free (unused and not reserved by a pending post) with a matching tag → any
 * free (random) → least used / least recently used → null.
 */
export async function pickMedia(topicTags: string[], scope: MediaScope = {}): Promise<MediaItem | null> {
  const want = new Set(topicTags.map((t) => t.toLowerCase()));
  const all = await images(scope);
  if (!all.length) return null;
  const reserved = await reservedIds();
  const free = shuffle(all.filter((m) => load(m, reserved) === 0));
  const tagged = free.find((m) => m.tags.some((t) => want.has(t.toLowerCase())));
  if (tagged) return tagged;
  if (free.length) return free[0];
  // Everything used: a random one of the least-used, not-recent images (not always the same oldest one).
  return rotationPool(all, reserved)[0] ?? null;
}

/**
 * Lets the AI choose the image that fits the post text, from up to 15 candidates (least used first, shuffled so the
 * model has no position bias). Falls back to the tag-based pick on "none", an unparseable reply or any error.
 */
export async function pickMediaForText(
  text: string,
  topicTags: string[],
  router: { generate(req: { purpose: 'autopilot'; temperature: number; maxTokens: number; messages: { role: 'system' | 'user'; content: string }[] }): Promise<{ text: string }> },
  scope: MediaScope = {},
): Promise<MediaItem | null> {
  const all = await images(scope);
  const reserved = await reservedIds();
  const candidates = rotationPool(all, reserved);
  if (candidates.length < 2) return candidates[0] ?? pickMedia(topicTags, scope);
  try {
    const r = await router.generate({
      purpose: 'autopilot',
      temperature: 0,
      maxTokens: 20,
      messages: [
        { role: 'system', content: 'Pick the image that best illustrates the social media post. Prefer images whose name/tags match the post topic. Reply ONLY with the image number, or "none" if no image fits.' },
        {
          role: 'user',
          content: `Post:\n${text.slice(0, 600)}\n\nImages:\n${candidates
            .map((m, i) => `${i + 1}. ${m.name}${m.tags.length ? ` — tags: ${m.tags.join(', ')}` : ''}${m.category ? ` — ${m.category}` : ''}`)
            .join('\n')}`,
        },
      ],
    });
    const n = Number(r.text.replace(/<think>[\s\S]*?<\/think>/gi, '').match(/\d+/)?.[0]);
    if (n >= 1 && n <= candidates.length) return candidates[n - 1];
  } catch {
    /* fall back below */
  }
  return pickMedia(topicTags, scope);
}

export async function markUsed(id: string): Promise<void> {
  await db.media
    .where('id')
    .equals(id)
    .modify((m) => {
      m.usedCount += 1;
      m.lastUsedAt = Date.now();
    });
}
