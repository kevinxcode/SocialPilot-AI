import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { ContentStudioPage } from '@/pages/ContentStudio';
import { ResearchPage } from '@/pages/Research';
import { ResearchCenterPage } from '@/pages/ResearchCenter';
import { aiRouter } from '@/services/ai/AIRouter';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';

vi.mock('@/services/knowledge/embed', () => ({ embedTexts: async () => null }));

const show = (page: React.ReactNode) => render(<ToastProvider>{page}</ToastProvider>);

beforeEach(async () => {
  await resetDb();
  await chrome.storage.local.clear();
  sessionStorage.clear();
  location.hash = '';
  Object.assign(chrome, { permissions: { contains: async () => false, request: async () => false } });
  await db.brands.bulkAdd([{ ...CUCIQU_SEED, id: 'a', name: 'Proyek A', createdAt: 0, updatedAt: 0 }, { ...CUCIQU_SEED, id: 'b', name: 'Proyek B', createdAt: 0, updatedAt: 0 }]);
  await updateSettings({ activeBrandId: 'a', homeProjectId: 'a' });
});

test('research → local label → approve → idea → prefilled studio', async () => {
  const generate = vi.spyOn(aiRouter, 'generate').mockResolvedValue({
    text: JSON.stringify({ topics: [{ title: 'Nota pesanan yang tercecer', problem: 'Nota hilang', angle: 'foto nota', audience: 'pemilik', reason: 'sering terjadi', sources: [1, 50], platforms: ['threads'], confidence: 0.5, factors: {} }] }),
    providerId: 'ollama', modelId: 'm',
  });
  try {
    const page = show(<ResearchCenterPage />);
    const start = await screen.findByRole('button', { name: 'Mulai riset' });
    await waitFor(() => expect(start).toHaveProperty('disabled', false));
    fireEvent.click(start);
    await screen.findByText(/Hasil berdasarkan data lokal/);
    expect(screen.getByText(/Google Trends: izin tidak diberikan/)).toBeTruthy();
    await screen.findByText('Nota pesanan yang tercecer');
    expect(screen.getByText('Berdasarkan data lokal')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Jadikan ide' }));
    await screen.findByRole('button', { name: 'Sudah jadi ide' });
    expect((await db.ideas.toArray())[0]).toMatchObject({ brandId: 'a', title: 'Nota pesanan yang tercecer', kind: 'topic' });
    fireEvent.click(screen.getByRole('button', { name: 'Tulis konten' }));
    expect(location.hash).toBe('#/studio');
    fireEvent.click(screen.getByRole('button', { name: 'Setujui' }));
    await waitFor(async () => expect((await db.topicCandidates.toArray())[0].status).toBe('approved'));
    page.unmount();
    show(<ContentStudioPage />);
    expect((await screen.findByLabelText('Topik')) as HTMLTextAreaElement).toHaveProperty('value', 'Nota pesanan yang tercecer — Nota hilang — foto nota');
    expect(sessionStorage.length).toBe(0);
  } finally { generate.mockRestore(); }
});

test('strategy is saved for the open project only', async () => {
  await updateSettings({ activeBrandId: 'b' });
  show(<ResearchCenterPage />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Strategi konten' }));
  fireEvent.change(await screen.findByLabelText('Promosi'), { target: { value: '40' } });
  fireEvent.click(screen.getByRole('button', { name: 'Simpan strategi' }));
  await waitFor(async () => expect((await getSettings('b')).strategy.mix.promo).toBe(40));
  expect((await getSettings('a')).strategy.mix.promo).toBe(5);
});

test('content ideas show only the open project', async () => {
  await db.ideas.bulkAdd([{ id: '1', brandId: 'a', title: 'Ide A', body: '', kind: 'topics', createdAt: 1 }, { id: '2', brandId: 'b', title: 'Ide B', body: '', kind: 'topics', createdAt: 2 }]);
  show(<ResearchPage />);
  await screen.findByText('Ide A');
  expect(screen.queryByText('Ide B')).toBeNull();
});
