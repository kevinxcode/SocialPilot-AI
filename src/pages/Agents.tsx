import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, Bot, PenLine, Search, ShieldCheck } from 'lucide-react';
import { Button, Card, CardTitle, Select, Textarea } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { db } from '@/services/storage/db';
import { aiRouter } from '@/services/ai/AIRouter';
import { CostGuard } from '@/services/ai/CostGuard';
import { runAdvisor } from '@/services/autopilot/advisors';
import { recordDecision } from '@/services/autopilot/history';
import { reportKey, saveReport, type Advisor, type Report } from '@/services/autopilot/reports';
import { AgentHistory } from './AgentHistory';
import { agentModel, agentModelPatch, eligibleModels } from './ModelManagement';

function AdvisorPanel({ role, brandId, id }: { role: Advisor; brandId: string; id: boolean }) {
  const [notes, edit] = useState('');
  const [report, show] = useState<Report>();
  const [busy, working] = useState(false);
  const [error, warn] = useState('');
  const research = role === 'researcher';
  const key = reportKey(brandId, role);
  useEffect(() => {
    let current = true;
    chrome.storage.local.get(key).then(data => { if (current) show(data[key]); });
    return () => { current = false; };
  }, [key]);
  const t = (a: string, b: string) => id ? a : b;
  async function run() {
    working(true);
    warn('');
    let model: string | undefined;
    try {
      const text = await runAdvisor(role, brandId, notes, {
        async generate(req) {
          const result = await aiRouter.generate(req);
          model = result.providerId + '/' + result.modelId;
          return result;
        },
      });
      const result = { text, at: Date.now(), approved: false };
      await saveReport(brandId, role, result);
      await recordDecision(role, 'completed', t('Laporan baru', 'New report'), model, brandId);
      show(result);
    } catch (e) {
      warn((e as Error).message);
      await recordDecision(role, 'failed', t('Laporan gagal dibuat', 'Report unavailable'), model, brandId);
    } finally {
      working(false);
    }
  }
  async function approve(current: Report) {
    working(true);
    try {
      const next = { ...current, approved: !current.approved };
      await saveReport(brandId, role, next);
      await recordDecision(role, next.approved ? 'approved' : 'rejected',
        next.approved ? t('Dipakai oleh Penulis', 'Shared with Writer') : t('Arahan dicabut', 'Guidance withdrawn'), undefined, brandId);
      show(next);
    } catch (e) {
      warn((e as Error).message);
    } finally { working(false); }
  }
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        {research ? <Search className="h-4 w-4 text-primary" /> : <BarChart3 className="h-4 w-4 text-primary" />}
        {research ? t('Tren dan kompetitor', 'Trends and competitors') : t('Performa dan strategi', 'Performance and strategy')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {research ? t('Bandingkan ide tren tersimpan dengan contoh kompetitor. Tautan tidak dibuka.', 'Compare saved trends with competitor examples. Links are not opened.')
          : t('Bandingkan interaksi per platform dan jenis konten dari postingan yang sudah terbit. Analis menyarankan eksperimen untuk satu minggu.', 'Compare engagement across platforms and published formats. The Analyst suggests a one-week experiment.')}
      </p>
      {research && <Textarea maxLength={2000} className="min-h-20" value={notes} disabled={busy}
        aria-label={t('Catatan kompetitor', 'Competitor notes')} onChange={e => edit(e.target.value)}
        placeholder={t('Nama kompetitor dan contoh postingan (opsional)', 'Competitor and example post (optional)')} />}
      <Button className="mt-auto self-start" disabled={busy} onClick={run}>
        {busy ? t('Memproses…', 'Working…') : research ? t('Jalankan riset', 'Run research') : t('Analisis performa', 'Analyze performance')}
      </Button>
      {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
      {report && (
        <div className="space-y-3 border-t border-border pt-3 text-sm">
          <p className="text-[13px] text-muted-foreground">{new Date(report.at).toLocaleString(id ? 'id-ID' : 'en-GB')}</p>
          <p className="whitespace-pre-wrap break-words">{report.text}</p>
          {Date.now() - report.at >= 7 * 86400000 ? t('Laporan kedaluwarsa', 'Expired report') :
            <Button variant="outline" disabled={busy} onClick={() => approve(report)}>
              {report.approved ? t('Cabut arahan', 'Withdraw guidance') : t('Gunakan untuk Penulis', 'Use for Writer')}
            </Button>}
        </div>
      )}
    </div>
  );
}

export function AgentsPage() {
  const { settings, update, brand: active, owns } = useProject();
  const models = useLiveQuery(() => db.models.toArray(), []) ?? [];
  const zone = settings?.timezone;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const day = useLiveQuery(() => CostGuard.todaySpend('autopilot', zone, owns), [zone, now, owns]);
  if (!settings) return null;
  const a = settings.autopilot;
  const id = settings.language === 'id';
  const t = (indo: string, en: string) => id ? indo : en;
  const eligible = eligibleModels(settings, models);
  const roles = [
    ['writer', PenLine, t('Penulis', 'Writer'), t('Menyusun draf', 'Draft posts')],
    ['editor', ShieldCheck, 'Editor', a.multiAgent ? t('Meninjau draf', 'Review drafts') : t('Nonaktif', 'Off')],
    ['researcher', Search, t('Peneliti', 'Researcher'), t('Riset manual', 'Manual research')],
    ['analyst', BarChart3, t('Analis', 'Analyst'), t('Analisis manual', 'Manual analysis')],
  ] as const;
  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="mb-0 flex items-center gap-2"><Bot className="h-5 w-5 text-primary" />{t('Model per agen', 'Agent models')}</CardTitle>
          <a className="text-sm text-primary hover:underline" href="#/models">{t('Atur batas tiap agen', 'Limits of each agent')} →</a>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {roles.map(([role, Icon, name, task]) => {
            const pin = agentModel(settings, role);
            const value = pin ? pin.providerId + ':' + pin.modelId : '';
            return (
              <label key={role} className="min-w-0 space-y-2 rounded-xl bg-muted/50 p-4">
                <span className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-primary" />{name}</span>
                <span className="block text-[13px] text-muted-foreground">{task}</span>
                <Select aria-label={name} value={value} onChange={e => {
                  const m = eligible.find(m => m.providerId + ':' + m.id === e.target.value);
                  void update(agentModelPatch(role, m ? { providerId: m.providerId, modelId: m.id } : null));
                }}>
                  <option value="">{t('Ikuti Autopilot', 'Use Autopilot')}</option>
                  {pin && !eligible.some(m => m.id === pin.modelId && m.providerId === pin.providerId) &&
                    <option disabled value={value}>{t('Tidak tersedia', 'Unavailable')} · {value}</option>}
                  {eligible.map(m => <option key={m.providerId + ':' + m.id} value={m.providerId + ':' + m.id}>{m.providerId} · {m.name}</option>)}
                </Select>
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
          <span>{t('Estimasi Autopilot hari ini', 'Estimated Autopilot spend today')} · ${day?.toFixed(4) ?? '…'} {a.allowPaid ? '/ $' + a.dailyCapUsd : t('· Hanya gratis/lokal', '· Free/local only')}</span>
          <a href="#/providers" className="text-primary hover:underline">{t('Kelola penyedia AI', 'Manage AI providers')} →</a>
        </div>
        {a.allowPaid && <p className="text-sm text-muted-foreground">
          {t('Model berbayar memerlukan informasi harga. Estimasi biaya dicadangkan sebelum panggilan dan disesuaikan jika penyedia melaporkan pemakaian.',
            'Paid models require known prices. Estimated costs are reserved before each call and adjusted when the provider reports usage.')}
        </p>}
      </Card>
      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="mb-0">{t('Laporan 30 hari terakhir', 'Last 30 days')}</CardTitle>
          {active && <span className="text-sm text-muted-foreground">{active.name}</span>}
        </div>
        <p className="text-sm text-muted-foreground">{t('Saat dijalankan, data terkait dikirim ke model pilihan. Laporan baru menggantikan laporan sebelumnya. Penulis hanya memakai laporan yang Anda setujui, hingga 7 hari sejak dibuat.', 'Running a report sends relevant data to the selected model and replaces the previous report. The Writer uses only approved reports for up to 7 days from creation.')}</p>
        {active ? <div className="grid gap-4 md:grid-cols-2">
          {(['researcher', 'analyst'] as const).map(role => <AdvisorPanel key={active.id + role} role={role} brandId={active.id} id={id} />)}
        </div> : <a href="#/brand">{t('Tambahkan merek', 'Add brand')}</a>}
      </Card>
      <AgentHistory />
    </div>
  );
}
