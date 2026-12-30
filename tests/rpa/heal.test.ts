import { Healer, collect, type HealElement } from '@/services/publishing/rpa/heal';
import { runPreflight, runPublish } from '@/services/publishing/rpa/engine';
import { runReply } from '@/services/publishing/rpa/reply';
import { FBGROUP } from '@/services/publishing/rpa/selectors/fbgroup';
import { THREADS } from '@/services/publishing/rpa/selectors/threads';
import { RpaPublisher, type Driver } from '@/services/publishing/rpa/RpaPublisher';
import { forgetRule, learnedRules, settleRules, type LearnedRule } from '@/services/publishing/rpa/learnedRules';
import { updateSettings } from '@/services/storage/settings';
import { db, resetDb } from '@/services/storage/db';
import type { Post } from '@/types/models';

const FAST = { timeoutMs: 30, pollMs: 1, delay: false };
const pick = (name: string) => vi.fn(async (_s: string, els: HealElement[]) => els.find((e) => e.name === name)?.id ?? -1);
const rule = (over: Partial<LearnedRule> = {}): LearnedRule => ({
  id: 'r1', platform: 'threads', step: 'postButton', by: 'text', name: 'Bagikan sekarang', model: 'q', learnedAt: 1, lastUsedAt: 1, ok: 1, fail: 0, streak: 0, ...over,
});

const COMPOSER = (send = 'Bagikan sekarang', attrs = '') => `<nav><div role="button" aria-label="Tulis sesuatu"></div></nav><div role="dialog">
  <div role="button">Batal</div><div contenteditable="true" role="textbox"></div><div role="button">Tambahkan ke utas</div>
  <div role="button">Simpan draf</div><div role="button" id="send" ${attrs}>${send}</div></div>`;
function composer(html = COMPOSER()) {
  document.body.innerHTML = html;
  const clicked: string[] = [];
  document.querySelectorAll('[role="button"]').forEach((b) => b.addEventListener('click', () => {
    clicked.push(b.textContent!.trim());
    if (b.id === 'send') document.querySelector('[role="dialog"]')?.remove();
  }));
  return clicked;
}
const input = { text: 'Halo', files: [], dryRun: false };

