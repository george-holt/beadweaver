/**
 * Why a run is waiting for a test slot (bw-unfy.7): the cockpit line for a waiter, from its class group, the project's
 * `testPriority` and when it started waiting. Mirrors scripts/test-slot.js `nextWaiter`: under a priority the other
 * class is guaranteed the next slot once it has waited PRIORITY_BOUND_MS. No `vscode` import, so it is unit-tested
 * without a host.
 */

export type SlotGroup = 'sessions' | 'merging' | 'background';
export type SlotPriority = 'sessions' | 'balanced' | 'merging';

/** Keep equal to scripts/test-slot.js PRIORITY_BOUND_MS (a test pins the two together). */
export const PRIORITY_BOUND_MS: Record<'sessions' | 'merging', number> = { sessions: 15 * 60_000, merging: 5 * 60_000 };

const pad = (n: number): string => String(n).padStart(2, '0');
const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export interface TestSlotWaitInput {
  group: SlotGroup;
  priority: SlotPriority;
  /** Epoch ms the run started waiting. */
  since: number;
}

export function testSlotWaitView({ group, priority, since }: TestSlotWaitInput): string {
  const head = 'waiting for a test slot';
  if (group === 'background') {
    return `${head}: background runs wait until nothing else is queued on this machine`;
  }
  if (priority === 'balanced') {
    return `${head}: first come, first served`;
  }
  if (group === priority) {
    return `${head}: ${priority === 'sessions' ? 'sessions' : 'merges'} have priority`;
  }
  const by = hhmm(since + PRIORITY_BOUND_MS[priority]);
  return priority === 'sessions'
    ? `${head}: sessions have priority, merges get the next slot by ${by}`
    : `${head}: merges have priority, sessions get the next slot by ${by}`;
}
