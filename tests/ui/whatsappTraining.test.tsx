import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WhatsAppTraining } from '@/pages/WhatsAppTraining';
import { db, seedIfEmpty } from '@/services/storage/db';
import { trainingEntries } from '@/services/whatsapp/training';

vi.mock('@/services/whatsapp/training', async (original) => ({
  ...await original<typeof import('@/services/whatsapp/training')>(),
  importWebsite: async () => Array.from({ length: 92 }, (_, i) => ({
    title: 'Judul ' + i,
    content: (i < 2 ? 'harga' : 'fitur') + 'a'.repeat(290),
  })),
}));

test('bulk selection respects the filter and can approve all 92 items', async () => {
  await seedIfEmpty();
  const id = (await db.brands.toArray())[0].id;
  render(<WhatsAppTraining brandId={id} />);
  fireEvent.click(await screen.findByText('Impor cuciqu.com'));
  const all = await screen.findByRole('checkbox', { name: 'Pilih semua' });
  const search = screen.getByLabelText('Cari materi');
  fireEvent.click(screen.getByText('Judul 0'));
  expect(all).toHaveProperty('indeterminate', true);
  fireEvent.change(search, { target: { value: 'harga' } });
  fireEvent.click(all);
  expect(screen.getByText(/Pilih materi untuk disimpan/).textContent).toContain('2/92');
  fireEvent.click(all);
  expect(all).toHaveProperty('checked', false);
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.click(all);
  fireEvent.change(search, { target: { value: 'harga' } });
  fireEvent.click(all);
  expect(screen.getByText(/90 materi terpilih/)).toBeTruthy();
  fireEvent.click(screen.getByText('Batalkan semua pilihan'));
  expect(screen.getByText('Setujui pilihan')).toHaveProperty('disabled', true);
  fireEvent.change(search, { target: { value: 'none' } });
  expect(all).toHaveProperty('disabled', true);
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.click(all);
  expect(await trainingEntries(id)).toHaveLength(0);
  fireEvent.click(screen.getByText('Setujui pilihan'));
  await waitFor(async () => expect(await trainingEntries(id)).toHaveLength(92));
});
