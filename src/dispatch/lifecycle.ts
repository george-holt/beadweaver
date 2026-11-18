import type { IssueBackend, IssueChanges } from '../backend/types';
import {
  isDispatchLabel,
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_QUEUED,
  LABEL_REVIEW,
  LABEL_RETRYING,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LEGACY_LABEL_FAILED,
  LEGACY_LABEL_HUMAN,
  LEGACY_LABEL_NEEDS_INPUT,
  LEGACY_LABEL_SUBMITTED,
  META_MERGED_COMMIT,
  META_WAITING_REASON,
  WaitingReason,
} from './conventions';

/**
 * The one place a bead's `dispatch-*` label changes (bw-bbjt, epic bw-brap). A bead carries at most one dispatch
 * label (bw-yyag) and a reader that sees a label must also see the metadata that explains it, so a transition is:
 * validate against the table (nothing written if it is illegal), write the metadata, then change the label in ONE
 * backend write -- `relabel` into a label (its remove list is empty when the bead had none), `removeLabel` when it ends
 * with none (merged, cleanup done). The bead is never unlabelled between two states and never carries two.
 *
 * `null` is "no dispatch label": a bead not yet slung, a closed bead whose merge is finished. The table lists only
 * edges the code takes; a call it does not list throws. Add the edge here, with its reason, when a new path needs it.
 */

/** A dispatch label, or `null` for none. */
export type DispatchState = string | null;

/** Legacy labels nothing writes (conventions.ts) but a store may still carry: they can be left, never entered. */
const LEGACY_SOURCES = [LEGACY_LABEL_HUMAN, LEGACY_LABEL_SUBMITTED, LEGACY_LABEL_NEEDS_INPUT, LEGACY_LABEL_FAILED, LABEL_RETRYING] as const;

/** For each destination, the states it may be entered from. */
const LEGAL_FROM: ReadonlyMap<DispatchState, readonly DispatchState[]> = new Map<DispatchState, readonly DispatchState[]>([
  [LABEL_QUEUED, [null]],
  [LABEL_RUNNING, [null, LABEL_QUEUED, LABEL_WAITING, LABEL_VERIFYING, LABEL_NEEDS_MERGE, LABEL_MERGING, ...LEGACY_SOURCES]],
  [LABEL_VERIFYING, [LABEL_RUNNING, LABEL_WAITING, LABEL_NEEDS_MERGE, ...LEGACY_SOURCES]],
  [LABEL_NEEDS_MERGE, [LABEL_RUNNING, LABEL_VERIFYING, LABEL_WAITING, LABEL_MERGING, LABEL_PARKED, ...LEGACY_SOURCES]],
  [LABEL_WAITING, [null, LABEL_QUEUED, LABEL_RUNNING, LABEL_VERIFYING, LABEL_NEEDS_MERGE, LABEL_MERGING, LABEL_PARKED, LABEL_PR_OPEN, ...LEGACY_SOURCES]],
  // null: a revert bead Beadweaver hands off itself and queues directly (autoRevert.ts); LABEL_VERIFYING: a passing verify
  // whose gate queues the merge in the same write (verify.ts).
  [LABEL_MERGING, [null, LABEL_NEEDS_MERGE, LABEL_WAITING, LABEL_PARKED, LABEL_VERIFYING]],
  [LABEL_PARKED, [LABEL_MERGING]],
  [LABEL_PR_OPEN, [LABEL_MERGING]],
  [LABEL_REVIEW, [LABEL_MERGING]],
  [LABEL_CLEANUP_PENDING, [null]],
  [null, [LABEL_MERGING, LABEL_PR_OPEN, LABEL_NEEDS_MERGE, LABEL_REVIEW, LABEL_CLEANUP_PENDING]],
]);

/** Whether the table lists `from` -> `to`. A transition to the state a bead is already in is a no-op write and is legal. */
export function isLegalTransition(from: DispatchState, to: DispatchState): boolean {
  return from === to || (LEGAL_FROM.get(to) ?? []).includes(from);
}

