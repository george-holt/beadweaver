/** Label and metadata names of the shared bead contract: docs/design/conventions.md. */

export const LABEL_DRAFT = 'draft';

export const LABEL_RUNNING = 'dispatch-running';
export const LABEL_NEEDS_INPUT = 'dispatch-needs-input';
export const LABEL_FAILED = 'dispatch-failed';
export const LABEL_NEEDS_MERGE = 'dispatch-needs-merge';
export const LABEL_HUMAN = 'dispatch-human';

export const DISPATCH_LABELS = [
  LABEL_RUNNING,
  LABEL_NEEDS_INPUT,
  LABEL_FAILED,
  LABEL_NEEDS_MERGE,
  LABEL_HUMAN,
] as const;

/** Any `dispatch-*` label, known or not: the dispatcher skips a bead carrying one. */
export function isDispatchLabel(label: string): boolean {
  return label.startsWith('dispatch-');
}

/** metadata key holding the footprint (a JSON array of path globs, see footprint.ts). */
export const META_FOOTPRINT = 'footprint';

/** metadata key holding the verify result (JSON; see verify.ts). */
export const META_VERIFY = 'verify';

/** Handoff metadata written by the session's last step, for every outcome. */
export const HANDOFF_KEYS = [
  'outcome',
  'summary',
  'question',
  'tests_touched',
  'handoff',
  'ac_evidence',
] as const;

/** metadata key holding why a bead went `dispatch-failed` (shown in the attention inbox). */
export const META_FAILURE_REASON = 'failure_reason';

/**
 * metadata key the merge watcher sets (to the merge commit) on a bead whose branch reached `main`
 * without having been `dispatch-needs-merge`: "merged, acceptance criteria not confirmed".
 */
export const META_MERGED_UNVERIFIED = 'merged_unverified';
