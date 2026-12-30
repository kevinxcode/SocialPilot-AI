import type { Account, Platform, Post } from '@/types/models';

export type PublishResult =
  | { status: 'published'; url?: string; note?: string }
  | { status: 'failed'; reason: string }
  | { status: 'unknown'; reason?: string }
  | { status: 'dry-run'; note?: string }
  /** The user closed the automation tab: stop, do not retry. */
  | { status: 'cancelled'; reason: string }
  /** The emergency stop was switched on before anything was sent: keep the post waiting, this is not a failed attempt. */
  | { status: 'held'; reason: string };

/** Enough of a post to find it on the feed of the right account. */
export type FeedTarget = Pick<Post, 'fingerprint' | 'platform' | 'groupId' | 'replyTo'> & Partial<Pick<Post, 'id' | 'accountId' | 'brandId'>>;

export interface Publisher {
  platform: Platform;
  preflight(acc: Account): Promise<{ ok: boolean; reason?: string }>;
  publish(post: Post, media: Blob[], opts: { dryRun?: boolean }): Promise<PublishResult>;
  findExisting(post: FeedTarget): Promise<{ found: boolean; url?: string; pending?: boolean }>;
}

/** Self-repair is on: the rules learned so far. */
export interface HealSetup {
  rules: import('./rpa/heal').StoredRef[];
}

/** Messages exchanged between service worker and the RPA content script. */
export type RpaCommand =
  | { cmd: 'ping' }
  | { cmd: 'reply'; input: import('./rpa/reply').ReplyInput; heal?: HealSetup }
  | { cmd: 'findReply'; targetUrl: string; profileUrl: string; fingerprint: string }
  | { cmd: 'findOwnReply'; targetUrl: string; profileUrl: string; fingerprint: string }
  | { cmd: 'preflight'; platform: Platform; account: { profileUrl: string; pageName?: string }; heal?: HealSetup }
  | { cmd: 'publish'; platform: Platform; input: { text: string; files: { name: string; type: string; dataUrl: string }[]; dryRun: boolean; pageName?: string; topic?: string }; heal?: HealSetup }
  /** since (Instagram): ignore posts older than this time (ms) */
  | { cmd: 'findExisting'; platform: Platform; fingerprint: string; since?: number }
  | { cmd: 'findInActivity'; platform: Platform; fingerprint: string; groupName?: string }
  | { cmd: 'fixCaption'; platform: Platform; text: string }
  | { cmd: 'scrapeFeed'; platform: Platform; max: number }
  | { cmd: 'scrapeGroups'; platform: Platform }
  /** Instagram: links of the newest posts on the profile grid */
  | { cmd: 'recentPosts'; platform: Platform; max: number }
  /** MolmoWeb fallback: page size in CSS pixels, and one vetted action */
  | { cmd: 'viewport' }
  | { cmd: 'verifyReply'; targetUrl: string; targetText: string }
  | { cmd: 'molmoAct'; action: import('./rpa/molmoweb').MolmoExec };
