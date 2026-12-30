import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { MessageCircle, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Select, Textarea, useConfirm, useToast } from '@/components/ui';
import { deleteCustomer, inbox, newCustomer, saveCustomer, type Customer } from '@/services/whatsapp/inbox';
import { statusOf, when, type WaContext } from './WhatsAppParts';

const list = (value: FormDataEntryValue | null) => [...new Set(String(value ?? '').split(',').map((s) => s.trim().slice(0, 60)).filter(Boolean))].slice(0, 10);

export function WhatsAppCustomers({ ctx }: { ctx: WaContext }) {
  const { brand, t, id, go } = ctx;
  const confirm = useConfirm();
  const toast = useToast();
  const [query, search] = useState('');
  const [open, setOpen] = useState('');
  const data = useLiveQuery(async () => {
    const [threads, customers] = await Promise.all([inbox.threads.where('brandId').equals(brand.id).toArray(), inbox.customers.where('brandId').equals(brand.id).toArray()]);
    const known = new Map(customers.map((c) => [c.contactKey, c]));
    // A chat that was only read has no record yet; it is listed so its data can be filled in or deleted.
    for (const th of threads) if (!known.has(th.contactId)) known.set(th.contactId, { ...newCustomer(brand.id, th.contactId, th.contact), updatedAt: th.at });
    const byContact = new Map(threads.map((th) => [th.contactId, th]));
    return [...known.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((c) => ({ c, thread: byContact.get(c.contactKey) }));
  }, [brand.id]);
  if (!data) return <Loading />;
  const term = query.trim().toLowerCase();
  const rows = data.filter(({ c }) => `${c.contact} ${c.nickname} ${c.needs}`.toLowerCase().includes(term));
  const status = { prospect: t('Calon pelanggan', 'Prospect'), customer: t('Pelanggan', 'Customer'), inactive: t('Tidak aktif', 'Inactive') };

  async function save(c: Customer, form: FormData) {
    const outlets = Number(form.get('outlets'));
    await saveCustomer({
      ...c, nickname: String(form.get('nickname') ?? '').trim(), needs: String(form.get('needs') ?? '').trim(),
      outlets: outlets > 0 ? Math.round(outlets) : undefined, productInterest: list(form.get('products')), questions: list(form.get('questions')),
      status: form.get('status') as Customer['status'], adminNote: String(form.get('note') ?? '').trim(),
    });
    toast(t('Data pelanggan disimpan', 'Customer data saved'));
  }
  async function remove(c: Customer) {
    if (!(await confirm({
      title: t(`Hapus data ${c.contact}?`, `Delete the data of ${c.contact}?`), destructive: true, confirmLabel: t('Hapus data pelanggan', 'Delete customer data'),
      description: t(`Riwayat chat, catatan, dan ingatan AI tentang pelanggan ini di project ${brand.name} dihapus dari perangkat ini dan tidak dapat dikembalikan. Chat di WhatsApp tidak berubah.`,
        `Chat history, notes and AI memory of this customer in project ${brand.name} are deleted from this device and cannot be restored. The chat in WhatsApp stays.`),
    }))) return;
    await deleteCustomer(brand.id, c.contactKey);
    setOpen('');
    toast(t('Data pelanggan dihapus', 'Customer data deleted'));
  }

  return (
    <>
      <PageHeader description={t(`Hal yang diingat AI tentang pelanggan project ${brand.name}. Kode OTP, PIN, kata sandi, dan data pembayaran tidak disimpan di sini. Data hanya ada di perangkat ini.`,
        `What the AI remembers about customers of project ${brand.name}. OTP codes, PINs, passwords and payment data are not stored here. It stays on this device.`)} />
      {!data.length ? (
        <Empty title={t('Belum ada pelanggan', 'No customers yet')} action={<Button onClick={() => go('inbox')}>{t('Buka kotak masuk', 'Open inbox')}</Button>}>
          {t('Pelanggan muncul setelah Anda membaca chat mereka.', 'Customers appear after you read their chat.')}
        </Empty>
      ) : <Input aria-label={t('Cari pelanggan', 'Search customers')} placeholder={t('Cari nama atau kebutuhan', 'Search name or need')} value={query} onChange={(e) => search(e.target.value)} />}
      {data.length > 0 && !rows.length && <p className="text-muted-foreground">{t('Tidak ada pelanggan yang cocok.', 'No matching customers.')}</p>}
      {rows.map(({ c, thread }) => (
        <Card key={c.contactKey} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-48">
              <h2 className="font-semibold">{c.nickname ? `${c.nickname} · ${c.contact}` : c.contact}</h2>
              <p className="text-muted-foreground">{[status[c.status], c.outlets && t(`${c.outlets} outlet`, `${c.outlets} outlets`), ...c.productInterest, when(c.updatedAt, id)].filter(Boolean).join(' · ')}</p>
              {c.needs && <p>{c.needs}</p>}
              {thread?.admin && <Badge tone="warning">{statusOf(thread, t).label}</Badge>}
            </div>
            <div className="flex flex-wrap gap-2">
              {thread && <Button variant="outline" onClick={() => go('inbox', thread.conversationId)}><MessageCircle className="h-4 w-4" aria-hidden />{t('Buka chat', 'Open chat')}</Button>}
              <Button variant="outline" aria-expanded={open === c.contactKey} onClick={() => setOpen(open === c.contactKey ? '' : c.contactKey)}>{open === c.contactKey ? t('Tutup', 'Close') : t('Ubah data', 'Edit data')}</Button>
            </div>
          </div>
          {open === c.contactKey && (
            <form key={c.updatedAt} className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(c, new FormData(e.currentTarget)); }}>
              <Field label={t('Nama panggilan', 'Nickname')}><Input name="nickname" maxLength={60} defaultValue={c.nickname} /></Field>
              <Field label={t('Jumlah outlet', 'Number of outlets')}><Input name="outlets" type="number" min={1} max={999} defaultValue={c.outlets ?? ''} /></Field>
              <Field label={t('Kebutuhan', 'Needs')} className="sm:col-span-2"><Input name="needs" maxLength={200} defaultValue={c.needs} /></Field>
              <Field label={t('Minat produk', 'Product interest')} hint={t('Pisahkan dengan koma', 'Separate with commas')}><Input name="products" defaultValue={c.productInterest.join(', ')} /></Field>
              <Field label={t('Pernah bertanya tentang', 'Asked about')} hint={t('Topik singkat, pisahkan dengan koma', 'Short topics, separate with commas')}><Input name="questions" defaultValue={c.questions.join(', ')} /></Field>
              <Field label="Status"><Select name="status" defaultValue={c.status}>{Object.entries(status).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
              <Field label={t('Catatan admin', 'Admin note')} hint={t('Tidak pernah dikirim ke AI', 'Never sent to AI')} className="sm:col-span-2"><Textarea name="note" maxLength={1000} defaultValue={c.adminNote} /></Field>
              <div className="flex flex-wrap justify-between gap-2 sm:col-span-2">
                <Button type="submit">{t('Simpan', 'Save')}</Button>
                <Button variant="ghost" className="text-destructive" onClick={() => void remove(c)}><Trash2 className="h-4 w-4" aria-hidden />{t('Hapus data pelanggan', 'Delete customer data')}</Button>
              </div>
            </form>
          )}
        </Card>
      ))}
    </>
  );
}
