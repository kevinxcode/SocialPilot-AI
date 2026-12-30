import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ImagePlus, PackagePlus, Plus, Store } from 'lucide-react';
import { Button, Select, useToast } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { tr } from '@/i18n';
import type { Navigate, PageId } from '@/layouts/Sidebar';
import { cn } from '@/lib/utils';
import { listProjects, switchProject } from '@/services/projects/projects';
import { logoFromFile, ProjectError } from '@/services/projects/validate';

const ENGLISH: Record<string, string> = {
  name: 'Name is required', nameLength: 'Name can have at most 120 characters', url: 'This address is not valid. Use an http:// or https:// address',
  logo: 'This image cannot be used. Choose a PNG, JPG or WebP file', missing: 'This project does not exist (for an import: not on this device yet)',
  archived: 'Restore this project before opening it', last: 'Create or restore another project first', busy: 'A post of this project is being published. Try again in a few minutes',
  file: 'This file is not an intact SocialPilot project export', type: 'Unknown product type', weight: 'The content share must be 0 or more',
  priority: 'Priority must be a whole number from 1', product: 'This product is not in this project', capacity: 'The knowledge of this project is full',
};
/** Error text in the language of the window. */
export function problemText(e: unknown): string {
  const err = e as Error;
  return err instanceof ProjectError ? tr(err.message, ENGLISH[err.code] ?? err.message) : err?.message || tr('Terjadi kesalahan', 'Something went wrong');
}

/** The open project (undefined while loading) with its settings. */
export function useProject() {
  const { settings, update } = useSettings();
  const projects = useLiveQuery(() => listProjects(), []);
  const open = settings && projects ? (projects.find((p) => p.id === settings.activeBrandId) ?? projects[0]) : undefined;
  return { settings, update, projects, project: open };
}

/** Runs `open` when the page is opened as `#/page?new`, also when it is open already. */
export function useNewRequest(page: PageId, open: () => void) {
  const run = useRef(open);
  useEffect(() => {
    run.current = open;
  });
  useEffect(() => {
    const check = () => {
      if (location.hash !== `#/${page}?new`) return;
      history.replaceState(null, '', `#/${page}`); // so the same button works again
      run.current();
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [page]);
}

export function Logo({ src, name, className }: { src?: string; name: string; className?: string }) {
  return src ? (
    <img src={src} alt="" className={cn('h-10 w-10 shrink-0 rounded-md border border-border bg-white object-contain', className)} />
  ) : (
    <span aria-hidden className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-base font-semibold text-primary', className)}>
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

export function LogoField({ value, name, onChange }: { value?: string; name: string; onChange: (v: string | undefined) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      onChange(await logoFromFile(f));
    } catch (e) {
      toast(problemText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Logo src={value} name={name} className="h-14 w-14" />
      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-input/60 bg-card px-4 py-1.5 text-sm font-medium focus-within:ring-2 focus-within:ring-primary hover:bg-muted max-md:min-h-11">
        <ImagePlus className="h-4 w-4" aria-hidden />
        {busy ? tr('Memproses…', 'Processing…') : value ? tr('Ganti logo', 'Change logo') : tr('Pilih logo', 'Choose logo')}
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pick(f); }} />
      </label>
      {value && <Button variant="ghost" onClick={() => onChange(undefined)}>{tr('Hapus logo', 'Remove logo')}</Button>}
    </div>
  );
}

export function ProjectSwitcher({ onNavigate, collapsed }: { onNavigate: Navigate; collapsed?: boolean }) {
  const toast = useToast();
  const { settings, projects, project } = useProject();
  // The open project may be gone: deleted or archived here or on another computer.
  const stale = !!settings && !!project && settings.activeBrandId !== project.id;
  useEffect(() => {
    if (stale && project) void switchProject(project.id).catch(() => undefined);
  }, [stale, project]);

  if (collapsed) {
    return (
      <Button variant="ghost" size="icon" aria-label={`Project: ${project?.name ?? '-'}`} title={project?.name} onClick={() => onNavigate('projects')}>
        {project ? <Logo src={project.logo} name={project.name} className="h-7 w-7 text-sm" /> : <Store className="h-4 w-4" />}
      </Button>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        {project && <Logo src={project.logo} name={project.name} className="h-9 w-9" />}
        <Select aria-label={tr('Project aktif', 'Active project')} value={project?.id ?? ''} disabled={!projects?.length}
          onChange={(e) => void switchProject(e.target.value).catch((err) => toast(problemText(err), 'err'))}>
          {!projects && <option value="">{tr('Memuat…', 'Loading…')}</option>}
          {projects?.length === 0 && <option value="">{tr('Belum ada project', 'No project yet')}</option>}
          {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" size="sm" className="flex-1 px-1.5" aria-label={tr('Buat project baru', 'Create a project')} onClick={() => onNavigate('projects', 'new')}>
          <Plus className="h-4 w-4" /> Project
        </Button>
        <Button variant="ghost" size="sm" className="flex-1 px-1.5" disabled={!project} aria-label={tr('Tambah produk', 'Add a product')} onClick={() => onNavigate('products', 'new')}>
          <PackagePlus className="h-4 w-4" /> {tr('Produk', 'Product')}
        </Button>
      </div>
    </div>
  );
}
