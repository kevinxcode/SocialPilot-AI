import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Globe, History, Pencil, RefreshCw, Trash2, Upload } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Dialog, Empty, Field, Input, Select, Tabs, Textarea, useConfirm, useToast } from '@/components/ui';
import { useProject } from '@/hooks/useProject';
import { PLATFORM_LABEL } from '@/lib/platform';
import {
  applyChanges, clearImport, getImport, importedLessons, knownSources, recordSync, retryFailed, runImport, startImport, syncChanges, type ImportJob, type SyncChange,
} from '@/services/knowledge/importJob';
import { indexKnowledge, projectConflicts } from '@/services/knowledge/retrieve';
import { isExpired, sourceOf, sourceUrlOf, statusOf, type Channel } from '@/services/knowledge/rows';
import {
  approveKnowledge, deleteKnowledge, ENTRY_LIMIT, filterKnowledge, knowledgeHistory, reviseKnowledge, rollbackKnowledge, TRAINING_LIMIT, updateMany,
  usedCharacters, type Destination, type KnowledgeFilter,
} from '@/services/knowledge/store';
import { discoverPages, MAX_PAGES, parseUrls, requestAccess } from '@/services/knowledge/website';
import { listProducts } from '@/services/products/products';
import { db } from '@/services/storage/db';
import { readLessons, type Lesson } from '@/services/whatsapp/training';
import type { Brand, BrandKnowledge, KnowledgeSource, Product } from '@/types/models';

export type T = (id: string, en: string) => string;
export type Act = (work: () => Promise<void>) => Promise<void>;
/** Rows drawn at once. "Select all" still covers every result. */
const PAGE = 50;
const NO_ROWS: BrandKnowledge[] = [];
const NO_PRODUCTS: Product[] = [];
const box = 'h-5 w-5 shrink-0 accent-emerald-600';

const sourceLabel = (s: KnowledgeSource, t: T) => ({
  correction: t('Koreksi', 'Correction'), manual: t('Data resmi', 'Official data'), website: 'Website', file: t('Dokumen', 'Document'), faq: t('Tanya jawab', 'FAQ'),
})[s];
const day = (at: number, t: T) => new Date(at).toLocaleString(t('id-ID', 'en-US'), { dateStyle: 'medium', timeStyle: 'short' });
const number = (n: number, t: T) => n.toLocaleString(t('id-ID', 'en-US'));

export function errorText(code: string, t: T): string {
  const status = code.match(/^status-(\d+)/)?.[1];
  if (status) return t(`Website menjawab dengan kesalahan ${status}.`, `The website answered with error ${status}.`);
  const messages: Record<string, string> = {
    permission: t('Izin akses ke website belum diberikan. Klik lagi, lalu pilih Izinkan.', 'Access to the website was not allowed. Click again and choose Allow.'),
    redirect: t('Alamat ini dialihkan ke alamat lain. Buka di browser, lalu salin alamat akhirnya ke sini.', 'This address redirects elsewhere. Open it in the browser and copy the final address here.'),
    robots: t('Pemilik website melarang halaman ini dibaca otomatis (robots.txt).', 'The website does not allow automatic reading of this page (robots.txt).'),
    private: t('Alamat jaringan lokal hanya dibaca bila Anda mengetiknya sendiri.', 'Local network addresses are only read when you type them yourself.'),
    type: t('Alamat ini bukan halaman web.', 'This address is not a web page.'),
    network: t('Website tidak dapat dihubungi.', 'The website cannot be reached.'),
    timeout: t('Website terlalu lama menjawab.', 'The website took too long to answer.'),
    thin: t('Halaman ini hampir tidak berisi teks karena dibuat dengan JavaScript. Salin teksnya ke Tanya jawab atau unggah dokumen.', 'This page has almost no text because it is built with JavaScript. Copy its text into an FAQ or upload a document.'),
    size: t('Sumber terlalu besar. Pilih yang lebih pendek.', 'The source is too large. Choose a shorter one.'),
    format: t('Gunakan berkas PDF, TXT, atau MD.', 'Use a PDF, TXT or MD file.'),
    capacity: t(`Batas ${number(TRAINING_LIMIT, t)} karakter per project tercapai. Kurangi pilihan atau hapus materi lama.`, `The limit of ${number(TRAINING_LIMIT, t)} characters per project is reached. Select less or delete old material.`),
    'entry-capacity': t(`Satu materi maksimal ${number(ENTRY_LIMIT, t)} karakter. Bagi menjadi beberapa materi.`, `One entry can have ${number(ENTRY_LIMIT, t)} characters. Split it into several entries.`),
    duplicate: t('Materi dengan isi yang sama sudah tersimpan.', 'Material with the same text is already saved.'),
    empty: t('Judul dan isi harus diisi.', 'Title and text are required.'),
    busy: t('Impor project ini sedang berjalan di tab lain.', 'The import of this project is running in another tab.'),
  };
  return messages[code] ?? t('Proses gagal. Periksa sumber dan coba lagi.', 'Unable to finish. Check the source and try again.');
}

/** Runs one action at a time and explains failures. `work` starts in the same click, as permission questions require. */
export function useAct(t: T): { busy: boolean; act: Act } {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const act = useCallback<Act>(async (work) => {
    setBusy(true);
    try { await work(); } catch (e) { toast(errorText((e as Error).message, t), 'err'); } finally { setBusy(false); }
  }, [t, toast]);
  return { busy, act };
}

