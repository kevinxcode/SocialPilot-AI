import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, Input, Loading, Select, Switch, Textarea, useConfirm, useToast } from '@/components/ui';
import { problemText, useProject } from '@/components/ProjectSwitcher';
import { tr } from '@/i18n';
import { cn } from '@/lib/utils';
import { aiRouter } from '@/services/ai/AIRouter';
import { clearHealth } from '@/services/ai/health';
import { ModelRegistry } from '@/services/ai/ModelRegistry';
import { createProvider, PROVIDER_LABELS } from '@/services/ai/providers';
import type { TestResult } from '@/services/ai/types';
import { dailyCapacity } from '@/services/autopilot/planner';
import { generateVariations } from '@/services/content/generate';
import { applyPreset, PRESETS } from '@/services/content/personality';
import { draftFromProject, listProducts } from '@/services/products/products';
import { switchProject } from '@/services/projects/projects';
import { ownedBy } from '@/services/projects/scope';
import { db } from '@/services/storage/db';
import { getSettings, type DeepPartial } from '@/services/storage/settings';
import { answerChat, type ChatAnswer } from '@/services/whatsapp/answer';
import type { Brand, Personality, Platform, ProviderId, Settings } from '@/types/models';
import { ProductForm } from './ProductManager';
import { ProjectForm } from './ProjectManager';
import { modelOptionLabel } from './ProviderCard';
import { AccountForm, accountLabel } from './SocialAccounts';

const KEY = 'onboarding';
const STEPS = ['project', 'product', 'training', 'ai', 'channels', 'personality', 'test', 'automation'] as const;
type Step = (typeof STEPS)[number];
export interface OnboardingState { step: Step; status: Partial<Record<Step, 'done' | 'skipped'>>; finishedAt?: number }
const TITLE: Record<Step, [string, string]> = {
  project: ['Profil usaha', 'Business profile'], product: ['Produk', 'Product'], training: ['Latih AI', 'Train the AI'], ai: ['Pilih AI', 'Choose AI'],
  channels: ['Hubungkan akun', 'Connect accounts'], personality: ['Kepribadian AI', 'AI personality'], test: ['Coba AI', 'Try the AI'], automation: ['Aktifkan Autopilot', 'Turn on Autopilot'],
};

function valid(v: unknown): OnboardingState {
  const s = v as Partial<OnboardingState> | undefined;
  return { step: s?.step && STEPS.includes(s.step) ? s.step : 'project', status: s?.status ?? {}, ...(s?.finishedAt ? { finishedAt: s.finishedAt } : {}) };
}

type Update = (patch: DeepPartial<Settings>) => Promise<void>;
interface StepProps { project: Brand; settings: Settings; update: Update; next: () => void }
const link = 'font-medium text-primary hover:underline';
const Intro = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

