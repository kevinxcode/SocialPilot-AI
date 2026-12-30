import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Button, Card, CardTitle, Field, NumberInput, Select, Switch } from '@/components/ui';
import { locale, tr } from '@/i18n';
import { useSettings } from '@/hooks/useSettings';
import { db } from '@/services/storage/db';
import { createProvider, PROVIDER_LABELS } from '@/services/ai/providers';
import { ModelRegistry } from '@/services/ai/ModelRegistry';
import { clearHealth } from '@/services/ai/health';
import { CostGuard, USD_TO_IDR, startOfTodayMs } from '@/services/ai/CostGuard';
import type { ProviderConfig, ProviderId, RouterMode } from '@/types/models';
import { ProviderCard } from './ProviderCard';

const IDS: ProviderId[] = ['ollama', 'nvidia', 'openrouter'];

async function ensureHostPermission(url: string): Promise<boolean> {
  try {
    const u = new URL(url);
    const pattern = `${u.protocol}//${u.hostname}/*`;
    if (await chrome.permissions.contains({ origins: [pattern] })) return true;
    return chrome.permissions.request({ origins: [pattern] });
  } catch {
    return false;
  }
}

export function AIProvidersPage() {
  const { settings, update } = useSettings();
  const statuses = useLiveQuery(() => db.providers.toArray(), []) ?? [];
  const models = useLiveQuery(() => db.models.toArray(), []) ?? [];
  const usage = useLiveQuery(() => CostGuard.summary({ from: startOfTodayMs(settings?.timezone), to: Date.now() + 60_000 }), [settings?.timezone]);
  if (!settings) return null;

  const setProvider = (id: ProviderId, patch: Partial<ProviderConfig>) => update({ providers: { [id]: patch } });
  const move = (i: number, d: -1 | 1) => {
    const pr = [...settings.router.priority];
    const j = i + d;
    if (j < 0 || j >= pr.length) return;
    [pr[i], pr[j]] = [pr[j], pr[i]];
    update({ router: { priority: pr } });
  };

  const test = async (id: ProviderId) => {
    const cfg = (await import('@/services/storage/settings').then((m) => m.getSettings())).providers[id];
    if (id === 'ollama' && !(await ensureHostPermission(cfg.baseUrl))) {
      return { ok: false, message: tr('Izin mengakses alamat Ollama ini ditolak', 'Host permission denied for this Ollama host'), latencyMs: 0 };
    }
    const r = await createProvider(id, cfg).test();
    await db.providers.put({
      ...((await db.providers.get(id)) ?? { id }),
      lastTestOk: r.ok,
      lastTestMessage: r.message,
      lastLatencyMs: r.latencyMs,
      ...(r.ok ? { lastSuccessAt: Date.now() } : { lastError: r.message }),
    });
    if (r.ok) {
      await ModelRegistry.refresh(id).catch(() => undefined);
      await clearHealth(id); // a passing test gives this provider's resting models a fresh chance
    }
    return r;
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardTitle>{tr('Pemilihan AI otomatis', 'Smart Router')}</CardTitle>
        <p className="mb-4 text-sm text-muted-foreground">{tr('Menentukan penyedia mana yang dipakai dan penggantinya jika gagal. Pengaturan ini berlaku untuk semua project.', 'Decides which provider is used and what replaces it when it fails. Shared by all projects.')}</p>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Mode">
            <Select value={settings.router.mode} onChange={(e) => update({ router: { mode: e.target.value as RouterMode } })}>
              <option value="auto">{tr('Otomatis (urutan prioritas + cadangan)', 'Auto (priority + fallback)')}</option>
              <option value="manual">{tr('Manual (satu penyedia, tanpa cadangan)', 'Manual (one provider, no fallback)')}</option>
              <option value="freeOnly">{tr('Hanya yang gratis', 'Free only')}</option>
              <option value="offline">{tr('Offline (hanya Ollama)', 'Offline (Ollama only)')}</option>
            </Select>
          </Field>
          {settings.router.mode === 'manual' && (
            <Field label={tr('Penyedia', 'Manual provider')}>
              <Select
                value={settings.router.manualProvider ?? ''}
                onChange={(e) => update({ router: { manualProvider: (e.target.value || undefined) as ProviderId | undefined } })}
              >
                <option value="">{tr('— pilih —', '— select —')}</option>
                {IDS.map((id) => (
                  <option key={id} value={id}>
                    {PROVIDER_LABELS[id]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={tr('Izinkan model berbayar (saat Anda memakai Studio)', 'Allow paid models (interactive)')}>
            <div className="flex h-9 items-center">
              <Switch checked={settings.router.allowPaid} onChange={(v) => update({ router: { allowPaid: v } })} label={tr('Izinkan model berbayar', 'Allow paid models')} />
            </div>
          </Field>
          <Field label={tr('Batas biaya harian (USD)', 'Daily cost cap (USD)')}>
            <NumberInput min={0} step={0.1} integer={false} value={settings.router.dailyCapUsd} onCommit={(v) => update({ router: { dailyCapUsd: v } })} />
          </Field>
        </div>
        <div className="mt-4">
          <div className="mb-1 text-xs font-medium text-muted-foreground">{tr('Urutan prioritas (Otomatis / Hanya yang gratis)', 'Priority (Auto / Free only)')}</div>
          <ol className="flex flex-wrap gap-2">
            {settings.router.priority.map((id, i) => (
              <li key={id} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm">
                <span className="text-muted-foreground">{i + 1}.</span> {PROVIDER_LABELS[id]}
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => move(i, -1)} aria-label={tr(`Naikkan ${PROVIDER_LABELS[id]}`, `Move ${id} up`)}>
                  <ArrowUp className="h-3 w-3" />
                </Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => move(i, 1)} aria-label={tr(`Turunkan ${PROVIDER_LABELS[id]}`, `Move ${id} down`)}>
                  <ArrowDown className="h-3 w-3" />
                </Button>
              </li>
            ))}
          </ol>
        </div>
      </Card>

      {IDS.map((id) => (
        <ProviderCard
          key={id}
          id={id}
          label={PROVIDER_LABELS[id]}
          cfg={settings.providers[id]}
          status={statuses.find((s) => s.id === id)}
          models={models.filter((m) => m.providerId === id).sort((a, b) => a.name.localeCompare(b.name))}
          onChange={(patch) => setProvider(id, patch)}
          freeOnly={!settings.router.allowPaid && !settings.autopilot.allowPaid}
          onFreeOnly={(v) => update({ router: { allowPaid: !v }, autopilot: { allowPaid: v ? false : settings.autopilot.allowPaid } })}
          onTest={() => test(id)}
          onRefresh={async () => {
            if (id === 'ollama' && !(await ensureHostPermission(settings.providers.ollama.baseUrl))) throw new Error(tr('Izin mengakses alamat ini ditolak', 'Host permission denied'));
            await ModelRegistry.refresh(id);
          }}
        />
      ))}

      <Card>
        <CardTitle>{tr('Biaya AI hari ini (semua project)', 'AI cost today (all projects)')}</CardTitle>
        <div className="grid gap-2 text-sm sm:grid-cols-3">
          {IDS.map((id) => {
            const u = usage?.[id];
            return (
              <div key={id} className="rounded-md bg-muted p-3">
                <div className="font-medium">{PROVIDER_LABELS[id]}</div>
                <div className="text-muted-foreground">
                  {u?.calls ?? 0} {tr('panggilan', 'calls')} · {((u?.inTokens ?? 0) + (u?.outTokens ?? 0)).toLocaleString(locale())} token
                </div>
                <div>
                  {id === 'ollama'
                    ? tr('Rp0, belum termasuk listrik dan perangkat', 'Rp0, local hardware/electricity not included')
                    : `$${(u?.costUsd ?? 0).toFixed(4)} ≈ Rp${Math.round((u?.costUsd ?? 0) * USD_TO_IDR).toLocaleString('id-ID')}`}
                  {u?.unknownCostCalls ? tr(` (+${u.unknownCostCalls} panggilan tanpa data harga)`, ` (+${u.unknownCostCalls} calls with unknown price)`) : ''}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
