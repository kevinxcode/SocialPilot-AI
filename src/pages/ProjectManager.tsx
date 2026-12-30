import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, ArchiveRestore, CheckCircle2, Circle, Copy, Download, HardDriveDownload, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { Badge, Button, Card, Dialog, Empty, Field, Input, Loading, PageHeader, Select, Textarea, useConfirm, useToast, type Tone } from '@/components/ui';
import { Logo, LogoField, problemText, useNewRequest } from '@/components/ProjectSwitcher';
import { useSettings } from '@/hooks/useSettings';
import { tr } from '@/i18n';
import type { PageId } from '@/layouts/Sidebar';
import {
  archiveProject, createProject, deleteProject, duplicateProject, exportProject, importProject, readHealth, restoreProject, switchProject, updateProject,
  type AutopilotState, type ProjectHealth, type ProjectInput,
} from '@/services/projects/projects';
import { db } from '@/services/storage/db';
import { exportAll } from '@/services/storage/exportImport';
import { getSettings } from '@/services/storage/settings';
import type { Brand, Language } from '@/types/models';

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[^\p{L}\p{N}._-]+/gu, '-')}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // large files need time to download
}

const PROFILE = ['name', 'logo', 'website', 'affiliateUrl', 'industry', 'description', 'audience', 'language', 'competitors'] as const;

export function ProjectForm({ project, submitLabel, onSaved, onCancel }: { project?: Brand; submitLabel?: string; onSaved: (id: string) => void | Promise<void>; onCancel?: () => void }) {
  const [draft, setDraft] = useState<ProjectInput>(() => (project ? Object.fromEntries(PROFILE.map((k) => [k, project[k]])) : { language: 'id' }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: ProjectInput) => setDraft((d) => ({ ...d, ...patch }));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (project) await updateProject(project.id, draft);
      await onSaved(project?.id ?? (await createProject(draft)).id);
    } catch (err) {
      setError(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-4" onSubmit={save} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr('Nama usaha / project *', 'Business / project name *')}><Input data-autofocus maxLength={120} value={draft.name ?? ''} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label={tr('Bidang usaha', 'Industry')}><Input value={draft.industry ?? ''} placeholder={tr('Contoh: aplikasi laundry', 'e.g. laundry software')} onChange={(e) => set({ industry: e.target.value })} /></Field>
        <Field label="Website"><Input inputMode="url" value={draft.website ?? ''} placeholder="https://" onChange={(e) => set({ website: e.target.value })} /></Field>
        <Field label={tr('Alamat pendaftaran / afiliasi', 'Sign-up / affiliate address')}><Input inputMode="url" value={draft.affiliateUrl ?? ''} placeholder="https://" onChange={(e) => set({ affiliateUrl: e.target.value })} /></Field>
      </div>
      <Field label={tr('Tentang usaha', 'About the business')} hint={tr('AI hanya memakai fakta yang Anda tulis.', 'The AI only uses facts you write down.')}>
        <Textarea value={draft.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field label={tr('Target pelanggan', 'Target customers')}><Textarea value={draft.audience ?? ''} onChange={(e) => set({ audience: e.target.value })} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr('Kompetitor (opsional)', 'Competitors (optional)')}><Input value={draft.competitors ?? ''} onChange={(e) => set({ competitors: e.target.value })} /></Field>
        <Field label={tr('Bahasa utama', 'Main language')}>
          <Select value={draft.language ?? 'id'} onChange={(e) => set({ language: e.target.value as Language })}><option value="id">Indonesia</option><option value="en">English</option></Select>
        </Field>
      </div>
      <LogoField value={draft.logo} name={draft.name ?? ''} onChange={(logo) => set({ logo })} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <Button variant="outline" onClick={onCancel}>{tr('Batal', 'Cancel')}</Button>}
        <Button type="submit" disabled={busy}>{busy ? tr('Menyimpan…', 'Saving…') : (submitLabel ?? tr('Simpan', 'Save'))}</Button>
      </div>
    </form>
  );
}

const CHECK: Record<ProjectHealth['checks'][number]['id'], { id: string; en: string; page: PageId }> = {
  profile: { id: 'Profil lengkap', en: 'Profile complete', page: 'brand' },
  product: { id: 'Ada produk', en: 'Has a product', page: 'products' },
  knowledge: { id: 'Ada knowledge disetujui', en: 'Has approved knowledge', page: 'training' },
  account: { id: 'Akun sosial tersimpan', en: 'Social account saved', page: 'accounts' },
  ai: { id: 'AI teruji dan siap', en: 'AI tested and ready', page: 'providers' },
  failures: { id: 'Tidak ada postingan gagal (24 jam)', en: 'No failed posts (24 h)', page: 'scheduled' },
};
const AUTOPILOT: Record<AutopilotState, [Tone, string, string]> = {
  on: ['success', 'Autopilot aktif', 'Autopilot on'], paused: ['warning', 'Autopilot dijeda', 'Autopilot paused'],
  off: ['default', 'Autopilot mati', 'Autopilot off'], archived: ['default', 'Diarsipkan', 'Archived'],
};

