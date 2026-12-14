/**
 * A bead's own validation loop in one line (bw-tfwx.15, docs/design/validation-loop.md "Built (bw-tfwx.15)"): how many rounds the
 * agent spent, why the loop stopped (if it did), and which validations' latest result met the bar. Written to the bead's
 * `validation_summary` metadata when verify lands it at Ready to merge, so the user at Merge reads the loop without opening the
 * journal. Pure: the journal's events in, the summary out.
 */

import type { StoredEvent } from './events';

export interface ValidationSummary {
  /** Requests that really ran (not answered from a kept result, not refused). */
  rounds: number;
  /** Of those, the rounds that failed. */
  failedRounds: number;
  /** Requests a kept result answered without a run. */
  reused: number;
  /** The loop's last stop (`rounds-spent`, `repeated-cause`, `budget-used`); absent when it never stopped. */
  stop?: string;
  /** Validations whose latest conclusive result passed (a reused pass counts). */
  met: string[];
  /** Validations whose latest conclusive result failed. */
  notMet: string[];
}

type ValidationEvent = Extract<StoredEvent, { kind: 'validation' }>;

/**
 * A request that really ran: not answered from a kept result. The same rule as `ran` in validationLoop.ts, repeated here because
 * verify.ts imports this file and verify.ts reaches the webview bundle, which must not pull in validationLoop's node-only imports.
 */
const ran = (e: ValidationEvent): boolean => e.reused !== true;

/** The loop's summary, or undefined when the bead made no validation request that was served. */
export function summarizeValidationLoop(events: readonly StoredEvent[]): ValidationSummary | undefined {
  const mine = events.filter((e): e is ValidationEvent => e.kind === 'validation');
  const served = mine.filter((e) => e.edge === 'result' && (e.state === 'passed' || e.state === 'failed' || e.state === 'stopped'));
  if (served.length === 0) {
    return undefined;
  }
  const latest = new Map<string, 'passed' | 'failed'>();
  for (const e of served) {
    if (e.state === 'passed' || e.state === 'failed') {
      latest.set(e.validation, e.state);
    }
  }
  const named = (state: 'passed' | 'failed'): string[] => [...latest.entries()].filter(([, s]) => s === state).map(([name]) => name).sort();
  const stops = mine.filter((e) => e.edge === 'stop' && e.stop !== undefined);
  const stop = stops.length > 0 ? stops[stops.length - 1].stop : undefined;
  return {
    rounds: served.filter(ran).length,
    failedRounds: served.filter((e) => ran(e) && e.state === 'failed').length,
    reused: served.filter((e) => e.reused === true).length,
    ...(stop ? { stop } : {}),
    met: named('passed'),
    notMet: named('failed'),
  };
}
