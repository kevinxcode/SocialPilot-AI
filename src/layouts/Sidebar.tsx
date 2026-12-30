import { useEffect, useRef, useState } from 'react';
import {
  Activity, BarChart3, Bell, BookOpen, Bot, BrainCircuit, CalendarDays, Camera, ChevronDown, Clock, Cloud, FlaskConical, GraduationCap, Hash,
  Image, LayoutDashboard, Lightbulb, MessageCircle, MessageSquareText, Package, PenLine, Settings as SettingsIcon, Share2, SlidersHorizontal,
  Smile, Sparkles, Store, Target, UserRound, Users, Workflow, X, Zap,
  type LucideIcon,
} from 'lucide-react';
import { Button, useModalFocus } from '@/components/ui';
import { ProjectSwitcher } from '@/components/ProjectSwitcher';
import { cn } from '@/lib/utils';
import { tr, type TKey } from '@/i18n';

export type PageId =
  | 'dashboard' | 'activity' | 'notifications'
  | 'studio' | 'research' | 'ideas' | 'calendar' | 'scheduled' | 'media'
  | 'autopilot' | 'agents' | 'automation'
  | 'whatsapp' | 'wa-customers' | 'wa-leads' | 'training' | 'wa-settings'
  | 'projects' | 'products' | 'brand' | 'personality' | 'analytics' | 'accounts' | 'groups' | 'topics' | 'instagram'
  | 'providers' | 'models' | 'cloud' | 'settings'
  | 'onboarding';

/** `query` is added to the address as `#/page?query`. */
export type Navigate = (page: PageId, query?: string) => void;

type Group = { id: string; name: [string, string]; items: [PageId, LucideIcon][] };
export const NAV_GROUPS: Group[] = [
  { id: 'overview', name: ['Ringkasan', 'Overview'], items: [['dashboard', LayoutDashboard], ['activity', Activity], ['notifications', Bell]] },
  {
    id: 'content', name: ['Konten', 'Content'],
    items: [['studio', PenLine], ['research', FlaskConical], ['ideas', Lightbulb], ['calendar', CalendarDays], ['scheduled', Clock], ['media', Image]],
  },
  { id: 'automation', name: ['Otomatisasi', 'Automation'], items: [['autopilot', Zap], ['agents', BrainCircuit], ['automation', Workflow]] },
  {
    id: 'whatsapp', name: ['WhatsApp', 'WhatsApp'],
    items: [['whatsapp', MessageCircle], ['wa-customers', UserRound], ['wa-leads', Target], ['training', GraduationCap], ['wa-settings', MessageSquareText]],
  },
  {
    id: 'business', name: ['Bisnis', 'Business'],
    items: [
      ['projects', Store], ['products', Package], ['brand', BookOpen], ['personality', Smile], ['analytics', BarChart3], ['accounts', Share2],
      ['groups', Users], ['topics', Hash], ['instagram', Camera],
    ],
  },
  { id: 'system', name: ['Sistem', 'System'], items: [['providers', Bot], ['models', SlidersHorizontal], ['cloud', Cloud], ['settings', SettingsIcon]] },
];

const CLOSED_KEY = 'sidebarClosedGroups';
function readClosed(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

interface SidebarProps {
  page: PageId | null;
  onNavigate: Navigate;
  t: (k: TKey) => string;
  /** small screens: the menu is a drawer */
  open: boolean;
  onClose: () => void;
  /** number shown next to a page, e.g. unread notifications */
  counts?: Partial<Record<PageId, number>>;
}

function Menu({ page, onNavigate, t, counts }: Omit<SidebarProps, 'open' | 'onClose'>) {
  const [closed, setClosed] = useState(readClosed);
  const toggle = (id: string) =>
    setClosed((c) => {
      const next = c.includes(id) ? c.filter((x) => x !== id) : [...c, id];
      localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
      return next;
    });
  return (
    <nav aria-label={tr('Menu utama', 'Main menu')} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-6">
      {NAV_GROUPS.map((g) => {
        const isClosed = closed.includes(g.id);
        // The open page stays visible even when its group is collapsed.
        const items = isClosed ? g.items.filter(([id]) => id === page) : g.items;
        return (
          <div key={g.id}>
            <button
              type="button"
              aria-expanded={!isClosed}
              onClick={() => toggle(g.id)}
              className="flex w-full items-center justify-between rounded-md px-2.5 pb-1 pt-3 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              {tr(...g.name)}
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', isClosed && '-rotate-90')} aria-hidden />
            </button>
            {items.length > 0 && (
              <ul>
                {items.map(([id, Icon]) => (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(id)}
                      aria-current={page === id ? 'page' : undefined}
                      className={cn(
                        'flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm max-lg:min-h-11',
                        page === id ? 'bg-primary/10 font-medium text-primary' : 'text-foreground/85 hover:bg-muted',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{t(id)}</span>
                      {!!counts?.[id] && (
                        <span className="rounded-full bg-primary px-1.5 text-[12px] font-medium leading-5 text-primary-foreground">{counts[id]! > 99 ? '99+' : counts[id]}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function Logo() {
  return (
    <div className="flex items-center gap-2 font-semibold">
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Sparkles className="h-4 w-4" aria-hidden />
      </span>
      SocialPilot AI
    </div>
  );
}

export function Sidebar({ open, onClose, onNavigate, ...menu }: SidebarProps) {
  const drawer = useRef<HTMLDivElement>(null);
  useModalFocus(drawer, open, onClose);
  // Growing the window to desktop size replaces the drawer with the fixed sidebar.
  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 1024px)');
    const on = () => mq?.matches && onClose();
    mq?.addEventListener?.('change', on);
    return () => mq?.removeEventListener?.('change', on);
  }, [onClose]);
  const go: Navigate = (p, q) => {
    onClose();
    onNavigate(p, q);
  };
  return (
    <>
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-card lg:flex">
        <div className="px-5 pb-3 pt-4">
          <Logo />
        </div>
        <div className="px-3 pb-1">
          <ProjectSwitcher onNavigate={onNavigate} collapsed={false} />
        </div>
        <Menu {...menu} onNavigate={onNavigate} />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={onClose}>
          <div
            ref={drawer}
            role="dialog"
            aria-modal="true"
            aria-label={tr('Menu', 'Menu')}
            tabIndex={-1}
            className="flex h-full w-72 max-w-[85vw] flex-col border-r border-border bg-card outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 pl-5 pr-2 pt-2">
              <Logo />
              <Button variant="ghost" size="icon" aria-label={tr('Tutup menu', 'Close menu')} onClick={onClose}>
                <X className="h-5 w-5" />
              </Button>
            </div>
            <div className="px-3 pb-1">
              <ProjectSwitcher onNavigate={go} collapsed={false} />
            </div>
            <Menu {...menu} onNavigate={go} />
          </div>
        </div>
      )}
    </>
  );
}
