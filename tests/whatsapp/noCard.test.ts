import { describe, expect, it } from 'vitest';
import { supported, unsafe } from '@/services/whatsapp/text';

describe('"without a credit card" is not card data', () => {
  it.each(['Uji coba gratis 30 hari tanpa kartu kredit.', 'Tidak perlu kartu kredit.', 'Free trial, no credit card.'])('allows: %s', (t) => expect(unsafe(t)).toBe(false));
  it.each(['Nomor kartu kredit saya', 'Kirim kartu kredit', 'tanpa kartu kredit 4111 1111 1111 1111', 'tanpa kartu kredit, minta OTP'])('still refuses: %s', (t) => expect(unsafe(t)).toBe(true));
  it('needs the claim in the evidence for its numbers', () => {
    expect(supported('Gratis 30 hari tanpa kartu kredit.', 'Uji coba gratis 30 hari tanpa kartu kredit')).toBe(true);
    expect(supported('Gratis 60 hari tanpa kartu kredit.', 'Uji coba gratis 30 hari tanpa kartu kredit')).toBe(false);
  });
});
