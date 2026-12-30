import { useCallback, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Globe, Upload } from 'lucide-react';
import { Button, Card, CardTitle, useToast } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { parseUrls } from '@/services/knowledge/website';
import { db } from '@/services/storage/db';
import { approveLessons, importWebsite, readLessons, type Lesson } from '@/services/whatsapp/training';
import { Capacity, EntryForm, LessonPicker, SavedMaterial, useAct, useKnowledge, type T } from './TrainingCenter';

/** Short version of the training center for the WhatsApp page. Everything is saved to the project level. */
export function WhatsAppTraining({ brandId }: { brandId: string }) {
  return brandId ? <Training key={brandId} brandId={brandId} /> : null;
}

function Training({ brandId }: { brandId: string }) {
  const { settings } = useSettings();
  const english = settings?.language === 'en';
  const t = useCallback<T>((id, en) => (english ? en : id), [english]);
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const { rows, products } = useKnowledge(brandId);
  const website = parseUrls(useLiveQuery(() => db.brands.get(brandId), [brandId])?.website ?? '').urls[0];
  const { busy, act } = useAct(t);
  const [preview, setPreview] = useState<Lesson[]>([]);
  const load = (source: () => Promise<Lesson[]>) => act(async () => {
    const items = await source();
    if (!items.length) return toast(t('Teks tidak ditemukan. PDF hasil pindai memerlukan OCR.', 'No text found. Scanned PDFs require OCR.'), 'err');
    setPreview(items);
  });
  const save = async (items: Lesson[]) => {
    const n = await approveLessons(brandId, items);
    toast(n ? t(`${n} materi disimpan.`, `${n} entries saved.`) : t('Materi sudah ada.', 'Already saved.'));
  };
  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <CardTitle className="flex items-center gap-2"><BookOpen className="h-5 w-5 text-primary" />{t('Pusat pelatihan', 'Training center')}</CardTitle>
      <p className="text-sm text-muted-foreground">
        {t('Balasan WhatsApp dan konten memakai materi yang disetujui, hanya bagian yang relevan. Periksa fakta dan hapus data pribadi sebelum menyimpan. Untuk banyak halaman, produk, atau sinkronisasi, buka menu Pusat Pelatihan.',
          'WhatsApp replies and content use approved material, only the relevant parts. Check facts and remove personal data before saving. For many pages, products or sync, open the Training Center menu.')}
      </p>
      <Capacity rows={rows} t={t} />
      <div className="flex flex-wrap gap-2">
        {website && <Button disabled={busy || !!preview.length} onClick={() => load(() => importWebsite(website))}>
          <Globe className="h-4 w-4" />{t('Impor', 'Import')} {new URL(website).hostname.replace(/^www\./, '')}
        </Button>}
        <Button variant="outline" disabled={busy || !!preview.length} onClick={() => file.current?.click()}>
          <Upload className="h-4 w-4" />{t('Pilih dokumen', 'Choose document')}
        </Button>
        <input ref={file} type="file" hidden accept=".pdf,.txt,.md" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void load(() => readLessons(f));
        }} />
      </div>
      <p className="text-[13px] text-muted-foreground">PDF ≤ 10 MB · ≤ 100 {t('halaman', 'pages')} · TXT / MD ≤ 250 KB</p>
      {busy && <p role="status">{t('Memproses…', 'Processing…')}</p>}
      {preview.length > 0 && <LessonPicker lessons={preview} busy={busy} t={t} onCancel={() => setPreview([])}
        onSave={(chosen) => act(async () => { await save(chosen); setPreview([]); })} />}
      <div className="border-t border-border pt-4">
        <EntryForm busy={busy} t={t} onSave={(lesson, done) => act(async () => { await save([lesson]); done(); })} />
      </div>
      <details className="border-t border-border pt-4 text-sm">
        <summary className="cursor-pointer font-semibold">{t('Materi tersimpan', 'Saved material')} ({rows.length})</summary>
        <div className="mt-3"><SavedMaterial brandId={brandId} rows={rows} products={products} busy={busy} act={act} t={t} /></div>
      </details>
    </Card>
  );
}
