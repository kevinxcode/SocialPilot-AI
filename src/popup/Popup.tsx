import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatInTimeZone } from 'date-fns-tz';
import { Copy, ExternalLink, Loader2, Save, Sparkles } from 'lucide-react';
import { Badge, Button, Select, Switch, Textarea, ToastProvider, useToast } from '@/components/ui';
import { useTheme } from '@/hooks/useSettings';
import { useProject } from '@/hooks/useProject';
import { currentLang, tr } from '@/i18n';
import { prepareProjects } from '@/dashboard/prepare';
import { db } from '@/services/storage/db';
import { generateVariations } from '@/services/content/generate';
import { createDraft } from '@/services/publishing/posts';
import type { FbGroup, Platform, Post } from '@/types/models';
import { platformLabel } from '@/lib/platform';
import { LoginGate } from '@/components/LoginGate';
import { groupInstructions } from '@/services/content/groupPrompt';

/** Enabled group that was posted to least recently. */
async function pickGroup(owns: (row: { brandId?: string }) => boolean): Promise<FbGroup | undefined> {
  const groups = (await db.groups.toArray()).filter((g) => g.enabled && owns(g));
  const posts = await db.posts.where('platform').equals('fbgroup').toArray();
  const last = (g: FbGroup) => Math.max(0, ...posts.filter((p) => p.groupId === g.id).map((p) => p.publishedAt ?? p.scheduledAt ?? p.createdAt));
  return groups.sort((a, b) => last(a) - last(b))[0];
}

