import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { uid } from '@/lib/utils';
import type { AgentConfig, AgentRole, AIModel, AIUsage, ProviderConfig, ProviderId, Settings } from '@/types/models';
import { recordRun } from '@/services/agents/runs';
import { ownedBy } from '@/services/projects/scope';
import { CostGuard } from './CostGuard';
import { ModelRegistry, isPaid } from './ModelRegistry';
import { createProvider as defaultCreate } from './providers';
import { recordModel, recordProvider, resting } from './health';
import { AUTOPILOT_WAIT_MS, INTERACTIVE_WAIT_MS, withAiPlace } from './limiter';
import { AutomationStoppedError, autopilotSignal } from './stop';
import { ProviderError, type AIProvider, type ChatMessage, type ChatRequest, type ChatResult } from './types';

export type RouterErrorCode = 'NO_ELIGIBLE' | 'ALL_FAILED' | 'COST_CAP';

export interface RouterAttempt {
  providerId: ProviderId;
  modelId?: string;
  outcome: 'skipped' | 'failed';
  reason: string;
}

export class RouterError extends Error {
  constructor(
    public readonly code: RouterErrorCode,
    public readonly attempts: RouterAttempt[],
  ) {
    super(RouterError.describe(code, attempts));
    this.name = 'RouterError';
  }
  static describe(code: RouterErrorCode, attempts: RouterAttempt[]): string {
    const head =
      code === 'COST_CAP'
        ? 'Daily AI cost cap reached'
        : code === 'NO_ELIGIBLE'
          ? 'No eligible AI provider/model for this request'
          : 'All AI providers failed';
    const detail = attempts.map((a) => `${a.providerId}${a.modelId ? `/${a.modelId}` : ''}: ${a.reason}`).join('; ');
    return detail ? `${head} — ${detail}` : head;
  }
}

export interface GenerateRequest {
  /** project that pays for and owns this call; background work must always set it */
  projectId?: string;
  /** which agent asks: applies its own model and limits from the settings, and adds the call to the agent activity */
  agent?: AgentRole;
  messages: ChatMessage[];
  needsVision?: boolean;
  purpose: 'interactive' | 'autopilot';
  temperature?: number;
  maxTokens?: number;
  /** ask for valid JSON; always check the reply, only some providers enforce it */
  format?: 'json';
  /** the whole reply must be there within this time */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GenerateResult {
  text: string;
  providerId: ProviderId;
  modelId: string;
}

type ModelRef = NonNullable<AgentConfig['model']>;
/** Resolved once per request: who pays, which model is pinned, and the limits of the asking agent. */
interface Plan {
  s: Settings;
  agent: AgentConfig;
  /** model chosen for this agent: no other model may take over */
  pinned?: ModelRef;
  /** pinned model, else the project's autopilot model */
  chosen?: ModelRef;
}

interface Deps {
  createProvider?: (id: ProviderId, cfg: ProviderConfig) => AIProvider;
}

export class AIRouter {
  private create: (id: ProviderId, cfg: ProviderConfig) => AIProvider;
  constructor(deps: Deps = {}) {
    this.create = deps.createProvider ?? defaultCreate;
  }

  private plan(s: Settings, req: GenerateRequest): Plan {
    const agent = (req.agent && s.agents?.[req.agent]) || {};
    const autopilot = req.purpose === 'autopilot';
    // `null` = follow the default, on purpose; only a missing choice falls back to the older per-agent autopilot setting.
    const own = agent.model !== undefined ? agent.model : autopilot && req.agent ? s.autopilot.agentModels?.[req.agent] : null;
    // Offline mode stays on this computer: a cloud model chosen earlier is ignored, not used.
    const local = (m?: ModelRef | null) => (m && (s.router.mode !== 'offline' || m.providerId === 'ollama') ? m : undefined);
    const pinned = local(own);
    return { s, agent, pinned, chosen: pinned ?? (autopilot ? local(s.autopilot.model) : undefined) };
  }

  private order({ s, chosen }: Plan): ProviderId[] {
    if (chosen) return [chosen.providerId];
    switch (s.router.mode) {
      case 'manual':
        return s.router.manualProvider ? [s.router.manualProvider] : [];
      case 'offline':
        return ['ollama'];
      default:
        return s.router.priority;
    }
  }

