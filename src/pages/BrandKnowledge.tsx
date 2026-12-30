import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Field, Input, Loading, Select, Textarea, useConfirm, useToast } from '@/components/ui';
import { problemText, useProject } from '@/components/ProjectSwitcher';
import { tr } from '@/i18n';
import { statusOf } from '@/services/knowledge/rows';
import { approveKnowledge, deleteKnowledge, filterKnowledge } from '@/services/knowledge/store';
import { listProducts } from '@/services/products/products';
import { updateProject, type ProjectInput } from '@/services/projects/projects';
import { db } from '@/services/storage/db';
import type { Brand } from '@/types/models';

type Key = 'name' | 'website' | 'affiliateUrl' | 'industry' | 'description' | 'products' | 'features' | 'pricing' | 'audience' | 'voice' | 'strategy' | 'cta' | 'prohibitedClaims';
const FIELDS: { key: Key; id: string; en: string; long?: boolean }[] = [
  { key: 'name', id: 'Nama brand', en: 'Brand name' },
  { key: 'website', id: 'Alamat website', en: 'Website URL' },
  { key: 'affiliateUrl', id: 'Alamat pendaftaran / afiliasi', en: 'Affiliate / sign-up URL' },
  { key: 'industry', id: 'Bidang usaha', en: 'Industry' },
  { key: 'description', id: 'Deskripsi brand', en: 'Brand description', long: true },
  { key: 'products', id: 'Informasi produk', en: 'Product information', long: true },
  { key: 'features', id: 'Fitur', en: 'Features', long: true },
  { key: 'pricing', id: 'Harga (kosongkan bila harga tidak boleh disebut)', en: 'Pricing (leave empty if prices must never be mentioned)', long: true },
  { key: 'audience', id: 'Target pelanggan', en: 'Target audience', long: true },
  { key: 'voice', id: 'Gaya bicara brand', en: 'Brand voice', long: true },
  { key: 'strategy', id: 'Strategi pemasaran', en: 'Marketing strategy', long: true },
  { key: 'cta', id: 'Ajakan bertindak', en: 'Call to action', long: true },
  { key: 'prohibitedClaims', id: 'Klaim yang dilarang', en: 'Prohibited claims', long: true },
];
const profileOf = (b: Brand) => Object.fromEntries(FIELDS.map((f) => [f.key, b[f.key] ?? ''])) as Record<Key, string>;
const PAGE = 30;

export function BrandKnowledgePage() {
  const { projects, project } = useProject();
  if (projects && !projects.length) return <Empty title={tr('Buat project terlebih dahulu', 'Create a project first')} action={<a className="font-medium text-primary hover:underline" href="#/projects">{tr('Buka Project', 'Open Projects')}</a>} />;
  return project ? (
    <div className="space-y-4">
      <Profile key={project.id} project={project} />
      <Knowledge key={`k:${project.id}`} brandId={project.id} />
    </div>
  ) : <Loading />;
}

function Profile({ project }: { project: Brand }) {
  const toast = useToast();
  const [draft, setDraft] = useState(() => profileOf(project));
  const [saved, setSaved] = useState(() => profileOf(project));
  const [error, setError] = useState('');
  const dirty = FIELDS.some((f) => draft[f.key] !== saved[f.key]);
  useEffect(() => {
    // Changed elsewhere (sync, project form): show it, but never over text that is being edited.
    const next = profileOf(project);
    setSaved(next);
    if (!dirty) setDraft(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  const save = async () => {
    setError('');
    try {
      const patch: ProjectInput = Object.fromEntries(FIELDS.filter((f) => draft[f.key] !== saved[f.key]).map((f) => [f.key, draft[f.key]]));
      await updateProject(project.id, patch);
      const stored = await db.brands.get(project.id);
      if (stored) {
        setSaved(profileOf(stored));
        setDraft(profileOf(stored));
      }
      toast(tr('Profil brand disimpan', 'Brand saved'));
    } catch (e) {
      setError(problemText(e));
    }
  };
  return (
    <Card>
      <CardTitle>{tr('Profil brand', 'Brand profile')}</CardTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        {tr('AI hanya memakai fakta di sini. Angka, harga, dan persentase yang tidak tertulis akan ditolak oleh pemeriksaan klaim.',
          'AI uses only these facts. Numbers, prices and percentages that are not written here will be rejected by the claim check.')}{' '}
        <a className="font-medium text-primary hover:underline" href="#/projects">{tr('Kelola project', 'Manage projects')}</a>
      </p>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        <div className="grid gap-3 md:grid-cols-2">
          {FIELDS.map((f) => {
            const props = { value: draft[f.key], onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [f.key]: e.target.value }) };
            return <Field key={f.key} className={f.long ? 'md:col-span-2' : undefined} label={tr(f.id, f.en)}>{f.long ? <Textarea rows={2} {...props} /> : <Input {...props} />}</Field>;
          })}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!dirty}>{tr('Simpan profil', 'Save brand')}</Button>
          {dirty && <span role="status" className="text-sm text-muted-foreground">{tr('Ada perubahan yang belum disimpan', 'Unsaved changes')}</span>}
        </div>
      </form>
    </Card>
  );
}

