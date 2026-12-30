// @vitest-environment-options {"url":"https://web.whatsapp.com/","pretendToBeVisual":true}
import { inspectChat } from '@/content/whatsapp';
import { enableShortcut, fillDraft, readChat } from '@/services/whatsapp/web';
import { listUnreadInPage } from '@/services/whatsapp/inboxAutopilot';

vi.mock('@/content/whatsappShortcut.ts?script', () => ({ default: 'shortcut.js' }));

beforeEach(() => {
  document.body.innerHTML = `
    <div id="main">
      <header><span title="Budi">Budi</span></header>
      <div data-id="true_01@c.us_foo"><div class="message-out"><span class="selectable-text">Halo</span></div></div>
      <div data-id="false_01@c.us_bar"><div class="message-in"><span class="selectable-text">Jam buka?</span></div></div>
      <footer><div role="textbox" contenteditable="true" tabindex="0"><br></div></footer>
    </div>`;
  document.execCommand = vi.fn((_command, _show, value) => {
    document.activeElement!.textContent = value ?? '';
    return true;
  });
});

function snapshot() {
  const result = inspectChat({ mode: 'read' });
  if (!('snapshot' in result)) throw new Error(JSON.stringify(result));
  return result.snapshot;
}

function fakeInsert(change?: () => void) {
  const click = vi.fn();
  document.execCommand = vi.fn((_command, _show, value) => {
    document.activeElement!.textContent = value ?? '';
    const button = document.createElement('button');
    button.innerHTML = '<span data-icon="send"></span>';
    button.addEventListener('click', click);
    document.querySelector('footer')!.append(button);
    change?.();
    return true;
  });
  return click;
}

test('explicit reply clicks the send button exactly once for the matching inbound snapshot', async () => {
  const click = fakeInsert();
  expect(await inspectChat({ mode: 'send', expected: snapshot(), text: 'Besok' })).toEqual({ sent: true });
  expect(click).toHaveBeenCalledTimes(1);
});

