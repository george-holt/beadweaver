/**
 * Reuse per validation in the merge queue's Re-check (bw-tfwx.12, docs/design/gates.md "Re-check"): each *required*
 * validation (an `event` validation on `bead.merge-gate`) that already passed on the exact code the queue is about to land
 * is not run again, whoever asked for it. A local validation counts when its kept result (validationResults.ts) is a pass
 * on the merged tree; a GitHub CI validation counts when it passed on the bead branch's current tip, since GitHub ran
 * the branch, not the branch merged with the target. A failed, cancelled or stopped result, and a result for other code,
 * never count. Pure: the caller passes the table and the lookup in, and the two tree ids.
 */

import type { Validation } from './validations';
import type { ValidationResult } from './validationResults';

/**
 * `EVENT_MERGE_GATE` from validations.ts, repeated: verify.ts imports this file and a webview bundles verify.ts, which
 * cannot take validations.ts (it reads the disk). The type import above is erased, so the value must live here.
 */
const MERGE_GATE_EVENT = 'bead.merge-gate';

export interface ValidationReuse {
  /** The effective validations table, read fresh at each check. */
  table(): readonly Validation[];
  /** The newest conclusive result of `validation` on exactly `tree` (`lookupValidationResult`). */
  lookup(validation: string, tree: string): Promise<ValidationResult | undefined>;
}

export interface ReusedValidation {
  name: string;
  /** Where the pass was, in words: `the merged tree` or `the branch tip (GitHub CI)`. */
  on: string;
  by: string;
  /** The commit the kept result ran on, and its log (bw-tfwx.10): what the Merge form shows for a reused result. */
  commit?: string;
  logPath?: string;
}

/** Who ran a reused result, in the words the Merge form uses: Beadweaver ran it, at the request of `by`. */
export function reusedByWords(by: string): string {
  return by === 'agent' || by === 'user' ? `run by Beadweaver at the ${by}'s request` : `run by Beadweaver (${by})`;
}

export interface ReuseDecision {
  reused: ReusedValidation[];
  /** The configured gate commands still to run: every command no reused validation accounts for. */
  remaining: string[];
  /** At least one validation was reused and nothing is left to run. */
  nothingToRun: boolean;
}

const isRequired = (v: Validation): boolean => v.trigger === 'event' && v.on === MERGE_GATE_EVENT;

/**
 * Which required validations already passed on this code. `mergedTree` is what the queue is about to land, `branchTree`
 * the bead branch's own tip; either may be unknown, and a validation that needs the unknown one is simply not reused.
 * A command stays in `remaining` unless a reused validation holds it and no validation still to run does.
 */
export async function decideReuse(reuse: ValidationReuse, configured: readonly string[], mergedTree: string | undefined, branchTree: string | undefined): Promise<ReuseDecision> {
  const required = reuse.table().filter(isRequired);
  const reused: ReusedValidation[] = [];
  const reusedNames = new Set<string>();
  for (const v of required) {
    const ci = v.runsOn === 'githubCi';
    const tree = ci ? branchTree : mergedTree;
    if (tree === undefined) {
      continue;
    }
    let hit: ValidationResult | undefined;
    try {
      hit = await reuse.lookup(v.name, tree);
    } catch {
      hit = undefined; // an unreadable store is a miss, never a pass
    }
    if (hit?.state === 'passed' && (ci ? hit.where === 'github-ci' : hit.where !== 'github-ci')) {
      reusedNames.add(v.name);
      reused.push({ name: v.name, on: ci ? `the branch tip, ${tree.slice(0, 12)} (GitHub CI)` : `the merged tree ${tree.slice(0, 12)}`, by: hit.requestedBy, ...(hit.commit ? { commit: hit.commit } : {}), ...(hit.logPath ? { logPath: hit.logPath } : {}) });
    }
  }
  const stillNeeded = new Set(required.filter((v) => !reusedNames.has(v.name)).flatMap((v) => v.commands));
  const covered = new Set(required.filter((v) => reusedNames.has(v.name)).flatMap((v) => v.commands));
  const remaining = configured.filter((c) => stillNeeded.has(c) || !covered.has(c));
  return { reused, remaining, nothingToRun: reused.length > 0 && remaining.length === 0 };
}

/** The Re-check row's text for what was reused. */
export function describeReuse(reused: readonly ReusedValidation[]): string {
  return reused.map((r) => `${r.name} (passed on ${r.on}, asked by ${r.by})`).join(', ');
}
