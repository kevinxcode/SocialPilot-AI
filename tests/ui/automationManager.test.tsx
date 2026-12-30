import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { AutomationManagerPage } from '@/pages/AutomationManager';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  for (const [id, name] of [['b1', 'Satu'], ['b2', 'Dua']]) {
    await db.brands.add({ ...CUCIQU_SEED, id, name, createdAt: 0, updatedAt: 0 });
    await db.accounts.add({ id: `a-${id}`, brandId: id, platform: 'threads', name: 'sama', profileUrl: 'https://www.threads.com/@sama' });
  }
  await updateSettings({ homeProjectId: 'b1', activeBrandId: 'b1' });
  await updateSettings({ autopilot: { enabled: true } }, 'b1');
});
const show = () => render(<ToastProvider><AutomationManagerPage /></ToastProvider>);

test('a shared account is shown before a project is enabled; cancelling changes nothing', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Aktifkan Dua' }));
  let dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toMatch(/Satu.*Dua|Dua.*Satu/);
  fireEvent.click(within(dialog).getByText('Batal'));
  expect((await getSettings('b2')).autopilot.enabled).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Aktifkan Dua' }));
  dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByText('Tetap jalankan'));
  await waitFor(async () => expect((await getSettings('b2')).autopilot.enabled).toBe(true));
});

test('pause all pauses only running projects; emergency stop is a separate global switch', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Jeda semua' }));
  await waitFor(async () => expect((await getSettings('b1')).autopilot.paused).toBe(true));
  expect((await getSettings('b2')).autopilot).toMatchObject({ enabled: false, paused: false });
  expect((await getSettings()).automation.pausedAll).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Berhenti darurat' }));
  await waitFor(async () => expect((await getSettings()).automation.pausedAll).toBe(true));
});

test('several paused projects are resumed together', async () => {
  await updateSettings({ autopilot: { paused: true } }, 'b1');
  await updateSettings({ autopilot: { enabled: true, paused: true } }, 'b2');
  await db.accounts.delete('a-b2');
  show();
  fireEvent.click(await screen.findByLabelText('Pilih Satu'));
  fireEvent.click(screen.getByLabelText('Pilih Dua'));
  fireEvent.click(screen.getByRole('button', { name: /Jalankan yang dipilih/ }));
  await waitFor(async () => expect([(await getSettings('b1')).autopilot.paused, (await getSettings('b2')).autopilot.paused]).toEqual([false, false]));
});

test('global limits are saved on blur and refuse wrong values', async () => {
  show();
  const input = await screen.findByLabelText('Proses AI bersamaan');
  fireEvent.change(input, { target: { value: '99' } });
  fireEvent.blur(input);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect((await getSettings()).automation.maxConcurrentAi).toBe(1);
  fireEvent.change(input, { target: { value: '3' } });
  fireEvent.blur(input);
  await waitFor(async () => expect((await getSettings()).automation.maxConcurrentAi).toBe(3));
});
