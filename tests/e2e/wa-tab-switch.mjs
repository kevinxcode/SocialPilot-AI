// Autopilot with REAL tab visibility: Playwright makes every page look visible, so it only prepares the pages and then
// disconnects; the rest runs over plain DevTools. Google Chrome only, intercepted WhatsApp page, loopback AI server.
//   node tests/e2e/wa-tab-switch.mjs          one window, WhatsApp shared: works behind other tabs
//   node tests/e2e/wa-tab-switch.mjs beside   sharing cancelled: starting puts both side by side; hide WhatsApp and show it again
//   node tests/e2e/wa-tab-switch.mjs window   WhatsApp in its own window, SocialPilot hidden behind another tab for 6 minutes
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launch, put, ROOT, rows } from './harness.mjs';
import { fakeOllama } from './fakeOllama.mjs';

process.env.BROWSER = 'chrome';
const ownWindow = process.argv[2] === 'window', cancelled = process.argv[2] === 'beside';
const profile = mkdtempSync(path.join(tmpdir(), 'socialpilot-tab-'));
const app = await launch({ grant: true, profile });
const fake = await fakeOllama();
try {
  await app.setStorage({ cloudGateSkipped: true });
  const ai = { enabled: true, baseUrl: fake.url, model: 'uji:1b' };
  const ONE = '+62 800-0000-0001', TWO = '+62 800-0000-0002';
  await app.context.route('https://web.whatsapp.com/**', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(path.join(ROOT, 'tests/fixtures/whatsapp/page.html'), 'utf8') }));

  const setup = await app.open('projects');
  await setup.locator('main').waitFor();
  for (let i = 0; i < 40 && !(await rows(setup, 'models')).length; i++) await setup.waitForTimeout(250);
  const now = Date.now();
  const [seed] = await rows(setup, 'brands');
  const base = { ...seed, products: '', features: '', pricing: '', description: 'Usaha pengujian.', website: '', affiliateUrl: '', active: 0, createdAt: now, updatedAt: now };
  await put(setup, 'brands', [{ ...base, id: 'uji-a', name: 'Usaha A' }, { ...base, id: 'uji-b', name: 'Usaha B' }]);
  const product = (id, brandId, name, pricing, features) => ({ id, brandId, name, pricing, features, description: `${name}: aplikasi kasir untuk mencatat cucian.`, type: 'saas', active: true, priority: 1, weight: 1, verifiedAt: now, createdAt: now, updatedAt: now });
  await put(setup, 'products', [product('pa', 'uji-a', 'Kasir A', 'Rp100.000 per bulan', 'Multi-outlet, laporan harian'), product('pb', 'uji-b', 'Kasir B', 'Rp250.000 per bulan', 'Cetak struk')]);
  const { settings } = await app.storage('settings');
  const wa = (accountId) => ({ whatsapp: { accountId, answerPending: false, maxReplies: 15, maxMinutes: 60 } });
  await app.setStorage({ settings: { ...settings, activeBrandId: 'uji-a', providers: { ...settings.providers, ollama: { ...settings.providers.ollama, ...ai } }, projects: { ...settings.projects, 'uji-a': wa('Nomor uji A'), 'uji-b': wa('Nomor uji B') } } });
  await setup.reload();
  await setup.getByLabel('Project aktif').selectOption({ label: 'Usaha A' });
  await setup.waitForTimeout(500);
  await setup.goto(app.url('whatsapp'));

  const browser = app.context.browser();
  let chat;
  if (ownWindow) {
    const opened = app.context.waitForEvent('page');
    await (await browser.newBrowserCDPSession()).send('Target.createTarget', { url: 'about:blank', newWindow: true });
    chat = await opened;
  } else chat = await app.context.newPage();
  await chat.goto('https://web.whatsapp.com/');
  await chat.evaluate(() => {
    if (document.title !== 'Simulasi WhatsApp') throw new Error('Missing local fixture');
    const pane = document.createElement('div');
    pane.id = 'pane-side';
    document.body.append(pane);
    window.addUnread = (who, text) => {
      window.incoming(who, text);
      const row = document.createElement('div');
      row.setAttribute('role', 'row');
      row.innerHTML = '<span></span><span data-testid="icon-unread-count">1</span>';
      row.firstChild.title = who;
      row.onclick = () => { window.openChat(who); row.remove(); };
      pane.append(row);
    };
  });
  if (cancelled || ownWindow) await setup.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException('cancelled', 'NotAllowedError'); }; });
  await setup.bringToFront();
  await setup.getByRole('button', { name: 'Mulai Autopilot semua chat' }).click({ timeout: 10000 });
  await setup.getByRole('dialog').getByRole('button', { name: 'Aktifkan' }).click();
  await setup.getByRole('button', { name: 'Hentikan Autopilot' }).first().waitFor();
  await chat.waitForTimeout(6000);
  await browser.close(); // only disconnects

  const port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const http = (what, method = 'GET') => fetch(`http://127.0.0.1:${port}/json/${what}`, { method });
  const targets = await (await http('list')).json();
  const find = (part) => targets.find((x) => x.type === 'page' && x.url.includes(part));
  const connect = async (target) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    const waiting = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); };
    let id = 0;
    return {
      front: () => http(`activate/${target.id}`),
      run: async (expression) => {
        const d = await new Promise((ok) => { waiting.set(++id, ok); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })); });
        if (d.error || d.result.exceptionDetails) throw new Error(JSON.stringify(d));
        return d.result.result.value;
      },
    };
  };
  const inboxTab = await connect(find('web.whatsapp.com')), pilot = await connect(find('#/whatsapp'));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (what, fn, ms) => {
    const t0 = Date.now();
    while (!(await fn())) { if (Date.now() - t0 > ms) throw new Error(`Timeout: ${what}`); await sleep(250); }
    return Math.round((Date.now() - t0) / 1000);
  };
  const state = (p) => p.run('document.visibilityState');
  const sent = () => inboxTab.run('window.sent.map((m) => m.who)');
  const arrive = (who) => inboxTab.run(`window.addUnread(${JSON.stringify(who)}, 'Berapa harga per bulan?')`);
  const running = () => pilot.run("document.body.innerText.includes('Hentikan Autopilot')");

  if (ownWindow) {
    await http('new?about:blank', 'PUT');
    const blank = (await (await http('list')).json()).filter((x) => x.type === 'page' && x.url === 'about:blank');
    // Put any blank tab in SocialPilot's window in front of it.
    for (const b of blank) { if (await state(pilot) === 'visible' || await state(inboxTab) === 'hidden') await http(`activate/${b.id}`); await sleep(500); if (await state(inboxTab) === 'hidden') await inboxTab.front(); await sleep(500); }
    assert.deepEqual([await state(inboxTab), await state(pilot)], ['visible', 'hidden']);
    await arrive(TWO);
    console.log('reply after', await until('first reply', async () => (await sent()).length === 1, 90_000), 's, SocialPilot just hidden');
    await sleep(6 * 60_000);
    assert.deepEqual([await state(inboxTab), await state(pilot)], ['visible', 'hidden']);
    assert.ok(await running(), 'Session ended');
    await arrive(ONE);
    const took = await until('second reply', async () => (await sent()).length === 2, 600_000);
    console.log('reply after', took, 's, SocialPilot hidden for 6 minutes');
  } else if (!cancelled) {
    await http('new?about:blank', 'PUT');
    await sleep(1000);
    assert.equal(await pilot.run('chrome.windows.getAll().then((w) => w.length)'), 1);
    assert.deepEqual([await state(inboxTab), await state(pilot)], ['visible', 'hidden']);
    await arrive(ONE);
    console.log('reply after', await until('reply behind another tab', async () => (await sent()).length === 1, 60_000), 's, both tabs covered');
    await sleep(4000);
    assert.ok(await running(), 'Session ended');
    await pilot.run("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Hentikan Autopilot').click()");
    await until('sharing ended with the session', async () => await state(inboxTab) === 'hidden', 8000);
  } else {
    // Starting moved WhatsApp out of SocialPilot's window: both stay visible and an ordinary message is answered.
    assert.deepEqual([await state(inboxTab), await state(pilot)], ['visible', 'visible']);
    await arrive(ONE);
    console.log('reply after', await until('reply side by side', async () => (await sent()).length === 1, 60_000), 's, side by side');
    await sleep(4000);
    const here = "chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }).then(([x]) => chrome.tabs.create({ windowId: x.windowId, url: 'about:blank' }))";
    await pilot.run(here);
    await until('WhatsApp hidden', async () => await state(inboxTab) === 'hidden', 5000);
    await arrive(TWO);
    await sleep(12_000);
    assert.deepEqual(await sent(), [ONE]);
    assert.ok(await running(), 'Session ended when the tab was left');
    assert.ok(await pilot.run("document.body.innerText.includes('Dijeda')"), 'No paused notice');
    await pilot.run("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Tampilkan WhatsApp di samping').click()");
    console.log('reply after', await until('reply', async () => (await sent()).length === 2, 60_000), 's after the button in the banner');
    await sleep(5000);
    assert.deepEqual(await sent(), [ONE, TWO]);
    assert.ok(await running(), 'Session ended after the reply');
  }
  console.log('PASS WhatsApp tab switch,', process.argv[2] ?? 'shared');
} finally {
  fake.close();
  await app.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
