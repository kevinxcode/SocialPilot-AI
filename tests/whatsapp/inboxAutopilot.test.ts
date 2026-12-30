import type { Snapshot } from '@/content/whatsapp';
import { InboxAutopilot, confirmedReply, SIGNATURE, sentBefore, type InboxDeps, type InboxEvent, type InboxLimits } from '@/services/whatsapp/inboxAutopilot';
import type { ChatAnswer } from '@/services/whatsapp/engine';

type Msg = { text: string; fromMe: boolean };
const snap = (contact: string, messages: Msg[], latestId = `${contact}-${messages.length}`): Snapshot =>
  ({ latestId, chat: { contact, contactKey: `${contact.replace(/\D/g, '')}@c.us`, messages } });
const ok: ChatAnswer = { text: 'Bisa kak', role: 'sales', handoff: false, reason: '', sources: ['Fitur'] };

/**
 * A fake WhatsApp: chats by title, which one is open, and the unread list. These chats already wait at the start, so
 * answerPending is on; the tests of the default (off) pass their own limits.
 */
function world(chats: Record<string, Msg[]>, unread: string[], answer: ChatAnswer = ok, limits: Partial<InboxLimits> = {}, taken = new Set<string>()) {
  let open: string | undefined;
  let t = 0;
  const counts: Record<string, number> = {};
  const sent: { to: string; text: string }[] = [];
  const admin = new Set<string>();
  const marks: { key: string; reason: string; status?: string }[] = [];
  const events: InboxEvent[] = [];
  const deps: InboxDeps = {
    listUnread: async () => unread.filter((u) => u !== open).map((title) => ({ title, count: counts[title] ?? 1 })),
    open: async (title) => { if (!chats[title]) return false; open = title; unread.splice(unread.indexOf(title), 1); return true; },
    read: async () => { if (!open) throw new Error('Masuk ke WhatsApp Web lalu pilih satu percakapan.'); return snap(open, chats[open]); },
    send: async (expected, text) => {
      sent.push({ to: expected.chat.contact, text });
      chats[expected.chat.contact].push({ text, fromMe: true });
      return { ok: true };
    },
    answer: vi.fn(async () => answer),
    capture: async (chat) => chat.contactKey!,
    isAdmin: async (key) => admin.has(key),
    markAdmin: async (key, reason, status) => { admin.add(key); marks.push({ key, reason, status }); },
    wasHandled: async (x) => taken.has(x.latestId),
    claim: async (x) => !taken.has(x.latestId) && !!taken.add(x.latestId),
    active: async () => true,
    now: () => t,
    sleep: async (ms) => { t += ms; },
  };
  const pilot = new InboxAutopilot(deps, { gapMs: 20_000, perHour: 30, perContactPerHour: 2, settleMs: 3_000, maxReplies: 15, answerPending: true, ...limits }, (e) => events.push(e));
  return { pilot, deps, sent, admin, marks, counts, unread, taken, events, chats, setOpen: (c: string) => { open = c; }, tick: (ms: number) => { t += ms; } };
}

test('opens each unread private chat in turn and answers its last customer message once', async () => {
  const w = world({ '+62 811': [{ text: 'Halo, bisa multi cabang?', fromMe: false }], '+62 822': [{ text: 'Harga?', fromMe: false }] }, ['+62 811', '+62 822']);
  await w.pilot.cycle();
  expect(w.sent).toEqual([{ to: '+62 811', text: 'Bisa kak' + SIGNATURE }]);
  await w.pilot.cycle(); // gap not over yet: no second send
  expect(w.sent).toHaveLength(1);
  w.tick(20_000);
  await w.pilot.cycle();
  expect(w.sent.map((s) => s.to)).toEqual(['+62 811', '+62 822']);
  w.tick(20_000);
  await w.pilot.cycle(); // nothing left
  expect(w.sent).toHaveLength(2);
  expect(w.events.at(-1)).toEqual({ kind: 'idle' });
});

test('a new message in the open chat is answered without needing an unread badge', async () => {
  const w = world({ '+62 811': [{ text: 'Halo', fromMe: false }] }, []);
  w.setOpen('+62 811');
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(1);
  w.chats['+62 811'].push({ text: 'Bisa untuk 3 cabang?', fromMe: false });
  w.tick(20_000);
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(2);
});

