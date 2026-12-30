import type { Settings } from '@/types/models';

type Stored = Partial<Settings> | undefined;
type Part = Partial<Pick<Settings, 'autopilot' | 'strategy' | 'minGapMinutes' | 'timezone'>>;

/** Only what decides when a slot runs and what it is about: other changes must not move a schedule. */
function plan(s: Part | undefined): string {
  const a = s?.autopilot;
  return JSON.stringify([
    a && [a.enabled, a.paused, a.platforms, a.postsPerDay, a.platformTargets, a.groupPostsPerDay, a.windowStart, a.windowEnd, a.contentTypes, a.facebookOffsetMinutes, a.bestTimes],
    s?.strategy && [s.strategy.mix, s.strategy.productMode, s.strategy.productId],
    s?.minGapMinutes,
    s?.timezone,
  ]);
}

/** Projects whose schedule must be planned again after a settings change; undefined = no home project yet, plan all. */
export function changedProjects(before: Stored, after: Stored): string[] | undefined {
  const base = plan(before) !== plan(after);
  const home = after?.homeProjectId;
  if (!home) return base ? undefined : [];
  const ids = new Set([...Object.keys(before?.projects ?? {}), ...Object.keys(after?.projects ?? {})]);
  // Other projects take only the timezone from the top-level settings.
  const zone = before?.timezone !== after?.timezone;
  return [
    ...(base ? [home] : []),
    ...[...ids].filter((id) => id !== home && (plan(before?.projects?.[id]) !== plan(after?.projects?.[id]) || (zone && !after?.projects?.[id]?.timezone))),
  ];
}
