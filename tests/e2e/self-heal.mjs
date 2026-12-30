// Perbaikan tombol otomatis: Threads tiruan dengan nama tombol yang diubah, extension dan Ollama asli (qwen3.8:27b).
// Jalankan setelah build: ALUR=threads|komentar|otomatis|grup node tests/e2e/self-heal.mjs (dapat dijalankan bersamaan)
import { launch, put, rows } from './harness.mjs';
import { equal, ok, suite } from './lib.mjs';

const ALUR = process.env.ALUR ?? 'threads';
const s = suite('self-heal');
const app = await launch({ grant: true });
const live = [];
const page = (path) => `<!doctype html><meta charset="utf-8"><body><nav><div role="button" aria-label="Cari"></div></nav><main><h1>akun_uji</h1><div role="button">Edit profil</div>
${live.map((t, i) => `<div data-pressable-container="true"><a href="/@akun_uji">akun_uji</a><a href="/@akun_uji/post/P${i}">1m</a><span>${t}</span></div>`).join('')}</main>
${path.startsWith('/intent/') ? `<div role="dialog"><div role="button">Batal</div><div>akun_uji</div><div contenteditable="true" role="textbox" style="min-height:40px"></div>
<div role="button">Tambahkan ke utas</div><div role="button">Simpan draf</div><div role="button">Pratinjau</div><div role="button" id="kirim">Terbitkan sekarang</div></div>
<script>document.querySelectorAll('[role=dialog] [role=button]').forEach(b=>b.addEventListener('click',async()=>{await fetch('/klik',{method:'POST',body:JSON.stringify([b.textContent,document.querySelector('[role=textbox]').innerText])});document.querySelector('[role=dialog]').remove()}))</script>` : ''}`;
const clicks = [];
await app.context.route(/^https:\/\/([\w-]+\.)*threads\.com\//, async (r) => {
  const path = new URL(r.request().url()).pathname;
  if (path === '/klik') {
    const [name, text] = JSON.parse(r.request().postData());
    clicks.push(name);
    if (name === 'Terbitkan sekarang') live.push(text.trim());
    return r.fulfill({ body: 'ok' });
  }
  return r.fulfill({ contentType: 'text/html', body: path === '/search' ? searchPage() : path.startsWith('/@toko.laundry_id/') ? threadPage() : page(path) });
});

// Halaman komentar: ikon balas dan tombol kirim berganti nama.
const TARGET = 'https://www.threads.com/@toko.laundry_id/post/ABC';
const PERTANYAAN = 'Bagaimana mengatur cucian pelanggan supaya tidak tertukar?';
const threadPage = () => `<!doctype html><meta charset="utf-8"><body><main><div data-pressable-container="true"><a href="/@toko.laundry_id/post/ABC">toko.laundry_id</a><p>${PERTANYAAN}</p>
<div role="button" aria-label="Suka">4</div><div role="button" aria-label="Tanggapi" id="balas">2</div><div role="button" aria-label="Statistik"></div></div><div id="daftar"></div></main>
<script>balas.onclick=()=>{document.body.insertAdjacentHTML('beforeend','<div role="dialog"><div role="button">Batal</div><div>toko.laundry_id</div><div contenteditable="true" role="textbox" style="min-height:40px"></div><div role="button">Pratinjau</div><div role="button" id="kirim">Kirim tanggapan</div></div>');
kirim.onclick=()=>{const t=document.querySelector('[role=textbox]').innerText;document.querySelector('[role=dialog]').remove();daftar.innerHTML='<div data-pressable-container="true"><a href="/@akun_uji/post/R1">akun_uji</a><span>'+t+'</span></div>'}}</script>`;
const searchPage = () => `<!doctype html><meta charset="utf-8"><body><main><div data-pressable-container="true"><a href="/@toko.laundry_id/post/ABC">toko.laundry_id</a><p>${PERTANYAAN}</p></div></main>`;
// Grup Facebook: kotak tulis dan tombol kirim berganti nama.
const GRUP = 'https://www.facebook.com/groups/laundry';
const groupPage = () => `<!doctype html><meta charset="utf-8"><body><h1>Pengusaha Laundry</h1><div role="button">Undang</div><div role="button">Kelola</div><div role="button" id="tulis">Bagikan pendapat Anda...</div><div role="feed" id="feed"></div>
<script>tulis.onclick=()=>{document.body.insertAdjacentHTML('beforeend','<div role="dialog"><div role="button" aria-label="Tutup"></div><div contenteditable="true" role="textbox" style="min-height:40px"></div><div role="button">Posting anonim</div><div role="button">Pratinjau</div><div role="button" id="kirim">Terbitkan</div></div>');
kirim.onclick=()=>{const t=document.querySelector('[role=textbox]').innerText;document.querySelector('[role=dialog]').remove();feed.innerHTML='<div aria-posinset="1"><a href="/groups/laundry/posts/77">1m</a><div dir="auto">'+t+'</div></div>'}}</script>`;
await app.context.route(/^https:\/\/([\w-]+\.)*facebook\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: groupPage() }));

