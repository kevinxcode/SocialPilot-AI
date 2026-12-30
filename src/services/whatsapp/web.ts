import { isAwake, release, shareTab } from './awake';
import { inspectChat, type Snapshot, type WhatsAppChat } from '@/content/whatsapp';
import shortcutScript from '@/content/whatsappShortcut.ts?script';

export type { WhatsAppChat };
const origin = 'https://web.whatsapp.com/';
const permission = { origins: [origin + '*'] };
const shortcutId = 'socialpilot-whatsapp-assistant';

export async function shortcutEnabled(): Promise<boolean> {
  return (await chrome.permissions.contains(permission)) &&
    (await chrome.scripting.getRegisteredContentScripts({ ids: [shortcutId] })).length > 0;
}

export async function enableShortcut(enabled: boolean): Promise<void> {
  if (enabled && !(await chrome.permissions.request(permission))) throw new Error('Izin WhatsApp Web belum diberikan.');
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [shortcutId] });
  if (scripts.length) await chrome.scripting.unregisterContentScripts({ ids: [shortcutId] });
  if (enabled) {
    await chrome.scripting.registerContentScripts([{
      id: shortcutId, matches: permission.origins, js: [shortcutScript], runAt: 'document_idle',
    }]);
  }
  const tabs = await chrome.tabs.query({ url: origin + '*' });
  await Promise.all(tabs.map(async ({ id }) => {
    if (id == null) return;
    const target = { tabId: id };
    if (enabled) await chrome.scripting.executeScript({ target, files: [shortcutScript] });
    else await chrome.scripting.executeScript({ target, func: (key: string) => document.getElementById(key)?.remove(), args: [shortcutId] });
  }));
}
const sessions = new WeakMap<WhatsAppChat, { tabId: number; documentId: string; snapshot: Snapshot }>();

export async function activateBoundChat(chat: WhatsAppChat) {
  const session = sessions.get(chat);
  const tab = await findTab();
  if (!session || !chat.contactKey || tab?.id !== session.tabId) throw new Error('Baca ulang chat aktif terlebih dahulu.');
  await show(tab);
  return { tabId: session.tabId, documentIds: [session.documentId] };
}

/** The single WhatsApp Web tab, brought to the front (its page only works while visible). */
export async function activateWhatsAppTab(): Promise<number> {
  if (!(await chrome.permissions.request(permission))) throw new Error('Izin WhatsApp Web belum diberikan.');
  const tab = await findTab();
  if (!tab) throw new Error('Buka WhatsApp Web terlebih dahulu.');
  await show(tab);
  return tab.id;
}

interface WaTab { id: number; /** set when WhatsApp is in another Chrome window than this page */ windowId?: number }
/** WhatsApp in this window, else the only one in any other window (its own window lets the user switch tabs freely). */
async function findTab(): Promise<WaTab | undefined> {
  const here = await chrome.tabs.query({ currentWindow: true, url: origin + '*' });
  const tabs = here.length ? here : await chrome.tabs.query({ url: origin + '*' });
  if (tabs.length > 1) throw new Error('Gunakan satu tab WhatsApp Web saja.');
  const [tab] = tabs;
  return tab?.id == null ? undefined : { id: tab.id, ...(here.length ? {} : { windowId: tab.windowId }) };
}

async function show(tab: WaTab): Promise<void> {
  if (isAwake()) return; // works where it is: do not pull the user away
  await chrome.tabs.update(tab.id, { active: true });
  if (tab.windowId === undefined) return;
  await chrome.windows.update(tab.windowId, { focused: true });
  await new Promise((r) => setTimeout(r, 600)); // a covered window counts as hidden until Chrome notices
}

/** Shares the WhatsApp tab so it works out of sight. False when that did not happen, also when another tab was picked. */
export async function keepAwake(): Promise<boolean> {
  if (!(await chrome.permissions.request(permission))) return false;
  const tab = await findTab();
  if (!tab || !(await shareTab())) return false;
  await new Promise((r) => setTimeout(r, 500));
  const [run] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.visibilityState === 'visible' }).catch(() => []);
  if (run?.result) return true;
  release();
  return false;
}

