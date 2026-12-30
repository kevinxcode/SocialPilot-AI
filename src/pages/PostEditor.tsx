import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Badge, Button, Dialog, Field, Input, Textarea, useConfirm, useToast } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { failureReason, mayBeLive } from '@/services/publishing/failure';
import { db } from '@/services/storage/db';
import { cancel, isBeingWorkedOn, schedulePost, zonedToUtc } from '@/services/publishing/PublishingQueue';
import { createDraft, updatePostText } from '@/services/publishing/posts';
import { validatePost, visibleLength, LIMITS } from '@/services/content/validate';
import { sendToSw } from '@/background/messages';
import type { Post, PostStatus } from '@/types/models';
import { MediaPicker, toZonedInput } from './PostActions';
import { platformLabel } from '@/lib/platform';
import { currentLang, locale, tr } from '@/i18n';

export const STATUS_TONE: Record<PostStatus, 'default' | 'success' | 'warning' | 'danger' | 'info'> = {
  draft: 'default',
  scheduled: 'info',
  processing: 'warning',
  verifying: 'warning',
  published: 'success',
  failed: 'danger',
  cancelled: 'default',
};

const STATUS_ID: Record<PostStatus, string> = {
  draft: 'draf',
  scheduled: 'terjadwal',
  processing: 'diterbitkan',
  verifying: 'diperiksa',
  published: 'terbit',
  failed: 'gagal',
  cancelled: 'dibatalkan',
};
export const statusLabel = (s: PostStatus) => (currentLang() === 'en' ? s : STATUS_ID[s]);

/** A waiting post that will not be published for now: paused by the user, or an autopilot post while autopilot is paused/off. */
export function isOnHold(post: Post, autopilotHeld = false): boolean {
  return post.status === 'scheduled' && (!!post.paused || (post.source === 'autopilot' && autopilotHeld));
}

/** One status per post: a held post shows "paused" instead of "scheduled" (never both). */
export function StatusBadge({ post, autopilotHeld = false }: { post: Post; autopilotHeld?: boolean }) {
  const held = isOnHold(post, autopilotHeld);
  return (
    <span className="inline-flex items-center gap-1">
      {held ? <Badge tone="warning">{tr('dijeda', 'paused')}</Badge> : <Badge tone={STATUS_TONE[post.status]}>{statusLabel(post.status)}</Badge>}
      {post.source === 'autopilot' && <Badge tone="info">{tr('Otomatis', 'Auto')}</Badge>}
    </span>
  );
}

/**
 * Plain-language "Details" for the post lists: what happens next, and why.
 * Old errors of a post that will be retried are labelled as the LAST attempt, so they are not read as the current state.
 */
export function postDetail(post: Post, fmt: (ms?: number) => string, autopilotHeld = false): { text: string; tone: 'muted' | 'warn' | 'error' } {
  if (post.status === 'scheduled' && post.paused) return { text: tr('Anda jeda. Baru terbit setelah dipilih dan dilanjutkan.', 'Paused by you — not published until you select it and click Resume'), tone: 'warn' };
  if (isOnHold(post, autopilotHeld)) return { text: tr('Autopilot sedang berhenti. Postingan ini menunggu sampai autopilot berjalan lagi.', 'Autopilot is paused — this post waits until autopilot runs again'), tone: 'warn' };
  const err = post.error ?? '';
  if (post.status === 'scheduled' && err.startsWith('Waiting:')) return { text: err, tone: 'muted' };
  if (post.status === 'scheduled' && err) return { text: `${tr('Percobaan terakhir gagal', 'Last attempt failed')}: ${err}${post.nextRetryAt ? ` · ${tr('dicoba lagi', 'next try')} ${fmt(post.nextRetryAt)}` : ''}`, tone: 'warn' };
  if (post.status === 'failed') {
    const why = failureReason(post);
    return { text: why.key === 'other' ? err || tr('Gagal', 'Failed') : `${tr(...why.label)}. ${tr(...why.hint)}`, tone: 'error' };
  }
  if (post.status === 'verifying' && post.replyTo && /^Reply not yet visible/.test(err))
    return { text: tr(`Mungkin sudah terkirim, tapi belum terlihat di Threads. Dicek lagi ${fmt(post.nextRetryAt)}; tidak dikirim ulang agar tidak dobel.`, err), tone: 'warn' };
  if (post.status === 'verifying') return { text: err || tr('Memeriksa apakah sudah terbit sebelum mencoba lagi', 'Checking whether it was already posted before trying again'), tone: 'warn' };
  if (post.status === 'processing') return { text: tr('Sedang diterbitkan…', 'Being published now…'), tone: 'muted' };
  return { text: err || post.note || (post.nextRetryAt ? `${tr('dicoba lagi', 'next try')} ${fmt(post.nextRetryAt)}` : ''), tone: 'muted' };
}

