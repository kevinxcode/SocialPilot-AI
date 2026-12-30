import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FolderOpen, Link2, Loader2, Trash2, Upload } from 'lucide-react';
import { Badge, Button, Card, Dialog, Empty, Input, Select, useConfirm, useToast } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { tr } from '@/i18n';
import { db } from '@/services/storage/db';
import { importFiles } from '@/services/media/importer';
import { DRIVE_LINK_KEY, DRIVE_ORIGINS, forgetDriveSync, parseDriveLink, syncDriveLink } from '@/services/media/driveSync';
import type { MediaItem } from '@/types/models';

export const SUGGESTED_FOLDER = 'C:\\locale\\intelij\\londy-artifacts-marketing\\app-marketing';

/** `full`: the original image, uncropped (post previews). */
export function MediaThumb({ m, className, full = false }: { m: MediaItem; className?: string; full?: boolean }) {
  const [url, setUrl] = useState<string | undefined>(m.thumb);
  useEffect(() => {
    if ((m.thumb && !full) || !m.type.startsWith('image/') || !m.blob) return; // no local copy yet (file missing)
    const u = URL.createObjectURL(m.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [m, full]);
  if (m.type.startsWith('video/')) return <div className={`flex items-center justify-center bg-muted text-xs ${className}`}>🎬 video</div>;
  return url ? <img src={url} alt={m.name} className={`${full ? 'object-contain' : 'object-cover'} ${className}`} loading="lazy" /> : <div className={`bg-muted ${className}`} />;
}

const fmtSize = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);
const EMPTY_MEDIA: MediaItem[] = [];

/** Imports files into a project and also returns the new items. */
export async function importForProject(input: File[] | FileSystemDirectoryHandle, projectId?: string, onProgress?: (done: number) => void) {
  const before = new Set(await db.media.toCollection().primaryKeys());
  const result = await importFiles(input, onProgress, projectId);
  const added = (await db.media.toCollection().primaryKeys()).filter((id) => !before.has(id));
  return { result, items: (await db.media.bulkGet(added)).filter((m): m is MediaItem => !!m) };
}

export function MediaLibraryPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { settings, projectId, owns } = useProject();
  const all = useLiveQuery(() => db.media.orderBy('createdAt').reverse().toArray(), []) ?? EMPTY_MEDIA;
  const media = useMemo(() => all.filter(owns), [all, owns]);
  // The home project keeps the link saved before there were several projects.
  const driveKey = !projectId || projectId === settings?.homeProjectId ? DRIVE_LINK_KEY : `${DRIVE_LINK_KEY}:${projectId}`;
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [usage, setUsage] = useState<'' | 'used' | 'unused'>('');
  const [busy, setBusy] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [edit, setEdit] = useState<MediaItem | null>(null);
  const [tagText, setTagText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [driveLink, setDriveLink] = useState('');
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  useEffect(() => {
    void chrome.storage.local.get(driveKey).then((v) => setDriveLink((v[driveKey] as string | undefined) ?? ''));
  }, [driveKey]);

  const categories = useMemo(() => [...new Set(media.map((m) => m.category).filter(Boolean))] as string[], [media]);
  const filtered = media.filter((m) => {
    const hay = `${m.name} ${m.tags.join(' ')} ${m.category ?? ''}`.toLowerCase();
    return (
      (!q || q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) &&
      (!category || m.category === category) &&
      (!usage || (usage === 'used' ? m.usedCount > 0 : m.usedCount === 0))
    );
  });

  const doImport = async (input: File[] | FileSystemDirectoryHandle) => {
    setBusy(0);
    try {
      const r = await importFiles(input, setBusy, projectId);
      toast(tr(`${r.added} berkas diimpor · ${r.duplicates} sudah ada · ${r.skipped} dilewati`, `Imported ${r.added} · duplicates ${r.duplicates} · skipped ${r.skipped}`));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'err');
    } finally {
      setBusy(null);
    }
  };
  const syncDrive = async () => {
    const link = driveLink.trim();
    if (!parseDriveLink(link)) return toast(tr('Tempel tautan folder atau berkas Google Drive', 'Paste a Google Drive folder or file link'), 'err');
    // Asked on click: Chrome only shows this prompt during a user action.
    if (!(await chrome.permissions.request({ origins: DRIVE_ORIGINS }))) return toast(tr('Izin membaca Google Drive tidak diberikan', 'Permission to read Google Drive was not granted'), 'err');
    setDriveBusy('0');
    try {
      await chrome.storage.local.set({ [driveKey]: link });
      const r = await syncDriveLink(link, { projectId, onProgress: (done, total) => setDriveBusy(`${done}/${total}`) });
      const summary = tr(`Drive: ${r.added} ditambahkan · ${r.duplicates} sudah ada · ${r.skipped} dilewati`, `Drive: added ${r.added} · duplicates ${r.duplicates} · skipped ${r.skipped}`);
      if (r.failed.length) toast(`${summary} · ${tr('gagal', 'failed')} ${r.failed.length} (${r.failed[0]})`, 'err');
      else toast(summary);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setDriveBusy(null);
    }
  };
  const pickFolder = async () => {
    const w = window as Window & { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> };
    if (!w.showDirectoryPicker) return fileRef.current?.click();
    try {
      await doImport(await w.showDirectoryPicker({ id: 'media', mode: 'read' }));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'err');
    }
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const files: File[] = [];
    const dirs: FileSystemDirectoryHandle[] = [];
    for (const it of Array.from(e.dataTransfer.items)) {
      const h = await (it as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.();
      if (h?.kind === 'directory') dirs.push(h as FileSystemDirectoryHandle);
      else {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) await doImport(files);
    for (const d of dirs) await doImport(d);
  };

  return (
    <div className="space-y-4">
      <Card
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={drag ? 'border-2 border-dashed border-primary' : ''}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={pickFolder} disabled={busy !== null}>
            {busy !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" />}
            {busy !== null ? `${tr('Mengimpor…', 'Importing…')} ${busy}` : tr('Impor folder', 'Import folder')}
          </Button>
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy !== null}>
            <Upload className="h-4 w-4" /> {tr('Tambah berkas', 'Add files')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/*,video/*"
            hidden
            onChange={(e) => e.target.files && doImport(Array.from(e.target.files))}
          />
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            {filtered.length > 0 && filtered.length < media.length && (
              <Button
                variant="outline"
                onClick={async () => {
                  const n = filtered.length;
                  if (!(await confirm({
                    title: tr(`Hapus ${n} media yang tampil?`, `Delete the ${n} items shown?`),
                    description: tr('Hanya media project ini yang cocok dengan filter. Tidak bisa dibatalkan. Berkas di komputer Anda tidak berubah.', 'Only items of this project that match the filter. This cannot be undone. Files on your computer are not touched.'),
                    confirmLabel: tr('Hapus', 'Delete'), destructive: true,
                  }))) return;
                  await db.media.bulkDelete(filtered.map((m) => m.id));
                  toast(tr(`${n} media dihapus`, `Deleted ${n} items`));
                }}
              >
                <Trash2 className="h-4 w-4" /> {tr('Hapus yang tampil', 'Delete shown')} ({filtered.length})
              </Button>
            )}
            {media.length > 0 && (
              <Button
                variant="outline"
                className="text-destructive"
                onClick={async () => {
                  if (!(await confirm({
                    title: tr(`Hapus semua ${media.length} media project ini?`, `Delete all ${media.length} items of this project?`),
                    description: tr('Media project lain tidak ikut dihapus. Tidak bisa dibatalkan. Berkas di komputer Anda tidak berubah.', 'Media of other projects is kept. This cannot be undone. Files on your computer are not touched.'),
                    confirmLabel: tr('Hapus semua', 'Delete all'), destructive: true,
                  }))) return;
                  await db.media.bulkDelete(media.map((m) => m.id));
                  await forgetDriveSync(projectId);
                  toast(tr('Pustaka media project ini dikosongkan', 'Media library of this project cleared'));
                }}
              >
                <Trash2 className="h-4 w-4" /> {tr('Hapus semua', 'Clear all')}
              </Button>
            )}
          </div>
          <span className="w-full text-xs text-muted-foreground">
            {tr('atau seret berkas/folder ke sini. Folder yang disarankan:', 'or drag & drop files/folders here. Suggested folder:')} <code className="break-all">{SUGGESTED_FOLDER}</code>
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Input
            className="min-w-0 flex-1 basis-64"
            value={driveLink}
            onChange={(e) => setDriveLink(e.target.value)}
            placeholder={tr('Tautan folder Google Drive publik', 'Public Google Drive folder link')}
            aria-label={tr('Tautan Google Drive', 'Google Drive link')}
          />
          <Button variant="outline" onClick={syncDrive} disabled={busy !== null || driveBusy !== null || !driveLink.trim()}>
            {driveBusy !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            {driveBusy !== null ? `${tr('Menyinkronkan…', 'Syncing…')} ${driveBusy}` : tr('Sinkronkan Drive', 'Sync Drive')}
          </Button>
          <span className="w-full text-xs text-muted-foreground">{tr('Folder harus dibagikan ke “Siapa saja yang memiliki link”. Setiap sinkronisasi hanya menambah berkas baru, termasuk dari subfolder.', 'Folder must be shared as “Anyone with the link”. Each sync adds only new files, including subfolders.')}</span>
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-[1fr_200px_160px]">
          <Input aria-label={tr('Cari media', 'Search media')} placeholder={tr('Cari nama atau tag…', 'Search name or tag…')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={tr('Folder', 'Category')}>
            <option value="">{tr('Semua folder', 'All folders')}</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          <Select value={usage} onChange={(e) => setUsage(e.target.value as typeof usage)} aria-label={tr('Pemakaian', 'Usage')}>
            <option value="">{tr('Dipakai & belum', 'Used & unused')}</option>
            <option value="unused">{tr('Belum dipakai', 'Unused')}</option>
            <option value="used">{tr('Sudah dipakai', 'Used')}</option>
          </Select>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <Empty>{media.length ? tr('Tidak ada media yang cocok dengan filter.', 'No media matches the filters.') : tr('Belum ada media di project ini. Impor folder pemasaran Anda untuk memulai.', 'No media in this project yet. Import your marketing folder to start.')}</Empty>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {filtered.map((m) => (
            <button
              key={m.id}
              type="button"
              className="overflow-hidden rounded-lg border border-border bg-card text-left hover:ring-2 hover:ring-primary"
              onClick={() => {
                setEdit(m);
                setTagText(m.tags.join(', '));
              }}
            >
              <MediaThumb m={m} className="h-32 w-full" />
              <div className="space-y-1 p-2">
                <div className="truncate text-xs font-medium" title={m.name}>
                  {m.name}
                </div>
                {m.category && (
                  <div className="truncate text-xs text-primary" title={m.category}>
                    📁 {m.category}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  {m.width ? `${m.width}×${m.height}` : ''} · {fmtSize(m.size)}
                  {m.usedCount > 0 ? <Badge tone="info">{tr('dipakai', 'used')} {m.usedCount}×</Badge> : <Badge tone="success">{tr('baru', 'unused')}</Badge>}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit?.name ?? ''}>
        {edit && (
          <div className="space-y-3">
            <MediaThumb m={edit} className="max-h-64 w-full rounded-md object-contain" />
            <div className="text-xs text-muted-foreground">
              {edit.type} · {fmtSize(edit.size)} {edit.width ? `· ${edit.width}×${edit.height}` : ''} · folder {edit.category ?? '—'}
            </div>
            <Input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder={tr('tag, pisahkan dengan koma', 'tags, comma separated')} aria-label={tr('Tag', 'Tags')} />
            <div className="flex justify-between">
              <Button
                variant="destructive"
                onClick={async () => {
                  if (!(await confirm({ title: tr('Hapus media ini?', 'Delete this item?'), description: tr('Tidak bisa dibatalkan. Berkas di komputer Anda tidak berubah.', 'This cannot be undone. The file on your computer is not touched.'), confirmLabel: tr('Hapus', 'Delete'), destructive: true }))) return;
                  await db.media.delete(edit.id);
                  setEdit(null);
                }}
              >
                <Trash2 className="h-4 w-4" /> {tr('Hapus', 'Delete')}
              </Button>
              <Button
                onClick={async () => {
                  await db.media.update(edit.id, {
                    tags: [...new Set(tagText.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))],
                  });
                  setEdit(null);
                }}
              >
                {tr('Simpan tag', 'Save tags')}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
