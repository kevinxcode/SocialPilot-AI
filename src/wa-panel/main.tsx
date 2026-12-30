import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ExternalLink, MessageCircle } from 'lucide-react';
import '@/index.css';
import { LoginGate } from '@/components/LoginGate';
import { ToastProvider } from '@/components/ui';
import { useSettings, useTheme } from '@/hooks/useSettings';
import { WhatsAppPage } from '@/pages/WhatsApp';
import { prepareProjects } from '@/dashboard/prepare';

function Panel() {
  const { settings } = useSettings();
  useTheme(settings?.theme);
  useEffect(() => { void prepareProjects(); }, []);
  return (
    <ToastProvider>
      <LoginGate mode="dashboard">
        <main className="space-y-4 p-3">
          <header className="flex items-center justify-between gap-2">
            <strong className="flex items-center gap-2 text-base"><MessageCircle size={18} className="text-success" />WhatsApp AI</strong>
            <a className="flex items-center gap-1 text-sm text-primary" target="_blank" rel="noreferrer" href="../dashboard/index.html#/whatsapp">
              {settings?.language === 'en' ? 'Dashboard' : 'Dasbor'}<ExternalLink size={14} />
            </a>
          </header>
          <WhatsAppPage compact />
        </main>
      </LoginGate>
    </ToastProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Panel />);
