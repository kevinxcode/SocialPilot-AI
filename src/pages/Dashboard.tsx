import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatInTimeZone } from 'date-fns-tz';
import { enGB, id as idLocale } from 'date-fns/locale';
import { ArrowRight, BookOpen, CalendarDays, CheckCircle2, CircleDashed, PenLine, Rocket, RotateCw, Search, X, XCircle, type LucideIcon } from 'lucide-react';
import { Badge, Button, Card, Empty, PageSkeleton, Skeleton, type Tone } from '@/components/ui';
import { agentName, noData, number, relativeTime, runStatus, usd } from '@/components/labels';
import { usableTopics, useNotifications } from '@/hooks/useNotifications';
import { useProject } from '@/hooks/useProject';
import { currentLang, tr } from '@/i18n';
import type { Navigate } from '@/layouts/Sidebar';
import { platformLabel } from '@/lib/platform';
import { computeStats } from '@/services/analytics/stats';
import { startOfTodayMs } from '@/services/ai/CostGuard';
import { PROVIDER_LABELS, createProvider } from '@/services/ai/providers';
import { dailyPlanStatus, type DailyPlanStatus } from '@/services/autopilot/planner';
import { db } from '@/services/storage/db';
import { whatsappSummary } from '@/services/whatsapp/summary';
import type { AIUsage, Platform, ProviderId, ProviderStatus, Settings } from '@/types/models';
import { NoticeRow } from './Notifications';

const DAY = 86_400_000;
const INVITE_KEY = 'onboardingInviteDismissed';

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="flex flex-col">
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

const More = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <Button variant="ghost" size="sm" className="-mr-2 shrink-0 text-primary" onClick={onClick}>
    {children} <ArrowRight className="h-3.5 w-3.5" aria-hidden />
  </Button>
);

