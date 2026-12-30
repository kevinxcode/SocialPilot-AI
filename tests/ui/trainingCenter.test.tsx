import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { TrainingCenterPage } from '@/pages/TrainingCenter';
import { runImport, startImport } from '@/services/knowledge/importJob';
import { approveKnowledge } from '@/services/knowledge/store';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import type { Product } from '@/types/models';

const page = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } });
const sections = (n: number) => Array.from({ length: n }, (_, i) => `<h2>Judul ${i}</h2><p>${i < 2 ? 'harga' : 'fitur'} nomor ${i} ${'kata '.repeat(10)}</p>`).join('');
const permissions = { request: vi.fn(async () => true), contains: vi.fn(async () => true) };
const fetchMock = vi.fn(async (url: string) => (url === 'https://toko.id/' ? page(sections(92)) : new Response('', { status: 404 })));

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  permissions.request.mockReset().mockResolvedValue(true);
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(chrome, { permissions });
  await db.brands.bulkAdd(['A', 'B'].map((id) => ({ ...CUCIQU_SEED, id, name: `Project ${id}`, website: 'https://toko.id', createdAt: 0, updatedAt: 0 })));
  await db.products.add({ id: 'p1', brandId: 'A', name: 'Kasir', priority: 1, active: true } as Product);
  await updateSettings({ activeBrandId: 'A', homeProjectId: 'A' });
});
afterEach(() => vi.unstubAllGlobals());
const show = () => render(<ToastProvider><TrainingCenterPage /></ToastProvider>);

test('reads the project website, selects all 92 and saves them to the chosen product', async () => {
  show();
  fireEvent.click(await screen.findByText('Baca halaman ini'));
  expect(permissions.request).toHaveBeenCalledTimes(1);
  const all = await screen.findByRole('checkbox', { name: 'Pilih semua' });
  expect(await db.knowledge.count()).toBe(0);
  expect(screen.queryAllByRole('checkbox').length).toBeLessThan(110);
  fireEvent.click(all);
  expect(screen.getByText(/Pilih materi untuk disimpan/).textContent).toContain('92/92');
  await waitFor(() => expect(screen.getAllByRole('option', { name: 'Kasir' }).length).toBeGreaterThan(0));
  fireEvent.change(screen.getByLabelText('Produk'), { target: { value: 'p1' } });
  fireEvent.click(screen.getByText('Setujui pilihan'));
  await waitFor(async () => expect(await db.knowledge.count()).toBe(92));
  expect((await db.knowledge.toArray()).every((k) => k.brandId === 'A' && k.productId === 'p1' && k.sourceUrl === 'https://toko.id/')).toBe(true);
});

test('a refused permission is explained and nothing is read', async () => {
  permissions.request.mockResolvedValue(false);
  fetchMock.mockClear();
  show();
  fireEvent.click(await screen.findByText('Baca halaman ini'));
  expect(await screen.findByText(/Izin akses ke website belum diberikan/)).toBeTruthy();
  expect(fetchMock.mock.calls.some(([u]) => u.includes('toko.id'))).toBe(false);
});

test('an interrupted import is offered again', async () => {
  await startImport('A', ['https://toko.id/', 'https://toko.id/2']);
  const stop = new AbortController();
  await runImport('A', { delayMs: 0, signal: stop.signal, onProgress: () => stop.abort() });
  show();
  expect(await screen.findByText('1 dari 2 halaman dibaca')).toBeTruthy();
  fireEvent.click(screen.getByText('Lanjutkan'));
  expect(await screen.findByText('2 dari 2 halaman dibaca')).toBeTruthy();
  expect(await screen.findByText(/kesalahan 404/)).toBeTruthy();
});

test('saved list of 500: filter, select only the results, reject, history', async () => {
  await approveKnowledge('A', Array.from({ length: 500 }, (_, i) => ({ title: `Materi ${i}`, content: i < 60 ? `harga ${i}` : `fitur ${i}` })));
  await approveKnowledge('B', [{ title: 'Rahasia B', content: 'x' }]);
  show();
  fireEvent.click(await screen.findByRole('tab', { name: 'Tersimpan (500)' }));
  const search = await screen.findByLabelText('Cari materi tersimpan');
  expect(screen.getAllByRole('listitem').length).toBeLessThan(60);
  expect(document.querySelectorAll('textarea').length).toBeLessThan(5);
  expect(screen.queryByText('Rahasia B')).toBeNull();
  fireEvent.change(search, { target: { value: 'harga' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua hasil' }));
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.getByRole('checkbox', { name: 'Pilih semua hasil' })).toHaveProperty('indeterminate', true);
  expect(screen.getByText('60 materi dipilih')).toBeTruthy();
  fireEvent.click(screen.getByText('Jangan dipakai'));
  await waitFor(async () => expect(await db.knowledge.filter((k) => k.approvalStatus === 'rejected').count()).toBe(60));

  fireEvent.change(search, { target: { value: 'fitur 77' } });
  fireEvent.click(await screen.findByText('Edit'));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Isi'), { target: { value: 'fitur 77 baru' } });
  fireEvent.click(within(dialog).getByText('Simpan perubahan'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(await screen.findByText('Riwayat'));
  fireEvent.click(await screen.findByText('Pakai lagi versi ini'));
  await waitFor(async () => expect((await db.knowledge.filter((k) => k.title === 'Materi 77').first())?.content).toBe('fitur 77'));
});

test('different prices are listed for the admin', async () => {
  await approveKnowledge('A', [{ title: 'Harga', content: 'Harga Rp99.000 per bulan', sourceType: 'website' }, { title: 'Brosur', content: 'Harga Rp150.000 per bulan', sourceType: 'file' }]);
  show();
  const region = await screen.findByRole('region', { name: 'Harga berbeda' });
  expect(region.textContent).toContain('Rp99.000');
  expect(region.textContent).toContain('Rp150.000');
});
