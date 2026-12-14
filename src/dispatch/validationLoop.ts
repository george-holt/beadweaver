/**
 * The validation loop's limits (bw-tfwx.9, docs/design/validation-loop.md "Built (bw-tfwx.9)"): an agent that cannot fix a
 * failure stops and asks the user instead of spending more runs. Reads the bead's journal (the `validation` events
 * `requestValidation` writes) against the gate's loop settings (`resolveGateLoop`, bw-tfwx.8) and says whether the next request
 * may run. Pure: no `vscode`, no process, no file.
 *
 * - **Rounds spent**: a failed round is a request that really ran (not `reused`, not `refused`) and failed. After
 *   `failedRounds` of them, the next request is refused. `failedRounds: 0` stops at the first failure.
 * - **Repeated cause**: when `stopOn` lists `repeated-cause`, the latest two failed rounds of one validation (on different
 *   commits: a fix in between) that share a cause stop the loop with rounds left.
 * - **Budget**: a validation the gate does not require is optional; after `optionalRuns` of them have run, further optional
 *   requests are refused with the budget shown. A required validation still runs, and the bead is not sent to the user.
 *
 * A stop of the first two kinds is journaled (`edge: 'stop'`) and the next count starts after it: the user's answer is what
 * gives the agent another go.
 */

import type { StoredEvent } from './events';
import type { LoopStopCondition } from '../gates/policy';
import { EVENT_MERGE_GATE, type Validation } from './validations';

/** A validation the merge gate requires anyway: asking for it spends no optional run and is never refused for the budget. */
export const gateRequires = (v: Validation): boolean => v.trigger === 'event' && v.on === EVENT_MERGE_GATE;

export interface LoopLimits {
  failedRounds: number;
  stopOn: readonly LoopStopCondition[];
  optionalRuns: number;
}

export interface LoopStop {
  stop: LoopStopCondition;
  reason: string;
}

type ValidationEvent = Extract<StoredEvent, { kind: 'validation' }>;

const validationEvents = (events: readonly StoredEvent[]): ValidationEvent[] => events.filter((e): e is ValidationEvent => e.kind === 'validation');

/** A request that really ran: not answered from a kept result, not refused. */
const ran = (e: ValidationEvent): boolean => e.edge === 'result' && e.reused !== true && (e.state === 'passed' || e.state === 'failed' || e.state === 'stopped');

/** The events after the latest stop that asked the user (a budget stop does not end the loop, so it does not reset anything). */
function sinceLastStop(events: readonly ValidationEvent[]): ValidationEvent[] {
  let at = -1;
  events.forEach((e, i) => {
    if (e.edge === 'stop' && e.stop !== 'budget-used') {
      at = i;
    }
  });
  return events.slice(at + 1);
}

/** What identifies a failure across rounds: its cause signatures, else the names of the tests that failed. */
function failureKeys(e: ValidationEvent): string[] {
  return e.causes && e.causes.length > 0 ? e.causes : (e.failing ?? []).map((t) => `test:${t}`);
}

/** The optional runs the bead's journal shows spent: real runs of a validation the gate does not require (never reset). */
export function optionalRunsSpent(events: readonly StoredEvent[], required: ReadonlySet<string>): number {
  return validationEvents(events).filter((e) => ran(e) && !required.has(e.validation)).length;
}

/** Why the loop is out of failed rounds or hit the same cause again, or undefined while the agent may go on. */
export function loopStop(events: readonly StoredEvent[], limits: LoopLimits): LoopStop | undefined {
  const failed = sinceLastStop(validationEvents(events)).filter((e) => ran(e) && e.state === 'failed');
  if (limits.stopOn.includes('repeated-cause')) {
    for (const name of new Set(failed.map((e) => e.validation))) {
      const mine = failed.filter((e) => e.validation === name);
      const [before, last] = mine.slice(-2);
      if (before && last && before.commit !== last.commit) {
        const shared = failureKeys(last).filter((k) => failureKeys(before).includes(k));
        if (shared.length > 0) {
          return { stop: 'repeated-cause', reason: `the same cause failed ${name} again after a fix: ${shared[0].replace(/^test:/, '')}` };
        }
      }
    }
  }
  const allowed = Math.max(1, limits.failedRounds);
  if (failed.length >= allowed) {
    return { stop: 'rounds-spent', reason: `${failed.length} failed round${failed.length === 1 ? '' : 's'} of ${limits.failedRounds} allowed are spent` };
  }
  return undefined;
}

/** Why an optional request is refused for the budget, or undefined (a required validation, or runs left). */
export function budgetStop(events: readonly StoredEvent[], limits: LoopLimits, validation: string, required: ReadonlySet<string>): LoopStop | undefined {
  if (required.has(validation)) {
    return undefined;
  }
  const spent = optionalRunsSpent(events, required);
  return spent >= limits.optionalRuns
    ? { stop: 'budget-used', reason: `the optional-run budget is used: ${spent} of ${limits.optionalRuns} optional runs; a validation the gate requires still runs` }
    : undefined;
}
