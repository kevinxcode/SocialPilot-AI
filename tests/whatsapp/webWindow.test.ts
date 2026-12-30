vi.mock('@/content/whatsappShortcut.ts?script', () => ({ default: 'shortcut.js' }));

import { activateWhatsAppTab, openWhatsApp, readChat, showBeside } from '@/services/whatsapp/web';

/** Window 1 holds this page (tab 1); WhatsApp tabs are given as [tabId, windowId]. */
function setup(...wa: [number, number][]) {
  const calls: string[] = [];
  Object.assign(chrome, {
    permissions: { request: async () => true, contains: async () => true },
    tabs: {
      query: async (q: chrome.tabs.QueryInfo) => q.active ? [{ id: 1, windowId: 1 }]
        : wa.filter(([, w]) => !q.currentWindow || w === 1).map(([id, windowId]) => ({ id, windowId })),
      update: async (id: number) => { calls.push(`tab ${id}`); },
      create: async () => { calls.push('create'); },
    },
    windows: { update: async (id: number) => { calls.push(`window ${id}`); } },
    scripting: { executeScript: async () => { calls.push('read'); return [{ documentId: 'd', result: { snapshot: { latestId: 'x', chat: { contact: 'Budi', contactKey: '1@c.us', messages: [] } } } }]; } },
  });
  return calls;
}

test('WhatsApp in this window: only its tab is brought to the front', async () => {
  const calls = setup([7, 1]);
  expect(await activateWhatsAppTab()).toBe(7);
  expect(calls).toEqual(['tab 7']);
});

test('WhatsApp in its own window is found and shown, no second tab is opened', async () => {
  const calls = setup([7, 2]);
  expect(await activateWhatsAppTab()).toBe(7);
  await openWhatsApp();
  expect(calls).toEqual(['tab 7', 'window 2', 'tab 7', 'window 2']);
});

test('reading a chat in another window gives the focus back afterwards', async () => {
  const calls = setup([7, 2]);
  await readChat();
  expect(calls).toEqual(['tab 7', 'window 2', 'read', 'window 1']);
});

test('this window goes first; several in other windows are refused', async () => {
  setup([7, 1], [8, 2]);
  expect(await activateWhatsAppTab()).toBe(7);
  setup([7, 2], [8, 3]);
  await expect(activateWhatsAppTab()).rejects.toThrow('satu tab');
});

test.each([['same window', 1, ['create']], ['own window', 2, ['tab 7', 'window 2', 'window 2']]] as const)('side by side, WhatsApp in the %s: nothing overlaps', async (_n, windowId, expected) => {
  const calls = setup([7, windowId]);
  const boxes: chrome.windows.UpdateInfo[] = [];
  vi.stubGlobal('window', { screen: { availLeft: 0, availTop: 0, availWidth: 1500, availHeight: 800 } });
  const update = chrome.windows.update as unknown as (id: number, i: chrome.windows.UpdateInfo) => Promise<unknown>;
  Object.assign(chrome.windows, {
    getCurrent: async () => ({ id: 1 }),
    update: async (id: number, i: chrome.windows.UpdateInfo) => { if (i.width) boxes.push(i); return update(id, i); },
    create: async (i: chrome.windows.CreateData) => { expect(i.tabId).toBe(7); boxes.push(i); calls.push('create'); },
  });
  await showBeside();
  vi.unstubAllGlobals();
  expect(calls).toEqual(['window 1', 'window 1', ...expected, 'window 1']);
  expect(boxes[0].left! + boxes[0].width!).toBe(boxes[1].left);
  expect(boxes[1].left! + boxes[1].width!).toBe(1500);
});

test('a refused window position still moves WhatsApp to its own window', async () => {
  const calls = setup([7, 1]);
  vi.stubGlobal('window', { screen: { availWidth: 1500, availHeight: 800 } });
  Object.assign(chrome.windows, {
    getCurrent: async () => ({ id: 1 }),
    create: async (i: chrome.windows.CreateData) => { if (i.width) throw new Error('Invalid value for bounds.'); calls.push('create'); },
  });
  await showBeside();
  vi.unstubAllGlobals();
  expect(calls).toContain('create');
});
