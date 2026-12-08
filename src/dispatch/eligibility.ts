/**
 * Eligibility check (docs/design/conventions.md#eligibility). Pure; no I/O. The caller supplies `bd
 * ready` output (rule 1). There is no footprint or overlap rule: footprints are shelved
 * (docs/decisions/product.md, bw-mafk). Rule 4 (resource pools, bw-hjrn.4) only runs when the caller
 * passes `pools`; with none given, a `pool:<name>` label is ignored, same as before this bead.
 */

import { Issue } from '../backend/types';
import type { LaunchHold } from '../gates/launchGate';
import { HUMAN_ONLY_REASON, isDispatchLabel, isPlanPool, LABEL_CLEANUP_PENDING, LABEL_HUMAN_ONLY, RETIRED_HOLD_LABELS, LABEL_QUEUED, LABEL_RETRYING, LABEL_RUNNING, poolLabelName } from './conventions';

export type EligibilityRule = 'labelled' | 'acceptance' | 'pool' | 'launch-gate' | 'status';

/** bd's own `blocked` status: a decision the user owes, worded as conventions.md's "Decision needed" (bw-hfze.1, bw-hfze.10). */
export const BLOCKED_STATUS_REASON = 'Decision needed: bd status is blocked';

export interface IneligibleReason {
  rule: EligibilityRule;
  message: string;
  /** Set for rule 'launch-gate' (bw-uvke.12): the Waiting-on-you reason the bead shows, `launch-approval`. */
  waitingReason?: LaunchHold['reason'];
  /** The pool name that has no free unit; set only for rule 'pool'. */
  pool?: string;
  /** The first bead holding that pool, when the caller passed `holders` (bw-sstr.2). */
  holder?: PoolHolder;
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

/** A bead occupying a unit of a pool, and its dispatch state (the `dispatch-*` label without the prefix, e.g. `needs-merge`). */
export interface PoolHolder {
  id: string;
  state: string;
}

/** `beadweaver.pools` (name -> max concurrent beads) plus how many of each are currently in use, for rule 4. */
export interface PoolAvailability {
  sizes: Readonly<Record<string, number>>;
  used: Readonly<Record<string, number>>;
  /** Who is using each pool (`poolOccupancy`), so a wait can name its holder (bw-sstr.2); optional. */
  holders?: Readonly<Record<string, readonly PoolHolder[]>>;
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
      const holder = pools.holders?.[name]?.[0];
      const by = holder === undefined ? '' : `; held by ${holder.id} (${holder.state})`;
      return { rule: 'pool', message: `pool "${name}" has no free unit (${used}/${size} in use${by})`, pool: name, ...(holder ? { holder } : {}) };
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
 * Who occupies each pool among `beads` (bw-sstr.2). A bead with a live or resumed session
 * (`dispatch-running`/`dispatch-retrying`) occupies every pool it names. A `pool:plan-*` pool
 * (`/plan-epic`'s overlap groups) is also held by any dispatched bead that has not yet landed --
 * verifying, needs-merge, merging, failed, needs-input, taken over -- so the next bead in the group
 * starts from a main that already contains it. A queued bead (it is the one waiting) and a
 * cleanup-pending one (already merged) never hold a plan pool; neither does a closed bead.
 * `holders` lists only plan pools: those are size 1, so the one holder is what a waiting bead waits on.
 */
export function poolOccupancy(beads: readonly Issue[]): { used: Record<string, number>; holders: Record<string, PoolHolder[]> } {
  const used: Record<string, number> = {};
  const holders: Record<string, PoolHolder[]> = {};
  for (const issue of beads) {
    const labels = issue.labels ?? [];
    if (issue.status === 'closed') {
      continue;
    }
    const inSession = labels.some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING);
    const landing = labels.some((l) => isDispatchLabel(l) && l !== LABEL_QUEUED && l !== LABEL_CLEANUP_PENDING);
    for (const label of labels) {
      const name = poolLabelName(label);
      if (name === undefined || !(inSession || (isPlanPool(name) && landing))) {
        continue;
      }
      used[name] = (used[name] ?? 0) + 1;
      if (isPlanPool(name)) {
        (holders[name] ??= []).push({ id: issue.id, state: dispatchState(labels) });
      }
    }
  }
  return { used, holders };
}

/** The bead's dispatch state for a wait reason: its first `dispatch-*` label but `dispatch-queued`, without the prefix. */
function dispatchState(labels: readonly string[]): string {
  const label = labels.find((l) => isDispatchLabel(l) && l !== LABEL_QUEUED) ?? '';
  return label.replace(/^dispatch-/, '');
}

/**
 * @param ready beads returned by `bd ready` (rule 1 is the caller's query)
 * @param pools when given, enforces rule 4 (resource pools); omitted, rule 4 is skipped entirely.
 */
export function checkEligibility(ready: readonly Issue[], pools?: PoolAvailability, launchHold?: (issue: Issue) => LaunchHold | undefined): EligibilityResult {
  const result: EligibilityResult = { eligible: [], ineligible: [] };
  for (const issue of ready) {
    const reasons: IneligibleReason[] = [];

    for (const label of issue.labels ?? []) {
      if (RETIRED_HOLD_LABELS.includes(label) || isDispatchLabel(label)) {
        reasons.push({ rule: 'labelled', message: `carries the "${label}" label` });
      } else if (label === LABEL_HUMAN_ONLY) {
        reasons.push({ rule: 'labelled', message: HUMAN_ONLY_REASON });
      }
    }

    if (issue.status === 'blocked') {
      reasons.push({ rule: 'status', message: BLOCKED_STATUS_REASON });
    }

    if (pools) {
      const full = fullPool(issue.labels ?? [], pools);
      if (full) {
        reasons.push(full);
      }
    }

    const hold = launchHold?.(issue);
    if (hold) {
      reasons.push({ rule: 'launch-gate', message: hold.message, waitingReason: hold.reason });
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
