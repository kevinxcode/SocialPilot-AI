/** Memory of the self-repair: rules proven by a post that really went live. Kept in extension storage and the backup. */
import { z } from 'zod';
import { uid } from '@/lib/utils';
import { HEAL_BY, HEAL_PLATFORMS, HEAL_STEPS, type HealPlatform, type HealReport } from './heal';

export const RULES_KEY = 'learnedRules';
/** Site languages and A/B tests can need more than one name for the same button. */
const MAX_PER_STEP = 3;
/** Failures in a row after which a rule is dropped (one may just be a bad connection). */
const MAX_STREAK = 2;

const ruleSchema = z.object({
  id: z.string().min(1),
  platform: z.enum(HEAL_PLATFORMS),
  step: z.enum(HEAL_STEPS),
  by: z.enum(HEAL_BY),
  name: z.string().min(1).max(40),
  model: z.string(),
  learnedAt: z.number(),
  lastUsedAt: z.number(),
  ok: z.number(),
  fail: z.number(),
  /** failures since the last success */
  streak: z.number(),
});
export type LearnedRule = z.infer<typeof ruleSchema>;

/** Unknown or damaged entries are dropped. */
const valid = (list: unknown): LearnedRule[] =>
  (Array.isArray(list) ? list : []).flatMap((r) => { const p = ruleSchema.safeParse(r); return p.success ? [p.data] : []; });

export async function learnedRules(): Promise<LearnedRule[]> {
  return valid((await chrome.storage.local.get(RULES_KEY))[RULES_KEY]);
}

function change(fn: (rules: LearnedRule[]) => LearnedRule[]): Promise<void> {
  const work = async () => chrome.storage.local.set({ [RULES_KEY]: fn(await learnedRules()) });
  return globalThis.navigator?.locks ? (navigator.locks.request('socialpilot-rules', work) as unknown as Promise<void>) : work();
}

const equal = (a: LearnedRule, b: LearnedRule) =>
  a.platform === b.platform && a.step === b.step && a.by === b.by && a.name.toLowerCase() === b.name.toLowerCase();

/** Newest first, a few per step, no doubles. */
function tidy(rules: LearnedRule[]): LearnedRule[] {
  const sorted = [...rules].sort((a, b) => b.lastUsedAt - a.lastUsedAt).filter((r, i, all) => all.findIndex((o) => equal(o, r)) === i);
  return sorted.filter((r, i) => sorted.slice(0, i).filter((o) => o.platform === r.platform && o.step === r.step).length < MAX_PER_STEP);
}

/** After a publish attempt: `live` = the post was seen on the profile. Only then is a new rule kept. */
export async function settleRules(platform: HealPlatform, report: HealReport, live: boolean, model: string): Promise<void> {
  if (!report.used.length && !(live && report.healed.length)) return;
  const now = Date.now();
  await change((rules) => tidy([
    ...rules
      .map((r) => (!report.used.includes(r.id) ? r
        : live ? { ...r, ok: r.ok + 1, streak: 0, lastUsedAt: now }
        : { ...r, fail: r.fail + 1, streak: r.streak + 1 }))
      .filter((r) => r.streak < MAX_STREAK),
    ...(live ? report.healed : []).map((h) => ({ ...h, id: uid(), platform, model, learnedAt: now, lastUsedAt: now, ok: 1, fail: 0, streak: 0 })),
  ]));
}

const PENDING_KEY = 'learnedRulesPending';
const PENDING_MS = 3 * 24 * 60 * 60_000;
const MAX_PENDING = 50;
interface Pending {
  at: number;
  platform: HealPlatform;
  report: HealReport;
  model: string;
}
async function changePending<T>(fn: (all: Record<string, Pending>) => T): Promise<T> {
  const work = async () => {
    const all = ((await chrome.storage.local.get(PENDING_KEY))[PENDING_KEY] ?? {}) as Record<string, Pending>;
    const out = fn(all);
    const fresh = Object.entries(all).filter(([, p]) => Date.now() - p.at < PENDING_MS).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PENDING);
    await chrome.storage.local.set({ [PENDING_KEY]: Object.fromEntries(fresh) });
    return out;
  };
  return globalThis.navigator?.locks ? ((await navigator.locks.request('socialpilot-rules-pending', work)) as T) : work();
}

/** Sent, but not seen yet (common for comments): the verdict waits for the later check of this post. */
export async function parkRules(postId: string, platform: HealPlatform, report: HealReport, model: string): Promise<void> {
  if (report.used.length || report.healed.length) await changePending((all) => void (all[postId] = { at: Date.now(), platform, report, model }));
}

/** The later check has looked: `live` = the post is there. Each attempt is counted once. */
export async function settleParked(postId: string, live: boolean): Promise<void> {
  const p = await changePending((all) => {
    const mine = all[postId];
    delete all[postId];
    return mine;
  });
  if (p) await settleRules(p.platform, p.report, live, p.model);
}

export const forgetRule = (id: string) => change((rules) => rules.filter((r) => r.id !== id));

/** Restores rules from a backup next to the ones already here. */
export const mergeRules = (incoming: unknown) => change((rules) => tidy([...rules, ...valid(incoming)]));
