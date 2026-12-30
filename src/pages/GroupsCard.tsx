import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, RotateCw, ChevronDown, ChevronRight, ExternalLink, Loader2, Plus, Search, Sparkles, Trash2, XCircle } from 'lucide-react';
import { Badge, Button, Card, CardTitle, Empty, Field, Input, Switch, Textarea, useConfirm, useToast } from '@/components/ui';
import { db } from '@/services/storage/db';
import { sendToSw } from '@/background/messages';
import { uid } from '@/lib/utils';
import { aiRouter } from '@/services/ai/AIRouter';
import { useProject } from '@/hooks/useProject';
import { tr } from '@/i18n';
import type { Brand, FbGroup } from '@/types/models';

export function validateGroupUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)facebook\.com$/.test(u.hostname)) return tr('URL grup harus di facebook.com', 'Group URL must be on facebook.com');
    if (!/^\/groups\/[^/]+\/?$/.test(u.pathname)) return tr('Pakai URL grup, mis. https://www.facebook.com/groups/namagrup', 'Use the group URL, e.g. https://www.facebook.com/groups/namagrup');
    return null;
  } catch {
    return tr('Isi URL lengkap yang diawali https://', 'Enter a full URL starting with https://');
  }
}

/** Parses the AI's "1, 4, 7" reply into 1-based indexes. */
export function parseIndexes(text: string): Set<number> {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  return new Set((clean.match(/\d+/g) ?? []).map(Number));
}

/** Asks the AI which groups fit the brand's audience; returns their ids. */
async function relevantGroupIds(groups: FbGroup[], b: Brand): Promise<string[]> {
  const list = groups.map((g, i) => `${i + 1}. ${g.name}`).join('\n');
  const r = await aiRouter.generate({
    projectId: b.id,
    purpose: 'interactive',
    temperature: 0,
    maxTokens: 200,
    messages: [
      {
        role: 'system',
        content:
          'You decide which Facebook groups are a good, non-spammy place for this brand to share helpful posts (its audience is actually there). Reply ONLY with the numbers of the suitable groups, comma-separated, or "none".',
      },
      { role: 'user', content: `Brand: ${b.name} (${b.industry}). ${b.description}\nAudience: ${b.audience}\n\nGroups:\n${list}` },
    ],
  });
  const nums = parseIndexes(r.text);
  return groups.filter((_g, i) => nums.has(i + 1)).map((g) => g.id);
}

type Result = { ok: boolean; message?: string };

