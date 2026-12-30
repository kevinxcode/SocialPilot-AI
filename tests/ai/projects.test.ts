import { AIRouter } from '@/services/ai/AIRouter';
import { withAiPlace } from '@/services/ai/limiter';
import { abortAutopilotCalls } from '@/services/ai/stop';
import { OllamaProvider } from '@/services/ai/providers/OllamaProvider';
import { db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { AIProvider, ChatRequest, ChatResult } from '@/services/ai/types';
import type { AIModel, ProviderConfig, ProviderId } from '@/types/models';

let seen: { provider: ProviderId; cfg: ProviderConfig; req: ChatRequest }[];
let chat: (req: ChatRequest) => Promise<ChatResult>;
const router = new AIRouter({
  createProvider: (id, cfg) => ({ id, listModels: async () => [], test: async () => ({ ok: true, message: '', latencyMs: 0 }), chat: (req) => { seen.push({ provider: id, cfg, req }); return chat(req); } }) as AIProvider,
});
const messages = [{ role: 'user' as const, content: 'rahasia pelanggan' }];
const model = (providerId: ProviderId, id: string, pricing?: AIModel['pricing']): AIModel => ({ key: `${providerId}:${id}`, providerId, id, name: id, isFree: !pricing, vision: false, pricing });
const paid = { providerId: 'openrouter' as const, modelId: 'paid' };

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  seen = [];
  chat = async () => ({ text: 'ok', usage: { in: 1000, out: 1000 } });
  await db.models.bulkPut([model('ollama', 'qwen3:8b'), model('ollama', 'small'), model('openrouter', 'paid', { inPerM: 100, outPerM: 100 })]);
  await updateSettings({ homeProjectId: 'b1', router: { allowPaid: true, dailyCapUsd: 5 }, automation: { dailyCapUsd: 5 }, providers: { openrouter: { enabled: true, apiKey: 'k', model: 'paid' } } });
});

test('the agent settings of the request\'s project apply to both purposes', async () => {
  await updateSettings({ agents: { writer: { model: { providerId: 'ollama', modelId: 'small' }, temperature: 0.1, maxTokens: 77, contextLength: 4096, timeoutMs: 9000 } } }, 'b2');
  for (const purpose of ['interactive', 'autopilot'] as const) {
    await router.generate({ projectId: 'b2', agent: 'writer', purpose, messages, temperature: 0.9, format: 'json' });
    expect(seen.at(-1)).toMatchObject({ provider: 'ollama', cfg: { timeoutMs: 9000 }, req: { model: 'small', temperature: 0.1, maxTokens: 77, contextLength: 4096, format: 'json' } });
  }
  await router.generate({ projectId: 'b1', agent: 'writer', purpose: 'interactive', messages, temperature: 0.9 });
  expect(seen.at(-1)!.req).toMatchObject({ model: 'qwen3:8b', temperature: 0.9 });
  expect((await db.aiUsage.toArray()).map((u) => u.brandId).sort()).toEqual(['b1', 'b2', 'b2']);
});

test('retries of an agent stay on the same model', async () => {
  await updateSettings({ agents: { writer: { model: { providerId: 'ollama', modelId: 'small' }, retries: 2 } } });
  let n = 0;
  chat = async () => { if (++n < 3) throw Object.assign(new Error('Request timed out after 1s'), { name: 'ProviderError', status: 503 }); return { text: 'ok' }; };
  const r = await router.generate({ agent: 'writer', purpose: 'autopilot', messages }).catch((e: Error) => e);
  expect(seen.every((c) => c.req.model === 'small')).toBe(true);
  expect(r).toMatchObject({ text: 'ok' });
  expect(seen).toHaveLength(3);
});

test('offline mode never leaves the computer, even when an agent is set to a cloud model', async () => {
  await updateSettings({ router: { mode: 'offline' }, agents: { writer: { model: paid } } });
  await router.generate({ agent: 'writer', purpose: 'interactive', messages });
  await router.generate({ agent: 'writer', purpose: 'autopilot', messages });
  expect(seen.map((c) => c.provider)).toEqual(['ollama', 'ollama']);
});