test.each(['message', 'draft', 'contact', 'button', 'session'])('send blocked by a changed %s at insertion', async (reason) => {
  vi.stubGlobal('socialPilotSession', 'start');
  try {
    const click = fakeInsert(() => {
      if (reason === 'draft') document.activeElement!.textContent = 'lain';
      if (reason === 'message') document.querySelector('.message-in span')!.textContent = 'Halo lagi';
      if (reason === 'contact') document.querySelector('header span')!.setAttribute('title', 'Ana');
      if (reason === 'button') document.querySelector('button')!.disabled = true;
      if (reason === 'session') vi.stubGlobal('socialPilotSession', undefined);
    });
    expect(await inspectChat({ mode: 'send', expected: snapshot(), text: 'Besok', sessionId: 'start' })).toHaveProperty('error');
    expect(document.execCommand).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('stopped sessions, open previews and outbound conversations do not receive any insertion', () => {
  const action = { mode: 'send' as const, expected: snapshot(), text: 'Sale' };
  expect(inspectChat({ ...action, sessionId: 'expired' })).toHaveProperty('error');
  document.querySelector('footer')!.insertAdjacentHTML('beforeend', '<div data-testid="quoted-message"></div>');
  expect(inspectChat(action)).toHaveProperty('error');
  document.querySelector('[data-testid="quoted-message"]')!.remove();
  document.querySelector('.message-in')!.remove();
  expect(inspectChat({ ...action, expected: snapshot() })).toHaveProperty('error');
  expect(document.execCommand).not.toHaveBeenCalled();
});

test('read visible conversation only and insert text without sending', () => {
  const expected = snapshot();
  expected.chat = { messages: expected.chat.messages, contactKey: expected.chat.contactKey, contact: expected.chat.contact };
  expect(expected.chat).toEqual({
    contact: 'Budi', contactKey: '01@c.us',
    messages: [{ fromMe: true, text: 'Halo' }, { fromMe: false, text: 'Jam buka?' }],
  });
  expect(inspectChat({ mode: 'fill', expected, text: 'Besok' })).toEqual({ filled: true });
  expect(document.execCommand).toHaveBeenCalledWith('insertText', false, 'Besok');
  expect(inspectChat({ mode: 'fill', expected, text: 'Ganti' })).toHaveProperty('error');
  expect(document.execCommand).toHaveBeenCalledTimes(1);
});

test('same display name and text but different conversation ID cannot receive the draft', () => {
  const expected = snapshot();
  document.querySelector('.message-in')!.parentElement!.dataset.id = 'false_02@c.us_bar';
  expect(inspectChat({ mode: 'fill', expected, text: 'Besok' })).toHaveProperty('error');
  expect(document.execCommand).not.toHaveBeenCalled();
});

describe('current WhatsApp layout (no message-in/out classes, bare data-id)', () => {
  const row = (id: string, tail: string, text: string, author = '+62 815-4127-7051') =>
    `<div role="row"><div data-id="${id}"><div data-testid="msg-container">${tail ? `<span data-icon="${tail}"></span>` : ''}` +
    `<div data-pre-plain-text="[11:32, 21/12/2026] ${author}: "><span data-testid="selectable-text">${text}</span></div></div></div></div>`;
  const page = (rows: string, title = '+62 815-4127-7051') => {
    document.body.innerHTML = `<div id="main"><header><span title="${title}">${title}</span></header>${rows}
      <footer><div role="textbox" contenteditable="true" tabindex="0"><br></div></footer></div>`;
  };

  test('reads direction from tails, continues runs without a tail, keys the chat by its phone number', () => {
    page(row('A5OUT1', 'tail-out', 'Halo kak', 'CuciQu Pro') + row('3AIN1', 'tail-in', 'Saya mau bertanya') + row('3AIN2', '', 'tentang cuciqu'));
    const s = snapshot();
    expect(s.latestId).toBe('3AIN2');
    expect(s.chat).toEqual({
      contact: '+62 815-4127-7051', contactKey: '6281541277051@c.us',
      messages: [{ fromMe: true, text: 'Halo kak' }, { fromMe: false, text: 'Saya mau bertanya' }, { fromMe: false, text: 'tentang cuciqu' }],
    });
  });

  test('an incoming latest message can be answered; an outgoing one cannot', async () => {
    page(row('A5OUT1', 'tail-out', 'Halo kak', 'CuciQu Pro') + row('3AIN1', 'tail-in', 'Jam buka?'));
    const click = fakeInsert();
    expect(await inspectChat({ mode: 'send', expected: snapshot(), text: 'Besok' })).toEqual({ sent: true });
    expect(click).toHaveBeenCalledTimes(1);

    page(row('3AIN1', 'tail-in', 'Jam buka?') + row('A5OUT1', 'tail-out', 'Jam 8', 'CuciQu Pro'));
    const s = snapshot();
    expect(s.chat.messages.at(-1)?.fromMe).toBe(true);
    const click2 = fakeInsert();
    expect(await inspectChat({ mode: 'send', expected: s, text: 'x' })).toHaveProperty('error');
    expect(click2).not.toHaveBeenCalled();
  });

  test('2026-12 Send button (aria-label + svg title, no data-icon) is clicked once', async () => {
    page(row('3AIN1', 'tail-in', 'Saya mau bertanya tentang cuciqu'));
    const click = vi.fn();
    document.execCommand = vi.fn((_c, _s, value) => {
      document.activeElement!.textContent = value ?? '';
      const send = document.createElement('button');
      send.setAttribute('aria-label', 'Send');
      send.innerHTML = '<svg><title>ic-send-filled</title></svg>';
      send.addEventListener('click', click);
      document.querySelector('footer')!.append(send);
      return true;
    });
    expect(await inspectChat({ mode: 'send', expected: snapshot(), text: 'CuciQu adalah aplikasi kasir laundry.' })).toEqual({ sent: true });
    expect(click).toHaveBeenCalledTimes(1);
  });

  test('a group (several incoming authors) is refused', () => {
    page(row('3A1', 'tail-in', 'Halo', 'Ani') + row('3A2', 'tail-in', 'Hai', 'Budi'), 'Grup Laundry');
    expect(inspectChat({ mode: 'read' })).toEqual({ error: 'Pilih chat pribadi. Grup, status, dan kanal tidak didukung.' });
  });

  test('a saved contact name is used as the key', () => {
    page(row('3A1', 'tail-in', 'Halo', 'Budi Laundry'), 'Budi Laundry');
    expect(snapshot().chat.contactKey).toBe('name:budi laundry');
  });
});

test('a newer non-text message prevents reading a stale message', () => {
  document.querySelector('.message-in')!.replaceChildren();
  expect(inspectChat({ mode: 'read' })).toHaveProperty('error');
});

test('reject groups, status and oversized latest messages', () => {
  const row = document.querySelector('.message-in')!;
  row.querySelector('span')!.textContent = 'a'.repeat(2001);
  expect(inspectChat({ mode: 'read' })).toHaveProperty('error', expect.stringContaining('2.000'));
  for (const id of ['false_01@g.us_foo', 'true_status@broadcast_foo']) {
    row.parentElement!.dataset.id = id;
    expect(inspectChat({ mode: 'read' })).toHaveProperty('error', expect.stringContaining('pribadi'));
  }
});

test('denial prevents tab access and shortcut registration', async () => {
  const request = vi.fn(async () => false);
  Object.assign(chrome, { permissions: { request } });
  await expect(readChat()).rejects.toThrow(/Izin/);
  await expect(enableShortcut(true)).rejects.toThrow(/Izin/);
  expect(request).toHaveBeenCalledWith({ origins: ['https://web.whatsapp.com/*'] });
  await expect(fillDraft({ contact: 'Budi', messages: [] }, 'Hai')).rejects.toThrow(/Baca ulang/);
});

test('the chat list gives unread counts, and is "not ready" while the Unread filter is being switched on', () => {
  const row = (title: string, badge: string, extra = '') => `<div role="row"><span title="${title}"></span>${badge && `<span data-testid="icon-unread-count">${badge}</span>`}${extra}</div>`;
  document.body.innerHTML = `<button aria-pressed="false">Belum dibaca</button><div id="pane-side">${row('Ana', '3')}${row('Budi', '')}${row('Citra', '1', '<span data-icon="pinned2"></span>')}</div>`;
  const filter = document.querySelector('button')!;
  filter.addEventListener('click', () => filter.setAttribute('aria-pressed', 'true'));
  expect(listUnreadInPage()).toBeNull();
  expect(listUnreadInPage()).toEqual([{ title: 'Ana', count: 3, pinned: false }, { title: 'Citra', count: 1, pinned: true }]);
});

test('the preview WhatsApp adds for a link in our own reply does not stop it; a quote still does', async () => {
  const add = (id: string) => () => { document.querySelector('footer')!.insertAdjacentHTML('afterbegin', `<div data-testid="${id}"><span data-icon="x"></span></div>`); };
  const text = 'Info di sini: https://cuciqu.com/';
  let click = fakeInsert(add('link-preview'));
  expect(await inspectChat({ mode: 'send', expected: snapshot(), text })).toEqual({ sent: true });
  expect(click).toHaveBeenCalledTimes(1);

  for (const [id, reply] of [['quoted-message', text], ['link-preview', 'Tanpa tautan']]) {
    document.querySelector('footer')!.innerHTML = '<div role="textbox" contenteditable="true" tabindex="0"><br></div>';
    click = fakeInsert(add(id));
    expect(await inspectChat({ mode: 'send', expected: snapshot(), text: reply })).toHaveProperty('error');
    expect(click).not.toHaveBeenCalled();
  }
});
