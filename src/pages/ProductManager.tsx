import { useState, type FormEvent, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Pencil, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Dialog, Empty, Field, Input, Loading, PageHeader, Select, Switch, Table, Textarea, useConfirm, useToast } from '@/components/ui';
import { Logo, LogoField, problemText, useNewRequest, useProject } from '@/components/ProjectSwitcher';
import { locale, tr } from '@/i18n';
import {
  createProduct, deleteProduct, draftFromProject, duplicateProduct, isStale, listProducts, markVerified, PRODUCT_TYPES, setProductActive, simulateRotation, updateProduct,
  VERIFY_AFTER_DAYS, type ProductDraft,
} from '@/services/products/products';
import { db } from '@/services/storage/db';
import type { Product, ProductType } from '@/types/models';

const TYPE: Record<ProductType, [string, string]> = {
  saas: ['Aplikasi / SaaS', 'App / SaaS'], digital: ['Produk digital', 'Digital product'], physical: ['Barang fisik', 'Physical product'], service: ['Jasa', 'Service'],
  subscription: ['Langganan', 'Subscription'], membership: ['Keanggotaan', 'Membership'], consulting: ['Konsultasi', 'Consulting'], marketplace: ['Marketplace', 'Marketplace'], custom: ['Lainnya', 'Other'],
};
const typeName = (t: ProductType) => tr(...TYPE[t]);
type TextKey = { [K in keyof ProductDraft]-?: NonNullable<ProductDraft[K]> extends string ? K : never }[keyof ProductDraft];

