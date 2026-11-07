/**
 * A bead's root causes (docs/design/dispatch-views.md §9): the upstream open beads, found by
 * walking `DispatchItem.unmet` chains, that have no unmet of their own — the beads a person would
 * actually have to act on to eventually unblock the one they started from. Pure; reads only
 * `DispatchModel.items`.
 */

import { DispatchItem, DispatchModel, DispatchState, EpicSummary } from '../dispatch/model/dispatch';
import { VERB_TABLE } from './beadContext';

/**
 * Whose move a root-cause bead's state represents: `you` (it is on the dispatcher user to act),
 * `nobody` (eligible, but no one has claimed it), `not-ready` (blocked on a dependency or a gate), `system` (the dispatcher machinery is already working it) or `outside` (in
 * progress, but never started by the dispatcher). Covers every `DispatchState` exactly once.
 */
export type WhoseMove = 'you' | 'nobody' | 'not-ready' | 'system' | 'outside';

const WHOSE_MOVE: Record<DispatchState, WhoseMove> = {
  'session-lost': 'you',
  'runner-offline': 'you',
  'needs-input': 'you',
  failed: 'you',
  'awaiting-merge': 'you',
  review: 'you',
  'cleanup-pending': 'you',
  yours: 'you',
  ready: 'nobody',
  deferred: 'not-ready',
  waiting: 'not-ready',
  gated: 'not-ready',
  'in-session': 'system',
  queued: 'system',
  retrying: 'system',
  verifying: 'system',
  merging: 'system',
  'pr-open': 'system',
  parked: 'system',
  outside: 'outside',
};

export interface RootCause {
  id: string;
  title: string;
  state: DispatchState;
  whoseMove: WhoseMove;
  /** Dependency hops from the bead `rootCauses` was asked about; a whole-epic wait's expansion costs no extra hop. */
  hops: number;
  /** The first `VERB_TABLE` row offered in this bead's state; unset when no row's `states` lists it. */
  verb?: string;
}

export interface RootCauseCycle {
  /** The bead whose own unmet chain loops back onto a bead already on the path, closing the cycle. */
  id: string;
  hops: number;
}

export interface RootCauses {
  you: RootCause[];
  nobody: RootCause[];
  notReady: RootCause[];
  system: RootCause[];
  outside: RootCause[];
  /** Each dependency cycle found while walking, reported in its own right rather than as a root cause. */
  cycles: RootCauseCycle[];
}

const GROUP_KEY: Record<WhoseMove, keyof Omit<RootCauses, 'cycles'>> = {
  you: 'you',
  nobody: 'nobody',
  'not-ready': 'notReady',
  system: 'system',
  outside: 'outside',
};

/**
 * The root cause's own "fix" verb, read off the one shared `VERB_TABLE`: Hold/Release hold (bw-eptd.5) are
 * excluded -- they pause or resume Beadweaver's own machinery, never move a bead toward unblocking anything,
 * so they are never a root cause's "fix" even though `HOLDABLE_STATES` makes one of them match almost every
 * state (otherwise every root cause would show Hold, including a `queued`/`outside` one with no real fix at all).
 * Verify now (bw-eptd.11) is excluded for the same reason: it is on every open state, and by state alone it is
 * not a fix -- what it does depends on the bead (`verifyNowDecision`).
 */
const NOT_A_FIX: readonly string[] = ['hold', 'releaseHold', 'verifyNow'];
const firstVerb = (state: DispatchState): string | undefined => VERB_TABLE.find((v) => v.states.includes(state) && !NOT_A_FIX.includes(v.kind))?.command;

/** `rootCauses` for a bead nothing resolved (unknown id, or every list empty). */
const EMPTY: RootCauses = { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] };

/**
 * `id`'s root causes, grouped by whose move each one is. Walks `unmet` from `id` outward: a bead
 * with its own unmet keeps walking (depth-first); one with none is a root cause, recorded once at
 * its shortest hop count. A whole-epic wait (`epicWaits`) is not itself a node — epics carry no
 * `DispatchItem` — so it expands directly to that epic's own startable beads (`epicId` match with
 * no unmet of their own), at the hop the epic entry itself would have cost; a member that is not
 * itself startable is not a root cause and is not walked into (acting on the epic means acting on
 * whichever of its beads can be started now). A path that revisits a bead already on it is a
 * cycle: reported once, by the id that closes the loop, and walked no further.
 */
