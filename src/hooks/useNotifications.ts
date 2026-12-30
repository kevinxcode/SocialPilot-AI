import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { agentName } from '@/components/labels';
import { currentLang, tr } from '@/i18n';
import type { PageId } from '@/layouts/Sidebar';
import { platformLabel } from '@/lib/platform';
import { PROVIDER_LABELS } from '@/services/ai/providers';
import { projectConflicts } from '@/services/knowledge/retrieve';
import type { KnowledgeConflict } from '@/services/knowledge/conflicts';
import { db } from '@/services/storage/db';
import { whatsappSummary } from '@/services/whatsapp/summary';
import type { Account, AgentRun, BrandKnowledge, FbGroup, Post, Product, ProviderStatus, Settings, TopicCandidate } from '@/types/models';
import { useProject } from './useProject';

const DAY = 86_400_000;
const KEY = 'dismissedNotices';
/** Fewer usable topics than this is reported while autopilot is on. */
export const LOW_TOPICS = 3;
/** Prices are confirmed again after this many days. */
export const PRICE_CHECK_DAYS = 90;

export interface Notice {
  /** changes when something new happens, so a dismissed notice comes back only for a new event */
  id: string;
  tone: 'danger' | 'warning' | 'info';
  title: string;
  detail: string;
  at?: number;
  page: PageId;
  action: string;
}

export interface NoticeInput {
  now: number;
  settings: Settings;
  posts: Post[];
  runs: AgentRun[];
  knowledge: BrandKnowledge[];
  products: Product[];
  topics: TopicCandidate[];
  accounts: Account[];
  groups: FbGroup[];
  providers: ProviderStatus[];
  /** different prices for the same thing in the project's sources */
  conflicts?: KnowledgeConflict[];
  /** undefined = not known (yet) */
  whatsapp?: { needsAdmin: number; newLeads: number };
}

export const usableTopics = (topics: TopicCandidate[], now: number) =>
  topics.filter((t) => ['new', 'approved'].includes(t.status) && !(t.expiresAt && t.expiresAt < now));

export const needsPriceCheck = (p: Product, now: number) =>
  p.active && !!p.pricing?.trim() && (!p.verifiedAt || p.verifiedAt < now - PRICE_CHECK_DAYS * DAY);

