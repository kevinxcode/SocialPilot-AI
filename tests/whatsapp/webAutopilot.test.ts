// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://web.whatsapp.com/","pretendToBeVisual":true}
import { answerChat } from '@/services/whatsapp/answer';
import { capture, inbox } from '@/services/whatsapp/inbox';
import { getOutcome, getRunning, startChatSession, stopSession } from '@/services/whatsapp/running';
import { lockSession, type SessionLock } from '@/services/whatsapp/session';
import { readChat, type WhatsAppChat } from '@/services/whatsapp/web';
import { DONT_KNOW, monitorWebChat } from '@/services/whatsapp/webAutopilot';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';

vi.mock('@/content/whatsappShortcut.ts?script', () => ({ default: 'shortcut.js' }));
vi.mock('@/services/whatsapp/answer', () => ({ answerChat: vi.fn() }));

const fast = { pollMs: 5, settleMs: 0, guardMs: 5, retryMs: 5 };
const ok = { text: 'Bisa.', role: 'sales' as const, handoff: false, reason: '', sources: [] };
let clicks: string[] = [];
let n = 0;

const bubble = (text: string, out: boolean, jid = '01') => {
  const row = document.createElement('div');
  row.dataset.id = `${out}_${jid}@c.us_m${n++}`;
  row.innerHTML = `<div class="message-${out ? 'out' : 'in'}"><span class="selectable-text"></span></div>`;
  row.querySelector('span')!.textContent = text;
  document.querySelector('#main footer')!.before(row);
};
/** The real page functions run against this small WhatsApp page; a click on Send posts the bubble unless `silent`. */
function page(silent = false) {
  clicks = [];
  document.body.innerHTML = '<div id="main"><header><span title="Budi">Budi</span></header><footer><div role="textbox" contenteditable="true" tabindex="0"></div></footer></div>';
  bubble('Pesan lama', false);
  document.execCommand = vi.fn((_c, _s, value) => {
    const editor = document.activeElement!;
    editor.textContent = value ?? '';
    const send = document.createElement('button');
    send.setAttribute('aria-label', 'Send');
    send.addEventListener('click', () => {
      clicks.push(editor.textContent!);
      editor.textContent = '';
      send.remove();
      if (!silent) bubble(clicks.at(-1)!, true);
    });
    document.querySelector('footer')!.append(send);
    return true;
  });
}

let chat: WhatsAppChat;
let key: string;
let lock: SessionLock;
beforeEach(async () => {
  await resetDb();
  await Promise.all([inbox.threads.clear(), inbox.customers.clear(), inbox.handled.clear()]);
  await chrome.storage.local.clear();
  localStorage.clear();
  const held = new Set<string>();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (name: string, a: unknown, b?: (l: unknown) => Promise<unknown>) => {
      const work = (b ?? a) as (l: unknown) => Promise<unknown>;
      if (b && held.has(name)) return work(null);
      held.add(name);
      try { return await work({}); } finally { held.delete(name); }
    },
  } });
  await db.brands.bulkAdd(['A', 'B'].map((id) => ({ ...CUCIQU_SEED, id, name: 'Project ' + id, createdAt: 0, updatedAt: 0 })));
  await updateSettings({ homeProjectId: 'A', activeBrandId: 'A', whatsapp: { accountId: 'CS' } });
  Object.assign(chrome, {
    permissions: { request: async () => true, contains: async () => true },
    tabs: { query: async () => [{ id: 7 }], update: async () => undefined },
    scripting: { executeScript: async (x: { func: (...a: unknown[]) => unknown; args: unknown[] }) => [{ documentId: 'd', result: await x.func(...x.args) }] },
  });
  vi.mocked(answerChat).mockReset().mockResolvedValue(ok);
  page();
  chat = await readChat();
  key = await capture('A', chat, 'CS');
  lock = await lockSession('A', chat);
});

const start = (signal = new AbortController().signal, l = lock) => monitorWebChat(l, key, chat, signal, () => {}, fast);
const until = (check: () => unknown) => vi.waitFor(async () => { if (!(await check())) throw new Error('waiting'); }, { timeout: 3000, interval: 5 });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('leaves the old message alone, answers the new one once, then stops on STOP', async () => {
  const done = start();
  await pause(60);
  expect(answerChat).not.toHaveBeenCalled();
  bubble('Bisa multi cabang?', false);
  await until(() => clicks.length);
  await pause(60);
  expect(clicks).toHaveLength(1);
  expect(clicks[0]).toMatch(/^Bisa\. — Asisten AI/);
  bubble('STOP', false);
  expect(await done).toContain('berhenti');
  expect(await inbox.threads.get(key)).toMatchObject({ admin: true, automationStatus: 'stopped', consentStatus: 'stopped' });
  expect(clicks).toHaveLength(1);
});

