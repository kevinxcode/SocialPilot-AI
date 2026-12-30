// Screenshots for README.md, in English with a made-up business (temporary profile, no real accounts, customers or posts).
//   npm run build && node tests/e2e/readme-shots.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fakeOllama } from './fakeOllama.mjs';
import { launch, overflow, put, ROOT, rows } from './harness.mjs';

const OUT = path.join(ROOT, 'docs/screenshots');
const SHOTS = ['dashboard', 'studio', 'calendar', 'scheduled', 'research', 'automation', 'whatsapp', 'wa-leads', 'training', 'products', 'analytics', 'agents'];
mkdirSync(OUT, { recursive: true });

const app = await launch({ grant: true });
const fake = await fakeOllama(); // sample texts, not real AI output
fake.state.content = { variations: [
  ['The number behind every cup', 'Do you know what one latte really costs you?', 'Beans, milk, cup and lid add up faster than you think. Pick your best seller and write down the cost of each part. Ten minutes, one drink.', '#coffeeshop'],
  ['Busy is not the same as profitable', 'A full shop can still lose money on its favourite drink.', 'Compare what a cup costs with what you charge. If the gap is small, start with the portion size before you touch the price.', '#smallbusiness'],
  ['One drink, ten minutes', 'Try this before you open tomorrow.', 'List every ingredient of one drink and its price. Which one surprised you most?', '#cafeowner'],
].map(([title, hook, body, tag]) => ({ title, hook, body, cta: '', hashtags: [tag], caption: `${hook}\n\n${body}`, suggestedTime: '10:30', imagePrompt: 'A barista writing notes next to a latte' })) };
try {
  await app.setStorage({ cloudGateSkipped: true });
  const page = await app.open('dashboard');
  await page.locator('main').waitFor();
  await page.waitForTimeout(1500);
  const now = Date.now(), H = 36e5, D = 24 * H;
  const at = (days, hour, minute = 0) => { const d = new Date(now + days * D); d.setHours(hour, minute, 0, 0); return d.getTime(); };
  const [b] = await rows(page, 'brands');
  const brandId = b.id;
  const shop = { ...b, website: 'https://example.com', affiliateUrl: '', logo: undefined, industry: 'Coffee shop software', language: 'en', description: 'Point of sale and stock app for small coffee shops.', products: '', features: '', pricing: '', audience: 'Owners of 1 to 5 coffee shops', voice: 'Friendly and practical', strategy: '', cta: 'Try it free', competitors: '' };
  await put(page, 'brands', [{ ...shop, name: 'Bean Counter' }, { ...shop, id: 'demo-2', name: 'Studio Fern', industry: 'Plant shop', description: 'Online shop for indoor plants.', createdAt: now }]);
  const product = (id, name, pricing, features, priority) => ({ id, brandId, name, type: 'saas', active: true, category: 'Coffee shop', summary: features, description: features, website: 'https://example.com', pricing, features, trial: '14 days free', keywords: [], priority, weight: priority === 1 ? 60 : 40, verifiedAt: now, createdAt: now - 30 * D, updatedAt: now });
  await put(page, 'products', [
    product('p1', 'Bean Counter POS', '$19 per shop per month', 'Orders, recipes, stock alerts, daily sales report', 1),
    product('p2', 'Bean Counter Loyalty', '$9 per shop per month', 'Stamp cards, birthday rewards, member list', 2),
  ]);
  await put(page, 'accounts', [
    { id: 'a1', brandId, platform: 'threads', name: 'beancounter.demo', profileUrl: 'https://www.threads.com/@beancounter.demo', enabled: true, connected: true },
    { id: 'a2', brandId, platform: 'facebook', name: 'Bean Counter Demo', profileUrl: 'https://www.facebook.com/beancounter.demo', enabled: true, connected: true },
  ]);
  const texts = [
    'Your best-selling drink is not always your most profitable one. Check the recipe cost before you run a promo.',
    'Ran out of oat milk at 9 am again? A stock alert the evening before saves the whole morning.',
    'Three numbers worth checking every night: cups sold, waste, and average order value.',
    'A quiet Tuesday is a good day to test one new drink. Offer it to ten regulars and write down what they say.',
    'Closing the till should take 5 minutes, not 40. What slows yours down?',
    'Small shops win on memory. Greeting a regular by name costs nothing and brings them back.',
    'Before you raise prices, look at portion sizes. A few grams per cup add up over a month.',
  ];
  // The duplicate guard cancels waiting posts whose text was used before, so every text is different.
  const next = [
    'New on the menu? Write the recipe down on day one, so every barista makes the same cup.',
    'Your regulars notice when the milk changes. Tell them before they taste it.',
    'A short queue sells more than a long menu. Which three drinks could you drop?',
    'Count the pastries you throw away this week. That number pays for a better order plan.',
    'Friday tip: check stock on Thursday evening, not on Friday at 8 am.',
    'Loyal guests come back for the welcome, not only for the tenth free coffee.',
    'One price board, one till, one recipe book. Fewer places to forget an update.',
    'How do you train a new barista? Start with the two drinks that sell most.',
    'Rainy day, slow shop? Good moment to clean the grinder and review last week.',
    'What was your best hour yesterday? Plan your staff around it.',
  ];
  const openers = ['', 'Monday thought: ', 'Quick one: ', 'From the counter: '];
  const post = (id, i, status, extra) => ({ id, brandId, productId: i % 3 ? 'p1' : 'p2', platform: i % 2 ? 'facebook' : 'threads', accountId: i % 2 ? 'a2' : 'a1', text: status === 'published' ? openers[Math.floor(i / texts.length)] + texts[i % texts.length] : next[i % next.length], mediaIds: [], status, fingerprint: id, source: i % 3 ? 'autopilot' : 'manual', contentType: ['tips', 'educational', 'pain-point'][i % 3], attempts: status === 'published' ? 1 : 0, createdAt: now - 20 * D, updatedAt: now, ...extra });
  await put(page, 'posts', [
    ...Array.from({ length: 22 }, (_, i) => { const t = at(-1 - Math.floor(i / 2), i % 2 ? 16 : 10, 30); return post(`pub${i}`, i, 'published', { scheduledAt: t, publishedAt: t, engagement: i % 2 ? undefined : 12 + ((i * 17) % 60), engagementAt: now }); }),
    ...Array.from({ length: 10 }, (_, i) => post(`next${i}`, i, 'scheduled', { source: 'manual', scheduledAt: at(1 + Math.floor(i / 2), i % 2 ? 16 : 10, 30) })),
    post('draft1', 5, 'draft', { text: 'Draft: how to choose a second supplier' }), post('draft2', 6, 'draft', { text: 'Draft: opening checklist for weekends' }),
  ]);
  await put(page, 'queue', Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, kind: 'post', brandId, platform: i % 2 ? 'facebook' : 'threads', postId: `next${i}`, runAt: at(1 + Math.floor(i / 2), i % 2 ? 16 : 10, 30) })));
  const know = (id, title, content, sourceType, extra = {}) => ({ id, brandId, title, content, sourceType, approvalStatus: 'approved', version: 1, sourcePriority: 3, language: 'en', createdAt: now - 5 * D, updatedAt: now - D, verifiedAt: now - D, ...extra });
  await put(page, 'knowledge', [
    know('k1', 'Pricing', 'Bean Counter POS costs $19 per shop per month. Loyalty costs $9 per shop per month.', 'website', { sourceUrl: 'https://example.com/pricing', category: 'Pricing' }),
    know('k2', 'Can I use it in several shops?', 'Yes. One account shows all shops, and each shop has its own stock.', 'faq', { category: 'FAQ' }),
    know('k3', 'Stock alerts', 'Set a minimum per ingredient. The app warns you the evening before it runs out.', 'file', { category: 'Features' }),
    know('k4', 'Trial length', 'The free trial is 14 days, not 7.', 'correction', { sourcePriority: 1 }),
    know('k5', 'Opening hours of support', 'Monday to Friday, 9:00 to 17:00.', 'manual', { approvalStatus: 'pending' }),
  ]);
  await put(page, 'researchSources', [
    { id: 'r1', brandId, kind: 'faq', title: 'Question from training: several shops', excerpt: 'Can I use it in several shops?', fetchedAt: now - 2 * H },
    { id: 'r2', brandId, kind: 'performance', title: 'Best post of the last 30 days', excerpt: texts[0], fetchedAt: now - 2 * H },
  ]);
  const topic = (id, title, problem, score, status, f) => ({ id, brandId, productId: 'p1', title, problem, audience: 'Owners of small coffee shops', reason: 'Customers ask about it and an earlier post on this did well.', angle: 'One practical step they can do today', platforms: ['threads', 'facebook'], sourceIds: ['r1', 'r2'], confidence: 0.8, factors: { audience: f, pain: f - 4, useful: f + 5, engagement: f - 9, freshness: 80, brand: 85, commercial: 60 }, penalties: [], score, status, origin: 'live', createdAt: now - H, expiresAt: now + 7 * D });
  await put(page, 'topicCandidates', [
    topic('t1', 'The real cost of one latte', 'Owners set prices without knowing the cost per cup', 86, 'approved', 88),
    topic('t2', 'Stop running out of milk at rush hour', 'Stock is only checked in the morning', 81, 'new', 82),
    topic('t3', 'Close the till in five minutes', 'Closing takes too long after a busy day', 74, 'new', 75),
  ]);
  const run = (id, agent, note, ago, status = 'completed') => ({ id, brandId, agent, status, note, modelId: 'qwen3.8:27b', at: now - ago * H, ms: 4200, inTokens: 900, outTokens: 160, costUsd: 0 });
  await put(page, 'agentRuns', [run('g1', 'writer', 'Draft about stock alerts accepted', 1), run('g2', 'editor', 'Rejected: price not found in the knowledge base', 2, 'rejected'), run('g3', 'researcher', 'Three topics scored', 3), run('g4', 'wa-sales', 'Answered a pricing question', 4)]);
  await put(page, 'logs', ['Published to Threads and seen on the feed', 'Scheduled 2 posts for tomorrow', 'Research finished: 3 topics'].map((message, i) => ({ id: `l${i}`, brandId, at: now - i * H, level: 'info', scope: 'autopilot', message })));

  // Customers: numbers from the range reserved for fiction.
  await page.evaluate(() => { location.hash = '#/whatsapp'; });
  await page.waitForTimeout(1500);
  const chat = (n, name, leadStage, messages, extra = {}) => ({ key: JSON.stringify([brandId, `1202555010${n}@c.us`]), brandId, contact: name, contactId: `1202555010${n}@c.us`, conversationId: `c${n}`, at: now - n * 0.4 * H, messages, admin: false, note: '', stage: leadStage === 'won' ? 'won' : leadStage === 'new' ? 'new' : 'interested', leadStage, automationStatus: 'copilot', consentStatus: 'unknown', whatsappAccountId: 'Demo line', ...extra });
  const us = (text) => ({ text, fromMe: true }), them = (text) => ({ text, fromMe: false });
  await put(page, 'threads', [
    chat(1, '+1 202-555-0101', 'interested', [them('Hi! Can I use this in 3 shops?'), us('Yes. One account shows all your shops, and each shop keeps its own stock.'), them('Great, and how much is it?'), us('$19 per shop per month, with a 14-day free trial.'), them('Perfect, I will try it this week')]),
    chat(2, '+1 202-555-0102', 'trial', [them('How do I set a stock alert?')]),
    chat(3, '+1 202-555-0103', 'new', [them('Do you have a loyalty card?')]),
    chat(4, '+1 202-555-0104', 'negotiation', [them('I would like to talk to a person')], { admin: true, automationStatus: 'admin', reason: 'The customer asked for a person.' }),
    chat(5, '+1 202-555-0105', 'won', [them('We are live in both shops, thanks!')]),
  ], 'socialpilot-wa-local');

  const { settings } = await app.storage('settings');
  await app.setStorage({ settings: { ...settings, language: 'en', routerMode: 'offline', providers: { ...settings.providers, ollama: { ...settings.providers.ollama, enabled: true, baseUrl: fake.url, model: 'uji:1b' } }, theme: process.env.THEME ?? 'light', homeProjectId: brandId, activeBrandId: brandId, whatsapp: { accountId: 'Demo line', answerPending: false, maxReplies: 15, maxMinutes: 60 }, autopilot: { ...settings.autopilot, language: 'en' } } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.waitForTimeout(1500);
  for (const name of SHOTS) {
    await page.evaluate((h) => { location.hash = h; }, `#/${name}`);
    await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(700);
    if (name === 'whatsapp') { await page.getByText('+1 202-555-0101').first().click(); await page.waitForTimeout(400); }
    if (name === 'studio') await page.locator('main textarea').first().fill('Why small coffee shops should know the cost of every cup').catch(() => undefined);
    if (name === 'studio') {
      await page.getByRole('button', { name: 'Generate 3 variations' }).click();
      await page.getByRole('button', { name: 'Regenerate' }).waitFor({ timeout: 20_000 });
      await page.evaluate(() => { document.activeElement?.blur(); for (const el of [document.scrollingElement, ...document.querySelectorAll('*')]) el.scrollTop = 0; });
      await page.waitForTimeout(400);
    }
    if (name === 'training') { await page.getByText(/^Saved \(/).click(); await page.waitForTimeout(400); }
    if (name === 'research') { await page.getByText('Stop running out of milk at rush hour').first().evaluate((el) => el.scrollIntoView({ block: 'start' })); await page.waitForTimeout(300); }
    const wide = await overflow(page);
    if (wide.length) console.log('overflow', name, wide[0]);
    await page.screenshot({ path: path.join(process.env.OUT ?? OUT, `${name}.png`) });
  }
  console.log('saved', SHOTS.length, 'screenshots; errors:', [...new Set(app.errors)].slice(0, 5));
} finally { fake.close(); await app.close(); }
