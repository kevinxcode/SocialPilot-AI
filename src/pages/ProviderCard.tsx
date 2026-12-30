import { db } from '@/services/storage/db';
import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { Badge, Button, Card, DraftInput, Field, Input, NumberInput, Select, Switch } from '@/components/ui';
import { locale, tr } from '@/i18n';
import type { AIModel, ProviderConfig, ProviderId, ProviderStatus } from '@/types/models';
import type { TestResult } from '@/services/ai/types';

export interface ProviderCardProps {
  id: ProviderId;
  label: string;
  cfg: ProviderConfig;
  status?: ProviderStatus;
  models: AIModel[];
  onChange: (patch: Partial<ProviderConfig>) => void;
  onTest: () => Promise<TestResult>;
  onRefresh: () => Promise<void>;
  /** global "never use paid models" (interactive + autopilot) */
  freeOnly?: boolean;
  onFreeOnly?: (v: boolean) => void;
}

export function modelOptionLabel(m: AIModel): string {
  const tag = m.providerId === 'ollama' ? '' : m.isFree ? tr('(gratis)', '(free)') : m.providerId === 'nvidia' ? tr('(kredit)', '(credits)') : tr('(berbayar)', '(paid)');
  // Provider names are English and often already end in "(free)".
  const name = tag && (m.name.toLowerCase().includes(tag) || (m.isFree && m.name.toLowerCase().includes('(free)'))) ? m.name : [m.name, tag].filter(Boolean).join(' ');
  return m.vision ? `${name} 👁` : name;
}

export function modelBadges(m: AIModel) {
  return (
    <>
      {m.providerId === 'ollama' ? <Badge tone="success">{tr('Lokal', 'Local')}</Badge> : m.isFree ? <Badge tone="success">{tr('Gratis', 'Free')}</Badge> : <Badge tone="warning">{m.providerId === 'nvidia' ? tr('Kredit', 'Credits') : tr('Berbayar', 'Paid')}</Badge>}
      {m.vision && <Badge tone="info">Vision</Badge>}
    </>
  );
}

