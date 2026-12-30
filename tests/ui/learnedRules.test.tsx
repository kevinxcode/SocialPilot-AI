import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LearnedRules } from '@/pages/LearnedRules';
import { learnedRules, settleRules } from '@/services/publishing/rpa/learnedRules';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';

test('lists what was learned, deletes a rule, and can be switched off', async () => {
  await chrome.storage.local.clear();
  await settleRules('threads', { used: [], healed: [{ step: 'postButton', by: 'text', name: 'Bagikan sekarang' }] }, true, 'qwen3.8:27b');
  const update = vi.fn(async () => undefined);
  render(<LearnedRules settings={DEFAULT_SETTINGS} update={update} />);
  expect(await screen.findByText(/Bagikan sekarang/)).toBeTruthy();
  expect(screen.getByText(/berhasil 1, gagal 0/)).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  expect(update).toHaveBeenCalledWith({ selfHeal: { enabled: false } });
  fireEvent.click(screen.getByRole('button', { name: /Hapus aturan/ }));
  await waitFor(async () => expect(await learnedRules()).toEqual([]));
  expect(await screen.findByText(/Belum ada/)).toBeTruthy();
});
