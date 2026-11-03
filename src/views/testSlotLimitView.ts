/**
 * What the cockpit says about a project's test-slot limit (bw-unfy.6): the limit in effect, and, when the machine's
 * total is lower than the project asked for, that the machine is what limits it. A project's `testSlotLimit` is a
 * ceiling, so a value above the machine's `testSlots` is capped to it (scripts/test-slot.js `projectSlotLimit`
 * applies the same cap). No `vscode` import, so it is unit-tested without a host.
 */

export interface TestSlotLimitView {
  /** The limit in effect: the project's, never above the machine total. */
  effective: number;
  /** True when the machine total is what holds the project below its own limit. */
  limitedByMachine: boolean;
  /** The line to show, e.g. `Test slots: 3 (limited to 2 by this machine)`. */
  text: string;
}

export function testSlotLimitView(projectLimit: number, machineSlots: number): TestSlotLimitView {
  const limitedByMachine = projectLimit > machineSlots;
  const effective = limitedByMachine ? machineSlots : projectLimit;
  return {
    effective,
    limitedByMachine,
    text: limitedByMachine ? `limited to ${machineSlots} by this machine` : `${effective} test slot${effective === 1 ? '' : 's'}`,
  };
}
