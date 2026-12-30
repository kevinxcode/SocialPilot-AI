import Dexie, { type Table } from 'dexie';
import { uid } from '@/lib/utils';
import type { ChatAnswer } from './engine';
import type { WhatsAppChat } from './web';

export type Stage = 'new' | 'interested' | 'won' | 'closed';
export type LeadStage = 'new' | 'interested' | 'trial' | 'negotiation' | 'won' | 'closed';
export const LEAD_STAGES: LeadStage[] = ['new', 'interested', 'trial', 'negotiation', 'won', 'closed'];
/** check = a send whose result is unclear: a person must look at WhatsApp before anything else is sent */
export type AutomationStatus = 'copilot' | 'autopilot' | 'admin' | 'stopped' | 'check';
export type ConsentStatus = 'unknown' | 'granted' | 'stopped';

export interface Thread {
  key: string;
  /** project */
  brandId: string;
  contact: string;
  at: number;
  messages: { text: string; fromMe: boolean }[];
  admin: boolean;
  note: string;
  stage: Stage;
  reason?: string;
  productId?: string;
  /** settings.whatsapp.accountId when the chat was last read */
  whatsappAccountId?: string;
  /** WhatsApp identity of the customer (contactKey) */
  contactId: string;
  conversationId: string;
  intent?: string;
  leadStage: LeadStage;
  assignedAgent?: string;
  automationStatus: AutomationStatus;
  consentStatus: ConsentStatus;
  researchConsent?: boolean;
}

/** What one project knows about one customer. The same person in another project is another record. */
export interface Customer {
  brandId: string;
  contactKey: string;
  contact: string;
  nickname: string;
  needs: string;
  outlets?: number;
  productInterest: string[];
  /** short topics, never message text */
  questions: string[];
  status: 'prospect' | 'customer' | 'inactive';
  adminNote: string;
  updatedAt: number;
}

export const STOP_WORDS = /\b(?:stop|berhenti|unsubscribe|opt[\s-]?out|jangan (?:hubungi|balas|kirim)|do not (?:contact|reply))\b/i;
const stageOf = (lead: LeadStage): Stage => (lead === 'trial' || lead === 'negotiation' ? 'interested' : lead);

export function newCustomer(brandId: string, contactKey: string, contact: string): Customer {
  return { brandId, contactKey, contact, nickname: '', needs: '', productInterest: [], questions: [], status: 'prospect', adminNote: '', updatedAt: Date.now() };
}

// Keep private messages out of cloud sync, marketing prompts and general backup files.
export class Inbox extends Dexie {
  threads!: Table<Thread, string>;
  customers!: Table<Customer, [string, string]>;
  /** hashes of answered messages: no contact, no text */
  handled!: Table<{ id: string; at: number; account?: string; contact?: string }, string>;
  constructor(name = 'socialpilot-wa-local') {
    super(name);
    this.version(1).stores({ threads: 'key,brandId,at' });
    this.version(2).stores({
      threads: 'key,brandId,at,contactId',
      customers: '[brandId+contactKey],brandId,updatedAt',
      handled: 'id,at',
    }).upgrade(async (tx) => {
      const customers: Customer[] = [];
      await tx.table('threads').toCollection().modify((r: Thread) => {
        let contactId = r.key;
        try { contactId = String((JSON.parse(r.key) as unknown[])[1] ?? r.key); } catch { /* keep the key itself */ }
        r.contactId ??= contactId;
        r.conversationId ??= uid();
        r.leadStage ??= r.stage ?? 'new';
        const stopped = !!r.admin && (r.messages ?? []).some((m) => !m.fromMe && STOP_WORDS.test(m.text));
        r.automationStatus ??= stopped ? 'stopped' : r.admin ? 'admin' : 'copilot';
        r.consentStatus ??= stopped ? 'stopped' : 'unknown';
        customers.push({
          ...newCustomer(r.brandId, r.contactId, r.contact), adminNote: r.note ?? '', status: r.stage === 'won' ? 'customer' : 'prospect', updatedAt: r.at,
        });
      });
      await tx.table('customers').bulkPut(customers);
    });
  }
}
export const inbox = new Inbox();

export function mergeMessages(previous: Thread['messages'], incoming: Thread['messages']) {
  const next = incoming.slice(-40).map(m => ({ text: m.text.slice(0, 4000), fromMe: m.fromMe }));
  let size = Math.min(previous.length, next.length);
  while (size && !previous.slice(-size).every((p, i) => p.text === next[i].text && p.fromMe === next[i].fromMe)) size--;
  return [...previous, ...next.slice(size)].slice(-40);
}

export async function capture(brandId: string, chat: WhatsAppChat, whatsappAccountId?: string) {
  // A display name is not a reliable contact identifier.
  const contactId = chat.contactKey || crypto.randomUUID();
  const key = JSON.stringify([brandId, contactId]);
  await inbox.transaction('rw', inbox.threads, async () => {
    const previous = await inbox.threads.get(key);
    await inbox.threads.put({
      note: '', stage: 'new', admin: false, contactId, conversationId: uid(), leadStage: 'new', automationStatus: 'copilot', consentStatus: 'unknown', ...previous,
      key, brandId, contact: chat.contact, at: Date.now(),
      ...(whatsappAccountId ? { whatsappAccountId } : {}),
      messages: mergeMessages(previous?.messages ?? [], chat.messages),
    });
  });
  return key;
}

