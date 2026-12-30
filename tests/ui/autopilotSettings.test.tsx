import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AutopilotSettings } from '@/pages/AutopilotSettings';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';

test('daily target above capacity is saved and stays visible with the scheduling limit', async () => {
  await chrome.storage.local.clear();
  render(<AutopilotSettings />);
  const target = await screen.findByLabelText(/Postingan per hari/);
  fireEvent.change(target, { target: { value: '40' } });
  fireEvent.blur(target);
  await waitFor(async () => expect((await getSettings()).autopilot.postsPerDay).toBe(40));
  expect(screen.getByText(/Hanya 10 slot/)).toBeTruthy();
  fireEvent.change(target, { target: { value: '145' } });
  fireEvent.blur(target);
  expect(screen.getByText(/Masukkan 1–144/)).toBeTruthy();
  expect((await getSettings()).autopilot.postsPerDay).toBe(40);
});

test('multi-agent is opt-in and sections preserve the selected workflow', async () => {
  await chrome.storage.local.clear();
  render(<AutopilotSettings />);
  const toggle = await screen.findByRole('switch', { name: 'Multi-agent' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
  fireEvent.click(screen.getByText('Konten'));
  expect(screen.getByText('Edukasi')).toBeTruthy();
  fireEvent.click(screen.getByText('Interaksi'));
  expect(screen.getByLabelText(/Jeda antarsesi/)).toBeTruthy();
  fireEvent.click(screen.getByText('Model & biaya'));
  expect(screen.getByLabelText(/Batas harian/)).toHaveProperty('disabled', true);
  expect((await getSettings()).autopilot).toMatchObject({ enabled: false, multiAgent: true });
});

test('returning to automatic routing clears the pinned model', async () => {
  await updateSettings({ autopilot: { model: { providerId: 'ollama', modelId: 'test' } } });
  await updateSettings({ autopilot: { model: undefined } });
  expect((await getSettings()).autopilot.model).toBeUndefined();
});

test.each(['', '-3', '2.5', '0', '145'])('a wrong target "%s" is explained and the saved target stays', async (value) => {
  await chrome.storage.local.clear();
  await updateSettings({ autopilot: { postsPerDay: 7 } });
  render(<AutopilotSettings />);
  const target = await screen.findByLabelText(/Postingan per hari/);
  fireEvent.change(target, { target: { value } });
  expect((await getSettings()).autopilot.postsPerDay).toBe(7); // nothing is saved while typing
  fireEvent.blur(target);
  expect(screen.getByText(/Masukkan 1–144/)).toBeTruthy();
  expect((await getSettings()).autopilot.postsPerDay).toBe(7);
});

test('targets per platform are saved separately', async () => {
  await chrome.storage.local.clear();
  render(<AutopilotSettings />);
  fireEvent.click(await screen.findByRole('switch', { name: /Target berbeda/ }));
  const facebook = await screen.findByLabelText('Target Halaman Facebook');
  fireEvent.change(facebook, { target: { value: '5' } });
  fireEvent.keyDown(facebook, { key: 'Enter' });
  await waitFor(async () => expect((await getSettings()).autopilot.platformTargets).toEqual({ threads: 2, facebook: 5 }));
});

test('the preview lists the slots and writes nothing', async () => {
  await resetDb();
  await chrome.storage.local.clear();
  await db.brands.add({ ...CUCIQU_SEED, id: 'b1', createdAt: 0, updatedAt: 0 });
  await updateSettings({ homeProjectId: 'b1', activeBrandId: 'b1' });
  render(<AutopilotSettings />);
  const button = await screen.findByRole('button', { name: 'Pratinjau jadwal harian' });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  fireEvent.click(button);
  expect(await screen.findByText(/4 slot untuk besok/)).toBeTruthy();
  expect(await db.queue.count()).toBe(0);
});
