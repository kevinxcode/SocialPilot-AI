import { useLiveQuery } from 'dexie-react-hooks';
import { buyingSignal } from '@/services/whatsapp/product';
import { Badge, Button, Card, Empty, Loading, PageHeader, Select } from '@/components/ui';
import { listProducts } from '@/services/products/products';
import { LEAD_STAGES, inbox, setLeadStage, type LeadStage } from '@/services/whatsapp/inbox';
import { stageLabels, statusOf, when, type WaContext } from './WhatsAppParts';

export function WhatsAppLeads({ ctx }: { ctx: WaContext }) {
  const { brand, t, id, go, compact } = ctx;
  const threads = useLiveQuery(() => inbox.threads.where('brandId').equals(brand.id).reverse().sortBy('at'), [brand.id]);
  const products = useLiveQuery(() => listProducts(brand.id), [brand.id]);
  const customers = useLiveQuery(() => inbox.customers.where('brandId').equals(brand.id).toArray(), [brand.id]);
  if (!threads || !products || !customers) return <Loading />;
  const stages = stageLabels(t);
  const name = new Map(products.map((p) => [p.id, p.name]));
  const needs = new Map(customers.map((c) => [c.contactKey, c.needs]));
  const signals = { buy: t('Ingin membeli atau daftar', 'Wants to buy or sign up'), trial: t('Minat uji coba', 'Trial interest'), signup: t('Tanya pendaftaran', 'Signup question'), price: t('Tanya harga', 'Pricing question') };
  return (
    <>
      <PageHeader description={t('Chat dengan jawaban penjualan otomatis masuk ke tahap Berminat. Tahap berikutnya Anda pindahkan sendiri.', 'Chats that got a sales answer move to Interested by themselves. You move them on from there.')} />
      {threads.length > 0 && <Card className="space-y-2 text-sm">
        <h3 className="font-semibold">{t('Konversi per produk', 'Conversions by product')}</h3>
        {[...new Set(threads.map(row => row.productId))].map(productId => {
          const group = threads.filter(row => row.productId === productId);
          const won = group.filter(row => row.leadStage === 'won').length;
          return <div key={productId ?? ''} className="flex flex-wrap justify-between gap-2">
            <span>{productId ? name.get(productId) ?? t('Produk dihapus', 'Removed product') : t('Tanpa produk', 'No product')}</span>
            <span>{won} / {group.length} {t('lead berhasil', 'leads won')} · {Math.round(1000 * won / group.length) / 10}%</span>
          </div>;
        })}
      </Card>}
      {!threads.length ? (
        <Empty title={t('Belum ada lead', 'No leads yet')} action={<Button onClick={() => go('inbox')}>{t('Buka kotak masuk', 'Open inbox')}</Button>} />
      ) : (
        <div className={compact ? 'space-y-3' : 'grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3'}>
          {LEAD_STAGES.map((stage) => {
            const rows = threads.filter((r) => r.leadStage === stage);
            return (
              <Card key={stage} role="region" aria-label={stages[stage]} className="space-y-3">
                <h2 className="flex items-center justify-between font-semibold">{stages[stage]}<span className="tabular-nums text-muted-foreground">{rows.length}</span></h2>
                {!rows.length && <p className="text-muted-foreground">{t('Kosong', 'Empty')}</p>}
                {rows.map((row) => {
                  const signal = !row.admin && row.consentStatus !== 'stopped' && stage !== 'won' && stage !== 'closed' &&
                    buyingSignal([...row.messages].reverse().find(m => !m.fromMe)?.text ?? '');
                  return (
                    <div key={row.key} className="space-y-2 rounded-lg border border-border p-3">
                      <strong className="block break-words">{row.contact}</strong>
                      {signal && <Badge tone="info">{signals[signal]}</Badge>}
                      <p className="text-muted-foreground">{[row.productId && name.get(row.productId), needs.get(row.contactId), row.admin && statusOf(row, t).label, when(row.at, id)].filter(Boolean).join(' · ')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Select className="w-auto min-w-0 flex-1" aria-label={t(`Tahap ${row.contact}`, `Stage of ${row.contact}`)} value={row.leadStage}
                          onChange={(e) => void setLeadStage(row.key, e.target.value as LeadStage)}>
                          {LEAD_STAGES.map((s) => <option key={s} value={s}>{stages[s]}</option>)}
                        </Select>
                        <Button variant="outline" onClick={() => go('inbox', row.conversationId)}>{t('Buka chat', 'Open chat')}</Button>
                      </div>
                    </div>
                  );
                })}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
