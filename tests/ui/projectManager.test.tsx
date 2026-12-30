import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ProjectSwitcher } from '@/components/ProjectSwitcher';
import { ToastProvider } from '@/components/ui';
import { BrandKnowledgePage } from '@/pages/BrandKnowledge';
import { ProjectManagerPage } from '@/pages/ProjectManager';
import { saveAccount, SocialAccountsPage } from '@/pages/SocialAccounts';
import { createProject, switchProject } from '@/services/projects/projects';
import { db, resetDb } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import type { Brand } from '@/types/models';

let a: Brand;
let b: Brand;
beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  location.hash = '';
  a = await createProject({ name: 'Laundry A' });
  b = await createProject({ name: 'Sepatu B' });
  await switchProject(a.id);
});
afterEach(cleanup);
const show = (ui: JSX.Element) => render(<ToastProvider>{ui}</ToastProvider>);

test('creates a project from the form and opens it', async () => {
  location.hash = '#/projects?new';
  show(<ProjectManagerPage />);
  const dialog = await screen.findByRole('dialog', { name: 'Project baru' });
  fireEvent.click(within(dialog).getByText('Buat dan buka'));
  expect((await within(dialog).findByRole('alert')).textContent).toBe('Nama wajib diisi');
  fireEvent.change(within(dialog).getByLabelText('Nama usaha / project *'), { target: { value: 'Hotel C' } });
  fireEvent.click(within(dialog).getByText('Buat dan buka'));
  await screen.findByRole('article', { name: 'Hotel C' });
  const c = (await db.brands.where('name').equals('Hotel C').first())!;
  await waitFor(async () => expect((await getSettings()).activeBrandId).toBe(c.id));
});

test('deleting needs the exact project name', async () => {
  show(<ProjectManagerPage />);
  fireEvent.click(within(await screen.findByRole('article', { name: 'Sepatu B' })).getByText('Hapus'));
  const dialog = await screen.findByRole('dialog');
  const button = within(dialog).getByText('Hapus permanen') as HTMLButtonElement;
  const typed = within(dialog).getByLabelText(/Ketik nama project/);
  expect(button.disabled).toBe(true);
  fireEvent.change(typed, { target: { value: 'Sepatu' } });
  expect(button.disabled).toBe(true);
  fireEvent.change(typed, { target: { value: 'Sepatu B' } });
  fireEvent.click(button);
  await waitFor(async () => expect(await db.brands.get(b.id)).toBeUndefined());
  expect(await db.brands.get(a.id)).toBeDefined();
});

test('the switcher opens another project and offers new project and product', async () => {
  const go = vi.fn();
  show(<ProjectSwitcher onNavigate={go} />);
  const select = await screen.findByLabelText('Project aktif');
  await waitFor(() => expect(select).toHaveProperty('value', a.id));
  fireEvent.change(select, { target: { value: b.id } });
  await waitFor(async () => expect((await getSettings()).activeBrandId).toBe(b.id));
  fireEvent.click(screen.getByLabelText('Buat project baru'));
  fireEvent.click(screen.getByLabelText('Tambah produk'));
  expect(go.mock.calls).toEqual([['projects', 'new'], ['products', 'new']]);
});

test('saving an account only touches the posts of its own project', async () => {
  for (const p of [a, b]) await db.posts.add({ id: `post-${p.id}`, brandId: p.id, platform: 'threads', accountId: 'old' } as never);
  const mine = await saveAccount(a.id, 'threads', 'https://www.threads.com/@toko', '');
  const other = await saveAccount(b.id, 'threads', 'https://www.threads.net/@Toko/', '');
  expect(other.id).not.toBe(mine.id);
  expect((await db.accounts.get(mine.id))?.brandId).toBe(a.id);
  expect((await db.posts.get(`post-${a.id}`))?.accountId).toBe(mine.id);
  expect((await db.posts.get(`post-${b.id}`))?.accountId).toBe(other.id);
  show(<SocialAccountsPage />);
  expect((await screen.findByText(/Akun yang sama juga dipakai project: Sepatu B/))).toBeTruthy();
});

test('brand knowledge shows and writes the open project only', async () => {
  await db.knowledge.bulkAdd([a, b].map((p) => ({ id: `k-${p.id}`, brandId: p.id, title: `Milik ${p.name}`, content: 'c', createdAt: 1 })));
  show(<BrandKnowledgePage />);
  expect(await screen.findByText(/Milik Laundry A/)).toBeTruthy();
  expect(screen.queryByText(/Milik Sepatu B/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Judul'), { target: { value: 'Jam buka' } });
  fireEvent.change(screen.getByLabelText('Fakta atau catatan'), { target: { value: '08.00 sampai 20.00' } });
  fireEvent.click(screen.getByText('Tambah'));
  await waitFor(async () => expect(await db.knowledge.where('brandId').equals(a.id).count()).toBe(2));
  fireEvent.change(screen.getByLabelText('Bidang usaha'), { target: { value: 'Laundry' } });
  fireEvent.click(screen.getByText('Simpan profil'));
  await waitFor(async () => expect((await db.brands.get(a.id))?.industry).toBe('Laundry'));
  expect(await db.brands.get(b.id)).toEqual(b);
  expect(await db.knowledge.where('brandId').equals(b.id).count()).toBe(1);
});
