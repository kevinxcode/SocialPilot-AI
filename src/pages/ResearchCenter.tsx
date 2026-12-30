import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ExternalLink, Lightbulb, Loader2, PenLine, Save, Search, Square, X } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Input, Select, Tabs, Textarea, useToast } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { platformLabel } from '@/lib/platform';
import { uid } from '@/lib/utils';
import { savePrefill } from '@/services/content/prefill';
import { CATEGORIES } from '@/services/content/prompts';
import { listProducts } from '@/services/products/products';
import { runResearch, type ResearchResult } from '@/services/research/engine';
import { publicUrl, requestOrigins } from '@/services/research/fetchText';
import { currentFactors, FACTOR_LABELS, FACTORS, normalizeWeights, penaltyLabel, strongPoints } from '@/services/research/score';
import { getSearchApi, saveSearchApi, SEARCH_ENDPOINTS, type SearchApi } from '@/services/research/searchApi';
import { simulateProducts, split } from '@/services/research/simulate';
import { DEFAULT_CONFIG, getResearchConfig, LIVE_KINDS, saveResearchConfig, TRENDS_URL, type ResearchConfig } from '@/services/research/sources';
import { db } from '@/services/storage/db';
import { getActiveSettings } from '@/services/storage/settings';
import type { ContentCategory, ContentStrategy, Product, ProductMode, ResearchSource, Settings, TopicCandidate } from '@/types/models';
import { getActiveBrandId } from './BrandKnowledge';
import { LabeledField, RangeField } from './StudioFields';

type T = (id: string, en: string) => string;
type View = 'topics' | 'sources' | 'strategy';
const EMPTY: never[] = [];

const KINDS: Record<ResearchSource['kind'], [string, string]> = {
  website: ['Website', 'Website'], article: ['Artikel', 'Article'], trends: ['Google Trends', 'Google Trends'], search: ['Pencarian web', 'Web search'],
  threads: ['Tren Threads', 'Threads trends'], performance: ['Hasil postingan', 'Post results'], calendar: ['Kalender musiman', 'Seasonal calendar'],
  customer: ['Tema WhatsApp', 'WhatsApp themes'], monitor: ['Situs kompetitor', 'Competitor site'],
  faq: ['FAQ', 'FAQ'], competitor: ['Kompetitor', 'Competitor'], local: ['Data project', 'Project data'],
};
const STEPS = { sources: ['Mengumpulkan sumber…', 'Collecting sources…'], ai: ['AI menyusun topik…', 'AI is preparing topics…'], score: ['Menilai topik…', 'Scoring topics…'] } as const;
const MODES: Record<ProductMode, [string, string]> = {
  single: ['Satu produk', 'One product'], all: ['Semua produk bergantian', 'All products in turn'], weighted: ['Sesuai bobot produk', 'By product weight'],
  campaign: ['Produk kampanye aktif', 'Products of active campaigns'], ai: ['AI memilih produk yang relevan', 'AI picks the relevant product'],
  educational: ['Edukasi saja, tanpa produk', 'Education only, no product'], awareness: ['Pengenalan bisnis, tanpa produk', 'Brand awareness, no product'],
};

export function ResearchCenterPage() {
  const { settings, update } = useSettings();
  const project = useLiveQuery(async () => {
    if (!settings) return undefined;
    const id = await getActiveBrandId(settings.activeBrandId);
    return (id ? await db.brands.get(id) : undefined) ?? null;
  }, [settings?.activeBrandId, !!settings]);
  if (!settings || project === undefined) return <p role="status" className="text-sm">…</p>;
  const t: T = (id, en) => (settings.language === 'en' ? en : id);
  if (!project) return <Empty>{t('Buat project terlebih dahulu.', 'Create a project first.')}</Empty>;
  return <Center key={project.id} brandId={project.id} name={project.name} settings={settings} update={update} t={t} />;
}

