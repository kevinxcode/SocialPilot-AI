export interface WhatsAppChat {
  contact: string;
  contactKey?: string;
  messages: { text: string; fromMe: boolean }[];
}

export interface Snapshot {
  chat: WhatsAppChat;
  latestId: string;
  /** WhatsApp's own time of the last message, e.g. "11:32, 21/12/2026" (order depends on the locale) */
  latestTime?: string;
}

// Injected as an isolated function by chrome.scripting. Keep all runtime dependencies inside.
type ChatAction = { mode: 'read' } | { mode: 'fill' | 'send'; expected: Snapshot; text: string; sessionId?: string };
/** touched: text was already put in the reply box, so a person must look at it */
type Failure = { error: string; touched?: true };

export function inspectChat(action: ChatAction):
  Failure | { snapshot: Snapshot } | { filled: true } | Promise<Failure | { sent: true } | { filled: true }> {
  function read(): Failure | { snapshot: Snapshot; main: Element; latest: HTMLElement; latestIn: boolean } {
    if (location.origin !== 'https://web.whatsapp.com' || document.visibilityState !== 'visible') {
      return { error: 'Aktifkan tab WhatsApp Web lalu coba lagi.' };
    }
    const main = document.querySelector('#main');
    const header = main?.querySelector('header');
    const title = header?.querySelector('[data-testid="conversation-info-header-chat-title"], span[title], [dir="auto"]');
    const contact = (title?.getAttribute('title') || title?.textContent || '').trim();
    if (!main || !contact) return { error: 'Masuk ke WhatsApp Web lalu pilih satu percakapan.' };
    if (main.querySelector('[data-icon="down"], [data-testid="down"]')) {
      return { error: 'Gulir ke pesan terbaru di WhatsApp Web terlebih dahulu.' };
    }
    const idOf = (row: Element) => row.closest('[data-id]')?.getAttribute('data-id') || row.querySelector('[data-id]')?.getAttribute('data-id') || '';
    const textSel = 'span.selectable-text, [data-testid="selectable-text"], [data-testid="msg-text"]';
    const textOf = (row: Element) => Array.from(row.querySelectorAll<HTMLElement>(textSel))
      .filter((el) => !el.closest('[data-testid*="quoted"], [data-icon="quoted"]') && !el.parentElement?.closest(textSel))
      .map((part) => part.innerText || part.textContent).join('\n').trim();

    // Legacy layout: .message-in/.message-out rows whose data-id is "<fromMe>_<jid>_<id>".
    // Current layout (seen 2026-12-21): neither exists. Rows are [role="row"] with a msg-container; the data-id is a bare
    // message id; the direction shows as a tail-in/tail-out icon on the first bubble of a run and by the bubble's side.
    const legacy = Array.from(main.querySelectorAll<HTMLElement>('.message-in, .message-out'));
    const rows = (legacy.length ? legacy : Array.from(main.querySelectorAll<HTMLElement>('[role="row"]')).filter((r) => r.querySelector('[data-testid="msg-container"]'))).slice(-12);
    const latest = rows.at(-1);
    const latestId = latest && idOf(latest);
    if (!latest || !latestId) return { error: 'Pesan terakhir belum dapat dikenali. Buka percakapan dengan pesan teks.' };
    const box = main.getBoundingClientRect();
    const outgoing = new Map<HTMLElement, boolean>();
    let previous: boolean | undefined;
    for (const row of rows) {
      let out: boolean | undefined;
      if (legacy.length) out = row.classList.contains('message-out');
      else {
        const tail = row.querySelector('[data-icon="tail-out"], [data-icon="tail-in"]')?.getAttribute('data-icon');
        const bubble = row.querySelector('[data-testid="msg-container"]')?.getBoundingClientRect();
        out = tail ? tail === 'tail-out' : bubble && bubble.width ? box.right - bubble.right < bubble.left - box.left : previous;
      }
      if (out === undefined) return { error: 'Arah pesan tidak dapat dipastikan. Gulir ke pesan terbaru lalu coba lagi.' };
      outgoing.set(row, out);
      previous = out;
    }

    let contactKey: string | undefined;
    if (legacy.length) {
      contactKey = latestId.match(/^(?:true|false)_([\d-]+@(?:c\.us|s\.whatsapp\.net|lid))_/)?.[1];
    } else {
      // No JID in the page any more: a private chat is keyed by its header (a phone number or a saved contact name).
      // In a group, incoming messages carry different authors in data-pre-plain-text ("[time, date] Author: ").
      const authors = new Set(rows.filter((r) => !outgoing.get(r)).map((r) =>
        r.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text')?.replace(/^\[[^\]]*\]\s*/, '').replace(/:\s*$/, '').trim()).filter(Boolean));
      const digits = contact.replace(/\D/g, '');
      // A private chat's incoming author is the chat title itself; a group's is a member (even a single one).
      if (authors.size <= 1 && [...authors].every((a) => a === contact)) contactKey = /^\+?[\d\s().-]{8,}$/.test(contact) ? `${digits}@c.us` : `name:${contact.toLowerCase()}`;
    }
    if (!contactKey) return { error: 'Pilih chat pribadi. Grup, status, dan kanal tidak didukung.' };
    const messages: WhatsAppChat['messages'] = [];
    for (const row of rows) {
      if (legacy.length && idOf(row).split('_')[1] !== contactKey) continue;
      const text = textOf(row);
      if (text.length > 2000 && row === latest) return { error: 'Pesan terakhir lebih dari 2.000 karakter. Balas langsung di WhatsApp.' };
      if (text) messages.push({ fromMe: !!outgoing.get(row), text: text.slice(-2000) });
      else if (row === latest) return { error: 'Pesan terakhir bukan teks yang dapat dibaca. Balas langsung di WhatsApp.' };
    }
    const chat = { contact, messages, contactKey };
    const latestTime = latest.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text')?.match(/^\[([^\]]*)\]/)?.[1];
    return { snapshot: { chat, latestId, ...(latestTime ? { latestTime } : {}) }, main, latest, latestIn: !outgoing.get(latest) };
  }

  const current = read();
  if ('error' in current) return current;
  if (action.mode === 'read') return { snapshot: current.snapshot };
  const { main, latest } = current;
  const expected = action.expected.chat;
  const matches = ({ latestId, chat }: Snapshot) =>
    latestId === action.expected.latestId && chat.contact === expected.contact && chat.contactKey === expected.contactKey &&
    chat.messages.length === expected.messages.length &&
    chat.messages.every((m, i) => m.fromMe === expected.messages[i].fromMe && m.text === expected.messages[i].text);
  if (!matches(current.snapshot)) return { error: 'Percakapan atau pesan berubah. Baca ulang sebelum membalas.' };
  if (!action.text.trim()) return { error: 'Balasan kosong.' };
  const editorSelector = 'footer [contenteditable="true"][role="textbox"]';
  const editors = main.querySelectorAll<HTMLElement>(editorSelector);
  const sendIcon = '[data-icon="send"], [data-icon="wds-ic-send-filled"], [data-testid="send"]';
  // Since 2026-12 the footer has no data-icon at all: Send is <button aria-label="Send"> with an SVG titled
  // "ic-send-filled" (checked live). All three forms are accepted; there must still be exactly one.
  const sendButtons = (root: Element) => new Set<HTMLElement>([
    ...Array.from(root.querySelectorAll(sendIcon), (icon) => icon.closest<HTMLElement>('button, [role="button"]')),
    ...Array.from(root.querySelectorAll<HTMLElement>('button[aria-label="Send" i], button[aria-label="Kirim" i], [role="button"][aria-label="Send" i], [role="button"][aria-label="Kirim" i]')),
    ...Array.from(root.querySelectorAll('svg title'), (t) => /(^|-)send(-|$)/i.test(t.textContent ?? '') ? t.closest<HTMLElement>('button, [role="button"]') : null),
  ].filter((b): b is HTMLElement => !!b));
  const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
  // `ours`: our reply is already in the box. A link in it makes WhatsApp add a preview with a close button; that is not an attachment.
  const linkOnly = /https:\/\//.test(action.text) ? '' : ', footer [data-testid*="preview"], footer [data-icon="x"], footer [data-icon="cancel"]';
  const blocked = (ours = false) => document.querySelector('[role="dialog"], [aria-modal="true"], [data-testid*="media-preview"], [data-testid="search-drawer"], [data-testid="search-panel"]') ||
    main.querySelector('footer [data-testid*="quoted"], footer [data-testid*="reply"], input[type="search"], [role="searchbox"]' +
      (ours ? linkOnly : ', footer [data-testid*="preview"], footer [data-icon="x"], footer [data-icon="cancel"]')) ||
    Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]')).some((input) => input.files?.length);
  const emptyFooter = main.querySelector('footer');
  if (editors.length !== 1 || blocked() || (emptyFooter && sendButtons(emptyFooter).size)) {
    return { error: 'Pastikan kotak balasan kosong dan tidak ada lampiran, kutipan atau pencarian.' };
  }
  const editor = editors[0];
  const footer = editor.closest('footer')!;
  // The latest message must be incoming both now and in the snapshot the reply was written for.
  const inbound = () => current.latestIn && !current.snapshot.latestId.startsWith('true_') && expected.messages.at(-1)?.fromMe === false;
  if (action.mode === 'send' && !inbound()) return { error: 'Hanya pesan masuk terakhir yang dapat dibalas.' };
  const existing = () => editor.textContent?.replace(/[\u200b\ufeff]/g, '') || editor.querySelector('img, video, [contenteditable="false"]');
  const stopped = () => action.mode === 'send' && action.sessionId !== undefined &&
    (globalThis as { socialPilotSession?: string }).socialPilotSession !== action.sessionId;
  if (existing()) return { error: 'Ada draf di WhatsApp. Draf lama tidak diubah.' };
  const unchanged = (ours = false) => {
    const check = read();
    return !('error' in check) && check.main === main && check.latest === latest && matches(check.snapshot) &&
      main.querySelectorAll(editorSelector).length === 1 && main.querySelector(editorSelector) === editor &&
      editor.closest('footer') === footer && !blocked(ours);
  };
  editor.focus();
  if (document.activeElement !== editor || existing() || !unchanged() || stopped()) {
    return { error: 'Kotak balasan berubah. Baca ulang percakapan.' };
  }
  // WhatsApp's current (Lexical) editor handles beforeinput itself, so execCommand returns false even though the
  // text was inserted (checked live 2026-12-21). Judge by the editor's content, not the return value.
  const reply = action.text;
  document.execCommand('insertText', false, reply);
  // It also writes the text into the page a moment later, not synchronously: wait up to 1 s for it.
  const inserted = () => same(editor.innerText || editor.textContent || '', action.text);
  if (!inserted()) {
    return new Promise((resolve) => {
      const start = Date.now();
      const poll = () => {
        if (inserted()) void (action.mode === 'fill' ? resolve({ filled: true }) : click().then(resolve));
        else if (Date.now() - start > 1000) resolve({ error: 'Draf tidak dapat dipastikan. Periksa kotak balasan di WhatsApp.', touched: true });
        else setTimeout(poll, 50);
      };
      setTimeout(poll, 50);
    });
  }
  if (action.mode === 'fill') return { filled: true };
  return click();

  // Give the controlled composer one render cycle. Never retry the click.
  function click(): Promise<Failure | { sent: true }> { return new Promise((resolve) => setTimeout(() => {
    const buttons = sendButtons(footer);
    const [send] = buttons;
    if (buttons.size !== 1 || !send || !footer.contains(send) || send.closest('[hidden], [aria-hidden="true"], [aria-disabled="true"], :disabled') ||
        send.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false ||
        document.activeElement !== editor || editor.querySelector('img, video, [contenteditable="false"]') ||
        !same(editor.innerText ?? editor.textContent ?? '', reply) || !unchanged(true) || !inbound() || stopped()) {
      resolve({ error: 'Pengiriman dibatalkan. Periksa percakapan dan draf di WhatsApp.', touched: true });
      return;
    }
    send.click();
    resolve({ sent: true });
  }, 150)); }
}