await app.setStorage({ cloudGateSkipped: true });
const p = await app.open('dashboard');
await p.waitForTimeout(2500);
const [brand] = await rows(p, 'brands');
await put(p, 'accounts', [{ id: 'akun', brandId: brand.id, platform: 'threads', name: 'uji', profileUrl: 'https://www.threads.com/@akun_uji' }]);
await put(p, 'groups', [{ id: 'grup', brandId: brand.id, name: 'Pengusaha Laundry', url: GRUP, enabled: true, createdAt: Date.now() }]);
const publish = async (id, text, extra = {}) => {
  const now = Date.now();
  await put(p, 'posts', [{ id, brandId: brand.id, platform: 'threads', accountId: 'akun', text, mediaIds: [], status: 'draft', fingerprint: text.toLowerCase(), source: 'manual', attempts: 0, createdAt: now, updatedAt: now, ...extra }]);
  // Tab yang dibuka extension sendiri memuat sebelum Playwright sempat memasang halaman tiruan: siapkan tabnya dulu.
  const tab = await app.context.newPage();
  await tab.goto(extra.groupId ? GRUP : 'https://www.threads.com/@akun_uji');
  await p.evaluate(async (key) => {
    const [t] = await chrome.tabs.query({ url: ['https://www.threads.com/*', 'https://www.facebook.com/*'] });
    await chrome.storage.session.set({ [key]: { windowId: t.windowId, tabId: t.id } });
  }, 'rpaWindow');
  // Untuk grup, antrean mengecek postingan ganda dulu lalu menutup tabnya: biarkan tab yang disiapkan tetap dipakai.
  if (extra.groupId) await app.sw.evaluate(() => { chrome.tabs.remove = async () => undefined; chrome.storage.session.remove = async () => undefined; });
  await p.evaluate((postId) => chrome.runtime.sendMessage({ type: 'publishNow', postId }), id);
  for (const end = Date.now() + 150_000; Date.now() < end; await p.waitForTimeout(500)) {
    const post = (await rows(p, 'posts')).find((x) => x.id === id);
    if (['published', 'failed', 'verifying'].includes(post.status) || (post.attempts > 0 && post.status === 'scheduled')) return post;
  }
  throw new Error(`tidak selesai: ${JSON.stringify((await rows(p, 'logs')).slice(-5).map((l) => l.message))}`);
};
const asked = async () => (await rows(p, 'logs')).filter((l) => l.message.startsWith('self-repair')).map((l) => l.message);