function Center({ brandId, name, settings, update, t }: { brandId: string; name: string; settings: Settings; update: ReturnType<typeof useSettings>['update']; t: T }) {
  const [view, setView] = useState<View>('topics');
  const topics = useLiveQuery(() => db.topicCandidates.where('brandId').equals(brandId).toArray(), [brandId]);
  const sources = useLiveQuery(() => db.researchSources.where('brandId').equals(brandId).toArray(), [brandId]) ?? EMPTY;
  const products = useLiveQuery(() => listProducts(brandId), [brandId]) ?? EMPTY;
  return (
    <div className="space-y-4">
      <RunCard key={brandId} brandId={brandId} name={name} t={t} />
      <Tabs<View> value={view} onChange={setView} items={[
        { value: 'topics', label: `${t('Topik', 'Topics')} (${topics?.length ?? 0})` },
        { value: 'sources', label: `${t('Sumber', 'Sources')} (${sources.length})` },
        { value: 'strategy', label: t('Strategi konten', 'Content strategy') },
      ]} />
      {view === 'topics' && <Topics topics={topics} sources={sources} products={products} settings={settings} t={t} />}
      {view === 'sources' && <Sources sources={sources} t={t} />}
      {view === 'strategy' && <Strategy brandId={brandId} products={products} settings={settings} update={update} t={t} />}
    </div>
  );
}

const splitUrls = (s: string) => [...new Set(s.split(/[\s,]+/).filter(Boolean))];

