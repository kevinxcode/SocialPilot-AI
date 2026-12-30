import { buyingSignal } from '@/services/whatsapp/product';

test('signals distinguish information requests from buying and avoid negations', () => {
  expect(buyingSignal('Berapa harganya?')).toBe('price');
  expect(buyingSignal('Ada demo?')).toBe('trial');
  expect(buyingSignal('Cara daftar?')).toBe('signup');
  expect(buyingSignal('Mau langsung berlangganan')).toBe('buy');
  for (const text of ['Tidak mau beli', 'Sudah daftar', 'Batal trial', 'Gagal daftar', 'STOP']) expect(buyingSignal(text)).toBeUndefined();
});