function SelectAll({ total, checked, onChange, disabled, label }: { total: number; checked: number; onChange: (on: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-medium">
      <input type="checkbox" className={box} disabled={disabled || !total} checked={total > 0 && checked === total}
        ref={(el) => { if (el) el.indeterminate = checked > 0 && checked < total; }} onChange={(e) => onChange(e.target.checked)} />
      {label}<span aria-hidden="true">({checked}/{total})</span>
    </label>
  );
}

function More({ shown, total, onMore, t }: { shown: number; total: number; onMore: () => void; t: T }) {
  return total > shown ? <Button variant="outline" className="w-full" onClick={onMore}>{t(`Tampilkan ${Math.min(PAGE, total - shown)} lagi dari ${total}`, `Show ${Math.min(PAGE, total - shown)} more of ${total}`)}</Button> : null;
}

/* ---------- choose new material ---------- */

type Item = Lesson & { id: number };

const LessonRow = memo(function LessonRow({ item, checked, busy, onToggle, onEdit, t }: {
  item: Item; checked: boolean; busy: boolean; onToggle: (id: number) => void; onEdit: (id: number, content: string) => void; t: T;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="space-y-1.5 rounded-lg border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <label className="flex min-w-0 cursor-pointer items-start gap-2 text-sm font-medium">
          <input type="checkbox" className={box} disabled={busy} checked={checked} onChange={() => onToggle(item.id)} />
          <span className="min-w-0 break-words">{item.title}</span>
        </label>
        {item.sourceType === 'faq' && <Badge tone="info">FAQ</Badge>}
      </div>
      {editing
        ? <Textarea disabled={busy} aria-label={item.title} value={item.content} onChange={(e) => onEdit(item.id, e.target.value)} />
        : <p className="line-clamp-3 break-words text-sm text-muted-foreground">{item.content}</p>}
      <Button size="sm" variant="ghost" disabled={busy} aria-expanded={editing} onClick={() => setEditing(!editing)}>
        {editing ? t('Selesai mengubah', 'Done editing') : t('Lihat & ubah', 'View & edit')}
      </Button>
    </li>
  );
});

/** Nothing is selected and nothing is saved until the user says so. */
export function LessonPicker({ lessons, busy, onSave, onCancel, t }: {
  lessons: Lesson[]; busy: boolean; onSave: (chosen: Lesson[]) => void; onCancel: () => void; t: T;
}) {
  const [items, setItems] = useState<Item[]>(() => lessons.map((l, id) => ({ ...l, id })));
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE * 2);
  const term = useDeferredValue(query).trim().toLowerCase();
  const visible = useMemo(() => (term ? items.filter((i) => `${i.title} ${i.content}`.toLowerCase().includes(term)) : items), [items, term]);
  const checked = visible.reduce((n, i) => n + (selected.has(i.id) ? 1 : 0), 0);
  const toggle = useCallback((id: number) => setSelected((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }), []);
  const edit = useCallback((id: number, content: string) => setItems((all) => all.map((i) => (i.id === id ? { ...i, content } : i))), []);
  const chosen = items.filter((i) => selected.has(i.id));
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <h4 className="text-sm font-semibold">{t('Pilih materi untuk disimpan', 'Select material to save')} ({selected.size}/{items.length})</h4>
      <Input aria-label={t('Cari materi', 'Search material')} value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE * 2); }}
        placeholder={t('Cari materi, misalnya harga atau cabang', 'Find topics such as pricing or outlets')} />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-1">
        <SelectAll total={visible.length} checked={checked} disabled={busy} label={term ? t('Pilih semua hasil', 'Select all results') : t('Pilih semua', 'Select all')}
          onChange={(on) => setSelected((s) => { const n = new Set(s); for (const i of visible) { if (on) n.add(i.id); else n.delete(i.id); } return n; })} />
        <Button size="sm" variant="ghost" disabled={busy || !selected.size} onClick={() => setSelected(new Set())}>{t('Batalkan semua pilihan', 'Clear all selections')}</Button>
      </div>
      {!visible.length && <p className="text-sm text-muted-foreground">{t('Materi tidak ditemukan.', 'No matching material.')}</p>}
      <ul className="max-h-[28rem] space-y-2 overflow-y-auto">
        {visible.slice(0, shown).map((i) => <LessonRow key={i.id} item={i} checked={selected.has(i.id)} busy={busy} onToggle={toggle} onEdit={edit} t={t} />)}
      </ul>
      <More shown={shown} total={visible.length} onMore={() => setShown(shown + PAGE)} t={t} />
      {selected.size > checked && <p role="status" className="text-sm text-muted-foreground">
        {t(`${selected.size - checked} materi terpilih di luar hasil pencarian juga akan disimpan.`, `${selected.size - checked} selected entries outside the search results will also be saved.`)}
      </p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !chosen.length || chosen.some((i) => !i.content.trim())}
          onClick={() => onSave(chosen.map(({ title, content, sourceType, sourceUrl, category }) => ({ title, content, sourceType, sourceUrl, category })))}>{t('Setujui pilihan', 'Approve selection')}</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>{t('Batal', 'Cancel')}</Button>
      </div>
    </div>
  );
}

/* ---------- typed entries ---------- */

export function EntryForm({ busy, onSave, t }: { busy: boolean; onSave: (lesson: Lesson, done: () => void) => void; t: T }) {
  const [draft, setDraft] = useState({ title: '', content: '' });
  const [kind, setKind] = useState<KnowledgeSource>('faq');
  const faq = kind === 'faq';
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSave({ ...draft, sourceType: kind }, () => setDraft({ title: '', content: '' })); }}>
      <h4 className="text-sm font-semibold">{t('Tulis materi sendiri', 'Write your own material')}</h4>
      <Field label={t('Jenis materi', 'Type')} hint={kind === 'correction'
        ? t('Koreksi selalu mengalahkan sumber lain bila isinya berbeda.', 'A correction always wins when other sources differ.') : undefined}>
        <Select value={kind} onChange={(e) => setKind(e.target.value as KnowledgeSource)}>
          {(['faq', 'manual', 'correction'] as const).map((s) => <option key={s} value={s}>{sourceLabel(s, t)}</option>)}
        </Select>
      </Field>
      <Field label={faq ? t('Pertanyaan', 'Question') : t('Judul', 'Title')}>
        <Input maxLength={240} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      </Field>
      <Field label={faq ? t('Jawaban', 'Answer') : t('Isi yang sudah diperiksa', 'Verified text')}>
        <Textarea maxLength={4000} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
      </Field>
      <Button disabled={busy || !draft.content.trim() || !draft.title.trim()} type="submit">{t('Simpan', 'Save')}</Button>
    </form>
  );
}