test('handoff, STOP and Admin chats are never answered and are marked for admin', async () => {
  const handoff = world({ '+62 811': [{ text: 'Saya mau komplain', fromMe: false }] }, ['+62 811'], { ...ok, text: '', handoff: true, reason: 'Perlu admin.' });
  await handoff.pilot.cycle();
  expect(handoff.sent).toEqual([]);
  expect(handoff.admin.has('62811@c.us')).toBe(true);

  const stop = world({ '+62 822': [{ text: 'STOP', fromMe: false }] }, ['+62 822']);
  await stop.pilot.cycle();
  expect(stop.sent).toEqual([]);
  expect(stop.deps.answer).not.toHaveBeenCalled();
  expect(stop.admin.has('62822@c.us')).toBe(true);

  const marked = world({ '+62 833': [{ text: 'Halo', fromMe: false }] }, ['+62 833']);
  marked.admin.add('62833@c.us');
  await marked.pilot.cycle();
  expect(marked.sent).toEqual([]);
  expect(marked.deps.answer).not.toHaveBeenCalled();
});

test('a chat that ends with our own message, or that cannot be read (group), is not answered', async () => {
  const w = world({ '+62 811': [{ text: 'Halo', fromMe: false }, { text: 'Siap kak', fromMe: true }] }, ['+62 811', 'Grup Laundry']);
  await w.pilot.cycle();
  w.tick(20_000);
  await w.pilot.cycle(); // "Grup Laundry" does not exist in the fake → cannot be opened → skipped
  expect(w.sent).toEqual([]);
  expect(w.events.some((e) => e.kind === 'skipped' && e.contact === 'Grup Laundry')).toBe(true);
});

test.each(['Siapp', 'ok kak', 'Terima kasih banyak ya ka🙏', 'Baik.  Terima kasih🙏'.split('.')[0], '👍', 'makasih bang'])('"%s" is not answered and not sent to admin', async (text) => {
  const w = world({ '+62 811': [{ text: 'Info kak', fromMe: true }, { text, fromMe: false }] }, ['+62 811']);
  await w.pilot.cycle();
  expect(w.sent).toEqual([]);
  expect(w.deps.answer).not.toHaveBeenCalled();
  expect(w.admin.size).toBe(0);
});

test('a real question is not mistaken for an acknowledgement', async () => {
  const w = world({ '+62 811': [{ text: 'ok, harganya berapa?', fromMe: false }] }, ['+62 811']);
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(1);
});

test('per-contact cap hands the chat to admin instead of replying again', async () => {
  const w = world({ '+62 811': [{ text: 'a', fromMe: false }] }, []);
  w.setOpen('+62 811');
  for (let i = 0; i < 3; i++) {
    await w.pilot.cycle();
    w.chats['+62 811'].push({ text: `lagi ${i}`, fromMe: false });
    w.tick(20_000);
  }
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(2);
  expect(w.admin.has('62811@c.us')).toBe(true);
});

test('a message that changes while settling is not answered in that cycle', async () => {
  const w = world({ '+62 811': [{ text: 'Halo', fromMe: false }] }, []);
  w.setOpen('+62 811');
  const read = w.deps.read;
  let calls = 0;
  w.deps.read = async () => {
    calls++;
    if (calls === 2) w.chats['+62 811'].push({ text: 'mau tanya', fromMe: false });
    return read();
  };
  await w.pilot.cycle();
  expect(w.sent).toEqual([]);
});