  /** Picks the model for a provider, honouring vision and paid rules. Returns a skip reason when none fits. */
  private async pickModel(
    { s, chosen }: Plan,
    p: ProviderId,
    req: GenerateRequest,
    paidAllowed: boolean,
  ): Promise<{ model: string; info?: AIModel } | { skip: string }> {
    const preferred = chosen?.providerId === p ? chosen.modelId : s.providers[p].model;
    const freeOnly = s.router.mode === 'freeOnly';
    const ok = (id: string, info?: AIModel): string | null => {
      if (req.needsVision && info?.vision !== true) return 'model has no vision support';
      if (isPaid(p, info) && (freeOnly || !paidAllowed)) return freeOnly ? 'paid model blocked by Free-Only mode' : 'paid model not allowed';
      return id ? null : 'no model selected';
    };
    if (preferred) {
      const info = await ModelRegistry.get(p, preferred);
      const why = ok(preferred, info);
      if (!why) return { model: preferred, info };
      if (!req.needsVision || req.purpose === 'autopilot') return { skip: why };
    } else if (!req.needsVision) {
      return { skip: 'no model selected' };
    }
    // Vision fallback: first eligible vision model registered for this provider.
    const candidates = (await ModelRegistry.list(p)).filter((m) => m.vision);
    for (const c of candidates) if (!ok(c.id, c)) return { model: c.id, info: c };
    return { skip: 'no eligible vision model' };
  }

  async generate(req: GenerateRequest, onToken?: (t: string) => void): Promise<GenerateResult> {
    const started = Date.now();
    const s = await getSettings(req.projectId);
    const autopilot = req.purpose === 'autopilot';
    // Autopilot calls end at once when the emergency stop is pressed; calls the user makes do not.
    const stop = autopilot ? autopilotSignal() : undefined;
    const ctrl = new AbortController();
    const abort = () => ctrl.abort();
    for (const sig of [req.signal, stop]) {
      if (sig?.aborted) abort();
      sig?.addEventListener('abort', abort);
    }
    const track = (status: 'completed' | 'failed' | 'skipped', note: string, usage?: Partial<AIUsage>) =>
      req.agent
        ? recordRun({
            brandId: req.projectId ?? s.homeProjectId ?? '', agent: req.agent, status, note, ms: Date.now() - started,
            ...(usage ? { modelId: `${usage.providerId}/${usage.modelId}`, inTokens: usage.inTokens, outTokens: usage.outTokens, costUsd: usage.costUsd } : {}),
          })
        : undefined;
    try {
      if (autopilot && s.automation?.pausedAll) throw new AutomationStoppedError();
      const { usage, ...result } = await withAiPlace(
        s.automation?.maxConcurrentAi ?? 1,
        { waitMs: autopilot ? AUTOPILOT_WAIT_MS : INTERACTIVE_WAIT_MS, signal: ctrl.signal },
        () => this.run(this.plan(s, req), req, ctrl.signal, onToken),
      );
      await track('completed', s.language === 'en' ? 'Finished' : 'Selesai', usage);
      return result;
    } catch (e) {
      const err = stop?.aborted ? new AutomationStoppedError() : (e as Error);
      // Provider and router errors only: they name the cause and never contain the prompt.
      await track(ctrl.signal.aborted || err instanceof AutomationStoppedError ? 'skipped' : 'failed', ctrl.signal.aborted && !stop?.aborted ? (s.language === 'en' ? 'Cancelled' : 'Dibatalkan') : err.message);
      throw err;
    } finally {
      for (const sig of [req.signal, stop]) sig?.removeEventListener('abort', abort);
    }
  }