/** Basic fields first; everything else is under "Lanjutan". `initial` prefills a new product. */
export function ProductForm({ brandId, product, initial, submitLabel, onSaved, onCancel }: {
  brandId: string; product?: Product; initial?: ProductDraft; submitLabel?: string; onSaved: (id: string) => void | Promise<void>; onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<ProductDraft>(() => product ?? initial ?? { type: 'custom', active: true, weight: 1 });
  const [weight, setWeight] = useState(String(draft.weight ?? 1));
  const [priority, setPriority] = useState(String(draft.priority ?? ''));
  const [keywords, setKeywords] = useState((draft.keywords ?? []).join(', '));
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: ProductDraft) => setDraft((d) => ({ ...d, ...patch }));
  const number = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : NaN);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { name, type, active, category, summary, description, logo, website, landingPage, signupUrl, purchaseUrl, audience, problems, benefits, features, usp, pricing, plans, trial, promo, tutorial, competitors, cta } = draft;
      const data: ProductDraft = {
        name, type: type ?? 'custom', active: active ?? true, category, summary, description, logo, website, landingPage, signupUrl, purchaseUrl, audience, problems, benefits, features,
        usp, pricing, plans, trial, promo, tutorial, competitors, cta, keywords: keywords.split(','), weight: number(weight), ...(priority.trim() ? { priority: number(priority) } : {}),
        ...(checked ? { verifiedAt: Date.now() } : {}),
      };
      if (product) await updateProduct(brandId, product.id, data);
      await onSaved(product?.id ?? (await createProduct(brandId, data)).id);
    } catch (err) {
      setError(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const input = (key: TextKey, label: string, placeholder?: string) => (
    <Field label={label}><Input value={(draft[key] as string | undefined) ?? ''} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );
  const area = (key: TextKey, label: string, hint?: ReactNode) => (
    <Field label={label} hint={hint}><Textarea value={(draft[key] as string | undefined) ?? ''} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );
  return (
    <form className="space-y-4" onSubmit={save} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr('Nama produk *', 'Product name *')}><Input data-autofocus maxLength={120} value={draft.name ?? ''} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label={tr('Jenis', 'Type')}>
          <Select value={draft.type ?? 'custom'} onChange={(e) => set({ type: e.target.value as ProductType })}>{PRODUCT_TYPES.map((x) => <option key={x} value={x}>{typeName(x)}</option>)}</Select>
        </Field>
      </div>
      {input('summary', tr('Ringkasan satu kalimat', 'One-sentence summary'))}
      {area('features', tr('Fitur', 'Features'))}
      {area('pricing', tr('Harga', 'Price'), tr('Tulis persis seperti yang dipublikasikan. Kosongkan bila AI tidak boleh menyebut harga.', 'Write it exactly as published. Leave empty if the AI must not mention a price.'))}
      {input('website', tr('Halaman produk', 'Product page'), 'https://')}
      <LogoField value={draft.logo} name={draft.name ?? ''} onChange={(logo) => set({ logo })} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        {tr('Harga dan fitur di atas sudah saya periksa hari ini', 'I checked the price and features above today')}
      </label>
      <details className="rounded-md border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">{tr('Lanjutan', 'Advanced')}</summary>
        <div className="mt-4 space-y-4">
          {area('description', tr('Deskripsi lengkap', 'Full description'))}
          {area('audience', tr('Target pengguna', 'Target users'))}
          {area('problems', tr('Masalah yang diselesaikan', 'Problems it solves'))}
          {area('benefits', tr('Manfaat', 'Benefits'))}
          {area('usp', tr('Keunggulan dibanding yang lain', 'What makes it different'))}
          <div className="grid gap-4 sm:grid-cols-2">
            {input('category', tr('Kategori', 'Category'))}
            {input('plans', tr('Paket', 'Plans'))}
            {input('trial', tr('Masa percobaan', 'Trial'))}
            {input('promo', tr('Promo yang sedang berlaku', 'Current promotion'))}
            {input('landingPage', 'Landing page', 'https://')}
            {input('signupUrl', tr('Alamat pendaftaran', 'Sign-up address'), 'https://')}
            {input('purchaseUrl', tr('Alamat pembelian', 'Purchase address'), 'https://')}
            {input('cta', tr('Ajakan bertindak', 'Call to action'))}
            {input('competitors', tr('Kompetitor', 'Competitors'))}
            <Field label={tr('Kata kunci (pisahkan dengan koma)', 'Keywords (separate with commas)')}><Input value={keywords} onChange={(e) => setKeywords(e.target.value)} /></Field>
            <Field label={tr('Prioritas (1 = utama)', 'Priority (1 = first)')}><Input inputMode="numeric" value={priority} onChange={(e) => setPriority(e.target.value)} /></Field>
            <Field label={tr('Porsi konten', 'Content share')} hint={tr('Perbandingan antarproduk, misalnya 60 : 25 : 15.', 'Relative to other products, e.g. 60 : 25 : 15.')}>
              <Input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} />
            </Field>
          </div>
          {area('tutorial', tr('Cara pakai singkat', 'Short how-to'))}
        </div>
      </details>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <Button variant="outline" onClick={onCancel}>{tr('Batal', 'Cancel')}</Button>}
        <Button type="submit" disabled={busy}>{busy ? tr('Menyimpan…', 'Saving…') : (submitLabel ?? tr('Simpan produk', 'Save product'))}</Button>
      </div>
    </form>
  );
}

function Rotation({ products }: { products: Product[] }) {
  const [total, setTotal] = useState('20');
  const n = Math.min(1000, Math.max(0, Math.floor(Number(total)) || 0));
  const rows = simulateRotation(products, n);
  return (
    <Card>
      <CardTitle>{tr('Simulasi porsi konten', 'Content share simulation')}</CardTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        {tr('Pembagian postingan bila strategi konten memakai mode berbobot. Hanya produk aktif yang dihitung.', 'How posts are divided when the content strategy uses weighted mode. Only active products count.')}
      </p>
      <Field className="mb-3 max-w-48" label={tr('Jumlah postingan', 'Number of posts')}><Input type="number" min={1} max={1000} value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
      {rows.every((r) => !r.share) ? <p role="status" className="text-sm text-warning">{tr('Semua porsi 0. Isi porsi minimal satu produk.', 'All shares are 0. Give at least one product a share.')}</p> : (
        <Table>
          <thead><tr><th>{tr('Produk', 'Product')}</th><th>{tr('Porsi', 'Share')}</th><th>{tr('Postingan', 'Posts')}</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.product.id}><td className="break-words">{r.product.name}</td><td>{(r.share * 100).toLocaleString(locale(), { maximumFractionDigits: 1 })}%</td><td>{r.count}</td></tr>)}</tbody>
        </Table>
      )}
    </Card>
  );
}

