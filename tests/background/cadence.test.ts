import { changedProjects } from '@/background/cadence';
import { DEFAULT_SETTINGS } from '@/services/storage/settings';
import type { Settings } from '@/types/models';

const base = { ...DEFAULT_SETTINGS, homeProjectId: 'h', projects: { p: { minGapMinutes: 30 }, q: { timezone: 'UTC' } } } as Settings;

test('only the project whose schedule settings changed is planned again', () => {
  expect(changedProjects(base, { ...base, theme: 'dark', automation: { ...base.automation, maxConcurrentAi: 3 } })).toEqual([]);
  expect(changedProjects(base, { ...base, autopilot: { ...base.autopilot, postsPerDay: 9 } })).toEqual(['h']);
  expect(changedProjects(base, { ...base, projects: { ...base.projects, p: { minGapMinutes: 20 } } })).toEqual(['p']);
  expect(changedProjects(base, { ...base, autopilot: { ...base.autopilot, dailyCapUsd: 3, attachMedia: false } })).toEqual([]);
  expect(changedProjects(base, { ...base, timezone: 'Asia/Makassar' })).toEqual(['h', 'p']); // q has its own timezone
});

test('before the migration a change plans everything', () => {
  const old = { ...DEFAULT_SETTINGS };
  expect(changedProjects(old, { ...old, minGapMinutes: 15 })).toBeUndefined();
  expect(changedProjects(old, { ...old })).toEqual([]);
});