beforeEach(async () => { await resetDb(); await chrome.storage.local.clear(); });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('finding a renamed button', () => {
  test('without the helper the post fails, with it the renamed button is clicked and reported', async () => {
    composer();
    expect(await runPublish(THREADS, input, FAST)).toMatchObject({ status: 'failed' });
    const clicked = composer();
    const ask = pick('Bagikan sekarang');
    const heal = new Healer([], ask);
    expect((await runPublish(THREADS, input, { ...FAST, heal })).status).toBe('clicked');
    expect(clicked).toEqual(['Bagikan sekarang']);
    expect(ask).toHaveBeenCalledOnce();
    expect(heal.report()).toEqual({ used: [], healed: [{ step: 'postButton', by: 'text', name: 'Bagikan sekarang' }] });
  });

  test('a learned rule is used without asking the model', async () => {
    const clicked = composer();
    const ask = vi.fn(async () => -1);
    const heal = new Healer([rule()], ask);
    expect((await runPublish(THREADS, input, { ...FAST, heal })).status).toBe('clicked');
    expect(clicked).toEqual(['Bagikan sekarang']);
    expect(ask).not.toHaveBeenCalled();
    expect(heal.report()).toEqual({ used: ['r1'], healed: [] });
  });

  test('dangerous buttons and buttons outside the composer are never offered', () => {
    composer();
    expect(collect('postButton', document.querySelector('[role="dialog"]')!).map((c) => c.name)).toEqual(['Bagikan sekarang']);
  });

  test('a stored rule naming a dangerous button is not followed', () => {
    composer();
    expect(new Healer([rule({ name: 'Simpan draf' })], async () => -1).known('postButton', document.querySelector('[role="dialog"]')!)).toBeNull();
  });

  test.each([-1, 99, 1.5, NaN])('answer %s from the model clicks nothing', async (n) => {
    const clicked = composer();
    expect(await runPublish(THREADS, input, { ...FAST, heal: new Healer([], async () => n) })).toEqual({ status: 'failed', reason: 'Post button not found or disabled' });
    expect(clicked).toEqual([]);
  });

  test('the model being unreachable leaves the normal failure', async () => {
    composer();
    const heal = new Healer([], async () => { throw new Error('offline'); });
    expect((await runPublish(THREADS, input, { ...FAST, heal })).status).toBe('failed');
  });

  test('a known Post button that is only disabled is not replaced', async () => {
    composer(`${COMPOSER('Posting', 'aria-disabled="true"')}`);
    const ask = vi.fn(async () => 0);
    expect((await runPublish(THREADS, input, { ...FAST, heal: new Healer([], ask) })).status).toBe('failed');
    expect(ask).not.toHaveBeenCalled();
  });

  test('an element removed while the model was thinking is not clicked', async () => {
    const clicked = composer();
    const heal = new Healer([], async () => { document.getElementById('send')!.remove(); return 0; });
    expect((await runPublish(THREADS, input, { ...FAST, heal })).status).toBe('failed');
    expect(clicked).toEqual([]);
  });

  test('renamed opener and changed text field', async () => {
    document.body.innerHTML = '<div role="button" id="open">Tulis sesuatu</div>';
    document.getElementById('open')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><textarea aria-label="Tulis di sini"></textarea><div role="button" id="send">Posting</div></div>');
      document.getElementById('send')!.addEventListener('click', () => document.querySelector('[role="dialog"]')!.remove());
    });
    const heal = new Healer([], async () => 0);
    expect((await runPublish(THREADS, input, { ...FAST, heal })).status).toBe('clicked');
    expect(heal.report().healed.map((h) => h.step)).toEqual(['composerOpen', 'textbox']);
  });

  test('renamed reply icon on the verified post, never one of another post', async () => {
    const target = 'https://www.threads.com/@owner/post/abc';
    vi.stubGlobal('location', { href: target, pathname: '/@owner/post/abc' });
    const card = (id: string, who: string, text: string) => `<div data-pressable-container="true"><a href="https://www.threads.com/@${who}/post/${id}">${who}</a><p>${text}</p><div role="button" aria-label="Suka">4</div><div role="button" class="${id}" aria-label="Tanggapi 12">12</div></div>`;
    document.body.innerHTML = card('zzz', 'lain', 'postingan lain sekali') + card('abc', 'owner', 'Bagaimana mengatur cucian pelanggan?');
    document.querySelector('.abc')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Reply to owner<div contenteditable="true" role="textbox"></div><div role="button" id="send">Balas</div></div>');
      document.getElementById('send')!.addEventListener('click', () => document.querySelector('[role="dialog"]')!.remove());
    });
    const other = vi.fn();
    document.querySelector('.zzz')!.addEventListener('click', other);
    const ask = pick('Tanggapi');
    const heal = new Healer([], ask);
    const r = await runReply({ targetUrl: target, targetText: 'Bagaimana mengatur cucian pelanggan?', text: 'Catat per pelanggan.', dryRun: false }, { ...FAST, heal });
    expect(r.status).toBe('clicked');
    expect(other).not.toHaveBeenCalled();
    expect(ask.mock.calls[0][1]).toHaveLength(1);
    expect(heal.report().healed).toEqual([{ step: 'replyButton', by: 'label', name: 'Tanggapi' }]);
  });
});

test('the icon that enlarges the inline reply box is renamed', async () => {
  const target = 'https://www.threads.com/@owner/post/abc';
  vi.stubGlobal('location', { href: target, pathname: '/@owner/post/abc' });
  document.body.innerHTML = '<div data-pressable-container="true"><a href="https://www.threads.com/@owner/post/abc">Owner</a><p>Bagaimana mengatur cucian pelanggan?</p><div role="button" aria-label="Balas"></div></div>'
    + '<div><div contenteditable="true"></div><div role="button" aria-label="Lampirkan media"></div><div role="button">Kirim</div><div role="button" id="exp" aria-label="Perbesar"></div></div>';
  document.getElementById('exp')!.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog">owner<div contenteditable="true" role="textbox"></div><div role="button" id="send">Posting</div></div>');
    document.getElementById('send')!.addEventListener('click', () => document.querySelector('[role="dialog"]')!.remove());
  });
  const ask = pick('Perbesar');
  const heal = new Healer([], ask);
  const r = await runReply({ targetUrl: target, targetText: 'Bagaimana mengatur cucian pelanggan?', text: 'Catat.', dryRun: false }, { ...FAST, heal });
  expect(r.status).toBe('clicked');
  expect(ask.mock.calls[0][1].map((e) => e.name)).toEqual(['Perbesar']); // the inline send button is never offered
});

