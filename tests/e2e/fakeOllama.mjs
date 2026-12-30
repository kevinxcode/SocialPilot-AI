// Pengganti Ollama untuk uji alur dan pengaman (SIMULASI, bukan AI). Menjawab hanya dari sumber yang dikirim aplikasi.
import { createServer } from 'node:http';

export async function fakeOllama() {
  const state = { mode: 'ok', delay: 700, calls: [], /** fixed answer for content requests */ content: null };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const send = (code, value) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(typeof value === 'string' ? value : JSON.stringify(value)); };
      if (state.mode === 'limit') return send(429, { error: 'rate limit' });
      if (req.url === '/api/tags') return send(200, { models: [{ name: 'uji:1b' }] });
      if (req.url === '/api/show') return send(200, { capabilities: ['completion'] });
      if (state.mode === 'missing' || req.url !== '/api/chat') return send(404, { error: 'model not found' });
      const { messages } = JSON.parse(body);
      const system = messages[0].content;
      state.calls.push(system.slice(0, 200));
      let out = {};
      if (/supervise WhatsApp/.test(system)) out = { role: 'sales', handoff: false };
      else if (/"approved"/.test(system)) out = { approved: true };
      else if (state.content && /variations/.test(body)) out = state.content;
      else {
        const data = (() => { try { return JSON.parse(messages[1].content); } catch { return {}; } })();
        const list = data.knowledge?.sources ?? [];
        const s = list.find((x) => /Rp/.test(x.content)) ?? list[0];
        out = s ? { text: s.content.slice(0, 300), sources: [s.index] } : null;
      }
      if (state.mode === 'hang') return; // tidak pernah menjawab
      setTimeout(() => send(200, `${JSON.stringify({ message: { role: 'assistant', content: JSON.stringify(out) }, done: true, prompt_eval_count: 10, eval_count: 10 })}\n`), state.delay);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://localhost:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