describe('messages from before the session (default)', () => {
  const off = { answerPending: false };

  test('unread chats and the open chat are left alone until a new message arrives', async () => {
    const w = world({ '+62 811': [{ text: 'Harga?', fromMe: false }], '+62 822': [{ text: 'Halo?', fromMe: false }] }, ['+62 811'], ok, off);
    w.setOpen('+62 822');
    for (let i = 0; i < 3; i++) await w.pilot.cycle();
    expect(w.sent).toEqual([]);
    expect(w.deps.answer).not.toHaveBeenCalled();
    expect(w.unread).toEqual(['+62 811']); // not even opened: it stays unread for the user

    w.chats['+62 822'].push({ text: 'Bisa multi cabang?', fromMe: false });
    await w.pilot.cycle();
    expect(w.sent.map((s) => s.to)).toEqual(['+62 822']);

    w.chats['+62 811'].push({ text: 'Masih ada?', fromMe: false });
    w.counts['+62 811'] = 2;
    w.tick(20_000);
    await w.pilot.cycle();
    expect(w.sent.map((s) => s.to)).toEqual(['+62 822', '+62 811']);
  });

  test('a chat that shows up below a waiting chat is older and is left alone; one above it is new', async () => {
    const w = world({ A: [{ text: 'a', fromMe: false }], B: [{ text: 'b', fromMe: false }], C: [{ text: 'c', fromMe: false }] }, ['A'], ok, off);
    await w.pilot.cycle();
    w.unread.push('B');
    await w.pilot.cycle();
    expect(w.sent).toEqual([]);
    w.unread.unshift('C');
    await w.pilot.cycle();
    expect(w.sent.map((s) => s.to)).toEqual(['C']);
  });

  test('the time shown by WhatsApp also marks an old message', async () => {
    const w = world({ A: [{ text: 'a', fromMe: false }] }, [], ok, off);
    w.tick(new Date(2026, 11, 21, 12, 0).getTime());
    await w.pilot.cycle();
    w.unread.push('A');
    const read = w.deps.read;
    w.deps.read = async () => ({ ...(await read()), latestTime: '11:32, 21/12/2026' });
    await w.pilot.cycle();
    expect(w.sent).toEqual([]);
    const start = new Date(2026, 11, 21, 12, 0).getTime();
    expect(sentBefore('11:32 PM, 12/21/2026', start)).toBe(false);
    expect(sentBefore('12:00, 21/12/2026', start)).toBe(false);
    expect(sentBefore(undefined, start)).toBe(false);
  });

  test('an unreadable chat list never counts as "nothing was waiting"', async () => {
    const w = world({ A: [{ text: 'a', fromMe: false }] }, ['A'], ok, off);
    const list = w.deps.listUnread;
    w.deps.listUnread = async () => null;
    await w.pilot.cycle();
    w.deps.listUnread = list;
    await w.pilot.cycle();
    await w.pilot.cycle();
    expect(w.sent).toEqual([]);
  });
});

test('a message answered before a restart is not answered again', async () => {
  const taken = new Set<string>();
  const first = world({ A: [{ text: 'Harga?', fromMe: false }] }, ['A'], ok, {}, taken);
  await first.pilot.cycle();
  expect(first.sent).toHaveLength(1);
  const second = world({ A: [{ text: 'Harga?', fromMe: false }] }, ['A'], ok, {}, taken);
  await second.pilot.cycle();
  expect(second.sent).toEqual([]);
  expect(second.deps.answer).not.toHaveBeenCalled();
});

test('an unclear send is never repeated and the thread is flagged for checking', async () => {
  const w = world({ A: [{ text: 'Harga?', fromMe: false }] }, ['A']);
  const send = (w.deps.send = vi.fn(async () => ({ ok: false, unclear: true, reason: 'Koneksi terputus.' })));
  for (let i = 0; i < 4; i++) { await w.pilot.cycle(); w.tick(20_000); }
  expect(send).toHaveBeenCalledTimes(1);
  expect(w.marks).toEqual([expect.objectContaining({ status: 'check' })]);
});

test('a clicked send whose message never shows up is flagged, not repeated', async () => {
  const w = world({ A: [{ text: 'Harga?', fromMe: false }] }, ['A']);
  const send = (w.deps.send = vi.fn(async () => ({ ok: true })));
  for (let i = 0; i < 3; i++) { await w.pilot.cycle(); w.tick(20_000); }
  expect(send).toHaveBeenCalledTimes(1);
  expect(w.marks.at(-1)).toMatchObject({ status: 'check', reason: expect.stringContaining('Tombol kirim diklik') });
});

test('switching to another contact while the AI writes discards the reply', async () => {
  const w = world({ A: [{ text: 'Harga?', fromMe: false }], B: [{ text: 'Halo', fromMe: true }] }, ['A']);
  w.deps.answer = vi.fn(async () => { w.setOpen('B'); return ok; });
  await w.pilot.cycle();
  expect(w.sent).toEqual([]);
  expect(w.marks.at(-1)).toMatchObject({ key: '@c.us', status: 'check' });
});

test('stopping while the AI writes discards the reply and marks nothing', async () => {
  const w = world({ A: [{ text: 'Harga?', fromMe: false }] }, ['A']);
  let on = true;
  w.deps.active = async () => on;
  w.deps.answer = vi.fn(async () => { on = false; return { ...ok, text: '', handoff: true, reason: 'Dihentikan.' }; });
  await w.pilot.cycle();
  expect(w.sent).toEqual([]);
  expect(w.marks).toEqual([]);
});

test('STOP is stored as an opt-out, and the session ends at its reply limit', async () => {
  const stop = world({ A: [{ text: 'STOP', fromMe: false }] }, ['A']);
  await stop.pilot.cycle();
  expect(stop.marks[0].status).toBe('stopped');
  const w = world({ A: [{ text: 'a', fromMe: false }], B: [{ text: 'b', fromMe: false }] }, ['A', 'B'], ok, { maxReplies: 1, gapMs: 0 });
  expect(await w.pilot.run()).toContain('Batas 1 balasan');
  expect(w.sent).toHaveLength(1);
});

