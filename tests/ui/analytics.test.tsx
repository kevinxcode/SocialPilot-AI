import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { MIN_GROUP, advise, groupPosts, hasCta } from '@/hooks/analytics';
import { AnalyticsPage } from '@/pages/Analytics';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { approvedAdvice } from '@/services/autopilot/reports';
import { updateSettings } from '@/services/storage/settings';
import type { Post } from '@/types/models';

const TZ = 'Asia/Jakarta';
let n = 0;
const post = (over: Partial<Post> = {}): Post => ({
  id: `p${n++}`, platform: 'threads', accountId: 'x', brandId: 'a', text: 'halo', mediaIds: [], status: 'published', publishedAt: Date.now() - 3_600_000,
  fingerprint: `f${n}`, source: 'manual', attempts: 0, createdAt: 0, updatedAt: 0, ...over,
} as Post);
const many = (count: number, over: Partial<Post>) => Array.from({ length: count }, () => post(over));

beforeEach(async () => {
  await chrome.storage.local.clear();
  await resetDb();
  document.documentElement.lang = 'id';
  await db.brands.bulkAdd([{ ...CUCIQU_SEED, id: 'a', name: 'A', createdAt: 0, updatedAt: 0 }, { ...CUCIQU_SEED, id: 'b', name: 'B', createdAt: 0, updatedAt: 0 }]);
  await updateSettings({ activeBrandId: 'a', homeProjectId: 'a' });
});

test('not measured is not zero', () => {
  const g = groupPosts([post({ mediaIds: ['m'] }), post({ engagement: 0 })], 'media', TZ);
  expect(g.find((x) => x.key === '1')).toMatchObject({ published: 1, measured: 0, average: null });
  expect(g.find((x) => x.key === '0')).toMatchObject({ published: 1, measured: 1, average: 0 });
});

test('posts are grouped by local hour, length and call to action', () => {
  const at = Date.parse('2026-01-05T13:30:00Z'); // 20:30 in Jakarta
  expect(groupPosts([post({ publishedAt: at })], 'hour', TZ)[0].label).toBe('18.00–20.59');
  expect(groupPosts([post({ text: 'x'.repeat(149) }), post({ text: 'x'.repeat(300) }), post({ text: 'x'.repeat(301) })], 'length', TZ).map((g) => g.key)).toEqual(['1', '2', '3']);
  expect(hasCta('Daftar sekarang ya')).toBe(true);
  expect(hasCta('Cucian menumpuk saat hujan')).toBe(false);
});

test('no advice below the thresholds', () => {
  const g = (a: number, b: number, ea = 10, eb = 2) => groupPosts([...many(a, { mediaIds: ['m'], engagement: ea }), ...many(b, { engagement: eb })], 'media', TZ);
  expect(advise(g(20, MIN_GROUP - 1), 'media')).toBeNull(); // one group too small
  expect(advise(g(7, 7), 'media')).toBeNull(); // total too small
  expect(advise(g(10, 10, 10, 9), 'media')).toBeNull(); // difference too small
  expect(advise(g(10, 10, 0, 0), 'media')).toBeNull();
  expect(advise(g(8, 7), 'media')).toMatchObject({ sample: 15, best: { key: '1', average: 10 }, worst: { key: '0', average: 2 } });
});

const show = () => render(<ToastProvider><AnalyticsPage /></ToastProvider>);
const tile = (label: string) => within(screen.getAllByText(label)[0].parentElement!);

test('without data the page says so and draws no conclusion', async () => {
  show();
  await screen.findByText('Postingan terbit');
  expect(tile('Postingan terbit').getByText('0')).toBeTruthy();
  expect(tile('Tingkat berhasil').getByText('Belum ada data')).toBeTruthy();
  expect(tile('Interaksi rata-rata').getByText('Belum ada data')).toBeTruthy();
  expect(screen.getByText('Belum ada kesimpulan')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Setujui/ })).toBeNull();
});

test('only the open project counts, and advice reaches the Writer only after approval', async () => {
  await db.posts.bulkAdd([...many(8, { mediaIds: ['m'], engagement: 10 }), ...many(8, { engagement: 2 }), ...many(30, { brandId: 'b', engagement: 99 }), post({ replyTo: 'https://x' })]);
  show();
  await screen.findByText('Coba lebih sering menyertakan gambar.');
  expect(tile('Postingan terbit').getByText('16')).toBeTruthy();
  expect(tile('Balasan terkirim').getByText('1')).toBeTruthy();
  expect(tile('Interaksi rata-rata').getByText('6')).toBeTruthy();
  expect(await approvedAdvice('a', Date.now())).toBeFalsy();

  fireEvent.click(screen.getByRole('button', { name: 'Setujui untuk agen Penulis' }));
  await waitFor(async () => expect(await approvedAdvice('a', Date.now())).toContain('menyertakan gambar'));
  expect(await approvedAdvice('b', Date.now())).toBeFalsy();
  fireEvent.click(await screen.findByRole('button', { name: 'Cabut arahan' }));
  await waitFor(async () => expect(await approvedAdvice('a', Date.now())).toBeFalsy());
});