/** Thrown before anything is written when a transition is not in the table. */
export class IllegalTransitionError extends Error {
  constructor(
    readonly id: string,
    readonly from: readonly DispatchState[],
    readonly to: DispatchState,
    readonly illegal: DispatchState,
  ) {
    super(`${id}: ${describeState(illegal)} -> ${describeState(to)} is not a legal dispatch transition (src/dispatch/lifecycle.ts)`);
    this.name = 'IllegalTransitionError';
  }
}

function describeState(s: DispatchState): string {
  return s === null ? 'no dispatch label' : s;
}

/** What a transition INTO a label needs. */
export type LifecycleBackend = Pick<IssueBackend, 'setMetadata' | 'relabel'> & Partial<Pick<IssueBackend, 'update'>>;
/** What a transition to no label also needs. */
export type LifecycleBackendWithRemove = LifecycleBackend & Pick<IssueBackend, 'removeLabel'>;

export interface TransitionSpec {
  /** The label(s) the bead carries now, `null` or `[]` for none. Every one must be a legal source for `to`. */
  from: DispatchState | readonly string[];
  /** The label the bead ends with, `null` for none. */
  to: DispatchState;
  /** Written first, in key order, so a reader that sees the new label always sees these. */
  metadata?: Readonly<Record<string, string>>;
  /** Keys dropped by the same write. */
  unsetMetadata?: readonly string[];
}

/**
 * Moves bead `id` from `from` to `to`: validates, then writes the label change, `metadata` and `unsetMetadata` as ONE
 * `bd update` (bw-kmvu, docs/design/conventions.md "One bd write per transition"). A backend without `update` (a test
 * double) gets the metadata first, then the label, so a reader that sees the label always sees the metadata.
 */
export async function transition(backend: LifecycleBackend, id: string, spec: TransitionSpec & { to: string }): Promise<void>;
export async function transition(backend: LifecycleBackendWithRemove, id: string, spec: TransitionSpec): Promise<void>;
export async function transition(backend: LifecycleBackend & Partial<Pick<IssueBackend, 'removeLabel' | 'update' | 'unsetMetadata'>>, id: string, spec: TransitionSpec): Promise<void> {
  const from = validated(id, spec);
  if (backend.update) {
    if (spec.to === null && from.length === 0 && spec.metadata === undefined && spec.unsetMetadata === undefined) {
      return;
    }
    await backend.update(id, {
      ...(spec.to !== null ? { addLabels: [spec.to] } : {}),
      removeLabels: from.filter((l) => l !== spec.to),
      ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
      ...(spec.unsetMetadata !== undefined ? { unsetMetadata: spec.unsetMetadata } : {}),
    });
    return;
  }
  for (const [key, value] of Object.entries(spec.metadata ?? {})) {
    await backend.setMetadata(id, key, value);
  }
  if (spec.to === null) {
    // One label to drop each: the table has no edge from two labels to none.
    for (const label of from) {
      await backend.removeLabel?.(id, label);
    }
  } else {
    // `relabel` with nothing to remove is a plain add, still one bd write.
    await backend.relabel(id, spec.to, from);
  }
  // After the label: off a state, its old keys must not outlive it, and a reader of the new label sees only current ones.
  for (const key of spec.unsetMetadata ?? []) {
    await backend.unsetMetadata?.(id, key);
  }
}

/** The labels `spec.from` names, after checking each is a legal source for `spec.to`; throws {@link IllegalTransitionError} otherwise. */
function validated(id: string, spec: TransitionSpec): readonly string[] {
  const from: readonly string[] = spec.from === null ? [] : typeof spec.from === 'string' ? [spec.from] : spec.from;
  const sources: readonly DispatchState[] = from.length === 0 ? [null] : from;
  const illegal = sources.find((s) => !isLegalTransition(s, spec.to));
  if (illegal !== undefined) {
    throw new IllegalTransitionError(id, sources, spec.to, illegal);
  }
  return from;
}

