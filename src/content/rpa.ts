/** RPA content script — injected on demand by the service worker into the automation tab. */
import { runFindExisting, runFindInActivity, runPreflight, runPublish, runScrapeFeed, runScrapeGroups } from '@/services/publishing/rpa/engine';
import { FACEBOOK } from '@/services/publishing/rpa/selectors/facebook';
import { THREADS } from '@/services/publishing/rpa/selectors/threads';
import { FBGROUP } from '@/services/publishing/rpa/selectors/fbgroup';
import { INSTAGRAM } from '@/services/publishing/rpa/selectors/instagram';
import { runInstagramFindPost, runInstagramFixCaption, runInstagramPreflight, runInstagramPublish, runInstagramRecent } from '@/services/publishing/rpa/instagram';
import type { HealSetup, RpaCommand } from '@/services/publishing/Publisher';
import { canHeal, Healer } from '@/services/publishing/rpa/heal';
import type { EngineOpts, EngineResult } from '@/services/publishing/rpa/engine';
import { runReply, findReply, findOwnReply } from '@/services/publishing/rpa/reply';
import { runMolmoAct, viewport } from '@/services/publishing/rpa/molmoAct';
import { verifyReplyTarget } from '@/services/publishing/rpa/verifyReply';

let healer: Healer | undefined;
/** One per page: a box found during the login check is still known when the post is sent. */
function healerFor(platform: string, setup: HealSetup | undefined): Healer | undefined {
  if (!setup || !canHeal(platform)) return undefined;
  if (healer?.platform === platform) return healer.refill();
  healer = new Healer(setup.rules, async (step, elements) => {
    const id: unknown = await chrome.runtime.sendMessage({ type: 'rpa-heal', platform, step, elements });
    return typeof id === 'number' ? id : -1;
  }, platform);
  return healer;
}

/** Runs a sending command with self-repair, and reports which learned or new rules it used. */
async function withHeal(platform: string, setup: HealSetup | undefined, run: (o: EngineOpts) => Promise<EngineResult>): Promise<EngineResult> {
  const heal = healerFor(platform, setup);
  if (!heal) return run({});
  return { ...(await run({ heal })), heal: heal.report() };
}

const w = window as unknown as { __socialpilotRpa?: boolean };
if (!w.__socialpilotRpa) {
  w.__socialpilotRpa = true;
  chrome.runtime.onMessage.addListener((msg: RpaCommand & { __rpa?: true }, _sender, sendResponse) => {
    if (!msg?.__rpa) return false;
    const p = 'platform' in msg ? msg.platform : 'threads';
    const cfg = p === 'facebook' ? FACEBOOK : p === 'fbgroup' ? FBGROUP : p === 'instagram' ? INSTAGRAM : THREADS;
    const ig = p === 'instagram';
    const run = async () => {
      switch (msg.cmd) {
        case 'reply':
          return withHeal('threads', msg.heal, (o) => runReply(msg.input, o));
        case 'findReply':
          return findReply(msg.targetUrl, msg.profileUrl, msg.fingerprint);
        case 'findOwnReply':
          return findOwnReply(msg.targetUrl, msg.profileUrl, msg.fingerprint);
        case 'ping':
          return { ok: true };
        case 'preflight':
          return ig ? runInstagramPreflight(cfg, msg.account) : runPreflight(cfg, msg.account, { heal: healerFor(p, msg.heal) });
        case 'publish':
          return ig ? runInstagramPublish(cfg, msg.input) : withHeal(p, msg.heal, (o) => runPublish(cfg, msg.input, o));
        case 'findExisting':
          return ig ? runInstagramFindPost(msg.fingerprint, msg.since) : runFindExisting(cfg, msg.fingerprint);
        case 'fixCaption':
          return runInstagramFixCaption(cfg, msg.text);
        case 'findInActivity':
          return runFindInActivity(msg.fingerprint, msg.groupName);
        case 'scrapeFeed':
          return runScrapeFeed(cfg, msg.max);
        case 'recentPosts':
          return runInstagramRecent(cfg, msg.max);
        case 'scrapeGroups':
          return runScrapeGroups();
        case 'viewport':
          return viewport();
        case 'verifyReply':
          return verifyReplyTarget(msg.targetUrl, msg.targetText);
        case 'molmoAct':
          return runMolmoAct(msg.action);
      }
    };
    run()
      .then(sendResponse)
      .catch((e: Error) => sendResponse({ status: 'failed', ok: false, reason: `Content script error: ${e.message}` }));
    return true; // async response
  });
}
