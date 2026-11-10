/**
 * Pending sling (bw-xuhh): the webview's own instant feedback for Sling -- marked the moment a click, the S key,
 * Sling #1 or Planner Sling N fires, before any host round trip. Pure functions, no DOM and no `vscode`, so the
 * page's local state transitions are plain, testable data (docs/design/dispatch-views.md "Pending sling").
 */

export interface PendingEntry {
  /** The launcher's current phase for this sling (`slingProgress`), e.g. "Creating worktree" or "Waiting for bw-abcd"; unset until the first phase arrives. */
  phase?: string;
}

/** Bead id -> its pending entry; a bead absent from this map is not pending. */
export type PendingMap = Readonly<Record<string, PendingEntry>>;

export const NO_PENDING: PendingMap = {};

/** The instant a sling control fires (AC1): marks `id` pending with no phase yet. Call only when `id` is not already pending -- `isPending` is the caller's guard, so a repeat click is a no-op (AC3) rather than resetting the phase text. */
export function markPending(pending: PendingMap, id: string): PendingMap {
  return { ...pending, [id]: {} };
}

/** A `slingProgress {id, phase}` from the host: updates the text shown while `id` is pending. Ignored for an id this page does not (or no longer) consider pending -- a stale message after the mark was already dropped. */
export function setPhase(pending: PendingMap, id: string, phase: string): PendingMap {
  return id in pending ? { ...pending, [id]: { phase } } : pending;
}

/**
 * A `slingProgress` for a sling this page may not have started (bw-augu): a card's menu, the palette or another
 * window runs the host command directly, so the page never saw a click to `markPending`. The host's own first
 * event (an empty phase, sent the instant the command fires) is what marks it here; later phases update it. An
 * empty phase leaves an already-pending id as it is (same reference).
 */
export function adoptPending(pending: PendingMap, id: string, phase: string): PendingMap {
  if (!(id in pending)) {
    return phase ? { ...pending, [id]: { phase } } : { ...pending, [id]: {} };
  }
  return phase ? setPhase(pending, id, phase) : pending;
}

/** Drops `id`'s pending mark outright: a `slingDone` failure (AC5/AC6), or a bead the fresh model no longer lists at all. */
export function clearPending(pending: PendingMap, id: string): PendingMap {
  if (!(id in pending)) {
    return pending;
  }
  const next = { ...pending };
  delete next[id];
  return next;
}

export function isPending(pending: PendingMap, id: string): boolean {
  return id in pending;
}

/**
 * What actually resolves a *successful* sling (AC5): not `slingDone`, not a timer, but the next posted model
 * showing the bead's state is no longer `readyState` (or any of them: a waiting bead slings too, bw-vddu) -- so the
 * card never flips back to Ready for a frame while the refresh is still in flight. A bead `rows` does not list at
 * all is dropped the same way (also AC5). Returns `pending` unchanged (same reference) when nothing needs to go, so
 * callers can skip a re-render.
 */
export function resolvePending<S>(pending: PendingMap, rows: readonly { id: string; state: S }[], readyState: S | readonly S[]): PendingMap {
  const from: readonly S[] = Array.isArray(readyState) ? readyState : [readyState as S];
  const stateOf = new Map(rows.map((r): [string, S] => [r.id, r.state]));
  let next: Record<string, PendingEntry> | undefined;
  for (const id of Object.keys(pending)) {
    const state = stateOf.get(id);
    if (state === undefined || !from.includes(state)) {
      next ??= { ...pending };
      delete next[id];
    }
  }
  return next ?? pending;
}

/** Bead id -> the reason its last sling was refused; absent means no (unacknowledged) failure to show. */
export type FailureMap = Readonly<Record<string, string>>;

export const NO_FAILURE: FailureMap = {};

/** A failed `slingDone` (AC6): the card returns to Ready with this reason shown inline, alongside the existing warning toast. */
export function markFailure(failures: FailureMap, id: string, message: string): FailureMap {
  return { ...failures, [id]: message };
}

/** Clears `id`'s inline failure: a fresh sling for it (retrying clears the old reason) or a bead the fresh model no longer lists. */
export function clearFailure(failures: FailureMap, id: string): FailureMap {
  if (!(id in failures)) {
    return failures;
  }
  const next = { ...failures };
  delete next[id];
  return next;
}

/** Drops every entry (pending or failure) for an id `knownIds` does not list -- a bead the fresh model no longer shows at all. */
export function pruneToKnownIds<T>(map: Readonly<Record<string, T>>, knownIds: ReadonlySet<string>): Readonly<Record<string, T>> {
  let next: Record<string, T> | undefined;
  for (const id of Object.keys(map)) {
    if (!knownIds.has(id)) {
      next ??= { ...map };
      delete next[id];
    }
  }
  return next ?? map;
}

/** What the aria-live region says the instant a sling starts (AC7). */
export function announceSlingStart(id: string, phase?: string): string {
  return phase ? `Starting ${id}: ${phase}` : `Starting ${id}`;
}

/** What it says when a sling ends (AC7): "started", "queued" (left the cap or a blocker to wait behind) or the refusal's reason. */
export function announceSlingDone(id: string, ok: boolean, info: { queued?: boolean; message?: string } = {}): string {
  if (!ok) {
    return `${id} not started: ${info.message ?? ''}`.trim();
  }
  return info.queued ? `${id} queued` : `${id} started`;
}