/** Everything that needs the user, derived from real rows of one project (nothing is stored). */
export function buildNotices(i: NoticeInput): Notice[] {
  const out: Notice[] = [];
  const failures = new Map<string, Post[]>();
  for (const p of i.posts) {
    if (p.status !== 'failed' || p.updatedAt < i.now - 7 * DAY) continue;
    const k = `${p.platform}:${(p.error ?? '').slice(0, 80)}`;
    failures.set(k, [...(failures.get(k) ?? []), p]);
  }
  for (const [k, list] of failures) {
    const at = Math.max(...list.map((p) => p.updatedAt));
    const name = platformLabel(list[0].platform);
    out.push({
      id: `posts:${k}:${at}`, tone: 'danger', at, page: 'calendar', action: tr('Lihat & coba lagi', 'View & retry'),
      title: tr(`${list.length} postingan ${name} gagal terbit`, `${list.length} ${name} post(s) failed`),
      detail: list[0].error || tr('Penyebab tidak tercatat', 'No reason was recorded'),
    });
  }
  const agents = new Map<string, AgentRun[]>();
  for (const r of i.runs) if (r.status === 'failed' && r.at > i.now - DAY) agents.set(r.agent, [...(agents.get(r.agent) ?? []), r]);
  for (const list of agents.values()) {
    const last = list.reduce((a, b) => (b.at > a.at ? b : a));
    out.push({
      id: `agent:${last.agent}:${last.at}`, tone: 'warning', at: last.at, page: 'activity', action: tr('Lihat aktivitas', 'View activity'),
      title: tr(`Agen ${agentName(last.agent)} gagal ${list.length}× dalam 24 jam`, `${agentName(last.agent)} agent failed ${list.length}× in 24 h`),
      detail: last.note,
    });
  }
  for (const s of i.providers) {
    if (s.lastTestOk !== false || !i.settings.providers[s.id]?.enabled) continue;
    out.push({
      id: `ai:${s.id}:${(s.lastTestMessage ?? '').slice(0, 80)}`, tone: 'danger', page: 'providers', action: tr('Periksa penyedia AI', 'Check AI provider'),
      title: tr(`${PROVIDER_LABELS[s.id]} tidak bisa dihubungi pada uji terakhir`, `${PROVIDER_LABELS[s.id]} failed its last test`),
      detail: s.lastTestMessage ?? '',
    });
  }
  for (const a of i.accounts) {
    if (a.lastCheckOk !== false) continue;
    out.push({
      id: `account:${a.id}:${a.lastCheckAt ?? 0}`, tone: 'danger', at: a.lastCheckAt, page: 'accounts', action: tr('Periksa akun', 'Check account'),
      title: tr(`Akun ${platformLabel(a.platform)} perlu diperiksa`, `${platformLabel(a.platform)} account needs a check`),
      detail: a.lastCheckMessage ?? '',
    });
  }
  const off = i.groups.filter((g) => !g.enabled && g.disabledReason);
  if (off.length)
    out.push({
      id: `groups:${off.map((g) => g.id).sort().join(',')}`, tone: 'warning', page: 'groups', action: tr('Buka grup', 'Open groups'),
      title: tr(`${off.length} grup Facebook dimatikan otomatis`, `${off.length} Facebook group(s) were switched off`),
      detail: `${off[0].name}: ${off[0].disabledReason}`,
    });
  if (i.whatsapp?.needsAdmin)
    out.push({
      id: `wa-admin:${i.whatsapp.needsAdmin}`, tone: 'danger', page: 'whatsapp', action: tr('Buka percakapan', 'Open conversations'),
      title: tr(`${i.whatsapp.needsAdmin} percakapan WhatsApp menunggu admin`, `${i.whatsapp.needsAdmin} WhatsApp conversation(s) need you`),
      detail: tr('AI menyerahkan percakapan ini kepada Anda.', 'The AI handed these conversations over to you.'),
    });
  if (i.whatsapp?.newLeads)
    out.push({
      id: `wa-leads:${i.whatsapp.newLeads}`, tone: 'info', page: 'wa-leads', action: tr('Lihat calon pelanggan', 'View leads'),
      title: tr(`${i.whatsapp.newLeads} calon pelanggan baru dari WhatsApp`, `${i.whatsapp.newLeads} new WhatsApp lead(s)`),
      detail: tr('Mereka tertarik dan belum ditindaklanjuti.', 'They are interested and were not followed up yet.'),
    });
  const expired = i.knowledge.filter((k) => k.expiresAt && k.expiresAt < i.now && (k.approvalStatus ?? 'approved') === 'approved');
  if (expired.length)
    out.push({
      id: `knowledge:${expired.length}:${Math.max(...expired.map((k) => k.expiresAt!))}`, tone: 'warning', page: 'training', action: tr('Perbarui pengetahuan', 'Update knowledge'),
      title: tr(`${expired.length} pengetahuan sudah kedaluwarsa`, `${expired.length} knowledge item(s) expired`),
      detail: expired.slice(0, 3).map((k) => k.title).join(', '),
    });
  for (const c of i.conflicts ?? []) {
    const values = [...new Set(c.prices.map((p) => p.price))];
    const name = i.products.find((p) => p.id === c.productId)?.name ?? '';
    const subject = [name, c.label].filter(Boolean).join(' · ') || c.prices[0].title;
    out.push({
      id: `conflict:${c.productId ?? ''}:${c.label}:${[...values].sort().join('|')}`, tone: 'danger', page: 'training', action: tr('Perbaiki harga', 'Fix the price'),
      title: tr(`Harga berbeda untuk ${subject}: ${values.join(' / ')}`, `Different prices for ${subject}: ${values.join(' / ')}`),
      detail: tr('Sumbernya: ', 'Sources: ') + c.prices.map((p) => `${p.title} (${p.price})`).join(', '),
    });
  }
  const prices = i.products.filter((p) => needsPriceCheck(p, i.now));
  if (prices.length)
    out.push({
      id: `prices:${prices.map((p) => `${p.id}@${p.updatedAt}`).sort().join(',')}`, tone: 'warning', page: 'products', action: tr('Periksa harga', 'Check prices'),
      title: tr(`${prices.length} harga produk perlu dikonfirmasi`, `${prices.length} product price(s) need confirmation`),
      detail: prices.slice(0, 3).map((p) => p.name).join(', '),
    });
  const { autopilot, strategy } = i.settings;
  const left = usableTopics(i.topics, i.now).length;
  if (autopilot.enabled && !autopilot.paused && strategy.researchFirst && left < LOW_TOPICS)
    out.push({
      id: `topics:${left}`, tone: 'info', page: 'research', action: tr('Cari topik', 'Find topics'),
      title: left ? tr(`Tinggal ${left} topik siap pakai`, `Only ${left} usable topic(s) left`) : tr('Topik siap pakai habis', 'No usable topics left'),
      detail: tr('Tambah topik supaya autopilot tidak mengulang bahasan.', 'Add topics so autopilot does not repeat itself.'),
    });
  const rank = { danger: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone] || (b.at ?? 0) - (a.at ?? 0));
}

