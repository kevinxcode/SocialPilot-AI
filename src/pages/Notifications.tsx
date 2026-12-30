import { useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCheck, Info, X } from 'lucide-react';
import { Button, Card, Empty, PageHeader, PageSkeleton, Tabs } from '@/components/ui';
import { relativeTime } from '@/components/labels';
import { useNotifications, type Notice } from '@/hooks/useNotifications';
import { tr } from '@/i18n';
import type { Navigate } from '@/layouts/Sidebar';

const ICON = { danger: [AlertCircle, 'text-destructive'], warning: [AlertTriangle, 'text-warning'], info: [Info, 'text-info'] } as const;

export function NoticeRow({ n, navigate, onDismiss, onRestore }: { n: Notice; navigate: Navigate; onDismiss?: () => void; onRestore?: () => void }) {
  const [Icon, color] = ICON[n.tone];
  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-hidden />
      <div className="min-w-0 flex-1 basis-52">
        <div className="text-sm font-medium">{n.title}</div>
        {n.detail && <p className="line-clamp-3 text-xs text-muted-foreground">{n.detail}</p>}
        {n.at ? <p className="text-xs text-muted-foreground">{relativeTime(n.at)}</p> : null}
      </div>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="outline" onClick={() => navigate(n.page)}>
          {n.action}
        </Button>
        {onDismiss && (
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tr(`Sembunyikan: ${n.title}`, `Dismiss: ${n.title}`)} onClick={onDismiss}>
            <X className="h-4 w-4" />
          </Button>
        )}
        {onRestore && (
          <Button size="sm" variant="ghost" onClick={onRestore}>
            {tr('Tampilkan lagi', 'Restore')}
          </Button>
        )}
      </div>
    </li>
  );
}

export function NotificationsPage({ navigate }: { navigate: Navigate }) {
  const { all, visible, isDismissed, dismiss, restore } = useNotifications();
  const [view, setView] = useState<'new' | 'hidden'>('new');
  if (!all) return <PageSkeleton />;
  const hidden = all.filter(isDismissed);
  const list = view === 'new' ? visible : hidden;
  return (
    <div className="space-y-4">
      <PageHeader
        description={tr(
          'Hal yang perlu Anda tangani di project ini. Pemberitahuan hilang sendiri setelah masalahnya selesai, dan muncul lagi jika ada kejadian baru.',
          'What needs you in this project. A notice disappears once the problem is solved and comes back when something new happens.',
        )}
        actions={
          view === 'new' && visible.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => void dismiss(visible.map((n) => n.id))}>
              <CheckCheck className="h-4 w-4" /> {tr('Sembunyikan semua', 'Dismiss all')}
            </Button>
          )
        }
      />
      <Tabs
        label={tr('Jenis pemberitahuan', 'Notice list')}
        value={view}
        onChange={setView}
        items={[{ value: 'new', label: `${tr('Perlu perhatian', 'Needs attention')} (${visible.length})` }, { value: 'hidden', label: `${tr('Disembunyikan', 'Dismissed')} (${hidden.length})` }]}
      />
      {list.length === 0 ? (
        <Empty title={view === 'new' ? tr('Tidak ada yang perlu ditangani', 'Nothing needs you') : tr('Tidak ada yang disembunyikan', 'Nothing dismissed')}>
          {view === 'new' && tr('Kegagalan posting, harga yang belum dikonfirmasi, dan pelanggan yang menunggu admin akan muncul di sini.', 'Failed posts, unconfirmed prices and customers waiting for you appear here.')}
        </Empty>
      ) : (
        <Card className="py-1">
          <ul className="divide-y divide-border">
            {list.map((n) => (
              <NoticeRow
                key={n.id}
                n={n}
                navigate={navigate}
                {...(view === 'new' ? { onDismiss: () => void dismiss([n.id]) } : { onRestore: () => void restore([n.id]) })}
              />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