/* ---------- saved material ---------- */

const SavedRow = memo(function SavedRow({ row, checked, product, onToggle, onEdit, onHistory, onDelete, t }: {
  row: BrandKnowledge; checked: boolean; product?: string; t: T;
  onToggle: (id: string) => void; onEdit: (row: BrandKnowledge) => void; onHistory: (row: BrandKnowledge) => void; onDelete: (row: BrandKnowledge) => void;
}) {
  const status = statusOf(row);
  const url = sourceUrlOf(row);
  return (
    <li className="space-y-1.5 rounded-lg border border-border p-3">
      <label className="flex cursor-pointer items-start gap-2 text-sm font-medium">
        <input type="checkbox" className={box} checked={checked} onChange={() => onToggle(row.id)} />
        <span className="min-w-0 break-words">{row.title}</span>
      </label>
      <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{row.content}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {status === 'approved' && !isExpired(row) && <Badge tone="success">{t('Dipakai AI', 'Used by AI')}</Badge>}
        {status === 'pending' && <Badge tone="warning">{t('Menunggu persetujuan', 'Awaiting approval')}</Badge>}
        {status === 'rejected' && <Badge tone="danger">{t('Tidak dipakai', 'Not used')}</Badge>}
        {isExpired(row) && <Badge tone="danger">{t('Kedaluwarsa', 'Expired')}</Badge>}
        <Badge>{sourceLabel(sourceOf(row), t)}</Badge>
        <Badge>{row.productId ? product ?? t('Produk dihapus', 'Deleted product') : t('Umum', 'General')}</Badge>
        {row.channel && <Badge>{row.channel === 'whatsapp' ? 'WhatsApp' : PLATFORM_LABEL[row.channel]}</Badge>}
        {row.category && <Badge>{row.category}</Badge>}
        <span className="text-[13px] text-muted-foreground">v{row.version ?? 1} · {day(row.updatedAt ?? row.createdAt, t)}</span>
      </div>
      {url && <p className="break-all text-[13px] text-muted-foreground">{url}</p>}
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="outline" onClick={() => onEdit(row)}><Pencil className="h-4 w-4" />{t('Edit', 'Edit')}</Button>
        <Button size="sm" variant="ghost" onClick={() => onHistory(row)}><History className="h-4 w-4" />{t('Riwayat', 'History')}</Button>
        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onDelete(row)}><Trash2 className="h-4 w-4" />{t('Hapus', 'Delete')}</Button>
      </div>
    </li>
  );
});

const toDate = (at?: number) => {
  if (!at) return '';
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const endOfDay = (value: string) => (value ? new Date(`${value}T23:59:59`).getTime() : undefined);
const CHANNELS: Channel[] = ['whatsapp', 'threads', 'facebook', 'fbgroup', 'instagram'];

function DestinationFields({ value, onChange, products, categories, t }: {
  value: Destination; onChange: (d: Destination) => void; products: Product[]; categories: string[]; t: T;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('Produk', 'Product')}>
        <Select value={value.productId ?? ''} onChange={(e) => onChange({ ...value, productId: e.target.value || undefined })}>
          <option value="">{t('Umum (semua produk)', 'General (all products)')}</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </Field>
      <Field label={t('Kategori (opsional)', 'Category (optional)')}>
        <Input list="knowledge-categories" maxLength={60} value={value.category ?? ''} onChange={(e) => onChange({ ...value, category: e.target.value })} />
      </Field>
      <datalist id="knowledge-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <Field label={t('Dipakai di', 'Used in')}>
        <Select value={value.channel ?? ''} onChange={(e) => onChange({ ...value, channel: (e.target.value || undefined) as Channel | undefined })}>
          <option value="">{t('Semua kanal', 'All channels')}</option>
          {CHANNELS.map((c) => <option key={c} value={c}>{c === 'whatsapp' ? 'WhatsApp' : PLATFORM_LABEL[c]}</option>)}
        </Select>
      </Field>
      <Field label={t('Berlaku sampai (opsional)', 'Valid until (optional)')}>
        <Input type="date" value={toDate(value.expiresAt)} onChange={(e) => onChange({ ...value, expiresAt: endOfDay(e.target.value) })} />
      </Field>
    </div>
  );
}

function EditDialog({ row, products, categories, busy, act, onClose, t }: {
  row: BrandKnowledge; products: Product[]; categories: string[]; busy: boolean; act: Act; onClose: () => void; t: T;
}) {
  const [text, setText] = useState({ title: row.title, content: row.content });
  const [dest, setDest] = useState<Destination>({ productId: row.productId, category: row.category, channel: row.channel, expiresAt: row.expiresAt });
  const [status, setStatus] = useState(statusOf(row));
  return (
    <Dialog open size="lg" onClose={onClose} title={t('Ubah materi', 'Edit material')}>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          await reviseKnowledge(row.brandId, row.id, {
            ...text, productId: dest.productId, channel: dest.channel, category: dest.category?.trim() || undefined, expiresAt: dest.expiresAt,
            ...(status !== statusOf(row) ? { approvalStatus: status } : {}),
          });
          onClose();
        });
      }}>
        <Field label={t('Judul', 'Title')}><Input maxLength={240} value={text.title} onChange={(e) => setText({ ...text, title: e.target.value })} /></Field>
        <Field label={t('Isi', 'Text')}><Textarea className="min-h-40" maxLength={ENTRY_LIMIT} value={text.content} onChange={(e) => setText({ ...text, content: e.target.value })} /></Field>
        <DestinationFields value={dest} onChange={setDest} products={products} categories={categories} t={t} />
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="approved">{t('Dipakai AI', 'Used by AI')}</option>
            <option value="pending">{t('Menunggu persetujuan', 'Awaiting approval')}</option>
            <option value="rejected">{t('Tidak dipakai', 'Not used')}</option>
          </Select>
        </Field>
        <Button type="submit" disabled={busy || !text.title.trim() || !text.content.trim()}>{t('Simpan perubahan', 'Save changes')}</Button>
      </form>
    </Dialog>
  );
}

