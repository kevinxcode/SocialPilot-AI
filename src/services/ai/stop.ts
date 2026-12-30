/** Stops running autopilot AI calls at once (emergency stop). Lives in memory: a restarted worker has no running calls. */
let current = new AbortController();

export const autopilotSignal = (): AbortSignal => current.signal;

export function abortAutopilotCalls(): void {
  current.abort();
  current = new AbortController();
}

/** Autopilot may not generate now: the emergency stop is on. */
export class AutomationStoppedError extends Error {
  constructor() {
    super('Emergency stop is on — automation is not running');
    this.name = 'AutomationStoppedError';
  }
}