test('tab hidden: nothing is opened or sent, chats that were already waiting stay left alone afterwards', async () => {
  const w = world({ '+62 811': [{ text: 'Pesan lama', fromMe: false }] }, ['+62 811'], ok, { answerPending: false });
  let seen = true;
  w.deps.visible = async () => seen;
  await w.pilot.cycle();
  const list = w.deps.listUnread;
  seen = false;
  w.deps.listUnread = async () => null;
  await w.pilot.cycle();
  expect(w.events.at(-1)).toMatchObject({ kind: 'waiting' });
  w.deps.listUnread = async () => null; // visible again, list still rendering
  seen = true;
  await w.pilot.cycle();
  w.deps.listUnread = list;
  await w.pilot.cycle();
  expect(w.sent).toEqual([]);
});

test('tab hidden while the AI writes: the reply waits for the tab, the chat is not handed to an admin', async () => {
  const w = world({ '+62 811': [{ text: 'Harga?', fromMe: false }] }, ['+62 811']);
  let hiddenFor = 0;
  w.deps.visible = async () => hiddenFor-- <= 0;
  const read = w.deps.read;
  w.deps.read = async () => { if (hiddenFor > 0) throw new Error('Aktifkan tab WhatsApp Web lalu coba lagi.'); return read(); };
  w.deps.answer = async () => { hiddenFor = 5; return ok; };
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(1);
  expect(w.marks).toEqual([]);
});

test('tab hidden right after a chat was opened: the chat is not skipped, its reply waits', async () => {
  const w = world({ '+62 811': [{ text: 'Harga?', fromMe: false }] }, ['+62 811'], ok);
  let hiddenFor = 0;
  w.deps.visible = async () => hiddenFor-- <= 0;
  const { read, open } = w.deps;
  w.deps.read = async () => { if (hiddenFor > 0) throw new Error('Aktifkan tab WhatsApp Web lalu coba lagi.'); return read(); };
  w.deps.open = async (title) => { hiddenFor = 4; return open(title); };
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(1);
});

test('tab hidden between the visibility check and the read: read again instead of handing over', async () => {
  const w = world({ '+62 811': [{ text: 'Harga?', fromMe: false }] }, ['+62 811']);
  let fail = false;
  let seen = true;
  w.deps.visible = async () => { const now = seen; seen = true; return now; };
  const read = w.deps.read;
  w.deps.read = async () => { if (fail) { fail = false; seen = false; throw new Error('Aktifkan tab WhatsApp Web lalu coba lagi.'); } return read(); };
  w.deps.answer = async () => { fail = true; return ok; };
  await w.pilot.cycle();
  expect(w.sent).toHaveLength(1);
  expect(w.marks).toEqual([]);
});

test('stopped while hidden right after a send: the unconfirmed reply is flagged for a person', async () => {
  const w = world({ '+62 811': [{ text: 'Harga?', fromMe: false }] }, ['+62 811']);
  let on = true;
  let seen = true;
  w.deps.visible = async () => seen;
  w.deps.active = async () => on;
  const send = w.deps.send;
  w.deps.send = async (a, b) => { seen = false; const r = await send(a, b); on = false; return r; };
  await w.pilot.cycle();
  expect(w.marks).toHaveLength(1);
  expect(w.marks[0].status).toBe('check');
});

test('an open private chat that cannot be read is reported, not shown as "nothing new"', async () => {
  const w = world({}, []);
  w.deps.read = async () => { throw new Error('Gulir ke pesan terbaru di WhatsApp Web terlebih dahulu.'); };
  await w.pilot.cycle();
  expect(w.events.at(-1)).toMatchObject({ kind: 'waiting', reason: expect.stringContaining('Gulir') });
});

test('a sent link is confirmed although WhatsApp adds a preview title to the message', () => {
  const before = snap('Budi', [{ text: 'Info?', fromMe: false }]);
  const after = (text: string) => snap('Budi', [{ text: 'Info?', fromMe: false }, { text, fromMe: true }]);
  const reply = 'Info: https://cuciqu.com/';
  expect(confirmedReply(after('CuciQu Pro\n' + reply), before, reply)).toBe(true);
  expect(confirmedReply(after('Info: https://lain.com/'), before, reply)).toBe(false);
});
