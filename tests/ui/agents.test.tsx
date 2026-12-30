import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentsPage } from '@/pages/Agents';
import { db, seedIfEmpty } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { approvedAdvice, saveReport } from '@/services/autopilot/reports';
import { aiRouter } from '@/services/ai/AIRouter';

test('agent model and report approval are independent and scoped to the selected brand', async () => {
  await seedIfEmpty();
  const brand = (await db.brands.toArray())[0];
  await db.models.put({ key: 'ollama:test:8b', id: 'test:8b', name: 'Test 8b', providerId: 'ollama', isFree: true, vision: false });
  const generate = vi.spyOn(aiRouter, 'generate').mockResolvedValue({ text: 'Coba tema layanan', modelId: 'test:8b', providerId: 'ollama' });
  try {
    render(<AgentsPage />);
    await screen.findAllByText(/ollama · Test 8b/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Peneliti' }), { target: { value: 'ollama:test:8b' } });
    await waitFor(async () => expect((await getSettings()).autopilot.agentModels?.researcher?.modelId).toBe('test:8b'));
    fireEvent.change(await screen.findByLabelText('Catatan kompetitor'), { target: { value: 'Toko sebelah membahas layanan' } });
    fireEvent.click(screen.getByText('Jalankan riset'));
    await screen.findByText('Coba tema layanan');
    expect(await approvedAdvice(brand.id, Date.now())).toBe('');
    fireEvent.click(screen.getByText('Gunakan untuk Penulis'));
    await screen.findByText('Cabut arahan');
    expect(await approvedAdvice(brand.id, Date.now())).toContain('Coba tema layanan');
    expect(await approvedAdvice('other', Date.now())).toBe('');
    fireEvent.click(screen.getByText('Cabut arahan'));
    await screen.findByText('Gunakan untuk Penulis');
    expect(await approvedAdvice(brand.id, Date.now())).toBe('');
  } finally { generate.mockRestore(); }
});

test('approved advice expires after seven days', async () => {
  await saveReport('b', 'analyst', { text: 'Keep it concise', at: 1, approved: true });
  expect(await approvedAdvice('b', 1 + 7 * 86400000)).toBe('');
});