export function OnboardingPage() {
  const { settings, update, projects, project } = useProject();
  const [state, setState] = useState<OnboardingState>();
  useEffect(() => {
    let alive = true;
    void chrome.storage.local.get(KEY).then((r) => alive && setState(valid(r[KEY])));
    return () => { alive = false; };
  }, []);
  if (!state || !settings || !projects) return <Loading />;

  const save = (next: OnboardingState) => {
    setState(next);
    void chrome.storage.local.set({ [KEY]: next });
  };
  const at = STEPS.indexOf(state.step);
  const leave = (how: 'done' | 'skipped') => {
    const last = at === STEPS.length - 1;
    save({ ...state, step: last ? state.step : STEPS[at + 1], status: { ...state.status, [state.step]: how }, ...(last ? { finishedAt: Date.now() } : {}) });
    window.scrollTo?.({ top: 0 });
  };
  const next = () => leave('done');

  if (state.finishedAt) {
    const skipped = STEPS.filter((s) => state.status[s] !== 'done');
    return (
      <Empty title={tr('Panduan selesai', 'Setup guide finished')}
        action={<><Button variant="outline" onClick={() => save({ step: 'project', status: state.status })}>{tr('Buka panduan lagi', 'Open the guide again')}</Button><Button onClick={() => { location.hash = '#/dashboard'; }}>{tr('Ke dasbor', 'Go to dashboard')}</Button></>}>
        {skipped.length ? `${tr('Langkah yang dilewati', 'Skipped steps')}: ${skipped.map((s) => tr(...TITLE[s])).join(', ')}` : tr('Semua langkah sudah diisi.', 'All steps are complete.')}
      </Empty>
    );
  }
  const props = project && { project, settings, update, next };
  return (
    <div className="space-y-5">
      <nav aria-label={tr('Langkah panduan', 'Guide steps')}>
        <ol className="flex flex-wrap gap-2">
          {STEPS.map((s, i) => {
            const status = state.status[s];
            return (
              <li key={s}>
                <button type="button" aria-current={s === state.step ? 'step' : undefined} onClick={() => save({ ...state, step: s })}
                  aria-label={`${i + 1}. ${tr(...TITLE[s])}${status ? ` (${status === 'done' ? tr('selesai', 'done') : tr('dilewati', 'skipped')})` : ''}`}
                  className={cn('flex min-h-9 items-center gap-1.5 rounded-md border px-3 text-sm max-md:min-h-11', s === state.step ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border hover:bg-muted')}>
                  {status === 'done' ? <Check className="h-4 w-4 text-success" aria-hidden /> : <span aria-hidden>{i + 1}</span>}
                  <span className={s === state.step ? '' : 'max-md:hidden'}>{tr(...TITLE[s])}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <Card className="space-y-4 p-4 sm:p-6">
        <div>
          <p className="text-sm text-muted-foreground">{tr(`Langkah ${at + 1} dari ${STEPS.length}`, `Step ${at + 1} of ${STEPS.length}`)}{project ? ` · ${project.name}` : ''}</p>
          <h2 className="text-lg font-semibold">{tr(...TITLE[state.step])}</h2>
        </div>
        {state.step === 'project' ? <ProjectStep project={project} next={next} />
          : !props ? <Empty title={tr('Buat project terlebih dahulu', 'Create a project first')} action={<Button onClick={() => save({ ...state, step: 'project' })}>{tr('Ke langkah 1', 'Go to step 1')}</Button>} />
            : <StepBody key={`${state.step}:${props.project.id}`} step={state.step} {...props} />}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Button variant="ghost" disabled={at === 0} onClick={() => save({ ...state, step: STEPS[at - 1] })}>{tr('Kembali', 'Back')}</Button>
          <Button variant="outline" onClick={() => leave('skipped')}>{at === STEPS.length - 1 ? tr('Selesai tanpa mengaktifkan', 'Finish without turning on') : tr('Lewati', 'Skip')}</Button>
        </div>
      </Card>
      <p className="text-sm text-muted-foreground">{tr('Kemajuan tersimpan otomatis. Anda dapat menutup halaman ini dan melanjutkannya nanti.', 'Progress is saved automatically. You can close this page and continue later.')}</p>
    </div>
  );
}

function StepBody({ step, ...p }: StepProps & { step: Exclude<Step, 'project'> }) {
  switch (step) {
    case 'product': return <ProductStep {...p} />;
    case 'training': return <TrainingStep {...p} />;
    case 'ai': return <AiStep {...p} />;
    case 'channels': return <ChannelStep {...p} />;
    case 'personality': return <PersonalityStep {...p} />;
    case 'test': return <TestStep {...p} />;
    case 'automation': return <AutomationStep {...p} />;
  }
}

const Next = ({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) => <div className="flex justify-end"><Button disabled={disabled} onClick={onClick}>{tr('Lanjut', 'Continue')}</Button></div>;

function ProjectStep({ project, next }: { project?: Brand; next: () => void }) {
  const [fresh, setFresh] = useState(!project);
  const make = fresh || !project;
  return (
    <>
      <Intro>{make ? tr('Isi data usaha baru. Project lain tidak berubah.', 'Fill in the new business. Other projects do not change.') : tr('Periksa data usaha yang sedang dibuka, atau buat project baru.', 'Check the data of the open business, or create a new project.')}</Intro>
      {project && <Button variant="outline" onClick={() => setFresh(!fresh)}>{fresh ? tr(`Pakai project ${project.name}`, `Use project ${project.name}`) : tr('Buat project baru', 'Create a new project')}</Button>}
      <ProjectForm key={make ? 'new' : project.id} project={make ? undefined : project} submitLabel={tr('Simpan dan lanjut', 'Save and continue')}
        onSaved={async (id) => { if (make) await switchProject(id); next(); }} />
    </>
  );
}

function ProductStep({ project, next }: StepProps) {
  const products = useLiveQuery(() => listProducts(project.id), [project.id]);
  const [prefill, setPrefill] = useState(false);
  if (!products) return <Loading />;
  if (products.length) {
    return (
      <>
        <Intro>{tr('Produk project ini:', 'Products of this project:')}</Intro>
        <ul className="list-disc space-y-1 pl-5 text-sm">{products.map((p) => <li key={p.id} className="break-words">{p.name}{p.pricing ? ` · ${p.pricing}` : ''}</li>)}</ul>
        <p className="text-sm"><a className={link} href="#/products">{tr('Kelola produk', 'Manage products')} →</a></p>
        <Next onClick={next} />
      </>
    );
  }
  return (
    <>
      <Intro>{tr('Tambahkan produk pertama. Cukup nama dan fitur, sisanya bisa menyusul.', 'Add your first product. Name and features are enough, the rest can follow.')}</Intro>
      {!prefill && <Button variant="outline" onClick={() => setPrefill(true)}>{tr('Isi dari profil brand', 'Fill in from the brand profile')}</Button>}
      <ProductForm key={String(prefill)} brandId={project.id} initial={prefill ? draftFromProject(project) : undefined} submitLabel={tr('Simpan dan lanjut', 'Save and continue')} onSaved={next} />
    </>
  );
}

function TrainingStep({ project, next }: StepProps) {
  const count = useLiveQuery(() => db.knowledge.where('brandId').equals(project.id).filter((k) => !k.approvalStatus || k.approvalStatus === 'approved').count(), [project.id]);
  return (
    <>
      <Intro>{tr('AI menjawab dan menulis dari materi yang Anda setujui: halaman website, dokumen, atau tanya jawab.', 'The AI answers and writes from material you approve: web pages, documents or FAQs.')}</Intro>
      <p role="status" className="text-sm font-medium">{count === undefined ? tr('Memuat…', 'Loading…') : tr(`${count} materi disetujui`, `${count} approved entries`)}</p>
      <p className="text-sm"><a className={link} href="#/training">{tr('Buka Pusat Pelatihan', 'Open the Training Center')} →</a></p>
      <Next onClick={next} disabled={!count} />
    </>
  );
}

const PROVIDERS: ProviderId[] = ['ollama', 'nvidia', 'openrouter'];
function AiStep({ settings, update, next }: StepProps) {
  const [id, setId] = useState<ProviderId>(() => PROVIDERS.find((p) => settings.providers[p].enabled) ?? 'ollama');
  const cfg = settings.providers[id];
  const [address, setAddress] = useState<string>();
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestResult>();
  const models = useLiveQuery(() => db.models.where('providerId').equals(id).sortBy('name'), [id]) ?? [];
  const status = useLiveQuery(() => db.providers.get(id), [id]);
  const pick = (p: ProviderId) => { setId(p); setAddress(undefined); setApiKey(''); setResult(undefined); };

  const test = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      if (id === 'ollama') {
        const u = new URL(address ?? cfg.baseUrl);
        // Asked first: Chrome only allows this question directly after a click.
        if (!(await chrome.permissions.request({ origins: [`${u.protocol}//${u.hostname}/*`] }))) throw new Error(tr('Izin akses ke alamat Ollama ditolak', 'Access to the Ollama address was denied'));
      }
      await update({ providers: { [id]: { ...(id === 'ollama' && address ? { baseUrl: address.trim() } : {}), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) } } });
      const r = await createProvider(id, (await getSettings()).providers[id]).test();
      await db.providers.put({
        ...((await db.providers.get(id)) ?? { id }), lastTestOk: r.ok, lastTestMessage: r.message, lastLatencyMs: r.latencyMs,
        ...(r.ok ? { lastSuccessAt: Date.now() } : { lastError: r.message }),
      });
      // The list is loaded after a failed test too: "model not installed" is solved by picking an installed one.
      await ModelRegistry.refresh(id).catch(() => undefined);
      if (r.ok) {
        await clearHealth(id);
        await update({ providers: { [id]: { enabled: true } } });
        setApiKey('');
      }
      setResult(r);
    } catch (e) {
      setResult({ ok: false, message: problemText(e), latencyMs: 0 });
    } finally {
      setBusy(false);
    }
  };
  const ready = !!result?.ok || (!!status?.lastTestOk && cfg.enabled);
  return (
    <>
      <Intro>{tr('Ollama berjalan di komputer Anda dan gratis. NVIDIA dan OpenRouter memakai internet dan memerlukan API key.', 'Ollama runs on your computer and is free. NVIDIA and OpenRouter use the internet and need an API key.')}</Intro>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr('Penyedia AI', 'AI provider')}><Select value={id} disabled={busy} onChange={(e) => pick(e.target.value as ProviderId)}>{PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}</Select></Field>
        {id === 'ollama'
          ? <Field label={tr('Alamat Ollama', 'Ollama address')}><Input value={address ?? cfg.baseUrl} onChange={(e) => setAddress(e.target.value)} /></Field>
          : <Field label={cfg.apiKey ? tr('API key (sudah tersimpan, isi untuk mengganti)', 'API key (saved, fill in to change)') : 'API key'}><Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></Field>}
      </div>
      <Button variant="outline" disabled={busy || (id !== 'ollama' && !apiKey.trim() && !cfg.apiKey)} onClick={test}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} {busy ? tr('Menguji…', 'Testing…') : tr('Tes koneksi', 'Test connection')}
      </Button>
      {result && (
        <p role="status" className={cn('flex items-start gap-1.5 text-sm', result.ok ? 'text-success' : 'text-destructive')}>
          {result.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
          {result.ok ? tr('Terhubung', 'Connected') : tr('Gagal', 'Failed')} · {result.message}
        </p>
      )}
      {models.length > 0 && (
        <Field label={tr('Model', 'Model')} hint={tr('Tes koneksi lagi setelah mengganti model.', 'Test the connection again after changing the model.')}>
          <Select value={models.some((m) => m.id === cfg.model) ? cfg.model : ''} onChange={(e) => { setResult(undefined); void update({ providers: { [id]: { model: e.target.value } } }); }}>
            {!models.some((m) => m.id === cfg.model) && <option value="">{tr('Pilih model', 'Choose a model')}</option>}
            {models.map((m) => <option key={m.id} value={m.id}>{modelOptionLabel(m)}</option>)}
          </Select>
        </Field>
      )}
      <Next onClick={next} disabled={busy || !ready} />
    </>
  );
}

const CHANNELS: Platform[] = ['threads', 'facebook', 'instagram'];
/** Which platforms have an account in this project. */
function useConnected(brandId: string, home?: string): Set<Platform> | undefined {
  return useLiveQuery(async () => new Set((await db.accounts.filter(ownedBy(brandId, home)).toArray()).map((a) => a.platform)), [brandId, home]);
}
function ChannelStep({ project, settings, next }: StepProps) {
  const connected = useConnected(project.id, settings.homeProjectId);
  return (
    <>
      <Intro>{tr('Isi alamat profil yang dipakai project ini. Login tetap di situs masing-masing, SocialPilot tidak meminta kata sandi.', 'Enter the profiles this project uses. You log in on each website yourself, SocialPilot never asks for a password.')}</Intro>
      {CHANNELS.map((c) => (
        <section key={c} className="rounded-md border border-border p-3" aria-label={accountLabel(c)}>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">{accountLabel(c)}{connected?.has(c) && <Badge tone="success">{tr('Tersimpan', 'Saved')}</Badge>}</h3>
          <AccountForm brandId={project.id} home={settings.homeProjectId} platform={c} />
        </section>
      ))}
      <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <a className={link} href="#/groups">{tr('Grup Facebook', 'Facebook Groups')} →</a>
        <a className={link} href="#/whatsapp">WhatsApp →</a>
        <a className={link} href="#/accounts">{tr('Periksa login', 'Check login')} →</a>
      </p>
      <Next onClick={next} disabled={!connected?.size} />
    </>
  );
}

function PersonalityStep({ settings, update, next }: StepProps) {
  const lang = settings.language;
  const [p, setP] = useState<Personality>(settings.personality);
  return (
    <>
      <Intro>{tr('Pilih gaya bicara. Anda dapat mengubah detailnya kapan saja.', 'Choose a way of speaking. You can change the details at any time.')} <a className={link} href="#/personality">{tr('Pengaturan lengkap', 'All settings')}</a></Intro>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{tr('Gaya bicara', 'Way of speaking')}</legend>
        {(Object.keys(PRESETS) as Personality['preset'][]).filter((k) => k !== 'custom' || p.preset === 'custom').map((k) => (
          <label key={k} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm', p.preset === k ? 'border-primary bg-primary/5' : 'border-border')}>
            <input type="radio" name="preset" className="mt-0.5 h-4 w-4 accent-primary" checked={p.preset === k} onChange={() => setP(applyPreset(p, k))} />
            <span><span className="block font-medium">{PRESETS[k].label[lang]}</span><span className="text-muted-foreground">{PRESETS[k].about[lang]}</span></span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr('Nama asisten (opsional)', 'Assistant name (optional)')}><Input maxLength={60} value={p.assistantName} onChange={(e) => setP({ ...p, assistantName: e.target.value })} /></Field>
        <Field label={tr('Sapaan pelanggan', 'How to address customers')}><Input maxLength={40} value={p.greeting} onChange={(e) => setP({ ...p, greeting: e.target.value })} /></Field>
      </div>
      <Field label={tr(`Tingkat promosi: ${p.softSelling} dari 100`, `Promotion level: ${p.softSelling} of 100`)}>
        <input type="range" min={0} max={100} step={5} className="w-full accent-primary" aria-label={tr('Tingkat promosi', 'Promotion level')} value={p.softSelling} onChange={(e) => setP({ ...p, softSelling: Number(e.target.value) })} />
      </Field>
      <div className="flex justify-end"><Button onClick={async () => { await update({ personality: p }); next(); }}>{tr('Simpan dan lanjut', 'Save and continue')}</Button></div>
    </>
  );
}

function TestStep({ project, settings, next }: StepProps) {
  const [question, setQuestion] = useState(() => tr('Apakah bisa dipakai untuk beberapa cabang?', 'Can I use it for several branches?'));
  const [topic, setTopic] = useState(() => tr('Masalah sehari-hari yang sering dialami pelanggan kami', 'An everyday problem of our customers'));
  const [busy, setBusy] = useState<'answer' | 'post' | null>(null);
  const [answer, setAnswer] = useState<ChatAnswer>();
  const [post, setPost] = useState('');
  const [error, setError] = useState('');
  const run = async (what: 'answer' | 'post', work: () => Promise<void>) => {
    setBusy(what);
    setError('');
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const ask = () => run('answer', async () => {
    setAnswer(undefined);
    // A made-up question, not a customer message, so it may use every provider that is switched on.
    setAnswer(await answerChat(project.id, [{ text: question.trim(), fromMe: false }], aiRouter));
  });
  const write = () => run('post', async () => {
    setPost('');
    const [v] = await generateVariations({
      brandId: project.id, topic: topic.trim(), objective: '', audience: project.audience, language: settings.autopilot.language, platform: 'threads', contentType: 'educational', tone: '', cta: '', hashtags: '',
    }, 1);
    if (!v) throw new Error(tr('AI tidak menghasilkan teks. Coba lagi.', 'The AI returned no text. Try again.'));
    setPost(v.caption);
  });
  const spin = <Loader2 className="h-4 w-4 animate-spin" />;
  return (
    <>
      <Intro>{tr('Uji ini memakai AI Anda. Tidak ada pesan yang dikirim dan tidak ada yang diposting atau disimpan.', 'This uses your AI. No message is sent and nothing is posted or saved.')}</Intro>
      <section className="space-y-2 rounded-md border border-border p-3">
        <Field label={tr('Contoh pertanyaan pelanggan', 'Sample customer question')}><Textarea rows={2} maxLength={1500} value={question} onChange={(e) => setQuestion(e.target.value)} /></Field>
        <Button variant="outline" disabled={!!busy || !question.trim()} onClick={ask}>{busy === 'answer' && spin} {tr('Lihat jawaban AI', 'Show the AI answer')}</Button>
        {answer && (
          <div role="status" className="space-y-1 rounded-md bg-muted p-3 text-sm">
            {answer.handoff && <strong>{tr('Diteruskan ke admin', 'Handed to a person')}</strong>}
            <p className="whitespace-pre-wrap break-words">{answer.text || answer.reason}</p>
            {answer.sources.length > 0 && <p className="text-muted-foreground">{tr('Sumber', 'Sources')}: {answer.sources.join(' · ')}</p>}
          </div>
        )}
      </section>
      <section className="space-y-2 rounded-md border border-border p-3">
        <Field label={tr('Topik contoh postingan', 'Topic of a sample post')}><Input value={topic} onChange={(e) => setTopic(e.target.value)} /></Field>
        <Button variant="outline" disabled={!!busy || !topic.trim()} onClick={write}>{busy === 'post' && spin} {tr('Tulis contoh postingan', 'Write a sample post')}</Button>
        {post && <p role="status" className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">{post}</p>}
      </section>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <p className="text-sm">{tr('Hasilnya kurang tepat?', 'Not quite right?')} <a className={link} href="#/training">{tr('Koreksi materi', 'Correct the material')}</a> · <a className={link} href="#/personality">{tr('Ubah gaya bicara', 'Change the way of speaking')}</a></p>
      <Next onClick={next} disabled={!!busy || (!answer && !post)} />
    </>
  );
}

const AUTO: ('threads' | 'facebook')[] = ['threads', 'facebook'];
function AutomationStep({ project, settings, update, next }: StepProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const connected = useConnected(project.id, settings.homeProjectId);
  const a = settings.autopilot;
  const [perDay, setPerDay] = useState(String(a.postsPerDay));
  const [start, setStart] = useState(a.windowStart);
  const [end, setEnd] = useState(a.windowEnd);
  const [review, setReview] = useState(String(a.reviewWindowMinutes || 30));
  const [on, setOn] = useState({ threads: a.platforms.threads, facebook: a.platforms.facebook });
  const [busy, setBusy] = useState(false);
  if (!connected) return <Loading />;

  const chosen = AUTO.filter((p) => on[p] && connected.has(p));
  const posts = Number(perDay);
  const minutes = Number(review);
  const patch = {
    postsPerDay: posts, windowStart: start, windowEnd: end, reviewWindowMinutes: minutes,
    // Only channels that were chosen here and have an account; groups stay a separate, explicit choice.
    platforms: { ...a.platforms, threads: chosen.includes('threads'), facebook: chosen.includes('facebook') },
  };
  const { capacity } = dailyCapacity({ ...settings, autopilot: { ...a, ...patch } });
  const problem = !chosen.length ? tr('Pilih minimal satu akun yang sudah tersimpan.', 'Choose at least one saved account.')
    : !(start && end && start < end) ? tr('Jam selesai harus setelah jam mulai.', 'The end time must be after the start time.')
      : !Number.isInteger(posts) || posts < 1 || posts > 144 ? tr('Isi 1 sampai 144 postingan per hari.', 'Enter 1 to 144 posts per day.')
        : posts > capacity ? tr(`Hanya ${capacity} postingan yang muat pada jam ini.`, `Only ${capacity} posts fit in these hours.`)
          : !Number.isInteger(minutes) || minutes < 0 || minutes > 240 ? tr('Isi waktu tinjau 0 sampai 240 menit.', 'Enter a review time of 0 to 240 minutes.') : '';

  if (a.enabled && !a.paused) {
    return (
      <>
        <p role="status" className="text-sm">{tr(`Autopilot ${project.name} sudah aktif.`, `Autopilot of ${project.name} is already on.`)} <a className={link} href="#/autopilot">{tr('Atur atau matikan', 'Change or turn off')}</a></p>
        <Next onClick={next} />
      </>
    );
  }
  const activate = async () => {
    const names = chosen.map(accountLabel).join(', ');
    const ok = await confirm({
      title: tr(`Aktifkan Autopilot untuk ${project.name}?`, `Turn on Autopilot for ${project.name}?`),
      description: [
        tr(`AI akan menulis dan MENERBITKAN ${posts} postingan per hari ke: ${names}, pukul ${start}–${end}.`, `The AI will write and PUBLISH ${posts} posts per day to: ${names}, between ${start} and ${end}.`),
        minutes ? tr(`Setiap postingan menunggu ${minutes} menit agar Anda bisa menolaknya. Tanpa penolakan, postingan terbit sendiri.`, `Each post waits ${minutes} minutes so you can reject it. If you do not, it is published.`)
          : tr('Tanpa waktu tinjau: postingan langsung terbit.', 'No review time: posts are published right away.'),
        ...(chosen.includes('threads') && (settings.comments.enabled || a.ownReplies !== false) ? [tr('Komentar dan balasan otomatis di Threads juga berjalan sesuai pengaturan Autopilot.', 'Automatic comments and replies on Threads also run, as set in Autopilot.')] : []),
      ].join('\n\n'),
      confirmLabel: tr('Ya, aktifkan', 'Yes, turn on'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await update({ autopilot: { ...patch, enabled: true, paused: false } });
      toast(tr('Autopilot aktif', 'Autopilot is on'));
      next();
    } catch (e) {
      toast(problemText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Intro>{tr('Autopilot mati sampai Anda menekan tombol aktifkan dan menyetujuinya.', 'Autopilot stays off until you press the button and confirm.')}</Intro>
      {settings.automation.pausedAll && <p role="status" className="rounded-md bg-warning/10 px-3 py-2 text-sm">{tr('Semua otomatisasi sedang dijeda. Autopilot baru berjalan setelah jeda dilepas.', 'All automation is paused. Autopilot starts after you resume it.')}</p>}
      <div className="space-y-2">
        {AUTO.map((p) => (
          <div key={p} className="flex min-h-10 items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
            <span>{accountLabel(p)}{!connected.has(p) && <span className="text-muted-foreground"> · {tr('belum tersimpan', 'not saved yet')}</span>}</span>
            <Switch label={accountLabel(p)} disabled={!connected.has(p)} checked={on[p] && connected.has(p)} onChange={(v) => setOn({ ...on, [p]: v })} />
          </div>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 dark:[color-scheme:dark]">
        <Field label={`${tr('Mulai', 'Start')} (${settings.timezone})`}><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label={tr('Selesai', 'End')}><Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <Field label={tr('Postingan per hari', 'Posts per day')}><Input type="number" min={1} max={144} value={perDay} onChange={(e) => setPerDay(e.target.value)} /></Field>
        <Field label={tr('Waktu tinjau sebelum terbit (menit)', 'Review time before publishing (minutes)')} hint={tr('0 = langsung terbit', '0 = published right away')}><Input type="number" min={0} max={240} value={review} onChange={(e) => setReview(e.target.value)} /></Field>
      </div>
      {problem && <p role="status" className="text-sm text-warning">{problem}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={busy || !!problem} onClick={activate}>{tr('Aktifkan Autopilot', 'Turn on Autopilot')}</Button>
      </div>
    </>
  );
}
