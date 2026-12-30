import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatInTimeZone } from 'date-fns-tz';
import { Badge, Button, Card, Empty, Field, Input, PageHeader, PageSkeleton, Select, Tabs, type Tone } from '@/components/ui';
import { AGENT_IDS, RUN_STATUSES, agentName, number, runStatus, usd } from '@/components/labels';
import { useProject } from '@/hooks/useProject';
import { tr } from '@/i18n';
import { db } from '@/services/storage/db';
import type { ActivityLog } from '@/types/models';

const PAGE = 50;
/** Newest rows read from each table; older ones are not needed on this page. */
const READ = 2000;
const LEVEL: Record<ActivityLog['level'], { tone: Tone; name: [string, string] }> = {
  info: { tone: 'default', name: ['Info', 'Info'] },
  warn: { tone: 'warning', name: ['Peringatan', 'Warning'] },
  error: { tone: 'danger', name: ['Kesalahan', 'Error'] },
};

export function ActivityPage() {
  const { ready, owns, tz } = useProject();
  const [view, setView] = useState<'agents' | 'logs'>('agents');
  const [agent, setAgent] = useState('');
  const [status, setStatus] = useState('');
  const [level, setLevel] = useState('');
  const [scope, setScope] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const runs = useLiveQuery(() => db.agentRuns.orderBy('at').reverse().filter(owns).limit(READ).toArray(), [owns]);
  // Logs without a project come from shared parts (cloud, AI providers) and are shown in every project as "Umum".
  const logs = useLiveQuery(() => db.logs.orderBy('at').reverse().filter((l) => !l.brandId || owns(l)).limit(READ).toArray(), [owns]);
  const scopes = useMemo(() => [...new Set((logs ?? []).map((l) => l.scope))].sort(), [logs]);
  if (!ready || !runs || !logs) return <PageSkeleton />;

  const has = (text: string) => !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase());
  const shownRuns = runs.filter((r) => (!agent || r.agent === agent) && (!status || r.status === status) && has(`${r.note} ${r.modelId ?? ''}`));
  const shownLogs = logs.filter((l) => (!level || l.level === level) && (!scope || l.scope === scope) && has(l.message));
  const list = view === 'agents' ? shownRuns : shownLogs;
  const total = view === 'agents' ? runs.length : logs.length;
  const time = (at: number) => formatInTimeZone(at, tz, 'dd/MM HH:mm:ss');
  const change = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setLimit(PAGE);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        description={tr('Apa yang dikerjakan agen AI dan sistem untuk project ini, terbaru di atas. Riwayat disimpan di komputer ini.', 'What the AI agents and the system did for this project, newest first. The history is stored on this computer.')}
      />
      <Tabs
        label={tr('Jenis aktivitas', 'Activity type')}
        value={view}
        onChange={(v) => {
          setView(v);
          setLimit(PAGE);
        }}
        items={[{ value: 'agents', label: tr('Agen AI', 'AI agents') }, { value: 'logs', label: tr('Log sistem', 'System log') }]}
      />
      <Card>
        <div className="mb-2 grid gap-3 sm:grid-cols-3">
          {view === 'agents' ? (
            <>
              <Field label={tr('Agen', 'Agent')}>
                <Select value={agent} onChange={change(setAgent)}>
                  <option value="">{tr('Semua agen', 'All agents')}</option>
                  {AGENT_IDS.map((a) => <option key={a} value={a}>{agentName(a)}</option>)}
                </Select>
              </Field>
              <Field label="Status">
                <Select value={status} onChange={change(setStatus)}>
                  <option value="">{tr('Semua status', 'All statuses')}</option>
                  {RUN_STATUSES.map((s) => <option key={s} value={s}>{runStatus(s).text}</option>)}
                </Select>
              </Field>
            </>
          ) : (
            <>
              <Field label={tr('Tingkat', 'Level')}>
                <Select value={level} onChange={change(setLevel)}>
                  <option value="">{tr('Semua tingkat', 'All levels')}</option>
                  {(Object.keys(LEVEL) as ActivityLog['level'][]).map((l) => <option key={l} value={l}>{tr(...LEVEL[l].name)}</option>)}
                </Select>
              </Field>
              <Field label={tr('Bagian', 'Part')}>
                <Select value={scope} onChange={change(setScope)}>
                  <option value="">{tr('Semua bagian', 'All parts')}</option>
                  {scopes.map((s) => <option key={s}>{s}</option>)}
                </Select>
              </Field>
            </>
          )}
          <Field label={tr('Cari', 'Search')}>
            <Input type="search" value={q} onChange={change(setQ)} placeholder={tr('Kata dalam catatan…', 'Words in the note…')} />
          </Field>
        </div>
        {list.length === 0 ? (
          <Empty className="mt-3">
            {total
              ? tr('Tidak ada yang cocok dengan filter.', 'Nothing matches the filters.')
              : view === 'agents'
                ? tr('Agen belum bekerja untuk project ini. Buat konten di Studio atau nyalakan Autopilot.', 'No agent has worked for this project yet. Create content in the Studio or turn on Autopilot.')
                : tr('Belum ada log.', 'No log yet.')}
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {view === 'agents'
              ? shownRuns.slice(0, limit).map((r) => (
                  <li key={r.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{agentName(r.agent)}</span>
                      <Badge tone={runStatus(r.status).tone}>{runStatus(r.status).text}</Badge>
                      <time className="ml-auto text-xs tabular-nums text-muted-foreground">{time(r.at)}</time>
                    </div>
                    <p className="mt-0.5">{r.note}</p>
                    <p className="text-xs text-muted-foreground">
                      {[
                        r.modelId,
                        `${number(r.ms / 1000)} ${tr('dtk', 's')}`,
                        r.inTokens != null || r.outTokens != null ? `${number((r.inTokens ?? 0) + (r.outTokens ?? 0), 0)} token` : '',
                        r.costUsd === null ? tr('biaya tidak diketahui', 'cost unknown') : r.costUsd !== undefined ? usd(r.costUsd) : '',
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </li>
                ))
              : shownLogs.slice(0, limit).map((l) => (
                  <li key={l.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Badge tone={LEVEL[l.level].tone}>{tr(...LEVEL[l.level].name)}</Badge>
                      <span className="text-xs text-muted-foreground">{l.scope}</span>
                      {!l.brandId && <Badge>{tr('Umum', 'General')}</Badge>}
                      <time className="ml-auto text-xs tabular-nums text-muted-foreground">{time(l.at)}</time>
                    </div>
                    <p className="mt-0.5">{l.message}</p>
                  </li>
                ))}
          </ul>
        )}
        {list.length > limit && (
          <Button variant="outline" size="sm" className="mt-3" onClick={() => setLimit(limit + PAGE)}>
            {tr('Tampilkan lagi', 'Show more')} ({list.length - limit})
          </Button>
        )}
      </Card>
    </div>
  );
}
