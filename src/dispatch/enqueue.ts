/**
 * Enqueue an epic's children durably, in one write (bw-pbhb). Pure; no I/O.
 *
 * Sling epic used to launch each child in extension-host memory, five bd writes apiece, and a host restart part way
 * stranded the rest with no notice. Now the whole epic is recorded as `dispatch-queued` by ONE `bd update` over every
 * child (`IssueBackend.updateMany`); the wait queue (waitQueue.ts), which runs on every snapshot change and so after
 * every activation, turns the queued beads into sessions. Each child's change is self-contained (label, status, wait
 * reason and sling record together), so a bead is queued or untouched, never half-written. bd applies the ids one at
 * a time, so a process that dies part way can leave some children queued and others untouched: each child carries the
 * whole batch's id set (`dispatch_enqueue_set`), which is how `enqueueRepairs` finishes it, and how a leftover wait
 * reason with no label (the `bw-pjwd.6` shape, left by the old multi-write enqueue) is cleaned up.
 */

import { Issue, IssueBackend, IssueChanges } from '../backend/types';
import { isSlingable } from './epicSling';
import { transitionChanges } from './lifecycle';
import { decodeSling, encodeSling, isDispatchLabel, LABEL_QUEUED, META_DISPATCH_WAIT_REASON, META_SLING, WAIT_REASON_BLOCKED } from './conventions';

/** metadata key on every child of one enqueue write: the ids of that whole write, comma-separated. */
export const META_ENQUEUE_SET = 'dispatch_enqueue_set';

/** How long after an enqueue its partly applied remainder is still finished: past it a bead left alone was left alone on purpose. */
export const ENQUEUE_REPAIR_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The one change applied to every child. The wait reason is `blocked` for all (one write cannot differ per bead): it
 * reads as a session slot once a bead has no open blocker (`waitingFor`). What a queued bead shows is derived from the
 * snapshot (waitReason.ts, bw-szyr.1); the wait queue writes a reason only for a capacity hold or an overlap skip.
 */
export function enqueueChanges(set: readonly string[], at: string): IssueChanges {
  return transitionChanges({
    from: null,
    to: LABEL_QUEUED,
    status: 'in_progress',
    metadata: {
      [META_DISPATCH_WAIT_REASON]: WAIT_REASON_BLOCKED,
      [META_SLING]: encodeSling({ at }),
      [META_ENQUEUE_SET]: set.join(','),
    },
  });
}

/** A repair the reconciler applies: finish a partly applied enqueue, or clear a wait reason left behind with no label. */
export type EnqueueRepair =
  | { kind: 'finish-enqueue'; ids: string[]; set: string; at: string }
  | { kind: 'clear-wait-reason'; id: string };

/** Stable identity of a repair, so the reconciler can tell how long the same one has been outstanding. */
export function repairKey(r: EnqueueRepair): string {
  return r.kind === 'finish-enqueue' ? `finish:${r.set}:${r.ids.join(',')}` : `clear:${r.id}`;
}

const hasDispatchLabel = (i: Issue): boolean => (i.labels ?? []).some(isDispatchLabel);

function setOf(i: Issue): string[] {
  const raw = i.metadata?.[META_ENQUEUE_SET];
  return typeof raw === 'string' ? raw.split(',').filter((s) => s !== '') : [];
}

/**
 * What a restart (or a crash) left behind. A child still open with no `dispatch-*` label whose siblings were queued by
 * the same write is queued now; an open bead with a wait reason and no label gets the reason cleared. A bead that
 * is no longer slingable (human-only, an epic, closed, deferred) is left alone, as is any set older than the window.
 * `now` is epoch milliseconds.
 */
export function enqueueRepairs(issues: readonly Issue[], now: number): EnqueueRepair[] {
  const byId = new Map(issues.map((i): [string, Issue] => [i.id, i]));
  const out: EnqueueRepair[] = [];
  const done = new Set<string>();
  for (const queued of issues) {
    const set = setOf(queued);
    if (queued.status === 'closed' || set.length === 0 || !(queued.labels ?? []).includes(LABEL_QUEUED)) {
      continue;
    }
    const raw = queued.metadata?.[META_SLING];
    const at = decodeSling(typeof raw === 'string' ? raw : undefined)?.at;
    const key = set.join(',');
    if (at === undefined || done.has(key) || now - Date.parse(at) > ENQUEUE_REPAIR_WINDOW_MS) {
      continue;
    }
    done.add(key);
    const stranded = set.filter((id) => {
      const i = byId.get(id);
      return i !== undefined && i.status === 'open' && !hasDispatchLabel(i) && isSlingable(i);
    });
    if (stranded.length > 0) {
      out.push({ kind: 'finish-enqueue', ids: stranded, set: key, at });
    }
  }
  const finishing = new Set(out.flatMap((r) => (r.kind === 'finish-enqueue' ? r.ids : [])));
  for (const i of issues) {
    const reason = i.metadata?.[META_DISPATCH_WAIT_REASON];
    if (i.status === 'open' && !hasDispatchLabel(i) && typeof reason === 'string' && reason !== '' && !finishing.has(i.id)) {
      out.push({ kind: 'clear-wait-reason', id: i.id });
    }
  }
  return out;
}

/** Why a child is not enqueued, from the snapshot: the reason a refusal reports; undefined when it can be queued. */
export function notEnqueueable(issue: Issue | undefined, id: string): string | undefined {
  if (issue === undefined) {
    return `${id} is not known`;
  }
  if (issue.status !== 'open' || hasDispatchLabel(issue)) {
    return `${id} is not ready (not open, or already dispatched)`;
  }
  return undefined;
}

/**
 * Applies a repair (bw-pbhb, R13). Finishing queues the stranded ids with the batch's own set and time, so they read as
 * the same enqueue; `ifStatus: 'open'` leaves one that moved on since the read alone. Clearing drops the leftover reason.
 */
export async function applyEnqueueRepair(backend: Pick<IssueBackend, 'update' | 'updateMany' | 'unsetMetadata'>, r: EnqueueRepair): Promise<void> {
  if (r.kind === 'clear-wait-reason') {
    await backend.unsetMetadata(r.id, META_DISPATCH_WAIT_REASON);
    return;
  }
  const changes = enqueueChanges(r.set.split(','), r.at);
  if (backend.updateMany) {
    await backend.updateMany(r.ids, changes, { ifStatus: 'open' });
    return;
  }
  for (const id of r.ids) {
    await backend.update(id, changes);
  }
}
