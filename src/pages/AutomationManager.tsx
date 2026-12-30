import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { OctagonX, Pause, Play } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Field, NumberInput, PageHeader, PageSkeleton, Table, useConfirm, useToast, type Tone } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { tr } from '@/i18n';
import { sendToSw } from '@/background/messages';
import { platformLabel } from '@/lib/platform';
import { CostGuard } from '@/services/ai/CostGuard';
import { MAX_CONCURRENT } from '@/services/ai/limiter';
import { findConflicts, type ScheduleConflict } from '@/services/autopilot/conflicts';
import { dailyPlanStatus, type DailyPlanStatus } from '@/services/autopilot/planner';
import { workingProjects } from '@/services/autopilot/projects';
import { readHealth } from '@/services/projects/projects';
import { ownedBy } from '@/services/projects/scope';
import { db } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import { sharedSession, stopEverywhere } from '@/services/whatsapp/running';

interface Row {
  id: string;
  name: string;
  state: 'on' | 'paused' | 'off';
  aiReady: boolean;
  slots: number;
  posts: number;
  whatsapp: boolean;
  spent: number;
  cap: number;
  paid: boolean;
  day: DailyPlanStatus;
}

async function loadRows(): Promise<Row[]> {
  const [projects, session, queue] = [await workingProjects(), await sharedSession(), await db.queue.toArray()];
  return Promise.all(projects.map(async ({ id, brand, settings: s }) => {
    const mine = ownedBy(id, s.homeProjectId);
    const own = queue.filter(mine);
    return {
      id, name: brand.name,
      state: !s.autopilot.enabled ? 'off' as const : s.autopilot.paused ? 'paused' as const : 'on' as const,
      aiReady: (await readHealth(id, s)).checks.some((c) => c.id === 'ai' && c.ok),
      slots: own.filter((q) => q.kind === 'slot').length,
      posts: own.filter((q) => q.kind === 'post').length,
      whatsapp: session?.projectId === id,
      spent: await CostGuard.todaySpend('autopilot', s.timezone, mine),
      cap: s.autopilot.dailyCapUsd, paid: s.autopilot.allowPaid,
      day: await dailyPlanStatus(id),
    };
  }));
}

const STATES: Record<Row['state'], { tone: Tone; id: string; en: string }> = {
  on: { tone: 'success', id: 'Aktif', en: 'On' },
  paused: { tone: 'warning', id: 'Dijeda', en: 'Paused' },
  off: { tone: 'default', id: 'Nonaktif', en: 'Off' },
};

function conflictText(c: ScheduleConflict): string {
  const names = c.projects.map((p) => `${p.name} (${p.target})`).join(', ');
  if (c.kind === 'group') return tr(`Grup Facebook “${c.name}” dipakai oleh ${names}. Grup ini tetap hanya mendapat 1 postingan per 24 jam.`, `Facebook Group “${c.name}” is used by ${names}. It still gets only 1 post per 24 hours.`);
  const over = c.total > c.capacity;
  return tr(`${platformLabel(c.platform)} “${c.name}” dipakai oleh ${names}. Total target ${c.total} per hari, ${over ? `tetapi hanya sekitar ${c.capacity} yang muat. Sebagian postingan akan mundur.` : `muat hingga ${c.capacity}. Postingan bergantian dengan jeda yang sama.`}`,
    `${platformLabel(c.platform)} “${c.name}” is used by ${names}. Together they want ${c.total} posts per day, ${over ? `but only about ${c.capacity} fit. Some posts will move later.` : `up to ${c.capacity} fit. Posts take turns with one shared gap.`}`);
}