export function ProviderCard(p: ProviderCardProps) {
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const needsKey = p.id !== 'ollama';
  const selected = p.models.find((m) => m.id === p.cfg.model);

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await p.onTest());
    } catch (e) {
      setResult({ ok: false, message: (e as Error).message, latencyMs: 0 });
    } finally {
      setTesting(false);
    }
  };
  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      await p.onRefresh();
    } catch (e) {
      setRefreshError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const configured = needsKey ? !!p.cfg.apiKey : true;
  return (
    <Card data-testid={`provider-${p.id}`}>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold">{p.label}</h3>
          {!configured ? (
            <Badge>{tr('Belum diatur', 'Not configured')}</Badge>
          ) : p.status?.lastTestOk === true ? (
            <Badge tone="success">{tr('Terhubung', 'Connected')}</Badge>
          ) : p.status?.lastTestOk === false ? (
            <Badge tone="danger">{tr('Gagal', 'Error')}</Badge>
          ) : (
            <Badge>{tr('Belum diuji', 'Untested')}</Badge>
          )}
        </div>
        <Switch checked={p.cfg.enabled} onChange={(v) => p.onChange({ enabled: v })} label={tr(`Aktifkan ${p.label}`, `Enable ${p.label}`)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={p.id === 'ollama' ? tr('Alamat server', 'Host') : 'Base URL'}>
          <DraftInput value={p.cfg.baseUrl} onCommit={(baseUrl) => p.onChange({ baseUrl })} />
        </Field>
        {needsKey && (
          <Field label={tr('Kunci API (disimpan di komputer ini)', 'API key (stored on this computer)')}>
            <KeyInput
              value={p.cfg.apiKey ?? ''}
              placeholder={p.id === 'nvidia' ? 'nvapi-…' : 'sk-or-…'}
              onSave={(v) => p.onChange({ apiKey: v || undefined })}
            />
          </Field>
        )}
        {p.id !== 'ollama' && p.onFreeOnly && (
          <label className="flex flex-wrap items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={!!p.freeOnly} onChange={(e) => p.onFreeOnly?.(e.target.checked)} aria-label={tr('Hanya model gratis', 'Free models only')} />
            <b>{tr('Hanya model gratis', 'Free models only')}</b>
            <span className="text-xs text-muted-foreground">{tr('Daftar hanya menampilkan model gratis, dan model berbayar tidak pernah dipanggil (Studio dan Autopilot).', 'The list shows only free models and a paid one is never called (Studio and Autopilot).')}</span>
          </label>
        )}
        <Field label={tr('Model utama', 'Default model')}>
          <div className="flex gap-2">
            <Select aria-label={tr('Model utama', 'Default model')} value={p.cfg.model ?? ''} onChange={(e) => p.onChange({ model: e.target.value || undefined })}>
              <option value="">{tr('— pilih —', '— select —')}</option>
              {p.models.filter((m) => !p.freeOnly || m.providerId === 'ollama' || m.isFree).map((m) => (
                <option key={m.id} value={m.id}>
                  {modelOptionLabel(m)}
                </option>
              ))}
            </Select>
            <Button variant="outline" size="icon" onClick={refresh} disabled={refreshing} aria-label={tr('Muat ulang daftar model', 'Refresh models')} title={tr('Muat ulang daftar model', 'Refresh models')}>
              <RefreshCw className={refreshing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
            </Button>
          </div>
          {selected && <div className="mt-1 flex gap-1">{modelBadges(selected)}</div>}
          {refreshError && <p className="mt-1 text-xs text-destructive">{refreshError}</p>}
        </Field>
        <Field label={tr('Batas waktu tunggu (detik)', 'Timeout (s)')}>
          <NumberInput min={5} max={1800} value={Math.round(p.cfg.timeoutMs / 1000)} onCommit={(v) => p.onChange({ timeoutMs: v * 1000 })} />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <Button variant="outline" size="sm" onClick={runTest} disabled={testing}>
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {testing ? tr('Menguji…', 'Testing…') : tr('Uji koneksi', 'Test connection')}
        </Button>
        {result && (
          <span role="status" className={result.ok ? 'flex min-w-0 items-center gap-1 text-success' : 'flex min-w-0 items-center gap-1 text-destructive'}>
            {result.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            {result.ok ? 'OK' : tr('Gagal', 'Failed')} — {result.message}
            {result.latencyMs ? ` (${result.latencyMs} ms)` : ''}
          </span>
        )}
        {p.status?.lastSuccessAt && (
          <span className="text-xs text-muted-foreground">{tr('Terakhir berhasil', 'Last success')}: {new Date(p.status.lastSuccessAt).toLocaleString(locale())}</span>
        )}
      </div>
      {p.id === 'ollama' && (
        <p className="mt-2 text-xs text-muted-foreground">
          {tr('Biaya Rp0, belum termasuk listrik dan perangkat. Jika uji koneksi menghasilkan 403, jalankan Ollama dengan', 'Cost Rp0, local hardware/electricity not included. If tests return 403, start Ollama with')}{' '}
          <code className="break-all">OLLAMA_ORIGINS=chrome-extension://*</code>.
        </p>
      )}
      {p.id === 'nvidia' && (
        <div className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <Switch checked={!!p.cfg.freeTier} onChange={(v) => { p.onChange({ freeTier: v }); void db.models.where('providerId').equals('nvidia').modify({ isFree: v }); }} label={tr('NVIDIA tingkat developer gratis', 'NVIDIA free developer tier')} />
          <span>
            {tr(
              'Akun NVIDIA saya tingkat developer gratis (tanpa tagihan). Anggap modelnya gratis supaya bisa dipakai Autopilot dan mode “hanya gratis”. Muat ulang daftar model setelah mengubahnya. Biarkan mati jika akun Anda memakai tagihan.',
              'My NVIDIA account is the free developer tier (no billing). Treat its models as free so “free only” and Autopilot can use them. Refresh the model list after switching. Leave off if your account has paid billing.',
            )}
          </span>
        </div>
      )}
    </Card>
  );
}

/**
 * Local state while typing/pasting (settings are saved asynchronously, so a controlled input could drop a paste);
 * saved on blur, Enter or the Save button.
 */
function KeyInput({ value, placeholder, onSave, ...field }: { id?: string; value: string; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [show, setShow] = useState(false);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = draft.replace(/\s+/g, '');
    if (v !== value) onSave(v);
  };
  return (
    <div className="flex gap-2">
      <Input
        aria-label={tr('Kunci API', 'API key')}
        {...field}
        type={show ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <Button variant="outline" size="sm" type="button" onClick={() => setShow((s) => !s)}>
        {show ? tr('Tutup', 'Hide') : tr('Lihat', 'Show')}
      </Button>
      <Button size="sm" type="button" onClick={commit}>
        {tr('Simpan', 'Save')}
      </Button>
    </div>
  );
}
