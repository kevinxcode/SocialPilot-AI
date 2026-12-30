import { useId, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { RefreshCw } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Field, Input, PageHeader, PageSkeleton, Select } from '@/components/ui';
import { agentName } from '@/components/labels';
import { useProject } from '@/hooks/useProject';
import { tr } from '@/i18n';
import { ModelRegistry } from '@/services/ai/ModelRegistry';
import { db } from '@/services/storage/db';
import type { AgentConfig, AgentId, AIModel, RouterMode, Settings } from '@/types/models';

/** Agents that really call a model; the others are plain rules. */
const AGENTS: AgentId[] = ['writer', 'editor', 'researcher', 'analyst', 'wa-supervisor', 'wa-service', 'wa-sales', 'wa-support', 'wa-validator', 'product', 'visual'];

const recommended: Partial<Record<AgentId, string>> = {
  'wa-supervisor': 'qwen3:8b', 'wa-service': 'qwen3:8b', 'wa-sales': 'qwen3.8:27b',
  writer: 'qwen3.8:27b', editor: 'qwen3.8:27b', researcher: 'qwen3.8:27b', visual: 'qwen3-vl:8b',
};

/** The model an agent is set to: its own setting, else the older autopilot-only choice. */
export function agentModel(s: Settings, agent: AgentId): AgentConfig['model'] {
  const own = s.agents[agent]?.model;
  return own !== undefined ? own : (s.autopilot.agentModels?.[agent] ?? null);
}

/** Saves the model in both places, so older autopilot data cannot bring a removed choice back. */
export const agentModelPatch = (agent: AgentId, model: AgentConfig['model']) => ({
  agents: { [agent]: { model } },
  autopilot: { agentModels: { [agent]: model } },
});

/** Models that may be chosen with the current provider mode and payment settings. */
export function eligibleModels(s: Settings, models: AIModel[]): AIModel[] {
  return models.filter((m) => s.providers[m.providerId]?.enabled &&
    (m.providerId === 'ollama' || (s.router.mode !== 'offline' &&
      (m.isFree || (s.router.mode !== 'freeOnly' && (s.autopilot.allowPaid || s.router.allowPaid) && !!m.pricing)))));
}

/** A number that may be left empty: empty = the app's default. Saves on blur or Enter. */
function LimitInput({ label, value, min, max, integer = true, onCommit }: {
  label: string; value?: number | null; min: number; max: number; integer?: boolean; onCommit: (v: number | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const commit = () => {
    if (draft === undefined) return;
    const text = draft.trim().replace(',', '.');
    const n = Number(text);
    if (text && (!Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || n > max)) {
      return setError(tr(`Isi ${integer ? 'bilangan bulat' : 'angka'} ${min}–${max}, atau kosongkan`, `Enter ${integer ? 'a whole number' : 'a number'} ${min}–${max}, or leave empty`));
    }
    setError('');
    setDraft(undefined);
    const next = text ? n : null;
    if (next !== (value ?? null)) onCommit(next);
  };
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">{label}</label>
      {/* type text: a number field hides what was typed when it is not a number, so it could not be told from empty */}
      <Input id={id} inputMode={integer ? 'numeric' : 'decimal'} value={draft ?? value ?? ''} placeholder={tr('Bawaan', 'Default')}
        aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => { setDraft(e.target.value); setError(''); }} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      {error && <p id={`${id}-error`} role="alert" className="mt-1 text-[13px] text-destructive">{error}</p>}
    </div>
  );
}