function HistoryDialog({ row, busy, act, onClose, t }: { row: BrandKnowledge; busy: boolean; act: Act; onClose: () => void; t: T }) {
  const versions = useLiveQuery(() => knowledgeHistory(row.brandId, row.id), [row.id]);
  return (
    <Dialog open size="lg" onClose={onClose} title={t('Riwayat materi', 'Material history')}>
      <p className="mb-3 text-sm font-medium">{t('Sekarang', 'Current')} (v{row.version ?? 1})</p>
      <p className="mb-4 whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-sm">{row.content}</p>
      {versions && !versions.length && <Empty>{t('Belum pernah diubah.', 'Never changed.')}</Empty>}
      <ul className="space-y-3">
        {versions?.map((v) => (
          <li key={v.id} className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <p className="text-muted-foreground">v{v.version} · {day(v.at, t)}</p>
            <p className="font-medium">{v.title}</p>
            <p className="whitespace-pre-wrap break-words">{v.content}</p>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(async () => { await rollbackKnowledge(row.brandId, row.id, v.id); onClose(); })}>
              {t('Pakai lagi versi ini', 'Restore this version')}
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function SavedMaterial({ brandId, rows, products, busy, act, t }: {
  brandId: string; rows: BrandKnowledge[]; products: Product[]; busy: boolean; act: Act; t: T;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [filter, setFilter] = useState<KnowledgeFilter>({});
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<BrandKnowledge>();
  const [history, setHistory] = useState<string>();
  const [category, setCategory] = useState('');
  const [target, setTarget] = useState('');
  const text = useDeferredValue(query);
  const visible = useMemo(() => filterKnowledge(rows, { ...filter, text }), [rows, filter, text]);
  // Entries can disappear (deleted here or by a sync) while they are selected.
  const chosen = useMemo(() => rows.filter((k) => selected.has(k.id)).map((k) => k.id), [rows, selected]);
  const checked = visible.reduce((n, k) => n + (selected.has(k.id) ? 1 : 0), 0);
  const names = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const categories = useMemo(() => [...new Set(rows.flatMap((k) => k.category ?? []))].sort(), [rows]);
  const toggle = useCallback((id: string) => setSelected((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }), []);
  const openHistory = useCallback((k: BrandKnowledge) => setHistory(k.id), []);
  const remove = useCallback(async (ids: string[]) => {
    if (!(await confirm({
      title: t(`Hapus ${ids.length} materi?`, `Delete ${ids.length} entries?`), destructive: true, confirmLabel: t('Hapus', 'Delete'),
      description: t('Isi dan riwayatnya dihapus permanen. Pilih "Jangan dipakai" bila hanya ingin menonaktifkan.', 'The text and its history are deleted permanently. Choose "Do not use" to only switch it off.'),
    }))) return;
    await act(async () => { await deleteKnowledge(brandId, ids); setSelected(new Set()); });
  }, [act, brandId, confirm, t]);
  const removeOne = useCallback((k: BrandKnowledge) => void remove([k.id]), [remove]);
  const bulk = (patch: Parameters<typeof updateMany>[2]) => act(async () => {
    const r = await updateMany(brandId, chosen, patch);
    setSelected(new Set());
    toast(t(`${r.updated} materi diperbarui.`, `${r.updated} entries updated.`) + (r.duplicates ? ' ' + t(`${r.duplicates} dilewati karena sudah ada di tujuan.`, `${r.duplicates} skipped: already there.`) : ''));
  });
  const set = (patch: KnowledgeFilter) => { setFilter({ ...filter, ...patch }); setShown(PAGE); };
  const open = rows.find((k) => k.id === history);

  if (!rows.length) return <Empty>{t('Belum ada materi. Impor website, unggah dokumen, atau tulis tanya jawab.', 'No material yet. Import a website, upload a document or write an FAQ.')}</Empty>;
  return (
    <div className="space-y-3">
      <Input aria-label={t('Cari materi tersimpan', 'Search saved material')} placeholder={t('Cari judul, isi, kategori, atau alamat', 'Search title, text, category or address')}
        value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} />
      <div className="grid gap-2 sm:grid-cols-3">
        <Select aria-label="Status" value={filter.status ?? ''} onChange={(e) => set({ status: (e.target.value || undefined) as KnowledgeFilter['status'] })}>
          <option value="">{t('Semua status', 'All statuses')}</option>
          <option value="approved">{t('Dipakai AI', 'Used by AI')}</option>
          <option value="pending">{t('Menunggu persetujuan', 'Awaiting approval')}</option>
          <option value="rejected">{t('Tidak dipakai', 'Not used')}</option>
          <option value="expired">{t('Kedaluwarsa', 'Expired')}</option>
        </Select>
        <Select aria-label={t('Sumber', 'Source')} value={filter.source ?? ''} onChange={(e) => set({ source: (e.target.value || undefined) as KnowledgeSource | undefined })}>
          <option value="">{t('Semua sumber', 'All sources')}</option>
          {(['correction', 'manual', 'website', 'file', 'faq'] as const).map((s) => <option key={s} value={s}>{sourceLabel(s, t)}</option>)}
        </Select>
        <Select aria-label={t('Produk', 'Product')} value={filter.productId ?? '*'} onChange={(e) => set({ productId: e.target.value === '*' ? undefined : e.target.value })}>
          <option value="*">{t('Semua produk', 'All products')}</option>
          <option value="">{t('Umum saja', 'General only')}</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-1">
        <SelectAll total={visible.length} checked={checked} disabled={busy} label={t('Pilih semua hasil', 'Select all results')}
          onChange={(on) => setSelected((s) => { const n = new Set(s); for (const k of visible) { if (on) n.add(k.id); else n.delete(k.id); } return n; })} />
        <Button size="sm" variant="ghost" disabled={!chosen.length} onClick={() => setSelected(new Set())}>{t('Batalkan pilihan', 'Clear selection')}</Button>
      </div>
      {chosen.length > 0 && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p role="status" className="text-sm font-medium">{t(`${chosen.length} materi dipilih`, `${chosen.length} entries selected`)}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => bulk({ approvalStatus: 'approved' })}>{t('Setujui', 'Approve')}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => bulk({ approvalStatus: 'rejected' })}>{t('Jangan dipakai', 'Do not use')}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void remove(chosen)}>{t('Hapus pilihan', 'Delete selection')}</Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex gap-2">
              <Input aria-label={t('Kategori baru', 'New category')} placeholder={t('Kategori', 'Category')} list="saved-categories" maxLength={60} value={category} onChange={(e) => setCategory(e.target.value)} />
              <datalist id="saved-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              <Button variant="outline" className="shrink-0" disabled={busy || !category.trim()} onClick={() => bulk({ category: category.trim() })}>{t('Atur kategori', 'Set category')}</Button>
            </div>
            <div className="flex gap-2">
              <Select aria-label={t('Pindahkan ke produk', 'Move to product')} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">{t('Umum (semua produk)', 'General (all products)')}</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
              <Button variant="outline" className="shrink-0" disabled={busy} onClick={() => bulk({ productId: target || undefined })}>{t('Pindahkan', 'Move')}</Button>
            </div>
          </div>
        </div>
      )}
      {!visible.length && <p className="text-sm text-muted-foreground">{t('Tidak ada materi yang cocok.', 'No matching material.')}</p>}
      <ul className="space-y-2">
        {visible.slice(0, shown).map((k) => (
          <SavedRow key={k.id} row={k} checked={selected.has(k.id)} product={k.productId ? names.get(k.productId) : undefined}
            onToggle={toggle} onEdit={setEditing} onHistory={openHistory} onDelete={removeOne} t={t} />
        ))}
      </ul>
      <More shown={shown} total={visible.length} onMore={() => setShown(shown + PAGE)} t={t} />
      {editing && <EditDialog key={editing.id} row={editing} products={products} categories={categories} busy={busy} act={act} onClose={() => setEditing(undefined)} t={t} />}
      {open && <HistoryDialog row={open} busy={busy} act={act} onClose={() => setHistory(undefined)} t={t} />}
    </div>
  );
}

