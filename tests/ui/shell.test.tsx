import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, readHash } from '@/dashboard/App';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Dialog, Field, NumberInput, Tabs, ToastProvider } from '@/components/ui';
import { db, resetDb } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';

beforeEach(async () => {
  await chrome.storage.local.clear();
  await resetDb();
  localStorage.clear();
  location.hash = '';
  document.documentElement.lang = 'id';
});

/** The app without a cloud account, on a page. */
async function open(hash = '') {
  location.hash = hash;
  await chrome.storage.local.set({ cloudGateSkipped: true });
  render(<App />);
  return screen.findByRole('button', { name: 'Jeda semua' }, { timeout: 4000 });
}

describe('routing', () => {
  test('page, query and unknown pages', () => {
    expect(readHash('')).toBe('dashboard');
    expect(readHash('#/projects?new')).toBe('projects');
    expect(readHash('#/studio?x=y&z=1')).toBe('studio');
    expect(readHash('#/tidak-ada')).toBeNull();
    expect(readHash('#/constructor')).toBeNull();
  });

  test('unknown page explains itself and leads back', async () => {
    await open('#/tidak-ada');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Halaman tidak ditemukan');
    fireEvent.click(screen.getByRole('button', { name: 'Ke dasbor' }));
    expect(location.hash).toBe('#/dashboard');
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toBe('Halaman tidak ditemukan');
  });
});

describe('shell', () => {
  test('starting creates one project and opens it', async () => {
    await open('#/tidak-ada');
    const brand = await db.brands.toCollection().first();
    expect(await getSettings()).toMatchObject({ homeProjectId: brand!.id, activeBrandId: brand!.id });
  });

  test('pause all asks first, shows a banner, and can be resumed', async () => {
    fireEvent.click(await open('#/tidak-ada'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Batal' }));
    expect((await getSettings()).automation.pausedAll).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Jeda semua' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Jeda semua' }));
    await screen.findByText(/Semua otomatisasi di semua project sedang dijeda/);
    expect((await getSettings()).automation.pausedAll).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Lanjutkan' }));
    await waitFor(() => expect(screen.queryByText(/Semua otomatisasi di semua project sedang dijeda/)).toBeNull());
    expect((await getSettings()).automation.pausedAll).toBe(false);
  });

  test('a menu group stays closed after a reload', async () => {
    await open('#/tidak-ada');
    const group = () => screen.getAllByRole('button', { name: /^Sistem$/i })[0];
    expect(group().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(group());
    expect(group().getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('sidebarClosedGroups')).toBeTruthy();
  });

  test('mobile menu opens and Esc closes it', async () => {
    await open('#/tidak-ada');
    const menu = screen.getByRole('button', { name: 'Buka menu' });
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(menu.getAttribute('aria-expanded')).toBe('false'));
  });
});

describe('components', () => {
  function DialogDemo() {
    const [show, setShow] = useState(false);
    return (
      <>
        <button onClick={() => setShow(true)}>buka</button>
        <Dialog open={show} onClose={() => setShow(false)} title="Judul">
          <button>isi</button>
        </Dialog>
      </>
    );
  }
  test('dialog takes focus, closes on Esc and gives focus back', async () => {
    render(<ToastProvider><DialogDemo /></ToastProvider>);
    const opener = screen.getByText('buka');
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Judul' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  test('number input saves on blur/Enter only when valid', () => {
    const commit = vi.fn();
    render(<Field label="Target"><NumberInput value={5} min={1} max={20} onCommit={commit} /></Field>);
    const input = screen.getByLabelText('Target');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.change(input, { target: { value: '99' } });
    expect(commit).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('1–20');
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(12);
  });

  test('tabs move with the arrow keys', () => {
    const change = vi.fn();
    render(<Tabs label="Tab" value="a" onChange={change} items={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'A' }), { key: 'ArrowRight' });
    expect(change).toHaveBeenCalledWith('b');
  });

  test('a page that crashes shows a reload action', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = () => {
      throw new Error('rusak');
    };
    act(() => void render(<ErrorBoundary><Broken /></ErrorBoundary>));
    expect(screen.getByRole('button', { name: /Muat ulang/ })).toBeTruthy();
    quiet.mockRestore();
  });
});