function RunCard({ brandId, name, t }: { brandId: string; name: string; t: T }) {
  const toast = useToast();
  const [config, setConfig] = useState<ResearchConfig>(DEFAULT_CONFIG);
  const [monitored, setMonitored] = useState('');
  const [urls, setUrls] = useState('');
  const [competitor, setCompetitor] = useState('');
  const [api, setApi] = useState<SearchApi>();
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<keyof typeof STEPS>();
  const [result, setResult] = useState<ResearchResult>();
  const [error, setError] = useState('');
  const abort = useRef<AbortController>();
  useEffect(() => {
    let alive = true;
    void Promise.all([getResearchConfig(brandId), getSearchApi()]).then(([c, a]) => {
      if (!alive) return;
      setConfig(c);
      setMonitored((c.competitorUrls ?? []).join('\n'));
      setUrls(c.urls.join('\n'));
      setApi(a);
      setReady(true);
    });
    return () => { alive = false; abort.current?.abort(); };
  }, [brandId]);

  const run = async (saveOnly = false) => {
    const competitorUrls = splitUrls(monitored);
    const list = [...new Set([...splitUrls(urls), ...competitorUrls])];
    const bad = list.filter((u) => !publicUrl(u));
    if (bad.length) return setError(t(`Alamat tidak valid: ${bad[0]}. Gunakan alamat publik lengkap dengan https://`, `Invalid address: ${bad[0]}. Use a full public address with https://`));
    if (list.length > 10) return setError(t('Maksimal 10 alamat.', 'At most 10 addresses.'));
    const chosen = { ...config, search: config.search && !!api, urls: splitUrls(urls), competitorUrls };
    const ctl = (abort.current = new AbortController());
    setError('');
    setResult(undefined);
    setStep('sources');
    try {
      // First await of the click: Chrome only shows the permission question during a user gesture.
      await requestOrigins([...(chosen.trends ? [TRENDS_URL] : []), ...(chosen.search && api ? [api.endpoint] : []), ...list]).catch(() => false);
      await saveResearchConfig(brandId, chosen);
      if (saveOnly) return toast(t('Pilihan sumber disimpan.', 'Source preferences saved.'));
      const r = await runResearch(brandId, { config: { ...chosen, competitor }, onStep: setStep }, { signal: ctl.signal });
      setResult(r);
      toast(r.topics.length ? t(`${r.topics.length} topik baru ditemukan.`, `${r.topics.length} new topics found.`) : t('Tidak ada topik baru.', 'No new topics.'));
    } catch (e) {
      if (!ctl.signal.aborted) setError((e as Error).message);
    } finally {
      setStep(undefined);
    }
  };
  const box = (k: Exclude<keyof ResearchConfig, 'urls' | 'competitorUrls'>, label: string, note: string, disabled = false) => (
    <label className={`flex items-start gap-2 rounded-md border border-border p-2.5 text-sm ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" disabled={disabled || !!step} checked={!!config[k] && !disabled} onChange={(e) => setConfig({ ...config, [k]: e.target.checked })} />
      <span><span className="block font-medium">{label}</span><span className="block text-[13px] text-muted-foreground">{note}</span></span>
    </label>
  );
  return (
    <Card className="space-y-4">
      <div>
        <CardTitle className="mb-1">{t('Riset topik untuk', 'Topic research for')} {name}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('AI hanya boleh memakai sumber yang berhasil dibaca di sini. Topik tanpa sumber diberi tanda dan nilainya dikurangi.', 'The AI may only use sources that were really read here. Topics without a source are labelled and score lower.')}</p>
      </div>
      <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-2 text-sm font-medium">{t('Sumber', 'Sources')}</legend>
        {box('knowledge', t('Pengetahuan dan FAQ', 'Knowledge and FAQ'), t('Yang sudah disetujui di project ini', 'Approved in this project'))}
        {box('performance', t('Hasil postingan', 'Post results'), t('Interaksi yang benar-benar tercatat', 'Interactions that were really recorded'))}
        {box('calendar', t('Kalender Indonesia', 'Indonesian calendar'), t('Musim dan hari besar terdekat', 'Upcoming seasons and holidays'))}
        {box('threads', t('Tren Threads', 'Threads trends'), t('Ide tren yang sudah tersimpan', 'Trend ideas already saved'))}
        {box('trends', 'Google Trends', t('Pencarian populer hari ini yang relevan', "Today's relevant popular searches"))}
        {box('customer', t('Tema WhatsApp', 'WhatsApp themes'), t('Minimal 3 kontak yang memberi izin per tema dan produk. Hanya kategori anonim dari chat aktif 30 hari terakhir.', 'At least 3 consenting contacts per topic and product. Only anonymous categories from chats active in the last 30 days.'))}
        {box('search', t('Pencarian web', 'Web search'), api ? t('Memakai API pencarian Anda', 'Uses your search API') : t('Atur API pencarian di bawah dahulu', 'Set up the search API below first'), !api)}
      </fieldset>
      <LabeledField label={t('Alamat website atau RSS', 'Website or RSS addresses')} hint={t('Satu alamat per baris. Chrome akan meminta izin untuk membaca setiap situs.', 'One address per line. Chrome asks permission to read each site.')}>
        <Textarea rows={2} value={urls} disabled={!!step} onChange={(e) => setUrls(e.target.value)} placeholder="https://contoh.com/feed" />
      </LabeledField>
      <LabeledField label={t('Pantau situs kompetitor', 'Monitor competitor sites')} hint={t('Satu URL publik per baris. Riset otomatis memeriksa ulang tiap minggu saat Autopilot dan pemilihan topik riset aktif. Maksimal 10 alamat gabungan.', 'One public URL per line. Weekly checks with Autopilot and Research First active. Up to 10 combined addresses.')}>
        <Textarea rows={2} disabled={!!step} value={monitored} onChange={e => setMonitored(e.target.value)} placeholder="https://contoh.com/blog" />
      </LabeledField>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">{t('Teks kompetitor (opsional)', 'Competitor text (optional)')}</summary>
        <Textarea className="mt-2" rows={3} maxLength={4000} value={competitor} disabled={!!step} aria-label={t('Teks kompetitor', 'Competitor text')} onChange={(e) => setCompetitor(e.target.value)} placeholder={t('Tempel teks publik milik kompetitor', 'Paste public competitor text')} />
      </details>
      <SearchSetup api={api} onChange={(a) => { setApi(a); setConfig((c) => ({ ...c, search: !!a })); }} t={t} />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => run()} disabled={!!step || !ready}>
          {step ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{step ? t(STEPS[step][0], STEPS[step][1]) : t('Mulai riset', 'Start research')}
        </Button>
        <Button variant="outline" disabled={!!step || !ready} onClick={() => run(true)}>{t('Simpan sumber', 'Save sources')}</Button>
        {step && <Button variant="outline" onClick={() => abort.current?.abort()}><Square className="h-4 w-4" />{t('Hentikan', 'Stop')}</Button>}
      </div>
      {error && <p role="alert" className="break-words text-sm text-red-600 dark:text-red-400">{error}</p>}
      {result && <Report r={result} t={t} />}
    </Card>
  );
}

function Report({ r, t }: { r: ResearchResult; t: T }) {
  const why = (s: ResearchResult['report'][number]) => {
    if (s.status === 'ok') return t(`${s.count} sumber`, `${s.count} sources`);
    if (s.status === 'denied') return t('izin tidak diberikan', 'permission not given');
    if (s.status === 'failed') return `${t('gagal dibaca', 'could not be read')}${s.detail ? ` (${s.detail})` : ''}`;
    return s.kind === 'trends' ? t('tidak ada tren yang relevan', 'no relevant trend') : t('belum ada data', 'no data yet');
  };
  const { duplicate, numbers, invalid } = r.dropped;
  return (
    <div role="status" className="space-y-2 rounded-md bg-muted p-3 text-sm">
      <p className="font-medium">{r.origin === 'live' ? t('Riset memakai sumber internet dan data project.', 'Research used internet sources and project data.') : t('Hasil berdasarkan data lokal. Tidak ada sumber internet yang terbaca.', 'Results are based on local data. No internet source was read.')}</p>
      <ul className="space-y-0.5 text-[13px]">
        {r.report.map((s, i) => <li key={i} className="break-words">{s.name ?? t(...KINDS[s.kind])}: {why(s)}</li>)}
      </ul>
      {duplicate + numbers + invalid > 0 && (
        <p className="text-[13px] text-muted-foreground">
          {t('Tidak disimpan', 'Not saved')}: {[duplicate && t(`${duplicate} topik kembar`, `${duplicate} duplicates`), numbers && t(`${numbers} memuat angka tanpa sumber`, `${numbers} with unsupported numbers`), invalid && t(`${invalid} tidak lengkap`, `${invalid} incomplete`)].filter(Boolean).join(', ')}.
        </p>
      )}
    </div>
  );
}

function SearchSetup({ api, onChange, t }: { api?: SearchApi; onChange: (a?: SearchApi) => void; t: T }) {
  const toast = useToast();
  const [provider, setProvider] = useState<SearchApi['provider']>('brave');
  const [endpoint, setEndpoint] = useState(SEARCH_ENDPOINTS.brave);
  const [key, setKey] = useState('');
  useEffect(() => {
    if (!api) return;
    setProvider(api.provider);
    setEndpoint(api.endpoint);
  }, [api]);
  const save = async () => {
    const next = { provider, endpoint, key: key.trim() || (api?.provider === provider && api.endpoint === endpoint ? api.key : '') };
    if (!next.key) return toast(t('Isi API key.', 'Enter the API key.'), 'err');
    try {
      await saveSearchApi(next);
      setKey('');
      onChange(next);
      toast(t('API pencarian disimpan di perangkat ini.', 'Search API saved on this device.'));
    } catch {
      toast(t('Endpoint harus alamat publik https://', 'The endpoint must be a public https:// address'), 'err');
    }
  };
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t('API pencarian web (opsional)', 'Web search API (optional)')} {api && <Badge tone="success" className="text-[13px]">{t('Aktif', 'Active')}</Badge>}</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <LabeledField label={t('Layanan', 'Service')}>
          <Select value={provider} onChange={(e) => { const p = e.target.value as SearchApi['provider']; setProvider(p); setEndpoint(SEARCH_ENDPOINTS[p]); }}>
            <option value="brave">Brave Search</option>
            <option value="serpapi">SerpAPI</option>
          </Select>
        </LabeledField>
        <LabeledField label="Endpoint"><Input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} /></LabeledField>
        <LabeledField label="API key"><Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={api ? t('Tersimpan', 'Saved') : ''} /></LabeledField>
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground">{t('Disimpan di perangkat ini saja, tidak ikut backup atau sinkronisasi. Biaya mengikuti layanan yang dipilih.', 'Kept on this device only, never in backups or sync. Costs follow the chosen service.')}</p>
      <div className="mt-2 flex gap-2">
        <Button variant="outline" onClick={save}>{t('Simpan API', 'Save API')}</Button>
        {api && <Button variant="ghost" onClick={async () => { await saveSearchApi(undefined); onChange(undefined); }}>{t('Hapus API', 'Remove API')}</Button>}
      </div>
    </details>
  );
}

const fmt = (ms: number, t: T) => new Date(ms).toLocaleDateString(t('id-ID', 'en-GB'), { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS: [TopicCandidate['status'], string, string][] = [['new', 'Baru', 'New'], ['approved', 'Disetujui', 'Approved'], ['used', 'Dipakai', 'Used'], ['rejected', 'Ditolak', 'Rejected']];

function Topics({ topics, sources, products, settings, t }: { topics?: TopicCandidate[]; sources: ResearchSource[]; products: Product[]; settings: Settings; t: T }) {
  const [status, setStatus] = useState<TopicCandidate['status']>('new');
  if (!topics) return <p role="status" className="text-sm">{t('Memuat…', 'Loading…')}</p>;
  const list = topics.filter((c) => c.status === status).sort((a, b) => b.score - a.score || b.createdAt - a.createdAt);
  return (
    <div className="space-y-3">
      <LabeledField label={t('Tampilkan', 'Show')}>
        <Select className="max-w-60" value={status} onChange={(e) => setStatus(e.target.value as TopicCandidate['status'])}>
          {STATUS.map(([s, id, en]) => <option key={s} value={s}>{t(id, en)} ({topics.filter((c) => c.status === s).length})</option>)}
        </Select>
      </LabeledField>
      {!list.length && <Empty>{topics.length ? t('Tidak ada topik dengan status ini.', 'No topics with this status.') : t('Belum ada topik. Pilih sumber lalu mulai riset.', 'No topics yet. Choose sources and start research.')}</Empty>}
      <div className="grid gap-3 lg:grid-cols-2">
        {list.map((c) => <TopicCard key={c.id} c={c} sources={sources} product={products.find((p) => p.id === c.productId)} settings={settings} t={t} />)}
      </div>
    </div>
  );
}

function TopicCard({ c, sources, product, settings, t }: { c: TopicCandidate; sources: ResearchSource[]; product?: Product; settings: Settings; t: T }) {
  const toast = useToast();
  const en = settings.language === 'en';
  const isIdea = useLiveQuery(() => db.ideas.where('brandId').equals(c.brandId).filter((i) => i.topicId === c.id).count(), [c.id, c.brandId]);
  const weights = normalizeWeights(settings.strategy.topicWeights);
  const factors = currentFactors(c, Date.now());
  const strong = strongPoints(c, settings.strategy.topicWeights, en);
  const cited = c.sourceIds.map((id) => sources.find((s) => s.id === id)).filter((s): s is ResearchSource => !!s);
  const expired = c.expiresAt !== undefined && c.expiresAt <= Date.now();
  const set = (status: TopicCandidate['status']) => db.topicCandidates.update(c.id, { status });
  const toIdea = async () => {
    await db.ideas.add({
      id: uid(), brandId: c.brandId, ...(c.productId ? { productId: c.productId } : {}), topicId: c.id, title: c.title,
      body: [c.problem, c.angle].filter(Boolean).join(' '), kind: 'topic', createdAt: Date.now(),
    });
    toast(t('Disimpan di Ide Konten.', 'Saved in Content Ideas.'));
  };
  const write = () => {
    savePrefill({ brandId: c.brandId, topicId: c.id, productId: c.productId, audience: c.audience, topic: [c.title, c.problem, c.angle].filter(Boolean).join(' — ') });
    location.hash = '#/studio';
  };
  return (
    <Card className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="shrink-0 rounded-md bg-muted px-2.5 py-1 text-center" aria-label={t(`Nilai ${c.score} dari 100`, `Score ${c.score} of 100`)}>
          <div className="text-xl font-semibold tabular-nums">{c.score}</div><div className="text-[13px] text-muted-foreground">/ 100</div>
        </div>
        <div className="min-w-0">
          <h4 className="break-words font-semibold">{c.title}</h4>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge className="text-[13px]" tone={c.origin === 'live' ? 'info' : 'default'}>{c.origin === 'live' ? t('Dengan sumber internet', 'With internet source') : t('Berdasarkan data lokal', 'Based on local data')}</Badge>
            {!c.sourceIds.length && <Badge className="text-[13px]" tone="warning">{t('Tanpa sumber', 'No source')}</Badge>}
            {expired && <Badge className="text-[13px]" tone="danger">{t('Kedaluwarsa', 'Expired')}</Badge>}
            {product && <Badge className="text-[13px]">{product.name}</Badge>}
          </div>
        </div>
      </div>
      {c.forecast && <p className="rounded-md bg-muted p-2 text-sm">{t(`Perkiraan interaksi sekitar ${c.forecast.average}, berdasarkan ${c.forecast.count} postingan serupa.`, `Estimated interactions around ${c.forecast.average}, based on ${c.forecast.count} similar posts.`)}</p>}
      <dl className="space-y-1.5 text-sm">
        {([[t('Masalah', 'Problem'), c.problem], [t('Untuk', 'For'), c.audience], [t('Alasan', 'Reason'), c.reason], [t('Sudut cerita', 'Angle'), c.angle], [t('Fitur terkait', 'Related feature'), c.featureLink]] as const)
          .filter(([, v]) => v).map(([k, v]) => <div key={k} className="break-words"><dt className="inline font-medium">{k}: </dt><dd className="inline text-muted-foreground">{v}</dd></div>)}
      </dl>
      {strong.length > 0 && <p className="text-[13px]"><span className="font-medium">{t('Kuat di', 'Strong in')}:</span> {strong.join(', ')}</p>}
      {c.penalties.length > 0 && (
        <ul className="space-y-0.5 text-[13px] text-amber-700 dark:text-amber-400">
          {c.penalties.map((p) => <li key={p.reason}>−{p.points} · {penaltyLabel(p.reason, en)}</li>)}
        </ul>
      )}
      <details className="text-[13px]">
        <summary className="cursor-pointer font-medium">{t('Rincian nilai dan bukti', 'Score details and evidence')}</summary>
        <ul className="mt-2 space-y-1.5">
          {FACTORS.map((f) => (
            <li key={f}>
              <div className="flex justify-between gap-2"><span>{FACTOR_LABELS[f][en ? 'en' : 'id']} ({Math.round(weights[f])}%)</span><span className="tabular-nums">{Math.round(factors[f])}</span></div>
              <div aria-hidden className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${factors[f]}%` }} /></div>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-muted-foreground">{t('Sebagian faktor adalah perkiraan AI. Kebaruan dan relevansi dihitung juga dari data.', 'Some factors are AI estimates. Freshness and relevance also use data.')} {t('Keyakinan AI', 'AI confidence')}: {Math.round(c.confidence * 100)}%.</p>
        {c.platforms.length > 0 && <p className="mt-1">{t('Cocok untuk', 'Fits')}: {c.platforms.map(platformLabel).join(', ')}</p>}
        <p className="mt-2 font-medium">{t('Bukti', 'Evidence')}</p>
        {cited.length ? <ul className="space-y-1">{cited.map((s) => <li key={s.id} className="break-words"><SourceLink s={s} /> · {t(...KINDS[s.kind])} · {fmt(s.fetchedAt, t)}</li>)}</ul> : <p className="text-muted-foreground">{t('Tidak ada sumber yang mendukung topik ini.', 'No source supports this topic.')}</p>}
      </details>
      <div className="mt-auto flex flex-wrap gap-2">
        {c.status !== 'used' && (
          <>
            {c.status !== 'approved' && <Button size="sm" className="text-[13px]" onClick={() => set('approved')}><Check className="h-4 w-4" />{t('Setujui', 'Approve')}</Button>}
            {c.status !== 'rejected' && <Button size="sm" variant="outline" className="text-[13px]" onClick={() => set('rejected')}><X className="h-4 w-4" />{t('Tolak', 'Reject')}</Button>}
          </>
        )}
        <Button size="sm" variant="outline" className="text-[13px]" disabled={isIdea === undefined || isIdea > 0} onClick={toIdea}><Lightbulb className="h-4 w-4" />{isIdea ? t('Sudah jadi ide', 'Saved as idea') : t('Jadikan ide', 'Save as idea')}</Button>
        <Button size="sm" variant="outline" className="text-[13px]" onClick={write}><PenLine className="h-4 w-4" />{t('Tulis konten', 'Write content')}</Button>
      </div>
    </Card>
  );
}

