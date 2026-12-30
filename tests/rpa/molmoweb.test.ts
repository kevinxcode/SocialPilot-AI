import { buildGoal, isSelectorFailure, runMolmoFallback, type MolmoAction, type MolmoDeps, type MolmoExec } from '@/services/publishing/rpa/molmoweb';
import { RpaPublisher, type Driver, type MolmoRunner } from '@/services/publishing/rpa/RpaPublisher';
import { db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { Post } from '@/types/models';

const cfg = { enabled: true, serverUrl: 'http://localhost:8001', maxSteps: 5 };

function fakeDeps(actions: MolmoAction[], url = 'https://www.threads.com/intent/post') {
  const executed: MolmoExec[] = [];
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const deps: MolmoDeps = {
    screenshot: async () => 'data:image/png;base64,AA==',
    url: async () => url,
    exec: async (a) => {
      executed.push(a);
      return { ok: true };
    },
    fetch: (async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      calls.push({ path, body: JSON.parse(String(init?.body ?? '{}')) });
      const body = path === '/step' ? { action: actions.shift() ?? { kind: 'noop' } } : { ok: true };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch,
    sleep: async () => undefined,
  };
  return { deps, executed, calls };
}

test('only selector misses before sending are retryable', () => {
  expect(isSelectorFailure('Could not find the "create post" button (UI changed or not logged in)')).toBe(true);
  expect(isSelectorFailure('Reply composer did not open')).toBe(true);
  expect(isSelectorFailure('Original post could not be verified; reply skipped')).toBe(false);
  expect(isSelectorFailure('Threads login required')).toBe(false);
  expect(isSelectorFailure(undefined)).toBe(false);
});

test('clicks, types the exact post text (not the model text), finishes on answer, resets the session', async () => {
  const f = fakeDeps([
    { kind: 'mouse_click', x: 10, y: 20 },
    { kind: 'type', text: 'something the model made up' },
    { kind: 'mouse_click', x: 30, y: 40 },
    { kind: 'answer', msg: 'done' },
  ]);
  const out = await runMolmoFallback({ kind: 'post', text: 'Halo CuciQu 🧺' }, cfg, f.deps);
  expect(out).toMatchObject({ done: true, steps: 4 });
  expect(f.executed).toEqual([
    { kind: 'click', x: 10, y: 20 },
    { kind: 'type', text: 'Halo CuciQu 🧺' },
    { kind: 'click', x: 30, y: 40 },
  ]);
  expect(f.calls.at(-1)?.path).toBe('/reset');
  expect(f.calls[0].body.goal).toContain('"Halo CuciQu 🧺"');
});

test('stops on navigation, a second type, a disallowed key, or leaving Threads', async () => {
  const nav = fakeDeps([{ kind: 'goto', url: 'https://evil.example' }]);
  expect(await runMolmoFallback({ kind: 'post', text: 'x' }, cfg, nav.deps)).toMatchObject({ done: false, steps: 1 });
  expect(nav.executed).toEqual([]);

  const twice = fakeDeps([{ kind: 'type', text: 'a' }, { kind: 'type', text: 'b' }]);
  expect(await runMolmoFallback({ kind: 'post', text: 'x' }, cfg, twice.deps)).toMatchObject({ done: false });
  expect(twice.executed).toHaveLength(1);

  const key = fakeDeps([{ kind: 'keypress', key: 'Control+a' }]);
  expect(await runMolmoFallback({ kind: 'post', text: 'x' }, cfg, key.deps)).toMatchObject({ done: false });

  const away = fakeDeps([{ kind: 'answer' }], 'https://www.instagram.com/');
  expect(await runMolmoFallback({ kind: 'post', text: 'x' }, cfg, away.deps)).toMatchObject({ done: false, steps: 0 });
});

test('gives up after maxSteps', async () => {
  const f = fakeDeps([]);
  const out = await runMolmoFallback({ kind: 'post', text: 'x' }, { ...cfg, maxSteps: 3 }, f.deps);
  expect(out).toMatchObject({ done: false, steps: 3 });
});

test('server error is reported, not thrown', async () => {
  const f = fakeDeps([]);
  f.deps.fetch = (async () => new Response(JSON.stringify({ error: 'boom' }), { status: 500 })) as typeof fetch;
  const out = await runMolmoFallback({ kind: 'post', text: 'x' }, cfg, f.deps);
  expect(out.done).toBe(false);
  expect(!out.done && out.reason).toContain('boom');
});

test('reply goal mentions reply', () => {
  expect(buildGoal({ kind: 'reply', text: 'ok' })).toMatch(/reply/i);
});

describe('RpaPublisher fallback', () => {
  const post: Post = {
    id: 'p', platform: 'threads', accountId: 'a', text: 'Halo', mediaIds: [], status: 'processing', fingerprint: 'halo',
    source: 'manual', attempts: 0, createdAt: 0, updatedAt: 0,
  };
  function driver(publish: unknown, found: unknown) {
    const sent: string[] = [];
    const d: Driver = {
      open: vi.fn(async () => 1),
      send: vi.fn(async (_t: number, msg: unknown) => {
        const cmd = (msg as { cmd: string }).cmd;
        sent.push(cmd);
        return (cmd === 'preflight' ? { ok: true } : cmd === 'publish' ? publish : found) as never;
      }),
      close: vi.fn(async () => undefined),
    };
    return { d, sent };
  }
  const missed = { status: 'failed', reason: 'Could not find the "create post" button (UI changed or not logged in)' };

  beforeEach(async () => {
    await resetDb();
    await db.accounts.add({ id: 'a', platform: 'threads', name: 'cuciqu.app', profileUrl: 'https://www.threads.com/@cuciqu.app' });
  });

  test('selector miss → MolmoWeb runs → confirmed on the feed → published', async () => {
    const { d } = driver(missed, { found: true, url: 'https://www.threads.com/@cuciqu.app/post/1' });
    const molmo: MolmoRunner = vi.fn(async () => ({ done: true as const, steps: 3, note: 'MolmoWeb fallback finished in 3 step(s)' }));
    const r = await new RpaPublisher('threads', d, 0, molmo).publish(post, [], {});
    expect(molmo).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ status: 'published', url: 'https://www.threads.com/@cuciqu.app/post/1' });
  });

  test('MolmoWeb says done but post not on feed → unknown, never published', async () => {
    const { d } = driver(missed, { found: false });
    const molmo: MolmoRunner = async () => ({ done: true, steps: 2, note: 'x' });
    expect((await new RpaPublisher('threads', d, 0, molmo).publish(post, [], {})).status).toBe('unknown');
  });

  test('MolmoWeb turned off → original failure', async () => {
    const { d } = driver(missed, { found: false });
    const r = await new RpaPublisher('threads', d, 0, async () => undefined).publish(post, [], {});
    expect(r).toEqual(missed);
  });

  describe('always MolmoWeb for comments', () => {
    const reply: Post = { ...post, replyTo: 'https://www.threads.com/@someone/post/ABC', replyTargetText: 'susah cari laundry' };
    function replyDriver(verify: unknown, found: unknown) {
      const sent: string[] = [];
      const d: Driver = {
        open: vi.fn(async () => 1),
        send: vi.fn(async (_t: number, msg: unknown) => {
          const cmd = (msg as { cmd: string }).cmd;
          sent.push(cmd);
          return (cmd === 'preflight' ? { ok: true } : cmd === 'verifyReply' ? verify : cmd === 'findReply' ? found : { status: 'clicked' }) as never;
        }),
        close: vi.fn(async () => undefined),
      };
      return { d, sent };
    }

    test('target verified → MolmoWeb sends → confirmed by findReply; selector reply never runs', async () => {
      const { d, sent } = replyDriver({ ok: true }, { found: true, url: 'https://www.threads.com/@cuciqu.app/post/R' });
      const molmo: MolmoRunner = vi.fn(async () => ({ done: true as const, steps: 4, note: 'ok' }));
      const r = await new RpaPublisher('threads', d, 0, molmo, async () => true).publish(reply, [], {});
      expect(r).toMatchObject({ status: 'published', url: 'https://www.threads.com/@cuciqu.app/post/R' });
      expect(sent).toEqual(['preflight', 'verifyReply', 'findReply']);
    });

    test('target not verified → failed, MolmoWeb never runs', async () => {
      const { d } = replyDriver({ ok: false, reason: 'Original post could not be verified; reply skipped' }, { found: false });
      const molmo: MolmoRunner = vi.fn();
      const r = await new RpaPublisher('threads', d, 0, molmo, async () => true).publish(reply, [], {});
      expect(r).toEqual({ status: 'failed', reason: 'Original post could not be verified; reply skipped' });
      expect(molmo).not.toHaveBeenCalled();
    });

    test('MolmoWeb stopped after taking steps → unknown (checked), never published', async () => {
      const { d } = replyDriver({ ok: true }, { found: false });
      const molmo: MolmoRunner = async () => ({ done: false, steps: 2, reason: 'MolmoWeb: no result' });
      expect((await new RpaPublisher('threads', d, 0, molmo, async () => true).publish(reply, [], {})).status).toBe('unknown');
    });

    test('MolmoWeb broke before its first step (e.g. no screenshot permission) → normal selector reply, MolmoWeb tried once', async () => {
      const { d, sent } = replyDriver({ ok: true }, { found: true });
      const molmo: MolmoRunner = vi.fn(async () => ({ done: false as const, steps: 0, reason: "MolmoWeb: Either the '<all_urls>' or 'activeTab' permission is required." }));
      const r = await new RpaPublisher('threads', d, 0, molmo, async () => true).publish(reply, [], {});
      expect(r.status).toBe('published');
      expect(sent).toEqual(['preflight', 'verifyReply', 'reply', 'findReply']);
      expect(molmo).toHaveBeenCalledOnce();
    });

    test('switched off in Settings → never used, even with "always for comments" still on', async () => {
      await updateSettings({ molmoweb: { enabled: false, alwaysForReplies: true } });
      const { d, sent } = replyDriver({ ok: true }, { found: true });
      d.capture = vi.fn(async () => 'data:,');
      d.url = vi.fn(async () => 'https://www.threads.com/');
      await new RpaPublisher('threads', d, 0).publish(reply, [], {});
      expect(sent).toEqual(['preflight', 'reply', 'findReply']);
      expect(d.capture).not.toHaveBeenCalled();
    });

    test('server unavailable → normal selector reply', async () => {
      const { d, sent } = replyDriver({ ok: true }, { found: true });
      await new RpaPublisher('threads', d, 0, async () => undefined, async () => true).publish(reply, [], {});
      expect(sent).toContain('reply');
    });

    test('mode off → selector reply, no verifyReply', async () => {
      const { d, sent } = replyDriver({ ok: true }, { found: true });
      await new RpaPublisher('threads', d, 0, vi.fn(), async () => false).publish(reply, [], {});
      expect(sent).toEqual(['preflight', 'reply', 'findReply']);
    });
  });

  test('not used for posts with media, dry runs, or safety failures', async () => {
    const molmo: MolmoRunner = vi.fn(async () => ({ done: true as const, steps: 1, note: 'x' }));
    await new RpaPublisher('threads', driver(missed, { found: false }).d, 0, molmo).publish(post, [new Blob(['x'], { type: 'image/png' })], {});
    await new RpaPublisher('threads', driver(missed, { found: false }).d, 0, molmo).publish(post, [], { dryRun: true });
    await new RpaPublisher('threads', driver({ status: 'failed', reason: 'Threads login required' }, { found: false }).d, 0, molmo).publish(post, [], {});
    expect(molmo).not.toHaveBeenCalled();
  });
});
