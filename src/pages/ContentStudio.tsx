import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Loader2, RefreshCw, Save, Sparkles, Square } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Input, Select, Textarea, useToast } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { db } from '@/services/storage/db';
import { generateVariations, transform } from '@/services/content/generate';
import { CATEGORIES, categoryOf, CONTENT_TYPES, isSelling, type StudioInput, type TransformAction } from '@/services/content/prompts';
import { clearPrefill, readPrefill } from '@/services/content/prefill';
import { listProducts } from '@/services/products/products';
import { ownedBy } from '@/services/projects/scope';
import { markTopicUsed } from '@/services/research/select';
import { validatePost, visibleLength, LIMITS } from '@/services/content/validate';
import type { Variation } from '@/services/content/parse';
import { createDraft } from '@/services/publishing/posts';
import type { GenerateResult } from '@/services/ai/AIRouter';
import type { Brand, ContentCategory, Language, Platform, Settings } from '@/types/models';
import { getActiveBrandId } from './BrandKnowledge';
import { PostActions, type PostActionsProps } from './PostActions';
import { groupInstructions } from '@/services/content/groupPrompt';
import { LabeledField as Field } from './StudioFields';

type T = (id: string, en: string) => string;
const useText = (): T => {
  const en = useSettings().settings?.language === 'en';
  return (id, e) => (en ? e : id);
};

const TRANSFORMS: { id: TransformAction; id_: string; en: string }[] = [
  { id: 'rewrite', id_: 'Tulis ulang', en: 'Rewrite' },
  { id: 'shorten', id_: 'Persingkat', en: 'Shorten' },
  { id: 'expand', id_: 'Perpanjang', en: 'Expand' },
  { id: 'hook', id_: 'Perkuat pembuka', en: 'Improve hook' },
  { id: 'tone', id_: 'Ubah nada', en: 'Change tone' },
  { id: 'hashtags', id_: 'Hashtag', en: 'Hashtags' },
];