function useHealth(id: string): ProjectHealth | undefined {
  const { settings } = useSettings(); // changes whenever any setting changes
  const [own, setOwn] = useState<Awaited<ReturnType<typeof getSettings>>>();
  useEffect(() => {
    let alive = true;
    void getSettings(id).then((s) => alive && setOwn(s));
    return () => { alive = false; };
  }, [id, settings]);
  return useLiveQuery(async () => (own && (await db.brands.get(id)) ? readHealth(id, own) : undefined), [id, own]);
}

type Act = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

function ProjectCard({ project, active, busy, act, onEdit, onDelete }: { project: Brand; active: boolean; busy: boolean; act: Act; onEdit: () => void; onDelete: () => void }) {
  const confirm = useConfirm();
  const health = useHealth(project.id);
  const archived = !!project.archivedAt;
  const passed = health?.checks.filter((c) => c.ok).length ?? 0;
  const goTo = (page: PageId) => act(async () => {
    await switchProject(project.id);
    location.hash = `#/${page}`;
  });
  const archive = async () => {
    const ok = await confirm({
      title: tr(`Arsipkan "${project.name}"?`, `Archive "${project.name}"?`),
      description: tr('Autopilot berhenti, jadwal otomatis dihapus, dan postingan yang menunggu dijeda. Semua data tetap tersimpan dan dapat dipulihkan.',
        'Autopilot stops, planned autopilot slots are removed and waiting posts are paused. All data stays and can be restored.'),
      confirmLabel: tr('Arsipkan', 'Archive'),
    });
    if (ok) await act(() => archiveProject(project.id), tr('Project diarsipkan', 'Project archived'));
  };
  return (
    <Card className={active ? 'border-primary' : undefined}>
      <article aria-label={project.name} className="space-y-4">
        <div className="flex items-start gap-3">
          <Logo src={project.logo} name={project.name} />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-base font-semibold">{project.name}</h3>
            <p className="break-words text-sm text-muted-foreground">{project.industry || project.website || tr('Belum ada keterangan', 'No description yet')}</p>
          </div>
          {active && <Badge tone="info">{tr('Dibuka', 'Open')}</Badge>}
        </div>
        {!health ? <Loading className="p-2" /> : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={AUTOPILOT[health.autopilot][0]}>{tr(AUTOPILOT[health.autopilot][1], AUTOPILOT[health.autopilot][2])}</Badge>
              <span>{tr(`${health.products} produk`, `${health.products} product(s)`)}</span>
              <span className="text-muted-foreground">{tr(`Kesiapan ${passed}/${health.checks.length}`, `Readiness ${passed}/${health.checks.length}`)}</span>
            </div>
            <ul className="space-y-1 text-sm">
              {health.checks.map((c) => (
                <li key={c.id} className="flex min-h-6 items-center gap-2">
                  {c.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-label={tr('Sudah', 'Done')} /> : <Circle className="h-4 w-4 shrink-0 text-warning" aria-label={tr('Belum', 'To do')} />}
                  <span className="min-w-0 flex-1">{tr(CHECK[c.id].id, CHECK[c.id].en)}{c.id === 'failures' && !c.ok ? ` · ${c.count}` : ''}</span>
                  {!c.ok && !archived && (
                    <button type="button" disabled={busy} className="rounded px-1 font-medium text-primary hover:underline" aria-label={`${tr('Buka', 'Open')}: ${tr(CHECK[c.id].id, CHECK[c.id].en)}`} onClick={() => void goTo(CHECK[c.id].page)}>
                      {tr('Buka', 'Open')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {archived ? (
            <Button size="sm" disabled={busy} onClick={() => act(() => restoreProject(project.id), tr('Project dipulihkan. Autopilot tetap dijeda.', 'Project restored. Autopilot stays paused.'))}>
              <ArchiveRestore className="h-4 w-4" /> {tr('Pulihkan', 'Restore')}
            </Button>
          ) : (
            <>
              {!active && <Button size="sm" disabled={busy} onClick={() => act(() => switchProject(project.id), tr(`${project.name} dibuka`, `${project.name} opened`))}>{tr('Buka project', 'Open project')}</Button>}
              <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}><Pencil className="h-4 w-4" /> {tr('Ubah', 'Edit')}</Button>
              <Button size="sm" variant="outline" disabled={busy} title={tr('Menyalin profil, produk, knowledge, dan pengaturan', 'Copies profile, products, knowledge and settings')}
                onClick={() => act(() => duplicateProject(project.id), tr('Salinan dibuat dengan Autopilot mati', 'Copy created with Autopilot off'))}>
                <Copy className="h-4 w-4" /> {tr('Duplikat', 'Duplicate')}
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(async () => download(await exportProject(project.id), `project-${project.name}`))}><Download className="h-4 w-4" /> {tr('Ekspor', 'Export')}</Button>
          {!archived && <Button size="sm" variant="ghost" disabled={busy} onClick={archive}><Archive className="h-4 w-4" /> {tr('Arsipkan', 'Archive')}</Button>}
          <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={onDelete}><Trash2 className="h-4 w-4" /> {tr('Hapus', 'Delete')}</Button>
        </div>
      </article>
    </Card>
  );
}

function DeleteDialog({ project, busy, onClose, onDelete }: { project: Brand; busy: boolean; onClose: () => void; onDelete: () => void }) {
  const [typed, setTyped] = useState('');
  const counts = useLiveQuery(async () => {
    const of = (t: string) => db.table(t).where('brandId').equals(project.id).count();
    return { products: await of('products'), knowledge: await of('knowledge'), posts: await of('posts'), media: await of('media'), accounts: await of('accounts') };
  }, [project.id]);
  const match = typed.trim() === project.name.trim();
  return (
    <Dialog open onClose={onClose} title={tr(`Hapus "${project.name}"?`, `Delete "${project.name}"?`)}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (match && !busy) onDelete(); }}>
        <p className="text-sm">
          {tr('Tindakan ini permanen. Ekspor dulu bila Anda mungkin membutuhkannya lagi. Postingan yang sudah terbit di media sosial tidak ikut terhapus.',
            'This is permanent. Export it first if you may need it again. Posts that are already live on social media are not removed.')}
        </p>
        {counts && <p className="rounded-md bg-muted px-3 py-2 text-sm">
          {tr(`Akan dihapus: ${counts.products} produk, ${counts.knowledge} knowledge, ${counts.posts} postingan, ${counts.media} media, ${counts.accounts} akun, serta riwayat pelanggan WhatsApp.`,
            `Will be deleted: ${counts.products} products, ${counts.knowledge} knowledge entries, ${counts.posts} posts, ${counts.media} media, ${counts.accounts} accounts, and the WhatsApp customer history.`)}
        </p>}
        <Field label={tr(`Ketik nama project untuk melanjutkan: ${project.name}`, `Type the project name to continue: ${project.name}`)}>
          <Input data-autofocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr('Batal', 'Cancel')}</Button>
          <Button type="submit" variant="destructive" disabled={!match || busy}>{busy ? tr('Menghapus…', 'Deleting…') : tr('Hapus permanen', 'Delete permanently')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Only for the question; importProject validates the whole file itself. */
async function peek(file: File): Promise<{ id?: string; name: string }> {
  try {
    const p = (JSON.parse(await file.text()) as { project?: { id?: unknown; name?: unknown } }).project;
    return { id: typeof p?.id === 'string' ? p.id : undefined, name: typeof p?.name === 'string' ? p.name : file.name };
  } catch {
    return { name: file.name };
  }
}

export function ProjectManagerPage() {
  const { settings } = useSettings();
  const toast = useToast();
  const projects = useLiveQuery(() => db.brands.orderBy('name').toArray(), []);
  const [editing, setEditing] = useState<Brand | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Brand | null>(null);
  const [incoming, setIncoming] = useState<{ file: File; name: string; existing?: Brand } | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useNewRequest('projects', () => setEditing('new'));

  const act: Act = async (work, done) => {
    setBusy(true);
    try {
      await work();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(problemText(e), 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (!projects || !settings) return <Loading />;

  const current = projects.filter((p) => !p.archivedAt);
  const archived = projects.filter((p) => p.archivedAt);
  const active = current.find((p) => p.id === settings.activeBrandId) ?? current[0];
  const choose = async (file: File | undefined) => {
    if (!file) return;
    const { id, name } = await peek(file);
    setIncoming({ file, name, existing: projects.find((p) => p.id === id) });
  };
  const runImport = (as: 'new' | 'replace') => act(async () => {
    const r = await importProject(incoming!.file, { as });
    setIncoming(null);
    toast(tr(`"${r.project.name}" diimpor: ${r.counts.products} produk, ${r.counts.knowledge} knowledge, ${r.counts.posts} postingan`,
      `"${r.project.name}" imported: ${r.counts.products} products, ${r.counts.knowledge} knowledge entries, ${r.counts.posts} posts`));
  });
  const grid = (list: Brand[]) => (
    <div className="grid gap-4 md:grid-cols-2">
      {list.map((p) => (
        <ProjectCard key={p.id} project={p} active={p.id === active?.id} busy={busy} act={act} onEdit={() => setEditing(p)} onDelete={() => setDeleting(p)} />
      ))}
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        description={tr('Satu project untuk satu usaha. Produk, knowledge, akun, jadwal, dan pengaturan tiap project terpisah.', 'One project for one business. Products, knowledge, accounts, schedule and settings of each project are separate.')}
        actions={
          <>
            <Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> {tr('Project baru', 'New project')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => picker.current?.click()}><Upload className="h-4 w-4" /> {tr('Impor project', 'Import project')}</Button>
            <Button variant="outline" disabled={busy} title={tr('Semua project tanpa API key', 'All projects, without API keys')}
              onClick={() => act(async () => download(await exportAll(), 'socialpilot-backup'), tr('Cadangan dibuat tanpa API key', 'Backup created without API keys'))}>
              <HardDriveDownload className="h-4 w-4" /> {tr('Cadangkan semua', 'Back up all')}
            </Button>
            <input ref={picker} type="file" hidden aria-label={tr('Berkas project', 'Project file')} accept="application/json,.json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void choose(f); }} />
          </>
        }
      />
      {busy && <p role="status" className="text-sm text-muted-foreground">{tr('Memproses…', 'Working…')}</p>}
      {current.length ? grid(current) : <Empty title={tr('Belum ada project', 'No project yet')} action={<Button onClick={() => setEditing('new')}>{tr('Buat project', 'Create project')}</Button>} />}
      {archived.length > 0 && (
        <section className="space-y-3" aria-label={tr('Arsip', 'Archive')}>
          <h2 className="text-base font-semibold">{tr('Arsip', 'Archive')} ({archived.length})</h2>
          {grid(archived)}
        </section>
      )}

      <Dialog size="lg" open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? tr('Project baru', 'New project') : tr('Ubah project', 'Edit project')}>
        {editing && (
          <ProjectForm key={editing === 'new' ? 'new' : editing.id} project={editing === 'new' ? undefined : editing} onCancel={() => setEditing(null)}
            submitLabel={editing === 'new' ? tr('Buat dan buka', 'Create and open') : undefined}
            onSaved={async (id) => {
              if (editing === 'new') await switchProject(id);
              setEditing(null);
              toast(editing === 'new' ? tr('Project dibuat. Autopilot masih mati.', 'Project created. Autopilot is still off.') : tr('Project disimpan', 'Project saved'));
            }} />
        )}
      </Dialog>
      {deleting && (
        <DeleteDialog project={deleting} busy={busy} onClose={() => setDeleting(null)}
          onDelete={async () => { if (await act(() => deleteProject(deleting.id), tr('Project dihapus', 'Project deleted'))) setDeleting(null); }} />
      )}
      <Dialog open={!!incoming} onClose={() => setIncoming(null)} title={tr('Impor project', 'Import project')}>
        {incoming && (
          <div className="space-y-4 text-sm">
            <p className="break-words"><strong>{incoming.name}</strong></p>
            <p>{tr('Autopilot dimatikan dan postingan yang belum terbit menjadi draf, sehingga tidak ada yang terbit sendiri.', 'Autopilot is switched off and unpublished posts become drafts, so nothing is published by itself.')}</p>
            {incoming.existing && (
              <p className="rounded-md bg-warning/10 px-3 py-2">
                {tr(`Project ini sudah ada sebagai "${incoming.existing.name}". Mengganti akan menghapus isi yang sekarang dan memakai isi berkas.`,
                  `This project already exists as "${incoming.existing.name}". Replacing removes its current contents and uses the file.`)}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setIncoming(null)}>{tr('Batal', 'Cancel')}</Button>
              {incoming.existing && <Button variant="destructive" disabled={busy} onClick={() => runImport('replace')}>{tr('Ganti isi project', 'Replace contents')}</Button>}
              <Button data-autofocus disabled={busy} onClick={() => runImport('new')}>{tr('Impor sebagai project baru', 'Import as a new project')}</Button>
            </div>
          </div>
        )}
      </Dialog>
      <p className="text-sm text-muted-foreground">
        {tr('Ekspor dan cadangan tidak berisi API key maupun chat pelanggan WhatsApp. ', 'Exports and backups contain no API keys and no WhatsApp customer chats. ')}
        <a className="font-medium text-primary hover:underline" href="#/settings">{tr('Pulihkan cadangan lengkap di Pengaturan', 'Restore a full backup in Settings')}</a>
      </p>
    </div>
  );
}