function AgentRow({ agent, settings, models, update }: { agent: AgentId; settings: Settings; models: AIModel[]; update: ReturnType<typeof useProject>['update'] }) {
  const cfg = settings.agents[agent] ?? {};
  const pin = agentModel(settings, agent);
  const keyOf = (m: { providerId: string }, id: string) => `${m.providerId}:${id}`;
  const value = pin ? keyOf(pin, pin.modelId) : '';
  const known = models.some((m) => keyOf(m, m.id) === value);
  // null = back to the default; the settings merge ignores undefined.
  const set = (patch: { [K in keyof AgentConfig]?: AgentConfig[K] | null }) => void update({ agents: { [agent]: patch as AgentConfig } });
  const custom = [cfg.temperature, cfg.maxTokens, cfg.contextLength, cfg.timeoutMs, cfg.retries].some((v) => v != null);
  const name = agentName(agent);
  return (
    <li className="py-4">
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <h4 className="flex items-center gap-2 text-sm font-semibold">
          {name} {custom && <Badge tone="info">{tr('Diubah', 'Customised')}</Badge>}
        </h4>
        <Select aria-label={tr(`Model untuk ${name}`, `Model for ${name}`)} value={value} onChange={(e) => {
          const m = models.find((x) => keyOf(x, x.id) === e.target.value);
          void update(agentModelPatch(agent, m ? { providerId: m.providerId, modelId: m.id } : null));
        }}>
          <option value="">{tr('Ikuti pengaturan umum', 'Use the general setting')}</option>
          {pin && !known && <option disabled value={value}>{tr('Tidak tersedia', 'Unavailable')} · {value}</option>}
          {models.map((m) => <option key={keyOf(m, m.id)} value={keyOf(m, m.id)}>{m.providerId} · {m.name}</option>)}
        </Select>
      </div>
      {pin && !known && <p className="mt-2 text-[13px] text-warning">{tr('Model ini tidak bisa dipakai dengan pengaturan sekarang. Agen ini akan gagal sampai model lain dipilih.', 'This model cannot be used with the current settings. The agent will fail until another model is chosen.')}</p>}
      <details className="mt-2">
        <summary className="cursor-pointer text-[13px] text-primary">{tr(`Batas dan gaya ${name}`, `Limits and style of ${name}`)}</summary>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <LimitInput label={tr('Temperatur (0–2)', 'Temperature (0–2)')} integer={false} min={0} max={2} value={cfg.temperature} onCommit={(v) => set({ temperature: v })} />
          <LimitInput label={tr('Token konteks (Ollama)', 'Context tokens (Ollama)')} min={512} max={262_144} value={cfg.contextLength} onCommit={(v) => set({ contextLength: v })} />
          <LimitInput label={tr('Token jawaban', 'Answer tokens')} min={16} max={32_768} value={cfg.maxTokens} onCommit={(v) => set({ maxTokens: v })} />
          <LimitInput label={tr('Batas waktu (detik)', 'Time limit (seconds)')} min={5} max={1800} value={cfg.timeoutMs == null ? null : cfg.timeoutMs / 1000} onCommit={(v) => set({ timeoutMs: v === null ? null : v * 1000 })} />
          <LimitInput label={tr('Coba ulang', 'Retries')} min={0} max={5} value={cfg.retries} onCommit={(v) => set({ retries: v })} />
        </div>
      </details>
    </li>
  );
}

const MODES: [RouterMode, string, string][] = [
  ['auto', 'Otomatis (dengan cadangan)', 'Automatic (with fallback)'],
  ['manual', 'Manual (satu penyedia, tanpa cadangan)', 'Manual (one provider, no fallback)'],
  ['freeOnly', 'Hanya yang gratis', 'Free only'],
  ['offline', 'Offline (hanya Ollama)', 'Offline (Ollama only)'],
];

