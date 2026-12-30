import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WhatsAppPage } from '@/pages/WhatsApp';
import { WhatsAppTraining } from '@/pages/WhatsAppTraining';
import { db, seedIfEmpty } from '@/services/storage/db';
import { inbox, capture } from '@/services/whatsapp/inbox';
import { readChat, fillDraft } from '@/services/whatsapp/web';
import { answerChat } from '@/services/whatsapp/answer';
import { ToastProvider } from '@/components/ui';

vi.mock('@/services/whatsapp/web', () => ({
  readChat: vi.fn(), fillDraft: vi.fn(), openWhatsApp: vi.fn(), shortcutEnabled: async () => false, enableShortcut: vi.fn(),
}));
vi.mock('@/services/whatsapp/answer', () => ({ answerChat: vi.fn() }));

const chat = { contact: 'Contoh', contactKey: '1@lid', messages: [{ text: 'Multi outlet?', fromMe: false }] };

beforeEach(async () => {
  await seedIfEmpty();
  await inbox.threads.clear();
  vi.clearAllMocks();
  vi.mocked(readChat).mockResolvedValue(chat);
});

test('side panel reads on click, creates an editable draft and passes the original snapshot only on confirmation', async () => {
  vi.mocked(answerChat).mockResolvedValue({ role: 'sales', text: 'Bisa.', sources: ['FAQ'], handoff: false, reason: '' });
  render(<WhatsAppPage compact />);
  const read = await screen.findByText('Baca chat aktif');
  expect(readChat).not.toHaveBeenCalled();
  fireEvent.click(read);
  fireEvent.click(await screen.findByText('Buat balasan AI'));
  const draft = await screen.findByDisplayValue('Bisa.');
  expect(fillDraft).not.toHaveBeenCalled();
  fireEvent.change(draft, { target: { value: 'Bisa, Kak.' } });
  fireEvent.click(screen.getByText('Isi draf di WhatsApp Web'));
  await waitFor(() => expect(fillDraft).toHaveBeenCalledWith(chat, 'Bisa, Kak.'));
  expect(vi.mocked(fillDraft).mock.calls[0][0]).toBe(chat);
  expect((await inbox.threads.toArray())[0].stage).toBe('interested');
});

test('memory separates brands and contact identities, retains takeover and skips overlapping messages', async () => {
  const key = await capture('brand-a', chat);
  await inbox.threads.update(key, { admin: true });
  await capture('brand-a', chat);
  await capture('brand-b', chat);
  await capture('brand-a', { ...chat, contactKey: '2@lid' });
  expect(await inbox.threads.count()).toBe(3);
  expect(await inbox.threads.get(key)).toMatchObject({ messages: chat.messages, admin: true });
});

test('FAQ training saves only after approval and never initiates WhatsApp or AI activity', async () => {
  const page = render(<ToastProvider><WhatsAppPage /></ToastProvider>);
  // Training has its own page now.
  expect((await screen.findByText('Buka pelatihan')).closest('a')?.getAttribute('href')).toBe('#/training');
  page.unmount();
  render(<ToastProvider><WhatsAppTraining brandId={(await db.brands.toCollection().first())!.id} /></ToastProvider>);
  fireEvent.change(await screen.findByLabelText('Pertanyaan'), { target: { value: 'Multi outlet?' } });
  fireEvent.change(screen.getByLabelText('Jawaban'), { target: { value: 'Tersedia.' } });
  fireEvent.click(screen.getByText('Simpan'));
  await waitFor(async () => expect(await db.knowledge.count()).toBe(1));
  expect(readChat).not.toHaveBeenCalled();
  expect(answerChat).not.toHaveBeenCalled();
});