const readDismissed = async () => ((await chrome.storage.local.get(KEY))[KEY] as string[] | undefined) ?? [];

/** Notices of the open project. `visible` leaves out the dismissed ones. */
export function useNotifications() {
  const { settings, projectId, owns, ready } = useProject();
  const [dismissed, setDismissed] = useState<string[]>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const read = () => void readDismissed().then(setDismissed);
    read();
    const on = (c: Record<string, chrome.storage.StorageChange>) => {
      if (c[KEY]) read();
    };
    chrome.storage.onChanged.addListener(on);
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      chrome.storage.onChanged.removeListener(on);
      clearInterval(timer);
    };
  }, []);
  const rows = useLiveQuery(async () => {
    if (!ready) return undefined;
    const mine = <T extends { brandId?: string }>(list: T[]) => list.filter(owns);
    const [posts, runs, knowledge, products, topics, accounts, groups, providers] = await Promise.all([
      db.posts.where('status').equals('failed').toArray(), db.agentRuns.where('at').above(now - DAY).toArray(), db.knowledge.toArray(), db.products.toArray(),
      db.topicCandidates.toArray(), db.accounts.toArray(), db.groups.toArray(), db.providers.toArray(),
    ]);
    return {
      posts: mine(posts), runs: mine(runs), knowledge: mine(knowledge), products: mine(products), topics: mine(topics), accounts: mine(accounts),
      groups: mine(groups), providers,
    };
  }, [ready, owns, now]);
  // Its own query: a problem in the WhatsApp store must not hide the other notices.
  const whatsapp = useLiveQuery(() => (projectId ? whatsappSummary(projectId).catch(() => undefined) : undefined), [projectId, now]);
  // Reads knowledge and products itself, so it refreshes when they change.
  const conflicts = useLiveQuery(() => (projectId ? projectConflicts(projectId).catch(() => undefined) : undefined), [projectId]);
  const lang = settings?.language ?? currentLang();
  const all = useMemo(
    () => (rows && settings ? buildNotices({ ...rows, settings, whatsapp, conflicts, now }) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lang: the texts are translated while building
    [rows, settings, whatsapp, conflicts, now, lang],
  );
  const save = useCallback(async (change: (ids: string[]) => string[]) => {
    const next = change(await readDismissed()).slice(-300);
    await chrome.storage.local.set({ [KEY]: next });
    setDismissed(next);
  }, []);
  // The same event can happen in two projects, so what is remembered carries the project.
  const mark = useCallback((id: string) => `${projectId ?? ''}|${id}`, [projectId]);
  const isDismissed = useCallback((n: Notice) => !!dismissed?.includes(mark(n.id)), [dismissed, mark]);
  return {
    /** undefined while loading */
    all: dismissed ? all : undefined,
    visible: dismissed && all ? all.filter((n) => !isDismissed(n)) : [],
    isDismissed,
    dismiss: (ids: string[]) => save((s) => [...new Set([...s, ...ids.map(mark)])]),
    restore: (ids: string[]) => save((s) => s.filter((x) => !ids.map(mark).includes(x))),
  };
}
