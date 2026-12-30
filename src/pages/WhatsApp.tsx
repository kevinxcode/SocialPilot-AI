import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Empty, PageSkeleton, Tabs } from '@/components/ui';
import { useSettings } from '@/hooks/useSettings';
import { db } from '@/services/storage/db';
import { updateSettings } from '@/services/storage/settings';
import { WhatsAppInbox } from './WhatsAppInbox';
import { WhatsAppCustomers } from './WhatsAppCustomers';
import { WhatsAppLeads } from './WhatsAppLeads';
import { WhatsAppSettings } from './WhatsAppSettings';
import { SessionBanner, type WaContext, type WaView } from './WhatsAppParts';

const PAGE: Record<WaView, string> = { inbox: 'whatsapp', customers: 'wa-customers', leads: 'wa-leads', settings: 'wa-settings' };

/** WhatsApp of the open project. In the dashboard each view is a menu page; the side panel (compact) has its own tabs. */
export function WhatsAppPage({ view = 'inbox', compact = false }: { view?: WaView; compact?: boolean }) {
  const { settings, update } = useSettings();
  const brands = useLiveQuery(async () => (await db.brands.orderBy('name').toArray()).filter((b) => !b.archivedAt), []);
  const [tab, setTab] = useState(view);
  const [chat, setChat] = useState<string>();
  useEffect(() => setTab(view), [view]);
  if (!settings || !brands) return <PageSkeleton />;
  const id = settings.language !== 'en';
  const t = (a: string, b: string) => (id ? a : b);
  const brand = brands.find((b) => b.id === (settings.activeBrandId || settings.homeProjectId)) ?? brands[0];
  const link = (hash: string) => (compact ? { href: '../dashboard/index.html' + hash, target: '_blank', rel: 'noreferrer' } : { href: hash });
  if (!brand) {
    return <Empty title={t('Belum ada project', 'No project yet')} action={<a className="font-medium text-primary underline" {...link('#/projects?new')}>{t('Tambah project', 'Add a project')}</a>} />;
  }
  const ctx: WaContext = {
    brand, settings, id, t, compact, link,
    save: async (patch) => {
      await updateSettings({ whatsapp: patch }, brand.id);
      await update({}); // reads the saved settings back
    },
    go: (next, conversationId) => {
      if (compact) { setChat(conversationId); setTab(next); }
      else location.hash = `#/${PAGE[next]}${conversationId ? `?chat=${conversationId}` : ''}`;
    },
  };
  const wanted = chat ?? new URLSearchParams(location.hash.split('?')[1] ?? '').get('chat') ?? undefined;
  return (
    <div className="space-y-4 break-words text-sm">
      {compact && (
        <>
          <p className="text-muted-foreground">Project: <strong className="text-foreground">{brand.name}</strong></p>
          <Tabs label="WhatsApp" value={tab} onChange={(v) => { setChat(undefined); setTab(v); }} items={[
            { value: 'inbox', label: t('Kotak masuk', 'Inbox') }, { value: 'customers', label: t('Pelanggan', 'Customers') },
            { value: 'leads', label: 'Leads' }, { value: 'settings', label: t('Pengaturan', 'Settings') },
          ]} />
        </>
      )}
      <SessionBanner brand={brand} t={t} />
      {settings.automation.pausedAll && (
        <p role="status" className="rounded-lg bg-warning/10 p-3 text-warning">{t('Semua automation dijeda. Autopilot WhatsApp tidak dapat berjalan.', 'All automation is paused. WhatsApp Autopilot cannot run.')}</p>
      )}
      {/* A new key per project: a draft or an open chat never carries over to another project. */}
      {tab === 'inbox' && <WhatsAppInbox key={brand.id} ctx={ctx} wanted={wanted} />}
      {tab === 'customers' && <WhatsAppCustomers key={brand.id} ctx={ctx} />}
      {tab === 'leads' && <WhatsAppLeads key={brand.id} ctx={ctx} />}
      {tab === 'settings' && <WhatsAppSettings key={brand.id} ctx={ctx} />}
      {tab !== 'inbox' && compact && <Button variant="outline" onClick={() => setTab('inbox')}>{t('Kembali ke kotak masuk', 'Back to inbox')}</Button>}
    </div>
  );
}
