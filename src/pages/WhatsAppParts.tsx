import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bot, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { Button, Card, Field, Input } from '@/components/ui';
import type { DeepPartial } from '@/services/storage/settings';
import type { Brand, Settings, WhatsAppSettings } from '@/types/models';
import type { AutomationStatus, LeadStage, Thread } from '@/services/whatsapp/inbox';
import { PAUSED, type InboxEvent } from '@/services/whatsapp/inboxAutopilot';
import type { WebProgress } from '@/services/whatsapp/webAutopilot';
import { privacyOf, setExternalConsent } from '@/services/whatsapp/privacy';
import { SESSION_KEY, clearOutcome, getOutcome, getRunning, sharedSession, stopEverywhere, subscribeRunning, type SharedSession } from '@/services/whatsapp/running';
import { keepAwake, showBeside } from '@/services/whatsapp/web';
import { accountClaims } from '@/services/whatsapp/session';

export type WaView = 'inbox' | 'customers' | 'leads' | 'settings';
export interface WaContext {
  brand: Brand;
  settings: Settings;
  /** saves WhatsApp settings of this project */
  save: (patch: DeepPartial<WhatsAppSettings>) => Promise<void>;
  id: boolean;
  t: (id: string, en: string) => string;
  compact: boolean;
  go: (view: WaView, conversationId?: string) => void;
  /** address of a dashboard page; the side panel opens it in a tab */
  link: (hash: string) => { href: string; target?: string; rel?: string };
}
type T = WaContext['t'];

