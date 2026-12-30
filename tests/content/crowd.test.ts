import { describe, expect, it } from 'vitest';
import { styleIssues } from '@/services/content/humanize';

describe('unproven popularity', () => {
  it.each(['Banyak outlet sudah menggunakan CuciQu Pro.', 'Ribuan pemilik laundry telah beralih.', 'Many laundry owners already trust it.'])('flags: %s', (t) =>
    expect(styleIssues(t).join()).toMatch(/popularity/));
  it.each(['Banyak pelanggan datang di akhir pekan.', 'Outlet ramai, kas sudah dicatat.'])('leaves alone: %s', (t) => expect(styleIssues(t)).toEqual([]));
});
