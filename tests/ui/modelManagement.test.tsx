import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ModelManagementPage } from '@/pages/ModelManagement';
import { ModelRegistry } from '@/services/ai/ModelRegistry';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  for (const id of ['b1', 'b2']) await db.brands.add({ ...CUCIQU_SEED, id, name: id, createdAt: 0, updatedAt: 0 });
  await updateSettings({ homeProjectId: 'b1', activeBrandId: 'b2' });
  await db.models.put({ key: 'ollama:kecil', id: 'kecil', name: 'Kecil', providerId: 'ollama', isFree: true, vision: false });
});

test('model and limits are saved for the open project only; an empty field returns to the default', async () => {
  render(<ModelManagementPage />);
  fireEvent.change(await screen.findByLabelText('Model untuk Penulis'), { target: { value: 'ollama:kecil' } });
  await waitFor(async () => expect((await getSettings('b2')).agents.writer?.model?.modelId).toBe('kecil'));
  expect((await getSettings('b1')).agents.writer).toBeUndefined();
  const temperature = screen.getAllByLabelText(/^Temperatur/)[0];
  fireEvent.change(temperature, { target: { value: '5' } });
  fireEvent.blur(temperature);
  expect(screen.getByRole('alert').textContent).toMatch(/0–2/);
  fireEvent.change(temperature, { target: { value: '0,4' } });
  fireEvent.blur(temperature);
  await waitFor(async () => expect((await getSettings('b2')).agents.writer?.temperature).toBe(0.4));
  fireEvent.change(temperature, { target: { value: '' } });
  fireEvent.blur(temperature);
  await waitFor(async () => expect((await getSettings('b2')).agents.writer?.temperature).toBeNull());
});

test('refreshing shows what really happened', async () => {
  const refresh = vi.spyOn(ModelRegistry, 'refresh').mockRejectedValueOnce(new Error('connection refused'));
  try {
    render(<ModelManagementPage />);
    fireEvent.click(await screen.findByText('Muat ulang daftar'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/connection refused/);
  } finally { refresh.mockRestore(); }
});