export function ModelManagementPage() {
  const { settings, update, brand, ready } = useProject();
  const models = useLiveQuery(() => db.models.toArray(), []);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  if (!ready || !settings || !models) return <PageSkeleton />;
  const local = models.filter((m) => m.providerId === 'ollama').sort((a, b) => a.name.localeCompare(b.name));
  const { router } = settings;
  const available = AGENTS.filter(agent => settings.providers.ollama.enabled && local.some(m =>
    m.id === recommended[agent] && (agent !== 'visual' || m.vision)));
  const applyLocal = async () => {
    const pins = Object.fromEntries(available.map(agent => [agent, { providerId: 'ollama', modelId: recommended[agent] }]));
    await update({ agents: Object.fromEntries(available.map(agent => [agent, { model: pins[agent] }])), autopilot: { agentModels: pins } });
    setResult({ ok: true, text: tr('Model lokal diterapkan ke project ini.', 'Local models applied to this project.') });
  };

  const refresh = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      const found = await ModelRegistry.refresh('ollama');
      setResult(found.length
        ? { ok: true, text: tr(`${found.length} model ditemukan.`, `${found.length} models found.`) }
        : { ok: false, text: tr('Ollama aktif, tetapi belum ada model. Pasang dengan: ollama pull qwen3:8b', 'Ollama is running but has no models. Install one with: ollama pull qwen3:8b') });
    } catch (e) {
      setResult({ ok: false, text: tr(`Ollama tidak bisa dihubungi: ${(e as Error).message}`, `Ollama could not be reached: ${(e as Error).message}`) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader description={tr('Pilih model AI untuk setiap agen. Mode penyedia berlaku untuk semua project; pilihan per agen hanya untuk project ini.', 'Choose the AI model of each agent. The provider mode is shared by all projects; agent choices are for this project only.')} />
      <Card className="p-5">
        <CardTitle>{tr('Penyedia dan cadangan', 'Providers and fallback')}</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field className="[&>label]:text-[13px]" label={tr('Mode penyedia (semua project)', 'Provider mode (all projects)')}>
            <Select value={router.mode} onChange={(e) => void update({ router: { mode: e.target.value as RouterMode } })}>
              {MODES.map(([mode, id, en]) => <option key={mode} value={mode}>{tr(id, en)}</option>)}
            </Select>
          </Field>
          {router.mode === 'manual' && (
            <Field className="[&>label]:text-[13px]" label={tr('Penyedia yang dipakai', 'Provider to use')}>
              <Select value={router.manualProvider ?? ''} onChange={(e) => void update({ router: { manualProvider: e.target.value as typeof router.manualProvider } })}>
                <option value="" disabled>{tr('— pilih —', '— select —')}</option>
                {router.priority.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </Field>
          )}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {router.mode === 'offline'
            ? tr('Hanya Ollama di komputer ini yang dipakai. Pilihan model cloud diabaikan.', 'Only Ollama on this computer is used. Cloud model choices are ignored.')
            : router.mode === 'manual'
              ? tr('Jika penyedia ini gagal, tidak ada penggantinya.', 'If this provider fails, nothing replaces it.')
              : tr(`Jika satu penyedia gagal, berikutnya dicoba: ${router.priority.filter((p) => settings.providers[p]?.enabled).join(' → ') || 'belum ada yang aktif'}.`,
                `If one provider fails the next is tried: ${router.priority.filter((p) => settings.providers[p]?.enabled).join(' → ') || 'none enabled'}.`)}
          {' '}{tr('Agen dengan model khusus tidak memakai cadangan.', 'An agent with its own model has no fallback.')}
        </p>
        <a href="#/providers" className="mt-2 inline-block text-sm text-primary hover:underline">{tr('Kelola penyedia, kunci API, dan urutan', 'Manage providers, API keys and order')} →</a>
      </Card>
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="mb-0">{tr('Model Ollama terpasang', 'Installed Ollama models')}</CardTitle>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden /> {tr('Muat ulang daftar', 'Refresh list')}
          </Button>
        </div>
        <details className="my-3 rounded-lg bg-muted/50 p-3 text-sm">
          <summary className="cursor-pointer font-medium">{tr('Rekomendasi model lokal', 'Suggested local models')}</summary>
          <p className="my-2">{tr('Hanya pilihan agen dengan model tersedia yang akan diganti. Agen tersebut tidak memakai cadangan.', 'Only agents with available models will be changed. These agents will have no fallback.')}</p>
          {AGENTS.filter(agent => recommended[agent]).map(agent => <p key={agent}>{agentName(agent)} · {recommended[agent]} {available.includes(agent) ? '✓' : tr('(tidak tersedia)', '(unavailable)')}</p>)}
          <Button variant="outline" size="sm" className="mt-2" disabled={!available.length} onClick={applyLocal}>{tr(`Terapkan ke ${available.length} agen`, `Apply to ${available.length} agents`)}</Button>
        </details>
        {result && <p role={result.ok ? 'status' : 'alert'} className={`mt-2 break-words text-sm ${result.ok ? 'text-success' : 'text-destructive'}`}>{result.text}</p>}
        {local.length ? (
          <ul className="mt-3 divide-y divide-border">
            {local.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="break-all font-medium">{m.name}</span>
                {m.vision && <Badge tone="info">{tr('Bisa membaca gambar', 'Reads images')}</Badge>}
                {settings.providers.ollama.model === m.id && <Badge tone="success">{tr('Model umum', 'General model')}</Badge>}
                {!!m.contextLength && <span className="text-[13px] text-muted-foreground">{tr('konteks', 'context')} {m.contextLength.toLocaleString()}</span>}
              </li>
            ))}
          </ul>
        ) : <Empty className="mt-3">{tr('Belum ada model tersimpan. Jalankan Ollama lalu muat ulang daftar.', 'No models saved yet. Start Ollama, then refresh the list.')}</Empty>}
      </Card>
      <Card className="p-5">
        <CardTitle>{tr('Model per agen', 'Model per agent')}{brand ? ` · ${brand.name}` : ''}</CardTitle>
        <p className="text-sm text-muted-foreground">{tr('Kolom kosong memakai nilai bawaan yang cocok untuk tiap tugas.', 'Empty fields use the default that suits each task.')}</p>
        <ul className="divide-y divide-border">
          {AGENTS.map((agent) => <AgentRow key={agent} agent={agent} settings={settings} models={eligibleModels(settings, models)} update={update} />)}
        </ul>
      </Card>
    </div>
  );
}