describe('the reply window belongs to the target post', () => {
  const run = async (handle: string, dialogText: string) => {
    const target = `https://www.threads.com/@${handle}/post/abc`;
    vi.stubGlobal('location', { href: target, pathname: `/@${handle}/post/abc` });
    document.body.innerHTML = `<div data-pressable-container="true"><a href="${target}">${handle}</a><p>Bagaimana mengatur cucian pelanggan?</p><div role="button" id="r" aria-label="Balas"></div></div>`;
    document.getElementById('r')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', `<div role="dialog"><p>${dialogText}</p><div contenteditable="true" role="textbox"></div><div role="button" id="send">Posting</div></div>`);
      document.getElementById('send')!.addEventListener('click', () => document.querySelector('[role="dialog"]')!.remove());
    });
    return runReply({ targetUrl: target, targetText: 'Bagaimana mengatur cucian pelanggan?', text: 'Catat.', dryRun: false }, FAST);
  };
  test.each(['toko.laundry', 'toko_laundry', '_toko.id_', 'toko'])('account name %s', async (h) => {
    expect(await run(h, `${h} 2 jam`)).toMatchObject({ status: 'clicked' });
  });
  test('only the display name is shown, but the quoted post is there', async () => {
    expect((await run('toko.laundry', 'Bu Sari Bagaimana mengatur cucian pelanggan?')).status).toBe('clicked');
  });
  test("somebody else's window is refused", async () => {
    expect(await run('toko.laundry', 'akun.lain Jual sepatu murah')).toEqual({ status: 'failed', reason: 'Reply composer target could not be confirmed' });
  });
});

describe('Facebook group', () => {
  const acc = { profileUrl: 'https://www.facebook.com/groups/laundry' };
  const page = (box: string) => { document.body.innerHTML = `<div role="button">Undang</div><div role="button" id="open">${box}</div><div role="article"><div role="button">Bagikan pendapat</div></div>`; };
  test('renamed box: found in the login check, still known when posting; renamed send button too', async () => {
    page('Mulai obrolan...');
    document.getElementById('open')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><div contenteditable="true" role="textbox"></div><div role="button">Tandai orang</div><div role="button">Posting anonim</div><div role="button" id="send">Terbitkan</div></div>');
      document.getElementById('send')!.addEventListener('click', () => document.querySelector('[role="dialog"]')!.remove());
    });
    expect((await runPreflight(FBGROUP, acc, FAST)).ok).toBe(false);
    const ask = vi.fn(async (_s: string, els: HealElement[]) => (els.length === 1 ? 0 : -1)); // unsafe ones are filtered out first
    const heal = new Healer([], ask, 'fbgroup');
    expect(await runPreflight(FBGROUP, acc, { ...FAST, heal })).toEqual({ ok: true });
    expect((await runPublish(FBGROUP, input, { ...FAST, heal })).status).toBe('clicked');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(heal.report().healed.map((h) => [h.step, h.name])).toEqual([['composerOpen', 'Mulai obrolan...'], ['postButton', 'Terbitkan']]);
  });
  test('"Join group" on the page: not a member, the model is not asked', async () => {
    page('Mulai obrolan...');
    document.body.insertAdjacentHTML('beforeend', '<div role="button">Gabung ke grup</div>');
    const ask = vi.fn(async () => 0);
    expect((await runPreflight(FBGROUP, acc, { ...FAST, heal: new Healer([], ask, 'fbgroup') })).ok).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
  test('rules of one site are not mixed with the other', async () => {
    const r = { used: [], healed: [{ step: 'postButton' as const, by: 'text' as const, name: 'Terbitkan' }] };
    await settleRules('threads', r, true, 'q');
    await settleRules('fbgroup', r, true, 'q');
    expect((await learnedRules()).map((x) => x.platform).sort()).toEqual(['fbgroup', 'threads']);
  });
});

