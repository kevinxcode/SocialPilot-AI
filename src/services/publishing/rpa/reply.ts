import { canonicalThreadUrl } from '@/services/content/comments';
import { normalizeText } from '../fingerprint';
import { click, findBySelectors, waitFor } from './dom';
import { healTextbox, runPublish, type EngineOpts, type EngineResult } from './engine';
import { THREADS } from './selectors/threads';

export interface ReplyInput {
  targetUrl: string;
  targetText: string;
  text: string;
  dryRun: boolean;
}

/** The post itself: its permalink AND its text. The innermost one, so a wrapper never lends us another post's button. */
export function targetContainer(url: string, text: string): Element | undefined {
  const hits = Array.from(document.querySelectorAll(THREADS.postContainer)).filter((c) =>
    Array.from(c.querySelectorAll<HTMLAnchorElement>('a[href]')).some((a) => canonicalThreadUrl(a.href) === url) && targetMatches(text, c.textContent ?? ''),
  );
  return hits.find((c) => !hits.some((o) => o !== c && c.contains(o)));
}

/**
 * The saved target text is a search-result card: it also holds the age ("17h"), counters ("12 39 1"), "Translate" and
 * the community tag, which differ on the post page. Only the content words are compared: most must be on the page.
 */
export function targetMatches(expected: string, pageText: string): boolean {
  const page = new Set(normalizeText(pageText).split(' '));
  const words = [...new Set(normalizeText(expected).split(' '))].filter((w) => w.length >= 3 && !/\d/.test(w) && w !== 'translate' && w !== 'terjemahkan');
  if (!words.length) {
    // "ok ya": no long word to compare, so every short one must be there.
    const short = normalizeText(expected).split(' ').filter((w) => w && !/\d/.test(w));
    return short.length > 0 && short.every((w) => page.has(w));
  }
  const hit = words.filter((w) => page.has(w)).length;
  return hit >= Math.min(3, words.length) && hit / words.length >= 0.6;
}

/** The expand (↗) icon of the inline reply box under a post. */
const EXPAND_REPLY = [
  { css: 'div[role="button"], button', label: '^(expand|expand composer|open composer|perluas|luaskan|buka composer|buka editor)' },
  { css: 'div[role="button"], button', label: 'expand|perluas' },
];

/** The smallest area around the inline reply box that holds its icons. */
function inlineReplyArea(): Element | null {
  const box = Array.from(document.querySelectorAll('[contenteditable="true"], textarea')).find((e) => !e.closest('[role="dialog"]'));
  let area = box?.parentElement ?? null;
  for (let i = 0; i < 6 && area && area !== document.body; i++, area = area.parentElement) {
    if (area.querySelector(THREADS.postContainer)) return null; // climbed out of the reply box
    if (area.querySelector('button, [role="button"]')) return area;
  }
  return null;
}

export async function runReply(input: ReplyInput, opts: EngineOpts = {}): Promise<EngineResult> {
  const target = canonicalThreadUrl(input.targetUrl);
  if (!target || canonicalThreadUrl(location.href) !== target) return { status: 'failed', reason: 'Reply target changed or is invalid' };
  if (findBySelectors(THREADS.loggedOut)) return { status: 'failed', reason: 'Threads login required' };
  // Threads inserts the post first and fills its text a moment later: wait for both.
  const parent = await waitFor(() => targetContainer(target, input.targetText), opts.timeoutMs ?? 15_000, opts.pollMs);
  if (!parent) {
    return { status: 'failed', reason: 'Original post could not be verified; reply skipped' };
  }
  // A notice may still be closing.
  if (!(await waitFor(() => !findBySelectors(THREADS.composerDialog), Math.min(opts.timeoutMs ?? 15_000, 3_000), opts.pollMs))) return { status: 'failed', reason: 'Unexpected open composer; reply skipped' };
  const replyButton = () => {
    const post = targetContainer(target, input.targetText);
    return post && (findBySelectors([
      { css: 'button, [role="button"]', label: '^(reply|comment|balas|komentar)(\\s|$)' },
      { css: 'button, [role="button"]', text: '^(reply|balas)$' },
    ], post) ?? opts.heal?.known('replyButton', post));
  };
  const openDialog = () => findBySelectors(THREADS.composerDialog);
  const findExpand = () => {
    const known = findBySelectors(EXPAND_REPLY);
    const area = known || !opts.heal ? null : inlineReplyArea();
    return known ?? (area && opts.heal!.known('replyExpand', area));
  };
  const short = Math.min(opts.timeoutMs ?? 15_000, 4_000);
  let button = await waitFor(replyButton, short, opts.pollMs);
  let dialog: Element | null | undefined;
  let expand: Element | null | undefined;
  // The first click is lost when the page is not interactive yet. Opening the composer sends nothing, so click once more.
  for (let i = 0; i < 2 && !dialog; i++) {
    button = replyButton() ?? button;
    if (button) click(button);
    // On the post page the reply icon only focuses the inline "Reply to …" box; its expand icon opens the real composer.
    dialog = await waitFor(openDialog, short, opts.pollMs);
    if (dialog) break;
    expand = await waitFor(findExpand, i ? (opts.timeoutMs ?? 15_000) : short, opts.pollMs);
    if (expand) {
      click(expand);
      dialog = await waitFor(openDialog, i ? (opts.timeoutMs ?? 15_000) : short, opts.pollMs);
    }
  }
  if (!dialog && !button && !expand && opts.heal) {
    const post = targetContainer(target, input.targetText);
    button = post ? await opts.heal.heal('replyButton', post) : null;
    if (button) {
      click(button);
      dialog = await waitFor(openDialog, short, opts.pollMs);
      expand = dialog ? null : findExpand();
      if (expand) {
        click(expand);
        dialog = await waitFor(openDialog, opts.timeoutMs ?? 15_000, opts.pollMs);
      }
    }
  }
  // The icon only focused the inline box, and the icon that enlarges it is not known.
  if (!dialog && button && !expand && opts.heal) {
    const area = inlineReplyArea();
    expand = area && (await opts.heal.heal('replyExpand', area));
    if (expand) {
      click(expand);
      dialog = await waitFor(openDialog, opts.timeoutMs ?? 15_000, opts.pollMs);
    }
  }
  if (!dialog && !button && !expand) return { status: 'failed', reason: 'Reply button not found on the selected post' };
  if (!dialog) return { status: 'failed', reason: 'Reply composer did not open' };
  // Same clean-up on both sides: normalizeText turns "toko.laundry_id" into "toko laundry id", so the raw name never matched.
  const author = normalizeText(target.match(/\/@([^/]+)/)![1]);
  // The window names the author, or quotes the post (some layouts show only the display name).
  const isForTarget = (d: Element) =>
    (!!author && normalizeText(d.textContent ?? '').includes(author)) || targetMatches(input.targetText, d.textContent ?? '');
  // The Reply dialog is inserted empty and filled a moment later (live 2026-12-20: checked too early → "could not be
  // confirmed" on every comment). Wait for its content instead of reading it once.
  const findConfirmed = () =>
    Array.from(document.querySelectorAll('[role="dialog"]')).find(
      (d) => !!(findBySelectors(THREADS.textbox, d) ?? opts.heal?.known('textbox', d)) && isForTarget(d),
    ) ?? null;
  let confirmed = await waitFor(findConfirmed, opts.timeoutMs ?? 10_000, opts.pollMs);
  if (!confirmed && opts.heal && !findBySelectors(THREADS.textbox, dialog) && (await healTextbox(opts.heal))) confirmed = findConfirmed();
  if (!confirmed) {
    return { status: 'failed', reason: 'Reply composer target could not be confirmed' };
  }
  return runPublish({ ...THREADS, postButton: [
    { css: 'button, [role="button"]', text: '^(reply|balas|post|posting|kirim)$' },
  ] }, { text: input.text, files: [], dryRun: input.dryRun }, { ...opts, sendStep: 'replySend' });
}