/** Hands the thread to a person. 'stopped' also withdraws consent, 'check' means a send could not be confirmed. */
export async function handToAdmin(key: string, reason: string, status: 'admin' | 'stopped' | 'check' = 'admin') {
  await inbox.threads.update(key, { admin: true, reason, automationStatus: status, ...(status === 'stopped' ? { researchConsent: false, consentStatus: 'stopped' as const } : {}) });
}

/** The user gives the thread back to the assistant. */
export async function resumeThread(key: string) {
  await inbox.threads.update(key, { admin: false, reason: '', automationStatus: 'copilot', consentStatus: 'unknown' });
}

/** Handed over only because the AI had no usable answer: no customer asked for a person, nothing sensitive, no unclear send. */
export const releasable = (row: Thread) => row.admin && row.automationStatus === 'admin' && row.consentStatus !== 'stopped' &&
  /^(?:Jawaban|Informasi|Penyedia AI|Format|Pemeriksa AI|Perbandingan|Produk yang dimaksud|Kesalahan)/.test(row.reason ?? '');

/** Gives those chats back to the assistant; anything else in the list keeps waiting for a person. */
export async function resumeThreads(keys: string[]) {
  await inbox.threads.where('key').anyOf(keys).filter(releasable).modify({ admin: false, reason: '', automationStatus: 'copilot' });
}

export async function setLeadStage(key: string, leadStage: LeadStage) {
  await inbox.threads.update(key, { leadStage, stage: stageOf(leadStage) });
}

/** Keeps what the agents decided (never the text of an answer). */
export async function applyAnswer(key: string, reply: ChatAnswer) {
  await inbox.transaction('rw', inbox.threads, async () => {
    const row = await inbox.threads.get(key);
    if (!row) return;
    const d = reply.decision;
    await inbox.threads.update(key, {
      ...(d?.productId ? { productId: d.productId } : {}),
      ...(d ? { intent: d.intent } : {}),
      assignedAgent: `wa-${reply.role}`,
      ...(!reply.handoff && reply.role === 'sales' && row.leadStage === 'new' ? { stage: 'interested' as const, leadStage: 'interested' as const } : {}),
    });
  });
}

/** STOP counts for the WhatsApp number, so another project on the same account must respect it too. */
export async function isBlocked(key: string): Promise<boolean> {
  const row = await inbox.threads.get(key);
  if (!row) return false;
  if (row.admin) return true;
  const same = await inbox.threads.where('contactId').equals(row.contactId).toArray();
  return same.some((t) => t.consentStatus === 'stopped' && (!t.whatsappAccountId || !row.whatsappAccountId || accountLabel(t.whatsappAccountId) === accountLabel(row.whatsappAccountId)));
}

const accountLabel = (account: string) => account.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

async function marker(contactKey: string, messageId: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(contactKey + '\n' + messageId));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function wasHandled(contactKey: string, messageId: string): Promise<boolean> {
  return !!(await inbox.handled.get(await marker(contactKey, messageId)));
}
/** Takes a message for answering. False when it was taken before, also by another window or before a restart. */
export async function claimMessage(contactKey: string, messageId: string): Promise<boolean> {
  const id = await marker(contactKey, messageId);
  try {
    await inbox.handled.add({ id, at: Date.now() });
    return true;
  } catch (e) {
    if ((e as Error).name === 'ConstraintError') return false;
    throw e;
  }
}

export type ReplyLimit = 'account' | 'contact' | 'gap' | 'duplicate';
export interface RollingLimits { perHour: number; perContactPerHour: number; gapMs: number }

/** An omitted message id is a read-only preflight. A real claim consumes both quotas
 * in the same transaction as the durable deduplication marker, even on a lost acknowledgement. */
export async function checkReply(accountId: string, key: string, limits: RollingLimits, messageId?: string): Promise<ReplyLimit | undefined> {
  const label = accountLabel(accountId);
  if (!label || !key || messageId === '') throw new Error('Identitas akun, kontak atau pesan tidak lengkap.');
  // WebCrypto must finish before entering the IndexedDB transaction.
  const [account, contact, id] = await Promise.all([
    marker('account', label), marker(label, key), messageId === undefined ? undefined : marker(key, messageId),
  ]);
  return inbox.transaction(id ? 'rw' : 'r', inbox.handled, async (): Promise<ReplyLimit | undefined> => {
    if (id && await inbox.handled.get(id)) return 'duplicate';
    const at = Date.now();
    const recent = await inbox.handled.where('at').above(at - 3_600_000).filter((row) => row.account === account).toArray();
    if (recent.length >= limits.perHour) return 'account';
    if (recent.filter((row) => row.contact === contact).length >= limits.perContactPerHour) return 'contact';
    if (recent.some((row) => at - row.at < limits.gapMs)) return 'gap';
    if (id) await inbox.handled.add({ id, at, account, contact });
  });
}

/** Anchor the gap to the end of the browser operation, not just its reservation. */
export async function finishReply(key: string, messageId: string) {
  await inbox.handled.update(await marker(key, messageId), { at: Date.now() });
}

export async function saveCustomer(row: Customer) {
  await inbox.customers.put({ ...row, updatedAt: Date.now() });
}

/** Removes the chat history and everything remembered about this person in this project. */
export async function deleteCustomer(brandId: string, contactKey: string) {
  await inbox.transaction('rw', inbox.threads, inbox.customers, async () => {
    await inbox.customers.delete([brandId, contactKey]);
    await inbox.threads.delete(JSON.stringify([brandId, contactKey]));
  });
}
