import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { OnboardingPage } from '@/pages/Onboarding';
import { saveAccount } from '@/pages/SocialAccounts';
import { createProject, switchProject } from '@/services/projects/projects';
import { db, resetDb } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';

const chat = vi.hoisted(() => vi.fn());
vi.mock('@/services/whatsapp/answer', () => ({ answerChat: chat }));

let id: string;
beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  id = (await createProject({ name: 'Laundry A' })).id;
  await switchProject(id);
  chat.mockReset();
});
afterEach(cleanup);
window.scrollTo = () => undefined;
const show = () => render(<ToastProvider><OnboardingPage /></ToastProvider>);
const stored = async () => (await chrome.storage.local.get('onboarding')).onboarding;

test('every step can be skipped and progress survives closing the page', async () => {
  show();
  fireEvent.click(await screen.findByText('Lewati'));
  fireEvent.click(await screen.findByText('Lewati'));
  await screen.findByRole('heading', { name: 'Latih AI' });
  await waitFor(async () => expect(await stored()).toEqual({ step: 'training', status: { project: 'skipped', product: 'skipped' } }));
  cleanup();
  show();
  expect(await screen.findByText('Langkah 3 dari 8', { exact: false })).toBeTruthy();
  for (let i = 0; i < 5; i++) fireEvent.click(await screen.findByText('Lewati'));
  fireEvent.click(await screen.findByText('Selesai tanpa mengaktifkan'));
  expect(await screen.findByText('Panduan selesai')).toBeTruthy();
  expect((await getSettings(id)).autopilot.enabled).toBe(false);
});

test('saves project and product on the way', async () => {
  show();
  fireEvent.change(await screen.findByLabelText('Bidang usaha'), { target: { value: 'Laundry' } });
  fireEvent.click(screen.getByText('Simpan dan lanjut'));
  await screen.findByRole('heading', { name: 'Produk' });
  fireEvent.change(await screen.findByLabelText('Nama produk *'), { target: { value: 'Kasir' } });
  fireEvent.click(screen.getByText('Simpan dan lanjut'));
  await screen.findByRole('heading', { name: 'Latih AI' });
  expect((await db.brands.get(id))?.industry).toBe('Laundry');
  expect(await db.products.toArray()).toEqual([expect.objectContaining({ brandId: id, name: 'Kasir' })]);
});

test('the AI is only called on click', async () => {
  await chrome.storage.local.set({ onboarding: { step: 'test', status: {} } });
  chat.mockResolvedValue({ text: 'Bisa, Kak.', role: 'sales', handoff: false, reason: '', sources: ['Fitur'] });
  show();
  const button = await screen.findByText('Lihat jawaban AI');
  expect(chat).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText('Bisa, Kak.')).toBeTruthy();
  expect(chat.mock.calls[0][0]).toBe(id);
});

test('autopilot needs an account and an explicit confirmation', async () => {
  await chrome.storage.local.set({ onboarding: { step: 'automation', status: {} } });
  show();
  expect(((await screen.findByRole('button', { name: 'Aktifkan Autopilot' })) as HTMLButtonElement).disabled).toBe(true);
  await saveAccount(id, 'threads', 'https://www.threads.com/@toko', '');
  await waitFor(() => expect((screen.getByRole('button', { name: 'Aktifkan Autopilot' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Aktifkan Autopilot' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Batal'));
  expect((await getSettings(id)).autopilot.enabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Aktifkan Autopilot' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Ya, aktifkan'));
  await waitFor(async () => expect((await getSettings(id)).autopilot).toMatchObject({ enabled: true, reviewWindowMinutes: 30, platforms: { threads: true, facebook: false } }));
});