test('the autopilot cap belongs to one project; the global cap covers all of them', async () => {
  const autopilot = { allowPaid: true, dailyCapUsd: 0.3, model: paid };
  await updateSettings({ autopilot }, 'b1');
  await updateSettings({ autopilot }, 'b2');
  const call = (projectId: string) => router.generate({ projectId, purpose: 'autopilot', messages });
  await call('b1'); // costs 0.2
  await expect(call('b1')).rejects.toMatchObject({ code: 'COST_CAP' });
  await call('b2'); // its own budget
  await db.aiUsage.clear();
  await updateSettings({ automation: { dailyCapUsd: 0.3 } });
  const both = await Promise.allSettled([call('b1'), call('b2')]);
  expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'COST_CAP' } });
});

test('emergency stop ends a running autopilot call at once and refuses new ones; the user\'s own call goes on', async () => {
  await updateSettings({ automation: { maxConcurrentAi: 2 } });
  let answer!: (r: ChatResult) => void;
  chat = () => new Promise((resolve) => { answer = resolve; }); // a provider that ignores the abort signal
  const auto = router.generate({ purpose: 'autopilot', agent: 'writer', messages });
  await vi.waitFor(() => expect(seen).toHaveLength(1));
  const mine = router.generate({ purpose: 'interactive', messages });
  await vi.waitFor(() => expect(seen).toHaveLength(2));
  await updateSettings({ automation: { pausedAll: true } });
  abortAutopilotCalls();
  await expect(auto).rejects.toMatchObject({ name: 'AutomationStoppedError' });
  answer({ text: 'punya saya' });
  expect((await mine).text).toBe('punya saya');
  await expect(router.generate({ purpose: 'autopilot', messages })).rejects.toMatchObject({ name: 'AutomationStoppedError' });
  expect(seen).toHaveLength(2);
});

test('agent runs keep the outcome, never the prompt', async () => {
  await router.generate({ projectId: 'b2', purpose: 'interactive', agent: 'writer', messages });
  chat = async () => { throw new Error('down'); };
  await router.generate({ projectId: 'b2', purpose: 'autopilot', agent: 'writer', messages }).catch(() => undefined);
  const runs = await db.agentRuns.toArray();
  expect(runs.map((r) => r.status).sort()).toEqual(['completed', 'failed']);
  expect(runs.every((r) => r.brandId === 'b2' && r.agent === 'writer')).toBe(true);
  expect(JSON.stringify(runs)).not.toContain('rahasia pelanggan');
});

describe.each([['Web Locks', true], ['memory', false]])('limit of simultaneous AI calls (%s)', (_, locks) => {
  beforeEach(() => { if (!locks) vi.stubGlobal('navigator', {}); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  test('never more than the limit at once, and every call gets its turn', async () => {
    let now = 0;
    let most = 0;
    await Promise.all(Array.from({ length: 7 }, () => withAiPlace(2, { waitMs: 5000 }, async () => {
      most = Math.max(most, ++now);
      await wait(5);
      now--;
    })));
    expect(most).toBe(2);
  });

  test('a nested call goes ahead after its wait instead of blocking forever', async () => {
    expect(await withAiPlace(1, { waitMs: 5000 }, () => withAiPlace(1, { waitMs: 20 }, async () => 'done'))).toBe('done');
  });

  test('waiting ends on abort and leaves the place usable', async () => {
    const stop = new AbortController();
    const first = withAiPlace(1, { waitMs: 5000 }, () => wait(30));
    const second = withAiPlace(1, { waitMs: 5000, signal: stop.signal }, async () => 'never');
    setTimeout(() => stop.abort(), 5);
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    await first;
    expect(await withAiPlace(1, { waitMs: 100 }, async () => 'free')).toBe('free');
  });
});

test('Ollama receives the JSON format and context size', async () => {
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ message: { content: '{}' }, done: true })));
  vi.stubGlobal('fetch', fetched);
  try {
    await new OllamaProvider({ enabled: true, baseUrl: 'http://localhost:11434', timeoutMs: 1000 }).chat({ model: 'm', messages, format: 'json', contextLength: 8192 });
    const body = JSON.parse(String(fetched.mock.calls.at(-1)![1].body));
    expect(body).toMatchObject({ format: 'json', options: { num_ctx: 8192 } });
  } finally { vi.unstubAllGlobals(); }
});
