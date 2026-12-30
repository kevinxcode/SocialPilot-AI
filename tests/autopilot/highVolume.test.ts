import { dailyCapacity, planDay } from '@/services/autopilot/planner';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';

const date = '2026-11-10';
const day = Date.parse(date);
function settings() {
  const s = structuredClone(DEFAULT_SETTINGS);
  s.timezone = 'UTC';
  s.minGapMinutes = 10;
  Object.assign(s.autopilot, { enabled: true, postsPerDay: 144, windowStart: '00:00', windowEnd: '23:59', facebookOffsetMinutes: 3 });
  return s;
}

test('144 slots fit per platform at ten minutes including a short Facebook offset', () => {
  const s = settings();
  const slots = planDay(date, s, [70, 130, 190]);
  for (const platform of ['threads', 'facebook']) {
    const minutes = slots.filter((q) => q.platform === platform).map((q) => (q.runAt - day) / 60000);
    expect(minutes).toHaveLength(144);
    expect(minutes[143]).toBeLessThan(1439);
    expect(minutes.every((m, i) => i === 0 || m - minutes[i - 1] >= 10)).toBe(true);
    expect(1440 + minutes[0] - minutes[143]).toBeGreaterThanOrEqual(10);
  }
});

test('narrower window retains the target and respects gap, pairing and independent group count', () => {
  const s = settings();
  s.minGapMinutes = 30;
  Object.assign(s.autopilot, { windowStart: '09:00', windowEnd: '19:00', facebookOffsetMinutes: 30, groupPostsPerDay: 3 });
  s.autopilot.platforms.fbgroup = true;
  expect(dailyCapacity(s)).toMatchObject({ count: 19, capacity: 19 });
  const slots = planDay(date, s);
  expect(slots.filter((q) => q.platform === 'fbgroup')).toHaveLength(3);
  expect(slots.filter((q) => q.platform === 'facebook')).toHaveLength(19);
  expect(slots.every((q) => q.runAt < day + 19 * 3600000)).toBe(true);
  expect(s.autopilot.postsPerDay).toBe(144);
  s.autopilot.platforms.facebook = false;
  expect(dailyCapacity(s).count).toBe(20);
  s.autopilot.windowEnd = '09:00';
  expect(planDay(date, s).some((q) => q.platform === 'threads')).toBe(false);
});