const editable = (s: PostStatus) => s === 'draft' || s === 'scheduled' || s === 'failed' || s === 'cancelled';

export async function duplicatePost(p: Post): Promise<Post> {
  return createDraft({ platform: p.platform, text: p.text, brandId: p.brandId, title: p.title, mediaIds: p.mediaIds, contentType: p.contentType });
}

/**
 * Deletes the post from SocialPilot. Refused only while it is really being published or checked right now; a post
 * that is just waiting for its next feed check ('verifying') can be deleted (it is not posted again — a copy that is
 * already live on the platform stays there).
 */
export async function deletePost(p: Post): Promise<void> {
  await db.transaction('rw', db.posts, db.queue, async () => {
    const cur = await db.posts.get(p.id);
    if (cur?.status === 'processing' || (await isBeingWorkedOn(p.id))) throw new Error(tr('Postingan sedang diterbitkan. Coba lagi sebentar.', 'Post is being published right now; try again in a minute'));
    await db.queue.where('postId').equals(p.id).delete();
    await db.posts.delete(p.id);
  });
}

export function PostEditor({ post, onClose }: { post: Post | null; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { settings } = useSettings();
  const tz = settings?.timezone ?? 'Asia/Jakarta';
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [topic, setTopic] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!post) return;
    setText(post.text);
    setMediaIds(post.mediaIds);
    setTopic(post.topic ?? '');
    setWhen(toZonedInput(post.scheduledAt && post.scheduledAt > Date.now() ? post.scheduledAt : Date.now() + 60 * 60_000, tz));
  }, [post, tz]);
  useEffect(() => {
    if (post?.brandId) validatePost(text, post.platform, post.brandId, post.productId).then((r) => setErrors(r.errors));
    else setErrors(text.trim() ? [] : [tr('Teks postingan kosong', 'Post text is empty')]);
  }, [text, post]);

  if (!post) return null;
  const canEdit = editable(post.status);
  const save = async () => {
    await updatePostText(post.id, text);
    await db.posts.update(post.id, { mediaIds, topic: topic.trim() || undefined });
  };
  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      toast(okMsg);
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <Dialog open onClose={onClose} title={tr(`Postingan ${platformLabel(post.platform)}`, `${platformLabel(post.platform)} post`)}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <StatusBadge post={post} />
        {post.attempts > 0 && <span>{tr('percobaan', 'attempts')} {post.attempts}</span>}
        {post.publishedAt && <span>{tr('terbit', 'published')} {new Date(post.publishedAt).toLocaleString(locale(), { timeZone: tz })}</span>}
        {post.url && (
          <a className="inline-flex items-center gap-1 text-primary underline" href={post.url} target="_blank" rel="noreferrer">
            {tr('buka', 'open')} <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      {post.note && <p className="mb-2 rounded bg-warning/10 p-2 text-xs text-warning">{post.note}</p>}
      {post.error && (
        <div className="mb-2 rounded bg-destructive/10 p-2 text-xs text-destructive">
          {post.status === 'failed' && <p className="mb-1 font-medium">{tr(...failureReason(post).label)}. {tr(...failureReason(post).hint)}</p>}
          {post.status === 'failed' && mayBeLive(post.error) && (
            <p className="mb-1">{tr('Tombol di bawah mengirim ulang tanpa memeriksa. Untuk memeriksa dulu, pakai Coba lagi di kalender.', 'The buttons below may send it again without checking. To check first, use Retry in the calendar.')}</p>
          )}
          <p className="break-words">{post.error}</p>
        </div>
      )}
      <Textarea rows={9} value={text} disabled={!canEdit} onChange={(e) => setText(e.target.value)} aria-label={tr('Teks postingan', 'Post text')} />
      <div className="mt-1 flex justify-between text-xs">
        <span className="text-destructive">{errors.join(' · ')}</span>
        <span className="text-muted-foreground">
          {visibleLength(text)}
          {post.platform === 'threads' ? `/${LIMITS.threads}` : ''}
        </span>
      </div>
      {canEdit && (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Field label={`${tr('Jadwal', 'Schedule')} (${tz})`}>
              <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </Field>
            <MediaPicker value={mediaIds} onChange={setMediaIds} brandId={post.brandId} />
          </div>
          {post.platform === 'threads' && (
            <div className="mt-2">
              <Field label={tr('Topik (kosong = AI memilih saat terbit)', 'Topic (empty = AI picks one when posting)')}>
                <Input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Bisnis Laundry" maxLength={50} />
              </Field>
            </div>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => run(save, tr('Tersimpan', 'Saved'))}>
              {tr('Simpan', 'Save')}
            </Button>
            <Button
              disabled={errors.length > 0}
              onClick={() =>
                run(async () => {
                  const at = zonedToUtc(when, tz);
                  if (at.getTime() < Date.now() - 60_000) throw new Error(tr('Waktu itu sudah lewat', 'That time is in the past'));
                  await save();
                  await schedulePost(post.id, at);
                }, tr('Dijadwalkan', 'Scheduled'))
              }
            >
              {post.status === 'failed' ? tr('Coba lagi pada waktu ini', 'Retry at this time') : tr('Jadwalkan', 'Schedule')}
            </Button>
            <Button
              variant="secondary"
              disabled={errors.length > 0}
              onClick={async () => {
                if (!(await confirm({ title: tr('Terbitkan sekarang?', 'Publish now?'), description: tr(`Postingan ini langsung dikirim ke ${platformLabel(post.platform)}.`, `This post goes to ${platformLabel(post.platform)} right away.`), confirmLabel: tr('Terbitkan', 'Publish') }))) return;
                await run(async () => {
                  await save();
                  const r = await sendToSw({ type: 'publishNow', postId: post.id });
                  if (!r.ok) throw new Error(r.message);
                }, tr('Mulai diterbitkan', 'Publishing started'));
              }}
            >
              {tr('Terbitkan sekarang', 'Publish now')}
            </Button>
          </div>
        </>
      )}
      <div className="mt-3 flex flex-wrap justify-between gap-2 border-t border-border pt-3">
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => run(() => duplicatePost(post), tr('Disalin sebagai draf', 'Duplicated as draft'))}>
            {tr('Duplikat', 'Duplicate')}
          </Button>
          {post.status === 'scheduled' && (
            <Button size="sm" variant="ghost" onClick={() => run(() => cancel(post.id), tr('Jadwal dibatalkan', 'Cancelled'))}>
              {tr('Batalkan jadwal', 'Cancel schedule')}
            </Button>
          )}
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          onClick={async () => {
            const ok = await confirm({
              title: tr('Hapus postingan ini?', 'Delete this post?'),
              description: ['verifying', 'published'].includes(post.status)
                ? tr('Postingan dihapus dari SocialPilot dan tidak dikirim lagi. Jika sudah terbit di platform, hapus sendiri di sana bila perlu.', 'It is removed from SocialPilot and not posted again. If it is already live on the platform, it stays there; delete it there yourself if needed.')
                : tr('Tindakan ini tidak bisa dibatalkan.', 'This cannot be undone.'),
              confirmLabel: tr('Hapus', 'Delete'),
              destructive: true,
            });
            if (ok) await run(() => deletePost(post), tr('Dihapus', 'Deleted'));
          }}
        >
          {tr('Hapus', 'Delete')}
        </Button>
      </div>
    </Dialog>
  );
}
