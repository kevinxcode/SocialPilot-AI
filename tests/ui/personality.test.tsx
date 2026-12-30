import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { PersonalityPage } from '@/pages/Personality';
import { aiRouter } from '@/services/ai/AIRouter';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';

test('preset, live try with unsaved settings, then save for this project', async () => {
  await resetDb();
  await db.brands.bulkAdd([{ ...CUCIQU_SEED, id: 'a', createdAt: 0, updatedAt: 0 }, { ...CUCIQU_SEED, id: 'b', name: 'B', createdAt: 0, updatedAt: 0 }]);
  await updateSettings({ activeBrandId: 'b', homeProjectId: 'a' });
  const generate = vi.spyOn(aiRouter, 'generate').mockResolvedValue({ text: 'Siap, Kak.', providerId: 'ollama', modelId: 'm' });
  try {
    render(<ToastProvider><PersonalityPage /></ToastProvider>);
    fireEvent.click(await screen.findByRole('radio', { name: /Konsultan UMKM/ }));
    fireEvent.change(screen.getByLabelText('Kata yang dihindari'), { target: { value: 'termurah' } });
    fireEvent.click(screen.getByRole('button', { name: 'Coba' }));
    await screen.findByText('Siap, Kak.');
    const req = generate.mock.calls[0][0];
    expect(req.projectId).toBe('b');
    expect(req.messages[0].content).toMatch(/small-business consultant[\s\S]*termurah/);
    expect((await getSettings('b')).personality.preset).toBe('friendly-pro');
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(async () => expect((await getSettings('b')).personality).toMatchObject({ preset: 'consultant', avoidWords: 'termurah' }));
    expect((await getSettings('a')).personality.preset).toBe('friendly-pro');
  } finally { generate.mockRestore(); }
});
