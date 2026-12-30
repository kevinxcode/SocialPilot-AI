import { Experiment } from './Experiment';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Lightbulb } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, PageHeader, PageSkeleton, Table, Tabs, useConfirm, useToast } from '@/components/ui';
import { noData, number, usd } from '@/components/labels';
import { MIN_DIFFERENCE, MIN_GROUP, MIN_TOTAL, advise, groupPosts, type Advice, type Dimension } from '@/hooks/analytics';
import { useProject } from '@/hooks/useProject';
import { locale, tr } from '@/i18n';
import { platformLabel } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { db } from '@/services/storage/db';
import { computeStats, type Stats } from '@/services/analytics/stats';
import { USD_TO_IDR, startOfTodayMs } from '@/services/ai/CostGuard';
import { PROVIDER_LABELS } from '@/services/ai/providers';
import { reportKey, saveReport, type Report } from '@/services/autopilot/reports';
import type { AIUsage, Platform, ProviderId } from '@/types/models';

const DAY = 86_400_000;

export function StatTile({ label, value, hint, className }: { label: string; value: string | number; hint?: string; className?: string }) {
  // Text such as "Belum ada data" is smaller than a number so it is not read as one.
  const text = typeof value === 'string' && !/\d/.test(value);
  return (
    <Card className={cn('p-3', className)}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('mt-1 font-semibold tabular-nums', text ? 'text-base leading-8 text-muted-foreground' : 'text-2xl')}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </Card>
  );
}

/** Bar chart of one series: posts published per day. Hover or arrow keys show the exact numbers. */
export function PublishedPerDay({ days }: { days: Stats['byDay'] }) {
  const max = Math.max(1, ...days.map((d) => d.published));
  const [active, setActive] = useState<number | null>(null);
  const shown = active === null ? undefined : days[active];
  const total = days.reduce((s, d) => s + d.published, 0);
  const label = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <figure>
      <p className="mb-2 min-h-5 text-xs text-muted-foreground" aria-live="polite">
        {shown
          ? `${label(shown.day)}: ${shown.published} ${tr('terbit', 'published')} · ${shown.failed} ${tr('gagal', 'failed')}`
          : tr('Arahkan kursor atau pakai tombol panah untuk melihat angka per hari.', 'Hover or use the arrow keys to see the numbers of a day.')}
      </p>
      <div
        className="flex h-40 items-end gap-[2px] rounded-sm border-b border-input"
        role="img"
        tabIndex={0}
        aria-label={tr(`Postingan terbit per hari. Total ${total}, terbanyak ${max} dalam sehari.`, `Posts published per day. Total ${total}, highest ${max} in one day.`)}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          setActive((a) => (a === null ? (step > 0 ? 0 : days.length - 1) : Math.min(days.length - 1, Math.max(0, a + step))));
        }}
        onMouseLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
      >
        {days.map((d, i) => (
          <div key={d.day} className="flex h-full max-w-12 flex-1 items-end" onMouseEnter={() => setActive(i)}>
            <div
              className={cn('w-full rounded-t-[3px]', active === i ? 'bg-primary' : 'bg-primary/70')}
              style={{ height: d.published ? `${(d.published / max) * 100}%` : 0 }}
            />
          </div>
        ))}
      </div>
      <figcaption className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{days[0] && label(days[0].day)}</span>
        {days.length > 1 && <span>{label(days[days.length - 1].day)}</span>}
      </figcaption>
    </figure>
  );
}

export type Period = 'day' | 'week' | 'month' | 'quarter';
const LENGTH: Record<Period, number> = { day: 1, week: 7, month: 30, quarter: 90 };

export function summarizeUsage(rows: AIUsage[]) {
  const out = {} as Record<ProviderId, { calls: number; failed: number; tokens: number; cost: number; unpriced: number }>;
  for (const r of rows) {
    const s = (out[r.providerId] ??= { calls: 0, failed: 0, tokens: 0, cost: 0, unpriced: 0 });
    s.calls++;
    if (!r.ok) s.failed++;
    s.tokens += r.inTokens + r.outTokens;
    if (r.costUsd == null) s.unpriced++;
    else s.cost += r.costUsd;
  }
  return out;
}

