// Pencatat hasil: setiap langkah menghasilkan ID, status, dan bukti di docs/qa/evidence/e2e-<grup>.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './harness.mjs';

export function suite(group) {
  const results = [];
  return {
    results,
    async test(id, name, run) {
      const t0 = Date.now();
      try {
        const actual = await run();
        const blocked = typeof actual === 'string' && actual.startsWith('BLOCKED');
        results.push({ id, name, status: blocked ? 'BLOCKED' : 'PASS', actual: actual ?? 'sesuai harapan', ms: Date.now() - t0 });
      } catch (e) {
        results.push({ id, name, status: 'FAIL', actual: String(e.message).split('\n').slice(0, 6).join(' | '), ms: Date.now() - t0 });
      }
      const r = results.at(-1);
      console.log(`${r.status} ${id} ${name} (${r.ms}ms)${r.status === 'PASS' && r.actual === 'sesuai harapan' ? '' : ` — ${r.actual}`}`);
    },
    finish(env) {
      const dir = path.join(ROOT, 'docs/qa/evidence');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `e2e-${group}-${process.env.BROWSER === 'chrome' ? 'chrome' : 'chromium'}.json`), JSON.stringify({ group, at: new Date().toISOString(), ...env, results }, null, 1));
      if (results.some((r) => r.status === 'FAIL')) process.exitCode = 1;
    },
  };
}

export function equal(actual, expected, what) {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what}: dapat ${a}, seharusnya ${b}`);
}
export function ok(value, what) {
  if (!value) throw new Error(what);
}
