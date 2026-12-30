import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatInTimeZone } from 'date-fns-tz';
import { CalendarClock, ImagePlus, Send, Upload } from 'lucide-react';
import { useRef } from 'react';
import { Badge, Button, Dialog, Field, Input, useConfirm, useToast } from '@/components/ui';
import { db } from '@/services/storage/db';
import { createDraft } from '@/services/publishing/posts';
import { schedulePost, zonedToUtc } from '@/services/publishing/PublishingQueue';
import { sendToSw } from '@/background/messages';
import { ownedBy } from '@/services/projects/scope';
import type { Platform } from '@/types/models';
import { platformLabel } from '@/lib/platform';
import { tr } from '@/i18n';
import { useProject } from '@/hooks/useProject';
import { MediaThumb, importForProject } from './MediaLibrary';

export interface PostActionsProps {
  text: string;
  platform: Platform;
  brandId: string;
  title?: string;
  contentType?: string;
  groupId?: string;
  productId?: string;
  /** topicCandidates id the text was written from */
  topicId?: string;
  disabled?: boolean;
  onDone?: () => void;
}

export const toZonedInput = (ms: number, tz: string) => formatInTimeZone(ms, tz, "yyyy-MM-dd'T'HH:mm");

export function MediaPicker({ value, onChange, max = 4, brandId }: { value: string[]; onChange: (ids: string[]) => void; max?: number; /** default: the open project */ brandId?: string }) {
  const { projectId, settings, ready } = useProject();
  const project = brandId ?? projectId;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const { items } = await importForProject(Array.from(files), project);
      const added = items.filter((m) => m.type.startsWith('image/')).map((m) => m.id);
      if (added.length) onChange((max === 1 ? added : [...value, ...added]).slice(0, max));
      else toast(tr('Tidak ada gambar baru. Berkas ini mungkin sudah ada di Pustaka Media.', 'No new image. This file may already be in the Media Library.'), 'err');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setUploading(false);
    }
  };
  const media = useLiveQuery(() => db.media.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const owns = ownedBy(project, settings?.homeProjectId);
  const images = media.filter((m) => ready && owns(m) && m.type.startsWith('image/'));
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <ImagePlus className="h-3.5 w-3.5" /> Media {value.length > 0 && <Badge tone="info">{value.length}</Badge>}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={max === 1 ? tr('Pilih satu gambar', 'Choose an image') : tr(`Pilih gambar (maks. ${max})`, `Attach images (max ${max})`)}>
        {images.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr('Belum ada gambar di Pustaka Media project ini.', 'No images in the Media Library of this project yet.')}</p>
        ) : (
          <div className="grid max-h-96 grid-cols-2 gap-2 overflow-auto sm:grid-cols-3">
            {images.map((m) => {
              const sel = value.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={sel}
                  className={`relative overflow-hidden rounded-md border-2 ${sel ? 'border-primary ring-2 ring-primary/40' : 'border-transparent'}`}
                  title={sel ? tr('Klik lagi untuk membatalkan pilihan', 'Click again to remove') : undefined}
                  onClick={() =>
                    onChange(
                      sel
                        ? value.filter((x) => x !== m.id) // click a selected image again → remove it
                        : max === 1
                          ? [m.id] // only one allowed → the new one replaces the old one
                          : value.length < max
                            ? [...value, m.id]
                            : value,
                    )
                  }
                >
                  <MediaThumb m={m} className="h-24 w-full" />
                  {sel && (
                    <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground shadow">
                      ✓
                    </span>
                  )}
                  <div className="truncate px-1 text-xs">{m.usedCount ? `${tr('dipakai', 'used')} ${m.usedCount}× · ` : ''}{m.name}</div>
                </button>
              );
            })}
          </div>
        )}
        <div className="mt-3 flex flex-wrap justify-between gap-2">
          <Button variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" /> {uploading ? tr('Mengunggah…', 'Uploading…') : tr('Unggah dari komputer', 'Upload from computer')}
          </Button>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => upload(e.target.files)} />
          <div className="flex gap-2">
            {value.length > 0 && (
              <Button variant="ghost" onClick={() => onChange([])}>
                {tr('Hapus pilihan', 'Clear selection')}
              </Button>
            )}
            <Button onClick={() => setOpen(false)}>{tr('Selesai', 'Done')}</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function PostActions(p: PostActionsProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const { settings, owns, tz } = useProject();
  const account = useLiveQuery(
    async () => (p.platform === 'fbgroup' ? (p.groupId ? db.groups.get(p.groupId) : undefined) : db.accounts.where('platform').equals(p.platform).filter(owns).first()),
    [p.platform, p.groupId, owns],
  );
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState(() => toZonedInput(Date.now() + 60 * 60_000, tz));
  const [busy, setBusy] = useState(false);

  const draft = () =>
    createDraft({ platform: p.platform, text: p.text, brandId: p.brandId, title: p.title, contentType: p.contentType, mediaIds, groupId: p.groupId, productId: p.productId, topicId: p.topicId });

  const schedule = async () => {
    const at = zonedToUtc(when, tz);
    if (Number.isNaN(at.getTime())) return toast(tr('Pilih tanggal dan jam yang benar', 'Pick a valid date and time'), 'err');
    if (at.getTime() < Date.now() - 60_000) return toast(tr('Waktu itu sudah lewat', 'That time is in the past'), 'err');
    setBusy(true);
    try {
      const post = await draft();
      await schedulePost(post.id, at);
      toast(`${tr('Dijadwalkan untuk', 'Scheduled for')} ${when.replace('T', ' ')} (${tz})`);
      setOpen(false);
      p.onDone?.();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const publishNow = async () => {
    if (!(await confirm({ title: tr('Terbitkan sekarang?', 'Publish now?'), description: tr(`Postingan ini langsung dikirim ke ${platformLabel(p.platform)}.`, `This post goes to ${platformLabel(p.platform)} right away.`), confirmLabel: tr('Terbitkan', 'Publish') }))) return;
    setBusy(true);
    try {
      const post = await draft();
      const r = await sendToSw({ type: 'publishNow', postId: post.id });
      toast(r.message ?? (r.ok ? tr('Dimulai', 'Started') : tr('Gagal', 'Failed')), r.ok ? 'ok' : 'err');
      p.onDone?.();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const blocked = p.disabled || !p.text.trim() || busy;
  return (
    <>
      <MediaPicker value={mediaIds} onChange={setMediaIds} brandId={p.brandId} />
      <Button size="sm" variant="secondary" disabled={blocked || !account} title={!account ? tr('Atur akunnya dulu di Akun Sosial', 'Set up the account in Social Accounts') : undefined} onClick={() => { setWhen(toZonedInput(Date.now() + 60 * 60_000, tz)); setOpen(true); }}>
        <CalendarClock className="h-3.5 w-3.5" /> {tr('Jadwalkan', 'Schedule')}
      </Button>
      <Button size="sm" disabled={blocked || !account} title={!account ? tr('Atur akunnya dulu di Akun Sosial', 'Set up the account in Social Accounts') : undefined} onClick={publishNow}>
        <Send className="h-3.5 w-3.5" /> {tr('Terbitkan sekarang', 'Publish now')}
      </Button>
      {!account && (
        <span className="text-xs text-warning">{p.platform === 'fbgroup' ? tr('Pilih grup', 'Choose a group') : tr(`${platformLabel(p.platform)} belum diatur`, `No ${platformLabel(p.platform)} set up`)}</span>
      )}
      {account && mediaIds.length === 0 && settings?.autoPickMedia && <span className="text-xs text-muted-foreground">{tr('gambar: dipilih otomatis', 'image: auto-pick')}</span>}
      {p.disabled && <span className="text-xs text-destructive">{tr('Perbaiki peringatan sebelum menjadwalkan', 'Fix the warnings before scheduling')}</span>}
      <Dialog open={open} onClose={() => setOpen(false)} title={tr('Jadwalkan postingan', 'Schedule post')}>
        <Field label={`${tr('Tanggal & jam', 'Date & time')} (${tz})`}>
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </Field>
        <p className="mt-2 text-xs text-muted-foreground">
          {tr(
            `Chrome harus terbuka pada waktu itu. Postingan yang terlambat lebih dari 2 jam dilewati. Jarak antarpostingan di platform yang sama minimal ${settings?.minGapMinutes ?? 60} menit.`,
            `Chrome must be open at that time. Posts more than 2 h late are skipped. Posts on the same platform are at least ${settings?.minGapMinutes ?? 60} min apart.`,
          )}
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            {tr('Batal', 'Cancel')}
          </Button>
          <Button onClick={schedule} disabled={busy}>
            {tr('Jadwalkan', 'Schedule')}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
