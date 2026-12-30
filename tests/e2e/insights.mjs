// Synthetic local inbox, real local Ollama. No publishing or live WhatsApp connection.
import assert from 'node:assert/strict';
import { launch, put, rows, overflow } from './harness.mjs';

const app = await launch({ grant: true });
try {
  await app.setStorage({ cloudGateSkipped: true });
  const page = await app.open('wa-leads');
  page.setDefaultTimeout(10000);
  const main = page.locator('main');
  await main.waitFor();
  await page.waitForTimeout(2000);
  const [brand] = await rows(page, 'brands');
  const { settings } = await app.storage('settings');
  const now = Date.now();
  const brandId = brand.id;
  const ai = { ...settings.providers.ollama, enabled: true, baseUrl: 'http://localhost:11434', model: process.env.MODEL ?? 'qwen3.8:27b', timeoutMs: 180000 };
  await app.setStorage({ settings: { ...settings, providers: { ...settings.providers, ollama: ai } },
    ['researchConfig:' + brandId]: { knowledge:false, calendar:false, performance:false, threads:false, trends:false, search:false, urls:[] } });
  await put(page,'products',['A','B'].map(id => ({id, name:'Kasir '+id, brandId, active:true, weight:1, priority:1, createdAt:now, updatedAt:now})));
  await put(page,'threads', Array.from({length:6},(_,i) => ({
    key:'demo'+i, contactId:'demo'+i, contact:'Contoh '+i, brandId, at:now, productId:i < 3 ? 'A':'B',
    leadStage:i === 0 ? 'won':'new', consentStatus:'unknown', researchConsent:i !== 5,
    messages:[{fromMe:false,text:'RAHASIA-UJI Berapa biaya langganan?'}], automationStatus:'copilot'
  })), 'socialpilot-wa-local');
  await page.reload();
  await main.getByText(/1 .*3 lead berhasil/).waitFor();
  await main.getByText('Tanya harga').first().waitFor();
  const shot = async name => {
    assert.deepEqual(await overflow(page), []);
    if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'/'+name+'.png'});
  };
  await shot('leads');
  await put(page,'posts',['a','b','c','d'].map((id,i) => ({id,brandId:i===3?'other':brandId,productId:i===2?'B':'A',accountId:'demo',platform:'threads',status:'published',publishedAt:now-1000,createdAt:now-2000,text:'Versi '+id,mediaIds:[],source:'manual',engagement:i+2})));
  await page.goto(app.url('analytics'));
  await main.getByText('Bandingkan konversi A/B').click();
  await main.getByLabel('A',{exact:true}).selectOption('a');
  const b = main.getByLabel('B',{exact:true});
  assert.equal(await b.locator('option').count(),2);
  await b.selectOption('b');
  for(const i of [0,1]) {
    await main.getByLabel('Kunjungan').nth(i).fill('100');
    await main.getByLabel('Pembelian').nth(i).fill(String(10+5*i));
  }
  await main.getByRole('button',{name:'Simpan hasil A/B'}).click();
  await page.getByText('Hasil A/B disimpan').waitFor();
  await page.reload();
  await main.getByText('Bandingkan konversi A/B').click();
  await main.getByText(/5.0 poin persentase/).scrollIntoViewIfNeeded();
  await shot('ab');
  await page.goto(app.url('research'));
  await main.getByLabel(/Tema WhatsApp/).check();
  await main.getByLabel('Pantau situs kompetitor').waitFor();
  await shot('research');
  await page.setViewportSize({width:390,height:844});
  await shot('mobile');
  await page.setViewportSize({width:1366,height:768});
  await main.getByRole('button',{name:'Mulai riset'}).click();
  for(let i=0;i<190;i++) {
    if((await rows(page,'topicCandidates')).length || await main.getByRole('alert').count()) break;
    await page.waitForTimeout(1000);
  }
  const sources = await rows(page,'researchSources');
  assert.equal(sources.length,1);
  assert.equal(sources[0].productId,'A');
  assert.ok(!JSON.stringify(sources).includes('RAHASIA-UJI'));
  const topics = await rows(page,'topicCandidates');
  assert.ok(topics.some(t=>t.productId==='A' && t.sourceIds.includes(sources[0].id)), (await main.innerText()).slice(-800));
  console.log('PASS Chrome',app.version,ai.model,topics.length,topics.slice(0,3).map(t=>t.title));
  assert.ok(topics.every(t=> /paket|langganan|bulanan/i.test(t.title)));
  await main.getByText(topics[0].title, {exact:true}).first().evaluate(el=>el.scrollIntoView({block:'center'}));
  await shot('topics');
} catch(e) {
  for(const p of app.context.pages()) if(p.url().includes('dashboard')) console.error((await p.locator('body').innerText()).slice(-800));
  throw e;
} finally { await app.close(); }
