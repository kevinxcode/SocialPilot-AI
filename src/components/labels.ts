import { currentLang, locale, tr } from '@/i18n';
import { CONTENT_TYPES } from '@/services/content/prompts';
import type { Tone } from '@/components/ui';
import type { AgentId, AgentRun } from '@/types/models';

const AGENTS: Record<AgentId, [string, string]> = {
  supervisor: ['Supervisor', 'Supervisor'],
  researcher: ['Peneliti', 'Researcher'],
  audience: ['Audiens', 'Audience'],
  strategist: ['Strategi', 'Strategist'],
  writer: ['Penulis', 'Writer'],
  knowledge: ['Pengetahuan', 'Knowledge'],
  editor: ['Editor', 'Editor'],
  factchecker: ['Pemeriksa fakta', 'Fact checker'],
  platform: ['Penyesuai platform', 'Platform'],
  visual: ['Visual', 'Visual'],
  publisher: ['Penerbit', 'Publisher'],
  analyst: ['Analis', 'Analyst'],
  'wa-supervisor': ['Supervisor WhatsApp', 'WhatsApp supervisor'],
  'wa-service': ['Layanan WhatsApp', 'WhatsApp service'],
  'wa-sales': ['Penjualan WhatsApp', 'WhatsApp sales'],
  'wa-support': ['Bantuan WhatsApp', 'WhatsApp support'],
  'wa-validator': ['Pemeriksa WhatsApp', 'WhatsApp validator'],
  product: ['Produk', 'Product'],
};
export const agentName = (id: AgentId) => (AGENTS[id] ? tr(...AGENTS[id]) : id);
export const AGENT_IDS = Object.keys(AGENTS) as AgentId[];

const RUN: Record<AgentRun['status'], { tone: Tone; name: [string, string] }> = {
  completed: { tone: 'success', name: ['Selesai', 'Completed'] },
  rejected: { tone: 'warning', name: ['Ditolak', 'Rejected'] },
  failed: { tone: 'danger', name: ['Gagal', 'Failed'] },
  skipped: { tone: 'default', name: ['Dilewati', 'Skipped'] },
};
export const RUN_STATUSES = Object.keys(RUN) as AgentRun['status'][];
export const runStatus = (s: AgentRun['status']) => ({ tone: RUN[s].tone, text: tr(...RUN[s].name) });

export function contentTypeName(id: string): string {
  const c = CONTENT_TYPES.find((x) => x.id === id);
  return c ? (currentLang() === 'en' ? c.en : c.id_) : id;
}

export const noData = () => tr('Belum ada data', 'No data yet');

/** "5 menit lalu" / "dalam 2 jam" */
export function relativeTime(at: number, now = Date.now()): string {
  const f = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const min = Math.round((at - now) / 60_000);
  if (Math.abs(min) < 60) return f.format(min, 'minute');
  if (Math.abs(min) < 36 * 60) return f.format(Math.round(min / 60), 'hour');
  return f.format(Math.round(min / 1440), 'day');
}

export const usd = (n: number) => `$${n.toFixed(n && n < 0.01 ? 4 : 2)}`;
export const number = (n: number, digits = 1) => n.toLocaleString(locale(), { maximumFractionDigits: digits });