/* ---------- website ---------- */

function useImport(brandId: string) {
  const [job, setJob] = useState<ImportJob>();
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void getImport(brandId).then((j) => alive.current && setJob(j));
    // Leaving the page only pauses: pages not read yet stay pending.
    return () => { alive.current = false; stop.current?.abort(); };
  }, [brandId]);
  const go = useCallback(async () => {
    const controller = new AbortController();
    stop.current = controller;
    setRunning(true);
    try {
      const show = (j?: ImportJob) => { if (alive.current) setJob(j); };
      show(await getImport(brandId));
      const result = await runImport(brandId, { signal: controller.signal, onProgress: show });
      if (!result) throw new Error('busy');
      show(result);
    } finally { if (alive.current) setRunning(false); }
  }, [brandId]);
  return {
    job, running, stop: () => stop.current?.abort(),
    start: async (urls: string[], kind: ImportJob['kind'], typed?: string[]) => {
      if (!(await requestAccess(urls))) throw new Error('permission');
      await startImport(brandId, urls, { kind, typed });
      await go();
    },
    resume: async (failed = false) => {
      const urls = (job?.pages ?? []).filter((p) => p.status === 'pending' || (failed && p.status === 'error')).map((p) => p.url);
      if (!(await requestAccess(urls))) throw new Error('permission');
      if (failed) await retryFailed(brandId);
      await go();
    },
    discard: async () => { stop.current?.abort(); await clearImport(brandId); setJob(undefined); },
  };
}
type Importer = ReturnType<typeof useImport>;

function Progress({ importer, busy, act, children, t }: { importer: Importer; busy: boolean; act: Act; children?: ReactNode; t: T }) {
  const { job, running } = importer;
  if (!job) return null;
  const read = job.pages.filter((p) => p.status !== 'pending').length;
  const failed = job.pages.filter((p) => p.status === 'error');
  const thin = job.pages.filter((p) => p.status === 'thin');
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <p role="status" className="font-medium">{t(`${read} dari ${job.pages.length} halaman dibaca`, `${read} of ${job.pages.length} pages read`)}</p>
      <div role="progressbar" aria-label={t('Kemajuan impor', 'Import progress')} aria-valuemin={0} aria-valuemax={job.pages.length} aria-valuenow={read} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: `${(read / job.pages.length) * 100}%` }} />
      </div>
      <div className="flex flex-wrap gap-2">
        {running && <Button size="sm" variant="outline" onClick={importer.stop}>{t('Jeda', 'Pause')}</Button>}
        {!running && read < job.pages.length && <Button size="sm" disabled={busy} onClick={() => act(() => importer.resume())}>{t('Lanjutkan', 'Continue')}</Button>}
        {!running && failed.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => importer.resume(true))}>{t(`Coba lagi ${failed.length} yang gagal`, `Retry ${failed.length} failed`)}</Button>}
        {!running && <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(importer.discard)}>{t('Buang hasil', 'Discard results')}</Button>}
      </div>
      {thin.length > 0 && (
        <div className="rounded-md bg-warning/10 p-3 text-warning">
          <p>{errorText('thin', t)}</p>
          <ul className="mt-1 list-disc pl-5">{thin.slice(0, 10).map((p) => <li key={p.url} className="break-all">{p.url}</li>)}</ul>
          {thin.length > 10 && <p>{t(`dan ${thin.length - 10} lainnya`, `and ${thin.length - 10} more`)}</p>}
        </div>
      )}
      {failed.length > 0 && (
        <ul className="space-y-1 rounded-md bg-destructive/10 p-3 text-destructive">
          {failed.slice(0, 10).map((p) => <li key={p.url} className="break-words"><span className="break-all">{p.url}</span>: {errorText(p.error ?? '', t)}</li>)}
          {failed.length > 10 && <li>{t(`dan ${failed.length - 10} lainnya`, `and ${failed.length - 10} more`)}</li>}
        </ul>
      )}
      {children}
    </div>
  );
}

