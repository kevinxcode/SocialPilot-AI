import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, DatabaseBackup, Download, Gauge, SlidersHorizontal, Upload } from 'lucide-react';
import { Button, Card, CardTitle, Dialog, DraftInput, Field, NumberInput, PageSkeleton, Select, Switch, Tabs, useConfirm, useToast } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { locale, tr } from '@/i18n';
import { exportAll, importAll } from '@/services/storage/exportImport';
import type { Language, Settings } from '@/types/models';
import { LearnedRules } from './LearnedRules';
import { molmoHealth } from '@/services/publishing/rpa/molmoweb';

/** Chrome's captureVisibleTab accepts only this pattern (site access is not enough). It also covers the MolmoWeb server. */
const MOLMO_ACCESS = { origins: ['<all_urls>'] };

/** Access MolmoWeb needs: tab screenshots and its server (optional permission, asked on a click). */
async function allowMolmo(): Promise<boolean> {
  try {
    return (await chrome.permissions.contains(MOLMO_ACCESS)) || (await chrome.permissions.request(MOLMO_ACCESS));
  } catch {
    return false;
  }
}

type MolmoState = { kind: 'checking' } | { kind: 'ok'; model?: string; at: number } | { kind: 'down'; reason: string; at: number } | { kind: 'no-permission' };

/** Live connection indicator: checked on open, every 30 s, and on "Test connection". */
function MolmoStatus({ serverUrl, onTestError }: { serverUrl: string; onTestError: (m: string) => void }) {
  const [state, setState] = useState<MolmoState>({ kind: 'checking' });
  const latest = useRef(0);
  const check = useCallback(async () => {
    const run = ++latest.current; // an older, slower answer must not replace a newer one
    const show = (next: MolmoState) => run === latest.current && setState(next);
    try {
      new URL(serverUrl);
    } catch {
      show({ kind: 'down', reason: tr('URL tidak valid', 'Invalid URL'), at: Date.now() });
      return;
    }
    // Background checks never prompt; without permission the user grants it with the button.
    if (!(await chrome.permissions.contains(MOLMO_ACCESS))) {
      show({ kind: 'no-permission' });
      return;
    }
    setState((s) => (s.kind === 'ok' || s.kind === 'down' ? s : { kind: 'checking' }));
    const h = await molmoHealth(serverUrl);
    show(h.ok ? { kind: 'ok', model: h.model, at: Date.now() } : { kind: 'down', reason: h.reason ?? 'unknown', at: Date.now() });
  }, [serverUrl]);

  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), 30_000);
    return () => clearInterval(timer);
  }, [check]);

  const dot = state.kind === 'ok' ? 'bg-success' : state.kind === 'down' ? 'bg-destructive' : state.kind === 'no-permission' ? 'bg-warning' : 'bg-muted-foreground animate-pulse';
  const label =
    state.kind === 'ok' ? `${tr('Terhubung', 'Connected')} — ${state.model ?? (tr('model tidak diketahui', 'model unknown'))}`
    : state.kind === 'down' ? `${tr('Tidak terjangkau', 'Not reachable')} · ${state.reason}`.slice(0, 80)
    : state.kind === 'no-permission' ? tr('Klik Uji koneksi untuk memberi izin', 'Permission needed. Click Test connection.')
    : tr('Memeriksa…', 'Checking…');
  const at = state.kind === 'ok' || state.kind === 'down' ? ` · ${new Date(state.at).toLocaleTimeString(locale())}` : '';

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        onClick={async () => {
          if (!(await allowMolmo())) return onTestError(tr('Izin untuk MolmoWeb tidak diberikan', 'Permission for MolmoWeb was not granted'));
          setState({ kind: 'checking' });
          await check();
        }}
      >
        {tr('Uji koneksi', 'Test connection')}
      </Button>
      <span className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden />
        <span>{label}</span>
        <span className="text-muted-foreground">{at}</span>
      </span>
    </div>
  );
}

const TIMEZONES = [
  ['Asia/Jakarta', 'WIB (Jakarta)'], ['Asia/Makassar', 'WITA (Makassar)'], ['Asia/Jayapura', 'WIT (Jayapura)'], ['Asia/Singapore', 'Singapore'], ['UTC', 'UTC'],
];