export const stageLabels = (t: T): Record<LeadStage, string> => ({
  new: t('Baru', 'New'), interested: t('Berminat', 'Interested'), trial: t('Uji coba', 'Trial'),
  negotiation: t('Pertimbangan', 'Considering'), won: t('Pelanggan', 'Customer'), closed: t('Selesai', 'Closed'),
});
const statusLabels = (t: T): Record<AutomationStatus, string> => ({
  copilot: 'Copilot', autopilot: 'Autopilot', admin: t('Perlu admin', 'Needs admin'), stopped: 'STOP', check: t('Perlu dicek', 'Check needed'),
});
export const statusOf = (row: Thread, t: T) => ({
  label: row.admin && row.automationStatus === 'copilot' ? t('Perlu admin', 'Needs admin') : statusLabels(t)[row.automationStatus],
  tone: row.admin ? 'warning' as const : row.automationStatus === 'autopilot' ? 'success' as const : 'default' as const,
});
export const when = (at: number, id: boolean) => new Date(at).toLocaleString(id ? 'id-ID' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
export const linkClass = 'font-medium text-primary underline-offset-4 hover:underline';

export function useRunning() {
  return useSyncExternalStore(subscribeRunning, getRunning);
}

function eventLabel(e: InboxEvent | WebProgress, t: T): string {
  if ('phase' in e) {
    return e.phase === 'paused' ? t('Dijeda: tab WhatsApp tidak terlihat. Lanjut otomatis saat tabnya terlihat lagi.', 'Paused: the WhatsApp tab is not visible. It continues when you show it again.') :
      e.phase === 'offline' ? t('AI tidak merespons. Dicoba lagi otomatis; pastikan Ollama atau penyedia AI aktif.', 'The AI does not respond. Trying again automatically; make sure Ollama or your AI provider is running.') :
      e.phase === 'writing' ? t('AI sedang menyusun dan memeriksa jawaban…', 'Writing and checking a reply…') :
      e.phase === 'clicked' ? t('Tombol kirim diklik. Periksa status pesan di WhatsApp.', 'Send button clicked. Check the message status in WhatsApp.') :
      t('Menunggu pesan baru', 'Waiting for new messages');
  }
  switch (e.kind) {
    case 'opening': return t(`Membuka ${e.contact}…`, `Opening ${e.contact}…`);
    case 'writing': return t(`Menyusun balasan untuk ${e.contact}…`, `Writing a reply for ${e.contact}…`);
    case 'sent': return t(`Tombol kirim diklik untuk ${e.contact}. Periksa status pesan di WhatsApp.`, `Send button clicked for ${e.contact}. Check the message status in WhatsApp.`);
    case 'skipped': return t(`Dilewati ${e.contact}: ${e.reason}`, `Skipped ${e.contact}: ${e.reason}`);
    case 'waiting': return e.reason;
    default: return t('Menunggu chat baru', 'Waiting for new chats');
  }
}

/** The running session of any window, always with the project it belongs to. */
export function SessionBanner({ brand, t }: Pick<WaContext, 'brand' | 't'>) {
  const own = useRunning();
  const outcome = useSyncExternalStore(subscribeRunning, getOutcome);
  const [shared, setShared] = useState<SharedSession>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let alive = true;
    const load = () => { setNow(Date.now()); void sharedSession().then((s) => { if (alive) setShared(s); }); };
    const onChange = (c: Record<string, unknown>) => { if (c[SESSION_KEY]) load(); };
    load();
    chrome.storage.onChanged.addListener(onChange);
    const timer = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(timer); chrome.storage.onChanged.removeListener(onChange); };
  }, [own]);

  const s = own ? { ...own.lock, count: own.count, kind: own.kind } : shared;
  if (!s) {
    if (outcome?.projectId !== brand.id) return null;
    return (
      <div role={outcome.failed ? 'alert' : 'status'} className={'flex items-start justify-between gap-2 rounded-lg p-3 ' + (outcome.failed ? 'bg-destructive/10 text-destructive' : 'bg-muted')}>
        <p className="min-w-0">{outcome.message}</p>
        <button type="button" aria-label={t('Tutup pesan', 'Dismiss message')} className="shrink-0 rounded p-1 hover:bg-card" onClick={clearOutcome}><X className="h-4 w-4" /></button>
      </div>
    );
  }
  const other = s.projectId !== brand.id;
  const paused = !!own && ('phase' in own.event ? own.event.phase === 'paused' : own.event.kind === 'waiting' && own.event.reason === PAUSED);
  const minutes = Math.max(0, Math.ceil((s.until - now) / 60_000));
  return (
    <div role="status" className={'flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 ' + (other ? 'border-warning/50 bg-warning/10' : 'border-success/50 bg-success/10')}>
      <div className="min-w-0 flex-1 basis-56 space-y-1">
        <strong className="flex items-center gap-2">
          {other ? <TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden /> : <Bot className="h-4 w-4 shrink-0 text-success" aria-hidden />}
          <span className="min-w-0 break-words">Autopilot · {s.projectName} · {s.accountId}</span>
        </strong>
        {other && <p>{t(`Sesi ini milik project ${s.projectName} dan tetap memakai pengetahuannya. Anda sedang membuka ${brand.name}.`,
          `This session belongs to project ${s.projectName} and keeps using its knowledge. You are viewing ${brand.name}.`)}</p>}
        {/* Contact names of another project stay out of this project's view. */}
        {own && !other && <p>{own.kind === 'chat' && own.lock.contact ? own.lock.contact + ' · ' : ''}{eventLabel(own.event, t)}</p>}
        {!own && <p>{t('Berjalan di jendela atau panel lain.', 'Running in another window or panel.')}</p>}
        <p className="text-muted-foreground">
          {t(`${s.count} kali tombol kirim diklik · sisa ${Math.max(0, s.maxReplies - s.count)} balasan · sisa ${minutes} menit`,
            `Send clicked ${s.count} times · ${Math.max(0, s.maxReplies - s.count)} replies left · ${minutes} minutes left`)}
        </p>
      </div>
      {paused && <Button onClick={() => void keepAwake().catch(() => false)}>{t('Tetap jalan walau tertutup', 'Keep running while covered')}</Button>}
      {paused && <Button variant="outline" onClick={() => void showBeside().catch(() => undefined)}>{t('Tampilkan WhatsApp di samping', 'Show WhatsApp beside this')}</Button>}
      <Button variant="destructive" onClick={() => void stopEverywhere()}>{t('Hentikan Autopilot', 'Stop Autopilot')}</Button>
    </div>
  );
}