const TEXT: Record<Tone, string> = { default: '', success: 'text-success', warning: 'text-warning', danger: 'text-destructive', info: 'text-info' };
function Status({ label, value, tone = 'default', detail, action }: { label: string; value: string; tone?: Tone; detail?: ReactNode; action?: ReactNode }) {
  return (
    <Card className="flex flex-col">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-lg font-semibold leading-snug ${TEXT[tone]}`}>{value}</div>
      {detail && <div className="mt-1 text-xs text-muted-foreground">{detail}</div>}
      {action && <div className="mt-auto flex flex-wrap gap-2 pt-3">{action}</div>}
    </Card>
  );
}

/** Enabled providers in the order the router tries them. */
function providersInUse(s: Settings): ProviderId[] {
  const { mode, manualProvider, priority } = s.router;
  const order = mode === 'manual' ? (manualProvider ? [manualProvider] : []) : mode === 'offline' ? (['ollama'] as ProviderId[]) : priority;
  return order.filter((p) => s.providers[p]?.enabled);
}

export interface AiState {
  state: 'ok' | 'down' | 'unknown';
  model?: string;
  detail: string;
}

/** Does the AI answer? The newest of the last real call and the last passed test decides; older than a day = unknown. */
export function aiState(settings: Settings, last: AIUsage | undefined, statuses: ProviderStatus[], now: number): AiState {
  const inUse = providersInUse(settings);
  if (!inUse.length) return { state: 'down', detail: tr('Belum ada penyedia AI yang aktif.', 'No AI provider is switched on.') };
  const mine = statuses.filter((s) => inUse.includes(s.id));
  const passed = mine.filter((s) => s.lastTestOk && s.lastSuccessAt).sort((a, b) => b.lastSuccessAt! - a.lastSuccessAt!)[0];
  const passedAt = passed?.lastSuccessAt ?? 0;
  if (passed && passedAt > now - DAY && passedAt > (last?.at ?? 0))
    return {
      state: 'ok',
      model: `${passed.id}/${settings.providers[passed.id].model ?? tr('model otomatis', 'automatic model')}`,
      detail: tr(`Uji koneksi berhasil ${relativeTime(passedAt, now)}`, `Connection test passed ${relativeTime(passedAt, now)}`),
    };
  if (last && last.at > now - DAY) {
    const at = relativeTime(last.at, now);
    return {
      state: last.ok ? 'ok' : 'down',
      model: `${last.providerId}/${last.modelId}`,
      detail: last.ok ? tr(`Menjawab ${at}`, `Answered ${at}`) : tr(`Panggilan terakhir gagal ${at}`, `The last call failed ${at}`),
    };
  }
  const bad = mine.find((s) => s.lastTestOk === false);
  if (bad) return { state: 'down', detail: `${PROVIDER_LABELS[bad.id]}: ${bad.lastTestMessage ?? tr('uji koneksi gagal', 'connection test failed')}` };
  return { state: 'unknown', detail: tr('Belum dipakai dalam 24 jam terakhir.', 'Not used in the last 24 hours.') };
}

/** Tests the providers in order until one answers. Results are stored like on the AI Providers page. */
async function checkAi(settings: Settings): Promise<void> {
  for (const id of providersInUse(settings)) {
    const r = await createProvider(id, settings.providers[id]).test().catch((e: Error) => ({ ok: false, message: e.message, latencyMs: 0 }));
    await db.providers.put({
      ...((await db.providers.get(id)) ?? { id }),
      lastTestOk: r.ok,
      lastTestMessage: r.message,
      lastLatencyMs: r.latencyMs,
      ...(r.ok ? { lastSuccessAt: Date.now() } : { lastError: r.message }),
    });
    if (r.ok) return;
  }
}

/** Offers the setup guide until it is dismissed; never opens it by itself. */
function Invite({ navigate }: { navigate: Navigate }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    void chrome.storage.local.get(INVITE_KEY).then((r) => setHidden(!!r[INVITE_KEY]));
  }, []);
  if (hidden) return null;
  return (
    <Card className="flex flex-wrap items-center gap-3 border-primary/40 bg-primary/5">
      <Rocket className="h-5 w-5 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 basis-60">
        <div className="font-medium">{tr('Baru mulai? Ikuti panduan singkat.', 'New here? Follow the short guide.')}</div>
        <p className="text-sm text-muted-foreground">
          {tr('Atur bisnis, produk, AI, dan akun sosial langkah demi langkah. Setiap langkah bisa dilewati.', 'Set up your business, products, AI and social accounts step by step. Every step can be skipped.')}
        </p>
      </div>
      <Button size="sm" onClick={() => navigate('onboarding')}>{tr('Buka panduan', 'Open the guide')}</Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={tr('Tutup ajakan panduan', 'Dismiss the guide')}
        onClick={() => {
          setHidden(true);
          void chrome.storage.local.set({ [INVITE_KEY]: true });
        }}
      >
        <X className="h-4 w-4" />
      </Button>
    </Card>
  );
}

export function DashboardPage({ navigate }: { navigate: Navigate }) {
  const { settings, projectId, brand, owns, ready, tz } = useProject();
  const { visible, all, dismiss } = useNotifications();
  const [now, setNow] = useState(Date.now);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const today = startOfTodayMs(tz, now);

  const posts = useLiveQuery(async () => (await db.posts.toArray()).filter(owns), [owns]);
  const queue = useLiveQuery(async () => (await db.queue.orderBy('runAt').toArray()).filter(owns), [owns]);
  const accounts = useLiveQuery(async () => (await db.accounts.toArray()).filter(owns), [owns]);
  const groups = useLiveQuery(() => db.groups.filter((g) => owns(g) && g.enabled).count(), [owns]);
  const runs = useLiveQuery(() => db.agentRuns.orderBy('at').reverse().filter(owns).limit(100).toArray(), [owns]);
  const topics = useLiveQuery(async () => (await db.topicCandidates.toArray()).filter(owns), [owns]);
  const usage = useLiveQuery(() => db.aiUsage.where('at').aboveOrEqual(today).filter(owns).toArray(), [owns, today]);
  // The AI connection is shared, so a call of any project shows whether it works. Calls in flight do not count yet.
  const lastCall = useLiveQuery(async () => (await db.aiUsage.orderBy('at').reverse().filter((u) => u.ok || !u.estimated).first()) ?? null, []);
  const statuses = useLiveQuery(() => db.providers.toArray(), []);
  // `settings` is a dependency because the plan is made from settings, which IndexedDB does not watch.
  const plan = useLiveQuery(() => (projectId ? dailyPlanStatus(projectId, now) : undefined), [projectId, now, settings]);
  const wa = useLiveQuery(() => (projectId ? whatsappSummary(projectId).catch(() => null) : undefined), [projectId, now]);

  if (!ready || !settings || !posts || !queue || !accounts || !usage || !statuses || lastCall === undefined) return <PageSkeleton />;
  if (!brand)
    return (
      <Empty title={tr('Belum ada project', 'No project yet')} action={<Button onClick={() => navigate('projects', 'new')}>{tr('Buat project', 'Create a project')}</Button>}>
        {tr('Buat project untuk bisnis Anda supaya semua fitur bisa dipakai.', 'Create a project for your business to use every feature.')}
      </Empty>
    );

  const ap = settings.autopilot;
  const running = ap.enabled && !ap.paused && !settings.automation.pausedAll;
  const when = (at: number) => formatInTimeZone(at, tz, 'EEE d MMM, HH:mm', { locale: currentLang() === 'en' ? enGB : idLocale });
  const ai = aiState(settings, lastCall ?? undefined, statuses, now);

  const byId = new Map(posts.map((p) => [p.id, p]));
  const next = queue
    .map((q) => ({ q, post: q.postId ? byId.get(q.postId) : undefined }))
    .find(({ q, post }) => {
      if (q.kind === 'slot') return running;
      return !!post && ['scheduled', 'processing', 'verifying'].includes(post.status) && !post.paused && (post.source !== 'autopilot' || running);
    });
  const planRows = plan ? (Object.entries(plan.platforms) as [Platform, NonNullable<DailyPlanStatus['platforms'][Platform]>][]) : [];
  const published = planRows.reduce((s, [, r]) => s + r.published, 0);
  const target = planRows.reduce((s, [, r]) => s + r.target, 0);

  const root = posts.filter((p) => !p.replyTo);
  const week = computeStats(root, { from: now - 7 * DAY, to: now }, tz);
  const measured = root
    .filter((p) => p.status === 'published' && (p.publishedAt ?? 0) > now - 7 * DAY && p.engagement != null)
    .sort((a, b) => b.engagement! - a.engagement!);
  const average = measured.length ? number(measured.reduce((s, p) => s + p.engagement!, 0) / measured.length) : null;
  const cost = usage.reduce((s, u) => s + (u.costUsd ?? 0), 0);
  const unpriced = usage.filter((u) => u.costUsd == null).length;
  const topic = usableTopics(topics ?? [], now).sort((a, b) => b.score - a.score)[0];
  // newest run of each agent (runs are newest first)
  const lastRuns = (runs ?? []).filter((r, i, list) => list.findIndex((x) => x.agent === r.agent) === i).slice(0, 5);

  const quick: [LucideIcon, string, () => void][] = [
    [PenLine, tr('Buat konten', 'Create content'), () => navigate('studio')],
    [Search, tr('Riset topik', 'Research topics'), () => navigate('research')],
    [CalendarDays, tr('Lihat kalender', 'View calendar'), () => navigate('calendar')],
    [BookOpen, tr('Latih AI', 'Train the AI'), () => navigate('training')],
  ];

  return (
    <div className="space-y-4">
      {accounts.length === 0 && <Invite navigate={navigate} />}
      <div className="flex flex-wrap gap-2">
        {quick.map(([Icon, text, go], i) => (
          <Button key={text} size="sm" variant={i ? 'outline' : 'default'} onClick={go}>
            <Icon className="h-4 w-4" aria-hidden /> {text}
          </Button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Status
          label="Autopilot"
          value={running ? tr('Aktif', 'On') : ap.enabled ? tr('Dijeda', 'Paused') : tr('Mati', 'Off')}
          tone={running ? 'success' : ap.enabled ? 'warning' : 'default'}
          detail={plan?.reason ?? (running ? `${ap.windowStart}–${ap.windowEnd}` : undefined)}
          action={
            <Button size="sm" variant="outline" onClick={() => navigate('autopilot')}>
              {ap.enabled ? tr('Atur autopilot', 'Autopilot settings') : tr('Siapkan autopilot', 'Set up autopilot')}
            </Button>
          }
        />
        <Status
          label={tr('Koneksi AI', 'AI connection')}
          value={ai.state === 'ok' ? tr('Terhubung', 'Connected') : ai.state === 'down' ? tr('Bermasalah', 'Not working') : tr('Belum diketahui', 'Unknown')}
          tone={ai.state === 'ok' ? 'success' : ai.state === 'down' ? 'danger' : 'default'}
          detail={
            <>
              {ai.model && <span className="block break-all">{ai.model}</span>}
              {ai.detail}
            </>
          }
          action={
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={checking}
                onClick={() => {
                  setChecking(true);
                  void checkAi(settings).finally(() => {
                    setChecking(false);
                    setNow(Date.now());
                  });
                }}
              >
                <RotateCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden /> {checking ? tr('Memeriksa…', 'Checking…') : tr('Periksa sekarang', 'Check now')}
              </Button>
              {ai.state === 'down' && (
                <Button size="sm" variant="ghost" onClick={() => navigate('providers')}>
                  {tr('Perbaiki', 'Fix')}
                </Button>
              )}
            </>
          }
        />
        <Status
          label={tr('Postingan autopilot hari ini', 'Autopilot posts today')}
          value={!plan ? noData() : target ? tr(`${published} dari ${target}`, `${published} of ${target}`) : String(published)}
          detail={
            planRows.length
              ? planRows.map(([p, r]) => (
                  <span key={p} className="block">
                    {platformLabel(p)}: {r.published}/{r.target}
                    {r.failed > 0 && <span className="text-destructive"> · {r.failed} {tr('gagal', 'failed')}</span>}
                  </span>
                ))
              : tr('Belum ada platform autopilot.', 'No autopilot platform yet.')
          }
          action={
            <Button size="sm" variant="outline" onClick={() => navigate('scheduled')}>
              {tr('Lihat antrean', 'View queue')}
            </Button>
          }
        />
        <Status
          label={tr('Postingan berikutnya', 'Next post')}
          value={next ? when(next.q.runAt) : tr('Belum ada jadwal', 'Nothing scheduled')}
          detail={
            next && (
              <>
                {platformLabel(next.q.platform)}
                <span className="line-clamp-2">{next.post?.text ?? tr('Ditulis AI saat waktunya tiba', 'Written by the AI when it is due')}</span>
              </>
            )
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title={tr('Perlu perhatian', 'Needs attention')}
          action={visible.length > 0 && <More onClick={() => navigate('notifications')}>{tr(`Semua (${visible.length})`, `All (${visible.length})`)}</More>}
        >
          {!all ? (
            <Skeleton className="h-24" />
          ) : visible.length === 0 ? (
            <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden /> {tr('Tidak ada yang perlu ditangani.', 'Nothing needs you.')}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {visible.slice(0, 4).map((n) => (
                <NoticeRow key={n.id} n={n} navigate={navigate} onDismiss={() => void dismiss([n.id])} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={tr('Pekerjaan agen AI', 'What the agents did')} action={<More onClick={() => navigate('activity')}>{tr('Aktivitas', 'Activity')}</More>}>
          {!runs ? (
            <Skeleton className="h-24" />
          ) : lastRuns.length === 0 ? (
            <Empty>{tr('Agen belum bekerja untuk project ini.', 'No agent has worked for this project yet.')}</Empty>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {lastRuns.map((r) => (
                <li key={r.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">{agentName(r.agent)}</span>
                    <Badge tone={runStatus(r.status).tone}>{runStatus(r.status).text}</Badge>
                    <span className="ml-auto text-xs text-muted-foreground">{relativeTime(r.at, now)}</span>
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{r.note}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="WhatsApp" action={<More onClick={() => navigate('whatsapp')}>{tr('Kotak masuk', 'Inbox')}</More>}>
          {wa === undefined ? (
            <Skeleton className="h-20" />
          ) : wa === null || wa.conversations === 0 ? (
            <Empty>{wa === null ? tr('Data WhatsApp tidak bisa dibaca.', 'WhatsApp data could not be read.') : tr('Belum ada percakapan tersimpan.', 'No saved conversations yet.')}</Empty>
          ) : (
            <div className="grid grid-cols-3 gap-2 text-center">
              {(
                [
                  [tr('Menunggu admin', 'Need you'), wa.needsAdmin, 'whatsapp'],
                  [tr('Calon pelanggan', 'New leads'), wa.newLeads, 'wa-leads'],
                  [tr('Percakapan', 'Conversations'), wa.conversations, 'whatsapp'],
                ] as const
              ).map(([label, n, to]) => (
                <button key={label} type="button" className="min-w-0 rounded-md bg-muted/60 px-1 py-3 hover:bg-muted" onClick={() => navigate(to)}>
                  <span className="block text-2xl font-semibold tabular-nums">{n}</span>
                  <span className="text-xs text-muted-foreground">{label}</span>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={tr('Topik yang disarankan', 'Recommended topic')} action={<More onClick={() => navigate('research')}>{tr('Semua topik', 'All topics')}</More>}>
          {!topics ? (
            <Skeleton className="h-20" />
          ) : !topic ? (
            <Empty>{tr('Belum ada topik siap pakai. Mulai dari Riset topik.', 'No usable topic yet. Start with Research topics.')}</Empty>
          ) : (
            <div className="text-sm">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-base font-medium">{topic.title}</p>
                <Badge tone="info" className="shrink-0" title={tr('Skor topik, maksimal 100', 'Topic score, up to 100')}>
                  {Math.round(topic.score)}/100
                </Badge>
              </div>
              <p className="mt-1 text-muted-foreground">{topic.reason}</p>
              {topic.sourceIds.length === 0 && (
                <p className="mt-1 text-xs text-warning">{tr('Tanpa sumber: periksa faktanya dulu.', 'No source: check the facts first.')}</p>
              )}
            </div>
          )}
        </Panel>

        <Panel title={tr('Performa 7 hari', 'Last 7 days')} action={<More onClick={() => navigate('analytics')}>{tr('Analitik', 'Analytics')}</More>}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {(
              [
                [tr('Terbit', 'Published'), week.published],
                [tr('Gagal', 'Failed'), week.failed],
                [tr('Berhasil', 'Success'), week.successRate == null ? null : `${Math.round(week.successRate * 100)}%`],
                [tr('Interaksi rata-rata', 'Avg. engagement'), average],
              ] as const
            ).map(([label, v]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={v === null ? 'text-sm leading-7 text-muted-foreground' : 'text-xl font-semibold tabular-nums'}>{v ?? noData()}</dd>
              </div>
            ))}
          </dl>
          {!!measured[0]?.engagement && (
            <div className="mt-3 border-t border-border pt-3 text-sm">
              <div className="text-xs text-muted-foreground">{tr(`Terbaik (${measured[0].engagement} interaksi)`, `Best (${measured[0].engagement} interactions)`)}</div>
              <p className="line-clamp-2">{measured[0].text}</p>
            </div>
          )}
        </Panel>

        <Panel title={tr('Koneksi & biaya', 'Connections & cost')} action={<More onClick={() => navigate('accounts')}>{tr('Akun', 'Accounts')}</More>}>
          <ul className="space-y-2 text-sm">
            {(['threads', 'facebook', 'instagram'] as const).map((p) => {
              const acc = accounts.find((a) => a.platform === p);
              const [Icon, color, text] = !acc
                ? ([CircleDashed, 'text-muted-foreground', tr('Belum diatur', 'Not set up')] as const)
                : acc.lastCheckOk === undefined
                  ? ([CircleDashed, 'text-muted-foreground', tr('Belum diperiksa', 'Not checked')] as const)
                  : acc.lastCheckOk
                    ? ([CheckCircle2, 'text-success', tr('Masuk', 'Logged in')] as const)
                    : ([XCircle, 'text-destructive', tr('Perlu diperiksa', 'Needs a check')] as const);
              return (
                <li key={p} className="flex items-center gap-2">
                  <Icon className={`h-4 w-4 shrink-0 ${color}`} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {platformLabel(p)}
                    {acc?.name ? ` · ${acc.name}` : ''}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{text}</span>
                </li>
              );
            })}
            {!!groups && (
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">{platformLabel('fbgroup')}</span>
                <span className="text-xs text-muted-foreground">{groups} {tr('grup aktif', 'enabled')}</span>
              </li>
            )}
          </ul>
          <p className="mt-3 border-t border-border pt-3 text-sm">
            {tr('Biaya AI hari ini:', 'AI cost today:')} <strong className="tabular-nums">{usage.length > unpriced ? usd(cost) : noData()}</strong>
            {usage.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {' '}· {usage.length} {tr('panggilan', 'calls')}
                {unpriced ? tr(`, ${unpriced} tanpa data harga`, `, ${unpriced} without a price`) : ''}
              </span>
            )}
          </p>
        </Panel>
      </div>
    </div>
  );
}