function Backup() {
  const toast = useToast();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [withKeys, setWithKeys] = useState(false);
  const [busy, setBusy] = useState(false);

  const doExport = async () => {
    setBusy(true);
    try {
      const url = URL.createObjectURL(await exportAll({ includeApiKeys: withKeys }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `socialpilot-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000); // large backups need time to download
      setOpen(false);
    } catch (e) {
      toast(`${tr('Ekspor gagal', 'Export failed')} · ${(e as Error).message.slice(0, 120)}`, 'err');
    } finally {
      setBusy(false);
    }
  };
  const doImport = async (f: File | undefined) => {
    if (fileRef.current) fileRef.current.value = ''; // the same file can be chosen again
    if (!f) return;
    const ok = await confirm({
      title: tr('Pulihkan cadangan ini?', 'Restore this backup?'),
      description: tr(
        `Berkas: ${f.name}\n\nData dari cadangan ditambahkan. Data dengan ID yang sama dan pengaturan aplikasi diganti dengan isi cadangan. Sebaiknya ekspor data saat ini dulu.`,
        `File: ${f.name}\n\nData of the backup is added. Items with the same ID and the app settings are replaced by the backup. Export your current data first to be safe.`,
      ),
      confirmLabel: tr('Pulihkan', 'Restore'),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await importAll(f);
      toast(tr(
        `Berhasil memulihkan ${r.posts} postingan, ${r.media} berkas media${r.settings ? ', dan pengaturan' : ''}`,
        `Restored: ${r.posts} posts, ${r.media} media files${r.settings ? ', settings' : ''}`,
      ));
    } catch (e) {
      toast(`${tr('Impor ditolak', 'Import rejected')} · ${(e as Error).message.slice(0, 120)}`, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5 sm:p-6">
      <CardTitle className="mb-3 flex items-center gap-2">
        <DatabaseBackup className="h-5 w-5 text-primary" aria-hidden /> {tr('Cadangan data', 'Backup')}
      </CardTitle>
      <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
        {tr('Cadangan mencakup data semua project, berkas media, dan pengaturan.', 'Backups include the data of all projects, media files and settings.')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => { setWithKeys(false); setOpen(true); }}>
          <Download className="h-4 w-4" /> {tr('Ekspor JSON', 'Export JSON')}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
          <Upload className="h-4 w-4" /> {tr('Impor JSON', 'Import JSON')}
        </Button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void doImport(e.target.files?.[0])} />
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title={tr('Ekspor cadangan', 'Export backup')}>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={withKeys} onChange={(e) => setWithKeys(e.target.checked)} />
          <span>
            {tr('Sertakan kunci API AI', 'Include AI API keys')}
            <span className="block text-xs text-muted-foreground">
              {tr('Jaga kerahasiaan berkasnya: siapa pun yang memilikinya bisa memakai kunci Anda. Tanpa ini, Anda perlu mengisi kunci lagi setelah memulihkan di komputer lain.', 'Keep the file private: anyone who has it can use your keys. Without this you enter the keys again after restoring on another computer.')}
            </span>
          </span>
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>{tr('Batal', 'Cancel')}</Button>
          <Button disabled={busy} onClick={() => void doExport()}>{busy ? tr('Menyiapkan…', 'Preparing…') : tr('Unduh cadangan', 'Download backup')}</Button>
        </div>
      </Dialog>
    </Card>
  );
}

export function SettingsPage() {
  const { settings, update, brand } = useProject();
  const toast = useToast();
  const [view, setView] = useState<'basic' | 'advanced'>('basic');
  if (!settings) return <PageSkeleton />;
  const denied = () => toast(tr('Izin untuk MolmoWeb tidak diberikan', 'Permission for MolmoWeb was not granted'), 'err');
  const project = brand?.name ?? 'project';
  const zones = TIMEZONES.some(([z]) => z === settings.timezone) ? TIMEZONES : [...TIMEZONES, [settings.timezone, settings.timezone]];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label={tr('Bagian pengaturan', 'Settings section')}
          value={view}
          onChange={setView}
          items={[{ value: 'basic', label: tr('Dasar', 'Basic') }, { value: 'advanced', label: tr('Lanjutan', 'Advanced') }]}
        />
        <a href="#/autopilot" className="text-sm text-primary underline">{tr('Pengaturan Autopilot', 'Autopilot settings')}</a>
      </div>

      {view === 'basic' ? (
        <>
          <Card className="p-5 sm:p-6">
            <CardTitle className="mb-5 flex items-center gap-2">
              <SlidersHorizontal className="h-5 w-5 text-primary" aria-hidden /> {tr('Umum', 'General')}
            </CardTitle>
            <div className="grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">
              <Field label={tr('Bahasa aplikasi', 'Language')}>
                <Select value={settings.language} onChange={(e) => update({ language: e.target.value as Language })}>
                  <option value="id">Bahasa Indonesia</option>
                  <option value="en">English</option>
                </Select>
              </Field>
              <Field label={tr('Tema', 'Theme')}>
                <Select value={settings.theme} onChange={(e) => update({ theme: e.target.value as Settings['theme'] })}>
                  <option value="system">{tr('Ikuti sistem', 'System')}</option>
                  <option value="light">{tr('Terang', 'Light')}</option>
                  <option value="dark">{tr('Gelap', 'Dark')}</option>
                </Select>
              </Field>
              <Field label={tr('Zona waktu', 'Timezone')} hint={tr(`Untuk jadwal ${project}`, `For the schedule of ${project}`)}>
                <Select value={settings.timezone} onChange={(e) => update({ timezone: e.target.value })}>
                  {zones.map(([z, name]) => (
                    <option key={z} value={z}>{name}</option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-center justify-between gap-3 rounded-md bg-muted/60 px-3 py-2.5 text-sm sm:col-span-2 xl:col-span-3">
                <span>
                  {tr('Pilih gambar otomatis jika postingan belum punya', 'Pick an image if a post has none')}
                  <span className="block text-xs text-muted-foreground">{tr(`Dari Pustaka Media ${project}`, `From the Media Library of ${project}`)}</span>
                </span>
                <Switch checked={settings.autoPickMedia} onChange={(v) => update({ autoPickMedia: v })} label={tr('Pilih gambar otomatis', 'Auto-pick image')} />
              </div>
            </div>
          </Card>
          <Backup />
        </>
      ) : (
        <>
          <Card className="p-5 sm:p-6">
            <CardTitle className="mb-1 flex items-center gap-2">
              <Gauge className="h-5 w-5 text-primary" aria-hidden /> {tr('Jeda antarpostingan', 'Time between posts')}
            </CardTitle>
            <p className="mb-5 text-sm text-muted-foreground">{tr(`Berlaku untuk ${project}. Jeda yang terlalu pendek membuat akun lebih mudah dianggap spam.`, `For ${project}. Posting too often makes an account look like spam.`)}</p>
            <div className="grid items-start gap-5 sm:grid-cols-2">
              <Field label={tr('Jeda minimum per platform (menit)', 'Minimum platform gap (min)')} hint={tr('Minimal 10', 'At least 10')}>
                <NumberInput min={10} max={1440} value={settings.minGapMinutes} onCommit={(v) => update({ minGapMinutes: v })} />
              </Field>
              <Field label={tr('Jeda antargrup Facebook (menit)', 'Facebook group gap (min)')} hint={tr('Minimal 15', 'At least 15')}>
                <NumberInput min={15} max={1440} value={settings.groupGapMinutes} onCommit={(v) => update({ groupGapMinutes: v })} />
              </Field>
            </div>
          </Card>
          <LearnedRules settings={settings} update={update} />
          <Card className="p-5 sm:p-6">
            <CardTitle className="mb-3 flex items-center gap-2">
              <Bot className="h-5 w-5 text-primary" aria-hidden /> {tr('MolmoWeb untuk Threads', 'MolmoWeb fallback (Threads)')}
            </CardTitle>
            <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
              {tr(
                'Jika tombol Threads berpindah, MolmoWeb membaca tampilan halaman untuk melanjutkan pengiriman teks atau balasan tanpa gambar. Setelah itu, aplikasi memeriksa hasilnya di linimasa. Jika dimatikan, MolmoWeb tidak dipakai sama sekali.',
                'If a Threads button moves, MolmoWeb reads the screen to send text posts or replies without images. The app then verifies the result in the feed. When off, MolmoWeb is never used.',
              )}
            </p>
            <div className="grid items-start gap-5 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 text-sm">
                {tr('Aktifkan MolmoWeb', 'Enable MolmoWeb')}
                <Switch
                  checked={settings.molmoweb.enabled}
                  onChange={async (v) => {
                    // Screenshots need a permission that is not granted at install: ask for it when MolmoWeb is turned on.
                    if (v && !(await allowMolmo())) return denied();
                    await update({ molmoweb: { enabled: v } });
                  }}
                  label={tr('Aktifkan MolmoWeb', 'Enable MolmoWeb')}
                />
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                {tr('Selalu kirim komentar lewat MolmoWeb', 'Always send comments with MolmoWeb')}
                <Switch
                  checked={settings.molmoweb.enabled && !!settings.molmoweb.alwaysForReplies}
                  disabled={!settings.molmoweb.enabled}
                  onChange={(v) => update({ molmoweb: { alwaysForReplies: v } })}
                  label={tr('Selalu gunakan MolmoWeb untuk komentar', 'Always MolmoWeb for comments')}
                />
              </div>
              <Field label={tr('URL server agen', 'Agent server URL')}>
                <DraftInput
                  value={settings.molmoweb.serverUrl}
                  onCommit={async (serverUrl) => {
                    await update({ molmoweb: { serverUrl } });
                    if (settings.molmoweb.enabled && !(await allowMolmo())) denied();
                  }}
                />
              </Field>
              <Field label={tr('Langkah maksimum per percobaan', 'Max steps per attempt')}>
                <NumberInput min={3} max={30} value={settings.molmoweb.maxSteps} onCommit={(v) => update({ molmoweb: { maxSteps: v } })} />
              </Field>
              <div className="sm:col-span-2">
                <MolmoStatus serverUrl={settings.molmoweb.serverUrl} onTestError={(m) => toast(m, 'err')} />
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
