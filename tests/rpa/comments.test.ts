import { canonicalThreadUrl, parseCommentDecision } from '@/services/content/comments';
import { findBySelectors } from '@/services/publishing/rpa/dom';
import { runReply, findReply, findOwnReply } from '@/services/publishing/rpa/reply';

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

test('crawler only accepts canonical Threads post URLs', () => {
  expect(canonicalThreadUrl('https://www.threads.net/@owner/post/abc?x=1')).toBe('https://www.threads.com/@owner/post/abc');
  for (const url of ['https://evil.com/@owner/post/abc', 'javascript:alert(1)', 'https://threads.com.evil.com/@x/post/a']) {
    expect(canonicalThreadUrl(url)).toBeNull();
  }
});

test('AI comments require explicit high relevance and plain non-promotional text', () => {
  expect(parseCommentDecision('{"relevant":true,"confidence":0.95,"comment":"Pisahkan catatan setiap pelanggan agar mudah dicek."}')).toBeTruthy();
  for (const text of ['bad json', '{"relevant":false,"confidence":1,"comment":"Halo"}', '{"relevant":true,"confidence":0.2,"comment":"Halo"}', '{"relevant":true,"confidence":1,"comment":"Beli https://example.com"}']) {
    expect(parseCommentDecision(text)).toBeNull();
  }
});

test('RPA ignores buttons hidden by an ancestor', () => {
  document.body.innerHTML = '<div style="display:none"><button>Reply</button></div><button id="visible">Reply</button>';
  expect(findBySelectors([{ css: 'button', text: '^Reply$' }])?.id).toBe('visible');
});

test('reply refuses a redirected target before touching the composer', async () => {
  document.body.innerHTML = '<button>Reply</button>';
  const clicked = vi.fn();
  document.querySelector('button')!.addEventListener('click', clicked);
  const result = await runReply({ targetUrl: 'https://www.threads.com/@other/post/abc', targetText: 'original', text: 'Helpful reply', dryRun: false }, { timeoutMs: 1, pollMs: 1, delay: false });
  expect(result.status).toBe('failed');
  expect(clicked).not.toHaveBeenCalled();
});

test('a verified target opens its reply composer and dry run never sends', async () => {
  const target = 'https://www.threads.com/@owner/post/abc';
  vi.stubGlobal('location', { href: target, pathname: '/@owner/post/abc' });
  document.body.innerHTML = '<div data-pressable-container="true"><a href="https://www.threads.com/@owner/post/abc">Owner</a><p>Bagaimana mengatur cucian pelanggan?</p><button aria-label="Reply">Reply</button></div>';
  const send = vi.fn();
  document.querySelector('button')!.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Reply to owner<div contenteditable="true" role="textbox"></div><button id="send">Reply</button></div>');
    document.getElementById('send')!.addEventListener('click', send);
  });
  const result = await runReply({ targetUrl: target, targetText: 'Bagaimana mengatur cucian pelanggan?', text: 'Pisahkan catatan untuk setiap pelanggan.', dryRun: true }, { timeoutMs: 30, pollMs: 1, delay: false });
  expect(result.status).toBe('dry-run');
  expect(document.querySelector('[contenteditable]')?.textContent).toBe('Pisahkan catatan untuk setiap pelanggan.');
  expect(send).not.toHaveBeenCalled();
});

test('reply verification rejects identical text by another author', async () => {
  const target = 'https://www.threads.com/@owner/post/abc';
  vi.stubGlobal('location', { href: target });
  document.body.innerHTML = '<div data-pressable-container="true"><a href="https://www.threads.com/@other/post/r">other</a><p>useful reply</p></div>';
  expect(await findReply(target, 'https://www.threads.com/@me', 'useful reply', { timeoutMs: 1, pollMs: 1 })).toEqual({ found: false });
  document.querySelector('a')!.href = 'https://www.threads.com/@me/post/r';
  expect(await findReply(target, 'https://www.threads.com/@me', 'useful reply', { timeoutMs: 1, pollMs: 1 })).toEqual({ found: true, url: 'https://www.threads.com/@me/post/r' });
});

describe('targetMatches', async () => {
  const { targetMatches } = await import('@/services/publishing/rpa/reply');
  const saved = 'ariyaniarsyasyahdan Laundry Threads 17h Yang usaha laundry nya sudah jalan lama dan besar.perlu ga seh tim marketing atau sales untuk usaha ini?? Translate 1 1';
  it('matches the same post after its age and counters changed', () => {
    const page = 'ariyaniarsyasyahdan 2d Yang usaha laundry nya sudah jalan lama dan besar.perlu ga seh tim marketing atau sales untuk usaha ini?? 4 7 2';
    expect(targetMatches(saved, page)).toBe(true);
  });
  it('rejects a different post', () => {
    expect(targetMatches(saved, 'someoneelse 1h Promo cuci sepatu murah hari ini saja, diskon besar untuk member baru')).toBe(false);
  });
});

test('on the post page the inline reply box is expanded into the composer', async () => {
  const target = 'https://www.threads.com/@owner/post/abc';
  vi.stubGlobal('location', { href: target, pathname: '/@owner/post/abc' });
  document.body.innerHTML = '<div data-pressable-container="true"><a href="https://www.threads.com/@owner/post/abc">Owner</a><p>Bagaimana mengatur cucian pelanggan?</p><div role="button"><svg aria-label="Reply"></svg></div></div>'
    + '<div><div contenteditable="true" aria-label="Reply to owner..."></div><div role="button" id="exp"><svg aria-label="Expand"></svg></div></div>';
  document.getElementById('exp')!.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Reply owner<div contenteditable="true" role="textbox"></div><div role="button">Post</div></div>');
  });
  const result = await runReply({ targetUrl: target, targetText: 'Bagaimana mengatur cucian pelanggan?', text: 'Pisahkan catatan pelanggan.', dryRun: true }, { timeoutMs: 30, pollMs: 1, delay: false });
  expect(result.status).toBe('dry-run');
  expect(document.querySelector('[role="dialog"] [contenteditable]')?.textContent).toBe('Pisahkan catatan pelanggan.');
});

