import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Menu, Moon, PauseCircle, PlayCircle, Sun } from 'lucide-react';
import { Badge, Button, Empty, PageSkeleton, ToastProvider, Tooltip, useConfirm } from '@/components/ui';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { LoginGate } from '@/components/LoginGate';
import { Sidebar, type Navigate, type PageId } from '@/layouts/Sidebar';
import { useSettings, useT, useTheme } from '@/hooks/useSettings';
import { useNotifications } from '@/hooks/useNotifications';
import { tr } from '@/i18n';
import { cn } from '@/lib/utils';
import { workerIsStale } from '@/background/messages';
import { prepareProjects } from './prepare';
import { KEEP_ON_SWITCH, PAGES } from './pages';

/** `#/page?x=y` → page. Null for a page that does not exist. */
export function readHash(hash = location.hash): PageId | null {
  const name = hash.replace(/^#\/?/, '').split('?')[0];
  if (!name) return 'dashboard';
  return Object.prototype.hasOwnProperty.call(PAGES, name) ? (name as PageId) : null;
}

const WIDE: PageId[] = ['settings', 'agents', 'whatsapp', 'wa-customers', 'wa-leads', 'wa-settings', 'calendar', 'autopilot'];

function Shell() {
  const { settings, update } = useSettings();
  const t = useT();
  const confirm = useConfirm();
  const isDark = useTheme(settings?.theme);
  const [page, setPage] = useState<PageId | null>(readHash);
  const [menu, setMenu] = useState(false);
  const [stale, setStale] = useState(false);
  useEffect(() => { void workerIsStale().then(setStale); }, []);
  const { visible } = useNotifications();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const onHash = () => setPage(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    document.title = `${page ? t(page) : tr('Tidak ditemukan', 'Not found')} · SocialPilot AI`;
  }, [page, t]);

  const navigate = useCallback<Navigate>((p, query) => {
    location.hash = `#/${p}${query ? `?${query}` : ''}`;
    setPage(p);
    window.scrollTo?.({ top: 0 });
    heading.current?.focus(); // screen readers announce the new page
  }, []);
  const closeMenu = useCallback(() => setMenu(false), []);

  const pausedAll = !!settings?.automation.pausedAll;
  const pauseAll = async () => {
    const ok = await confirm({
      title: tr('Jeda semua otomatisasi?', 'Pause all automation?'),
      description: tr(
        'Autopilot, komentar, dan balasan otomatis di SEMUA project berhenti sampai Anda melanjutkannya. Tidak ada yang dihapus.',
        'Autopilot, comments and automatic replies of ALL projects stop until you resume. Nothing is deleted.',
      ),
      confirmLabel: tr('Jeda semua', 'Pause all'),
      destructive: true,
    });
    if (ok) await update({ automation: { pausedAll: true } });
  };
  const resumeAll = () => update({ automation: { pausedAll: false } });
  const ap = settings?.autopilot;
  const status = pausedAll
    ? { tone: 'warning' as const, text: tr('Semua dijeda', 'All paused') }
    : ap?.enabled && !ap.paused
      ? { tone: 'success' as const, text: tr('Autopilot aktif', 'Autopilot on') }
      : ap?.enabled
        ? { tone: 'warning' as const, text: tr('Autopilot dijeda', 'Autopilot paused') }
        : { tone: 'default' as const, text: tr('Autopilot mati', 'Autopilot off') };

  return (
    <div className="flex min-h-screen">
      <Sidebar page={page} onNavigate={navigate} t={t} open={menu} onClose={closeMenu} counts={{ notifications: visible.length }} />
      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-border bg-card px-3 py-1.5 sm:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label={tr('Buka menu', 'Open menu')} aria-expanded={menu} onClick={() => setMenu(true)}>
            <Menu className="h-5 w-5" />
          </Button>
          <h1 ref={heading} tabIndex={-1} className="min-w-0 flex-1 truncate text-lg font-semibold outline-none">
            {page ? t(page) : tr('Halaman tidak ditemukan', 'Page not found')}
          </h1>
          {settings && (
            <>
              <button type="button" onClick={() => navigate('autopilot')} className="rounded max-sm:hidden" title={tr('Buka pengaturan autopilot', 'Open autopilot settings')}>
                <Badge tone={status.tone} className="px-2 py-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden /> {status.text}
                </Badge>
              </button>
              {!pausedAll && (
                <Button variant="outline" size="sm" onClick={pauseAll} aria-label={tr('Jeda semua', 'Pause all')}>
                  <PauseCircle className="h-4 w-4" /> <span className="max-sm:hidden">{tr('Jeda semua', 'Pause all')}</span>
                </Button>
              )}
              <Tooltip text={isDark ? tr('Tema terang', 'Light theme') : tr('Tema gelap', 'Dark theme')}>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={isDark ? tr('Pakai tema terang', 'Use light theme') : tr('Pakai tema gelap', 'Use dark theme')}
                  onClick={() => update({ theme: isDark ? 'light' : 'dark' })}
                >
                  {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </Button>
              </Tooltip>
            </>
          )}
        </header>
        {stale && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/40 bg-destructive/10 px-3 py-2 text-sm sm:px-6">
            <span className="min-w-0 font-medium text-destructive">
              {tr('SocialPilot sudah diperbarui, tetapi Chrome masih menjalankan versi lama di latar belakang.', 'SocialPilot was updated, but Chrome still runs the old version in the background.')}
            </span>
            <Button size="sm" onClick={() => chrome.runtime.reload()}>{tr('Muat ulang extension', 'Reload extension')}</Button>
          </div>
        )}
        {pausedAll && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning/10 px-3 py-2 text-sm sm:px-6">
            <span className="flex min-w-0 items-center gap-2 font-medium text-warning">
              <PauseCircle className="h-4 w-4 shrink-0" aria-hidden />
              {tr('Semua otomatisasi di semua project sedang dijeda.', 'All automation of all projects is paused.')}
            </span>
            <Button size="sm" onClick={resumeAll}>
              <PlayCircle className="h-4 w-4" /> {tr('Lanjutkan', 'Resume')}
            </Button>
          </div>
        )}
        <div className={cn('mx-auto px-3 pb-20 pt-4 sm:px-6 sm:pt-6', page && WIDE.includes(page) ? 'max-w-7xl' : 'max-w-6xl')}>
          {!settings ? (
            <PageSkeleton />
          ) : page ? (
            // New key = fresh page: forms never keep text written for another project.
            <ErrorBoundary key={KEEP_ON_SWITCH.includes(page) ? page : `${page}:${settings.activeBrandId ?? ''}`}>
              <Suspense fallback={<PageSkeleton />}>{PAGES[page](navigate)}</Suspense>
            </ErrorBoundary>
          ) : (
            <Empty
              title={tr('Halaman tidak ditemukan', 'Page not found')}
              action={<Button onClick={() => navigate('dashboard')}>{tr('Ke dasbor', 'Go to dashboard')}</Button>}
            >
              {tr('Alamat ini tidak ada atau sudah dipindahkan.', 'This address does not exist or has moved.')}
            </Empty>
          )}
        </div>
      </main>
    </div>
  );
}

export function App() {
  const [ready, setReady] = useState(false);
  const { settings } = useSettings();
  useTheme(settings?.theme); // also for the sign-in screen
  useEffect(() => {
    void prepareProjects().finally(() => setReady(true));
  }, []);
  return (
    <ToastProvider>
      <LoginGate mode="dashboard">{ready ? <Shell /> : <div className="p-6"><PageSkeleton /></div>}</LoginGate>
    </ToastProvider>
  );
}
