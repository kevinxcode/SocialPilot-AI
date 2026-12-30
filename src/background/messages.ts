import type { Platform } from '@/types/models';

/**
 * Messages from extension pages/popup to the service worker. `brandId` = the project it is for; without it the project
 * open in the dashboard.
 */
export type SwRequest =
  | { type: 'checkLogin'; platform: Platform; brandId?: string }
  | { type: 'dryRun'; platform: Platform; text: string; mediaIds?: string[]; groupId?: string; brandId?: string }
  | { type: 'checkGroup'; groupId: string }
  | { type: 'publishNow'; postId: string }
  | { type: 'commentNow'; ideaId?: string; brandId?: string }
  | { type: 'tick' }
  | { type: 'researchTrending'; brandId?: string }
  | { type: 'scanGroups'; brandId?: string }
  | { type: 'stopIdeaJob' }
  | { type: 'queueIdeas'; ids: string[]; platforms: Platform[]; removeAfter: boolean }
  | { type: 'replanAutopilot'; brandId?: string }
  /** emergency stop for every project: nothing is written or published until resumeAll */
  /** which build the running service worker comes from (in `status`) */
  | { type: 'build' }
  | { type: 'pauseAll' }
  | { type: 'resumeAll' }
  | { type: 'reviewDecision'; postId: string; approve: boolean };

/** Id of this build; empty in tests. */
export const BUILD = typeof __BUILD__ === 'string' ? __BUILD__ : '';

export type SwResponse = { ok: boolean; message?: string; status?: string; url?: string };

export async function sendToSw(msg: SwRequest): Promise<SwResponse> {
  try {
    const r = (await chrome.runtime.sendMessage(msg)) as SwResponse | undefined;
    return r ?? { ok: false, message: 'No response from background service' };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/**
 * Chrome can keep the old service worker after the files of an unpacked extension were replaced. That worker does not
 * know about projects or the emergency stop, so the user must reload the extension.
 */
export async function workerIsStale(): Promise<boolean> {
  if (!BUILD) return false;
  for (let i = 0; i < 2; i++) {
    if ((await sendToSw({ type: 'build' })).status === BUILD) return false;
    await new Promise((r) => setTimeout(r, 1500)); // it may just be starting
  }
  return true;
}