export function AutomationManagerPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { settings, update, ready } = useProject();
  const [data, setData] = useState<{ rows: Row[]; conflicts: ScheduleConflict[] }>();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stamp = useLiveQuery(async () => JSON.stringify([
    await db.queue.toCollection().primaryKeys(), await db.brands.count(), await db.accounts.count(), await db.groups.count(),
    await db.aiUsage.count(), await db.posts.where('status').equals('published').count(),
  ]), []);
  const load = useCallback(async () => {
    try {
      setData({ rows: await loadRows(), conflicts: await findConflicts() });
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load, settings, stamp]);

  if (error && !data) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!ready || !settings || !data) return <PageSkeleton />;
  const { rows, conflicts } = data;
  const stopped = settings.automation.pausedAll;
  const waiting = rows.filter((r) => picked.includes(r.id) && r.state !== 'on');

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast(done);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      await load();
      setBusy(false);
    }
  };
  /** Shared accounts are shown before anything starts, not after posts have moved. */
  const start = async (ids: string[]) => {
    const found = (await findConflicts(ids)).filter((c) => c.projects.some((p) => ids.includes(p.id)));
    if (found.length && !(await confirm({
      title: tr('Akun dipakai lebih dari satu project', 'An account is used by several projects'),
      description: found.map(conflictText).join('\n\n'),
      confirmLabel: tr('Tetap jalankan', 'Run anyway'),
    }))) return;
    await act(async () => {
      for (const id of ids) await updateSettings({ autopilot: { enabled: true, paused: false } }, id);
      setPicked([]);
    }, tr(`Autopilot berjalan di ${ids.length} project`, `Autopilot is running in ${ids.length} project(s)`));
  };
  const pause = (ids: string[]) => act(async () => {
    for (const id of ids) await updateSettings({ autopilot: { paused: true } }, id);
  }, tr('Autopilot dijeda', 'Autopilot paused'));
  const emergency = (on: boolean) => act(async () => {
    // Saved here first: it must work even when the background service does not answer.
    await updateSettings({ automation: { pausedAll: on } });
    if (on) await stopEverywhere();
    await sendToSw({ type: on ? 'pauseAll' : 'resumeAll' });
  }, on ? tr('Semua otomatisasi dihentikan', 'All automation stopped') : tr('Otomatisasi dilanjutkan', 'Automation resumed'));
  const running = rows.filter((r) => r.state === 'on');

  return (
    <div className="space-y-5">
      <PageHeader
        description={tr('Autopilot semua project dalam satu tempat.', 'Autopilot of all projects in one place.')}
        actions={<>
          <Button variant="outline" disabled={busy || !running.length} onClick={() => void pause(running.map((r) => r.id))}><Pause className="h-4 w-4" aria-hidden /> {tr('Jeda semua', 'Pause all')}</Button>
          {stopped
            ? <Button disabled={busy} onClick={() => void emergency(false)}><Play className="h-4 w-4" aria-hidden /> {tr('Lanjutkan otomatisasi', 'Resume automation')}</Button>
            : <Button variant="destructive" onClick={() => void emergency(true)}><OctagonX className="h-4 w-4" aria-hidden /> {tr('Berhenti darurat', 'Emergency stop')}</Button>}
        </>}
      />
      {stopped && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          {tr('Berhenti darurat aktif. Tidak ada konten yang ditulis atau diterbitkan. Postingan yang menunggu tetap menyimpan jadwalnya, dan postingan yang sudah terkirim tetap diperiksa.',
            'Emergency stop is on. Nothing is written or published. Waiting posts keep their time, and posts already sent are still checked.')}
        </p>
      )}
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="mb-0">{tr('Project', 'Projects')}</CardTitle>
          <Button size="sm" disabled={busy || !waiting.length} onClick={() => void start(waiting.map((r) => r.id))}>
            {tr('Jalankan yang dipilih', 'Run selected')}{waiting.length ? ` (${waiting.length})` : ''}
          </Button>
        </div>
        {!rows.length ? (
          <Empty action={<a href="#/projects" className="text-primary hover:underline">{tr('Buat project', 'Create a project')}</a>}>{tr('Belum ada project.', 'No projects yet.')}</Empty>
        ) : (
          <Table className="min-w-[760px] [&_th]:text-[13px]">
            <thead>
              <tr>
                <th><span className="sr-only">{tr('Pilih', 'Select')}</span></th>
                <th>{tr('Project', 'Project')}</th><th>Autopilot</th><th>AI</th><th>{tr('Antrean', 'Queue')}</th>
                <th>{tr('Terbit hari ini', 'Published today')}</th><th>WhatsApp</th><th>{tr('Biaya hari ini', 'Cost today')}</th><th><span className="sr-only">{tr('Aksi', 'Actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const days = Object.values(r.day.platforms);
                return (
                  <tr key={r.id}>
                    <td><input type="checkbox" className="h-5 w-5 accent-primary" aria-label={tr(`Pilih ${r.name}`, `Select ${r.name}`)} checked={picked.includes(r.id)}
                      onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} /></td>
                    <td className="max-w-52 break-words font-medium">{r.name}</td>
                    <td><Badge tone={STATES[r.state].tone}>{tr(STATES[r.state].id, STATES[r.state].en)}</Badge></td>
                    <td><Badge tone={r.aiReady ? 'success' : 'warning'}>{r.aiReady ? tr('Siap', 'Ready') : tr('Belum diuji', 'Not tested')}</Badge></td>
                    <td>{tr(`${r.posts} postingan, ${r.slots} slot`, `${r.posts} posts, ${r.slots} slots`)}</td>
                    <td>{days.reduce((n, d) => n + d.published, 0)} / {days.reduce((n, d) => n + d.target, 0)}</td>
                    <td>{r.whatsapp ? <Badge tone="success">{tr('Autopilot berjalan', 'Autopilot running')}</Badge> : tr('Tidak berjalan', 'Not running')}</td>
                    <td>${r.spent.toFixed(4)}{r.paid ? ` / $${r.cap}` : tr(' · hanya gratis/lokal', ' · free/local only')}</td>
                    <td className="text-right">
                      {r.state === 'on'
                        ? <Button size="sm" variant="outline" disabled={busy} aria-label={tr(`Jeda ${r.name}`, `Pause ${r.name}`)} onClick={() => void pause([r.id])}>{tr('Jeda', 'Pause')}</Button>
                        : <Button size="sm" disabled={busy} aria-label={r.state === 'paused' ? tr(`Lanjutkan ${r.name}`, `Resume ${r.name}`) : tr(`Aktifkan ${r.name}`, `Enable ${r.name}`)} onClick={() => void start([r.id])}>{r.state === 'paused' ? tr('Lanjutkan', 'Resume') : tr('Aktifkan', 'Enable')}</Button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {conflicts.length > 0 && (
        <Card className="p-5">
          <CardTitle>{tr('Akun yang dipakai bersama', 'Shared accounts')}</CardTitle>
          <ul className="space-y-2 text-sm">
            {conflicts.map((c) => <li key={`${c.platform}${c.name}`} className={`rounded-md p-3 ${c.total > c.capacity ? 'bg-warning/10' : 'bg-muted/50'}`}>{conflictText(c)}</li>)}
          </ul>
        </Card>
      )}
      <Card className="p-5">
        <CardTitle>{tr('Batas untuk semua project', 'Limits for all projects')}</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2 [&_label]:text-[13px]">
          <Field label={tr('Proses AI bersamaan', 'AI calls at the same time')} hint={tr('Pilih 1 untuk Ollama di komputer biasa.', 'Use 1 for Ollama on an ordinary computer.')}>
            <NumberInput min={1} max={MAX_CONCURRENT} value={settings.automation.maxConcurrentAi} onCommit={(v) => void update({ automation: { maxConcurrentAi: v } })} />
          </Field>
          <Field label={tr('Batas biaya AI harian semua project (USD)', 'Daily AI cost limit of all projects (USD)')} hint={tr('Panggilan berbayar yang melewati batas ini ditolak. Model gratis dan lokal tetap berjalan.', 'Paid calls beyond this limit are refused. Free and local models keep running.')}>
            <NumberInput min={0} step={0.1} integer={false} value={settings.automation.dailyCapUsd} onCommit={(v) => void update({ automation: { dailyCapUsd: v } })} />
          </Field>
        </div>
      </Card>
    </div>
  );
}