test('a second session does not start next to a running one', async () => {
  const stop = new AbortController();
  const first = start(stop.signal);
  await pause(20);
  expect(await start()).toContain('sudah aktif');
  stop.abort();
  await first;
});

test('emergency stop while the AI writes: the signal reaches the answer and nothing is sent', async () => {
  const stop = new AbortController();
  let seen: AbortSignal | undefined;
  vi.mocked(answerChat).mockImplementation((_b, _m, _r, opts) => new Promise((resolve) => {
    seen = opts!.signal;
    seen!.addEventListener('abort', () => resolve(ok));
  }));
  const done = start(stop.signal);
  await pause(20);
  bubble('Harga?', false);
  await until(() => seen);
  stop.abort();
  expect(await done).toBe('Autopilot dihentikan.');
  expect(seen!.aborted).toBe(true);
  expect(clicks).toEqual([]);
  expect((await inbox.threads.get(key))?.admin).toBe(false);
});

test.each<[string, () => Promise<unknown>, string]>([
  ['pause all', () => updateSettings({ automation: { pausedAll: true } }), 'dijeda'],
  ['archived project', () => db.brands.update('A', { archivedAt: 1 }), 'diarsipkan'],
  ['deleted project', () => db.brands.delete('A'), 'dihapus'],
  ['changed account', () => updateSettings({ whatsapp: { accountId: 'Lain' } }, 'A'), 'Akun WhatsApp'],
  ['the button in WhatsApp', async () => { (globalThis as { waCleanup?: () => void }).waCleanup!(); }, 'WhatsApp Web'],
])('%s stops the session while the AI writes', async (_name, change, reason) => {
  let writing = false;
  vi.mocked(answerChat).mockImplementation((_b, _m, _r, opts) => new Promise((resolve) => {
    writing = true;
    opts!.signal!.addEventListener('abort', () => resolve(ok));
  }));
  const done = start();
  await pause(20);
  bubble('Harga?', false);
  await until(() => writing);
  await change();
  expect(await done).toContain(reason);
  expect(clicks).toEqual([]);
});

test('switching project in the dashboard does not change whose knowledge answers', async () => {
  const stop = new AbortController();
  const done = start(stop.signal);
  await updateSettings({ activeBrandId: 'B' });
  await pause(20);
  bubble('Harga?', false);
  await until(() => clicks.length);
  expect(vi.mocked(answerChat).mock.calls.map((c) => c[0])).toEqual(['A']);
  expect(await inbox.threads.where('brandId').equals('B').count()).toBe(0);
  stop.abort();
  await done;
});

test('another contact opened while the AI writes: reply discarded, thread flagged', async () => {
  vi.mocked(answerChat).mockImplementation(async () => {
    document.querySelector('header span')!.setAttribute('title', 'Ana');
    document.querySelectorAll('[data-id]').forEach((x) => x.remove());
    bubble('Halo', false, '02');
    return ok;
  });
  const done = start();
  await pause(20);
  bubble('Harga?', false);
  expect(await done).toMatch(/Chat berpindah/);
  expect(clicks).toEqual([]);
  expect(await inbox.threads.get(key)).toMatchObject({ admin: true, automationStatus: 'check' });
});

test('a manual draft is never overwritten', async () => {
  vi.mocked(answerChat).mockImplementation(async () => {
    document.querySelector('[role=textbox]')!.textContent = 'draf saya';
    return ok;
  });
  const done = start();
  await pause(20);
  bubble('Harga?', false);
  expect(await done).toMatch(/Draf lama tidak diubah/);
  expect(document.querySelector('[role=textbox]')!.textContent).toBe('draf saya');
  expect(clicks).toEqual([]);
});

test('a click that shows no message is flagged and never repeated, also in the next session', async () => {
  page(true);
  chat = await readChat();
  await capture('A', chat, 'CS');
  const done = start();
  await pause(20);
  bubble('Harga?', false);
  expect(await done).toContain('Tombol kirim diklik');
  expect(clicks).toHaveLength(1);
  expect(await inbox.threads.get(key)).toMatchObject({ automationStatus: 'check', admin: true });

  await inbox.threads.update(key, { admin: false, automationStatus: 'copilot' });
  chat = await readChat();
  const stop = new AbortController();
  const again = start(stop.signal, { ...lock, answerPending: true });
  await pause(80);
  stop.abort();
  await again;
  expect(clicks).toHaveLength(1);
});

