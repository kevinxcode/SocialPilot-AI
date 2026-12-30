import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { LOW_TOPICS, buildNotices, type NoticeInput } from '@/hooks/useNotifications';
import { NotificationsPage } from '@/pages/Notifications';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import type { BrandKnowledge, Post, Product } from '@/types/models';

const now = Date.now();
const failed = (id: string, brandId: string, error: string) =>
  ({ id, brandId, platform: 'threads', accountId: 'x', text: 't', mediaIds: [], status: 'failed', error, fingerprint: id, source: 'manual', createdAt: now, updatedAt: now }) as unknown as Post;
const product = (over: Partial<Product>) => ({ id: 'p', brandId: 'a', name: 'Kasir', type: 'saas', active: true, pricing: 'Rp99.000', createdAt: 0, updatedAt: 1, ...over }) as Product;
const knowledge = (id: string, content: string, over: Partial<BrandKnowledge> = {}) => ({ id, brandId: 'a', title: id, content, createdAt: 1, ...over }) as BrandKnowledge;

beforeEach(async () => {
  await chrome.storage.local.clear();
  await resetDb();
  document.documentElement.lang = 'id';
  await db.brands.bulkAdd([{ ...CUCIQU_SEED, id: 'a', name: 'A', createdAt: 0, updatedAt: 0 }, { ...CUCIQU_SEED, id: 'b', name: 'B', createdAt: 0, updatedAt: 0 }]);
  await updateSettings({ activeBrandId: 'a', homeProjectId: 'a' });
});

test('every notice comes from a real row; nothing wrong = no notice', async () => {
  const settings = await getSettings('a');
  const empty: NoticeInput = { now, settings, posts: [], runs: [], knowledge: [], products: [], topics: [], accounts: [], groups: [], providers: [] };
  expect(buildNotices(empty)).toEqual([]);
  const ids = (over: Partial<NoticeInput>) => buildNotices({ ...empty, ...over }).map((n) => n.id.split(':')[0]);
  expect(ids({ posts: [failed('1', 'a', 'E'), failed('2', 'a', 'E')] })).toEqual(['posts']); // same cause = one notice
  expect(ids({ products: [product({})] })).toEqual(['prices']);
  expect(ids({ products: [product({ verifiedAt: now })] })).toEqual([]);
  expect(ids({ products: [product({ pricing: '' })] })).toEqual([]);
  expect(ids({ knowledge: [knowledge('k', 'x', { expiresAt: now - 1 })] })).toEqual(['knowledge']);
  expect(ids({ whatsapp: { needsAdmin: 2, newLeads: 1 } })).toEqual(['wa-admin', 'wa-leads']);
  const on = { ...settings, autopilot: { ...settings.autopilot, enabled: true, paused: false }, strategy: { ...settings.strategy, researchFirst: true } };
  expect(LOW_TOPICS).toBeGreaterThan(0);
  expect(ids({ settings: on })).toEqual(['topics']);
});

test('different prices for the same thing are reported with their sources', async () => {
  await db.knowledge.bulkAdd([knowledge('Situs', 'Paket Pro Rp99.000 per bulan', { sourceType: 'website' }), knowledge('Brosur', 'Paket Pro Rp150.000 per bulan', { sourceType: 'file' })]);
  render(<ToastProvider><NotificationsPage navigate={() => {}} /></ToastProvider>);
  await screen.findByText(/Harga berbeda.*(99\.000.*150\.000|150\.000.*99\.000)/);
  expect(screen.getByText(/Situs.*Brosur|Brosur.*Situs/)).toBeTruthy();
});

test('dismissing is remembered per project and can be undone', async () => {
  await db.posts.bulkAdd([failed('1', 'a', 'galat a'), failed('2', 'b', 'galat b')]);
  const view = render(<ToastProvider><NotificationsPage navigate={() => {}} /></ToastProvider>);
  await screen.findByText('galat a');
  expect(screen.queryByText('galat b')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Sembunyikan: / }));
  await screen.findByText('Tidak ada yang perlu ditangani');
  view.unmount();

  render(<ToastProvider><NotificationsPage navigate={() => {}} /></ToastProvider>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Disembunyikan (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tampilkan lagi' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Perlu perhatian (1)' })).toBeTruthy());
  expect(await db.posts.count()).toBe(2);
});