const rules = async () => ((await app.storage('learnedRules')).learnedRules ?? []).map((r) => [r.platform, r.step, r.name]).sort();
if (ALUR === 'komentar') await s.test('HEAL-4', 'Komentar Threads: ikon balas dan tombol kirim berganti nama', async () => {
  const post = await publish('k1', 'catat nama pelanggan di setiap kantong', { replyTo: TARGET, replyTargetText: PERTANYAAN });
  equal(post.status, 'published', `status (${post.error ?? ''}; ${await asked()})`);
  equal(await rules(), [['threads', 'replyButton', 'Tanggapi'], ['threads', 'replySend', 'Kirim tanggapan']], 'aturan');
});
if (ALUR === 'otomatis') await s.test('HEAL-6', 'Komentar otomatis dari awal: cari, AI menulis, antre, kirim, ingat', async () => {
  const tab = await app.context.newPage();
  await tab.goto('https://www.threads.com/@akun_uji');
  await p.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: 'https://www.threads.com/*' });
    await chrome.storage.session.set({ rpaWindow: { windowId: t.windowId, tabId: t.id } });
  });
  await app.sw.evaluate(() => { chrome.tabs.remove = async () => undefined; chrome.storage.session.remove = async () => undefined; });
  const r = await p.evaluate(() => chrome.runtime.sendMessage({ type: 'commentNow' }));
  ok(r.ok, `commentNow: ${r.message}`);
  let post;
  for (const end = Date.now() + 120_000; Date.now() < end; await p.waitForTimeout(500)) {
    post = (await rows(p, 'posts')).find((x) => x.replyTo === TARGET);
    if (post?.status === 'published' || post?.error) break;
  }
  equal(post?.status, 'published', `status (${post?.error ?? ''}; ${await asked()})`);
  equal(await rules(), [['threads', 'replyButton', 'Tanggapi'], ['threads', 'replySend', 'Kirim tanggapan']], 'aturan');
  return post.text;
});
if (ALUR === 'grup') await s.test('HEAL-5', 'Grup Facebook: kotak tulis dan tombol kirim berganti nama', async () => {
  const post = await publish('g1', 'tips menjaga mesin cuci tetap awet', { platform: 'fbgroup', groupId: 'grup', accountId: 'grup' });
  equal(post.status, 'published', `status (${post.error ?? ''}; ${await asked()})`);
  equal(await rules(), [['fbgroup', 'composerOpen', 'Bagikan pendapat Anda...'], ['fbgroup', 'postButton', 'Terbitkan']], 'aturan');
});
if (ALUR === 'threads') {
await s.test('HEAL-1', 'Tombol kirim berganti nama: Qwen menemukan, postingan terbit, aturan tersimpan', async () => {
  const post = await publish('p1', 'cucian rapi pelanggan senang');
  equal([post.status, clicks], ['published', ['Terbitkan sekarang']], `status dan klik (${post.error ?? ''}; ${await asked()})`);
  const { learnedRules } = await app.storage('learnedRules');
  equal(learnedRules.map((r) => [r.step, r.name, r.ok]), [['postButton', 'Terbitkan sekarang', 1]], 'aturan');
  return (await asked()).join();
});
await s.test('HEAL-2', 'Postingan berikutnya memakai ingatan tanpa memanggil Qwen', async () => {
  const before = (await asked()).length;
  const post = await publish('p2', 'laporan omzet harian otomatis');
  equal([post.status, clicks.length, (await asked()).length], ['published', 2, before], `status, klik, panggilan (${post.error ?? ''})`);
  equal((await app.storage('learnedRules')).learnedRules[0].ok, 2, 'jumlah berhasil');
});
await s.test('HEAL-3', 'Pengaturan menampilkan aturan', async () => {
  const q = await app.open('settings');
  await q.getByText(/Lanjutan|Advanced/).first().click();
  await q.getByText('Terbitkan sekarang').waitFor({ timeout: 5000 });
  ok(await q.getByRole('switch', { name: 'Aktifkan perbaikan otomatis' }).count(), 'tombol aktif/nonaktif');
  if (process.env.SHOT) await q.screenshot({ path: process.env.SHOT, fullPage: true });
});
}
await app.close();
if (s.results.some((r) => r.status === 'FAIL')) process.exitCode = 1;
