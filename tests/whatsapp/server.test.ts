import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createWhatsAppServer } from '../../scripts/whatsapp-server';
import { CUCIQU_SEED } from '@/services/storage/db';

test('signed inbound only, deduplication, opt-in, admin override, STOP, isolated admin port', async () => {
  const env = {
    WA_ADMIN_TOKEN: 'a'.repeat(32), WA_VERIFY_TOKEN: 'v'.repeat(16), WA_APP_SECRET: 's'.repeat(16),
    WA_ACCESS_TOKEN: 'b'.repeat(16), WA_PHONE_ID: '123', WA_GRAPH_VERSION: 'v24.0', WA_OLLAMA_MODEL: 'mock',
  };
  const contact = '628123456789';
  const send = vi.fn(async () => Response.json({ messages: [{ id: 'wamid.test' }] }));
  const answers = [{ role: 'service', handoff: false }, { text: 'CuciQu Pro', sources: [0] }, { approved: true }];
  const router = { generate: async () => ({ text: JSON.stringify(answers.shift()), providerId: 'ollama' as const, modelId: 'test' }) };
  const app = createWhatsAppServer(env, ':memory:', { router, send });
  const [local, hook] = await Promise.all([app.admin, app.webhook].map(async (server) => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  }));
  const admin = (command?: object) => fetch(local + '/admin', { headers: { Authorization: 'Bearer ' + env.WA_ADMIN_TOKEN },
    method: command ? 'POST' : 'GET', body: JSON.stringify(command) });
  const inbound = async (id: string, text = 'Nama produk?', phone = '123', secret = env.WA_APP_SECRET) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: phone }, messages: [{ id, from: contact, timestamp: String(Math.floor(Date.now()/1000)), type: 'text', text: { body: text } }],
    } }] }] });
    const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
    const response = await fetch(hook + '/webhook', { method: 'POST', headers: { 'x-hub-signature-256': signature }, body });
    await app.idle();
    return response.status;
  };
  try {
    expect((await fetch(local + '/admin')).status).toBe(403);
    expect((await fetch(hook + '/admin')).status).toBe(404);
    expect(await (await fetch(hook + '/webhook?hub.mode=subscribe&hub.challenge=77&hub.verify_token=' + env.WA_VERIFY_TOKEN)).text()).toBe('77');
    expect(await inbound('1', 'test', '123', 'wrong')).toBe(401);
    await inbound('1', 'test', '999');
    expect((await (await admin()).json()).contacts).toEqual([]);
    expect((await admin({ action: 'enable' })).status).toBe(409);
    expect((await admin({ action: 'sync', brand: { ...CUCIQU_SEED, id: 'a', createdAt: 0, updatedAt: 0 }, knowledge: [] })).ok).toBe(true);
    await inbound('1');
    expect(send).not.toHaveBeenCalled();
    await admin({ action: 'enable' });
    await inbound('2');
    await inbound('2');
    expect(send).toHaveBeenCalledTimes(1);
    await inbound('admin-request', 'ADMIN');
    expect((await (await admin()).json()).contacts[0]).toMatchObject({ admin: true, reason: 'Pelanggan meminta admin' });
    expect((await admin({ action: 'resume', contact })).ok).toBe(true);
    await admin({ action: 'takeover', contact });
    await inbound('3');
    expect((await admin({ action: 'resume', contact })).ok).toBe(true);
    await inbound('4', 'STOP');
    expect((await admin({ action: 'resume', contact })).status).toBe(409);
    await inbound('5');
    expect(send).toHaveBeenCalledTimes(1);
    expect((await (await admin()).json()).contacts[0]).toMatchObject({ admin: true, reason: 'STOP' });
  } finally {
    app.admin.close();
    app.webhook.close();
    app.close();
  }
});