test('the running session is published with its project and cleared at the end', async () => {
  const done = startChatSession('A', key, chat);
  await until(() => getRunning());
  expect(getRunning()).toMatchObject({ kind: 'chat', lock: { projectId: 'A', accountId: 'CS', contactKey: '01@c.us' } });
  await until(async () => (await chrome.storage.local.get('waSession')).waSession);
  expect(JSON.stringify(await chrome.storage.local.get('waSession'))).not.toContain('Budi');
  stopSession();
  await done;
  expect(getRunning()).toBeUndefined();
  expect(getOutcome()).toMatchObject({ projectId: 'A', failed: false });
});

describe('WhatsApp tab out of sight', () => {
  const show = (on: boolean) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (on ? 'visible' : 'hidden') });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  afterEach(() => { show(true); });

  test('pauses instead of ending, and answers what came in once the tab is back', async () => {
    const ctrl = new AbortController();
    const phases: string[] = [];
    let ended = false;
    const done = monitorWebChat(lock, key, chat, ctrl.signal, (p) => phases.push(p.phase), fast).finally(() => { ended = true; });
    await pause(40);
    show(false);
    bubble('Bisa multi cabang?', false);
    await pause(80);
    expect(ended).toBe(false);
    expect(clicks).toEqual([]);
    expect(phases.at(-1)).toBe('paused');
    show(true);
    await until(() => clicks.length);
    expect(clicks).toHaveLength(1);
    ctrl.abort();
    await done;
  });

  test('hidden while the AI writes: the reply waits and is sent once', async () => {
    const ctrl = new AbortController();
    vi.mocked(answerChat).mockImplementation(async () => { show(false); return ok; });
    const done = start(ctrl.signal);
    await pause(40);
    bubble('Bisa multi cabang?', false);
    await until(() => vi.mocked(answerChat).mock.calls.length);
    await pause(80);
    expect(clicks).toEqual([]);
    show(true);
    await until(() => clicks.length);
    await pause(60);
    expect(clicks).toHaveLength(1);
    ctrl.abort();
    await done;
  });

  test('hidden right after the click: the reply is confirmed later and the session goes on', async () => {
    const ctrl = new AbortController();
    const done = start(ctrl.signal);
    await pause(40);
    document.addEventListener('click', () => show(false), { once: true });
    bubble('Bisa multi cabang?', false);
    await until(() => clicks.length);
    await pause(80);
    expect((await inbox.threads.get(key))!.automationStatus).toBe('autopilot');
    show(true);
    await pause(60);
    expect((await inbox.threads.get(key))!.automationStatus).toBe('autopilot');
    ctrl.abort();
    await done;
    expect(clicks).toHaveLength(1);
  });

  test('stop still works while paused', async () => {
    const ctrl = new AbortController();
    const done = start(ctrl.signal);
    await pause(40);
    show(false);
    ctrl.abort();
    expect(await done).toMatch(/dihentikan/);
    expect(clicks).toEqual([]);
  });
});

test('AI down: tried again until it answers, the chat is not handed to a person', async () => {
  const ctrl = new AbortController();
  const down = { ...ok, text: '', handoff: true, reason: 'Penyedia AI gagal saat menyusun jawaban: offline', unavailable: true as const };
  vi.mocked(answerChat).mockResolvedValueOnce(down).mockResolvedValueOnce(down);
  const phases: string[] = [];
  const done = monitorWebChat(lock, key, chat, ctrl.signal, (p) => phases.push(p.phase), fast);
  await pause(40);
  bubble('Bisa multi cabang?', false);
  await until(() => clicks.length);
  expect(phases).toContain('offline');
  expect(answerChat).toHaveBeenCalledTimes(3);
  expect((await inbox.threads.get(key))!.admin).toBe(false);
  ctrl.abort();
  await done;
  expect(clicks).toHaveLength(1);
});

test('nothing in the material: says so once and stays, the second time in a row a person gets the chat', async () => {
  vi.mocked(answerChat).mockResolvedValue({ ...ok, text: '', handoff: true, noAnswer: true, reason: 'Belum ada di materi.' });
  const ctrl = new AbortController();
  const done = start(ctrl.signal);
  await pause(40);
  bubble('Jelaskan fitur baru ka', false);
  await until(() => clicks.length);
  expect(clicks[0]).toContain(`${DONT_KNOW.id} Sementara itu, mungkin info di sini membantu: https://cuciqu.com/ — Asisten AI`);
  await pause(40);
  expect(await inbox.threads.get(key)).toMatchObject({ admin: false, reason: 'Belum terjawab: Belum ada di materi.' });
  await inbox.handled.clear(); // the 20 s gap between replies is not what is tested here
  bubble('Terus yang lain?', false);
  await done;
  expect(clicks).toHaveLength(1);
  expect((await inbox.threads.get(key))!.admin).toBe(true);
});