export function rootCauses(model: DispatchModel, id: string): RootCauses {
  const items = new Map(model.items.map((i) => [i.id, i]));
  const root = items.get(id);
  if (!root) {
    return EMPTY;
  }

  const out: RootCauses = { you: [], nobody: [], notReady: [], system: [], outside: [], cycles: [] };
  const foundHops = new Map<string, number>();
  const cycleFound = new Set<string>();

  const recordCause = (item: DispatchItem, hops: number): void => {
    const known = foundHops.get(item.id);
    if (known !== undefined && known <= hops) {
      return;
    }
    foundHops.set(item.id, hops);
    const whoseMove = WHOSE_MOVE[item.state];
    const cause: RootCause = { id: item.id, title: item.title, state: item.state, whoseMove, hops, ...(firstVerb(item.state) !== undefined ? { verb: firstVerb(item.state) } : {}) };
    const group = out[GROUP_KEY[whoseMove]];
    const i = group.findIndex((c) => c.id === item.id);
    if (i >= 0) {
      group[i] = cause;
    } else {
      group.push(cause);
    }
  };

  const startableMembersOf = (epicId: string): DispatchItem[] => model.items.filter((m) => m.epicId === epicId && m.unmet.length === 0);

  const walk = (unmet: readonly string[], epicWaits: readonly string[], hops: number, path: ReadonlySet<string>): void => {
    for (const blockerId of unmet) {
      if (epicWaits.includes(blockerId)) {
        for (const startable of startableMembersOf(blockerId)) {
          recordCause(startable, hops);
        }
        continue;
      }
      if (path.has(blockerId)) {
        if (!cycleFound.has(blockerId)) {
          cycleFound.add(blockerId);
          out.cycles.push({ id: blockerId, hops });
        }
        continue;
      }
      const item = items.get(blockerId);
      if (!item) {
        continue; // closed, or not a tracked work item: not a live cause.
      }
      if (item.unmet.length === 0) {
        recordCause(item, hops);
        continue;
      }
      walk(item.unmet, item.epicWaits, hops + 1, new Set(path).add(blockerId));
    }
  };

  walk(root.unmet, root.epicWaits, 1, new Set([id]));
  return out;
}

/** `RootCauses`' groups, in the order the trace panel lists them (matching this module's own declaration order). */
export const WHOSE_MOVE_GROUPS: ReadonlyArray<keyof Omit<RootCauses, 'cycles'>> = ['you', 'nobody', 'notReady', 'system', 'outside'];

/** Every root cause across every whose-move group, in `WHOSE_MOVE_GROUPS` order (never `cycles`, which is not a cause to act on). */
export function flattenCauses(causes: RootCauses): RootCause[] {
  return WHOSE_MOVE_GROUPS.flatMap((g) => causes[g]);
}

/** The lowest-hop root cause that has a verb to run, ties broken by `WHOSE_MOVE_GROUPS` order then walk order; unset when no cause has one (every group is `system`/`outside`, or there are no causes at all). */
function fastestCause(causes: RootCauses): RootCause | undefined {
  const actionable = flattenCauses(causes).filter((c) => c.verb !== undefined);
  return actionable.length === 0 ? undefined : actionable.reduce((best, c) => (c.hops < best.hops ? c : best));
}

export interface TraceView {
  /** Unset when `centerId` names no open bead the model carries. */
  center?: { id: string; title: string; steps: number; unblockCount: number };
  /** `center`'s root causes, grouped by whose move (`rootCauses`). Every group empty with no centre. */
  causes: RootCauses;
  /** The whole epics `center` directly waits on (`DispatchItem.epicWaits`), with titles. Empty with no centre or none. */
  epicWaits: { id: string; title: string }[];
  /** The fastest root cause to act on ({@link fastestCause}); unset with no centre, no causes, or no actionable one. */
  fastest?: RootCause;
}

/** `rootCauses(model, centerId)` plus the summary a trace panel needs beside it: the bead's own step count and unlock
 * count, the whole epics it directly waits on, and which root cause is fastest to act on. Pure, like `rootCauses`. */
export function buildTraceView(model: DispatchModel, centerId: string | undefined): TraceView {
  const item = centerId !== undefined ? model.items.find((i) => i.id === centerId) : undefined;
  if (!item) {
    return { causes: EMPTY, epicWaits: [] };
  }
  const epics = new Map(model.epics.map((e): [string, EpicSummary] => [e.id, e]));
  const causes = rootCauses(model, item.id);
  return {
    center: { id: item.id, title: item.title, steps: item.steps, unblockCount: item.unblockCount },
    causes,
    epicWaits: item.epicWaits.map((epicId) => ({ id: epicId, title: epics.get(epicId)?.title ?? epicId })),
    fastest: fastestCause(causes),
  };
}
