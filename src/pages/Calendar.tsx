import { useMemo, useState } from 'react';
import { enGB, id as idLocale } from 'date-fns/locale';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, addMonths, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { Button, Empty, Select, Tabs, useToast } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { currentLang, tr } from '@/i18n';
import { platformLabel } from '@/lib/platform';
import { db } from '@/services/storage/db';
import { failureReason, type FailureReason } from '@/services/publishing/failure';
import { retryFailed, schedulePost } from '@/services/publishing/PublishingQueue';
import { cn } from '@/lib/utils';
import { sendToSw } from '@/background/messages';
import type { Platform, Post, PostStatus } from '@/types/models';
import { PostEditor, STATUS_TONE, statusLabel } from './PostEditor';

type View = 'month' | 'week' | 'day' | 'list';
const toneClass: Record<string, string> = {
  default: 'bg-muted',
  info: 'bg-info/10 text-info',
  warning: 'bg-warning/10 text-warning',
  success: 'bg-success/10 text-success',
  danger: 'bg-destructive/10 text-destructive',
};

/** Moves a post to another day in the user's timezone, keeping its time of day. */
export function moveToDay(scheduledAt: number, dayKey: string, tz: string): Date {
  const time = formatInTimeZone(scheduledAt, tz, 'HH:mm');
  return fromZonedTime(`${dayKey}T${time}`, tz);
}

/**
 * Re-queues failed posts from a minute from now, 2 min apart (the automatic queue spreads them further per platform).
 * A post that may already be live is checked on the feed first.
 * Returns how many were re-queued, how many of those are checked first, and the errors of those that could not be (e.g. already published).
 */
