/**
 * Eligibility check (docs/design/conventions.md#eligibility), minus resource pools (v0 has none).
 * Pure; no I/O. The caller supplies `bd ready` output (rule 1). There is no footprint or overlap
 * rule: footprints are shelved (docs/decisions/product.md, bw-mafk).
 */

import { Issue } from '../backend/types';
import { isDispatchLabel, LABEL_DRAFT } from './conventions';

export type EligibilityRule = 'labelled' | 'acceptance';

export interface IneligibleReason {
  rule: EligibilityRule;
  message: string;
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

/** @param ready beads returned by `bd ready` (rule 1 is the caller's query) */
export function checkEligibility(ready: readonly Issue[]): EligibilityResult {
  const result: EligibilityResult = { eligible: [], ineligible: [] };
  for (const issue of ready) {
    const reasons: IneligibleReason[] = [];

    for (const label of issue.labels ?? []) {
      if (label === LABEL_DRAFT || isDispatchLabel(label)) {
        reasons.push({ rule: 'labelled', message: `carries the "${label}" label` });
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