export function VariationCard(props: {
  v: Variation;
  brandId: string;
  productId?: string;
  language: Language;
  tone: string;
  meta?: GenerateResult;
  onChange: (caption: string) => void;
  actions?: (p: Omit<PostActionsProps, 'onDone'>) => React.ReactNode;
}) {
  const { v, brandId, productId } = props;
  const t = useText();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    validatePost(v.caption, v.platform, brandId, productId).then((r) => alive && setErrors(r.errors));
    return () => {
      alive = false;
    };
  }, [v.caption, v.platform, brandId, productId]);
  const len = visibleLength(v.caption);

  const run = async (a: TransformAction) => {
    setBusy(a);
    try {
      props.onChange(await transform(v.caption, a, { brandId, productId, platform: v.platform, language: props.language, tone: props.tone }));
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{v.title || t('Tanpa judul', 'Untitled')}</div>
          <div className="break-all text-[13px] text-muted-foreground">
            {t('Saran waktu', 'Suggested time')}: {v.suggestedTime || '—'} {props.meta && `· ${props.meta.providerId}/${props.meta.modelId}`}
          </div>
        </div>
        <Badge tone={len > LIMITS[v.platform] ? 'danger' : 'default'}>
          {len}
          {v.platform === 'threads' ? '/500' : ''}
        </Badge>
      </div>
      <Textarea rows={8} value={v.caption} onChange={(e) => props.onChange(e.target.value)} aria-label={t('Teks postingan', 'Caption')} />
      {errors.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[13px] text-red-600 dark:text-red-400">
          {errors.map((e) => (
            <li key={e}>⚠ {e}</li>
          ))}
        </ul>
      )}
      {v.imagePrompt && (
        <details className="mt-2 text-[13px] text-muted-foreground">
          <summary className="cursor-pointer">{t('Prompt gambar', 'Image prompt')}</summary>
          <p className="mt-1">{v.imagePrompt}</p>
        </details>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {TRANSFORMS.map((x) => (
          <Button key={x.id} size="sm" variant="outline" className="text-[13px]" disabled={!!busy} onClick={() => run(x.id)}>
            {busy === x.id && <Loader2 className="h-3 w-3 animate-spin" />}
            {t(x.id_, x.en)}
          </Button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          className="text-[13px]"
          onClick={async () => {
            await navigator.clipboard.writeText(v.caption);
            toast(t('Disalin', 'Copied'));
          }}
        >
          <Copy className="h-3.5 w-3.5" /> {t('Salin', 'Copy')}
        </Button>
        {props.actions?.({ text: v.caption, platform: v.platform, brandId, title: v.title, disabled: errors.length > 0 })}
      </div>
    </Card>
  );
}

export function ContentStudioPage() {
  const { settings } = useSettings();
  const brand = useLiveQuery(async () => {
    if (!settings) return undefined;
    const id = await getActiveBrandId(settings.activeBrandId);
    return (id ? await db.brands.get(id) : undefined) ?? null;
  }, [settings?.activeBrandId, !!settings]);
  if (!settings || brand === undefined) return <p role="status" className="text-sm">…</p>;
  if (!brand) return <Empty>{settings.language === 'en' ? 'Create a project first.' : 'Buat project terlebih dahulu.'}</Empty>;
  return <Studio key={brand.id} brand={brand} settings={settings} />;
}

function Studio({ brand, settings }: { brand: Brand; settings: Settings }) {
  const brandId = brand.id;
  const t = useText();
  const toast = useToast();
  // A topic sent from the Research Center, only for the project it belongs to.
  const [prefill] = useState(() => {
    const p = readPrefill();
    return p?.brandId === brandId ? p : undefined;
  });
  useEffect(clearPrefill, []);
  const [input, setInput] = useState<Omit<StudioInput, 'brandId'> & { category: ContentCategory }>({
    topic: prefill?.topic ?? '',
    objective: '',
    audience: prefill?.audience || brand.audience,
    language: settings.autopilot.language,
    platform: 'threads',
    contentType: 'educational',
    category: prefill?.category ?? 'education',
    productId: prefill?.productId,
    tone: '',
    cta: '',
    hashtags: '',
    website: '',
  });
  const products = useLiveQuery(() => listProducts(brandId, { activeOnly: true }), [brandId]);
  const productId = products?.some((p) => p.id === input.productId) ? input.productId : undefined;
  const selling = isSelling(input.category);
  const [variations, setVariations] = useState<Variation[]>([]);
  const groups = useLiveQuery(() => db.groups.filter(ownedBy(brandId, settings.homeProjectId)).toArray(), [brandId, settings.homeProjectId]) ?? [];
  const [groupId, setGroupId] = useState('');
  const group = groups.find((g) => g.id === groupId);
  const [meta, setMeta] = useState<GenerateResult | undefined>();
  const [loading, setLoading] = useState(false);
  const [streamed, setStreamed] = useState('');
  const abortRef = useRef<AbortController | null>(null);


  const set = <K extends keyof typeof input>(k: K, v: (typeof input)[K]) => setInput((i) => ({ ...i, [k]: v }));

  /** The research topic counts as used once something was made from it. */
  const used = async () => {
    if (prefill?.topicId && input.topic === prefill.topic) await markTopicUsed(prefill.topicId);
  };

  const generate = async () => {
    if (input.platform === 'fbgroup' && !group) return toast(t('Pilih Grup Facebook dahulu', 'Choose a Facebook Group first'), 'err');
    abortRef.current = new AbortController();
    setLoading(true);
    setStreamed('');
    try {
      const out = await generateVariations({
        ...input,
        brandId,
        productId,
        cta: input.cta || (selling ? brand.cta : ''),
        website: input.website || (selling ? brand.website : ''),
        extra: group ? groupInstructions(group) : undefined,
      }, 3, {
        signal: abortRef.current.signal,
        onToken: (x) => setStreamed((s) => (s + x).slice(-400)),
      });
      setVariations(out);
      setMeta(out.meta);
    } catch (e) {
      if (!abortRef.current.signal.aborted) toast((e as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <Card className="h-fit space-y-3">
        <CardTitle>Brief</CardTitle>
        <p className="text-sm text-muted-foreground">{t('Project', 'Project')}: <span className="font-medium text-foreground">{brand.name}</span></p>
        <Field label={t('Topik', 'Topic')}>
          <Textarea rows={2} value={input.topic} onChange={(e) => set('topic', e.target.value)} placeholder={t('mis. pesanan tertukar di jam ramai', 'e.g. mixed-up orders at busy hours')} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Platform">
            <Select value={input.platform} onChange={(e) => set('platform', e.target.value as Platform)}>
              <option value="threads">Threads</option>
              <option value="facebook">Facebook Page</option>
              <option value="fbgroup">Facebook Group</option>
              <option value="instagram">Instagram</option>
            </Select>
          </Field>
          <Field label={t('Bahasa', 'Language')}>
            <Select value={input.language} onChange={(e) => set('language', e.target.value as Language)}>
              <option value="id">Indonesia</option>
              <option value="en">English</option>
            </Select>
          </Field>
        </div>
        {input.platform === 'fbgroup' && (
          <Field label={t('Grup', 'Group')}>
            <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">{t('Pilih grup', 'Choose a group')}</option>
              {groups.filter((g) => g.enabled).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
            {!groups.length && <span className="mt-1 block text-[13px] text-amber-700 dark:text-amber-400">{t('Tambahkan grup di Grup Facebook dahulu.', 'Add groups in Facebook Groups first.')}</span>}
          </Field>
        )}
        <Field label={t('Produk', 'Product')} hint={products?.length === 0 ? t('Belum ada produk aktif di project ini.', 'This project has no active product yet.') : undefined}>
          <Select value={productId ?? ''} onChange={(e) => set('productId', e.target.value || undefined)}>
            <option value="">{t('Tidak khusus produk tertentu', 'No specific product')}</option>
            {products?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label={t('Jenis konten', 'Content type')}>
          <Select value={input.contentType} onChange={(e) => setInput((i) => ({ ...i, contentType: e.target.value, category: categoryOf(e.target.value) }))}>
            {CONTENT_TYPES.map((c) => (
              <option key={c.id} value={c.id}>
                {t(c.id_, c.en)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Tujuan tulisan', 'Purpose')} hint={selling ? t('Boleh menyebut produk dan satu ajakan.', 'May mention the product and one call to action.') : t('Membantu dulu: tanpa menyebut merek atau ajakan membeli, kecuali ajakan diisi di bawah.', 'Helpful first: no brand mention or call to buy, unless you fill in a call to action below.')}>
          <Select value={input.category} onChange={(e) => set('category', e.target.value as ContentCategory)}>
            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{t(c.id_, c.en)}</option>)}
          </Select>
        </Field>
        <Field label={t('Target hasil', 'Objective')}>
          <Input value={input.objective} onChange={(e) => set('objective', e.target.value)} placeholder={t('mis. diskusi, pendaftar baru', 'e.g. discussion, sign-ups')} />
        </Field>
        <Field label={t('Target audiens', 'Target audience')}>
          <Input value={input.audience} onChange={(e) => set('audience', e.target.value)} />
        </Field>
        <Field label={t('Nada', 'Tone')}>
          <Input value={input.tone} onChange={(e) => set('tone', e.target.value)} placeholder={t('Mengikuti Kepribadian AI', 'Follows the AI personality')} />
        </Field>
        <Field label={t('Ajakan (CTA)', 'Call to action')}>
          <Input value={input.cta} onChange={(e) => set('cta', e.target.value)} placeholder={selling ? brand.cta : t('Kosong = tanpa ajakan', 'Empty = none')} />
        </Field>
        <Field label="Website">
          <Input value={input.website} onChange={(e) => set('website', e.target.value)} placeholder={selling ? brand.website : ''} />
        </Field>
        <Field label={t('Pilihan hashtag', 'Hashtag preferences')}>
          <Input value={input.hashtags} onChange={(e) => set('hashtags', e.target.value)} placeholder="#umkm" />
        </Field>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={generate} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : variations.length ? <RefreshCw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
            {loading ? t('Menulis…', 'Generating…') : variations.length ? t('Buat ulang', 'Regenerate') : t('Buat 3 variasi', 'Generate 3 variations')}
          </Button>
          {loading && (
            <Button variant="outline" size="icon" aria-label={t('Hentikan', 'Stop')} onClick={() => abortRef.current?.abort()}>
              <Square className="h-4 w-4" />
            </Button>
          )}
        </div>
      </Card>
      <div className="space-y-3">
        {loading && streamed && <pre className="max-h-32 overflow-hidden whitespace-pre-wrap rounded-md bg-muted p-3 text-[13px] text-muted-foreground">{streamed}</pre>}
        {!variations.length && !loading && <Empty>{t('Isi brief lalu buat 3 variasi tulisan.', 'Fill in the brief to get 3 variations.')}</Empty>}
        {variations.map((v, i) => (
          <VariationCard
            key={i}
            v={v}
            brandId={brandId}
            productId={productId}
            language={input.language}
            tone={input.tone}
            meta={meta}
            onChange={(caption) => setVariations((vs) => vs.map((x, j) => (j === i ? { ...x, caption } : x)))}
            actions={(p) => (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-[13px]"
                  disabled={!p.text.trim()}
                  onClick={async () => {
                    await createDraft({ platform: p.platform, text: p.text, brandId, title: p.title, contentType: input.contentType, providerId: meta?.providerId, modelId: meta?.modelId, groupId: group?.id, productId, topicId: prefill?.topicId });
                    await used();
                    toast(t('Draf disimpan', 'Draft saved'));
                  }}
                >
                  <Save className="h-3.5 w-3.5" /> {t('Simpan draf', 'Save draft')}
                </Button>
                {p.platform === 'instagram'
                  ? <span className="self-center text-[13px] text-muted-foreground">{t('Instagram butuh gambar: salin teks ini ke menu Instagram untuk menjadwalkannya.', 'Instagram needs an image: copy this text to the Instagram page to schedule it.')}</span>
                  : <PostActions {...p} contentType={input.contentType} groupId={group?.id} productId={productId} topicId={prefill?.topicId} onDone={used} />}
              </>
            )}
          />
        ))}
      </div>
    </div>
  );
}