function GroupRow({ g, busy, onRun, result, checked, onToggle }: { g: FbGroup; busy: string | null; onRun: (id: string, k: 'check' | 'dry') => void; result?: Result; checked: boolean; onToggle: () => void }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const status = result ?? (g.lastCheckOk === undefined ? undefined : { ok: g.lastCheckOk, message: g.lastCheckMessage });
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center gap-3">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={checked} onChange={onToggle} aria-label={tr(`Pilih ${g.name}`, `Select ${g.name}`)} />
        <Switch checked={g.enabled} onChange={(v) => db.groups.update(g.id, { enabled: v, ...(v ? { disabledReason: undefined } : {}) })} label={tr(`Aktifkan ${g.name}`, `Enable ${g.name}`)} />
        <button type="button" aria-expanded={open} className="flex min-w-0 flex-1 basis-40 items-center gap-1.5 text-left" onClick={() => setOpen((o) => !o)}>
          {open ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
          <span className={`truncate text-sm font-medium ${g.enabled ? '' : 'text-muted-foreground'}`} title={g.name}>
            {g.name}
          </span>
          {g.rules && <Badge>{tr('aturan', 'rules')}</Badge>}
          {status && (status.ok ? <Badge tone="success">OK</Badge> : <Badge tone="danger">{tr('pemeriksaan gagal', 'check failed')}</Badge>)}
          {g.disabledReason && !g.enabled && (
            <Badge tone="danger" title={g.disabledReason}>
              {tr('dimatikan otomatis', 'auto-off')}
            </Badge>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => onRun(g.id, 'check')}>
            {busy === `check:${g.id}` && <Loader2 className="h-3 w-3 animate-spin" />} {tr('Periksa', 'Check')}
          </Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => onRun(g.id, 'dry')}>
            {busy === `dry:${g.id}` && <Loader2 className="h-3 w-3 animate-spin" />} {tr('Uji coba', 'Dry run')}
          </Button>
          <a href={g.url} target="_blank" rel="noreferrer" aria-label={tr(`Buka ${g.name}`, `Open ${g.name}`)} className="p-2 text-muted-foreground hover:text-foreground">
            <ExternalLink className="h-4 w-4" />
          </a>
          <Button size="icon" variant="ghost" aria-label={tr(`Hapus ${g.name}`, `Delete ${g.name}`)} onClick={async () => { if (await confirm({ title: tr(`Hapus ${g.name}?`, `Remove ${g.name}?`), description: tr('Grup dihapus dari SocialPilot. Anda tetap menjadi anggota di Facebook.', 'It is removed from SocialPilot. You stay a member on Facebook.'), confirmLabel: tr('Hapus', 'Remove'), destructive: true })) await db.groups.delete(g.id); }}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {open && (
        <div className="mt-2 space-y-1 sm:ml-14">
          <Textarea
            rows={2}
            defaultValue={g.rules}
            placeholder={tr('Aturan grup yang wajib diikuti AI, mis. dilarang jualan langsung, link hanya di komentar', 'Group rules the AI must follow, e.g. no direct selling, links only in comments')}
            onBlur={(e) => e.target.value !== g.rules && db.groups.update(g.id, { rules: e.target.value })}
            aria-label={tr(`Aturan ${g.name}`, `Rules for ${g.name}`)}
          />
          {status?.message && (
            <p className={`flex items-start gap-1 text-xs ${status.ok ? 'text-success' : 'text-destructive'}`}>
              {status.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />} {status.message}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function GroupsPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { brand, projectId, owns } = useProject();
  const groups = (useLiveQuery(() => db.groups.toArray(), []) ?? []).filter(owns);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'all' | 'on' | 'off' | 'failed'>('all');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [rules, setRules] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [msg, setMsg] = useState<Result | null>(null);

  const enabledCount = groups.filter((g) => g.enabled).length;
  const failed = (g: (typeof groups)[number]) => (results[g.id] ? !results[g.id].ok : g.lastCheckOk === false);
  const failedCount = groups.filter(failed).length;
  const visible = groups
    .filter((g) => (show === 'all' || (show === 'failed' ? failed(g) : (show === 'on') === g.enabled)) && g.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));

  const wrap = async (key: string, fn: () => Promise<Result>) => {
    setBusy(key);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const scan = () =>
    wrap('scan', async () => {
      const before = new Set(await db.groups.toCollection().primaryKeys());
      const r = await sendToSw({ type: 'scanGroups' });
      // Groups found now belong to the project that asked for the scan.
      if (projectId) await db.groups.filter((g) => !g.brandId && !before.has(g.id)).modify({ brandId: projectId });
      return r;
    });
  const enableRelevant = () =>
    wrap('ai', async () => {
      if (!brand) throw new Error(tr('Buat project dulu', 'Create a project first'));
      const ids = await relevantGroupIds(groups, brand);
      await db.transaction('rw', db.groups, async () => {
        for (const g of groups) await db.groups.update(g.id, { enabled: ids.includes(g.id) });
      });
      return { ok: true, message: tr(`AI mengaktifkan ${ids.length} grup yang relevan dan mematikan ${groups.length - ids.length}.`, `AI enabled ${ids.length} relevant groups and disabled ${groups.length - ids.length}.`) };
    });
  const setAll = async (enabled: boolean) => {
    if (
      enabled &&
      !(await confirm({
        title: tr(`Aktifkan semua ${groups.length} grup?`, `Enable all ${groups.length} groups?`),
        description: tr('Autopilot boleh memposting di semua grup ini (maks. 1 postingan per grup per hari). Grup yang tidak relevan sering menghapus postingan atau melaporkannya sebagai spam.', 'Autopilot may then post in any of them (max 1 post per group per day). Unrelated groups often delete such posts or report them as spam.'),
        confirmLabel: tr('Aktifkan semua', 'Enable all'),
      }))
    )
      return;
    await db.groups.where('id').anyOf(groups.map((g) => g.id)).modify({ enabled });
  };
  const add = async () => {
    const err = validateGroupUrl(url.trim());
    if (err) return toast(err, 'err');
    if (!name.trim()) return toast(tr('Isi nama grup', 'Enter the group name'), 'err');
    await db.groups.add({ id: uid(), brandId: projectId, name: name.trim(), url: url.trim().replace(/\/$/, ''), rules: rules.trim(), enabled: true });
    setName('');
    setUrl('');
    setRules('');
    setAdding(false);
  };
  const run = async (id: string, kind: 'check' | 'dry') => {
    setBusy(`${kind}:${id}`);
    const r =
      kind === 'check'
        ? await sendToSw({ type: 'checkGroup', groupId: id })
        : await sendToSw({ type: 'dryRun', platform: 'fbgroup', groupId: id, text: 'Tes SocialPilot AI — dry run, tidak akan diposting. 🧺' });
    setResults((s) => ({ ...s, [id]: r }));
    if (kind === 'check' && !r.ok) await db.groups.update(id, { enabled: false }); // failed check → stop posting there
    setBusy(null);
  };

  const [recheck, setRecheck] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const chosen = visible.filter((g) => selected.has(g.id));
  const allVisibleSelected = visible.length > 0 && visible.every((g) => selected.has(g.id));
  const deleteSelected = async () => {
    if (!chosen.length) return;
    if (!(await confirm({ title: tr(`Hapus ${chosen.length} grup?`, `Delete ${chosen.length} group(s)?`), description: tr('Grup dihapus dari SocialPilot. Anda tetap menjadi anggota di Facebook.', 'They are removed from SocialPilot. You stay a member on Facebook.'), confirmLabel: tr('Hapus', 'Delete'), destructive: true }))) return;
    await db.groups.bulkDelete(chosen.map((g) => g.id));
    setSelected(new Set());
    toast(tr(`${chosen.length} grup dihapus`, `${chosen.length} group(s) deleted`));
  };
  const recheckFailed = async () => {
    const ids = groups.filter(failed).map((g) => g.id);
    if (!ids.length) return;
    let ok = 0;
    for (let i = 0; i < ids.length; i++) {
      setRecheck(`${i + 1}/${ids.length}`);
      setBusy(`check:${ids[i]}`);
      const r = await sendToSw({ type: 'checkGroup', groupId: ids[i] }).catch((e: Error) => ({ ok: false, message: e.message }));
      setResults((s) => ({ ...s, [ids[i]]: r }));
      if (r.ok) ok++;
      else await db.groups.update(ids[i], { enabled: false }); // still failing → autopilot must not post there
    }
    setBusy(null);
    setRecheck(null);
    setMsg({ ok: ok === ids.length, message: tr(`${ids.length} grup diperiksa ulang: ${ok} OK, ${ids.length - ok} masih gagal.`, `Re-checked ${ids.length} group(s): ${ok} OK, ${ids.length - ok} still failed.`) });
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="mb-1">{tr('Grup Facebook', 'Facebook Groups')}</CardTitle>
            <p className="max-w-2xl text-sm text-muted-foreground">
              {tr(
                'Postingan hanya dikirim ke grup yang aktif: maksimal 1 per grup per hari, jeda antargrup minimal 30 menit, dan teks tidak pernah sama. Banyak grup butuh persetujuan admin. Postingan itu tampil sebagai menunggu persetujuan.',
                'Posts go to enabled groups only: max 1 post per group per day, at least 30 min between groups, never the same text twice. Many groups need admin approval; those posts show as pending.',
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!!busy} onClick={scan}>
              {busy === 'scan' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} {tr('Cari grup yang saya ikuti', 'Find my joined groups')}
            </Button>
            <Button variant="outline" onClick={() => setAdding((a) => !a)}>
              <Plus className="h-4 w-4" /> {tr('Tambah manual', 'Add manually')}
            </Button>
          </div>
        </div>
        {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.message}</p>}
        {adding && (
          <div className="mt-4 grid gap-2 rounded-md border border-border p-3 md:grid-cols-2">
            <Field label={tr('Nama grup', 'Group name')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Pengusaha Laundry Indonesia" />
            </Field>
            <Field label={tr('URL grup', 'Group URL')}>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.facebook.com/groups/namagrup" />
            </Field>
            <div className="md:col-span-2">
              <Field label={tr('Aturan grup (diikuti AI)', 'Group rules (the AI follows these)')}>
                <Textarea rows={2} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="mis. Dilarang jualan langsung, link hanya di komentar" />
              </Field>
            </div>
            <div>
              <Button onClick={add}>{tr('Tambah grup', 'Add group')}</Button>
            </div>
          </div>
        )}
      </Card>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Cari grup…', 'Search groups…')} aria-label={tr('Cari grup', 'Search groups')} />
          <div className="flex flex-wrap rounded-md border border-border text-xs">
            {(['all', 'on', 'off', 'failed'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={show === k}
                onClick={() => setShow(k)}
                className={`px-3 py-1.5 ${show === k ? 'bg-muted font-medium' : 'text-muted-foreground'} ${k === 'failed' && failedCount ? 'text-destructive' : ''}`}
              >
                {k === 'all' ? `${tr('Semua', 'All')} ${groups.length}` : k === 'on' ? `${tr('Aktif', 'Enabled')} ${enabledCount}` : k === 'off' ? `${tr('Nonaktif', 'Disabled')} ${groups.length - enabledCount}` : `${tr('Gagal diperiksa', 'Check failed')} ${failedCount}`}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 lg:ml-auto">
            {failedCount > 0 && (
              <Button size="sm" variant="outline" className="text-destructive" disabled={!!busy} onClick={recheckFailed} title={tr('Periksa ulang setiap grup yang gagal, satu per satu', 'Run Check again on every group that failed, one by one')}>
                {recheck ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCw className="h-3 w-3" />} {recheck ? `${tr('Memeriksa', 'Checking')} ${recheck}` : `${tr('Periksa ulang yang gagal', 'Check again failed')} (${failedCount})`}
              </Button>
            )}
            <Button size="sm" disabled={!!busy || groups.length === 0} onClick={enableRelevant}>
              {busy === 'ai' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />} {tr('Aktifkan yang relevan (AI)', 'Enable relevant (AI)')}
            </Button>
            <Button size="sm" variant="outline" disabled={groups.length === 0} onClick={() => setAll(true)}>
              {tr('Aktifkan semua', 'Enable all')}
            </Button>
            <Button size="sm" variant="outline" disabled={groups.length === 0} onClick={() => setAll(false)}>
              {tr('Matikan semua', 'Disable all')}
            </Button>
          </div>
        </div>
        {visible.length === 0 ? (
          <Empty>{groups.length ? tr('Tidak ada grup yang cocok.', 'No groups match.') : tr('Belum ada grup di project ini. Klik “Cari grup yang saya ikuti”.', 'No groups in this project yet. Click “Find my joined groups”.')}</Empty>
        ) : (
          <>
          <div className="flex flex-wrap items-center gap-3 border-b border-border pb-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={allVisibleSelected}
              onChange={() => setSelected(allVisibleSelected ? new Set() : new Set(visible.map((g) => g.id)))}
              aria-label={tr('Pilih semua grup yang tampil', 'Select all shown groups')}
            />
            <span className="text-muted-foreground">{chosen.length ? `${chosen.length} ${tr('dipilih', 'selected')}` : `${tr('Pilih semua', 'Select all')} ${visible.length}`}</span>
            {chosen.length > 0 && (
              <>
                <Button size="sm" variant="outline" className="text-destructive" onClick={deleteSelected}>
                  <Trash2 className="h-3.5 w-3.5" /> {tr('Hapus yang dipilih', 'Delete selected')} ({chosen.length})
                </Button>
                <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setSelected(new Set())}>
                  {tr('Batal pilih', 'Clear')}
                </button>
              </>
            )}
          </div>
          <ul className="divide-y divide-border">
            {visible.map((g) => (
              <GroupRow
                key={g.id}
                g={g}
                busy={busy}
                onRun={run}
                result={results[g.id]}
                checked={selected.has(g.id)}
                onToggle={() => setSelected((s) => { const n = new Set(s); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}
              />
            ))}
          </ul>
          </>
        )}
      </Card>
    </div>
  );
}