function Knowledge({ brandId }: { brandId: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const rows = useLiveQuery(() => db.knowledge.where('brandId').equals(brandId).toArray(), [brandId]);
  const products = useLiveQuery(() => listProducts(brandId), [brandId]) ?? [];
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [productId, setProductId] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  if (!rows) return <Loading />;
  const shown = filterKnowledge(rows, { text: query }).sort((a, b) => b.createdAt - a.createdAt);

  const add = async () => {
    try {
      const r = await approveKnowledge(brandId, [{ title, content }], { productId: productId || undefined });
      if (!r.saved) return toast(tr('Materi yang sama sudah ada', 'This text is already saved'), 'err');
      setTitle('');
      setContent('');
      toast(tr('Knowledge ditambahkan', 'Knowledge added'));
    } catch (e) {
      const code = (e as Error).message;
      toast(code === 'capacity' ? tr('Kapasitas knowledge project ini penuh', 'The knowledge of this project is full') : code === 'entry-capacity' ? tr('Teks terlalu panjang. Bagi menjadi beberapa materi', 'Text too long. Split it into several entries') : problemText(e), 'err');
    }
  };
  const remove = async (id: string, name: string) => {
    if (!(await confirm({ title: tr(`Hapus "${name}"?`, `Delete "${name}"?`), description: tr('AI tidak lagi memakai materi ini. Tindakan ini permanen.', 'The AI stops using this entry. This is permanent.'), confirmLabel: tr('Hapus', 'Delete'), destructive: true }))) return;
    await deleteKnowledge(brandId, [id]).catch((e) => toast(problemText(e), 'err'));
  };
  return (
    <Card>
      <CardTitle className="flex flex-wrap items-center gap-2">{tr('Materi knowledge', 'Knowledge entries')} <Badge>{rows.length}</Badge></CardTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        {tr('Impor website atau dokumen, dan ubah materi, di', 'Import a website or document, and edit entries, in the')}{' '}
        <a className="font-medium text-primary hover:underline" href="#/training">{tr('Pusat Pelatihan', 'Training Center')}</a>.
      </p>
      <form className="mb-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={tr('Judul', 'Title')}><Input maxLength={180} value={title} placeholder={tr('Contoh: Dukungan multi-cabang', 'e.g. FAQ: multi-outlet')} onChange={(e) => setTitle(e.target.value)} /></Field>
          {products.length > 0 && (
            <Field label={tr('Berlaku untuk', 'Applies to')}>
              <Select value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">{tr('Seluruh project', 'Whole project')}</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
        <Field label={tr('Fakta atau catatan', 'Fact or note')}><Textarea rows={2} value={content} onChange={(e) => setContent(e.target.value)} /></Field>
        <Button type="submit" disabled={!title.trim() || !content.trim()}>{tr('Tambah', 'Add')}</Button>
      </form>
      {rows.length === 0 ? <Empty>{tr('Belum ada materi. Tambahkan fakta pertama atau impor website Anda.', 'No entries yet. Add a first fact or import your website.')}</Empty> : (
        <>
          <Input type="search" className="mb-2" aria-label={tr('Cari knowledge', 'Search knowledge')} placeholder={tr('Cari knowledge', 'Search knowledge')} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} />
          {!shown.length && <p className="py-3 text-sm text-muted-foreground">{tr('Tidak ada yang cocok.', 'No matches.')}</p>}
          <ul className="divide-y divide-border">
            {shown.slice(0, limit).map((k) => (
              <li key={k.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className="break-words font-medium">
                    {k.title}{' '}
                    {statusOf(k) !== 'approved' && <Badge tone="warning">{statusOf(k) === 'pending' ? tr('Menunggu persetujuan', 'Pending approval') : tr('Ditolak', 'Rejected')}</Badge>}{' '}
                    {k.productId && <Badge tone="info">{products.find((p) => p.id === k.productId)?.name ?? tr('Produk terhapus', 'Deleted product')}</Badge>}
                  </div>
                  <div className="whitespace-pre-wrap break-words text-muted-foreground">{k.content}</div>
                </div>
                <Button variant="ghost" size="icon" aria-label={tr(`Hapus ${k.title}`, `Delete ${k.title}`)} onClick={() => remove(k.id, k.title)}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
          {shown.length > limit && <Button variant="outline" className="mt-3" onClick={() => setLimit(limit + PAGE)}>{tr(`Tampilkan lagi (${shown.length - limit})`, `Show more (${shown.length - limit})`)}</Button>}
        </>
      )}
    </Card>
  );
}

export async function getActiveBrandId(activeBrandId?: string): Promise<string | undefined> {
  if (activeBrandId && (await db.brands.get(activeBrandId))) return activeBrandId;
  return (await db.brands.orderBy('name').first())?.id;
}
