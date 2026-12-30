import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2, Wrench } from 'lucide-react';
import { Button, Card, CardTitle, Field, Select, Switch } from '@/components/ui';
import { locale, tr } from '@/i18n';
import { ModelRegistry } from '@/services/ai/ModelRegistry';
import type { HealStep } from '@/services/publishing/rpa/heal';
import { forgetRule, learnedRules, RULES_KEY, type LearnedRule } from '@/services/publishing/rpa/learnedRules';
import type { DeepPartial } from '@/services/storage/settings';
import type { Settings } from '@/types/models';

const stepName = (s: HealStep) => ({
  composerOpen: tr('Tombol buat postingan', 'Create post button'),
  textbox: tr('Kolom teks', 'Text field'),
  postButton: tr('Tombol kirim postingan', 'Post button'),
  replyButton: tr('Tombol balas komentar', 'Reply button'),
  replyExpand: tr('Tombol perluas kolom komentar', 'Expand reply box'),
  replySend: tr('Tombol kirim komentar', 'Send reply button'),
})[s];

/** Settings of the self-repair for renamed Threads buttons, and what it has learned. */
export function LearnedRules({ settings, update }: { settings: Settings; update: (p: DeepPartial<Settings>) => Promise<void> }) {
  const [rules, setRules] = useState<LearnedRule[]>([]);
  const models = useLiveQuery(() => ModelRegistry.list('ollama'), []) ?? [];
  const { enabled, model } = settings.selfHeal;
  const names = [...new Set([model, ...models.map((m) => m.id)])];

  useEffect(() => {
    const read = () => void learnedRules().then(setRules);
    read();
    const onChange = (c: Record<string, chrome.storage.StorageChange>) => { if (c[RULES_KEY]) read(); };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  return (
    <Card className="p-5 sm:p-6">
      <CardTitle className="mb-3 flex items-center gap-2">
        <Wrench className="h-5 w-5 text-primary" aria-hidden /> {tr('Perbaikan tombol otomatis', 'Automatic button repair')}
      </CardTitle>
      <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
        {tr(
          'Berlaku untuk postingan Threads, komentar Threads, dan postingan grup Facebook. Jika nama tombol berubah, model AI di komputer ini mencari penggantinya. Aturan baru disimpan hanya setelah postingan terbukti terbit, dan dihapus setelah gagal dua kali berturut-turut.',
          'For Threads posts, Threads comments and Facebook group posts. If a button is renamed, the AI model on this computer finds the new one. A new rule is saved only after the post is confirmed live, and removed after two failures in a row.',
        )}
      </p>
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-3 text-sm">
          {tr('Aktifkan perbaikan otomatis', 'Enable automatic repair')}
          <Switch checked={enabled} onChange={(v) => void update({ selfHeal: { enabled: v } })} label={tr('Aktifkan perbaikan otomatis', 'Enable automatic repair')} />
        </div>
        <Field label={tr('Model Ollama', 'Ollama model')}>
          <Select value={model} disabled={!enabled} onChange={(e) => void update({ selfHeal: { model: e.target.value } })}>
            {names.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
      </div>
      <h3 className="mb-2 mt-5 text-sm font-medium">{tr('Aturan yang dipelajari', 'Learned rules')} ({rules.length})</h3>
      {!rules.length ? (
        <p className="text-sm text-muted-foreground">{tr('Belum ada. Aturan bawaan masih dipakai.', 'None yet. The built-in rules are in use.')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-medium">{r.platform === 'fbgroup' ? tr('Grup Facebook', 'Facebook group') : 'Threads'}: {stepName(r.step)}</span> → “{r.name}”
                <span className="block text-muted-foreground">
                  {new Date(r.learnedAt).toLocaleDateString(locale())} · {r.model} · {tr(`berhasil ${r.ok}, gagal ${r.fail}`, `${r.ok} worked, ${r.fail} failed`)}
                </span>
              </span>
              <Button variant="outline" aria-label={tr(`Hapus aturan ${r.name}`, `Delete rule ${r.name}`)} onClick={() => void forgetRule(r.id).then(learnedRules).then(setRules)}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
