import type { Language } from '@/types/models';

const en = {
  dashboard: 'Dashboard',
  agents: 'AI team',
  whatsapp: 'WhatsApp Inbox',
  'wa-customers': 'WhatsApp Customers',
  'wa-leads': 'WhatsApp Leads',
  'wa-settings': 'WhatsApp Settings',
  studio: 'AI Content Studio',
  research: 'Research & Trends',
  ideas: 'Content Ideas',
  automation: 'Automation',
  training: 'Training Center',
  personality: 'AI Personality',
  projects: 'Projects',
  products: 'Products',
  models: 'Model Management',
  activity: 'AI Activity',
  notifications: 'Notifications',
  onboarding: 'Setup guide',
  calendar: 'Content Calendar',
  scheduled: 'Scheduled Posts',
  media: 'Media Library',
  topics: 'Threads Topics',
  groups: 'Facebook Groups',
  instagram: 'Instagram',
  cloud: 'Cloud & Sync',
  accounts: 'Social Accounts',
  analytics: 'Analytics',
  brand: 'Brand Knowledge',
  providers: 'AI Providers',
  settings: 'Settings',
  history: 'History',
  save: 'Save',
  saved: 'Saved',
  cancel: 'Cancel',
  delete: 'Delete',
  test: 'Test',
  testing: 'Testing…',
  refresh: 'Refresh models',
  enabled: 'Enabled',
  generate: 'Generate',
  generating: 'Generating…',
  copy: 'Copy',
  copied: 'Copied',
  saveDraft: 'Save draft',
  schedule: 'Schedule',
  publishNow: 'Publish now',
  notConfigured: 'Not configured',
  autopilot: 'Autopilot',
  paused: 'Paused',
  running: 'Running',
  nextPost: 'Next post',
  openDashboard: 'Open dashboard',
  na: 'No data yet',
} as const;

export type TKey = keyof typeof en;

const id: Record<TKey, string> = {
  dashboard: 'Dasbor',
  agents: 'Tim AI',
  whatsapp: 'Kotak Masuk WhatsApp',
  'wa-customers': 'Pelanggan WhatsApp',
  'wa-leads': 'Calon Pelanggan',
  'wa-settings': 'Pengaturan WhatsApp',
  studio: 'Studio Konten AI',
  research: 'Riset & Tren',
  ideas: 'Ide Konten',
  automation: 'Otomatisasi',
  training: 'Pusat Pelatihan',
  personality: 'Kepribadian AI',
  projects: 'Project',
  products: 'Produk',
  models: 'Manajemen Model',
  activity: 'Aktivitas AI',
  notifications: 'Notifikasi',
  onboarding: 'Panduan awal',
  calendar: 'Kalender Konten',
  scheduled: 'Postingan Terjadwal',
  media: 'Pustaka Media',
  topics: 'Topik Threads',
  groups: 'Grup Facebook',
  instagram: 'Instagram',
  cloud: 'Cloud & Sinkron',
  accounts: 'Akun Sosial',
  analytics: 'Analitik',
  brand: 'Pengetahuan Brand',
  providers: 'Penyedia AI',
  settings: 'Pengaturan',
  history: 'Riwayat',
  save: 'Simpan',
  saved: 'Tersimpan',
  cancel: 'Batal',
  delete: 'Hapus',
  test: 'Uji',
  testing: 'Menguji…',
  refresh: 'Muat ulang model',
  enabled: 'Aktif',
  generate: 'Buat',
  generating: 'Membuat…',
  copy: 'Salin',
  copied: 'Disalin',
  saveDraft: 'Simpan draf',
  schedule: 'Jadwalkan',
  publishNow: 'Terbitkan sekarang',
  notConfigured: 'Belum diatur',
  autopilot: 'Autopilot',
  paused: 'Dijeda',
  running: 'Berjalan',
  nextPost: 'Postingan berikutnya',
  openDashboard: 'Buka dasbor',
  na: 'Belum ada data',
};

export const dictionaries: Record<Language, Record<TKey, string>> = { en, id };

export function translate(lang: Language, key: TKey): string {
  return dictionaries[lang][key] ?? en[key];
}

/**
 * Language of this window. useSettings() keeps <html lang> equal to the saved setting, so small components can
 * translate without reading the settings themselves.
 */
export const currentLang = (): Language => (typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'id');

/** Inline text in the language of this window: tr('Simpan', 'Save'). */
export const tr = (id: string, en: string): string => (currentLang() === 'en' ? en : id);

/** Locale for dates and numbers. */
export const locale = () => (currentLang() === 'en' ? 'en-GB' : 'id-ID');
