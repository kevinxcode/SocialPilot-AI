// @vitest-environment jsdom
import Dexie from 'dexie';
import { Inbox, applyAnswer, capture, claimMessage, deleteCustomer, handToAdmin, inbox, isBlocked, resumeThread, setLeadStage, wasHandled } from '@/services/whatsapp/inbox';
import { customerContext, extractMemory, rememberCustomer } from '@/services/whatsapp/memory';
import { NO_CONSENT, hasExternalConsent, privacyOf, setExternalConsent, waRouter } from '@/services/whatsapp/privacy';
import { waModes, whatsappSummary } from '@/services/whatsapp/summary';
import { accountClaims, lockSession, sessionLimits } from '@/services/whatsapp/session';
import { aiRouter } from '@/services/ai/AIRouter';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';

vi.mock('@/content/whatsappShortcut.ts?script', () => ({ default: 'shortcut.js' }));

const chat = { contact: 'Budi', contactKey: '628@c.us', messages: [{ text: 'Harga?', fromMe: false }] };
const project = (id: string) => ({ ...CUCIQU_SEED, id, name: 'Project ' + id, createdAt: 0, updatedAt: 0 });

beforeEach(async () => {
  await resetDb();
  await Promise.all([inbox.threads.clear(), inbox.customers.clear(), inbox.handled.clear()]);
  await chrome.storage.local.clear();
  localStorage.clear();
  await db.brands.bulkAdd([project('A'), project('B')]);
  await updateSettings({ homeProjectId: 'A', activeBrandId: 'A' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('version 1 inboxes keep every row and get the new fields', async () => {
  const name = 'wa-migration-test';
  const old = new Dexie(name);
  old.version(1).stores({ threads: 'key,brandId,at' });
  const row = { brandId: 'A', contact: 'Budi', at: 5, messages: chat.messages, admin: false, note: 'langganan', stage: 'won' };
  await old.table('threads').bulkAdd([
    { ...row, key: JSON.stringify(['A', '1@c.us']) },
    { ...row, key: JSON.stringify(['B', '1@c.us']), brandId: 'B', stage: 'new', note: '' },
    { ...row, key: JSON.stringify(['A', '2@c.us']), admin: true, stage: 'new', messages: [{ text: 'STOP', fromMe: false }] },
  ]);
  old.close();
  const next = new Inbox(name);
  expect(await next.threads.count()).toBe(3);
  expect(await next.threads.get(JSON.stringify(['A', '1@c.us']))).toMatchObject({
    ...row, contactId: '1@c.us', leadStage: 'won', automationStatus: 'copilot', consentStatus: 'unknown', conversationId: expect.any(String),
  });
  expect(await next.threads.get(JSON.stringify(['A', '2@c.us']))).toMatchObject({ automationStatus: 'stopped', consentStatus: 'stopped' });
  expect(await next.customers.get(['A', '1@c.us'])).toMatchObject({ adminNote: 'langganan', status: 'customer' });
  expect(await next.customers.count()).toBe(3);
  await next.delete();
});

test('the same customer in two projects is two records; deleting one leaves the other', async () => {
  const a = await capture('A', chat);
  const b = await capture('B', chat);
  await rememberCustomer('A', '628@c.us', 'Budi', 'Nama saya Budi, punya 3 cabang', 'Kasir');
  await rememberCustomer('B', '628@c.us', 'Budi', 'Panggil Pak Bud');
  expect(await inbox.customers.get(['A', '628@c.us'])).toMatchObject({ nickname: 'Budi', outlets: 3, productInterest: ['Kasir'], questions: ['multi-cabang'] });
  expect(await inbox.customers.get(['B', '628@c.us'])).toMatchObject({ nickname: 'Pak Bud', productInterest: [] });
  await deleteCustomer('A', '628@c.us');
  expect(await inbox.threads.get(a)).toBeUndefined();
  expect(await inbox.customers.get(['A', '628@c.us'])).toBeUndefined();
  expect(await inbox.threads.get(b)).toBeDefined();
  expect(await inbox.customers.get(['B', '628@c.us'])).toBeDefined();
});

test('memory never keeps codes, passwords or payment data, and never overwrites what the user typed', async () => {
  for (const text of ['Butuh bantuan, OTP saya 123456', 'PIN 9999, cari laundry murah', 'kata sandi saya abc, nama saya Budi', 'cari 4111 1111 1111 1111']) {
    expect(extractMemory(text)).toEqual({ questions: [] });
  }
  await rememberCustomer('A', 'x@c.us', 'X', 'Saya butuh aplikasi kasir. Punya dua outlet');
  const row = (await inbox.customers.get(['A', 'x@c.us']))!;
  expect(row).toMatchObject({ needs: 'aplikasi kasir', outlets: 2 });
  await inbox.customers.put({ ...row, needs: 'laporan', adminNote: 'VIP' });
  await rememberCustomer('A', 'x@c.us', 'X', 'Saya butuh printer');
  const after = (await inbox.customers.get(['A', 'x@c.us']))!;
  expect(after.needs).toBe('laporan');
  expect(customerContext(after)).not.toContain('VIP');
});

test('a message can be taken once, also after a restart, and the marker holds no contact or text', async () => {
  expect(await claimMessage('628@c.us', 'MSG1')).toBe(true);
  expect(await claimMessage('628@c.us', 'MSG1')).toBe(false);
  expect((await Promise.all([claimMessage('628@c.us', 'M2'), claimMessage('628@c.us', 'M2')])).sort()).toEqual([false, true]);
  const reopened = new Inbox();
  expect(await reopened.handled.count()).toBe(2);
  reopened.close();
  expect(await wasHandled('628@c.us', 'MSG1')).toBe(true);
  expect(Object.keys((await inbox.handled.toArray())[0]).sort()).toEqual(['at', 'id']);
  expect((await inbox.handled.toArray()).every((h) => /^[0-9a-f]{64}$/.test(h.id))).toBe(true);
});

test('STOP blocks the contact for every project on the same WhatsApp account', async () => {
  const a = await capture('A', chat, 'CS');
  const b = await capture('B', chat, 'CS');
  await handToAdmin(a, 'STOP', 'stopped');
  expect(await isBlocked(b)).toBe(true);
  await inbox.threads.update(b, { whatsappAccountId: 'Lain' });
  expect(await isBlocked(b)).toBe(false);
  await resumeThread(a);
  expect(await isBlocked(a)).toBe(false);
});

test('answers move a lead forward but never back; stages keep the old field in step', async () => {
  const key = await capture('A', chat);
  const reply = { text: 'x', role: 'sales' as const, handoff: false, reason: '', sources: [] };
  await applyAnswer(key, reply);
  expect(await inbox.threads.get(key)).toMatchObject({ stage: 'interested', leadStage: 'interested', assignedAgent: 'wa-sales' });
  await setLeadStage(key, 'negotiation');
  await applyAnswer(key, reply);
  expect(await inbox.threads.get(key)).toMatchObject({ stage: 'interested', leadStage: 'negotiation' });
});

test('summary and modes are per project', async () => {
  const a = await capture('A', chat);
  await capture('B', { ...chat, contactKey: '1@c.us' });
  await setLeadStage(a, 'interested');
  await handToAdmin(a, 'x');
  localStorage.setItem('wa-manual:B', 'true');
  await updateSettings({ whatsapp: { accountId: 'CS' } }, 'A');
  await chrome.storage.local.set({ waSession: { projectId: 'A', projectName: 'Project A', accountId: 'CS', kind: 'inbox', count: 0, maxReplies: 15, until: Date.now() + 60_000, beat: Date.now() } });
  expect(await whatsappSummary('A')).toEqual({ needsAdmin: 1, newLeads: 1, conversations: 1, mode: 'autopilot' });
  expect(await whatsappSummary('B')).toEqual({ needsAdmin: 0, newLeads: 0, conversations: 1, mode: 'manual' });
  expect((await waModes()).map((m) => [m.brandId, m.mode, m.accountId])).toEqual([['A', 'autopilot', 'CS'], ['B', 'manual', undefined]]);
});

test('a session is bound to project and account; what cannot be determined stops it', async () => {
  await expect(lockSession('A', chat)).rejects.toThrow(/Akun WhatsApp/);
  await updateSettings({ whatsapp: { accountId: 'CS', maxReplies: 99, maxMinutes: 5 } }, 'A');
  await updateSettings({ whatsapp: { accountId: 'cs' } }, 'B');
  expect(await lockSession('A', chat)).toMatchObject({ projectId: 'A', projectName: 'Project A', accountId: 'CS', contactKey: '628@c.us', maxReplies: 15, maxMinutes: 5, answerPending: false });
  expect(await accountClaims('A', 'CS')).toEqual(['Project B']);
  await expect(lockSession('A', { ...chat, contactKey: undefined })).rejects.toThrow(/Kontak/);
  await expect(lockSession('hilang', chat)).rejects.toThrow(/Project/);
  await db.brands.update('A', { archivedAt: 1 });
  await expect(lockSession('A', chat)).rejects.toThrow(/diarsipkan/);
  expect(sessionLimits({ answerPending: false, maxReplies: 0, maxMinutes: NaN })).toEqual({ maxReplies: 1, maxMinutes: 60 });
});

describe('customer text and external providers', () => {
  const req = { purpose: 'interactive' as const, projectId: 'A', agent: 'wa-sales' as const, messages: [{ role: 'user' as const, content: 'halo' }] };
  const external = (ollama: boolean) => updateSettings({ providers: { nvidia: { enabled: true, apiKey: 'test-key' }, ollama: { enabled: ollama, model: 'qwen3:8b' } } });

  test('without consent nothing goes out: Ollama only, and no fallback when it fails', async () => {
    await external(true);
    const shared = vi.spyOn(aiRouter, 'generate');
    const fetch = vi.fn<(url: RequestInfo | URL) => Promise<Response>>().mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', fetch);
    await expect(waRouter.generate(req)).rejects.toThrow();
    expect(shared).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalled();
    for (const [url] of fetch.mock.calls) expect(String(url)).toContain('localhost:11434');
  });

  test('without consent and without Ollama it stops with a clear message', async () => {
    await external(false);
    await expect(waRouter.generate(req)).rejects.toThrow(NO_CONSENT);
  });

  test('consent is per project and can be withdrawn', async () => {
    await external(false);
    const shared = vi.spyOn(aiRouter, 'generate').mockResolvedValue({ text: 'ok', providerId: 'nvidia', modelId: 'm' });
    await setExternalConsent('A', true);
    expect((await waRouter.generate(req)).text).toBe('ok');
    await expect(waRouter.generate({ ...req, projectId: 'B' })).rejects.toThrow(NO_CONSENT);
    await setExternalConsent('A', false);
    expect(await hasExternalConsent('A')).toBe(false);
    await expect(waRouter.generate(req)).rejects.toThrow(NO_CONSENT);
    expect(shared).toHaveBeenCalledTimes(1);
  });

  test('a hosted Ollama model or a public Ollama server counts as external', async () => {
    await updateSettings({ providers: { ollama: { model: 'gpt-oss:120b-cloud' } } });
    expect(await privacyOf('A')).toMatchObject({ external: ['Ollama Cloud'], local: false });
    await updateSettings({ providers: { ollama: { model: 'qwen3:8b', baseUrl: 'https://ai.example.com' } } });
    expect(await privacyOf('A')).toMatchObject({ local: false, external: ['Ollama (server publik)'] });
    await updateSettings({ providers: { ollama: { baseUrl: 'http://localhost:11434' } } });
    expect(await privacyOf('A')).toMatchObject({ local: true, external: [] });
  });
});
