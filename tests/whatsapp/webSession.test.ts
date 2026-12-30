import { WebSession } from '@/services/whatsapp/webSession';

function snap(latestId: string, text = 'Jam buka?', fromMe = false) {
  return { latestId, chat: { contactKey: '01@c.us', contact: 'A', messages: [{ text, fromMe }] } };
}
/** A chat whose last message is ours: nothing to answer at start. */
const answered = () => snap('a', 'Siap kak', true);

test('ignores an answered chat at start, waits for stable message text, and never grants twice', () => {
  const session = new WebSession(answered(), 0);
  expect(session.observe(answered(), 4000)).toBe('ignore');
  expect(session.observe(snap('b'), 6000)).toBe('ignore');
  expect(session.observe(snap('b', 'edited'), 8000)).toBe('ignore');
  expect(session.observe(snap('b', 'edited'), 10999)).toBe('ignore');
  expect(session.observe(snap('b', 'edited'), 11000)).toBe('reply');
  expect(session.observe(snap('b'), 18000)).toBe('ignore');
  expect(session.observe(snap('b'), 22000)).toBe('ignore');
});

const withPending = { maxReplies: 15, maxMinutes: 60, answerPending: true };

test('a message that already waits at start is not answered by default; the next one is', () => {
  const session = new WebSession(snap('a'), 0);
  for (const at of [1800, 3600, 9000]) expect(session.observe(snap('a'), at)).toBe('ignore');
  expect(session.observe(snap('b'), 10_000)).toBe('ignore');
  expect(session.observe(snap('b'), 13_000)).toBe('reply');
});

test('with answerPending an unanswered customer message at start is answered once, after the stability wait', () => {
  const session = new WebSession(snap('a', 'Saya mau bertanya tentang cuciqu'), 0, withPending);
  expect(session.reason).toBe('');
  expect(session.observe(snap('a', 'Saya mau bertanya tentang cuciqu'), 1800)).toBe('ignore');
  expect(session.observe(snap('a', 'Saya mau bertanya tentang cuciqu'), 3600)).toBe('reply');
  expect(session.observe(snap('a', 'Saya mau bertanya tentang cuciqu'), 5400)).toBe('ignore');
});

test('a reply sent by the admin before the wait ends cancels the pending start message', () => {
  const session = new WebSession(snap('a'), 0, withPending);
  expect(session.observe(snap('out', 'Halo kak', true), 1800)).toBe('ignore');
  expect(session.observe(snap('out', 'Halo kak', true), 5400)).toBe('ignore');
});

test('outgoing replies cancel pending incoming messages', () => {
  const session = new WebSession(answered(), 0);
  session.observe(snap('b'), 1000);
  expect(session.observe(snap('out', 'Admin', true), 5000)).toBe('ignore');
  expect(session.observe(snap('b'), 7000)).toBe('ignore');
  expect(session.observe(snap('b'), 11000)).toBe('ignore');
});

test.each(['STOP', 'Admin!', 'berhenti', 'opt-out', 'unsubscribe', 'jangan hubungi saya'])('terminal opt-out: %s', (text) => {
  const session = new WebSession(answered(), 0);
  const next = snap('c');
  next.chat.messages.unshift({ text, fromMe: false });
  expect(session.observe(next, 1000)).toBe('stop');
  expect(session.observe(snap('d'), 6000)).toBe('stop');
  expect(session.reason).toContain('admin');
  expect(new WebSession(snap('a', text), 0).reason).toBeTruthy();
});

test('contact identity, expiry and reply budget stop the session', () => {
  const other = snap('b');
  other.chat.contactKey = '02@c.us';
  expect(new WebSession(answered(), 0).observe(other, 50)).toBe('stop');
  expect(new WebSession(answered(), 0).observe(snap('b'), 3600000)).toBe('stop');
  const session = new WebSession(answered(), 0);
  for (let n = 1; n <= 15; n++) {
    expect(session.observe(snap(String(n)), n * 5000)).toBe('ignore');
    expect(session.observe(snap(String(n)), n * 5000 + 3000)).toBe('reply');
  }
  expect(session.observe(snap('16'), 80000)).toBe('stop');
  expect(session.reason).toContain('15');
});

test('the project limits replace the maximum', () => {
  const session = new WebSession(answered(), 0, { maxReplies: 1, maxMinutes: 5, answerPending: false });
  session.observe(snap('b'), 1000);
  expect(session.observe(snap('b'), 4000)).toBe('reply');
  expect(session.observe(snap('c'), 5000)).toBe('stop');
  expect(session.reason).toContain('1 balasan');
  expect(new WebSession(answered(), 0, { maxReplies: 9, maxMinutes: 5, answerPending: false }).observe(snap('b'), 300_000)).toBe('stop');
});
