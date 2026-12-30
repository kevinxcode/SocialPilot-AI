import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { History } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Select } from '@/components/ui';
import { AGENT_IDS, agentName, runStatus } from '@/components/labels';
import { useProject } from '@/hooks/useProject';
import { db } from '@/services/storage/db';
import { listDecisions } from '@/services/autopilot/history';
import type { AgentRun } from '@/types/models';

type Status = AgentRun['status'] | 'approved';
const STATUSES: Status[] = ['approved', 'completed', 'rejected', 'failed', 'skipped'];

export function AgentHistory() {
  const { settings, projectId, owns } = useProject();
  const rows = useLiveQuery(async () => {
    const runs = await db.agentRuns.orderBy('at').reverse().filter(owns).limit(200).toArray();
    const calls = runs.map((r) => ({ id: r.id, at: r.at, role: r.agent, status: r.status as Status, message: r.note, model: r.modelId }));
    return [...(await listDecisions(projectId)), ...calls].sort((a, b) => b.at - a.at).slice(0, 200);
  }, [projectId, owns]);
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [count, setCount] = useState(8);
  if (!settings) return null;
  const id = settings.language === 'id';
  const statusOf = (s: Status) => (s === 'approved' ? { tone: 'success' as const, text: id ? 'Disetujui' : 'Approved' } : runStatus(s));
  const filtered = rows?.filter((r) => (!role || role === r.role) && (!status || status === r.status));
  const date = new Intl.DateTimeFormat(id ? 'id-ID' : 'en-GB', {
    timeZone: settings.timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="mb-0 flex items-center gap-2">
          <History className="h-5 w-5 text-primary" aria-hidden />
          {id ? 'Aktivitas agen' : 'Agent activity'}
        </CardTitle>
        <div className="flex max-w-full flex-wrap gap-2">
          <Select className="w-auto" aria-label={id ? 'Agen' : 'Agent'} value={role}
            onChange={(e) => { setRole(e.target.value); setCount(8); }}>
            <option value="">{id ? 'Semua agen' : 'All agents'}</option>
            {AGENT_IDS.map((key) => <option key={key} value={key}>{agentName(key)}</option>)}
          </Select>
          <Select className="w-auto" aria-label="Status" value={status}
            onChange={(e) => { setStatus(e.target.value); setCount(8); }}>
            <option value="">{id ? 'Semua status' : 'All statuses'}</option>
            {STATUSES.map((key) => <option key={key} value={key}>{statusOf(key).text}</option>)}
          </Select>
        </div>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {id ? '200 aktivitas terbaru project ini di komputer ini' : 'Last 200 activities of this project on this computer'} · {settings.timezone}
      </p>
      {filtered?.length === 0 && (
        <p className="mt-4 rounded-lg bg-muted/50 p-4 text-center text-sm text-muted-foreground">
          {rows?.length ? (id ? 'Tidak ada hasil untuk filter ini.' : 'No matching activity.')
            : (id ? 'Riwayat akan muncul setelah agen bekerja.' : 'Activity will appear after an agent runs.')}
        </p>
      )}
      <ol className="mt-3 divide-y divide-border">
        {filtered?.slice(0, count).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3 text-sm">
            <span className="font-medium">{agentName(r.role)}</span>
            <Badge tone={statusOf(r.status).tone}>{statusOf(r.status).text}</Badge>
            <time dateTime={new Date(r.at).toISOString()} className="ml-auto text-[13px] text-muted-foreground">{date.format(r.at)}</time>
            <p className="w-full break-words">{r.message}</p>
            {r.model && <span className="break-all text-[13px] text-muted-foreground">{r.model}</span>}
          </li>
        ))}
      </ol>
      {filtered && filtered.length > count && (
        <Button variant="outline" size="sm" onClick={() => setCount(count + 8)}>
          {id ? 'Tampilkan lagi' : 'Show more'} ({filtered.length - count})
        </Button>
      )}
    </Card>
  );
}
