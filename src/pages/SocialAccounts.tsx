import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, Loader2, ShieldAlert, TriangleAlert, XCircle } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Field, Input, Loading, Textarea, useToast } from '@/components/ui';
import { useProject } from '@/components/ProjectSwitcher';
import { locale, tr } from '@/i18n';
import { db } from '@/services/storage/db';
import { accountIdentity, ownedBy, projectScope } from '@/services/projects/scope';
import { sendToSw } from '@/background/messages';
import { uid } from '@/lib/utils';
import type { Account, Platform } from '@/types/models';
import { instagramHandle } from '@/services/publishing/rpa/instagram';
import { MediaPicker } from './PostActions';

type Say = (id: string, en: string) => string;
export function validateAccount(platform: Platform, profileUrl: string, name: string, say: Say = (_id, en) => en): string | null {
  let u: URL;
  try {
    u = new URL(profileUrl);
  } catch {
    return say('Masukkan alamat lengkap yang diawali https://', 'Enter a full URL starting with https://');
  }
  if (!/^https?:$/.test(u.protocol)) return say('Masukkan alamat lengkap yang diawali https://', 'Enter a full URL starting with https://');
  if (platform === 'threads') {
    if (!/(^|\.)threads\.(net|com)$/.test(u.hostname)) return say('Alamat Threads harus di threads.com atau threads.net', 'Threads URL must be on threads.com or threads.net');
    if (!/^\/@[A-Za-z0-9._]+\/?$/.test(u.pathname)) return say('Gunakan alamat profil, misalnya https://www.threads.com/@username', 'Use your profile URL, e.g. https://www.threads.com/@username');
  } else if (platform === 'instagram') {
    if (!/(^|\.)instagram\.com$/.test(u.hostname)) return say('Alamat Instagram harus di instagram.com', 'Instagram URL must be on instagram.com');
    if (!instagramHandle(profileUrl) || u.pathname.split('/').filter(Boolean).length !== 1) return say('Gunakan alamat profil, misalnya https://www.instagram.com/username/', 'Use your profile URL, e.g. https://www.instagram.com/username/');
  } else {
    if (!/(^|\.)facebook\.com$/.test(u.hostname)) return say('Alamat Halaman Facebook harus di facebook.com', 'Facebook Page URL must be on facebook.com');
    if (/^\/(profile\.php)?$/.test(u.pathname)) return say('Gunakan alamat Halaman, misalnya https://www.facebook.com/HalamanAnda', 'Use the Page URL, e.g. https://www.facebook.com/YourPage');
    if (!name.trim()) return say('Isi nama Halaman persis seperti di Facebook. Nama ini dipakai untuk memastikan Anda memposting sebagai Halaman', 'Enter the exact Page name — it is used to confirm you are posting as the Page');
  }
  return null;
}

/** Saves the account of one project and points only that project's posts to it. Throws with a readable reason. */
export async function saveAccount(brandId: string, platform: Platform, profileUrl: string, name: string): Promise<Account> {
  const url = profileUrl.trim();
  const problem = validateAccount(platform, url, name, tr);
  if (problem) throw new Error(problem);
  const own = await projectScope(brandId);
  return db.transaction('rw', db.accounts, db.posts, async () => {
    const old = await db.accounts.where('platform').equals(platform).filter(own).first();
    const handle = platform === 'instagram' ? instagramHandle(url) : platform === 'threads' ? url.match(/@([A-Za-z0-9._]+)/)?.[1] : undefined;
    const next: Account = {
      id: old?.id ?? uid(),
      brandId,
      platform,
      // Instagram profile URLs keep their trailing slash (that is how Instagram shows the profile page).
      profileUrl: platform === 'instagram' ? `https://www.instagram.com/${handle}/` : url.replace(/\/$/, ''),
      name: handle ?? name.trim(),
    };
    await db.accounts.put(next);
    await db.posts.where('platform').equals(platform).filter((p) => own(p) && p.accountId !== next.id).modify({ accountId: next.id });
    return next;
  });
}

export const accountLabel = (platform: Platform) =>
  platform === 'threads' ? tr('Akun Threads', 'Threads account') : platform === 'instagram' ? tr('Akun Instagram', 'Instagram account') : tr('Halaman Facebook', 'Facebook Page');