/**
 * A transition INTO a label as the `IssueChanges` of one `update`/`updateMany` write, for a caller that must change the
 * label together with the status and metadata (a launch's claim, bw-vzhd.14; an epic's enqueue, bw-pbhb) so a reader
 * never sees one without the others. Validated like {@link transition}. `id` only names the bead in an error.
 */
export function transitionChanges(spec: TransitionSpec & { to: string; status?: string }, id = ''): IssueChanges {
  const from = validated(id, spec);
  return {
    addLabels: [spec.to],
    ...(from.length > 0 ? { removeLabels: from.filter((l) => l !== spec.to) } : {}),
    ...(spec.status !== undefined ? { status: spec.status } : {}),
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
  };
}

/** {@link transitionChanges} applied to one bead in one backend write. */
export async function transitionInOneWrite(backend: Pick<IssueBackend, 'update'>, id: string, spec: TransitionSpec & { to: string; status?: string }): Promise<void> {
  await backend.update(id, transitionChanges(spec, id));
}

/**
 * Takes back a transition that did not complete (a launch whose session would not open): drops `added` and, when the
 * bead had one, puts `restored` back. Best-effort cleanup, not a transition, so the table is not consulted.
 */
export async function undoTransition(backend: Pick<IssueBackend, 'relabel'>, id: string, added: string, restored: string): Promise<void>;
export async function undoTransition(backend: Pick<IssueBackend, 'relabel' | 'removeLabel'>, id: string, added: string, restored?: string): Promise<void>;
export async function undoTransition(backend: Pick<IssueBackend, 'relabel'> & Partial<Pick<IssueBackend, 'removeLabel'>>, id: string, added: string, restored?: string): Promise<void> {
  if (restored) {
    await backend.relabel(id, restored, [added]);
  } else {
    await backend.removeLabel?.(id, added);
  }
}

/**
 * Drops `labels` (only their `dispatch-*` ones) and adds nothing: the bead leaves the lifecycle from wherever it is. For
 * a human's close or set-aside, a revert's return to its agent, and Resolve Label Conflict (which keeps one) -- exits
 * from an arbitrary, possibly corrupt, set of labels that the table's one-label edges cannot describe.
 */
export async function dropDispatchLabels(backend: Pick<IssueBackend, 'removeLabel'>, id: string, labels: readonly string[]): Promise<void> {
  for (const label of labels.filter(isDispatchLabel)) {
    await backend.removeLabel(id, label);
  }
}

/**
 * Moves `id` to Waiting on you (bw-eptd.3): `waiting_reason` (and `extra`) first, then the label, so a reader that
 * sees the label always sees its reason.
 */
export async function markWaiting(
  backend: LifecycleBackend,
  id: string,
  reason: WaitingReason,
  from: readonly string[],
  extra: Readonly<Record<string, string>> = {},
): Promise<void> {
  await transition(backend, id, { from, to: LABEL_WAITING, metadata: { ...extra, [META_WAITING_REASON]: reason } });
}

/**
 * Marks a bead that a close path OTHER than the merge queue's own `finish()` just closed as still
 * needing its worktree and branch removed (bw-ftbk): stamps `merged_commit` when `commit` isn't
 * already recorded under that value, then adds `dispatch-cleanup-pending` so the reconciler's R3
 * (docs/design/conventions.md#reconcile-lite-bw-rzuv1) retries the queue's own cleanup for it --
 * exactly the state `finish()` leaves a bead in when ITS OWN cleanup attempt fails. Every other
 * close call site (Confirm Already Merged…, Confirm Merged…, the merge watcher's own two recovery
 * closes) used to skip this, so R3 never saw them (it only ever looks at an already-labeled closed
 * bead) and their worktrees and branches leaked forever.
 */
export async function markCleanupPending(backend: LifecycleBackend, id: string, commit: string, recordedCommit: string | undefined): Promise<void> {
  await transition(backend, id, {
    from: null,
    to: LABEL_CLEANUP_PENDING,
    ...(recordedCommit === commit ? {} : { metadata: { [META_MERGED_COMMIT]: commit } }),
  });
}
