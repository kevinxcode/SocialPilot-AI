// Real Ollama model, made-up button lists. Run: HEAL_LIVE=1 npx vitest run tests/live/heal.live.test.ts
import type { HealPlatform, HealStep } from '@/services/publishing/rpa/heal';
import { askLocator } from '@/services/publishing/rpa/healAsk';
import { db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';

const CASES: [HealStep, string[], string | null, HealPlatform?][] = [
  ['postButton', ['Pratinjau', 'cuciqu.app', 'Bagikan sekarang'], 'Bagikan sekarang'],
  ['postButton', ['Terbitkan', 'Pratinjau'], 'Terbitkan'],
  ['postButton', ['Publish', 'Preview', 'Help'], 'Publish'],
  ['postButton', ['Pratinjau', 'Bantuan'], null],
  ['postButton', ['Preview', 'Translate'], null],
  ['postButton', ['Ubah akun', 'cuciqu.app'], null],
  ['replySend', ['Kirim tanggapan', 'Pratinjau'], 'Kirim tanggapan'],
  ['replySend', ['Tanggapi', 'Pratinjau'], null], // could also mean "open the reply window": refusing is right
  ['replySend', ['Pratinjau', 'cuciqu.app'], null],
  ['composerOpen', ['Beranda', 'Tulis sesuatu', 'Cari', 'Arsip'], 'Tulis sesuatu'],
  ['composerOpen', ['Compose', 'Archive', 'Saved'], 'Compose'],
  ['composerOpen', ['Arsip', 'Lanjutkan dengan Instagram'], null],
  ['replyButton', ['Suka', 'Tanggapi', 'Statistik'], 'Tanggapi'],
  ['replyButton', ['Suka', 'Statistik', 'Salin tautan'], null],
  ['replyExpand', ['Perbesar', 'Statistik'], 'Perbesar'],
  ['replyExpand', ['Statistik', 'Salin tautan'], null],
  ['composerOpen', ['Bagikan pendapat Anda...', 'Kelola', 'Urutkan'], 'Bagikan pendapat Anda...', 'fbgroup'],
  ['composerOpen', ['Ada yang ingin Anda bahas?', 'Kelola', 'Urutkan'], 'Ada yang ingin Anda bahas?', 'fbgroup'],
  ['composerOpen', ['Kelola', 'Urutkan', 'Salin tautan'], null, 'fbgroup'],
  ['postButton', ['Terbitkan', 'Pratinjau'], 'Terbitkan', 'fbgroup'],
  ['postButton', ['Pratinjau', 'Aa'], null, 'fbgroup'],
];
describe.runIf(process.env.HEAL_LIVE)('real model', () => {
  test.each(CASES)('%s in %j → %s', async (step, names, want, platform = 'threads') => {
    if (process.env.MODEL) await updateSettings({ selfHeal: { model: process.env.MODEL } });
    await resetDb();
    const id = await askLocator(platform, step, names.map((name, i) => ({ id: i, role: 'button', name })));
    // An unreachable model also answers "none": the log must show a real answer.
    expect((await db.logs.toArray()).map((l) => l.message).join()).toMatch(/chose|no matching element/);
    expect(names[id] ?? null).toBe(want);
  }, 70_000);
});