const EXAMPLE: Partial<Record<Platform, string>> = { threads: 'https://www.threads.com/@username', instagram: 'https://www.instagram.com/username/', facebook: 'https://www.facebook.com/HalamanAnda' };

/** The project's saved account for a platform (null = none, undefined = loading) and the projects that use the same one. */
export function useAccount(brandId: string | undefined, home: string | undefined, platform: Platform) {
  return useLiveQuery(async () => {
    if (!brandId) return undefined;
    const own = ownedBy(brandId, home);
    const all = await db.accounts.where('platform').equals(platform).toArray();
    const account = all.find(own) ?? null;
    if (!account) return { account, sharedWith: [] as string[] };
    const key = accountIdentity(platform, account.profileUrl);
    const others = all.filter((a) => !own(a) && accountIdentity(platform, a.profileUrl) === key).map((a) => a.brandId ?? home ?? '');
    return { account, sharedWith: (await db.brands.bulkGet(others)).flatMap((b) => (b ? [b.name] : [])) };
  }, [brandId, home, platform]);
}

/** Address form of one channel, for this project. */
export function AccountForm({ brandId, home, platform, children }: { brandId: string; home?: string; platform: Platform; children?: ReactNode }) {
  const toast = useToast();
  const found = useAccount(brandId, home, platform);
  const acc = found?.account;
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setUrl(acc?.profileUrl ?? '');
    setName(acc?.name ?? '');
    setError('');
  }, [acc?.id, acc?.profileUrl, acc?.name]);
  const save = async () => {
    try {
      await saveAccount(brandId, platform, url, name);
      setError('');
      toast(tr('Akun disimpan untuk project ini', 'Account saved for this project'));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!found) return <Loading />;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={platform === 'facebook' ? tr('Alamat Halaman', 'Page URL') : tr('Alamat profil', 'Profile URL')}>
          <Input inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={EXAMPLE[platform]} />
        </Field>
        {platform === 'facebook' && (
          <Field label={tr('Nama Halaman (persis seperti di Facebook)', 'Page name (exactly as shown on Facebook)')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      {found.sharedWith.length > 0 && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          {tr(`Akun yang sama juga dipakai project: ${found.sharedWith.join(', ')}. Postingan kedua project akan muncul di satu profil dan berbagi jeda antarpostingan.`,
            `The same account is also used by: ${found.sharedWith.join(', ')}. Posts of these projects appear on one profile and share the gap between posts.`)}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit">{tr('Simpan', 'Save')}</Button>
        {children}
      </div>
    </form>
  );
}

export function AccountCard({ platform }: { platform: Platform }) {
  const { settings, project } = useProject();
  const acc = useAccount(project?.id, settings?.homeProjectId, platform)?.account ?? undefined;
  const [busy, setBusy] = useState<'check' | 'dry' | null>(null);
  const [dryText, setDryText] = useState(() => tr('Tes SocialPilot AI, tidak akan diposting. 🧺', 'SocialPilot AI test, will not be posted. 🧺'));
  const [result, setResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const [dryMedia, setDryMedia] = useState<string[]>([]);
  const ig = platform === 'instagram';
  if (!project) return <Card><CardTitle>{accountLabel(platform)}</CardTitle><Loading /></Card>;

  const run = async (kind: 'check' | 'dry') => {
    setResult(null);
    if (kind === 'dry' && ig && dryMedia.length !== 1) return setResult({ ok: false, message: tr('Pilih satu gambar untuk uji Instagram', 'Pick one image for the Instagram dry run') });
    setBusy(kind);
    setResult(await sendToSw(kind === 'check' ? { type: 'checkLogin', platform, brandId: project.id } : { type: 'dryRun', platform, brandId: project.id, text: dryText, ...(ig ? { mediaIds: dryMedia } : {}) }));
    setBusy(null);
  };

  return (
    <Card>
      <CardTitle className="flex flex-wrap items-center gap-2">
        {accountLabel(platform)}
        {acc?.lastCheckAt && (acc.lastCheckOk ? <Badge tone="success">{tr('Sudah login', 'Logged in')}</Badge> : <Badge tone="danger">{tr('Pemeriksaan gagal', 'Check failed')}</Badge>)}
      </CardTitle>
      <AccountForm brandId={project.id} home={settings?.homeProjectId} platform={platform}>
        <Button variant="outline" disabled={!acc || !!busy} onClick={() => run('check')}>
          {busy === 'check' && <Loader2 className="h-4 w-4 animate-spin" />} {tr('Periksa login', 'Check login')}
        </Button>
      </AccountForm>
      {acc?.lastCheckMessage && (
        <p className="mt-2 text-sm text-muted-foreground">
          {tr('Pemeriksaan terakhir', 'Last check')} {new Date(acc.lastCheckAt ?? 0).toLocaleString(locale())}: {acc.lastCheckMessage}
        </p>
      )}
      <div className="mt-4 rounded-md border border-border p-3">
        <div className="mb-2 text-sm font-medium">{tr('Uji tanpa memposting', 'Test publisher (dry run)')}</div>
        <p className="mb-2 text-sm text-muted-foreground">
          {ig
            ? tr('Membuka Instagram di tab latar, mengunggah gambar, mengisi teks ini, lalu berhenti sebelum menekan Bagikan. Tidak ada yang terbit. Tab tetap terbuka agar Anda bisa memeriksanya.',
              'Opens Instagram in a background tab, uploads the image, types this caption and stops before clicking Share. Nothing is published. The tab stays open so you can inspect it.')
            : tr('Membuka kotak posting di tab latar, mengisi teks ini, lalu berhenti sebelum menekan Posting. Tidak ada yang terbit. Tab tetap terbuka agar Anda bisa memeriksanya.',
              'Opens the composer in a background tab, types this text and stops before clicking Post. Nothing is published. The tab stays open so you can inspect it.')}
        </p>
        <Textarea rows={2} aria-label={tr('Teks uji', 'Test text')} value={dryText} onChange={(e) => setDryText(e.target.value)} />
        {ig && <div className="mt-2"><MediaPicker value={dryMedia} onChange={setDryMedia} max={1} /></div>}
        <Button className="mt-2" variant="outline" disabled={!acc || !!busy} onClick={() => run('dry')}>
          {busy === 'dry' && <Loader2 className="h-4 w-4 animate-spin" />} {tr('Jalankan uji', 'Run dry run')}
        </Button>
      </div>
      {result && (
        <p role="status" className={`mt-2 flex items-start gap-1.5 text-sm ${result.ok ? 'text-success' : 'text-destructive'}`}>
          {result.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />} {result.message ?? (result.ok ? 'OK' : tr('Gagal', 'Failed'))}
        </p>
      )}
    </Card>
  );
}

export function SocialAccountsPage() {
  const { project } = useProject();
  return (
    <div className="space-y-4">
      {project && <p className="text-sm text-muted-foreground">{tr(`Akun di halaman ini hanya untuk project ${project.name}.`, `Accounts on this page are only for the project ${project.name}.`)}</p>}
      <Card className="flex gap-3 border-warning/40 bg-warning/5 text-sm">
        <ShieldAlert className="h-5 w-5 shrink-0 text-warning" aria-hidden />
        <div>
          {tr('Posting dilakukan dengan mengotomatiskan situs Threads dan Facebook di profil Chrome ini (tanpa Meta API). Chrome harus terbuka dan Anda harus tetap login. SocialPilot tidak pernah meminta atau menyimpan kata sandi. Posting otomatis dapat berhenti bekerja saat Meta mengubah tampilannya dan mungkin melanggar ketentuan Meta. Risiko penggunaan ada pada Anda.',
            "Publishing works by automating the Threads and Facebook websites in this Chrome profile (no Meta API). Chrome must be open and you must stay logged in. SocialPilot never asks for or stores your password. Automated posting may break when Meta changes its UI and may be against Meta's terms — use at your own risk.")}
        </div>
      </Card>
      <AccountCard key={`threads:${project?.id}`} platform="threads" />
      <AccountCard key={`facebook:${project?.id}`} platform="facebook" />
      <p className="text-sm"><a className="font-medium text-primary hover:underline" href="#/instagram">{tr('Atur akun Instagram', 'Set up the Instagram account')} →</a></p>
    </div>
  );
}