function DeleteProduct({ product, busy, onClose, onDelete }: { product: Product; busy: boolean; onClose: () => void; onDelete: (deleteKnowledge: boolean) => void }) {
  const [also, setAlso] = useState(false);
  const knowledge = useLiveQuery(() => db.knowledge.where('productId').equals(product.id).filter((k) => k.brandId === product.brandId).count(), [product.id]);
  return (
    <Dialog open onClose={onClose} title={tr(`Hapus "${product.name}"?`, `Delete "${product.name}"?`)}>
      <div className="space-y-4 text-sm">
        <p>{tr('Produk dihapus permanen. Postingan yang pernah dibuat tetap ada.', 'The product is deleted permanently. Posts made for it stay.')}</p>
        {!!knowledge && (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={also} onChange={(e) => setAlso(e.target.checked)} />
            {tr(`Hapus juga ${knowledge} knowledge khusus produk ini. Bila tidak dicentang, knowledge tetap tersimpan.`, `Also delete the ${knowledge} knowledge entries of this product. If not ticked, they stay.`)}
          </label>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" data-autofocus onClick={onClose}>{tr('Batal', 'Cancel')}</Button>
          <Button variant="destructive" disabled={busy || knowledge === undefined} onClick={() => onDelete(also)}>{tr('Hapus produk', 'Delete product')}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ProductManagerPage() {
  const { settings, project, projects } = useProject();
  const toast = useToast();
  const confirm = useConfirm();
  const products = useLiveQuery(async () => (project ? listProducts(project.id) : undefined), [project?.id]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ product?: Product; initial?: ProductDraft } | null>(null);
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);
  useNewRequest('products', () => setEditing({}));

  if (projects && !projects.length) return <Empty title={tr('Buat project terlebih dahulu', 'Create a project first')} action={<a className="font-medium text-primary hover:underline" href="#/projects">{tr('Buka Project', 'Open Projects')}</a>} />;
  if (!settings || !project || !products) return <Loading />;

  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(problemText(e), 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const term = query.trim().toLowerCase();
  const shown = products.filter((p) => [p.name, p.category, p.summary, ...(p.keywords ?? [])].join(' ').toLowerCase().includes(term));
  const active = products.filter((p) => p.active);
  const verify = async (p: Product) => {
    const ok = await confirm({
      title: tr(`Konfirmasi data "${p.name}"`, `Confirm the data of "${p.name}"`),
      description: tr(`Harga: ${p.pricing || '-'}\nFitur: ${p.features || '-'}\n\nPastikan masih sama dengan yang berlaku hari ini.`, `Price: ${p.pricing || '-'}\nFeatures: ${p.features || '-'}\n\nMake sure this is still correct today.`),
      confirmLabel: tr('Data sudah benar', 'The data is correct'),
    });
    if (ok) await act(() => markVerified(project.id, p.id), tr('Tanggal verifikasi diperbarui', 'Verified date updated'));
  };

  return (
    <div className="space-y-5">
      <PageHeader
        description={tr(`Produk milik ${project.name}. AI memakai data ini untuk konten dan jawaban pelanggan.`, `Products of ${project.name}. The AI uses this data for content and customer answers.`)}
        actions={<Button onClick={() => setEditing({})}><Plus className="h-4 w-4" /> {tr('Tambah produk', 'Add product')}</Button>}
      />
      {products.length === 0 ? (
        <Empty title={tr('Belum ada produk', 'No products yet')}
          action={<>
            <Button variant="outline" onClick={() => setEditing({ initial: draftFromProject(project) })}>{tr('Buat produk dari profil brand', 'Create a product from the brand profile')}</Button>
            <Button onClick={() => setEditing({})}>{tr('Isi manual', 'Fill in manually')}</Button>
          </>}>
          {tr('Profil brand hanya mengisi formulir. Anda memeriksa dan menyimpannya sendiri.', 'The brand profile only fills the form. You review and save it yourself.')}
        </Empty>
      ) : (
        <>
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="pl-9" type="search" aria-label={tr('Cari produk', 'Search products')} placeholder={tr('Cari produk', 'Search products')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {!shown.length && <Empty>{tr('Tidak ada produk yang cocok.', 'No matching products.')}</Empty>}
          <ul className="space-y-3">
            {shown.map((p) => (
              <li key={p.id}>
                <Card className="space-y-3">
                  <div className="flex items-start gap-3">
                    <Logo src={p.logo} name={p.name} />
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words text-base font-semibold">{p.name}</h3>
                      <p className="break-words text-sm text-muted-foreground">{p.summary || typeName(p.type)}</p>
                    </div>
                    <Switch checked={p.active} disabled={busy} label={tr(`${p.name} aktif`, `${p.name} active`)} onChange={(v) => void act(() => setProductActive(project.id, p.id, v))} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone={p.active ? 'success' : 'default'}>{p.active ? tr('Aktif', 'Active') : tr('Nonaktif', 'Inactive')}</Badge>
                    <span>{p.pricing || tr('Harga belum diisi', 'No price yet')}</span>
                    <span className="text-muted-foreground">{tr('Prioritas', 'Priority')} {p.priority} · {tr('Porsi', 'Share')} {p.weight.toLocaleString(locale())}</span>
                    {isStale(p)
                      ? <Badge tone="warning">{p.verifiedAt ? tr(`Belum diperiksa lebih dari ${VERIFY_AFTER_DAYS} hari`, `Not checked for more than ${VERIFY_AFTER_DAYS} days`) : tr('Harga dan fitur belum diverifikasi', 'Price and features not verified')}</Badge>
                      : <span className="text-muted-foreground">{tr('Diverifikasi', 'Verified')} {new Date(p.verifiedAt!).toLocaleDateString(locale())}</span>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing({ product: p })}><Pencil className="h-4 w-4" /> {tr('Ubah', 'Edit')}</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => verify(p)}><ShieldCheck className="h-4 w-4" /> {tr('Verifikasi', 'Verify')}</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => duplicateProduct(project.id, p.id), tr('Salinan dibuat dalam keadaan nonaktif', 'Copy created, inactive'))}><Copy className="h-4 w-4" /> {tr('Duplikat', 'Duplicate')}</Button>
                    <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setDeleting(p)}><Trash2 className="h-4 w-4" /> {tr('Hapus', 'Delete')}</Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {active.length > 1 && <Rotation products={active} />}
        </>
      )}
      <Dialog size="lg" open={!!editing} onClose={() => setEditing(null)} title={editing?.product ? tr('Ubah produk', 'Edit product') : tr('Produk baru', 'New product')}>
        {editing && <ProductForm brandId={project.id} product={editing.product} initial={editing.initial} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); toast(tr('Produk disimpan', 'Product saved')); }} />}
      </Dialog>
      {deleting && <DeleteProduct product={deleting} busy={busy} onClose={() => setDeleting(null)}
        onDelete={async (deleteKnowledge) => { if (await act(() => deleteProduct(project.id, deleting.id, { deleteKnowledge }), tr('Produk dihapus', 'Product deleted'))) setDeleting(null); }} />}
    </div>
  );
}