export async function retryPosts(ids: string[], now = Date.now()): Promise<{ ok: number; checking: number; errors: string[] }> {
  let ok = 0;
  let checking = 0;
  const errors: string[] = [];
  for (const [i, id] of ids.entries()) {
    try {
      if ((await retryFailed(id, new Date(now + 60_000 + i * 120_000))) === 'check') checking++;
      ok++;
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { ok, checking, errors };
}

export function CalendarPage() {
  const { owns, tz } = useProject();
  const dates = { locale: currentLang() === 'en' ? enGB : idLocale };
  const toast = useToast();
  const [view, setView] = useState<View>(() => (window.matchMedia?.('(max-width: 767px)').matches ? 'list' : 'month'));
  const [cursor, setCursor] = useState(() => toZonedTime(Date.now(), tz));
  const [platform, setPlatform] = useState<'' | Platform>('');
  const [status, setStatus] = useState<'' | PostStatus>('');
  const [open, setOpen] = useState<Post | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [retrying, setRetrying] = useState(false);
  const posts = (useLiveQuery(() => db.posts.toArray(), []) ?? []).filter(owns);

  const dated = posts
    .filter((p) => (p.scheduledAt || p.publishedAt) && (!platform || p.platform === platform) && (!status || p.status === status))
    .map((p) => ({ p, at: p.publishedAt ?? p.scheduledAt! }))
    .sort((a, b) => a.at - b.at);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const retry = async () => {
    setRetrying(true);
    try {
      const r = await retryPosts(picked);
      setSelected(new Set());
      void sendToSw({ type: 'tick' });
      if (r.errors.length) toast(tr(`${r.ok} dijadwalkan ulang, ${r.errors.length} dilewati: ${r.errors[0]}`, `${r.ok} re-queued, ${r.errors.length} skipped: ${r.errors[0]}`), 'err');
      else if (r.checking) toast(tr(`${r.ok} postingan diproses, ${r.checking} di antaranya diperiksa dulu`, `${r.ok} post(s) re-queued, ${r.checking} of them checked first`));
      else toast(tr(`${r.ok} postingan dijadwalkan ulang`, `${r.ok} post(s) re-queued`));
    } finally {
      setRetrying(false);
    }
  };
  const byDay = useMemo(() => {
    const m = new Map<string, { p: Post; at: number }[]>();
    for (const d of dated) {
      const k = formatInTimeZone(d.at, tz, 'yyyy-MM-dd');
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return m;
  }, [dated, tz]);

  const days: Date[] = [];
  if (view === 'month') {
    for (let d = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }); d <= endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }); d = addDays(d, 1)) days.push(d);
  } else if (view === 'week') {
    for (let i = 0, d = startOfWeek(cursor, { weekStartsOn: 1 }); i < 7; i++) days.push(addDays(d, i));
  } else if (view === 'day') days.push(cursor);

  // Only what is on screen: a retry must never reach posts of a month the user is not looking at.
  const shown = new Set(days.map((d) => format(d, 'yyyy-MM-dd')));
  const allFailed = dated.filter((d) => d.p.status === 'failed');
  const failed = view === 'list' ? allFailed : allFailed.filter((d) => shown.has(formatInTimeZone(d.at, tz, 'yyyy-MM-dd')));
  const elsewhere = allFailed.length - failed.length;
  const groups = new Map<string, { why: FailureReason; ids: string[] }>();
  for (const { p } of failed) {
    const why = failureReason(p);
    groups.set(why.key, { why, ids: [...(groups.get(why.key)?.ids ?? []), p.id] });
  }
  const reasons = [...groups.values()].sort((a, b) => b.ids.length - a.ids.length);
  const safe = reasons.filter((g) => !g.why.uncertain).flatMap((g) => g.ids);
  const picked = failed.map((d) => d.p.id).filter((id) => selected.has(id));
  const pickAll = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) if (on) n.add(id); else n.delete(id);
      return n;
    });
  const pickBox = (ids: string[], label: string) => {
    const n = ids.filter((id) => selected.has(id)).length;
    return {
      type: 'checkbox' as const, className: 'h-4 w-4 shrink-0 accent-primary', checked: n > 0 && n === ids.length, 'aria-label': label,
      ref: (el: HTMLInputElement | null) => { if (el) el.indeterminate = n > 0 && n < ids.length; },
      onChange: () => pickAll(ids, n !== ids.length),
    };
  };

  const shift = (dir: 1 | -1) =>
    setCursor((c) => (view === 'month' ? addMonths(c, dir) : addDays(c, view === 'week' ? 7 * dir : dir)));

  const onDrop = async (dayKey: string, postId: string) => {
    const p = posts.find((x) => x.id === postId);
    if (!p?.scheduledAt || !['scheduled', 'draft', 'failed'].includes(p.status)) return toast(tr('Hanya postingan terjadwal yang bisa dipindahkan', 'Only scheduled posts can be moved'), 'err');
    const at = moveToDay(p.scheduledAt, dayKey, tz);
    if (at.getTime() < Date.now()) return toast(tr('Tidak bisa dipindahkan ke waktu yang sudah lewat', 'Cannot move into the past'), 'err');
    await schedulePost(p.id, at);
    toast(`${tr('Dipindahkan ke', 'Moved to')} ${dayKey}`);
  };

  const chip = ({ p, at }: { p: Post; at: number }) => (
    <div key={p.id} className="flex min-w-0 flex-1 items-center gap-1">
      {p.status === 'failed' && (
        <input
          type="checkbox"
          className="h-3.5 w-3.5 shrink-0 accent-primary"
          checked={selected.has(p.id)}
          onChange={() => toggle(p.id)}
          aria-label={`${tr('Pilih untuk dicoba lagi', 'Select for retry')}: ${p.text.slice(0, 40)}`}
        />
      )}
    <button
      type="button"
      draggable={p.status === 'scheduled'}
      onDragStart={(e) => e.dataTransfer.setData('text/post-id', p.id)}
      onClick={() => setOpen(p)}
      className={cn('block w-full truncate rounded px-1.5 py-0.5 text-left text-xs', toneClass[STATUS_TONE[p.status]])}
      title={`${platformLabel(p.platform)} · ${statusLabel(p.status)}${p.status === 'failed' ? `: ${tr(...failureReason(p).label)}` : ''}\n${p.text}`}
    >
      {formatInTimeZone(at, tz, 'HH:mm')} {{ threads: 'TH', facebook: 'FB', fbgroup: 'GR', instagram: 'IG' }[p.platform]} {p.source === 'autopilot' ? '⚡' : ''}
      {p.text.slice(0, 40)}
    </button>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => shift(-1)} aria-label={tr('Sebelumnya', 'Previous')}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCursor(toZonedTime(Date.now(), tz))}>
            {tr('Hari ini', 'Today')}
          </Button>
          <Button variant="outline" size="icon" onClick={() => shift(1)} aria-label={tr('Berikutnya', 'Next')}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-2 font-semibold">{format(cursor, view === 'day' ? 'EEEE d MMM yyyy' : 'MMMM yyyy', dates)}</span>
          <span className="text-xs text-muted-foreground">({tz})</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={platform} onChange={(e) => setPlatform(e.target.value as '' | Platform)} className="w-auto" aria-label={tr('Filter platform', 'Platform filter')}>
            <option value="">{tr('Semua platform', 'All platforms')}</option>
            {(['threads', 'facebook', 'fbgroup', 'instagram'] as const).map((p) => (
              <option key={p} value={p}>{platformLabel(p)}</option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as '' | PostStatus)} className="w-auto" aria-label={tr('Filter status', 'Status filter')}>
            <option value="">{tr('Semua status', 'All statuses')}</option>
            {(['scheduled', 'processing', 'verifying', 'published', 'failed', 'cancelled'] as const).map((s) => (
              <option key={s} value={s}>{statusLabel(s)}</option>
            ))}
          </Select>
          <Tabs
            value={view}
            onChange={setView}
            items={[
              { value: 'month', label: tr('Bulan', 'Month') },
              { value: 'week', label: tr('Minggu', 'Week') },
              { value: 'day', label: tr('Hari', 'Day') },
              { value: 'list', label: tr('Daftar', 'List') },
            ]}
          />
        </div>
      </div>

      {allFailed.length > 0 && (
        <section aria-label={tr('Postingan gagal', 'Failed posts')} className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          {failed.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                {safe.length > 0 && (
                  <label className="flex items-center gap-2">
                    <input {...pickBox(safe, tr('Pilih semua postingan gagal', 'Select all failed posts'))} />
                    {tr('Pilih semua yang gagal', 'Select all failed')} ({safe.length})
                  </label>
                )}
                <Button size="sm" disabled={!picked.length || retrying} onClick={() => void retry()}>
                  <RotateCcw className="mr-1 h-3.5 w-3.5" />
                  {retrying ? tr('Memproses…', 'Retrying…') : `${tr('Coba lagi', 'Retry')}${picked.length ? ` ${picked.length}` : ''}`}
                </Button>
                <span className="text-xs text-muted-foreground">{tr('Dimulai 1 menit dari sekarang, berjarak 2 menit.', 'Re-queued from 1 min from now, 2 min apart.')}</span>
              </div>
              <ul className="space-y-1.5 border-t border-destructive/20 pt-2">
                {reasons.map(({ why, ids }) => (
                  <li key={why.key}>
                    <label className="flex items-start gap-2">
                      <input {...pickBox(ids, `${tr('Pilih', 'Select')}: ${tr(...why.label)}`)} />
                      <span>
                        <span className="font-medium">{tr(...why.label)} ({ids.length})</span>{' '}
                        <span className="text-muted-foreground">
                          {tr(...why.hint)}
                          {why.uncertain && ` ${tr('Tidak ikut "Pilih semua". Bila dicoba lagi, SocialPilot memeriksa dulu; balasan, grup, dan Instagram tidak dikirim ulang.', 'Not part of "Select all". On retry SocialPilot checks first; replies, groups and Instagram are never sent again.')}`}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          {elsewhere > 0 && (
            <p className="text-xs text-muted-foreground">
              {tr(`${elsewhere} postingan gagal lainnya di luar tanggal yang tampil.`, `${elsewhere} more failed posts outside the dates shown.`)}{' '}
              <button type="button" className="text-primary underline" onClick={() => { setView('list'); setStatus('failed'); }}>{tr('Lihat semua yang gagal', 'Show all failed')}</button>
            </p>
          )}
        </section>
      )}

      {view === 'list' ? (
        dated.length === 0 ? (
          <Empty>{tr('Belum ada postingan terjadwal atau terbit di project ini.', 'No scheduled or published posts in this project.')}</Empty>
        ) : (
          <div className="space-y-1">
            {dated.map((d) => (
              <div key={d.p.id} className="flex items-center gap-3">
                <span className="w-32 shrink-0 text-xs text-muted-foreground">{formatInTimeZone(d.at, tz, 'EEE dd MMM HH:mm', dates)}</span>
                {chip(d)}
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="overflow-x-auto">
        <div className={cn('grid gap-px overflow-hidden rounded-lg border border-border bg-border', view === 'day' ? 'grid-cols-1' : 'min-w-[44rem] grid-cols-7')}>
          {(view === 'day' ? [] : days.slice(0, 7).map((d) => format(d, 'EEE', dates))).map((d) => (
            <div key={d} className="bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
              {d}
            </div>
          ))}
          {days.map((d) => {
            const key = format(d, 'yyyy-MM-dd');
            const items = byDay.get(key) ?? [];
            return (
              <div
                key={key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/post-id');
                  if (id) void onDrop(key, id);
                }}
                className={cn(
                  'space-y-0.5 bg-background p-1',
                  view === 'month' ? 'min-h-24' : 'min-h-64',
                  view === 'month' && !isSameMonth(d, cursor) && 'bg-muted/60',
                )}
              >
                <div className={cn('text-right text-xs text-muted-foreground', key === formatInTimeZone(Date.now(), tz, 'yyyy-MM-dd') && 'font-bold text-primary')}>
                  {format(d, 'd')}
                </div>
                {items.map(chip)}
              </div>
            );
          })}
        </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{tr('Seret postingan terjadwal ke hari lain untuk memindahkannya (jamnya tetap), atau klik untuk mengubah waktunya.', 'Drag a scheduled post to another day to reschedule it (time of day is kept), or click it to change the time.')}</p>
      <PostEditor post={open} onClose={() => setOpen(null)} />
    </div>
  );
}
