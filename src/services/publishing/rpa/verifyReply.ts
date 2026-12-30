/**
 * Read-only check before MolmoWeb sends a comment: this page is the saved target post, its text matches what the
 * AI judged relevant, and we are logged in. Same rules as runReply, without clicking anything.
 */
import { canonicalThreadUrl } from '@/services/content/comments';
import { findBySelectors, waitFor } from './dom';
import { targetContainer } from './reply';
import { THREADS } from './selectors/threads';

export async function verifyReplyTarget(targetUrl: string, targetText: string, opts: { timeoutMs?: number; pollMs?: number } = {}): Promise<{ ok: boolean; reason?: string }> {
  const target = canonicalThreadUrl(targetUrl);
  if (!target || canonicalThreadUrl(location.href) !== target) return { ok: false, reason: 'Reply target changed or is invalid' };
  if (findBySelectors(THREADS.loggedOut)) return { ok: false, reason: 'Threads login required' };
  const parent = await waitFor(() => targetContainer(target, targetText), opts.timeoutMs ?? 15_000, opts.pollMs);
  if (!parent) return { ok: false, reason: 'Original post could not be verified; reply skipped' };
  return { ok: true };
}
