import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bot, Check, ExternalLink, GraduationCap, MessageCircle, Search, Sparkles } from 'lucide-react';
import { Badge, Button, Card, Input, Select, Switch, Textarea, useConfirm } from '@/components/ui';
import { answerChat, type ChatAnswer } from '@/services/whatsapp/answer';
import { LEAD_STAGES, applyAnswer, capture, handToAdmin, inbox, releasable, resumeThread, resumeThreads, setLeadStage, type LeadStage, type Thread } from '@/services/whatsapp/inbox';
import { rememberCustomer } from '@/services/whatsapp/memory';
import { startChatSession, startInboxSession } from '@/services/whatsapp/running';
import { accountClaims, isManual, sessionLimits } from '@/services/whatsapp/session';
import { fillDraft, openWhatsApp, readChat, keepVisible, type WhatsAppChat } from '@/services/whatsapp/web';
import { AccountField, ConsentCard, linkClass, stageLabels, statusOf, usePrivacy, useRunning, when, type WaContext } from './WhatsAppParts';

export function WhatsAppInbox({ ctx, wanted }: { ctx: WaContext; wanted?: string }) {
  const { brand, settings, save, id, t, compact, link, go } = ctx;
  const confirm = useConfirm();
  const threads = useLiveQuery(() => inbox.threads.where('brandId').equals(brand.id).reverse().sortBy('at'), [brand.id]);
  const rows = threads ?? [];
  const running = useRunning();
  const { privacy, consent, blocked } = usePrivacy(ctx);
  const [key, select] = useState('');
  const [live, attach] = useState<{ key: string; chat: WhatsAppChat }>();
  const [query, search] = useState('');
  const [filter, filterBy] = useState('all');
  const [draft, write] = useState('');
  const [answer, show] = useState<ChatAnswer>();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const [info, notice] = useState('');
  const manual = isManual(brand.id);
  const limits = sessionLimits(settings.whatsapp);
  const stages = stageLabels(t);
  const roles = { sales: t('Penjualan', 'Sales'), support: t('Dukungan teknis', 'Technical support'), service: t('Layanan pelanggan', 'Customer service') };
  const current = rows.find((r) => r.key === key);
  const target = wanted && rows.find((r) => r.conversationId === wanted)?.key;
  useEffect(() => { if (target) select(target); }, [target]);

  async function run(action: () => Promise<void>) {
    setBusy(true); warn(''); notice('');
    try { await action(); }
    catch (e) { warn((e as Error).message); }
    finally { setBusy(false); }
  }
  const mayDrop = async () => !draft || confirm({ title: t('Buang draf ini?', 'Discard this draft?'), confirmLabel: t('Buang draf', 'Discard'), destructive: true });
  async function focus(next: string) {
    if (next === key || !(await mayDrop())) return;
    write(''); show(undefined); select(next); notice(''); warn('');
  }
  const read = async () => {
    if (!(await mayDrop())) return;
    await run(async () => {
      const chat = await readChat();
      const next = await capture(brand.id, chat, settings.whatsapp.accountId);
      write(''); show(undefined); select(next); attach({ key: next, chat }); search(''); filterBy('all');
    });
  };
  async function generate(row: Thread) {
    if (draft && !(await mayDrop())) return;
    await run(async () => {
      const reply = await answerChat(brand.id, row.messages, undefined, { threadKey: row.key });
      await applyAnswer(row.key, reply);
      await rememberCustomer(brand.id, row.contactId, row.contact, row.messages.at(-1)?.text ?? '', reply.decision?.recommendedProduct);
      if (reply.handoff && !reply.unavailable) await handToAdmin(row.key, reply.reason);
      show(reply); write(reply.text);
    });
  }
  /** What the user must know before the first automatic message. */
  async function agree(title: string, scope: string) {
    const claims = await accountClaims(brand.id, settings.whatsapp.accountId);
    return confirm({
      title, confirmLabel: t('Aktifkan', 'Turn on'),
      description: [
        scope,
        t(`Project: ${brand.name} · Akun: ${settings.whatsapp.accountId}`, `Project: ${brand.name} · Account: ${settings.whatsapp.accountId}`),
        t(`Batas sesi: ${limits.maxReplies} balasan atau ${limits.maxMinutes} menit.`, `Session limit: ${limits.maxReplies} replies or ${limits.maxMinutes} minutes.`),
        settings.whatsapp.answerPending ? t('Pesan yang sudah menunggu JUGA dibalas.', 'Messages already waiting are answered TOO.') : t('Pesan yang sudah ada sebelum sesi dimulai tidak dibalas.', 'Messages from before the session are not answered.'),
        t(`Balasan hanya dikirim saat tab WhatsApp terlihat; jika tidak, sesi dijeda dan lanjut sendiri. ${compact ? '' : 'Setelah ini Chrome menanyakan tab yang dibagikan: pilih WhatsApp, lalu klik Bagikan. Dengan begitu Autopilot tetap jalan walau WhatsApp tertutup. Gambarnya tidak disimpan atau dikirim ke mana pun. Jika dibatalkan, WhatsApp dipindah ke jendela di samping halaman ini. '}Pastikan pelanggan setuju dan tidak ada bot lain. WhatsApp dapat membatasi nomor yang membalas otomatis.`, `Replies are sent only while the WhatsApp tab is visible; otherwise the session pauses and continues by itself. ${compact ? '' : 'Chrome then asks which tab to share: pick WhatsApp and click Share, so Autopilot goes on while WhatsApp is covered. The picture is not stored or sent anywhere. If you cancel, WhatsApp moves to a window beside this page. '}Make sure customers agree and no other bot replies. WhatsApp may restrict numbers that reply automatically.`),
        claims.length ? t(`Perhatian: project ${claims.join(', ')} memakai label akun yang sama.`, `Warning: project ${claims.join(', ')} uses the same account label.`) : '',
      ].filter(Boolean).join('\n\n'),
    });
  }
  async function startChat() {
    if (!live || live.key !== key || !current) return;
    if (await agree(t(`Balas otomatis ke ${current.contact}?`, `Reply automatically to ${current.contact}?`), t('AI mengirim balasan tanpa persetujuan per pesan di chat ini.', 'AI sends replies in this chat without approval per message.'))) {
      show(undefined);
      const { chat } = live;
      attach(undefined);
      if (!compact) await keepVisible();
      await startChatSession(brand.id, key, chat);
    }
  }
  async function startInbox() {
    if (await agree(t('Balas otomatis semua chat pribadi?', 'Reply automatically to all private chats?'),
      t('SocialPilot membuka chat yang mendapat pesan baru satu per satu dan mengirim balasan AI tanpa persetujuan per pesan. Grup, chat Admin, dan pelanggan yang mengetik STOP/ADMIN dilewati.',
        'SocialPilot opens chats with a new message one by one and sends AI replies without approval per message. Groups, Admin chats and customers who send STOP/ADMIN are skipped.'))) {
      // Without this the session pauses as soon as the user looks at this page.
      if (!compact) await keepVisible();
      await startInboxSession(brand.id);
    }
  }

  const visible = rows.filter((x) => x.contact.toLowerCase().includes(query.trim().toLowerCase()) &&
    (filter === 'all' || (filter === 'admin' ? x.admin : x.leadStage === filter)));
  const readButton = <Button disabled={busy || !!running} onClick={() => void read()}><MessageCircle size={16} aria-hidden />{t('Baca chat aktif', 'Read active chat')}</Button>;
  const openButton = <Button variant="outline" disabled={busy} onClick={() => void run(openWhatsApp)}>WhatsApp Web <ExternalLink size={15} aria-hidden /></Button>;
  const waiting = rows.filter((r) => r.admin).length;
  const back = rows.filter(releasable);
  const account = !!settings.whatsapp.accountId?.trim();
  const canStart = !busy && !running && account && !blocked && !settings.automation.pausedAll;

  return (
    <>
      {compact && readButton}
      {!running && !manual && (!compact || current) && !account && <Card><AccountField ctx={ctx} /></Card>}
      {blocked && !manual && <ConsentCard ctx={ctx} privacy={privacy} consent={consent} />}
      {manual && <p className="rounded-lg bg-muted p-3">{t('Mode Manual aktif: AI tidak menyusun atau mengirim balasan.', 'Manual mode is on: AI neither drafts nor sends replies.')}{' '}
        <button type="button" className={linkClass} onClick={() => go('settings')}>{t('Ubah', 'Change')}</button></p>}
      {!compact && !running && !manual && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 max-w-2xl flex-1 basis-64">
            <strong>{t('Autopilot semua chat', 'Autopilot · all chats')}</strong>
            <p className="text-muted-foreground">{t(
              `Membalas pesan baru di chat pribadi, satu per satu. Batas ${limits.maxReplies} balasan atau ${limits.maxMinutes} menit per sesi, jeda 20 detik, 5 per pelanggan per jam.`,
              `Answers new messages in private chats, one at a time. Limit ${limits.maxReplies} replies or ${limits.maxMinutes} minutes per session, 20 s apart, 5 per customer per hour.`)}</p>
            <div className="mt-3 flex items-center gap-3"><Switch checked={settings.whatsapp.answerPending} label={t('Balas juga pesan yang sudah menunggu', 'Also answer messages already waiting')} onChange={(answerPending) => void save({ answerPending })} />
              <span>{t('Balas juga pesan yang sudah menunggu', 'Also answer messages already waiting')}</span></div>
          </div>
          <Button disabled={!canStart} onClick={() => void startInbox()}><Bot size={16} aria-hidden />{t('Mulai Autopilot semua chat', 'Start Autopilot for all chats')}</Button>
        </Card>
      )}
      {!compact && !manual && waiting > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-warning/40">
          <div className="min-w-0 max-w-2xl flex-1 basis-64">
            <strong>{t(`${waiting} chat tidak dibalas Autopilot`, `Autopilot does not answer ${waiting} chats`)}</strong>
            <p className="text-muted-foreground">{t('Chat berstatus "Perlu admin" menunggu Anda. Buka chat untuk melihat alasannya. ', 'Chats marked "Needs admin" wait for you. Open one to see why. ')}
              {back.length > 0 && t(`${back.length} di antaranya hanya karena AI gagal menjawab dan bisa dikembalikan ke AI.`, `${back.length} of them only because the AI could not answer; they can go back to the AI.`)}</p>
          </div>
          {back.length > 0 && <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
            await resumeThreads(back.map((r) => r.key));
            notice(t(`${back.length} chat dikembalikan ke AI. Pesan baru berikutnya akan dibalas Autopilot.`, `${back.length} chats are back with the AI. Autopilot answers their next new message.`));
          })}><Bot size={16} aria-hidden />{t(`Kembalikan ${back.length} chat ke AI`, `Give ${back.length} chats back to the AI`)}</Button>}
        </Card>
      )}
      {busy && <p role="status" className="text-primary">{t('Sedang memproses…', 'Working…')}</p>}
      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-destructive">{error}</p>}
      {info && <p role="status" className="rounded-lg bg-success/10 p-3 text-success">{info}</p>}

      {compact && !current && (
        <Card className="space-y-3">
          <h2 className="font-semibold">{t('Pilih chat pribadi di WhatsApp Web', 'Select a private chat in WhatsApp Web')}</h2>
          <p className="leading-relaxed text-muted-foreground">
            {t('Klik Baca chat aktif untuk menyimpan pesan di perangkat ini. Periksa draf sebelum menekan Kirim di WhatsApp.', 'Read the active chat to save messages on this device. Review your draft before pressing Send in WhatsApp.')}
          </p>
          {openButton}
        </Card>
      )}
      {!compact && threads && !rows.length && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">{t('Siapkan balasan pertama Anda', 'Prepare your first reply')}</h2>
          <ol className="grid gap-3 md:grid-cols-3">
            {([
              [t('Ajari AI', 'Train the AI'), t('Isi produk, harga, dan tanya jawab yang benar.', 'Add correct products, prices and answers.'),
                <a key="a" className={'inline-flex min-h-9 items-center gap-2 ' + linkClass} {...link('#/training')}><GraduationCap size={16} aria-hidden />{t('Buka pelatihan', 'Open training')}</a>],
              [t('Pilih percakapan', 'Pick a conversation'), t('Buka satu chat pribadi, lalu kembali ke halaman ini.', 'Open a private chat and return here.'), openButton],
              [t('Pilih cara membalas', 'Choose a reply mode'), t('Baca pesan, lalu minta draf AI atau mulai Autopilot untuk chat itu.', 'Read messages, then ask for an AI draft or start Autopilot for that chat.'), readButton],
            ] as const).map(([title, desc, action], i) => (
              <li key={title} className="flex flex-col items-start gap-2 rounded-lg bg-muted/60 p-4">
                <h3 className="font-semibold">{i + 1}. {title}</h3>
                <p className="mb-auto text-muted-foreground">{desc}</p>
                {action}
              </li>
            ))}
          </ol>
          <p className="text-muted-foreground">{t('Riwayat chat hanya disimpan di perangkat ini.', 'Chat history stays on this device.')}</p>
        </Card>
      )}

      {rows.length > 0 && (!compact || current) && (
        <Card className="overflow-hidden p-0">
          {!compact && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
            <h2 className="font-semibold">{t('Riwayat di perangkat ini', 'On this device')}</h2>
            <div className="flex flex-wrap gap-2">{openButton}{readButton}</div>
          </div>}
          <div className={compact ? 'grid' : 'grid lg:grid-cols-[18rem_minmax(0,1fr)]'}>
            {!compact && <div className="space-y-3 border-b border-border p-3 lg:border-b-0 lg:border-r">
              <div className="flex flex-wrap gap-2">
                <div className="relative min-w-0 flex-1 basis-36">
                  <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input className="pl-9" aria-label={t('Cari kontak', 'Search contacts')} placeholder={t('Cari kontak', 'Search contacts')} value={query} onChange={(e) => search(e.target.value)} />
                </div>
                <Select aria-label={t('Filter chat', 'Filter chats')} className="w-auto max-w-full" value={filter} onChange={(e) => filterBy(e.target.value)}>
                  <option value="all">{t('Semua', 'All')}</option>
                  <option value="admin">{t('Perlu admin', 'Needs admin')}</option>
                  {LEAD_STAGES.map((s) => <option key={s} value={s}>{stages[s]}</option>)}
                </Select>
              </div>
              <div className="max-h-56 space-y-1 overflow-auto lg:max-h-[36rem]">
                {visible.map((row) => <button key={row.key} type="button" disabled={busy} aria-pressed={key === row.key} onClick={() => void focus(row.key)}
                  className={'block w-full rounded-lg p-3 text-left ' + (key === row.key ? 'bg-primary/10' : 'hover:bg-muted')}>
                  <span className="flex items-center justify-between gap-2"><strong className="truncate">{row.contact}</strong>
                    <Badge tone={statusOf(row, t).tone}>{row.admin ? statusOf(row, t).label : stages[row.leadStage]}</Badge>
                  </span>
                  <span className="mt-1 block truncate text-muted-foreground">{row.messages.at(-1)?.text}</span>
                </button>)}
                {!visible.length && <p className="p-3 text-muted-foreground">{t('Tidak ada hasil', 'No results')}</p>}
              </div>
            </div>}
            {!current ? <p className="p-8 text-muted-foreground">{t('Pilih percakapan untuk melihat riwayat.', 'Choose a conversation to see its history.')}</p> :
              <section aria-label={current.contact} className="min-w-0 space-y-4 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold">{current.contact}</h2>
                    <p className="text-muted-foreground"><Badge tone={statusOf(current, t).tone}>{statusOf(current, t).label}</Badge> {t('Terakhir dibaca', 'Last read')} · {when(current.at, id)}</p>
                  </div>
                  <Button variant="outline" disabled={busy} onClick={() => void (async () => {
                    if (current.admin && current.consentStatus === 'stopped' && !(await confirm({
                      title: t('Pelanggan ini mengetik STOP', 'This customer sent STOP'),
                      description: t('Lanjutkan hanya bila pelanggan sudah setuju dihubungi lagi.', 'Continue only if the customer agreed to be contacted again.'),
                    }))) return;
                    await run(() => (current.admin ? resumeThread(current.key) : handToAdmin(current.key, '')));
                    show(undefined);
                  })()}>{current.admin ? t('Kembali ke Copilot', 'Resume Copilot') : t('Ambil alih sebagai admin', 'Take over')}</Button>
                </div>
                <div tabIndex={0} role="log" aria-label={t('Pesan', 'Messages')} className="flex max-h-72 flex-col-reverse gap-2 overflow-y-auto rounded-lg bg-muted/50 p-3">
                  {current.messages.slice().reverse().map((m, i) => <div key={i}
                    className={'max-w-[88%] shrink-0 whitespace-pre-wrap break-words rounded-lg px-3 py-2 ' + (m.fromMe ? 'self-end bg-success/15' : 'self-start border border-border bg-card')}>
                    <p className="mb-1 font-medium text-muted-foreground">{m.fromMe ? t('Anda', 'You') : current.contact}</p>{m.text}
                  </div>)}
                </div>
                <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
                  <input className="mt-1" type="checkbox" disabled={current.consentStatus === 'stopped'} checked={!!current.researchConsent && current.consentStatus !== 'stopped'}
                    onChange={(e) => void inbox.threads.update(current.key, { researchConsent: e.target.checked })} />
                  {t('Kontak ini mengizinkan tema pertanyaannya dipakai untuk riset anonim. Aktifkan juga di Riset topik.', 'This contact consents to anonymous topic research. Also enable it in Topic research.')}
                </label>
                {current.reason && <p className="rounded-lg bg-warning/10 p-3">{current.reason}</p>}
                <div className="flex flex-wrap items-end gap-3">
                  <label className="space-y-1"><span className="block text-muted-foreground">{t('Tahap lead', 'Lead stage')}</span>
                    <Select className="w-auto" value={current.leadStage} onChange={(e) => void setLeadStage(current.key, e.target.value as LeadStage)}>
                      {LEAD_STAGES.map((s) => <option key={s} value={s}>{stages[s]}</option>)}
                    </Select>
                  </label>
                  <button type="button" className={'min-h-9 ' + linkClass} onClick={() => go('customers')}>{t('Data pelanggan dan hapus riwayat', 'Customer data and delete history')}</button>
                </div>
                {!manual && !current.admin && !running && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-success/5 p-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <strong>{t('Autopilot chat ini', 'Autopilot · this chat')}</strong>
                      <p className="mt-1 text-muted-foreground">
                        {t(`Mengirim balasan untuk pesan baru, maksimal ${limits.maxReplies} kali atau ${limits.maxMinutes} menit. Biarkan halaman ini terbuka. Saat tab WhatsApp tidak terlihat, sesi dijeda.`,
                          `Sends replies to new messages, at most ${limits.maxReplies} times or ${limits.maxMinutes} minutes. Keep this page open. The session pauses while the WhatsApp tab is not visible.`)}
                      </p>
                      {draft && <p>{t('Kosongkan draf untuk memulai.', 'Clear the draft to start.')}</p>}
                      {!account && <p>{t('Isi label akun WhatsApp terlebih dahulu.', 'Enter the WhatsApp account label first.')}</p>}
                      {live?.key !== key && <p>{t('Baca chat aktif terlebih dahulu.', 'Read the active chat first.')}</p>}
                    </div>
                    <Button disabled={!canStart || !!draft || live?.key !== key} onClick={() => void startChat()}><Bot size={16} aria-hidden />{t('Mulai Autopilot', 'Start Autopilot')}</Button>
                  </div>
                )}
                {!running && <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{current.admin || manual ? t('Balasan manual', 'Manual reply') : 'Copilot'}</strong>
                    {!current.admin && !manual && <Button variant="outline" disabled={busy || blocked || !!current.messages.at(-1)?.fromMe} onClick={() => void generate(current)}>
                      <Sparkles size={16} aria-hidden />{t('Buat balasan AI', 'Draft with AI')}
                    </Button>}
                  </div>
                  {!manual && !current.admin && privacy && <p className="text-muted-foreground">
                    {privacy.external.length && privacy.consent
                      ? t(`Hingga 6 pesan terakhir dapat diproses oleh ${privacy.external.join(', ')} sesuai izin Anda.`, `Up to 6 recent messages can be processed by ${privacy.external.join(', ')}, as you allowed.`)
                      : t('Pesan pelanggan hanya diproses oleh Ollama.', 'Customer messages are processed by Ollama only.')}
                  </p>}
                  {answer && !answer.handoff && <p className="text-success">{[roles[answer.role], ...answer.sources].join(' · ')}</p>}
                  <Textarea aria-label={t('Draf balasan', 'Reply draft')} placeholder={t('Tulis atau edit balasan…', 'Write or edit your reply…')} className="min-h-24"
                    value={draft} disabled={busy} maxLength={2000} onChange={(e) => write(e.target.value)} />
                  {live?.key !== key && <p className="text-muted-foreground">{t('Baca ulang chat aktif di WhatsApp Web sebelum mengisi draf.', 'Read the active WhatsApp chat again before inserting a draft.')}</p>}
                  <Button disabled={busy || !draft.trim() || live?.key !== key} onClick={() => void run(async () => {
                    if (!live || live.key !== key) return;
                    await fillDraft(live.chat, draft);
                    attach(undefined); write(''); show(undefined);
                    notice(t('Draf sudah diisi. Periksa dan kirim sendiri di WhatsApp.', 'Draft inserted. Review and send it in WhatsApp.'));
                  })}><Check size={16} aria-hidden />{t('Isi draf di WhatsApp Web', 'Insert draft in WhatsApp Web')}</Button>
                </>}
              </section>}
          </div>
        </Card>
      )}
    </>
  );
}
