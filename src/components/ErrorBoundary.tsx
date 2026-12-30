import { Component, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { Button, Empty } from '@/components/ui';
import { tr } from '@/i18n';

/** Keeps the menu usable when one page crashes or its file cannot be loaded (e.g. right after an extension update). */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown) {
    console.error('Page crashed', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert">
        <Empty
          title={tr('Halaman ini gagal ditampilkan', 'This page could not be shown')}
          action={
            <>
              <Button onClick={() => location.reload()}>
                <RotateCw className="h-4 w-4" /> {tr('Muat ulang', 'Reload')}
              </Button>
              <Button variant="outline" onClick={() => this.setState({ error: undefined })}>
                {tr('Coba lagi', 'Try again')}
              </Button>
            </>
          }
        >
          <p>{tr('Data Anda tetap aman. Muat ulang untuk mencoba lagi.', 'Your data is safe. Reload to try again.')}</p>
          <p className="mt-1 text-xs">{this.state.error.message.slice(0, 200)}</p>
        </Empty>
      </div>
    );
  }
}