/** Before a session: shared if the user agrees, else in a window of its own next to this page. */
export async function keepVisible(): Promise<void> {
  if (!(await keepAwake().catch(() => false))) await showBeside().catch(() => undefined); // a missing tab is reported by the session
}

/** Two windows next to each other, WhatsApp in its own: both stay visible, so Autopilot goes on while the user works here. */
export async function showBeside(): Promise<void> {
  const tab = await findTab();
  if (!tab) throw new Error('Buka WhatsApp Web terlebih dahulu.');
  const me = (await chrome.windows.getCurrent()).id!;
  const area = window.screen as Screen & { availLeft?: number; availTop?: number };
  const left = area.availLeft ?? 0, top = area.availTop ?? 0, height = area.availHeight;
  const mine = Math.floor(area.availWidth * 0.45); // WhatsApp hides its chat list when narrow, so it gets more
  const place = { left: left + mine, top, width: area.availWidth - mine, height };
  await chrome.windows.update(me, { state: 'normal' }); // a maximised window would cover the other one
  // Chrome refuses a place it considers off-screen (unusual monitor setups). Separate windows matter more than their place.
  await chrome.windows.update(me, { left, top, width: mine, height }).catch(() => undefined);
  if (tab.windowId === undefined) {
    await chrome.windows.create({ tabId: tab.id, focused: true, ...place }).catch(() => chrome.windows.create({ tabId: tab.id, focused: true }));
  }
  else {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { state: 'normal' });
    await chrome.windows.update(tab.windowId, { ...place, focused: true }).catch(() => chrome.windows.update(tab.windowId!, { focused: true }));
  }
  await chrome.windows.update(me, { focused: true });
}

export async function openWhatsApp(): Promise<void> {
  const tab = await findTab();
  if (!tab) await chrome.tabs.create({ url: origin });
  else await show(tab);
}

export async function readChat(): Promise<WhatsAppChat> {
  if (!(await chrome.permissions.request(permission))) throw new Error('Izin membaca WhatsApp Web belum diberikan.');
  const tab = await findTab();
  if (!tab) throw new Error('Buka WhatsApp Web lalu pilih percakapan.');
  const tabId = tab.id;
  const [previous] = await chrome.tabs.query({ currentWindow: true, active: true });
  await show(tab);
  try {
    const [run] = await chrome.scripting.executeScript({
      target: { tabId }, func: inspectChat, args: [{ mode: 'read' } as const],
    });
    const result = run?.result;
    if (result && 'error' in result) throw new Error(result.error);
    if (!run?.documentId || !result || !('snapshot' in result)) throw new Error('Tidak dapat membaca percakapan.');
    const chat = structuredClone(result.snapshot.chat);
    sessions.set(chat, { tabId, documentId: run.documentId, snapshot: result.snapshot });
    return chat;
  } finally {
    if (tab.windowId !== undefined && previous?.windowId != null) await chrome.windows.update(previous.windowId, { focused: true }).catch(() => undefined);
    const [current] = await chrome.tabs.query({ currentWindow: true, active: true });
    if (current?.id === tabId && previous?.id != null && previous.id !== tabId) {
      await chrome.tabs.update(previous.id, { active: true }).catch(() => undefined);
    }
  }
}

export async function fillDraft(chat: WhatsAppChat, text: string): Promise<void> {
  const session = sessions.get(chat);
  if (!session || JSON.stringify(session.snapshot.chat) !== JSON.stringify(chat)) throw new Error('Baca ulang percakapan.');
  if (!text.trim()) throw new Error('Draf kosong.');
  if (!(await chrome.permissions.contains(permission))) throw new Error('Izin WhatsApp Web sudah dicabut.');
  const { tabId, documentId, snapshot } = session;
  const tab = await findTab();
  if (tab?.id !== tabId) throw new Error('Tab WhatsApp berubah. Baca ulang percakapan.');
  await show(tab);
  const [run] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] }, func: inspectChat,
    args: [{ mode: 'fill', expected: snapshot, text: text.trim() } as const],
  });
  if (run?.result && 'error' in run.result) throw new Error(run.result.error);
  if (!run?.result || !('filled' in run.result)) throw new Error('Periksa draf di WhatsApp Web.');
  sessions.delete(chat);
}
