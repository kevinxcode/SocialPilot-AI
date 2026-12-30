import { useEffect, useState } from 'react';
import { Button, Card, Input, Select, useToast } from '@/components/ui';
import { tr } from '@/i18n';
import type { Post } from '@/types/models';

type Outcome = { visits: string; conversions: string };
const blank = { visits: '', conversions: '' };
export function rate({ visits, conversions }: Outcome) {
  const n = Number(visits), k = Number(conversions);
  if (!visits || !conversions || !Number.isSafeInteger(n) || !Number.isSafeInteger(k) || n <= 0 || k < 0 || k > n) return null;
  return 100 * k / n;
}

export function Experiment({ brandId, posts }: { brandId: string; posts: Post[] }) {
  const key = 'experiment:' + brandId;
  const [ids, setIds] = useState(['', '']);
  const [values, setValues] = useState<Record<string, Outcome>>({});
  const [ready, setReady] = useState(false);
  const toast = useToast();
  useEffect(() => {
    void chrome.storage.local.get(key).then(data => {
      setIds(data[key]?.ids ?? ['', '']);
      setValues(data[key]?.values ?? {});
      setReady(true);
    });
  }, [key]);
  const a = posts.find(p => p.id === ids[0]);
  const peers = posts.filter(p => a && p.id !== a.id && p.platform === a.platform && p.productId === a.productId && p.accountId === a.accountId && p.groupId === a.groupId);
  const b = peers.find(p => p.id === ids[1]);
  const rates = ids.map(id => rate(values[id] ?? blank));
  const diff = a && b && rates[0] !== null && rates[1] !== null ? rates[1] - rates[0] : null;
  async function save() {
    if (!a || !b || diff === null) return;
    try {
      const saved = (await chrome.storage.local.get(key))[key]?.values ?? {};
      await chrome.storage.local.set({ [key]: { ids, values: { ...saved, [a.id]: values[a.id], [b.id]: values[b.id] } } });
      toast(tr('Hasil A/B disimpan', 'A/B results saved'));
    } catch { toast(tr('Gagal menyimpan hasil', 'Could not save results')); }
  }
  return <Card><details>
    <summary className="cursor-pointer font-semibold">{tr('Bandingkan konversi A/B', 'Compare A/B conversions')}</summary>
    <p className="my-3 text-sm text-muted-foreground">{tr('Pilih dua versi postingan pada periode ini dengan produk, akun, dan tujuan yang sama. Masukkan kunjungan dan pembelian dari tautan unik masing-masing. Perbandingan ini tidak membuktikan sebab akibat.', 'Choose two versions within this period for the same product, account and destination. Enter visits and purchases from each unique link. This comparison does not establish causation.')}</p>
    <div className="grid gap-3 md:grid-cols-2">
      {[a,b].map((p,i) => {
        const options = i ? peers : posts;
        const value = p ? values[p.id] ?? blank : blank;
        return <fieldset className="min-w-0 space-y-2 rounded-lg border border-border p-3 text-sm" key={i}>
          <legend className="px-1 font-semibold">{i ? 'B' : 'A'}</legend>
          <Select aria-label={i ? 'B' : 'A'} disabled={!ready || !options.length} value={p?.id ?? ''} onChange={e => setIds(i ? [ids[0], e.target.value] : [e.target.value, ''])}>
            <option value="">{options.length ? tr('Pilih postingan', 'Choose a post') : tr('Belum ada postingan yang cocok', 'No matching post yet')}</option>
            {options.map(row => <option key={row.id} value={row.id}>{row.platform} · {row.text.slice(0, 75)}</option>)}
          </Select>
          {p && <>
            <p className="break-words">{p.text.slice(0, 180)}</p>
            <div className="grid grid-cols-2 gap-2">{(['visits','conversions'] as const).map(field =>
              <label key={field}>{field === 'visits' ? tr('Kunjungan', 'Visits') : tr('Pembelian', 'Purchases')}
                <Input type="number" min={field === 'visits' ? 1 : 0} value={value[field]} onChange={e => setValues({ ...values, [p.id]: { ...value, [field]: e.target.value } })} />
              </label>)}</div>
            <p>{tr('Interaksi', 'Interactions')} {p.engagement ?? '—'} · {tr('Konversi', 'Conversion')} {rates[i] === null ? '—' : rates[i].toFixed(1) + '%'}</p>
          </>}
        </fieldset>;
      })}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
      <Button disabled={diff === null} onClick={save}>{tr('Simpan hasil A/B', 'Save A/B results')}</Button>
      {diff !== null ? tr(`Selisih B terhadap A sebesar ${diff.toFixed(1)} poin persentase`, `B minus A is ${diff.toFixed(1)} percentage points`) :
        b && tr('Kunjungan minimal 1. Pembelian antara 0 dan jumlah kunjungan.', 'At least one visit. Purchases must be between zero and total visits.')}
    </div>
  </details></Card>;
}
