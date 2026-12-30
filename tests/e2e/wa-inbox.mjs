// Run the built extension against an intercepted WhatsApp page and a loopback AI server only.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launch, put, ROOT, rows } from './harness.mjs';
import { fakeOllama } from './fakeOllama.mjs';

const app = await launch({ grant: true });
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

  const chat = await app.context.newPage();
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
  const start = async () => {
    await setup.getByRole('button', { name: 'Mulai Autopilot semua chat' }).click({ timeout: 10000 });
    await setup.getByRole('dialog').getByRole('button', { name: 'Aktifkan' }).click();
    await setup.getByRole('button', { name: 'Hentikan Autopilot' }).first().waitFor();
    await chat.waitForTimeout(2000);
  };
  const arrival = (who) => chat.evaluate((name) => window.addUnread(name, 'Berapa harga per bulan?'), who);
  const waitReply = async (n) => {
    await chat.waitForFunction((count) => window.sent.length >= count, n, { timeout: 55000 });
    return chat.evaluate(() => window.sent);
  };
  await start();
  await arrival(TWO);
  const first = await waitReply(1);
  assert.equal(first[0].who, TWO);
  assert.match(first[0].text, /100.000/);
  const at = Date.now();
  await chat.waitForTimeout(3000);
  await setup.getByRole('button', { name: 'Hentikan Autopilot' }).first().click();
  await start();
  await arrival(ONE);
  const both = await waitReply(2);
  assert.ok(Date.now() - at >= 19500, 'Restart bypassed send gap');
  assert.deepEqual(both.map((m) => m.who), [TWO, ONE]);
  await chat.waitForTimeout(3000);
  await setup.getByRole('button', { name: 'Hentikan Autopilot' }).first().click();
  await arrival(TWO);
  await chat.waitForTimeout(6000);
  assert.equal(await chat.evaluate(() => window.sent.length), 2);
  console.log('PASS WhatsApp inbox fixture, restart gap and stop, browser', app.version);
} catch (error) {
  for (const p of app.context.pages()) if (p.url().includes('#/whatsapp')) console.error((await p.locator('body').innerText()).slice(-1000));
  throw error;
} finally {
  fake.close();
  await app.close();
}
