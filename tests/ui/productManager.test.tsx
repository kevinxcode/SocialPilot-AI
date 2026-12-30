import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { ProductManagerPage } from '@/pages/ProductManager';
import { createProduct, listProducts } from '@/services/products/products';
import { createProject, switchProject } from '@/services/projects/projects';
import { db, resetDb } from '@/services/storage/db';

let a: string;
beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  a = (await createProject({ name: 'Laundry A', features: 'Kasir', website: 'https://a.com' })).id;
  await switchProject(a);
});
afterEach(cleanup);
const show = () => render(<ToastProvider><ProductManagerPage /></ToastProvider>);

test('a product from the brand profile is only saved after the user confirms, and stays after reopening', async () => {
  show();
  fireEvent.click(await screen.findByText('Buat produk dari profil brand'));
  const dialog = await screen.findByRole('dialog', { name: 'Produk baru' });
  expect(within(dialog).getByLabelText('Fitur')).toHaveProperty('value', 'Kasir');
  expect(await db.products.count()).toBe(0);
  fireEvent.change(within(dialog).getByLabelText('Harga'), { target: { value: 'Rp99.000 / bulan' } });
  fireEvent.click(within(dialog).getByText('Simpan produk'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  cleanup();
  show();
  expect(await screen.findByText('Rp99.000 / bulan')).toBeTruthy();
  expect(screen.getByText('Harga dan fitur belum diverifikasi')).toBeTruthy();
  expect(await listProducts(a)).toHaveLength(1);
});

test('shows only products of the open project, with the weight simulation', async () => {
  const other = await createProject({ name: 'B' });
  await createProduct(other.id, { name: 'Milik B' });
  for (const [name, weight] of [['Satu', 60], ['Dua', 25], ['Tiga', 15]] as const) await createProduct(a, { name, weight });
  show();
  const table = await screen.findByRole('table');
  expect(within(table).getAllByRole('row').slice(1).map((r) => r.lastElementChild?.textContent)).toEqual(['12', '5', '3']);
  expect(screen.queryByText('Milik B')).toBeNull();
});

test('asks about product knowledge before deleting it', async () => {
  const p = await createProduct(a, { name: 'Satu' });
  await db.knowledge.add({ id: 'k', brandId: a, productId: p.id, title: 't', content: 'c', createdAt: 1 });
  show();
  fireEvent.click(await screen.findByText('Hapus'));
  const dialog = await screen.findByRole('dialog');
  expect((await within(dialog).findByRole('checkbox'))).toHaveProperty('checked', false);
  fireEvent.click(within(dialog).getByText('Hapus produk'));
  await waitFor(async () => expect(await db.products.count()).toBe(0));
  expect(await db.knowledge.count()).toBe(1);
});
