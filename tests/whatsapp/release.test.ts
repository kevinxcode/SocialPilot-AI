// @vitest-environment jsdom
import { answerWithKnowledge } from '@/services/whatsapp/engine';
import { capture, handToAdmin, inbox, isBlocked, releasable, resumeThreads } from '@/services/whatsapp/inbox';
import { isAck } from '@/services/whatsapp/inboxAutopilot';
import { supported } from '@/services/whatsapp/text';
import type { RouterLike } from '@/services/content/generate';
import type { Brand } from '@/types/models';

const brand = { id: 'A', name: 'CuciQu Pro', description: 'Aplikasi kasir laundry.', products: '', features: '', pricing: '', prohibitedClaims: '' } as unknown as Brand;
const product = { id: 'p', name: 'CuciQu Pro', facts: 'Harga: Rp 30.000 per outlet per bulan' };
const say = (text: string) => [{ text, fromMe: false }];
const router = (...replies: (string | Error)[]) => {
  const calls: string[] = [];
  return { calls, generate: async (r: { agent?: string }) => {
    calls.push(r.agent!);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return { text: next ?? 'null' };
  } } as unknown as RouterLike & { calls: string[] };
};
const ask = (text: string, r: RouterLike) => answerWithKnowledge(brand, [], say(text), r, { products: [product], fast: true });

test.each(['Saya mau bertanya tentang cuciqu', 'Halo kak, mau tanya-tanya dulu', 'permisi numpang tanya dong', 'mau tanya soal aplikasi CuciQu Pro kak'])(
  'an opener without a question gets an invitation, without any AI call: %s', async (text) => {
    const r = router();
    const a = await ask(text, r);
    expect(a.handoff).toBe(false);
    expect(a.text).toMatch(/CuciQu Pro\?$/);
    expect(r.calls).toEqual([]);
  });

test('"Hallo ka" is a greeting', async () => {
  const r = router();
  expect((await ask('Hallo ka', r)).handoff).toBe(false);
  expect(r.calls).toEqual([]);
});

test.each(['Mau tanya harga dong', 'Saya mau tanya soal refund', 'mau tanya tentang kartu member'])('a real question still goes the normal way: %s', async (text) => {
  expect((await ask(text, router())).handoff).toBe(true);
});

test('an unreachable AI is told apart from an answer that needs a person', async () => {
  expect(await ask('Berapa harganya?', router(new Error('offline')))).toMatchObject({ handoff: true, unavailable: true });
  expect((await ask('Berapa harganya?', router('null'))).unavailable).toBeUndefined();
});

test('a draft that fails the source check is written once more; the check itself stays', async () => {
  const bad = '{"text":"Harganya Rp 99.000 per bulan.","sources":[0,1,2]}';
  const good = '{"text":"Harganya Rp 30.000 per outlet per bulan.","sources":[0,1,2]}';
  expect((await ask('Berapa harganya?', router(bad, good, '{"approved":true}'))).text).toMatch(/30\.000/);
  const r = router(bad, bad, good);
  expect((await ask('Berapa harganya?', r)).handoff).toBe(true);
  expect(r.calls).toHaveLength(2);
});

test('thanks with a typo needs no reply', () => {
  for (const t of ['Terim kasih kak', 'Siapp', 'terima kasih']) expect(isAck(t)).toBe(true);
});

test('bulk release leaves STOP, requests for a person and unclear sends alone', async () => {
  await inbox.threads.clear();
  const add = async (n: string, reason: string, status?: 'admin' | 'stopped' | 'check') => {
    const key = await capture('A', { contact: n, contactKey: n + '@c.us', messages: say('Halo') }, 'CS');
    await handToAdmin(key, reason, status);
    return key;
  };
  const failed = await add('1', 'Jawaban belum dapat diverifikasi. Perlu pemeriksaan admin.');
  const rest = [await add('2', 'STOP', 'stopped'), await add('3', 'Pelanggan meminta admin.'), await add('4', 'Tidak jelas', 'check'), await add('5', ''),
    await add('6', 'Supervisor meminta penanganan admin.'), await add('7', 'Admin perlu meninjau percakapan sensitif, transaksi, atau instruksi berisiko.')];
  const rows = await inbox.threads.toArray();
  expect(rows.filter(releasable).map((r) => r.key)).toEqual([failed]);
  await resumeThreads(rows.map((r) => r.key));
  expect(await isBlocked(failed)).toBe(false);
  for (const key of rest) expect(await isBlocked(key)).toBe(true);
});

test('an invented member card is refused; "free" is supported by "gratis"', () => {
  expect(supported('Mitra bisa punya kartu member.', 'Fitur: laporan omzet')).toBe(false);
  expect(supported('Mitra bisa punya kartu member.', 'Fitur: kartu member')).toBe(true);
  expect(supported('Ada free trial, Kak.', 'Uji coba gratis')).toBe(true);
  expect(supported('Ada free trial, Kak.', 'Uji coba tersedia')).toBe(false);
});

test('our own earlier words never hand the chat to a person; the customer\'s do', async () => {
  const chat = (mine: string, theirs = 'Informasi langganan ka') => [{ text: theirs, fromMe: false }, { text: mine, fromMe: true }, { text: 'Berapa harganya?', fromMe: false }];
  const go = (m: ReturnType<typeof chat>) => answerWithKnowledge(brand, [], m, router('{"text":"Harganya Rp 30.000 per outlet per bulan.","sources":[0,1,2]}', '{"approved":true}'), { products: [product], fast: true });
  expect((await go(chat('Kuota berkurang otomatis setiap kali ada transaksi.'))).handoff).toBe(false);
  expect((await go(chat('Nomor rekening kami ada di aplikasi.'))).handoff).toBe(false);
  const paid = await go(chat('Baik', 'Saya sudah transfer tapi belum aktif'));
  expect(paid.handoff).toBe(true);
  expect(paid.noAnswer).toBeUndefined();
});
