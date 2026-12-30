import { useState } from 'react';
import { Badge, Button, Card, Input } from '@/components/ui';
import { personalityPrompt } from '@/services/content/personality';
import { scopedRows } from '@/services/knowledge/retrieve';
import { isExpired, priorityOf } from '@/services/knowledge/rows';
import { listProducts } from '@/services/products/products';
import { db } from '@/services/storage/db';
import { getSettings } from '@/services/storage/settings';
import { productInfo } from '@/services/whatsapp/answer';

/** Only what the server may answer from: approved, still valid, and meant for WhatsApp. */
async function material(brandId: string) {
  const [brand, rows, products, { personality }] = await Promise.all([
    db.brands.get(brandId), scopedRows(brandId, { channel: 'whatsapp' }), listProducts(brandId, { activeOnly: true }), getSettings(brandId),
  ]);
  const active = new Set(products.map((p) => p.id));
  return {
    action: 'sync', brand, products: products.map(productInfo), personality: personalityPrompt(personality, 'chat').slice(0, 5000), assistantName: personality.assistantName.slice(0, 60),
    knowledge: rows.filter((k) => !isExpired(k) && (!k.productId || active.has(k.productId))).map((k) => ({ ...k, sourcePriority: priorityOf(k) })),
  };
}

type Status = {
  enabled: boolean;
  brandId?: string;
  contacts: {
    contact: string; admin: boolean; at: number; stopped?: boolean; reason?: string;
    messages: { text: string; fromMe: boolean }[];
  }[];
};

export function WhatsAppCloud({ brandId, id }: { brandId: string; id: boolean }) {
  const t = (a: string, b: string) => id ? a : b;
  const [token, edit] = useState('');
  const [server, show] = useState<Status>();
  const [busy, working] = useState(false);
  const [error, warn] = useState('');
  async function request(action?: 'sync' | 'enable' | 'pause' | 'takeover' | 'resume', contact?: string) {
    if (action === 'enable' && !confirm(t('Kirim balasan otomatis ke pelanggan melalui nomor bisnis yang dikonfigurasi?', 'Send automatic replies using the configured business number?'))) return;
    if (action === 'sync' && !confirm(t('Salin profil, produk, dan pengetahuan project ke server lokal? Sinkronisasi pertama mengikat nomor bisnis ini ke satu project. Autopilot akan dijeda.', 'Copy project knowledge and products to the local server? The first sync binds this business number to one project. Autopilot will pause.'))) return;
    working(true); warn('');
    try {
      if (!await chrome.permissions.request({ origins: ['http://127.0.0.1/*'] })) throw new Error(t('Izin server lokal diperlukan.', 'Local server permission required.'));
      const data = action === 'sync' ? await material(brandId) : { action, contact };
      const response = await fetch('http://127.0.0.1:8787/admin', {
        method: action ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json' },
        body: action ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error(response.status === 403 ? t('Token admin ditolak.', 'Invalid admin token.') :
        t('Perintah ditolak. Periksa profil project dan status pelanggan.', 'Command refused. Check project and customer status.'));
      show(await response.json());
    } catch (e) {
      show(undefined);
      warn(e instanceof TypeError ? t('Server lokal belum terhubung. Pastikan layanan WhatsApp berjalan di port 8787.', 'Cannot reach the local server on port 8787.') : (e as Error).message);
    } finally { working(false); }
  }
  const matches = server?.brandId === brandId;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">Autopilot · WhatsApp Cloud API</h2>
        <Badge tone={server?.enabled ? 'success' : 'default'}>
          {!server ? t('Belum terhubung', 'Disconnected') : server.enabled ? t('Aktif', 'On') : t('Dijeda', 'Paused')}
        </Badge>
      </div>
      <p className="max-w-3xl leading-relaxed text-muted-foreground">
        {t('Untuk membalas otomatis saat Chrome ditutup, siapkan nomor bisnis Meta, webhook, dan server lokal dengan Ollama. Hubungkan server, sinkronkan materi project, lalu aktifkan balasan otomatis.',
          'To reply while Chrome is closed, set up a Meta business number, webhook and local Ollama server. Connect, sync the project, then enable automatic replies.')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="WA_ADMIN_TOKEN" autoComplete="off" type="password" className="max-w-sm" value={token}
          onChange={e => { edit(e.target.value); show(undefined); }} placeholder={t('Token admin lokal (WA_ADMIN_TOKEN)', 'Local admin token (WA_ADMIN_TOKEN)')} />
        <Button variant="outline" disabled={busy || !token.trim()} onClick={() => void request()}>
          {server ? t('Perbarui status', 'Refresh status') : t('Hubungkan', 'Connect')}
        </Button>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {server && <>
        {server.brandId && !matches && <p>{t('Server memakai project lain. Buka project yang terhubung ke nomor bisnis ini.', 'Open the project linked to this number.')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy || server.enabled} onClick={() => request('sync')}>{t('Sinkronkan materi', 'Sync knowledge')}</Button>
          <Button disabled={busy || (!matches && !server.enabled)} onClick={() => request(server.enabled ? 'pause' : 'enable')}>
            {server.enabled ? t('Jeda balasan otomatis', 'Pause automatic replies') : t('Aktifkan balasan otomatis', 'Enable automatic replies')}
          </Button>
        </div>
        <p className="text-muted-foreground">{t('Sinkronkan ulang setelah mengubah materi. Menutup halaman ini tidak menjeda server.', 'Sync after editing knowledge. Closing this page does not pause the server.')}</p>
        {matches && server.contacts.map(row => (
          <details key={row.contact} className="space-y-3 border-t border-border pt-3">
            <summary className="cursor-pointer">{row.contact} · {row.admin ? 'Admin' : 'AI'} · {new Date(row.at).toLocaleString()}</summary>
            {row.reason && <p>{row.reason}</p>}
            {row.messages.map((m, i) => <p key={i} className="break-words"><strong>{m.fromMe ? 'AI' : row.contact}</strong> · {m.text}</p>)}
            <Button disabled={busy || row.stopped} variant="outline" onClick={() => request(row.admin ? 'resume' : 'takeover', row.contact)}>
              {row.admin ? t('Lanjutkan AI', 'Resume AI') : t('Ambil alih', 'Take over')}
            </Button>
          </details>
        ))}
      </>}
    </Card>
  );
}
