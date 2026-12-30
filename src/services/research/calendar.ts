/**
 * Seasonal moments in Indonesia that change what small businesses deal with. No source URL is given: dates are either
 * fixed national dates, general patterns, or (Ramadan, Lebaran) astronomical estimates marked as such.
 */
export interface SeasonalEvent {
  id: string;
  title: { id: string; en: string };
  note: { id: string; en: string };
  /** yyyy-MM-dd, inclusive */
  start: string;
  end: string;
  estimated?: boolean;
}

export const ESTIMATE_NOTE = {
  id: 'Perkiraan tanggal, menunggu penetapan pemerintah.',
  en: 'Estimated date, pending the government decision.',
};

/** First day of Ramadan and of Idul Fitri. 2030 has two Ramadans. */
const LUNAR: [ramadan: string, lebaran: string][] = [
  ['2026-02-19', '2026-03-21'],
  ['2027-02-08', '2027-03-10'],
  ['2028-01-28', '2028-02-27'],
  ['2029-01-16', '2029-02-15'],
  ['2030-01-06', '2030-02-05'],
  ['2030-12-26', '2031-01-25'],
];

const DAY = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function yearly(y: number): SeasonalEvent[] {
  return [
    {
      id: `rain-${y}`, start: `${y}-11-01`, end: `${y + 1}-03-31`,
      title: { id: 'Musim hujan', en: 'Rainy season' },
      note: { id: 'Umumnya November–Maret, berbeda di tiap daerah. Periksa prakiraan BMKG untuk wilayahmu.', en: 'Usually November–March, different per region. Check the BMKG forecast for your area.' },
    },
    {
      id: `school-${y}`, start: `${y}-06-15`, end: `${y}-07-31`,
      title: { id: 'Tahun ajaran baru sekolah', en: 'New school year' },
      note: { id: 'Umumnya pertengahan Juni–Juli. Tanggal pasti mengikuti dinas pendidikan daerah.', en: 'Usually mid June–July. Exact dates are set by the local education office.' },
    },
    {
      id: `independence-${y}`, start: `${y}-08-01`, end: `${y}-08-17`,
      title: { id: 'Hari Kemerdekaan RI (17 Agustus)', en: 'Independence Day (17 August)' },
      note: { id: 'Hari libur nasional; banyak kegiatan warga dan promo sejak awal Agustus.', en: 'National holiday; many community events from early August.' },
    },
    {
      id: `yearend-${y}`, start: `${y}-12-01`, end: `${y}-12-31`,
      title: { id: 'Akhir tahun', en: 'Year end' },
      note: { id: 'Libur sekolah, Natal, dan waktu evaluasi serta rencana tahun depan.', en: 'School holidays, Christmas, and time to review and plan the next year.' },
    },
  ];
}

const lunar = (): SeasonalEvent[] =>
  LUNAR.flatMap(([ramadan, lebaran]) => [
    {
      id: `ramadan-${ramadan}`, start: ramadan, end: shift(lebaran, -1), estimated: true,
      title: { id: 'Ramadan', en: 'Ramadan' }, note: ESTIMATE_NOTE,
    },
    {
      id: `lebaran-${lebaran}`, start: lebaran, end: shift(lebaran, 7), estimated: true,
      title: { id: 'Idul Fitri (Lebaran)', en: 'Eid al-Fitr (Lebaran)' }, note: ESTIMATE_NOTE,
    },
  ]);

/** Start of a day in Indonesia (WIB). */
export const wibDay = (day: string) => Date.parse(`${day}T00:00:00+07:00`);
export const eventEnd = (e: SeasonalEvent) => wibDay(e.end) + DAY - 1;

/** Events going on now or starting within `days`, soonest first. */
export function upcomingEvents(now = Date.now(), days = 45): SeasonalEvent[] {
  const year = new Date(now + 7 * 3600_000).getUTCFullYear();
  return [...yearly(year - 1), ...yearly(year), ...yearly(year + 1), ...lunar()]
    .filter((e) => eventEnd(e) >= now && wibDay(e.start) <= now + days * DAY)
    .sort((a, b) => a.start.localeCompare(b.start));
}
