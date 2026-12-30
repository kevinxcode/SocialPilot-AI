import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { CalendarPage } from '@/pages/Calendar';
import { db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { Post } from '@/types/models';

test('failed posts: only the shown month, by reason, and uncertain ones stay out of "select all"', async () => {
  await resetDb();
  await chrome.storage.local.clear();
  document.documentElement.lang = 'id';
  const brand = (await db.brands.toCollection().first()) ?? { id: 'b', name: 'B' };
  await db.brands.put(brand as never);
  await updateSettings({ homeProjectId: brand.id, activeBrandId: brand.id });
  const now = Date.now();
  const post = (id: string, error: string, at = now) => ({ id, platform: 'threads', accountId: 'a', brandId: brand.id, text: `teks ${id}`, mediaIds: [], status: 'failed', source: 'manual', fingerprint: id, attempts: 3, error, createdAt: 1, updatedAt: 1, scheduledAt: at }) as Post;
  await db.posts.bulkAdd([
    post('a', 'Threads login required'), post('b', 'Threads login required'),
    post('c', 'Not found after several checks. Check the thread before posting again.'),
    post('lama', 'Threads login required', now - 90 * 86_400_000),
  ]);
  render(<ToastProvider><CalendarPage /></ToastProvider>);

  await screen.findByText('Akun belum masuk (2)');
  screen.getByText('Mungkin sudah terbit (1)');
  screen.getByText(/1 postingan gagal lainnya di luar tanggal/);
  fireEvent.click(screen.getByLabelText('Pilih semua postingan gagal'));
  fireEvent.click(await screen.findByRole('button', { name: /Coba lagi 2/ }));
  await waitFor(async () => expect((await db.posts.get('b'))!.status).toBe('scheduled'));
  expect((await db.posts.get('c'))!.status).toBe('failed');
  expect((await db.posts.get('lama'))!.status).toBe('failed');
});