function SourceLink({ s }: { s: ResearchSource }) {
  // Rows can come from an imported backup: only real web addresses become links.
  const url = s.url ? publicUrl(s.url)?.href : undefined;
  return url
    ? <a href={url} target="_blank" rel="noreferrer noopener" className="break-words font-medium underline underline-offset-2">{s.title} <ExternalLink aria-hidden className="inline h-3.5 w-3.5" /></a>
    : <span className="font-medium">{s.title}</span>;
}

function Sources({ sources, t }: { sources: ResearchSource[]; t: T }) {
  if (!sources.length) return <Empty>{t('Belum ada sumber. Jalankan riset untuk mengumpulkannya.', 'No sources yet. Start research to collect them.')}</Empty>;
  return (
    <Card>
      <ul className="divide-y divide-border">
        {[...sources].sort((a, b) => b.fetchedAt - a.fetchedAt).map((s) => (
          <li key={s.id} className="space-y-1 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <SourceLink s={s} />
              <Badge className="text-[13px]" tone={LIVE_KINDS.includes(s.kind) ? 'info' : 'default'}>{t(...KINDS[s.kind])}</Badge>
              {s.expiresAt !== undefined && s.expiresAt <= Date.now() && <Badge className="text-[13px]" tone="warning">{t('Kedaluwarsa', 'Expired')}</Badge>}
            </div>
            <p className="line-clamp-2 break-words text-muted-foreground">{s.excerpt}</p>
            <p className="break-all text-[13px] text-muted-foreground">
              {t('Dibaca', 'Read')} {fmt(s.fetchedAt, t)}{s.expiresAt ? ` · ${t('berlaku sampai', 'valid until')} ${fmt(s.expiresAt, t)}` : ''}{s.url ? ` · ${s.url}` : ''}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const SAMPLE = 20;

function Strategy({ brandId, products, settings, update, t }: { brandId: string; products: Product[]; settings: Settings; update: ReturnType<typeof useSettings>['update']; t: T }) {
  const toast = useToast();
  const en = settings.language === 'en';
  const [s, setS] = useState<ContentStrategy>(settings.strategy);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    void getActiveSettings().then((x) => alive && setS(x.strategy));
    return () => { alive = false; };
  }, []);
  const campaigns = useLiveQuery(() => db.campaigns.where('brandId').equals(brandId).toArray(), [brandId]) ?? EMPTY;
  const active = products.filter((p) => p.active);
  const mix = split(SAMPLE, CATEGORIES.map((c) => s.mix[c.id]));
  const mixTotal = CATEGORIES.reduce((sum, c) => sum + s.mix[c.id], 0);
  const weights = normalizeWeights(s.topicWeights);
  const shares = simulateProducts(s, products, campaigns, SAMPLE);
  const missing = s.productMode === 'single' && !active.some((p) => p.id === s.productId);
  const save = async () => {
    if (!mixTotal) return toast(t('Isi minimal satu jenis konten.', 'Set at least one content type.'), 'err');
    if (missing) return toast(t('Pilih produk aktif.', 'Choose an active product.'), 'err');
    setSaving(true);
    try {
      await update({ strategy: { ...s, topicCooldownDays: Math.min(180, Math.max(0, Math.round(s.topicCooldownDays) || 0)) } });
      toast(t('Strategi disimpan untuk project ini.', 'Strategy saved for this project.'));
    } catch {
      toast(t('Gagal menyimpan. Coba lagi.', 'Could not save. Try again.'), 'err');
    } finally { setSaving(false); }
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardTitle>{t('Komposisi konten', 'Content mix')}</CardTitle>
          {CATEGORIES.map((c) => (
            <RangeField key={c.id} label={en ? c.en : c.id_} value={s.mix[c.id]} text={`${mixTotal ? Math.round((s.mix[c.id] / mixTotal) * 100) : 0}%`}
              onChange={(v) => setS({ ...s, mix: { ...s.mix, [c.id]: v } as Record<ContentCategory, number> })} />
          ))}
        </Card>
        <div className="space-y-4">
          <Card className="space-y-3">
            <CardTitle>{t('Produk yang dibahas', 'Products to cover')}</CardTitle>
            <LabeledField label={t('Cara memilih produk', 'How products are chosen')}>
              <Select value={s.productMode} onChange={(e) => setS({ ...s, productMode: e.target.value as ProductMode })}>
                {(Object.keys(MODES) as ProductMode[]).map((m) => <option key={m} value={m}>{t(...MODES[m])}</option>)}
              </Select>
            </LabeledField>
            {s.productMode === 'single' && (
              <LabeledField label={t('Produk', 'Product')} hint={active.length ? undefined : t('Belum ada produk aktif di project ini.', 'This project has no active product yet.')}>
                <Select value={missing ? '' : s.productId} onChange={(e) => setS({ ...s, productId: e.target.value || undefined })}>
                  <option value="">{t('Pilih produk', 'Choose a product')}</option>
                  {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </LabeledField>
            )}
          </Card>
          <Card className="space-y-2 text-sm" aria-live="polite">
            <CardTitle>{t(`Simulasi dari ${SAMPLE} postingan`, `Simulation of ${SAMPLE} posts`)}</CardTitle>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
              {CATEGORIES.map((c, i) => <li key={c.id} className="flex justify-between gap-2"><span>{en ? c.en : c.id_}</span><span className="tabular-nums">{mix[i]}</span></li>)}
            </ul>
            <div className="border-t border-border pt-2">
              {shares
                ? shares.map((x) => <div key={x.product?.id ?? 'none'} className="flex justify-between gap-2"><span className="min-w-0 break-words">{x.product?.name ?? t('Tanpa produk tertentu', 'No specific product')}</span><span className="tabular-nums">{x.posts}</span></div>)
                : <p className="text-muted-foreground">{t('AI memilih produk per postingan, jadi pembagiannya tidak bisa dihitung di awal.', 'The AI picks a product per post, so the split cannot be calculated beforehand.')}</p>}
            </div>
            <p className="text-[13px] text-muted-foreground">{t('Perkiraan pembagian, bukan jadwal.', 'An expected split, not a schedule.')}</p>
          </Card>
        </div>
      </div>
      <Card className="space-y-3">
        <CardTitle>{t('Penilaian topik', 'Topic scoring')}</CardTitle>
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {FACTORS.map((f) => (
            <RangeField key={f} label={FACTOR_LABELS[f][en ? 'en' : 'id']} value={s.topicWeights[f]} text={`${Math.round(weights[f])}%`}
              onChange={(v) => setS({ ...s, topicWeights: { ...s.topicWeights, [f]: v } })} />
          ))}
          <LabeledField label={t('Jeda sebelum topik serupa dibahas lagi (hari)', 'Days before a similar topic is covered again')}>
            <Input type="number" min={0} max={180} value={s.topicCooldownDays} onChange={(e) => setS({ ...s, topicCooldownDays: Number(e.target.value) })} />
          </LabeledField>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={s.researchFirst} onChange={(e) => setS({ ...s, researchFirst: e.target.checked })} />
            {t('Autopilot memilih topik riset sebelum menulis', 'Autopilot picks a researched topic before writing')}
          </label>
        </div>
      </Card>
      <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t('Simpan strategi', 'Save strategy')}</Button>
    </div>
  );
}
