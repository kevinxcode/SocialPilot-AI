import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { WhatsAppPage } from '@/pages/WhatsApp';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import { capture, handToAdmin, inbox } from '@/services/whatsapp/inbox';
import { rememberCustomer } from '@/services/whatsapp/memory';
import { hasExternalConsent } from '@/services/whatsapp/privacy';

vi.mock('@/services/whatsapp/web', () => ({
  readChat: vi.fn(), fillDraft: vi.fn(), openWhatsApp: vi.fn(), shortcutEnabled: async () => false, enableShortcut: vi.fn(),
}));

const chat = { contact: 'Budi', contactKey: '1@c.us', messages: [{ text: 'Multi outlet?', fromMe: false }] };
const page = (view?: 'inbox' | 'customers' | 'leads' | 'settings', compact = false) => render(<ToastProvider><WhatsAppPage view={view} compact={compact} /></ToastProvider>);

beforeEach(async () => {
  await resetDb();
  await Promise.all([inbox.threads.clear(), inbox.customers.clear()]);
  await chrome.storage.local.clear();
  localStorage.clear();
  await db.brands.bulkAdd(['A', 'B'].map((id) => ({ ...CUCIQU_SEED, id, name: 'Project ' + id, createdAt: 0, updatedAt: 0 })));
  await updateSettings({ homeProjectId: 'A', activeBrandId: 'B' });
});

test('customers of the open project only; editing and deleting work', async () => {
  await capture('A', { ...chat, contact: 'Orang A' });
  await capture('B', chat);
  await rememberCustomer('B', '1@c.us', 'Budi', 'Butuh laporan omzet');
  page('customers');
  await screen.findByText('laporan omzet');
  expect(screen.queryByText('Orang A')).toBeNull();
  fireEvent.click(screen.getByText('Ubah data'));
  fireEvent.change(screen.getByLabelText('Nama panggilan'), { target: { value: 'Pak Budi' } });
  fireEvent.click(screen.getByText('Simpan'));
  await waitFor(async () => expect(await inbox.customers.get(['B', '1@c.us'])).toMatchObject({ nickname: 'Pak Budi', needs: 'laporan omzet' }));
  fireEvent.click(await screen.findByText('Hapus data pelanggan'));
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Hapus data pelanggan'));
  await waitFor(async () => expect(await inbox.threads.where('brandId').equals('B').count()).toBe(0));
  expect(await inbox.threads.where('brandId').equals('A').count()).toBe(1);
});

test('a lead can be moved to another stage', async () => {
  const key = await capture('B', chat);
  page('leads');
  fireEvent.change(await screen.findByLabelText('Tahap Budi'), { target: { value: 'trial' } });
  await waitFor(async () => expect(await inbox.threads.get(key)).toMatchObject({ leadStage: 'trial', stage: 'interested' }));
  expect(await within(screen.getByRole('region', { name: 'Uji coba' })).findByText('Budi')).toBeTruthy();
});

test('settings are saved for the open project; a shared account label warns; pending answers are off', async () => {
  await updateSettings({ whatsapp: { accountId: 'CS' } }, 'A');
  await updateSettings({ providers: { nvidia: { enabled: true, apiKey: 'test-key' } } });
  page('settings');
  fireEvent.change(await screen.findByLabelText('Label akun WhatsApp'), { target: { value: 'CS' } });
  expect((await screen.findByRole('alert')).textContent).toContain('Project A');
  fireEvent.click(screen.getByText('Simpan label'));
  await waitFor(async () => expect((await getSettings('B')).whatsapp.accountId).toBe('CS'));
  const pending = screen.getByRole('switch', { name: /sudah menunggu/ });
  expect(pending.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(pending);
  await waitFor(async () => expect((await getSettings('B')).whatsapp.answerPending).toBe(true));
  expect((await getSettings('A')).whatsapp.answerPending).toBe(false);
  fireEvent.click(await screen.findByText('Izinkan penyedia luar'));
  await waitFor(async () => expect(await hasExternalConsent('B')).toBe(true));
  expect(await hasExternalConsent('A')).toBe(false);
});

test('a session of another project is named, with remaining limits and no contact', async () => {
  await chrome.storage.local.set({ waSession: { projectId: 'A', projectName: 'Project A', accountId: 'CS A', kind: 'chat', count: 4, maxReplies: 15, until: Date.now() + 10 * 60_000, beat: Date.now() } });
  page('inbox');
  await screen.findByText('Autopilot · Project A · CS A');
  expect(screen.getByText(/milik project Project A.*sedang membuka Project B/)).toBeTruthy();
  expect(screen.getByText(/sisa 11 balasan · sisa 10 menit/)).toBeTruthy();
  fireEvent.click(screen.getByText('Hentikan Autopilot'));
  await waitFor(async () => expect((await chrome.storage.local.get('waStop')).waStop).toBeTypeOf('number'));
});

test('Autopilot cannot start without an account label', async () => {
  page('inbox');
  expect((await screen.findByText('Mulai Autopilot semua chat')).closest('button')).toHaveProperty('disabled', true);
  expect(screen.getByLabelText('Label akun WhatsApp')).toBeTruthy();
});

test('the side panel has its own tabs and opens dashboard pages in the dashboard', async () => {
  page(undefined, true);
  fireEvent.click(await screen.findByRole('tab', { name: 'Pengaturan' }));
  expect((await screen.findByText('Pelatihan AI')).getAttribute('href')).toBe('../dashboard/index.html#/training');
});

test('English when the app is set to English', async () => {
  await updateSettings({ language: 'en' });
  page('leads');
  expect(await screen.findByText('No leads yet')).toBeTruthy();
});

test('chats the AI failed on go back to it with one button; STOP stays', async () => {
  const failed = await capture('B', chat);
  await handToAdmin(failed, 'Jawaban belum dapat diverifikasi. Perlu pemeriksaan admin.');
  const stop = await capture('B', { ...chat, contact: 'Ana', contactKey: '2@c.us' });
  await handToAdmin(stop, 'STOP', 'stopped');
  page('inbox');
  await screen.findByText('2 chat tidak dibalas Autopilot');
  fireEvent.click(screen.getByText('Kembalikan 1 chat ke AI'));
  await screen.findByText('1 chat tidak dibalas Autopilot');
  expect((await inbox.threads.get(failed))!.admin).toBe(false);
  expect((await inbox.threads.get(stop))!.admin).toBe(true);
});