function PopupBody() {
  const { settings, update, brand, projectId, owns, tz } = useProject();
  useTheme(settings?.theme);
  const toast = useToast();
  // The real next attempt is the queue item's runAt (gap rules and retries move it), not the original schedule.
  const next = useLiveQuery(async () => {
    const items = (await db.queue.orderBy('runAt').toArray()).filter((q) => q.kind === 'post' && q.postId);
    for (const q of items) {
      const p = await db.posts.get(q.postId!);
      if (p && owns(p) && ['scheduled', 'verifying'].includes(p.status)) return { ...p, scheduledAt: q.runAt };
    }
    return undefined;
  }, [owns]);
  const failed = useLiveQuery(() => db.posts.where('status').equals('failed').filter((p: Post) => owns(p) && p.updatedAt > Date.now() - 86_400_000).count(), [owns]);
  const [topic, setTopic] = useState('');
  const [platform, setPlatform] = useState<Platform>('threads');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(false);
  const [genGroup, setGenGroup] = useState<FbGroup | undefined>();
  const generate = async () => {
    const brandId = projectId;
    if (!brandId) return toast(tr('Buat project dulu di dasbor', 'Create a project in the dashboard first'), 'err');
    if (!topic.trim()) return toast(tr('Tulis topiknya dulu', 'Enter a topic first'), 'err');
    const group = platform === 'fbgroup' ? await pickGroup(owns) : undefined;
    if (platform === 'fbgroup' && !group) return toast(tr('Belum ada Grup Facebook yang aktif. Aktifkan di menu Grup Facebook.', 'No enabled Facebook Group. Enable one in Facebook Groups.'), 'err');
    setGenGroup(group);
    setBusy(true);
    try {
      const v = await generateVariations(
        {
          brandId, topic, objective: '', audience: '', language: brand?.language ?? currentLang(), platform, contentType: 'educational', tone: '', cta: '', hashtags: '',
          extra: group ? groupInstructions(group) : undefined,
        },
        1,
      );
      setOut(v[0]?.caption ?? '');
    } catch (e) {
      toast((e as Error).message.slice(0, 160), 'err');
    } finally {
      setBusy(false);
    }
  };
  const ap = settings?.autopilot;

  return (
    <div className="w-[360px] space-y-3 p-4 text-sm">
      <div className="flex items-center justify-between">
        <span className="min-w-0">
          <span className="block font-semibold">SocialPilot AI</span>
          {brand && <span className="block truncate text-xs text-muted-foreground">{brand.name}</span>}
        </span>
        <Button size="sm" variant="ghost" onClick={() => chrome.runtime.openOptionsPage()}>
          {tr('Dasbor', 'Dashboard')} <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="rounded-md bg-muted p-3">
        <div className="text-xs text-muted-foreground">{tr('Postingan berikutnya', 'Next post')}</div>
        {next ? (
          <div>
            <span className="font-medium">{formatInTimeZone(next.scheduledAt ?? 0, tz, 'EEE dd MMM HH:mm')}</span> ·{' '}
            {platformLabel(next.platform)} {next.source === 'autopilot' && <Badge tone="info">{tr('Otomatis', 'Auto')}</Badge>}
            <div className="truncate text-xs text-muted-foreground">{next.text}</div>
          </div>
        ) : (
          <div className="text-muted-foreground">{tr('Belum ada jadwal', 'Nothing scheduled')}</div>
        )}
        {!!failed && <div className="mt-1 text-xs text-destructive">{failed} {tr('gagal dalam 24 jam terakhir', 'failed in the last 24 h')}</div>}
      </div>
      <div className="flex items-center justify-between rounded-md border border-border p-3">
        <div>
          <div className="font-medium">Autopilot</div>
          <div className="text-xs text-muted-foreground">{settings?.automation.pausedAll
              ? tr('Semua otomatisasi dijeda', 'All automation is paused')
              : ap?.enabled
                ? `${ap.postsPerDay}/${tr('hari', 'day')} · ${ap.paused ? tr('dijeda', 'paused') : tr('berjalan', 'running')}`
                : tr('Mati. Atur di dasbor.', 'Off. Set it up in the dashboard.')}</div>
        </div>
        {ap?.enabled && <Switch checked={!ap.paused} onChange={(v) => update({ autopilot: { paused: !v } })} label={tr('Autopilot berjalan', 'Autopilot running')} />}
      </div>
      <div className="space-y-2">
        <div className="flex gap-2">
          <Textarea rows={2} placeholder={tr('Buat cepat: tulis topiknya', 'Quick generate: topic')} aria-label={tr('Topik', 'Topic')} value={topic} onChange={(e) => setTopic(e.target.value)} />
          <Select className="w-28" value={platform} onChange={(e) => setPlatform(e.target.value as Platform)} aria-label="Platform">
            <option value="threads">Threads</option>
            <option value="facebook">Facebook Page</option>
            <option value="fbgroup">Facebook Group</option>
          </Select>
        </div>
        <Button className="w-full" onClick={generate} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {busy ? tr('Membuat…', 'Generating…') : tr('Buat', 'Generate')}
        </Button>
        {out && (
          <>
            <Textarea rows={6} value={out} onChange={(e) => setOut(e.target.value)} aria-label={tr('Hasil postingan', 'Generated post')} />
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(out).then(() => toast(tr('Disalin', 'Copied')))}>
                <Copy className="h-3.5 w-3.5" /> {tr('Salin', 'Copy')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  // Save to the same group the text was written for.
                  const group = platform === 'fbgroup' ? genGroup : undefined;
                  if (platform === 'fbgroup' && !group) return toast(tr('Buat ulang postingan grup ini', 'Generate the group post again'), 'err');
                  await createDraft({ platform, groupId: group?.id, text: out, brandId: projectId });
                  toast(tr('Draf disimpan. Jadwalkan dari dasbor.', 'Draft saved. Schedule it from the dashboard.'));
                }}
              >
                <Save className="h-3.5 w-3.5" /> {tr('Simpan draf', 'Save draft')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Popup() {
  useEffect(() => {
    void prepareProjects();
  }, []);
  return (
    <ToastProvider>
      <LoginGate mode="popup">
        <PopupBody />
      </LoginGate>
    </ToastProvider>
  );
}