describe('memory', () => {
  const healed = { used: [], healed: [{ step: 'postButton' as const, by: 'text' as const, name: 'Bagikan sekarang' }] };
  test('saved only when the post is proven live', async () => {
    await settleRules('threads', healed, false, 'q');
    expect(await learnedRules()).toEqual([]);
    await settleRules('threads', healed, true, 'q');
    expect(await learnedRules()).toMatchObject([{ name: 'Bagikan sekarang', model: 'q', ok: 1, fail: 0 }]);
  });
  test('two failures in a row remove the rule; a success in between keeps it', async () => {
    await settleRules('threads', healed, true, 'q');
    const used = { used: [(await learnedRules())[0].id], healed: [] };
    await settleRules('threads', used, false, 'q');
    await settleRules('threads', used, true, 'q');
    await settleRules('threads', used, false, 'q');
    expect(await learnedRules()).toMatchObject([{ ok: 2, fail: 2 }]);
    await settleRules('threads', used, false, 'q');
    expect(await learnedRules()).toEqual([]);
  });
  test('can be deleted by hand', async () => {
    await settleRules('threads', healed, true, 'q');
    await forgetRule((await learnedRules())[0].id);
    expect(await learnedRules()).toEqual([]);
  });
});

describe('RpaPublisher', () => {
  const post: Post = { id: 'p', platform: 'threads', accountId: 'a', text: 'Halo', mediaIds: [], status: 'processing', fingerprint: 'halo', source: 'manual', attempts: 0, createdAt: 0, updatedAt: 0 };
  function driver(found: boolean) {
    const sent: { cmd: string; heal?: { rules: LearnedRule[] } }[] = [];
    const d: Driver = {
      open: async () => 1, close: async () => undefined,
      send: async (_t, m) => {
        const msg = m as { cmd: string };
        sent.push(msg);
        return (msg.cmd === 'preflight' ? { ok: true } : msg.cmd === 'publish' ? { status: 'clicked', heal: { used: [], healed: [{ step: 'postButton', by: 'text', name: 'Bagikan sekarang' }] } } : { found }) as never;
      },
    };
    return { d, sent };
  }
  beforeEach(() => db.accounts.add({ id: 'a', platform: 'threads', name: 'x', profileUrl: 'https://www.threads.com/@x' }));

  test('learns after the feed check, and hands the rule to the next post', async () => {
    const no = driver(false);
    expect((await new RpaPublisher('threads', no.d, 0).publish(post, [])).status).toBe('unknown');
    expect(await learnedRules()).toEqual([]);
    const yes = driver(true);
    const p = new RpaPublisher('threads', yes.d, 0);
    expect((await p.publish(post, [])).status).toBe('published');
    await p.publish(post, []);
    expect(yes.sent.filter((m) => m.cmd === 'publish').map((m) => m.heal?.rules.length)).toEqual([0, 1]);
  });
  test('a comment that shows up only at the later check still teaches the rule, and is not a failure before that', async () => {
    const first = driver(false);
    await new RpaPublisher('threads', first.d, 0).publish(post, []);
    expect(await learnedRules()).toEqual([]);
    await new RpaPublisher('threads', driver(true).d, 0).findExisting(post);
    expect(await learnedRules()).toMatchObject([{ name: 'Bagikan sekarang', ok: 1, fail: 0 }]);
    await new RpaPublisher('threads', driver(true).d, 0).findExisting(post); // counted once
    expect(await learnedRules()).toMatchObject([{ ok: 1 }]);
  });
  test('a later check that finds nothing does not teach the rule', async () => {
    await new RpaPublisher('threads', driver(false).d, 0).publish(post, []);
    await new RpaPublisher('threads', driver(false).d, 0).findExisting(post);
    await new RpaPublisher('threads', driver(true).d, 0).findExisting(post);
    expect(await learnedRules()).toEqual([]);
  });
  test('switched off: nothing is sent to the page', async () => {
    await updateSettings({ selfHeal: { enabled: false } });
    const { d, sent } = driver(true);
    await new RpaPublisher('threads', d, 0).publish(post, []);
    expect(sent.find((m) => m.cmd === 'publish')).not.toHaveProperty('heal');
  });
});