export function AccountField({ ctx }: { ctx: WaContext }) {
  const { brand, settings, save, t } = ctx;
  const saved = settings.whatsapp.accountId ?? '';
  const [value, edit] = useState(saved);
  useEffect(() => edit(saved), [saved]);
  const claims = useLiveQuery(() => accountClaims(brand.id, value), [brand.id, value]) ?? [];
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save({ accountId: value.trim() }); }}>
      <Field label={t('Label akun WhatsApp', 'WhatsApp account label')}
        hint={t('Nama bebas untuk nomor yang dipakai project ini, misalnya "CS CuciQu". Autopilot hanya berjalan setelah label ini diisi.',
          'Any name for the number this project uses, e.g. "CuciQu support". Autopilot needs it.')}>
        <Input value={value} maxLength={60} onChange={(e) => edit(e.target.value)} />
      </Field>
      {claims.length > 0 && <p role="alert" className="rounded-md bg-warning/10 p-2 text-warning">
        {t(`Label ini juga dipakai project ${claims.join(', ')}. Pastikan hanya satu project yang membalas dari nomor ini.`,
          `Project ${claims.join(', ')} uses this label too. Only one project should answer from this number.`)}
      </p>}
      <Button type="submit" variant="outline" disabled={value.trim() === saved}>{t('Simpan label', 'Save label')}</Button>
    </form>
  );
}

/** Consent to send customer messages to an AI service outside this computer. */
export function usePrivacy({ brand, settings }: Pick<WaContext, 'brand' | 'settings'>) {
  const [version, bump] = useState(0);
  const privacy = useLiveQuery(() => privacyOf(brand.id), [brand.id, settings, version]);
  const consent = async (given: boolean) => { await setExternalConsent(brand.id, given); bump((n) => n + 1); };
  return { privacy, consent, blocked: !!privacy && !privacy.consent && !privacy.local && privacy.external.length > 0 };
}

export function ConsentCard({ ctx, privacy, consent }: { ctx: WaContext; privacy: ReturnType<typeof usePrivacy>['privacy']; consent: (given: boolean) => Promise<void> }) {
  const { t, brand } = ctx;
  if (!privacy) return null;
  const names = privacy.external.join(', ');
  return (
    <Card className="space-y-3">
      <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden />{t('Privasi pesan pelanggan', 'Customer message privacy')}</h2>
      {!privacy.external.length ? (
        <p>{t('Jawaban ditulis oleh Ollama di alamat yang Anda atur. Tidak ada penyedia AI luar yang aktif untuk WhatsApp.', 'Replies are written by Ollama at the address you set. No external AI provider is active for WhatsApp.')}</p>
      ) : (
        <>
          <p>{t(`Penyedia AI luar yang aktif: ${names}. Jika diizinkan, hingga 6 pesan terakhir dari chat (nomor telepon, email, dan tautan disamarkan) dapat dikirim ke sana untuk menyusun jawaban. Pastikan pelanggan Anda mengetahui dan menyetujuinya.`,
            `Active external AI providers: ${names}. If you allow it, up to 6 recent messages of a chat (phone numbers, emails and links are masked) can be sent there to write a reply. Make sure your customers know and agree.`)}</p>
          <p className="font-medium">{privacy.consent ? t(`Diizinkan untuk project ${brand.name}.`, `Allowed for project ${brand.name}.`) :
            privacy.local ? t('Belum diizinkan: hanya Ollama yang dipakai.', 'Not allowed: only Ollama is used.') :
            t('Belum diizinkan, dan Ollama belum siap: AI tidak dapat menjawab chat.', 'Not allowed, and Ollama is not ready: AI cannot answer chats.')}</p>
          <Button variant={privacy.consent ? 'outline' : 'default'} onClick={() => void consent(!privacy.consent)}>
            {privacy.consent ? t('Cabut izin', 'Withdraw permission') : t('Izinkan penyedia luar', 'Allow external providers')}
          </Button>
        </>
      )}
    </Card>
  );
}
