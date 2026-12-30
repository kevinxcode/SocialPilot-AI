import { useState } from 'react';
import { sendToSw } from '@/background/messages';
import { useLiveQuery } from 'dexie-react-hooks';
import { Loader2, Sparkles, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Input, Skeleton, Switch, useConfirm, useToast } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { tr } from '@/i18n';
import { db } from '@/services/storage/db';
import { recordTopic, researchTopics } from '@/services/content/topics';
import { aiRouter } from '@/services/ai/AIRouter';

export function TopicsPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { settings, update, brand, projectId, owns } = useProject();
  const all = useLiveQuery(() => db.topics.toArray(), []);
  const topics = (all ?? []).filter(owns);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [trend, setTrend] = useState<{ busy?: boolean; msg?: string; ok?: boolean }>({});
  const runTrending = async () => {
    setTrend({ busy: true });
    const r = await sendToSw({ type: 'researchTrending' });
    setTrend({ msg: r.message, ok: r.ok });
  };
  const sorted = [...topics].sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.uses - a.uses || a.name.localeCompare(b.name));

  const add = async () => {
    if (!name.trim()) return;
    await recordTopic(name.trim(), 'manual', false, Date.now(), projectId);
    setName('');
  };

  const research = async () => {
    setBusy(true);
    try {
      if (!brand) throw new Error(tr('Buat project dulu', 'Create a project first'));
      const summary = `${brand.name} — ${brand.industry}\n${brand.description}\nAudience: ${brand.audience}\nProducts: ${brand.products}`;
      const added = await researchTopics(summary, aiRouter, 10, projectId);
      toast(added.length ? tr(`${added.length} topik ditambahkan`, `Added ${added.length} topics`) : tr('Tidak ada topik baru', 'No new topics found'));
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardTitle>{tr('Topik Threads', 'Threads topics')}</CardTitle>
        <p className="mb-3 text-sm text-muted-foreground">
          {tr(
            'Sebelum postingan Threads terbit, AI memilih satu topik (kolom “Komunitas atau topik”), terutama dari topik aktif di bawah. Topik baru pilihan AI otomatis masuk ke sini. Matikan atau hapus yang tidak Anda inginkan.',
            'Before each Threads post the AI picks one topic (the “Community or topic” field), preferring enabled topics below. New topics the AI chooses are added here automatically. Disable or delete the ones you don’t want.',
          )}
        </p>
        <p className="mb-3 text-sm font-medium">{tr('Setiap postingan Threads perlu topik. Jika topik gagal dipasang, postingan ditahan dan dicoba lagi.', 'Every Threads post needs a topic. If none can be set, the post is held and retried instead of going out without one.')}</p>
        <div className="flex flex-wrap gap-2">
          <Input className="max-w-xs" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label={tr('Nama topik', 'Topic name')} placeholder="Bisnis Laundry" maxLength={50} />
          <Button variant="outline" onClick={add}>
            {tr('Tambah', 'Add')}
          </Button>
          <Button onClick={research} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {tr('Cari topik dengan AI', 'Research topics with AI')}
          </Button>
        </div>
      </Card>
      <Card>
        <CardTitle>{tr('Riset tren harian', 'Daily trending research')}</CardTitle>
        <p className="mb-3 text-sm text-muted-foreground">
          {tr(
            'Sekali sehari, pada jam autopilot dan saat Chrome terbuka, SocialPilot membuka tab latar belakang dan membaca postingan Threads teramai untuk 3 topik teratas Anda. AI mengubahnya menjadi 6 ide orisinal. Autopilot memakai ide terbaru lebih dulu.',
            'Once a day (inside the autopilot window, when Chrome is open) SocialPilot opens a background tab, reads the most engaged Threads posts for your top 3 topics (read-only) and the AI turns them into 6 original post ideas. Autopilot uses the newest of these ideas first.',
          )}
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Switch checked={!!settings?.trendingResearch} onChange={(v) => update({ trendingResearch: v })} label={tr('Riset tren harian', 'Daily trending research')} />
          {tr('Jalankan setiap hari', 'Run daily')}
          <Button variant="outline" disabled={trend.busy} onClick={runTrending}>
            {trend.busy && <Loader2 className="h-4 w-4 animate-spin" />} {tr('Jalankan sekarang', 'Run now')}
          </Button>
        </div>
        {trend.msg && <p className={`mt-2 text-xs ${trend.ok ? 'text-success' : 'text-destructive'}`}>{trend.msg}</p>}
      </Card>
      <Card>
        {all === undefined ? (
          <Skeleton className="h-32" />
        ) : sorted.length === 0 ? (
          <Empty>{tr('Belum ada topik di project ini. Tambahkan sendiri atau minta AI mencarinya.', 'No topics in this project yet. Add some or let the AI research them.')}</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {sorted.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <Switch checked={t.enabled} onChange={(v) => db.topics.update(t.id, { enabled: v })} label={tr(`Aktifkan ${t.name}`, `Enable ${t.name}`)} />
                  <span className={t.enabled ? '' : 'text-muted-foreground line-through'}>{t.name}</span>
                  {t.source === 'ai' && <Badge tone="info">AI</Badge>}
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="whitespace-nowrap">{tr('dipakai', 'used')} {t.uses}×</span>
                  <Button size="icon" variant="ghost" aria-label={tr(`Hapus ${t.name}`, `Delete ${t.name}`)} onClick={async () => { if (await confirm({ title: tr(`Hapus topik “${t.name}”?`, `Delete topic “${t.name}”?`), confirmLabel: tr('Hapus', 'Delete'), destructive: true })) await db.topics.delete(t.id); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
