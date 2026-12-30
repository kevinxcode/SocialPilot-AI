import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui';
import { DashboardPage, aiState } from '@/pages/Dashboard';
import { ActivityPage } from '@/pages/Activity';
import { MediaLibraryPage } from '@/pages/MediaLibrary';
import { PostActions } from '@/pages/PostActions';
import { CUCIQU_SEED, db, resetDb } from '@/services/storage/db';
import { getSettings, updateSettings } from '@/services/storage/settings';
import type { AIUsage, MediaItem, TopicCandidate } from '@/types/models';

const now = Date.now();
const usage = (over: Partial<AIUsage>): AIUsage => ({
  id: crypto.randomUUID(), at: now - 1000, providerId: 'ollama', modelId: 'qwen', purpose: 'interactive', inTokens: 1, outTokens: 1, costUsd: 0, ok: true, latencyMs: 1, brandId: 'a', ...over,
});
const topic = (id: string, brandId: string, score: number) =>
  ({ id, brandId, title: id, problem: '', audience: '', reason: 'alasan', angle: '', platforms: [], sourceIds: [], confidence: 1, factors: {}, penalties: [], score, status: 'new', origin: 'local', createdAt: now }) as unknown as TopicCandidate;

beforeEach(async () => {
  await chrome.storage.local.clear();
  await resetDb();
  document.documentElement.lang = 'id';
  await db.brands.bulkAdd([{ ...CUCIQU_SEED, id: 'a', name: 'A', createdAt: 0, updatedAt: 0 }, { ...CUCIQU_SEED, id: 'b', name: 'B', createdAt: 0, updatedAt: 0 }]);
  await updateSettings({ activeBrandId: 'a', homeProjectId: 'a' });
});

test('empty project: unknown values are not shown as numbers, the guide is offered and can be dismissed', async () => {
  const navigate = vi.fn();
  const view = render(<ToastProvider><DashboardPage navigate={navigate} /></ToastProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Buka panduan' }));
  expect(navigate).toHaveBeenCalledWith('onboarding');
  expect(screen.getByText('Belum ada jadwal')).toBeTruthy();
  expect(screen.getAllByText('Belum ada data').length).toBeGreaterThanOrEqual(3); // success rate, engagement, cost
  fireEvent.click(screen.getByRole('button', { name: 'Tutup ajakan panduan' }));
  view.unmount();
  render(<ToastProvider><DashboardPage navigate={navigate} /></ToastProvider>);
  await screen.findByText('Belum ada jadwal');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Buka panduan' })).toBeNull());
});

test('shows the best topic, cost and agent work of the open project only', async () => {
  await db.topicCandidates.bulkAdd([topic('topik rendah', 'a', 40), topic('topik terbaik', 'a', 80), topic('topik lain', 'b', 99)]);
  await db.aiUsage.bulkAdd([usage({ costUsd: 0.01 }), usage({ costUsd: null }), usage({ brandId: 'b', costUsd: 5 })]);
  await db.agentRuns.bulkAdd([
    { id: '1', brandId: 'a', agent: 'writer', status: 'completed', note: 'menulis tiga draf', at: now, ms: 1 },
    { id: '2', brandId: 'b', agent: 'writer', status: 'completed', note: 'rahasia project b', at: now, ms: 1 },
  ]);
  render(<ToastProvider><DashboardPage navigate={() => {}} /></ToastProvider>);
  await screen.findByText('topik terbaik');
  await screen.findByText('menulis tiga draf');
  expect(screen.queryByText('topik lain')).toBeNull();
  expect(screen.queryByText('rahasia project b')).toBeNull();
  expect(screen.getByText(/2 panggilan, 1 tanpa data harga/)).toBeTruthy();
});

test('AI state follows the newest real evidence', async () => {
  const s = await getSettings();
  s.router = { ...s.router, mode: 'offline' };
  s.providers.ollama.enabled = true;
  expect(aiState(s, undefined, [], now).state).toBe('unknown');
  expect(aiState(s, usage({}), [], now)).toMatchObject({ state: 'ok', model: 'ollama/qwen' });
  expect(aiState(s, usage({ ok: false }), [], now).state).toBe('down');
  expect(aiState(s, usage({ ok: false, at: now - 5000 }), [{ id: 'ollama', lastTestOk: true, lastSuccessAt: now }], now).state).toBe('ok');
  expect(aiState(s, usage({ at: now - 3 * 86_400_000 }), [], now).state).toBe('unknown');
  s.providers.ollama.enabled = false;
  expect(aiState(s, usage({}), [], now).state).toBe('down');
});

test('activity: other projects are hidden, shared logs are marked "Umum"', async () => {
  await db.logs.bulkAdd([
    { id: '1', brandId: 'a', at: now, level: 'info', scope: 'post', message: 'log project a' },
    { id: '2', brandId: 'b', at: now, level: 'info', scope: 'post', message: 'log project b' },
    { id: '3', at: now, level: 'error', scope: 'cloud', message: 'log bersama' },
  ]);
  render(<ToastProvider><ActivityPage /></ToastProvider>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Log sistem' }));
  await screen.findByText('log project a');
  expect(screen.queryByText('log project b')).toBeNull();
  expect(screen.getAllByText('Umum')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Tingkat'), { target: { value: 'error' } });
  expect(screen.queryByText('log project a')).toBeNull();
  expect(screen.getByText('log bersama')).toBeTruthy();
});

test('deleting all media keeps the files of other projects', async () => {
  const file = (id: string, brandId: string) => ({ id, brandId, name: `${id}.png`, type: 'image/png', size: 1, tags: [], usedCount: 0, createdAt: 1 }) as MediaItem;
  await db.media.bulkAdd([file('ma', 'a'), file('mb', 'b')]);
  render(<ToastProvider><MediaLibraryPage /></ToastProvider>);
  await screen.findByText('ma.png');
  expect(screen.queryByText('mb.png')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Hapus semua/ }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click([...dialog.querySelectorAll('button')].find((b) => /Hapus/.test(b.textContent ?? ''))!);
  await waitFor(async () => expect((await db.media.toArray()).map((m) => m.id)).toEqual(['mb']));
});

test('scheduling from the Studio keeps the product and topic', async () => {
  await db.accounts.add({ id: 'acc', brandId: 'a', platform: 'threads', name: 'akun', profileUrl: 'https://www.threads.net/@akun', enabled: true, createdAt: 0 } as never);
  render(<ToastProvider><PostActions text="Tips cucian saat hujan" platform="threads" brandId="a" productId="p1" topicId="t1" /></ToastProvider>);
  const button = await screen.findByRole('button', { name: 'Jadwalkan' });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
  const dialog = await screen.findByRole('dialog');
  fireEvent.click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Jadwalkan')!);
  await waitFor(async () => expect((await db.posts.toArray())[0]).toMatchObject({ brandId: 'a', productId: 'p1', topicId: 't1', status: 'scheduled' }));
});