  private async run(plan: Plan, req: GenerateRequest, signal: AbortSignal, onToken?: (t: string) => void): Promise<GenerateResult & { usage: AIUsage }> {
    const { s, agent, pinned } = plan;
    const autopilot = req.purpose === 'autopilot';
    const paidAllowed = autopilot ? s.autopilot.allowPaid : s.router.allowPaid;
    const cap = autopilot ? s.autopilot.dailyCapUsd : s.router.dailyCapUsd;
    const globalCap = s.automation?.dailyCapUsd ?? Infinity;
    const brandId = req.projectId ?? s.homeProjectId;
    // The autopilot cap belongs to the project; the cap for manual use is one setting for the whole app.
    const owns = autopilot ? ownedBy(brandId, s.homeProjectId) : undefined;
    const maxTokens = agent.maxTokens ?? req.maxTokens;
    const chat: Omit<ChatRequest, 'model'> = {
      messages: req.messages, maxTokens, temperature: agent.temperature ?? req.temperature,
      ...(agent.contextLength ? { contextLength: agent.contextLength } : {}), ...(req.format ? { format: req.format } : {}),
    };
    const limitMs = agent.timeoutMs ?? req.timeoutMs;
    const attempts: RouterAttempt[] = [];
    let tried = false;
    let capHit = false;
    const order = this.order(plan);
    const rest = await resting();
    const usable = (p: ProviderId) => !!s.providers[p]?.enabled && (p === 'ollama' || !!s.providers[p]?.apiKey);
    // A provider that keeps failing is skipped for a while — but only when another usable one can take over.
    const restProvider = (p: ProviderId) => rest.provider(p) && order.some((o) => o !== p && usable(o) && !rest.provider(o));

    for (const p of order) {
      const cfg = s.providers[p] && limitMs ? { ...s.providers[p], timeoutMs: limitMs } : s.providers[p];
      if (s.router.mode === 'offline' && p !== 'ollama') continue;
      if (usable(p) && restProvider(p)) {
        attempts.push({ providerId: p, outcome: 'skipped', reason: 'resting after repeated failures' });
        continue;
      }
      if (!cfg?.enabled) {
        attempts.push({ providerId: p, outcome: 'skipped', reason: 'provider disabled' });
        continue;
      }
      if (p !== 'ollama' && !cfg.apiKey) {
        attempts.push({ providerId: p, outcome: 'skipped', reason: 'API key missing' });
        continue;
      }
      const pick = await this.pickModel(plan, p, req, paidAllowed);
      if ('skip' in pick) {
        attempts.push({ providerId: p, outcome: 'skipped', reason: pick.skip });
        continue;
      }
      let reservation: AIUsage | undefined;
      const paid = isPaid(p, pick.info);
      /** Holds the worst-case cost of one call; false when a daily limit would be passed. */
      const reserve = async (): Promise<boolean> => {
        // Conservative input estimate including message framing, plus the provider output limit.
        const input = new TextEncoder().encode(JSON.stringify(req.messages)).length + 64 * (req.messages.length + 1);
        const output = maxTokens ?? 2048;
        const row: AIUsage = {
          id: uid(), at: Date.now(), providerId: p, modelId: pick.model, purpose: req.purpose, agent: req.agent, brandId,
          inTokens: input, outTokens: output, costUsd: CostGuard.estimate(pick.info!, { in: input, out: output }),
          ok: false, latencyMs: 0, estimated: true,
        };
        if (!Number.isSafeInteger(output) || output <= 0 || !(await CostGuard.reserve(row, cap, s.timezone, { owns, globalCap }))) return false;
        reservation = row;
        return true;
      };
      if (paid) {
        const pricing = pick.info?.pricing;
        if (!pricing || ![pricing.inPerM, pricing.outPerM].every((v) => Number.isFinite(v) && v >= 0)) {
          attempts.push({ providerId: p, modelId: pick.model, outcome: 'skipped', reason: 'price unknown — cannot enforce the daily cap' });
          continue;
        }
        if (!(await reserve())) {
          capHit = true;
          attempts.push({ providerId: p, modelId: pick.model, outcome: 'skipped', reason: `insufficient budget under daily cap $${cap}${Number.isFinite(globalCap) ? ` (all projects: $${globalCap})` : ''}` });
          continue;
        }
      }

      tried = true;
      // Free models are often rate-limited upstream: try other FREE models of the same provider before moving on.
      const candidates: { id: string; info?: AIModel }[] = [{ id: pick.model, info: pick.info }];
      if (!pinned && p !== 'ollama' && !paid) {
        const alts = (await ModelRegistry.list(p))
          .filter((m) => m.isFree && m.id !== pick.model && (!req.needsVision || m.vision))
          .sort((a, b) => Number(b.id === 'openrouter/free') - Number(a.id === 'openrouter/free'));
        // Models that keep failing are left out for a while (they used to be retried on every single request).
        candidates.push(...alts.filter((m) => !rest.model(p, m.id)).slice(0, MAX_FREE_ALTERNATIVES).map((m) => ({ id: m.id, info: m })));
        if (candidates.length > 1 && rest.model(p, pick.model)) candidates.shift();
      }
      let refreshed = false;
      let retries = Math.max(0, Math.min(5, Math.floor(agent.retries ?? 0)));
      const triedIds = new Set<string>();
      for (let ci = 0; ci < candidates.length; ci++) {
        const cand = candidates[ci];
        triedIds.add(cand.id);
        const t0 = Date.now();
        try {
          const r = await withDeadline(signal, limitMs ?? Math.max(HANG_MS, cfg.timeoutMs * 3), (sig) =>
            this.create(p, cfg).chat({ ...chat, model: cand.id, signal: sig }, onToken));
          const reported = r.usage && [r.usage.in, r.usage.out].every((v) => Number.isSafeInteger(v) && v > 0);
          const usage = reported ? r.usage! : { in: reservation?.inTokens ?? 0, out: reservation?.outTokens ?? 0 };
          const row: AIUsage = {
            id: reservation?.id ?? uid(),
            brandId,
            at: reservation?.at ?? Date.now(),
            agent: req.agent,
            estimated: !!reservation && !reported,
            providerId: p,
            modelId: cand.id,
            purpose: req.purpose,
            inTokens: usage.in,
            outTokens: usage.out,
            costUsd: CostGuard.estimate(cand.info ?? { providerId: p, isFree: false }, usage),
            ok: true,
            latencyMs: Date.now() - t0,
          };
          await CostGuard.record(row);
          await db.providers.put({ ...((await db.providers.get(p)) ?? { id: p }), lastSuccessAt: Date.now(), lastError: undefined });
          await recordModel(p, cand.id, true);
          await recordProvider(p, true);
          return { text: r.text, providerId: p, modelId: cand.id, usage: row };
        } catch (e) {
          if (signal.aborted) throw e;
          const reason = (e as Error).message;
          attempts.push({ providerId: p, modelId: cand.id, outcome: 'failed', reason });
          // A timeout may still be billed. Leave the original estimate in place in that case.
          const status = (e as { status?: number }).status;
          if (!reservation || (status && status >= 400 && status < 500 && status !== 408)) await CostGuard.record({
            id: reservation?.id ?? uid(),
            brandId,
            agent: req.agent,
            at: Date.now(),
            providerId: p,
            modelId: cand.id,
            purpose: req.purpose,
            inTokens: 0,
            outTokens: 0,
            costUsd: 0,
            ok: false,
            latencyMs: Date.now() - t0,
          });
          await db.providers.put({ ...((await db.providers.get(p)) ?? { id: p }), lastError: reason });
          // This agent asked for more tries of the same model; a paid try needs its own reservation.
          if (retries > 0 && isRetryable(e) && !isGoneModel(e) && (!paid || (await reserve()))) {
            retries--;
            ci--;
            continue;
          }
          await recordModel(p, cand.id, false);
          // Model removed upstream (e.g. a free model retired): drop it from the cached list so it is not tried again.
          if (isGoneModel(e)) await db.models.delete(`${p}:${cand.id}`).catch(() => undefined);
          if (!isRetryable(e)) break;
          // Every cached free model failed: the list is probably stale — refresh it once and try fresh free models.
          if (!pinned && ci === candidates.length - 1 && !refreshed && p !== 'ollama' && !paid) {
            refreshed = true;
            const fresh = await ModelRegistry.refresh(p, this.create(p, cfg)).catch(() => [] as AIModel[]);
            candidates.push(
              ...fresh
                .filter((m) => m.isFree && !triedIds.has(m.id) && (!req.needsVision || m.vision))
                .slice(0, MAX_FREE_ALTERNATIVES)
                .map((m) => ({ id: m.id, info: m })),
            );
          }
        }
      }
      // Reaching here means every model of this provider failed for this request.
      await recordProvider(p, false);
      if (s.router.mode === 'manual') break;
    }
    throw new RouterError(tried ? 'ALL_FAILED' : capHit ? 'COST_CAP' : 'NO_ELIGIBLE', attempts);
  }
}

const MAX_FREE_ALTERNATIVES = 3;
/** A reply that streams longer than this is stuck; without a limit it would hold its place for every other call. */
const HANG_MS = 10 * 60_000;

/** Ends as soon as the caller aborts or the time is up, even when the provider does not react to the signal. */
async function withDeadline(outer: AbortSignal, ms: number, work: (signal: AbortSignal) => Promise<ChatResult>): Promise<ChatResult> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = () => {};
  const ended = new Promise<never>((_, reject) => {
    onAbort = () => { ctrl.abort(); reject(new DOMException('Aborted', 'AbortError')); };
    outer.addEventListener('abort', onAbort);
    timer = setTimeout(() => { ctrl.abort(); reject(new ProviderError(`Request timed out after ${Math.round(ms / 1000)}s`)); }, ms);
  });
  if (outer.aborted) onAbort();
  try {
    return await Promise.race([work(ctrl.signal), ended]);
  } finally {
    clearTimeout(timer);
    outer.removeEventListener('abort', onAbort);
  }
}

/** The provider says the model does not exist (any more). */
function isGoneModel(e: unknown): boolean {
  const err = e as { status?: number; message?: string };
  return err.status === 404 || /HTTP 404|no longer available|model not found|not a valid model/i.test(err.message ?? '');
}

/** Rate limits, server errors, timeouts and empty replies are worth retrying on another model; auth errors are not. */
function isRetryable(e: unknown): boolean {
  const err = e as { status?: number; retryable?: boolean; message?: string };
  if (err.status === 401 || err.status === 403) return false;
  if (err.retryable === false) return false;
  return true;
}

export const aiRouter = new AIRouter();
