import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { HardDrive, Loader2, LogIn, Sparkles } from 'lucide-react';
import { Button, Field, Input, useToast } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { tr } from '@/i18n';
import { getCloudConfig, setCloudConfig, type CloudConfig } from '@/services/cloud/config';
import { sendPasswordReset } from '@/services/cloud/auth';
import { login } from '@/services/cloud/login';

const SKIP_KEY = 'cloudGateSkipped';

type State = { loading: true } | { loading: false; signedIn: boolean; configured: boolean; skipped: boolean };

async function readState(): Promise<State> {
  const r = await chrome.storage.local.get(['cloudSession', SKIP_KEY]);
  const configured = !!(await getCloudConfig());
  return { loading: false, signedIn: !!r.cloudSession, configured, skipped: !!r[SKIP_KEY] };
}

/**
 * Start screen: sign in with the SocialPilot account (email + password, synced across computers) or
 * "Continue without an account" (everything stays on this computer). Until the Firebase project is set up the screen
 * also holds the 2 setup fields. Publishing in the background keeps running either way.
 */
export function LoginGate({ children, mode }: { children: ReactNode; mode: 'dashboard' | 'popup' }) {
  const toast = useToast();
  useSettings(); // redraws in the saved language
  const [st, setSt] = useState<State>({ loading: true });
  const [cfg, setCfg] = useState<CloudConfig>({ apiKey: '', projectId: '' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const refresh = () => void readState().then(setSt);
    refresh();
    void getCloudConfig().then((c) => c && setCfg(c));
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && ('cloudSession' in c || 'cloudConfig' in c || SKIP_KEY in c)) refresh();
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, []);

  if (st.loading) return null;
  if (st.signedIn || st.skipped) return <>{children}</>;

  const skip = () => chrome.storage.local.set({ [SKIP_KEY]: true });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if ((await login(email, password, (m) => confirm(m))) === 'cancelled') toast(tr('Masuk dibatalkan. Tidak ada yang diubah.', 'Sign-in cancelled. Nothing was changed.'), 'err');
      setPassword('');
    } catch (err) {
      toast((err as Error).message.slice(0, 200), 'err');
    } finally {
      setBusy(false);
      setSt(await readState());
    }
  };
  const reset = async () => {
    if (!email.trim()) return toast(tr('Isi email Anda dulu', 'Enter your email first'), 'err');
    try {
      await sendPasswordReset(email);
      toast(tr('Email untuk mengganti kata sandi sudah dikirim. Periksa kotak masuk Anda.', 'Password reset email sent. Check your inbox.'));
    } catch (err) {
      toast((err as Error).message.slice(0, 200), 'err');
    }
  };
  const save = async () => {
    if (!cfg.apiKey.trim() || !cfg.projectId.trim()) return toast(tr('Isi kedua kolom', 'Fill in both fields'), 'err');
    await setCloudConfig(cfg);
    toast(tr('Tersimpan. Sekarang silakan masuk.', 'Saved. Now sign in.'));
  };

  if (mode === 'popup') {
    return (
      <div className="w-[360px] space-y-3 p-5 text-center text-sm">
        <Sparkles className="mx-auto h-7 w-7 text-primary" aria-hidden />
        <div className="font-semibold">SocialPilot AI</div>
        <p className="text-muted-foreground">{tr('Masuk untuk memakai data yang sama di beberapa komputer, atau pakai tanpa akun.', 'Sign in to share data between computers, or use it without an account.')}</p>
        <Button className="w-full" onClick={() => chrome.runtime.openOptionsPage()}>
          <LogIn className="h-4 w-4" /> {tr('Buka untuk masuk', 'Open to sign in')}
        </Button>
        <Button variant="outline" className="w-full" onClick={skip}>
          {tr('Pakai tanpa akun', 'Continue without an account')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 sm:p-6">
      <div className="w-full max-w-3xl">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles className="h-6 w-6" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold">SocialPilot AI</h1>
          <p className="mt-1 text-sm text-muted-foreground">{tr('Pilih cara memakai aplikasi ini. Anda bisa menggantinya nanti.', 'Choose how to use this app. You can change it later.')}</p>
        </div>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <HardDrive className="h-5 w-5 text-primary" aria-hidden /> {tr('Di komputer ini saja', 'On this computer only')}
            </h2>
            <ul className="mb-5 mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>{tr('Semua fitur bisa dipakai.', 'Every feature works.')}</li>
              <li>{tr('Data disimpan di Chrome ini.', 'Data is stored in this Chrome.')}</li>
              <li>{tr('Anda bisa masuk nanti di menu Cloud & Sinkron.', 'You can sign in later in Cloud & Sync.')}</li>
            </ul>
            <Button className="w-full" variant={st.configured ? 'outline' : 'default'} onClick={skip}>
              {tr('Pakai tanpa akun', 'Continue without an account')}
            </Button>
          </section>
          <section className="rounded-lg border border-border bg-card p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <LogIn className="h-5 w-5 text-primary" aria-hidden /> {tr('Dengan akun', 'With an account')}
            </h2>
            <p className="mb-4 mt-2 text-sm text-muted-foreground">
              {tr('Pakai email yang sama di komputer lain, dan data Anda ikut tersedia di sana.', 'Use the same email on another computer and your data is there too.')}
            </p>
            {!st.configured && (
              <div className="mb-4 space-y-3 border-b border-border pb-4">
                <p className="text-xs text-warning">
                  {tr('Masuk dengan akun butuh penyiapan satu kali: tempel dua data dari project Firebase Anda (panduan: docs/SETUP-CLOUD.md).', 'Signing in needs a one-time setup: paste two values of your Firebase project (guide: docs/SETUP-CLOUD.md).')}
                </p>
                <Field label="Web API key">
                  <Input value={cfg.apiKey} onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })} placeholder="AIza…" autoComplete="off" />
                </Field>
                <Field label="Project ID">
                  <Input value={cfg.projectId} onChange={(e) => setCfg({ ...cfg, projectId: e.target.value })} autoComplete="off" />
                </Field>
                <Button variant="outline" className="w-full" onClick={save}>
                  {tr('Simpan penyiapan', 'Save setup')}
                </Button>
              </div>
            )}
            <form className="space-y-3" onSubmit={submit}>
              <Field label="Email">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" disabled={!st.configured} />
              </Field>
              <Field label={tr('Kata sandi', 'Password')}>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" disabled={!st.configured} />
              </Field>
              <Button type="submit" className="w-full" disabled={busy || !st.configured || !email || !password}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />} {tr('Masuk', 'Sign in')}
              </Button>
              {st.configured && (
                <button type="button" className="min-h-9 w-full text-xs text-muted-foreground underline" onClick={reset}>
                  {tr('Lupa kata sandi?', 'Forgot password?')}
                </button>
              )}
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
