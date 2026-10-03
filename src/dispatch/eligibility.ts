/**
 * Eligibility check (docs/design/conventions.md#eligibility), minus resource pools (v0 has none).
 * Pure; no I/O. The caller supplies `bd ready` output (rule 1) and the beads in held states.
 */

import { Issue } from '../backend/types';
import { isDispatchLabel, LABEL_DRAFT, META_FOOTPRINT } from './conventions';
import { footprintsOverlap, parseFootprint } from './footprint';

export type EligibilityRule = 'labelled' | 'footprint' | 'overlap' | 'acceptance';

export interface IneligibleReason {
  rule: EligibilityRule;
  message: string;
  /** Set for `overlap`: the held bead whose footprint conflicts. */
  heldBead?: string;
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

/**
 * @param ready beads returned by `bd ready` (rule 1 is the caller's query)
 * @param held beads in a held state (`dispatch-*` label, footprint held); a held bead whose
 *   footprint is missing or malformed has nothing to compare against and blocks nothing
 */
export function checkEligibility(ready: readonly Issue[], held: readonly Issue[]): EligibilityResult {
  const heldFootprints: { id: string; globs: string[] }[] = [];
  for (const h of held) {
    const fp = parseFootprint(h.metadata?.[META_FOOTPRINT]);
    if (fp.ok) {
      heldFootprints.push({ id: h.id, globs: fp.globs });
    }
  }

  const result: EligibilityResult = { eligible: [], ineligible: [] };
  for (const issue of ready) {
    const reasons: IneligibleReason[] = [];

    for (const label of issue.labels ?? []) {
      if (label === LABEL_DRAFT || isDispatchLabel(label)) {
        reasons.push({ rule: 'labelled', message: `carries the "${label}" label` });
      }
    }

    const fp = parseFootprint(issue.metadata?.[META_FOOTPRINT]);
    if (!fp.ok) {
      reasons.push({ rule: 'footprint', message: fp.reason });
    } else {
      for (const h of heldFootprints) {
        const pair = footprintsOverlap(fp.globs, h.globs);
        if (pair) {
          reasons.push({
            rule: 'overlap',
            message: `footprint "${pair[0]}" overlaps "${pair[1]}" held by ${h.id}`,
            heldBead: h.id,
          });
        }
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