function Recommendations({ projectId, advice, measured }: { projectId?: string; advice: Advice[]; measured: number }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [report, setReport] = useState<Report>();
  const key = projectId && reportKey(projectId, 'analyst');
  useEffect(() => {
    let alive = true;
    if (key) void chrome.storage.local.get(key).then((r) => alive && setReport(r[key] as Report | undefined));
    return () => {
      alive = false;
    };
  }, [key]);
  const active = report?.approved && Date.now() - report.at < 7 * DAY ? report : undefined;
  const save = async (next: Report) => {
    if (!projectId) return;
    await saveReport(projectId, 'analyst', next);
    setReport(next);
  };
  const approve = async () => {
    if (
      active &&
      !(await confirm({
        title: tr('Ganti arahan Analis yang aktif?', 'Replace the active Analyst guidance?'),
        description: active.text.slice(0, 600),
        confirmLabel: tr('Ganti', 'Replace'),
      }))
    )
      return;
    await save({ text: advice.map((a) => `- ${a.action} ${a.evidence}`).join('\n'), at: Date.now(), approved: true });
    toast(tr('Saran disetujui. Agen Penulis memakainya selama 7 hari.', 'Approved. The Writer agent uses it for 7 days.'));
  };
  return (
    <Card>
      <CardTitle className="flex items-center gap-2">
        <Lightbulb className="h-5 w-5 text-primary" aria-hidden /> {tr('Saran dari data', 'Advice from your data')}
      </CardTitle>
      <p className="text-xs text-muted-foreground">
        {tr(
          `Saran hanya muncul jika ada minimal ${MIN_TOTAL} postingan terukur, ${MIN_GROUP} per kelompok, dan selisih minimal ${MIN_DIFFERENCE * 100}%. Data saat ini: ${measured} postingan terukur. Ini pola dari data Anda, bukan bukti sebab-akibat.`,
          `Advice needs at least ${MIN_TOTAL} measured posts, ${MIN_GROUP} per group and a difference of ${MIN_DIFFERENCE * 100}%. Current data: ${measured} measured posts. This is a pattern in your data, not proof of a cause.`,
        )}
      </p>
      {advice.length === 0 ? (
        <Empty className="mt-3" title={tr('Belum ada kesimpulan', 'No conclusion yet')}>
          {measured < MIN_TOTAL
            ? tr(`Perlu ${MIN_TOTAL - measured} postingan terukur lagi. Interaksi dibaca dari profil Threads Anda.`, `${MIN_TOTAL - measured} more measured posts are needed. Engagement is read from your Threads profile.`)
            : tr('Kelompoknya masih terlalu kecil atau selisihnya tidak berarti.', 'The groups are still too small or the difference is not meaningful.')}
        </Empty>
      ) : (
        <>
          <ul className="mt-3 space-y-3 text-sm">
            {advice.map((a) => (
              <li key={a.dimension} className="border-l-2 border-primary pl-3">
                <div className="font-medium">{a.action}</div>
                <p className="text-xs text-muted-foreground">{a.evidence}</p>
              </li>
            ))}
          </ul>
          <Button size="sm" className="mt-4" disabled={!projectId} onClick={() => void approve()}>
            {tr('Setujui untuk agen Penulis', 'Approve for the Writer agent')}
          </Button>
        </>
      )}
      {active && (
        <div className="mt-4 rounded-md bg-muted/60 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone="success">
              {tr('Dipakai Penulis sampai', 'Used by the Writer until')} {new Date(active.at + 7 * DAY).toLocaleDateString(locale())}
            </Badge>
            <Button size="sm" variant="outline" onClick={() => void save({ ...active, approved: false })}>
              {tr('Cabut arahan', 'Withdraw')}
            </Button>
          </div>
          <p className="mt-2 whitespace-pre-line">{active.text}</p>
        </div>
      )}
    </Card>
  );
}