function PagePicker({ pages, busy, onImport, onCancel, t }: { pages: string[]; busy: boolean; onImport: (urls: string[]) => void; onCancel: () => void; t: T }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const visible = pages.filter((p) => p.toLowerCase().includes(query.trim().toLowerCase()));
  const change = (urls: string[], on: boolean) => setSelected((s) => { const n = new Set(s); for (const u of urls) { if (on) n.add(u); else n.delete(u); } return n; });
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <h4 className="text-sm font-semibold">{t('Pilih halaman', 'Choose pages')} ({selected.size}/{pages.length})</h4>
      <Input aria-label={t('Cari halaman', 'Search pages')} placeholder={t('Cari, misalnya harga', 'Search, for example pricing')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <SelectAll total={visible.length} checked={visible.filter((p) => selected.has(p)).length} disabled={busy} label={t('Pilih semua halaman', 'Select all pages')} onChange={(on) => change(visible, on)} />
      <ul className="max-h-72 overflow-y-auto">
        {visible.map((p) => (
          <li key={p}><label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className={box} disabled={busy} checked={selected.has(p)} onChange={(e) => change([p], e.target.checked)} /><span className="min-w-0 break-all">{p}</span>
          </label></li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !selected.size} onClick={() => onImport(pages.filter((p) => selected.has(p)))}>{t(`Baca ${selected.size} halaman`, `Read ${selected.size} pages`)}</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>{t('Batal', 'Cancel')}</Button>
      </div>
    </div>
  );
}

function AddTab({ brand, products, categories, importer, busy, act, t }: {
  brand: Brand; products: Product[]; categories: string[]; importer: Importer; busy: boolean; act: Act; t: T;
}) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState(brand.website);
  const [dest, setDest] = useState<Destination>({});
  const [pages, setPages] = useState<{ urls: string[]; typed: string[] }>();
  const [fromFile, setFromFile] = useState<Lesson[]>();
  const [fromWeb, setFromWeb] = useState<Lesson[]>();
  const { job, running } = importer;
  const { urls, invalid } = useMemo(() => parseUrls(address), [address]);
  const ready = job?.kind === 'import' && !running ? job : undefined;
  useEffect(() => {
    let alive = true;
    setFromWeb(undefined);
    if (ready) void importedLessons(brand.id).then((l) => alive && setFromWeb(l));
    return () => { alive = false; };
  }, [ready, brand.id]);
  const taken = busy || !!job || !!fromFile || !!pages;

  const save = (lessons: Lesson[], done: () => void | Promise<void>) => act(async () => {
    const { saved, duplicates } = await approveKnowledge(brand.id, lessons, dest);
    await done();
    toast(t(`${saved} materi disimpan.`, `${saved} entries saved.`) + (duplicates ? ' ' + t(`${duplicates} sudah ada dan dilewati.`, `${duplicates} already existed and were skipped.`) : ''));
    void indexKnowledge(brand.id);
  });
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <CardTitle>{t('Simpan ke', 'Save to')}</CardTitle>
        <p className="text-sm">Project: <strong>{brand.name}</strong></p>
        <DestinationFields value={dest} onChange={setDest} products={products} categories={categories} t={t} />
      </Card>
      <Card className="space-y-3">
        <CardTitle className="flex items-center gap-2"><Globe className="h-5 w-5 text-primary" />{t('Dari website', 'From a website')}</CardTitle>
        <Field label={t('Alamat halaman, satu per baris', 'Page addresses, one per line')} error={invalid.length ? t(`Alamat tidak valid: ${invalid.join(', ')}`, `Invalid address: ${invalid.join(', ')}`) : undefined}
          hint={t(`Maksimal ${MAX_PAGES} halaman. Chrome akan meminta izin untuk website ini saja.`, `Up to ${MAX_PAGES} pages. Chrome asks permission for this website only.`)}>
          <Textarea value={address} disabled={taken} spellCheck={false} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button disabled={taken || !urls.length || urls.length > MAX_PAGES || !!invalid.length} onClick={() => act(() => importer.start(urls, 'import'))}>
            {urls.length > 1 ? t(`Baca ${urls.length} halaman`, `Read ${urls.length} pages`) : t('Baca halaman ini', 'Read this page')}
          </Button>
          <Button variant="outline" disabled={taken || urls.length !== 1 || !!invalid.length} onClick={() => act(async () => {
            if (!(await requestAccess(urls))) throw new Error('permission');
            const found = await discoverPages(urls[0]);
            setPages({ urls: found.urls, typed: [new URL(urls[0]).host] });
            if (found.from === 'links') toast(t('Sitemap tidak ditemukan. Daftar ini berasal dari tautan di halaman tersebut.', 'No sitemap found. This list comes from the links on that page.'));
            if (found.truncated) toast(t(`Website ini punya lebih dari ${MAX_PAGES} halaman. Hanya ${MAX_PAGES} pertama yang ditampilkan.`, `This website has more than ${MAX_PAGES} pages. Only the first ${MAX_PAGES} are shown.`));
          })}>{t('Cari semua halaman', 'Find all pages')}</Button>
        </div>
        {busy && !running && <p role="status" className="text-sm">{t('Memproses…', 'Processing…')}</p>}
        {pages && <PagePicker pages={pages.urls} busy={busy} onCancel={() => setPages(undefined)} t={t}
          onImport={(chosen) => { void act(async () => { await importer.start(chosen, 'import', pages.typed); }); setPages(undefined); }} />}
        {job?.kind === 'sync' && <p className="text-sm text-warning">{t('Selesaikan pemeriksaan di tab Sinkronisasi terlebih dahulu.', 'Finish the check in the Sync tab first.')}</p>}
        {job?.kind === 'import' && <Progress importer={importer} busy={busy} act={act} t={t}>
          {fromWeb && !fromWeb.length && job.pages.every((p) => p.status !== 'pending') && <p>{t('Tidak ada teks yang bisa disimpan.', 'There is no text to save.')}</p>}
        </Progress>}
        {fromWeb && fromWeb.length > 0 && <LessonPicker key={`${job?.id}:${fromWeb.length}`} lessons={fromWeb} busy={busy} t={t} onCancel={() => void act(importer.discard)}
          onSave={(chosen) => save(chosen, async () => {
            await recordSync(brand.id, [...new Set(chosen.flatMap((l) => l.sourceUrl ?? []))]);
            await importer.discard();
          })} />}
      </Card>
      <Card className="space-y-3">
        <CardTitle className="flex items-center gap-2"><Upload className="h-5 w-5 text-primary" />{t('Dari dokumen', 'From a document')}</CardTitle>
        <p className="text-sm text-muted-foreground">PDF ≤ 10 MB · ≤ 100 {t('halaman', 'pages')} · TXT / MD ≤ 250 KB</p>
        <Button variant="outline" disabled={busy || !!fromFile} onClick={() => file.current?.click()}>{t('Pilih dokumen', 'Choose document')}</Button>
        <input ref={file} type="file" hidden accept=".pdf,.txt,.md" aria-label={t('Berkas dokumen', 'Document file')} onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void act(async () => {
            const lessons = await readLessons(f);
            if (lessons.length) setFromFile(lessons);
            else toast(t('Teks tidak ditemukan. PDF hasil pindai memerlukan OCR.', 'No text found. Scanned PDFs require OCR.'), 'err');
          });
        }} />
        {fromFile && <LessonPicker lessons={fromFile} busy={busy} t={t} onCancel={() => setFromFile(undefined)} onSave={(chosen) => save(chosen, () => setFromFile(undefined))} />}
      </Card>
      <Card><EntryForm busy={busy} t={t} onSave={(lesson, done) => save([lesson], done)} /></Card>
    </div>
  );
}

