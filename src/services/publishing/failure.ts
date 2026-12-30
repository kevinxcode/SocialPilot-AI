import type { Post } from '@/types/models';

/** The outcome was never settled: the text may be on the platform already. */
export const mayBeLive = (error?: string) => /may already be posted|not found after several checks|could not confirm the post/i.test(error ?? '');

type Pair = [id: string, en: string];
export interface FailureReason {
  key: string;
  label: Pair;
  hint: Pair;
  /** a retry must look at the feed first */
  uncertain?: boolean;
}

const UNCERTAIN: FailureReason = {
  key: 'uncertain', uncertain: true,
  label: ['Mungkin sudah terbit', 'May already be posted'],
  hint: ['Cek profil atau grupnya dulu.', 'Check the profile or group first.'],
};
/** First match wins: the more specific causes come before the general ones. */
const RULES: [RegExp, FailureReason][] = [
  [/^MolmoWeb:/i, {
    key: 'molmo', label: ['MolmoWeb bermasalah', 'MolmoWeb problem'],
    hint: ['Matikan atau uji koneksinya di Pengaturan, lalu coba lagi.', 'Turn it off or test the connection in Settings, then retry.'],
  }],
  [/not logged in to|login required/i, {
    key: 'login', label: ['Akun belum masuk', 'Not logged in'],
    hint: ['Masuk ke akunnya di Chrome ini, lalu coba lagi.', 'Log in with this Chrome profile, then retry.'],
  }],
  [/logged-in \w+ account is not|not posting as the page|switch into the facebook page|reply account changed|configured in social accounts|profile url must look like/i, {
    key: 'account', label: ['Akun atau Halaman tidak cocok', 'Wrong account or Page'],
    hint: ['Periksa Akun Sosial dan akun yang sedang masuk di Chrome.', 'Check Social Accounts and the account logged in to Chrome.'],
  }],
  [/paused by its admin|not a member|join the group|posting is turned off|group not found or disabled/i, {
    key: 'group', label: ['Grup tidak bisa diposting', 'Group does not accept posts'],
    hint: ['Periksa keanggotaan Anda atau pilih grup lain.', 'Check your membership or choose another group.'],
  }],
  [/media|image or video|upload input/i, {
    key: 'media', label: ['Masalah gambar atau video', 'Image or video problem'],
    hint: ['Buka postingannya dan periksa medianya.', 'Open the post and check its media.'],
  }],
  [/more than 2 h late|missed slot/i, {
    key: 'late', label: ['Terlewat jadwal', 'Missed its time'],
    hint: ['Chrome tertutup atau komputer tidur saat itu.', 'Chrome was closed or the computer was asleep.'],
  }],
  [/reply|original post could not be verified/i, {
    key: 'reply', label: ['Balasan komentar dilewati', 'Reply skipped'],
    hint: ['Postingan tujuan tidak bisa dipastikan. Biasanya boleh dibiarkan.', 'The target post could not be verified. Usually safe to leave.'],
  }],
  [/could not be entered|caption/i, {
    key: 'text', label: ['Teks tidak masuk dengan benar', 'Text was not entered correctly'],
    hint: ['Coba lagi satu postingan dulu.', 'Retry one post first.'],
  }],
  [/could not find|composer|button not found|did not open/i, {
    key: 'page', label: ['Tombol di situs tidak ditemukan', 'Button not found on the site'],
    hint: ['Tampilan situs mungkin berubah atau akun keluar.', 'The site may have changed, or the account is logged out.'],
  }],
  [/timed out|reload|did not start on the page|could not open automation tab/i, {
    key: 'load', label: ['Halaman tidak selesai dimuat', 'Page did not finish loading'],
    hint: ['Periksa internet, lalu coba lagi.', 'Check the connection, then retry.'],
  }],
];

export function failureReason(post: Pick<Post, 'error'>): FailureReason {
  if (mayBeLive(post.error)) return UNCERTAIN;
  return RULES.find(([re]) => re.test(post.error ?? ''))?.[1] ?? {
    key: 'other', label: ['Alasan lain', 'Other reason'],
    hint: ['Klik postingannya untuk melihat rinciannya.', 'Click the post for details.'],
  };
}
