import { useEffect, useState, type ReactNode } from 'react';
import { Bot, CalendarClock, MessageCircle, PanelsTopLeft, WandSparkles } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatInTimeZone } from 'date-fns-tz';
import { Badge, Button, Card, CardTitle, Field, Input, NumberInput, Select, Switch } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { db } from '@/services/storage/db';
import { CONTENT_TYPES } from '@/services/content/prompts';
import { dailyCapacity, dailyPlanStatus, MAX_POSTS_PER_DAY, platformTarget, previewDay, type DailyPlanStatus } from '@/services/autopilot/planner';
import { platformLabel } from '@/lib/platform';
import { modelBadges } from './ProviderCard';
import type { Language, ProviderId, QueueItem } from '@/types/models';


function Control({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col justify-end gap-2 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
      {label}
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

/** Number setting: saves on blur or Enter, and keeps the saved value when the new one is wrong. */
function Amount({ label, ...p }: { label: string } & React.ComponentProps<typeof NumberInput>) {
  return <Field label={label} className="flex flex-col justify-end [&>label]:text-sm [&>label]:text-foreground"><NumberInput {...p} /></Field>;
}

export function AutopilotSettings() {
  const [section, select] = useState('schedule');
  const [dailyDraft, editDaily] = useState<string>();
  const { settings, update, projectId, owns } = useProject();
  const [preview, setPreview] = useState<QueueItem[]>();
  const [day, setDay] = useState<DailyPlanStatus>();
  const models = useLiveQuery(() => db.models.toArray(), []) ?? [];
  const slots = useLiveQuery(() => db.queue.where('kind').equals('slot').filter(owns).sortBy('runAt'), [owns]) ?? [];
  const posted = useLiveQuery(() => db.posts.where('status').anyOf('scheduled', 'published', 'failed').filter(owns).count(), [owns]);
  useEffect(() => {
    let current = true;
    if (projectId) void dailyPlanStatus(projectId).then((d) => { if (current) setDay(d); });
    return () => { current = false; };
  }, [projectId, settings, slots.length, posted]);
  useEffect(() => setPreview(undefined), [projectId, settings]); // a preview of older settings would mislead
  if (!settings) return null;
  const a = settings.autopilot;
  const target = Number(dailyDraft ?? a.postsPerDay);
  const invalid = !Number.isInteger(target) || target < 1 || target > MAX_POSTS_PER_DAY;
  const { gap, capacity, offset } = dailyCapacity(settings);
  const separate = !!(a.platformTargets?.threads || a.platformTargets?.facebook);
  // While typing, the new number counts for platforms that follow the general target.
  const highest = separate ? Math.max(platformTarget(settings, 'threads'), platformTarget(settings, 'facebook')) : target;
  const set = (patch: Partial<typeof a>) => update({ autopilot: patch });
  const selected = a.model ? models.find((m) => m.providerId === a.model!.providerId && m.id === a.model!.modelId) : undefined;
  const eligible = models.filter((m) => a.allowPaid || m.providerId === 'ollama' || m.isFree);

  const id = settings.language === 'id';
  const t = (indo: string, en: string) => id ? indo : en;
  const sections = [
    ['schedule', CalendarClock, t('Jadwal', 'Schedule')],
    ['content', PanelsTopLeft, t('Konten', 'Content')],
    ['comments', MessageCircle, t('Interaksi', 'Engagement')],
    ['models', Bot, t('Model & biaya', 'Models & cost')],
  ] as const;

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="mb-0 flex items-center gap-2">
          <WandSparkles className="h-5 w-5 text-primary" />
          Autopilot
          {a.enabled ? a.paused ? <Badge tone="warning">{t('Dijeda', 'Paused')}</Badge> : <Badge tone="success">{t('Aktif', 'On')}</Badge> : <Badge>{t('Nonaktif', 'Off')}</Badge>}
        </CardTitle>
        <div className="flex flex-wrap gap-2">
          {a.enabled && <Toggle label={t('Jeda', 'Pause')} checked={a.paused} onChange={(paused) => set({ paused })} />}
          <Toggle label={t('Aktifkan Autopilot', 'Enable autopilot')} checked={a.enabled} onChange={(enabled) => set({ enabled })} />
        </div>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {t('Autopilot menulis dan menerbitkan postingan dari informasi merek dan ide tersimpan.', 'Autopilot creates and publishes posts using brand knowledge and saved ideas.')}
      </p>
      <div className="relative my-5 flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
        <div>
          <h4 className="flex items-center gap-2 pr-12 text-sm font-semibold sm:pr-0">
            <Bot className="h-5 w-5 shrink-0 text-primary" /> {t('Multi-agent · Penulis dan Editor', 'Multi-agent · Writer and Editor')}
          </h4>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('Editor memeriksa setiap draf postingan yang lolos pemeriksaan dasar. Setiap tinjauan memakai satu panggilan AI tambahan. Draf tanpa persetujuan Editor dilewati.',
              'The Editor reviews each post draft that passes basic checks. Each review adds one AI call. Unapproved drafts are skipped.')}
          </p>
          <a className="mt-2 inline-block text-sm font-medium text-primary hover:underline" href="#/agents">
            {t('Kelola model dan aktivitas Tim AI', 'Manage AI team models and activity')} →
          </a>
        </div>
        <div className="absolute right-4 top-4 flex sm:static">
          <Switch label="Multi-agent" checked={a.multiAgent} onChange={(multiAgent) => set({ multiAgent })} />
        </div>
      </div>
      <div className="mb-5 flex flex-wrap gap-1 border-b border-border pb-2">
        {sections.map(([key, Icon, title]) => (
          <button key={key} type="button" aria-pressed={section === key} onClick={() => select(key)}
            className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium ${section === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}>
            <Icon className="h-4 w-4" /> {title}
          </button>
        ))}
      </div>
      {section === 'schedule' && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            {(['threads', 'facebook', 'fbgroup'] as const).map((key) => (
              <Toggle key={key} label={{ threads: 'Threads', facebook: 'Facebook', fbgroup: t('Grup Facebook', 'Facebook Groups') }[key]}
                checked={a.platforms[key]} onChange={(v) => set({ platforms: { ...a.platforms, [key]: v } })} />
            ))}
          </div>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 dark:[color-scheme:dark]">
            <Control label={t('Mulai', 'Start') + ' (' + settings.timezone + ')'}>
              <Input type="time" value={a.windowStart} onChange={(e) => set({ windowStart: e.target.value })} />
            </Control>
            <Control label={t('Selesai', 'End')}>
              <Input type="time" value={a.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} />
            </Control>
            <Amount label={t('Jeda Facebook setelah Threads (menit)', 'Facebook after Threads (min)')} min={0} max={720} value={a.facebookOffsetMinutes} onCommit={(v) => void set({ facebookOffsetMinutes: v })} />
            <Control label={t('Postingan per hari (Threads / Halaman FB)', 'Posts per day (Threads / Facebook Page)')}>
              <Input type="number" min={1} max={MAX_POSTS_PER_DAY} step={1} value={dailyDraft ?? a.postsPerDay}
                aria-invalid={invalid} aria-describedby="daily-capacity"
                onChange={(e) => editDaily(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                onBlur={() => {
                  if (invalid || dailyDraft === undefined) return;
                  if (target !== a.postsPerDay) void set({ postsPerDay: target });
                  editDaily(undefined);
                }} />
            </Control>
            <Amount label={t('Postingan grup per hari (grup berbeda)', 'FB Group posts per day (different groups)')} min={1} max={5} disabled={!a.platforms.fbgroup} value={a.groupPostsPerDay ?? 1} onCommit={(v) => void set({ groupPostsPerDay: v })} />
            <Amount label={t('Waktu tinjau (menit)', 'Review window (minutes)')} min={0} max={240} value={a.reviewWindowMinutes} onCommit={(v) => void set({ reviewWindowMinutes: v })} />
          </div>
          <div id="daily-capacity" role="status" className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
            {invalid ? t(`Masukkan 1–144. Target tersimpan tetap ${a.postsPerDay}.`, `Enter 1–144. Saved target remains ${a.postsPerDay}.`) :
              t(`Target ${highest} dari maksimal 144 per platform. Kapasitas jadwal ${capacity} per hari dengan jeda ${gap} menit`,
                `Target ${highest} of up to 144 per platform. Schedule capacity is ${capacity} per day with a ${gap}-minute gap`) +
              (offset ? t(` dan jeda Facebook ${offset} menit.`, ` and a Facebook delay of ${offset} minutes.`) : '.')}
            {!invalid && highest > capacity && (
              <p className="mt-1 font-medium">
                {t(`Hanya ${capacity} slot per platform yang muat. Perpanjang jam aktif atau sesuaikan jeda di Umum (minimal 10 menit).`,
                  `Only ${capacity} slots fit per platform. Extend the window or adjust the gap in General (minimum 10 minutes).`)}
              </p>
            )}
            <p className="mt-1 text-muted-foreground">
              {t('Kapasitas adalah batas teknis, bukan saran. Untuk kebanyakan usaha, beberapa postingan yang bermanfaat per hari lebih baik.', 'Capacity is a technical limit, not advice. For most businesses a few useful posts per day work better.')}
            </p>
          </div>
          <Toggle label={t('Target berbeda untuk Threads dan Halaman Facebook', 'Different targets for Threads and the Facebook Page')} checked={separate}
            onChange={(v) => void set({ platformTargets: v ? { threads: a.postsPerDay, facebook: a.postsPerDay } : { threads: 0, facebook: 0 } })} />
          {separate && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Amount label={t('Target Threads', 'Threads target')} min={1} max={MAX_POSTS_PER_DAY} disabled={!a.platforms.threads} value={a.platformTargets?.threads || a.postsPerDay} onCommit={(threads) => void set({ platformTargets: { threads } })} />
              <Amount label={t('Target Halaman Facebook', 'Facebook Page target')} min={1} max={MAX_POSTS_PER_DAY} disabled={!a.platforms.facebook} value={a.platformTargets?.facebook || a.postsPerDay} onCommit={(facebook) => void set({ platformTargets: { facebook } })} />
            </div>
          )}
          {day && (
            <div className="text-sm">
              <h4 className="mb-2 font-medium">{t('Hari ini', 'Today')}</h4>
              {day.reason && <p className="mb-2 text-warning">{day.reason}</p>}
              <ul className="space-y-1 text-muted-foreground">
                {Object.entries(day.platforms).map(([key, d]) => (
                  <li key={key}>{platformLabel(key as QueueItem['platform'])}: {t(
                    `target ${d.target}, terjadwal ${d.planned}, menunggu ${d.waiting}, terbit ${d.published}, gagal ${d.failed}`,
                    `target ${d.target}, planned ${d.planned}, waiting ${d.waiting}, published ${d.published}, failed ${d.failed}`)}</li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <Button variant="outline" disabled={!projectId} onClick={() => projectId && void previewDay(projectId, settings).then(setPreview)}>{t('Pratinjau jadwal harian', 'Preview daily schedule')}</Button>
            {preview && (
              <div role="region" aria-label={t('Pratinjau jadwal harian', 'Preview daily schedule')} className="mt-3 rounded-lg border border-border p-3 text-sm">
                <p className="mb-2">{preview.length
                  ? t(`${preview.length} slot untuk besok. Ini hanya pratinjau, tidak ada yang disimpan.`, `${preview.length} slots for tomorrow. Preview only, nothing is saved.`)
                  : t('Tidak ada slot dengan pengaturan ini.', 'No slots with these settings.')}</p>
                <ol className="flex max-h-64 flex-wrap gap-2 overflow-y-auto text-muted-foreground">
                  {preview.map((q) => <li key={q.id} className="rounded-md bg-muted px-2 py-1">{formatInTimeZone(q.runAt, settings.timezone, 'HH:mm')} · {platformLabel(q.platform)}</li>)}
                </ol>
              </div>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {t('Postingan terbit otomatis setelah waktu tinjau habis kecuali Anda menolaknya. Pilih 0 untuk langsung masuk antrean terbit.',
              'Posts publish automatically after the review window unless rejected. Set 0 to queue immediately.')}
          </p>
          <Toggle label={t('Kirim ringkasan harian setelah jam aktif', 'Daily summary notification (after the window ends)')} checked={a.dailySummary !== false} onChange={(v) => set({ dailySummary: v })} />
          {a.enabled && (
            <div className="border-t border-border pt-4 text-sm">
              <h4 className="mb-2 font-medium">{t('Jadwal berikutnya', 'Upcoming slots')}</h4>
              <div className="flex flex-wrap gap-2 text-muted-foreground">
                {slots.length ? slots.slice(0, 8).map((s) => (
                  <span key={s.id} className="rounded-md bg-muted px-2 py-1">
                    {s.platform === 'threads' ? 'Threads' : s.platform === 'fbgroup' ? t('Grup FB', 'FB Group') : 'Facebook'}
                    {' · '}{formatInTimeZone(s.runAt, settings.timezone, 'dd/MM HH:mm')}
                  </span>
                )) : t('Jadwal disusun dalam satu menit saat Chrome terbuka.', 'Planned within a minute while Chrome is open.')}
              </div>
            </div>
          )}
        </div>
      )}
      {section === 'content' && (
        <div className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2">
            <Control label={t('Bahasa konten', 'Post language')}>
              <Select value={a.language} onChange={(e) => set({ language: e.target.value as Language })}>
                <option value="id">Indonesia</option>
                <option value="en">English</option>
              </Select>
            </Control>
            <Toggle label={t('Tambahkan tautan situs dengan UTM di Threads', 'Threads: add website link with UTM (from Knowledge Base)')} checked={a.ctaLink !== false} onChange={(v) => set({ ctaLink: v })} />
            <Toggle label={t('Lampirkan gambar dari pustaka', 'Attach images from library')} checked={a.attachMedia} onChange={(v) => set({ attachMedia: v })} />
            <Toggle label={t('Gunakan AI untuk memilih gambar sesuai teks', 'AI picks the image that fits the text')} checked={a.aiImagePick !== false} onChange={(v) => set({ aiImagePick: v })} />
            <Toggle label={t('Pelajari interaksi dari profil Threads setiap hari', 'Learn from engagement (reads your Threads profile daily)')} checked={a.learnFromEngagement !== false} onChange={(v) => set({ learnFromEngagement: v })} />
            <Toggle label={t('Gunakan jam terbaik berdasarkan interaksi', 'Post at the best hours (learned from engagement)')} checked={a.bestTimes !== false} onChange={(v) => set({ bestTimes: v })} />
            <Toggle label={t('Olah ulang postingan populer berusia lebih dari 30 hari', 'Recycle top posts older than 30 days (new angle)')} checked={a.recycle !== false} onChange={(v) => set({ recycle: v })} />
          </div>
          <h4 className="text-sm font-medium">{t('Rotasi jenis konten', 'Content-type rotation')}</h4>
          <div className="flex flex-wrap gap-1.5">
            {CONTENT_TYPES.map((c) => {
              const on = a.contentTypes.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set({ contentTypes: on ? a.contentTypes.filter((x) => x !== c.id) : [...a.contentTypes, c.id] })}
                  className={`rounded-full border px-2.5 py-1.5 text-sm ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}
                >
                  {id ? c.id_ : c.en}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {section === 'comments' && (
        <div className="space-y-4">
          <Toggle label={t('Komentar otomatis di Threads', 'Automatic Threads comments')} checked={settings.comments.enabled} onChange={(enabled) => update({ comments: { enabled } })} />
          <p className="text-sm text-muted-foreground">
            {t('Setiap sesi dapat mengantrekan hingga tiga komentar tanpa persetujuan pada postingan yang relevan dengan topik aktif.',
              'Each search session can queue up to three comments without approval on posts relevant to enabled topics.')}
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <Amount label={t('Batas komentar per hari', 'Maximum comments per day')} min={0} max={50} value={settings.comments.dailyLimit} onCommit={(v) => void update({ comments: { dailyLimit: v } })} />
            <Amount label={t('Jeda antarsesi pencarian (menit)', 'Minimum search session gap (minutes)')} min={30} max={1440} value={settings.comments.gapMinutes} onCommit={(v) => void update({ comments: { gapMinutes: v } })} />
            <Toggle label={t('Balas komentar di postingan Threads sendiri', 'Reply to comments on own Threads posts')}
              checked={a.ownReplies !== false} onChange={(ownReplies) => set({ ownReplies })} />
            <Amount label={t('Batas balasan per hari', 'Maximum replies per day')} min={1} max={20} value={a.ownRepliesPerDay ?? 10} onCommit={(v) => void set({ ownRepliesPerDay: v })} />
          </div>
        </div>
      )}
      {section === 'models' && (
        <div className="space-y-5">
            <Control label={t('Model Autopilot', 'Autopilot model')}>
                <Select
                  value={a.model ? `${a.model.providerId}|${a.model.modelId}` : ''}
                  onChange={(e) => {
                    const [providerId, ...rest] = e.target.value.split('|');
                    set({ model: e.target.value ? { providerId: providerId as ProviderId, modelId: rest.join('|') } : undefined });
                  }}
                >
                  <option value="">{t('Otomatis sesuai prioritas penyedia', 'Use router priority')}</option>
                  {eligible.map((m) => (
                    <option key={`${m.providerId}|${m.id}`} value={`${m.providerId}|${m.id}`}>
                      {m.providerId}: {m.name}
                    </option>
                  ))}
                </Select>
                {selected && <div className="mt-1 flex gap-1">{modelBadges(selected)}</div>}
            </Control>
          <div className="grid gap-4 md:grid-cols-2">
            <Toggle label={t('Izinkan model berbayar', 'Allow paid models for autopilot')} checked={a.allowPaid} onChange={(v) => set({ allowPaid: v })} />
            <Amount label={t('Batas harian Autopilot (USD)', 'Autopilot daily cap (USD)')} min={0} step={0.1} integer={false} disabled={!a.allowPaid} value={a.dailyCapUsd} onCommit={(v) => void set({ dailyCapUsd: v })} />
          </div>
        </div>
      )}
    </Card>
  );
}
