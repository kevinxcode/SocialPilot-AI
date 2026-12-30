import { useEffect, useState } from 'react';
import { Card, Field, NumberInput, Select, Switch } from '@/components/ui';
import { MAX_MINUTES, MAX_REPLIES, isManual, sessionLimits, setManual } from '@/services/whatsapp/session';
import { enableShortcut, shortcutEnabled } from '@/services/whatsapp/web';
import { WhatsAppCloud } from './WhatsAppCloud';
import { AccountField, ConsentCard, linkClass, usePrivacy, type WaContext } from './WhatsAppParts';

export function WhatsAppSettings({ ctx }: { ctx: WaContext }) {
  const { brand, settings, save, t, id, link } = ctx;
  const { privacy, consent } = usePrivacy(ctx);
  const [manual, setMode] = useState(() => isManual(brand.id));
  const [shortcut, setShortcut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const limits = sessionLimits(settings.whatsapp);
  useEffect(() => { void shortcutEnabled().then(setShortcut).catch(() => setShortcut(false)); }, []);
  async function toggleShortcut(on: boolean) {
    setBusy(true); warn('');
    try { await enableShortcut(on); setShortcut(await shortcutEnabled()); }
    catch (e) { warn((e as Error).message); }
    finally { setBusy(false); }
  }
  const row = 'flex items-center justify-between gap-4 border-t border-border pt-4';
  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <h2 className="text-base font-semibold">{t('Akun dan mode', 'Account and mode')} · {brand.name}</h2>
        <AccountField ctx={ctx} />
        <Field label={t('Mode balasan', 'Reply mode')} hint={t('Manual: AI tidak ikut campur, dan Autopilot project ini berhenti. Copilot: AI membuat draf dan Autopilot dapat dimulai.', 'Manual: AI stays out and Autopilot of this project stops. Copilot: AI drafts replies and Autopilot can be started.')}>
          <Select value={manual ? 'manual' : 'copilot'} onChange={(e) => { const on = e.target.value === 'manual'; setManual(brand.id, on); setMode(on); }}>
            <option value="copilot">Copilot</option><option value="manual">Manual</option>
          </Select>
        </Field>
      </Card>
      <Card className="space-y-4">
        <h2 className="text-base font-semibold">{t('Batas Autopilot', 'Autopilot limits')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t(`Balasan per sesi (maks. ${MAX_REPLIES})`, `Replies per session (max. ${MAX_REPLIES})`)}>
            <NumberInput min={1} max={MAX_REPLIES} value={limits.maxReplies} onCommit={(maxReplies) => void save({ maxReplies })} />
          </Field>
          <Field label={t(`Menit per sesi (maks. ${MAX_MINUTES})`, `Minutes per session (max. ${MAX_MINUTES})`)}>
            <NumberInput min={1} max={MAX_MINUTES} value={limits.maxMinutes} onCommit={(maxMinutes) => void save({ maxMinutes })} />
          </Field>
        </div>
        <div className={row}>
          <div className="min-w-0"><strong>{t('Balas juga pesan yang sudah menunggu', 'Also answer messages already waiting')}</strong>
            <p className="text-muted-foreground">{t('Mati: hanya pesan yang masuk setelah sesi dimulai yang dibalas. Nyala: pesan lama yang belum dibalas ikut dibalas.', 'Off: only messages that arrive after the start are answered. On: older unanswered messages are answered too.')}</p>
          </div>
          <Switch checked={settings.whatsapp.answerPending} label={t('Balas juga pesan yang sudah menunggu', 'Also answer messages already waiting')} onChange={(answerPending) => void save({ answerPending })} />
        </div>
        <p className="text-muted-foreground">{t('Perubahan batas berlaku untuk sesi berikutnya.', 'Changed limits apply to the next session.')}</p>
      </Card>
      <ConsentCard ctx={ctx} privacy={privacy} consent={consent} />
      <Card className="space-y-4">
        <h2 className="text-base font-semibold">{t('Pintasan dan materi', 'Shortcut and material')}</h2>
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0"><strong>{t('Pintasan di WhatsApp Web', 'WhatsApp Web shortcut')}</strong>
            <p className="text-muted-foreground">{t('Tombol SocialPilot di WhatsApp Web untuk membuka panel balasan tanpa berpindah tab.', 'A SocialPilot button in WhatsApp Web that opens the reply panel without switching tabs.')}</p>
          </div>
          <Switch checked={shortcut} disabled={busy} label={t('Pintasan di WhatsApp Web', 'WhatsApp Web shortcut')} onChange={(v) => void toggleShortcut(v)} />
        </div>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <p className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-4">
          <a className={linkClass} {...link('#/training')}>{t('Pelatihan AI', 'AI training')}</a>
          <a className={linkClass} {...link('#/personality')}>{t('Kepribadian AI', 'AI personality')}</a>
          <a className={linkClass} {...link('#/providers')}>{t('Penyedia AI', 'AI providers')}</a>
        </p>
      </Card>
      <WhatsAppCloud brandId={brand.id} id={id} />
    </div>
  );
}