describe('reply survives a slow page', () => {
  const target = 'https://www.threads.com/@owner/post/abc';
  const input = { targetUrl: target, targetText: 'Bagaimana mengatur cucian pelanggan?', text: 'Pisahkan catatan pelanggan.', dryRun: true };
  const opts = { timeoutMs: 150, pollMs: 2, delay: false };
  const composer = (who = 'owner') => document.body.insertAdjacentHTML('beforeend', `<div role="dialog">Reply ${who}<div contenteditable="true" role="textbox"></div><button>Reply</button></div>`);
  const page = (body: string) => {
    vi.stubGlobal('location', { href: target, pathname: '/@owner/post/abc' });
    document.body.innerHTML = body;
  };
  const post = (text: string) => `<div data-pressable-container="true" class="t"><a href="${target}">Owner</a><p>${text}</p><button aria-label="Reply">Reply</button></div>`;

  test('text that arrives after the post', async () => {
    page(post(''));
    document.querySelector('.t button')!.addEventListener('click', () => composer());
    setTimeout(() => { document.querySelector('.t p')!.textContent = input.targetText; }, 30);
    expect((await runReply(input, opts)).status).toBe('dry-run');
  });

  test('a lost first click is repeated', async () => {
    page(post(input.targetText));
    let clicks = 0;
    document.querySelector('.t button')!.addEventListener('click', () => { if (++clicks === 2) composer(); });
    expect((await runReply(input, opts)).status).toBe('dry-run');
    expect(clicks).toBe(2);
  });

  test('a wrapper never lends the button of another post', async () => {
    page(`<div data-pressable-container="true"><button aria-label="Reply" id="other">Reply</button>${post(input.targetText)}</div>`);
    const other = vi.fn();
    document.getElementById('other')!.addEventListener('click', other);
    document.querySelector('.t button')!.addEventListener('click', () => composer());
    expect((await runReply(input, opts)).status).toBe('dry-run');
    expect(other).not.toHaveBeenCalled();
  });

  test('changed text and a composer for someone else are still refused', async () => {
    page(post('Promo cuci sepatu murah hari ini'));
    expect(await runReply(input, opts)).toMatchObject({ status: 'failed', reason: expect.stringContaining('could not be verified') });
    page(post(input.targetText));
    document.querySelector('.t button')!.addEventListener('click', () => composer('stranger'));
    expect(await runReply(input, opts)).toMatchObject({ status: 'failed', reason: expect.stringContaining('could not be confirmed') });
  });

  test('short comments can be matched, but only completely', async () => {
    const { targetMatches } = await import('@/services/publishing/rpa/reply');
    expect(targetMatches('ok ya', 'owner 2h ok ya 1')).toBe(true);
    expect(targetMatches('ok ya', 'owner 2h ok 1')).toBe(false);
    expect(targetMatches('🙏', 'owner 2h')).toBe(false);
  });
});

describe('finding our reply in a long conversation', () => {
  const target = 'https://www.threads.com/@owner/post/abc';
  const me = 'https://www.threads.com/@me';
  const fast = { timeoutMs: 5, pollMs: 1 };
  const box = (url: string, text: string) => `<div data-pressable-container="true"><a href="${url}">x</a><p>${text}</p></div>`;

  test('replies that load only after scrolling are found', async () => {
    vi.stubGlobal('location', { href: target });
    document.body.innerHTML = box(target, 'pertanyaan');
    let n = 0;
    vi.stubGlobal('scrollBy', () => { if (++n === 2) document.body.insertAdjacentHTML('beforeend', box(`${me}/post/r`, 'useful reply')); });
    expect(await findReply(target, me, 'useful reply', fast)).toEqual({ found: true, url: `${me}/post/r` });
  });

  test('an empty fingerprint never matches', async () => {
    vi.stubGlobal('location', { href: target });
    document.body.innerHTML = box(`${me}/post/r`, 'anything');
    expect(await findReply(target, me, '', fast)).toEqual({ found: false });
  });

  test('our replies tab: a short text counts only right below the target post', async () => {
    vi.stubGlobal('scrollBy', () => undefined);
    vi.stubGlobal('location', { href: `${me}/replies`, origin: 'https://www.threads.com', pathname: '/@me/replies' });
    document.body.innerHTML = box('https://www.threads.com/@other/post/zzz', 'lain') + box(`${me}/post/r1`, 'terima kasih kak');
    expect(await findOwnReply(target, me, 'terima kasih kak', fast)).toEqual({ found: false });
    document.body.innerHTML += box(target, 'pertanyaan') + box(`${me}/post/r2`, 'terima kasih kak');
    expect(await findOwnReply(target, me, 'terima kasih kak', fast)).toEqual({ found: true, url: `${me}/post/r2` });
  });

  test('our replies tab: refuses any other page', async () => {
    vi.stubGlobal('location', { href: 'https://www.threads.com/@other/replies', pathname: '/@other/replies' });
    await expect(findOwnReply(target, me, 'x', fast)).rejects.toThrow(/replies tab/i);
  });
});
