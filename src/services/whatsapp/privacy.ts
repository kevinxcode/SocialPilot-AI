/**
 * Customer messages leave this computer only when the project agreed to it (storage key waExternalConsent:<projectId>).
 * Without consent answers are written by Ollama, or not at all.
 */
import { CostGuard } from '@/services/ai/CostGuard';
import { aiRouter } from '@/services/ai/AIRouter';
import { PROVIDER_LABELS, createProvider } from '@/services/ai/providers';
import type { RouterLike } from '@/services/content/generate';
import { isPrivateHost } from '@/services/knowledge/net';
import { getSettings } from '@/services/storage/settings';
import { uid } from '@/lib/utils';
import type { ProviderId, Settings } from '@/types/models';

const keyOf = (projectId: string) => `waExternalConsent:${projectId}`;
export async function hasExternalConsent(projectId: string): Promise<boolean> {
  return (await chrome.storage.local.get(keyOf(projectId)))[keyOf(projectId)] === true;
}
export async function setExternalConsent(projectId: string, given: boolean): Promise<void> {
  if (given) await chrome.storage.local.set({ [keyOf(projectId)]: true });
  else await chrome.storage.local.remove(keyOf(projectId));
}

/** Ollama's hosted models run on ollama.com although the local server answers. */
const hosted = (model?: string) => !!model && /[:-]cloud$/i.test(model);
/** An Ollama address on the public internet is an outside service like any other. */
function publicServer(s: Settings): boolean {
  try { return !isPrivateHost(new URL(s.providers.ollama.baseUrl).hostname); } catch { return true; }
}

/** External services the router could use for a chat answer, including as a fallback when the local model fails. */
export function externalProviders(s: Settings): string[] {
  const order: ProviderId[] = s.router.mode === 'offline' ? ['ollama'] :
    s.router.mode === 'manual' ? (s.router.manualProvider ? [s.router.manualProvider] : []) : s.router.priority;
  const picked = Object.entries(s.agents).filter(([id]) => id.startsWith('wa-') || id === 'product').map(([, a]) => a?.model);
  const ids = new Set([...order, ...(s.router.mode === 'offline' ? [] : picked.map((m) => m?.providerId))].filter((p): p is ProviderId => !!p));
  const out = [...ids].filter((p) => p !== 'ollama' && s.providers[p]?.enabled && !!s.providers[p]?.apiKey).map((p) => PROVIDER_LABELS[p]);
  if (ids.has('ollama') && s.providers.ollama.enabled && publicServer(s)) out.push('Ollama (server publik)');
  else if (ids.has('ollama') && s.providers.ollama.enabled && [s.providers.ollama.model, ...picked.filter((m) => m?.providerId === 'ollama').map((m) => m?.modelId)].some(hosted)) out.push('Ollama Cloud');
  return out;
}

export interface Privacy { external: string[]; consent: boolean; local: boolean }
export async function privacyOf(projectId: string): Promise<Privacy> {
  const s = await getSettings(projectId);
  return { external: externalProviders(s), consent: await hasExternalConsent(projectId), local: s.providers.ollama.enabled && !!s.providers.ollama.model && !hosted(s.providers.ollama.model) && !publicServer(s) };
}
export const NO_CONSENT = 'Pesan pelanggan belum boleh dikirim ke penyedia AI di luar komputer ini. Beri persetujuan di Pengaturan WhatsApp atau gunakan Ollama.';

/** Router for WhatsApp: checked again on every call, so withdrawing consent works at once. */
export const waRouter: RouterLike = {
  async generate(req) {
    if (!req.projectId) throw new Error('Project tidak diketahui.');
    const p = await privacyOf(req.projectId);
    if (!p.external.length || p.consent) return aiRouter.generate(req);
    if (!p.local) throw new Error(NO_CONSENT);
    // The shared router falls back to other providers when Ollama fails, so it cannot be used here.
    const s = await getSettings(req.projectId);
    const own = req.agent ? s.agents[req.agent]?.model : undefined;
    const model = own?.providerId === 'ollama' && !hosted(own.modelId) ? own.modelId : s.providers.ollama.model!;
    const at = Date.now();
    const usage = { id: uid(), at, brandId: req.projectId, agent: req.agent, providerId: 'ollama' as const, modelId: model, purpose: req.purpose, costUsd: 0 };
    try {
      const r = await createProvider('ollama', s.providers.ollama).chat({ model, messages: req.messages, temperature: req.temperature, maxTokens: req.maxTokens, signal: req.signal });
      await CostGuard.record({ ...usage, inTokens: r.usage?.in ?? 0, outTokens: r.usage?.out ?? 0, ok: true, latencyMs: Date.now() - at });
      return { text: r.text, providerId: 'ollama', modelId: model };
    } catch (e) {
      if (!req.signal?.aborted) await CostGuard.record({ ...usage, inTokens: 0, outTokens: 0, ok: false, latencyMs: Date.now() - at });
      throw e;
    }
  },
};