function SyncTab({ brandId, products, importer, busy, act, t }: { brandId: string; products: Product[]; importer: Importer; busy: boolean; act: Act; t: T }) {
  const toast = useToast();
  const [synced, setSynced] = useState(0);
  // `synced` re-reads the times, which are not in the database.
  const sources = useLiveQuery(() => knownSources(brandId), [brandId, synced]);
  const { job, running } = importer;
  const ready = job?.kind === 'sync' && !running ? job : undefined;
  const [changes, setChanges] = useState<SyncChange[]>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let alive = true;
    setChanges(undefined);
    setSelected(new Set());
    if (ready) void syncChanges(brandId).then((c) => alive && setChanges(c));
    return () => { alive = false; };
  }, [ready, brandId]);
  const names = new Map(products.map((p) => [p.id, p.name]));
  const kinds = { added: [t('Baru', 'New'), 'success'], changed: [t('Berubah', 'Changed'), 'warning'], removed: [t('Hilang dari website', 'Gone from the website'), 'danger'] } as const;
  const finish = async () => {
    await recordSync(brandId, job!.pages.filter((p) => p.status === 'done').map((p) => p.url));
    await importer.discard();
    setSynced((n) => n + 1);
  };
  if (!sources) return null;
  if (!sources.length) return <Empty>{t('Belum ada materi dari website. Impor dulu di tab Tambah materi.', 'No website material yet. Import some in the Add tab first.')}</Empty>;
  // Longest unchecked first, so a large library is covered in several rounds.
  const due = [...sources].sort((a, b) => (a.syncedAt ?? 0) - (b.syncedAt ?? 0)).slice(0, MAX_PAGES).map((s) => s.url);
  return (
    <Card className="space-y-3">
      <CardTitle className="flex items-center gap-2"><RefreshCw className="h-5 w-5 text-primary" />{t('Sinkronisasi website', 'Website sync')}</CardTitle>
      <p className="text-sm text-muted-foreground">{t('Halaman dibaca ulang dan dibandingkan dengan materi tersimpan. Tidak ada yang berubah sebelum Anda setujui.', 'Pages are read again and compared with the saved material. Nothing changes until you approve it.')}</p>
      <Button disabled={busy || !!job} onClick={() => act(() => importer.start(due, 'sync', due.map((u) => new URL(u).host)))}>{t(`Periksa ${due.length} halaman`, `Check ${due.length} pages`)}</Button>
      {job?.kind === 'import' && <p className="text-sm text-warning">{t('Simpan atau buang hasil impor di tab Tambah materi terlebih dahulu.', 'Save or discard the import in the Add tab first.')}</p>}
      {job?.kind === 'sync' && <Progress importer={importer} busy={busy} act={act} t={t} />}
      {changes && (changes.length ? (
        <div className="space-y-3">
          <SelectAll total={changes.length} checked={selected.size} disabled={busy} label={t('Pilih semua perubahan', 'Select all changes')} onChange={(on) => setSelected(new Set(on ? changes.map((c) => c.id) : []))} />
          <ul className="max-h-[32rem] space-y-2 overflow-y-auto">
            {changes.map((c) => (
              <li key={c.id} className="space-y-2 rounded-lg border border-border p-3 text-sm">
                <label className="flex cursor-pointer items-start gap-2 font-medium">
                  <input type="checkbox" className={box} disabled={busy} checked={selected.has(c.id)}
                    onChange={() => setSelected((s) => { const n = new Set(s); if (!n.delete(c.id)) n.add(c.id); return n; })} />
                  <span className="min-w-0 break-words">{c.title}</span>
                </label>
                <div className="flex flex-wrap gap-1.5"><Badge tone={kinds[c.kind][1]}>{kinds[c.kind][0]}</Badge>{c.productId && <Badge>{names.get(c.productId) ?? '?'}</Badge>}</div>
                {c.old && <p className="break-words"><strong>{t('Tersimpan', 'Saved')}:</strong> {c.old}</p>}
                {c.next && <p className="break-words"><strong>{t('Di website sekarang', 'On the website now')}:</strong> {c.next.content}</p>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">{t('Materi yang hilang dari website dinonaktifkan, bukan dihapus.', 'Material that is gone from the website is switched off, not deleted.')}</p>
          <Button disabled={busy || !selected.size} onClick={() => act(async () => {
            await applyChanges(brandId, changes.filter((c) => selected.has(c.id)));
            await finish();
            toast(t(`${selected.size} perubahan diterapkan.`, `${selected.size} changes applied.`));
            void indexKnowledge(brandId);
          })}>{t(`Terapkan ${selected.size} perubahan`, `Apply ${selected.size} changes`)}</Button>
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          <p>{t('Tidak ada perubahan pada halaman yang terbaca.', 'No changes on the pages that could be read.')}</p>
          <Button variant="outline" disabled={busy} onClick={() => act(finish)}>{t('Selesai', 'Done')}</Button>
        </div>
      ))}
      <ul className="divide-y divide-border">
        {sources.map((s) => (
          <li key={s.url} className="py-2 text-sm">
            <p className="break-all">{s.url}</p>
            <p className="text-[13px] text-muted-foreground">{t(`${s.items} materi`, `${s.items} entries`)} · {s.syncedAt ? `${t('terakhir diperiksa', 'last checked')} ${day(s.syncedAt, t)}` : t('belum pernah diperiksa ulang', 'never checked again')}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- page ---------- */

export function useKnowledge(brandId: string) {
  const rows = useLiveQuery(async () => (await db.knowledge.where('brandId').equals(brandId).toArray()).sort((a, b) => b.createdAt - a.createdAt), [brandId]);
  const products = useLiveQuery(() => listProducts(brandId), [brandId]) ?? NO_PRODUCTS;
  return { rows: rows ?? NO_ROWS, loaded: !!rows, products };
}

export function Capacity({ rows, t }: { rows: BrandKnowledge[]; t: T }) {
  const used = useMemo(() => usedCharacters(rows), [rows]);
  return (
    <div className="space-y-1">
      <p className="text-sm">{t(`${number(rows.length, t)} materi · ${number(used, t)} dari ${number(TRAINING_LIMIT, t)} karakter`, `${number(rows.length, t)} entries · ${number(used, t)} of ${number(TRAINING_LIMIT, t)} characters`)}</p>
      <div role="progressbar" aria-label={t('Kapasitas materi', 'Material capacity')} aria-valuemin={0} aria-valuemax={TRAINING_LIMIT} aria-valuenow={used} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full ${used > TRAINING_LIMIT * 0.9 ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${Math.min(100, (used / TRAINING_LIMIT) * 100)}%` }} />
      </div>
    </div>
  );
}

export function TrainingCenterPage() {
  const { settings, brand, ready } = useProject();
  const english = settings?.language === 'en';
  const t = useCallback<T>((id, en) => (english ? en : id), [english]);
  if (!ready) return null;
  if (!brand) return <Empty>{t('Buat project terlebih dahulu di halaman Project.', 'Create a project on the Projects page first.')}</Empty>;
  return <Center key={brand.id} brand={brand} t={t} />;
}

function Center({ brand, t }: { brand: Brand; t: T }) {
  const [tab, setTab] = useState<'add' | 'saved' | 'sync'>('add');
  const { rows, loaded, products } = useKnowledge(brand.id);
  const { busy, act } = useAct(t);
  const importer = useImport(brand.id);
  const conflicts = useLiveQuery(() => projectConflicts(brand.id), [brand.id]) ?? [];
  const categories = useMemo(() => [...new Set(rows.flatMap((k) => k.category ?? []))].sort(), [rows]);
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {t('AI hanya memakai materi yang disetujui di project ini, dan hanya bagian yang relevan dengan pertanyaan atau topik. Periksa fakta dan hapus data pribadi sebelum menyimpan.',
            'AI uses only the approved material of this project, and only the parts relevant to a question or topic. Check facts and remove personal data before saving.')}
        </p>
        <Capacity rows={rows} t={t} />
      </Card>
      {conflicts.length > 0 && (
        <Card role="region" aria-label={t('Harga berbeda', 'Different prices')} className="space-y-3 border-warning">
          <CardTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-warning" />{t(`Harga berbeda antar sumber (${conflicts.length})`, `Prices differ between sources (${conflicts.length})`)}</CardTitle>
          <p className="text-sm">{t('Perbaiki sumber yang salah, atau tulis Koreksi yang menyebutkan harga yang benar.', 'Fix the wrong source, or write a Correction with the right price.')}</p>
          <ul className="max-h-72 space-y-3 overflow-y-auto text-sm">
            {conflicts.map((c, i) => (
              <li key={i}>
                <p className="font-medium">{[products.find((p) => p.id === c.productId)?.name ?? t('Umum', 'General'), c.label].filter(Boolean).join(' · ')}</p>
                <ul className="list-disc pl-5">{c.prices.map((p) => <li key={p.id + p.price}><strong>{p.price}</strong>: {p.title}{p.id.startsWith('product:') ? ` (${t('data produk', 'product data')})` : ''}</li>)}</ul>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Tabs value={tab} onChange={setTab} label={t('Bagian pusat pelatihan', 'Training center sections')} items={[
        { value: 'add', label: t('Tambah materi', 'Add material') }, { value: 'saved', label: `${t('Tersimpan', 'Saved')} (${rows.length})` }, { value: 'sync', label: t('Sinkronisasi', 'Sync') },
      ]} />
      {/* Stays mounted: switching tabs must not lose a selection that is not saved yet. */}
      <div hidden={tab !== 'add'}><AddTab brand={brand} products={products} categories={categories} importer={importer} busy={busy} act={act} t={t} /></div>
      {tab === 'saved' && loaded && <Card><SavedMaterial brandId={brand.id} rows={rows} products={products} busy={busy} act={act} t={t} /></Card>}
      {tab === 'sync' && <SyncTab brandId={brand.id} products={products} importer={importer} busy={busy} act={act} t={t} />}
    </div>
  );
}