export function AnalyticsPage() {
  const { ready, projectId, owns, tz } = useProject();
  const [period, setPeriod] = useState<Period>('week');
  const [dimension, setDimension] = useState<Dimension>('type');
  const rows = useLiveQuery(() => db.posts.toArray(), []);
  const products = useLiveQuery(() => db.products.toArray(), []);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(t);
  }, []);
  const from = period === 'day' ? startOfTodayMs(tz, now) : now - LENGTH[period] * DAY;
  const usage = useLiveQuery(() => db.aiUsage.where('at').above(from).filter(owns).toArray(), [from, owns]);
  const data = useMemo(() => {
    const mine = (rows ?? []).filter(owns);
    const root = mine.filter((p) => !p.replyTo);
    const before = { from: from - LENGTH[period] * DAY, to: from - 1 };
    const stats = computeStats(root, { from, to: now }, tz);
    const published = root.filter((p) => p.status === 'published' && (p.publishedAt ?? 0) >= from && p.publishedAt! <= now);
    const names = new Map((products ?? []).filter(owns).map((p) => [p.id, p.name]));
    const dims: Dimension[] = ['type', 'hour', 'length', 'media', 'cta', 'product'];
    const groups = Object.fromEntries(dims.map((d) => [d, groupPosts(published, d, tz, names)])) as Record<Dimension, ReturnType<typeof groupPosts>>;
    const measured = published.filter((p) => p.engagement != null);
    return {
      stats, groups, published,
      previous: computeStats(root, before, tz).published,
      replies: mine.filter((p) => p.replyTo && p.status === 'published' && (p.publishedAt ?? 0) >= from).length,
      measured: measured.length,
      average: measured.length ? measured.reduce((s, p) => s + p.engagement!, 0) / measured.length : null,
      advice: dims.map((d) => advise(groups[d], d)).filter((a): a is Advice => !!a),
    };
  }, [rows, products, owns, from, now, period, tz]);
  if (!ready || !rows || !usage) return <PageSkeleton />;

  const { stats: s } = data;
  const ai = summarizeUsage(usage);
  const providers = Object.keys(ai) as ProviderId[];
  const dims: [Dimension, string][] = [
    ['type', tr('Jenis konten', 'Content type')], ['hour', tr('Jam posting', 'Posting hour')], ['length', tr('Panjang teks', 'Length')],
    ['media', tr('Gambar', 'Image')], ['cta', tr('Ajakan (CTA)', 'Call to action')], ['product', tr('Produk', 'Product')],
  ];
  const platforms = (Object.keys(s.perPlatform) as Platform[]).filter((p) => s.perPlatform[p].published || s.perPlatform[p].failed);

  return (
    <div className="space-y-4">
      <PageHeader
        description={tr(
          'Dari catatan SocialPilot untuk project ini. Interaksi (suka + balasan + repost) hanya tersedia untuk Threads dan dibaca dari profil Anda, tidak pernah diperkirakan.',
          'From SocialPilot’s own records of this project. Engagement (likes + replies + reposts) is only available for Threads and is read from your profile, never estimated.',
        )}
        actions={
          <Tabs
            label={tr('Periode', 'Period')}
            value={period}
            onChange={setPeriod}
            items={[
              { value: 'day', label: tr('Hari ini', 'Today') }, { value: 'week', label: tr('7 hari', '7 days') },
              { value: 'month', label: tr('30 hari', '30 days') }, { value: 'quarter', label: tr('90 hari', '90 days') },
            ]}
          />
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile label={tr('Postingan terbit', 'Posts published')} value={s.published} hint={`${tr('sebelumnya', 'before')}: ${data.previous}`} />
        <StatTile label={tr('Balasan terkirim', 'Replies sent')} value={data.replies} />
        <StatTile label={tr('Gagal', 'Failed')} value={s.failed} />
        <StatTile label={tr('Tingkat berhasil', 'Success rate')} value={s.successRate == null ? noData() : `${Math.round(s.successRate * 100)}%`} />
        <StatTile label={tr('Dari autopilot', 'By autopilot')} value={s.autopilot} />
        <StatTile
          label={tr('Interaksi rata-rata', 'Average engagement')}
          value={data.average === null ? noData() : number(data.average)}
          hint={data.measured ? tr(`${data.measured} postingan terukur`, `${data.measured} measured posts`) : undefined}
        />
      </div>
      {projectId && <Experiment key={projectId} brandId={projectId} posts={data.published} />}
      {s.byDay.length > 1 && (
        <Card>
          <CardTitle>{tr('Terbit per hari', 'Published per day')}</CardTitle>
          {s.published || s.failed ? <PublishedPerDay days={s.byDay} /> : <Empty>{tr('Belum ada postingan terbit pada periode ini.', 'No posts were published in this period.')}</Empty>}
        </Card>
      )}
      <Card>
        <CardTitle>{tr('Performa konten', 'Content performance')}</CardTitle>
        <Tabs label={tr('Kelompokkan menurut', 'Group by')} value={dimension} onChange={setDimension} items={dims.map(([value, label]) => ({ value, label }))} />
        {data.groups[dimension].length === 0 ? (
          <Empty className="mt-3">{tr('Belum ada postingan terbit pada periode ini.', 'No posts were published in this period.')}</Empty>
        ) : (
          <div className="mt-3">
            <Table>
              <thead>
                <tr>
                  <th>{dims.find(([d]) => d === dimension)![1]}</th>
                  <th>{tr('Terbit', 'Published')}</th>
                  <th>{tr('Terukur', 'Measured')}</th>
                  <th>{tr('Interaksi rata-rata', 'Average engagement')}</th>
                </tr>
              </thead>
              <tbody>
                {data.groups[dimension].map((g) => (
                  <tr key={g.key}>
                    <td>{g.label}</td>
                    <td className="tabular-nums">{g.published}</td>
                    <td className="tabular-nums">{g.measured}</td>
                    <td className="tabular-nums">{g.average === null ? <span className="text-muted-foreground">{noData()}</span> : number(g.average)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        {dimension === 'cta' && (
          <p className="mt-2 text-xs text-muted-foreground">{tr('Dihitung sebagai ajakan jika ada tautan atau kata seperti “coba”, “daftar”, “hubungi”.', 'Counted as a call to action when there is a link or a word such as “try”, “sign up”, “contact”.')}</p>
        )}
      </Card>
      <Recommendations key={projectId} projectId={projectId} advice={data.advice} measured={data.measured} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>{tr('Per platform', 'Per platform')}</CardTitle>
          {platforms.length === 0 ? (
            <Empty>{noData()}</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>Platform</th>
                  <th>{tr('Terbit', 'Published')}</th>
                  <th>{tr('Gagal', 'Failed')}</th>
                </tr>
              </thead>
              <tbody>
                {platforms.map((p) => (
                  <tr key={p}>
                    <td>{platformLabel(p)}</td>
                    <td className="tabular-nums">{s.perPlatform[p].published}</td>
                    <td className="tabular-nums">{s.perPlatform[p].failed}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <Card>
          <CardTitle>{tr('Pemakaian & biaya AI', 'AI usage & cost')}</CardTitle>
          {providers.length === 0 ? (
            <Empty>{tr('AI belum dipakai pada periode ini.', 'No AI use in this period.')}</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>{tr('Penyedia', 'Provider')}</th>
                  <th>{tr('Panggilan', 'Calls')}</th>
                  <th>{tr('Gagal', 'Failed')}</th>
                  <th>Token</th>
                  <th>{tr('Biaya', 'Cost')}</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((id) => {
                  const u = ai[id];
                  return (
                    <tr key={id}>
                      <td>{PROVIDER_LABELS[id]}</td>
                      <td className="tabular-nums">{u.calls}</td>
                      <td className="tabular-nums">{u.failed}</td>
                      <td className="tabular-nums">{number(u.tokens, 0)}</td>
                      <td className="tabular-nums">
                        {id === 'ollama' ? 'Rp0' : `${usd(u.cost)} ≈ Rp${number(u.cost * USD_TO_IDR, 0)}`}
                        {u.unpriced > 0 && <div className="text-xs text-muted-foreground">{tr(`+${u.unpriced} panggilan tanpa data harga`, `+${u.unpriced} calls without a price`)}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          <p className="mt-2 text-xs text-muted-foreground">{tr('Kurs perkiraan Rp16.000 per dolar. Ollama berjalan di komputer Anda, belum termasuk listrik.', 'Estimated at Rp16,000 per dollar. Ollama runs on your computer, electricity not included.')}</p>
        </Card>
      </div>
    </div>
  );
}
