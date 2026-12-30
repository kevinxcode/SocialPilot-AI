import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { OllamaProvider } from '../src/services/ai/providers/OllamaProvider';
import { answerWithKnowledge, safeTranscript } from '../src/services/whatsapp/engine';
import type { RouterLike } from '../src/services/content/generate';

// Vite 5 treats node:sqlite as a third-party package during test collection.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const config = z.object({
  WA_ADMIN_TOKEN: z.string().min(32), WA_APP_SECRET: z.string().min(16), WA_VERIFY_TOKEN: z.string().min(16),
  WA_ACCESS_TOKEN: z.string().min(16), WA_PHONE_ID: z.string().regex(/^\d+$/),
  WA_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/), WA_OLLAMA_MODEL: z.string().min(1),
});
const sync = z.object({
  action: z.literal('sync'),
  brand: z.object({
    id: z.string().min(1), name: z.string().trim().min(1), description: z.string(), products: z.string(),
    features: z.string(), pricing: z.string(), prohibitedClaims: z.string(),
    website: z.string(), industry: z.string(), audience: z.string(), voice: z.string(), strategy: z.string(),
    cta: z.string(), createdAt: z.number(), updatedAt: z.number(),
  }),
  knowledge: z.array(z.object({
    id: z.string(), brandId: z.string(), title: z.string(), content: z.string(), createdAt: z.number(),
    productId: z.string().optional(), channel: z.enum(['whatsapp']).optional(), expiresAt: z.number().optional(), sourcePriority: z.number().optional(),
    approvalStatus: z.enum(['approved', 'pending', 'rejected']).optional(),
  })),
  products: z.array(z.object({ id: z.string(), name: z.string().min(1), keywords: z.array(z.string()).optional(), facts: z.string() })).default([]),
  personality: z.string().max(5000).default(''),
  assistantName: z.string().max(60).default(''),
});
const message = z.object({
  id: z.string().min(1), from: z.string().regex(/^\d{5,16}$/), timestamp: z.string().regex(/^\d+$/),
  type: z.string(), text: z.object({ body: z.string() }).optional(),
});
type Contact = {
  contact: string; admin: boolean; at: number; reason?: string; stopped?: boolean;
  messages: { text: string; fromMe: boolean }[];
};
function equal(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 4_194_304) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createWhatsAppServer(env: NodeJS.ProcessEnv, file: string, mock?: { router: RouterLike; send: typeof fetch }) {
  const cfg = config.parse(env);
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS chats (phone TEXT PRIMARY KEY, data TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS account (singleton INTEGER PRIMARY KEY CHECK(singleton=1), brand TEXT NOT NULL)');
  const contacts = new Map<string, Contact>();
  for (const row of db.prepare('SELECT data FROM chats').all()) {
    const c: Contact = JSON.parse(String(row.data));
    contacts.set(c.contact, c);
  }
  const persist = (c: Contact) => {
    c.messages = c.messages.slice(-12);
    db.prepare('INSERT OR REPLACE INTO chats VALUES (?,?)').run(c.contact, JSON.stringify(c));
    contacts.set(c.contact, c);
  };
  let enabled = false;
  let revision = 0;
  /** the answer being written; pause, sync and takeover end it at once */
  let writing: { contact: string; stop: AbortController } | undefined;
  let training: z.infer<typeof sync> | undefined;
  const provider = new OllamaProvider({ baseUrl: 'http://127.0.0.1:11434', enabled: true, timeoutMs: 90000 });
  const router: RouterLike = mock?.router ?? {
    async generate(req) {
      const model = cfg.WA_OLLAMA_MODEL;
      const result = await provider.chat({ ...req, model, signal: AbortSignal.any([AbortSignal.timeout(90000), ...(req.signal ? [req.signal] : [])]) });
      return { text: result.text, providerId: 'ollama', modelId: model };
    },
  };

  const admin = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url !== '/admin' || req.headers.forwarded || req.headers['x-forwarded-for'] ||
        !equal(req.headers.authorization ?? '', 'Bearer ' + cfg.WA_ADMIN_TOKEN)) return res.writeHead(403).end();
    try {
      if (req.method === 'POST') {
        const command = JSON.parse((await body(req)).toString());
        if (command.action === 'sync') {
          const next = sync.parse(command);
          if (next.knowledge.some((k) => k.brandId !== next.brand.id)) return res.writeHead(400).end();
          // A persistent phone inbox must never become context for a different brand.
          db.prepare('INSERT OR IGNORE INTO account VALUES (1,?)').run(next.brand.id);
          if (db.prepare('SELECT brand FROM account').get()?.brand !== next.brand.id) return res.writeHead(409).end();
          enabled = false;
          training = next;
          revision++;
          writing?.stop.abort();
        } else if (command.action === 'enable' || command.action === 'pause') {
          if (command.action === 'enable' && !training) return res.writeHead(409).end();
          enabled = command.action === 'enable';
          revision++;
          writing?.stop.abort();
        } else if (command.action === 'takeover' || command.action === 'resume') {
          const current = contacts.get(command.contact);
          if (!current || current.stopped) return res.writeHead(409).end();
          const admin = command.action === 'takeover';
          if (writing?.contact === command.contact) writing?.stop.abort();
          persist({ ...current, admin, reason: admin ? 'Diambil alih admin' : undefined });
        } else return res.writeHead(400).end();
      } else if (req.method !== 'GET') return res.writeHead(405).end();
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ enabled, brandId: training?.brand.id, contacts: [...contacts.values()].sort((a,b) => b.at - a.at) }));
    } catch { res.writeHead(400).end(); }
  });

  const escalate = (c: Contact, reason: string) => persist({ ...c, admin: true, reason });
  const lastProduct = new Map<string, string>();
  let queue = Promise.resolve();
  async function respond(c: Contact, version: number, at: number) {
    const valid = () => enabled && revision === version && contacts.get(c.contact) === c && !c.admin;
    if (!valid() || !training) return;
    const { brand, knowledge, products, personality, assistantName } = training;
    const stop = new AbortController();
    writing = { contact: c.contact, stop };
    try {
      const result = await answerWithKnowledge(brand, knowledge, c.messages, router, {
        products, personality, assistantName, fast: true, signal: stop.signal, lastProductId: lastProduct.get(c.contact),
      });
      if (result.decision?.productId) lastProduct.set(c.contact, result.decision.productId);
      if (!valid()) return;
      if (result.handoff || !result.text) return escalate(c, result.reason);
      if (Date.now() - at > 15 * 60_000) return escalate(c, 'Pesan terlalu lama');
      const reply = result.text + '\n\n_Asisten AI · Ketik ADMIN untuk berbicara dengan tim kami._';
      const response = await (mock?.send ?? fetch)('https://graph.facebook.com/' + cfg.WA_GRAPH_VERSION + '/' + cfg.WA_PHONE_ID + '/messages', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { Authorization: 'Bearer ' + cfg.WA_ACCESS_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: c.contact, type: 'text', text: { body: reply } }),
      });
      if (!response.ok || !(await response.json()).messages?.[0]?.id) throw new Error('Unconfirmed');
      const latest = contacts.get(c.contact)!;
      // A new inbound message can arrive while Meta processes this send. Keep it last
      // and retain its object identity so the queued response can still run.
      const position = latest === c ? latest.messages.length : latest.messages.lastIndexOf(c.messages[c.messages.length - 1]) + 1;
      latest.messages.splice(position, 0, { text: reply, fromMe: true });
      persist(latest);
    } catch {
      if (valid()) escalate(c, 'Pengiriman belum terkonfirmasi. Periksa WhatsApp sebelum membalas.');
    } finally {
      if (writing?.stop === stop) writing = undefined;
    }
  }
  function receive(m: z.infer<typeof message>) {
    const previous = contacts.get(m.from);
    const text = m.type === 'text' ? m.text?.body ?? '' : '';
    const at = Number(m.timestamp) * 1000;
    const c: Contact = { admin: false, ...previous, contact: m.from, at: Date.now(),
      messages: [...(previous?.messages ?? []), { text: safeTranscript(text) || '[media]', fromMe: false }] };
    if (/\b(stop|berhenti|unsubscribe|jangan hubungi)\b/i.test(text)) {
      c.stopped = true;
      c.admin = true;
      c.reason = 'STOP';
    } else if (!c.stopped && /^(admin|human|operator|agen manusia)[.! ]*$/i.test(text.trim())) {
      c.admin = true;
      c.reason = 'Pelanggan meminta admin';
    } else if (c.stopped && /^start$/i.test(text.trim())) {
      c.stopped = false;
      c.reason = 'START · Perlu persetujuan admin';
    } else if (!c.admin && (!text.trim() || text.length > 1500 || safeTranscript(text) === '[sensitif]' ||
        at > Date.now() + 60_000 || Date.now() - at > 15 * 60_000)) {
      c.admin = true;
      c.reason = 'Pesan sensitif, kedaluwarsa, atau bukan teks';
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('INSERT OR IGNORE INTO seen VALUES (?)').run(m.id).changes) {
        db.exec('ROLLBACK');
        return;
      }
      persist(c);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    if (enabled && !c.admin) {
      const version = revision;
      queue = queue.then(() => respond(c, version, at)).catch(() => { enabled = false; });
    }
  }
  const webhook = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/webhook') return res.writeHead(404).end();
      if (req.method === 'GET') {
        const q = url.searchParams;
        if (q.get('hub.mode') !== 'subscribe' || !equal(q.get('hub.verify_token') ?? '', cfg.WA_VERIFY_TOKEN) ||
            !q.get('hub.challenge')) return res.writeHead(403).end();
        res.setHeader('Content-Type', 'text/plain');
        return res.end(q.get('hub.challenge'));
      }
      if (req.method !== 'POST') return res.writeHead(405).end();
      const raw = await body(req);
      const signature = 'sha256=' + createHmac('sha256', cfg.WA_APP_SECRET).update(raw).digest('hex');
      if (!equal(String(req.headers['x-hub-signature-256'] ?? ''), signature)) return res.writeHead(401).end();
      const payload = JSON.parse(raw.toString());
      if (payload.object === 'whatsapp_business_account') {
        for (const entry of payload.entry ?? []) for (const change of entry.changes ?? []) {
          if (change.field !== 'messages' || change.value?.metadata?.phone_number_id !== cfg.WA_PHONE_ID) continue;
          for (const item of change.value.messages ?? []) {
            const parsed = message.safeParse(item);
            if (parsed.success) receive(parsed.data);
          }
        }
      }
      res.end('OK');
    } catch { res.writeHead(400).end(); }
  });
  return { admin, webhook, idle: () => queue, close: () => db.close() };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  mkdirSync('.wa-data', { recursive: true, mode: 0o700 });
  const phone = config.shape.WA_PHONE_ID.parse(process.env.WA_PHONE_ID);
  const server = createWhatsAppServer(process.env, '.wa-data/' + phone + '.sqlite');
  server.admin.listen(8787, '127.0.0.1');
  server.webhook.listen(8788, '127.0.0.1');
  process.stdout.write('WhatsApp paused. Admin 127.0.0.1:8787, webhook 127.0.0.1:8788\n');
}
