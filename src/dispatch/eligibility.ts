/**
 * Eligibility check (docs/design/conventions.md#eligibility). Pure; no I/O. The caller supplies `bd
 * ready` output (rule 1). There is no footprint or overlap rule: footprints are shelved
 * (docs/decisions/product.md, bw-mafk). Rule 4 (resource pools, bw-hjrn.4) only runs when the caller
 * passes `pools`; with none given, a `pool:<name>` label is ignored, same as before this bead.
 */

import { Issue } from '../backend/types';
import { isDispatchLabel, LABEL_DRAFT, poolLabelName } from './conventions';

export type EligibilityRule = 'labelled' | 'acceptance' | 'pool';

export interface IneligibleReason {
  rule: EligibilityRule;
  message: string;
  /** The pool name that has no free unit; set only for rule 'pool'. */
  pool?: string;
}

export interface Ineligible {
  issue: Issue;
  reasons: IneligibleReason[];
  /** True when the bead lacks acceptance criteria: surfaced for the human, not launched. */
  flagged: boolean;
}

export interface EligibilityResult {
  eligible: Issue[];
  ineligible: Ineligible[];
}

/** `beadweaver.pools` (name -> max concurrent beads) plus how many of each are currently in use, for rule 4. */
export interface PoolAvailability {
  sizes: Readonly<Record<string, number>>;
  used: Readonly<Record<string, number>>;
}

/**
 * The first `pool:<name>` label on `labels` whose pool has no free unit, given `pools`; undefined
 * when every pool the bead needs has room, or names a pool `pools.sizes` does not declare (v0: a
 * pool must be declared in `beadweaver.pools` to be enforced).
 */
export function fullPool(labels: readonly string[], pools: PoolAvailability): IneligibleReason | undefined {
  for (const label of labels) {
    const name = poolLabelName(label);
    if (name === undefined) {
      continue;
    }
    const size = pools.sizes[name];
    if (size === undefined) {
      continue;
    }
    const used = pools.used[name] ?? 0;
    if (used >= size) {
      return { rule: 'pool', message: `pool "${name}" has no free unit (${used}/${size} in use)`, pool: name };
    }
  }
  return undefined;
}

/** How many currently slot-holding beads (the caller's own notion of "active") hold each `pool:<name>` label. */
export function poolUsage(active: readonly Issue[]): Record<string, number> {
  const used: Record<string, number> = {};
  for (const issue of active) {
    for (const label of issue.labels ?? []) {
      const name = poolLabelName(label);
      if (name !== undefined) {
        used[name] = (used[name] ?? 0) + 1;
      }
    }
  }
  return used;
}

/**
 * @param ready beads returned by `bd ready` (rule 1 is the caller's query)
 * @param pools when given, enforces rule 4 (resource pools); omitted, rule 4 is skipped entirely.
 */
export function checkEligibility(ready: readonly Issue[], pools?: PoolAvailability): EligibilityResult {
  const result: EligibilityResult = { eligible: [], ineligible: [] };
  for (const issue of ready) {
    const reasons: IneligibleReason[] = [];

    for (const label of issue.labels ?? []) {
      if (label === LABEL_DRAFT || isDispatchLabel(label)) {
        reasons.push({ rule: 'labelled', message: `carries the "${label}" label` });
      }
    }

    if (pools) {
      const full = fullPool(issue.labels ?? [], pools);
      if (full) {
        reasons.push(full);
      }
    }

    const noCriteria = (issue.acceptanceCriteria ?? '').trim() === '';
    if (noCriteria) {
      reasons.push({ rule: 'acceptance', message: 'no acceptance criteria' });
    }

    if (reasons.length === 0) {
      result.eligible.push(issue);
    } else {
      result.ineligible.push({ issue, reasons, flagged: noCriteria });
    }
  }
  return result;
}