/** Waits for a match, then scrolls a few times: Threads loads the rest of a list only when it is scrolled to. */
async function findScrolling(find: () => string | null, opts: EngineOpts): Promise<{ found: boolean; url?: string }> {
  let hit = await waitFor(find, opts.timeoutMs ?? 10_000, opts.pollMs);
  for (let i = 0; i < 4 && !hit; i++) {
    window.scrollBy(0, 2500);
    hit = await waitFor(find, opts.pollMs ?? 1_500, opts.pollMs);
  }
  return hit ? { found: true, url: hit } : { found: false };
}

const ownPath = (profileUrl: string) => new URL(profileUrl).pathname.replace(/\/$/, '').toLowerCase();
const threadUrls = (c: Element) =>
  Array.from(c.querySelectorAll<HTMLAnchorElement>('a[href]')).map((a) => canonicalThreadUrl(a.href)).filter((u): u is string => !!u);
const ownUrl = (urls: string[], own: string) => urls.find((u) => new URL(u).pathname.toLowerCase().startsWith(`${own}/post/`));

/** A match must belong to our account on this exact conversation, with its own permalink. */
export async function findReply(targetUrl: string, profileUrl: string, fp: string, opts: EngineOpts = {}): Promise<{ found: boolean; url?: string }> {
  const target = canonicalThreadUrl(targetUrl);
  if (!target || canonicalThreadUrl(location.href) !== target) throw new Error('Reply verification target changed');
  if (findBySelectors(THREADS.loggedOut)) throw new Error('Threads login required');
  if (!fp) return { found: false }; // emoji only: every reply would match
  const own = ownPath(profileUrl);
  return findScrolling(() => {
    for (const c of Array.from(document.querySelectorAll(THREADS.postContainer))) {
      const urls = threadUrls(c);
      // Never match a container wrapping both the parent and its replies.
      if (urls.includes(target) || !normalizeText(c.textContent ?? '').includes(fp)) continue;
      const url = ownUrl(urls, own);
      if (url) return url;
    }
    return null;
  }, opts);
}

/** From this length on, a text is specific enough to recognise our reply without seeing the post it answers. */
const DISTINCT_CHARS = 40;

/**
 * Looks for the reply on our own profile's replies tab, where each reply is listed below the post it answers.
 * A short text ("terima kasih kak") can be there many times, so it counts only directly below the target.
 */
export async function findOwnReply(targetUrl: string, profileUrl: string, fp: string, opts: EngineOpts = {}): Promise<{ found: boolean; url?: string }> {
  const target = canonicalThreadUrl(targetUrl);
  const own = ownPath(profileUrl);
  if (!target || new URL(location.href).pathname.replace(/\/$/, '').toLowerCase() !== `${own}/replies`) throw new Error('Our replies tab did not open');
  if (findBySelectors(THREADS.loggedOut)) throw new Error('Threads login required');
  if (!fp) return { found: false };
  return findScrolling(() => {
    // Innermost containers only, so a wrapper never mixes two conversations.
    const posts = Array.from(document.querySelectorAll(THREADS.postContainer)).filter((c) => !c.querySelector(THREADS.postContainer));
    for (const [i, c] of posts.entries()) {
      if (!normalizeText(c.textContent ?? '').includes(fp)) continue;
      const url = ownUrl(threadUrls(c), own);
      if (url && (fp.length >= DISTINCT_CHARS || (i > 0 && threadUrls(posts[i - 1]).includes(target)))) return url;
    }
    return null;
  }, opts);
}
