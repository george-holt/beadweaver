/**
 * What the Active Beads and Epics trees show (docs/design/dispatch-views.md §4.1), as plain data: the
 * model's rank order and held states turned into labels, descriptions, icons and context values.
 * No `vscode` import, so it is unit-tested without a host; `dispatchTrees.ts` maps a `BeadNode`
 * onto a `TreeItem`.
 */

import { WhyBar, whyBarLines } from '../dispatch/model/whyBar';
import {
  activeBeadsGroupOf,
  ActiveBeadsNode,
  activeNodeOf,
  ClosedItem,
  DispatchItem,
  DispatchModel,
  DispatchState,
  EpicSummary,
  HOLDABLE_STATES,
  SESSION_STATES,
  SessionPresence,
  WAITING_STATES,
  sessionPresenceOf,
  STATE_PRESENTATION,
  stateIconOf,
  STATES,
  stateWordOf,
  VISIBLE_GROUP_LABEL,
  VisibleGroup,
  visibleGroupOf,
  visibleGroupsOf,
  waitingFor,
} from '../dispatch/model/dispatch';
import { currentPhaseWord, formatDuration } from './dispatchGraphModel';
import { budgetFromWaitReason } from '../dispatch/conventions';
import { foldQueue, foldRowId, foldRowLabel, QueueFoldRow } from './queueFold';
import { PendingActionEntry, pendingLabel } from '../dispatch/pendingActions';
import { DEFAULT_LANDED_WINDOW_MS, LandedBead } from '../dispatch/model/landed';
import { stateToken } from '../dispatch/model/stateColours';

/** What a node builder needs of the shared pending registry (`PendingActions`'s own public shape, so a test
 * can pass a stub implementing only these two methods): an in-flight mark overrides the row's word and icon
 * (AC2); a failure (cleared on the next fresh attempt or model prune) appends the reason inline (AC6). */
export interface PendingView {
  get(id: string): PendingActionEntry | undefined;
  failureFor(id: string): string | undefined;
}

/** A row's word and icon: `STATE_PRESENTATION`'s, or for a Waiting-on-you bead "Waiting on you · <reason>" with the
 * reason's own icon (bw-eptd.3). */
function presentationOf(i: DispatchItem): { word: string; icon: string; color?: string } {
  return { word: stateWordOf(i), ...stateIconOf(i) };
}

/** `STATE_PRESENTATION`'s shape, generalised past `DispatchState` so `pendingOverride` also covers Sling's
 * made-up "ready" word ("Eligible") swapped for "Slinging…". */
function pendingOverride(base: { word: string; icon: string; color?: string }, id: string, pending: PendingView | undefined): { word: string; icon: string; color?: string } {
  const entry = pending?.get(id);
  if (entry) {
    return { word: pendingLabel(entry), icon: 'sync', color: base.color };
  }
  const failure = pending?.failureFor(id);
  return failure ? { word: `${base.word} · ${failure}`, icon: 'warning', color: base.color } : base;
}

/** A codicon id and, optionally, the id of the `ThemeColor` that tints it. */
export interface Icon {
  icon: string;
  color?: string;
}

export interface BeadNode extends Partial<Icon> {
  id: string;
  label: string;
  description: string;
  tooltip: string;
  /** Picks the inline and context-menu actions in package.json (`viewItem == …`). */
  contextValue: string;
  /**
   * Open blockers / open dependents (bw-eazq.4): unset (or 0) on a row built without full graph
   * metrics (e.g. the ad hoc QuickPick candidates in `commandCandidates`), in which case the row
   * stays a plain leaf. A row with either greater than 0 is collapsible: `dispatchTrees.ts` builds
   * its "Waiting on (n)" / "Unblocks (n)" children lazily, via `dependencyNodes`, only once the row
   * is actually expanded.
   */
  waitingOnCount?: number;
  unblocksCount?: number;
  /** A Queue node's why-bar (bw-1wr.15): the model's own value, the same the panel's Bead column carries. */
  whyBar?: WhyBar;
  /** Set on a row built under a "Waiting on" / "Unblocks" header (`dependencyNodes`), so its tree id differs from the same bead's own row. */
  inDependencyGroup?: true;
  /** Set on a Working fold row (bw-szyr.5), which stands for many queued beads rather than one: the epic they share (undefined: none). */
  fold?: { epicId: string | undefined };
}

/** A fold row's contextValue: no bead verb applies to it, so package.json's `viewItem` clauses leave it alone. */
export const FOLD_ROW_CONTEXT = 'queue.fold';

/**
 * The Active Beads tree's id for a bead row (bw-xcza): the bead id plus where the row sits, never its state. A tree
 * item's id is how VS Code resolves a context-menu handle back to the element when the menu's command runs; a state
 * (or terminal) change while the menu is open used to re-id the row, so the handle went stale and the verb got
 * `undefined`. The row's own state is its `contextValue`, which VS Code reads freshly each time.
 */
export const activeBeadRowId = (node: Pick<BeadNode, 'id' | 'inDependencyGroup'>): string => `${node.inDependencyGroup ? 'dep' : 'bead'}:${node.id}`;

/** A session id short enough to fit a tree row's description, without hover (bw-vsnu). */
const shortSession = (id: string | undefined): string => (id ?? '').slice(0, 8);

/** The non-colour session badge every row carries (docs/decisions.md's §4.12 table, AC3): whether a
 * dispatcher session is attached right now, independent of the state word beside it. */
export const SESSION_BADGE_LABEL: Record<SessionPresence, string> = {
  live: 'live',
  ended: 'ended',
  none: 'no session',
  unknown: 'unknown',
};

/** The Active Beads pane's own session pill (bw-nzzt.1's AC5): a word only when a session actually
 * exists ("session live" / "session ended" / "session unknown"); `none` gets no session word at
 * all, since there one never existed and there is nothing to report. Distinct from
 * `SESSION_BADGE_LABEL` above, which every other tree's row still uses. */
export const SESSION_PILL_LABEL: Record<SessionPresence, string | undefined> = {
  live: 'session live',
  ended: 'session ended',
  none: undefined,
  unknown: 'session unknown',
};

/** The eligible beads in the active rank order: `#rank P<effective priority> title`. */
export function queueNodes(model: DispatchModel): BeadNode[] {
  const byId = new Map(model.items.map((i) => [i.id, i]));
  return model.queue.map((id, n) => {
    const item = byId.get(id)!;
    const via = item.priorityFrom ? ` · ↑ via ${item.priorityFrom}` : '';
    return {
      id,
      label: `#${n + 1} P${item.effectivePriority} ${item.title}`,
      description: `${id}${via}`,
      tooltip: item.whyBar ? `${tooltip(item)}\n${whyBarLines(item.whyBar).join('\n')}` : tooltip(item),
      ...(item.whyBar ? { whyBar: item.whyBar } : {}),
      contextValue: 'queue.bead',
      icon: 'circle-large-outline',
    };
  });
}

/** `session.<state>`, `session.<state>-terminal` (a live in-session bead with a terminal to attach to) or
 * `session.yours-manual` (a manual claim, bw-vsnu): every row this module builds outside Queue and Epics
 * uses this same contextValue scheme, so package.json's `session.*` `when` clauses keep matching regardless
 * of which group now shows the row. */
function stateContextValue(i: DispatchItem): string {
  const manual = i.state === 'yours' && i.manualClaim;
  return i.terminal ? `session.${i.state}-terminal` : manual ? 'session.yours-manual' : `session.${i.state}`;
}

/** The state word `currentPhaseWord` falls back to for a `queued` bead (bw-ajwn.7): "Queued · 3m", the wait
 * so far, since a queued bead carries no step events of its own to show instead -- the launcher's sling phases
 * (bw-ajwn.3) always close out before a bead ever becomes `dispatch-queued`, so `currentPhase` is never set for
 * one. Every other state's bare word is unchanged. */
function queueAwareWord(i: DispatchItem, p: { word: string }): string {
  // bw-yjdk.4: held by the capacity gate (`window:`/`week:` wait reason): say so, with when it starts again.
  const budget = i.state === 'queued' ? budgetFromWaitReason(i.waitReason) : undefined;
  if (budget) {
    return `Held until ${budget.period} reset · ${budget.resetISO.slice(0, 16).replace('T', ' ')}Z`;
  }
  // bw-yjdk.5: every other wait reason starts the row with what it waits for.
  const waiting = waitingFor(i);
  const age = i.state === 'queued' && i.queuedAgeMs !== undefined ? ` · ${formatDuration(i.queuedAgeMs)}` : '';
  return waiting !== undefined ? `${waiting}${age}` : `${p.word}${age}`;
}

/** One bead, as a row for any tree but Queue and Epics (whose own node builders have their own label/contextValue
 * shape): `STATE_PRESENTATION`'s word and icon, plus the non-colour session badge (AC3) and the manual-claim's
 * own chat note in place of it (bw-vsnu) -- that note already says live/ended, so the generic badge would only
 * repeat it. */
function beadNode(i: DispatchItem, pending?: PendingView): BeadNode {
  const p = presentationOf(i);
  const manual = i.state === 'yours' && i.manualClaim;
  const manualNote = manual ? ` · session ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` : '';
  const badge = manual ? '' : ` · ${SESSION_BADGE_LABEL[sessionPresenceOf(i)]}`;
  const { word, icon, color } = pendingOverride({ ...p, word: currentPhaseWord(i, queueAwareWord(i, p)) }, i.id, pending);
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: `${word}${manualNote}${i.stale ? ' · claim idle' : ''}${badge}${i.prUrl ? ` · ${i.prUrl}` : ''}`,
    tooltip: tooltip(i),
    contextValue: stateContextValue(i),
    icon,
    color,
  };
}

/** Every open bead as a row, in state order (`STATES`): the single source `commandCandidates` filters from,
 * independent of which tree (if any) a state's rows show in -- so narrowing the Active Beads pane to the
 * states `activeBeadsNodes` below actually displays never narrows what a command can act on. */
export function allBeadNodes(model: DispatchModel, pending?: PendingView): BeadNode[] {
  return [...model.items].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((i) => beadNode(i, pending));
}

/** One of the Active Beads pane's three visible groups (bw-eptd.7): Working's rows are beads; Needs You's are
 * `needsYouModel.ts`'s `activeBeadsNeedsYouRows` (a flat list, pending asks folded in), and Done is a `LandedNode`. */
export interface ActiveBeadsGroupNode {
  kind: 'activeBeadsGroup';
  id: string;
  group: Exclude<VisibleGroup, 'done'>;
  label: string;
  icon: string;
  children: BeadNode[];
}

export const VISIBLE_GROUP_ICON: Record<VisibleGroup, string> = { queued: 'clock', working: 'pulse', waitingOnYou: 'bell', done: 'history' };

/**
 * A Working bead flagged by a heuristic (bw-hbeg): stalled, no commit, still queued past `waitAlertMinutes`, or a stale
 * claim. These left Needs You -- the system may still be making progress -- so the row says it in its own icon and a
 * note instead. Undefined for a bead with no such flag.
 */
function heuristicFlagOf(i: DispatchItem): { note: string; icon: string; color: string } | undefined {
  if (i.state === 'in-session' && i.stalled) {
    return { note: ' · stalled', icon: 'clock', color: stateToken('needs-user') };
  }
  if (i.state === 'in-session' && i.runaway?.kind === 'no-commit') {
    return { note: ` · no commit for ${i.runaway.minutes}m`, icon: 'git-commit', color: stateToken('needs-user') };
  }
  if (i.state === 'queued' && i.queueStale) {
    return { note: ' · still queued', icon: 'clock', color: stateToken('needs-user') };
  }
  if (i.state === 'yours' && i.stale) {
    return { note: '', icon: 'history', color: stateToken('needs-user') };
  }
  return undefined;
}

/** Like `beadNode`, but the Active Beads pane's own session pill (`SESSION_PILL_LABEL`) instead of the
 * generic badge every other tree uses (docs/design/dispatch-views.md's Active Beads table). */
function activeBeadNode(i: DispatchItem, pending?: PendingView): BeadNode {
  const flag = heuristicFlagOf(i);
  const p = flag ? { ...presentationOf(i), icon: flag.icon, color: flag.color } : presentationOf(i);
  const manual = i.state === 'yours' && i.manualClaim;
  const manualNote = manual ? ` · session ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` : '';
  const pillWord = manual ? undefined : SESSION_PILL_LABEL[sessionPresenceOf(i)];
  const pill = pillWord ? ` · ${pillWord}` : '';
  const { word, icon, color } = pendingOverride({ ...p, word: currentPhaseWord(i, queueAwareWord(i, p)) }, i.id, pending);
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: `${word}${flag?.note ?? ''}${manualNote}${i.stale ? ' · claim idle' : ''}${pill}`,
    tooltip: tooltip(i),
    contextValue: stateContextValue(i),
    icon,
    color,
    waitingOnCount: i.unmet.length,
    unblocksCount: i.opens.length + i.advances.length,
  };
}

/** Working's rows in lifecycle order (bw-eptd.7): running, then verifying, merging, and parked last. */
const WORKING_ORDER: readonly (ActiveBeadsNode | 'parked')[] = ['working', 'verifying', 'merging', 'parked'];

/** The group an item is in, as the view reads it: `activeBeadsGroupOf` for the sidebar pane and Now tab (bw-hbeg, bw-rjtj; it sends a label-conflicted bead to Needs You), `visibleGroupOf` otherwise. */
const groupIn = (i: DispatchItem, activeBeads: boolean): string | undefined => (activeBeads ? activeBeadsGroupOf(i) : visibleGroupOf(i));

/**
 * The Active Beads pane's Working group (bw-eptd.7): every bead actually moving (`visibleGroupOf`), in `WORKING_ORDER`,
 * each row naming its own state. Queued beads are their own group, `queuedNode` (bw-hfze.8). Always returned, an empty one
 * as 'Working (0)', so the rows below it do not jump as beads move (bw-kbyk).
 */
export function workingNode(model: DispatchModel, pending?: PendingView, activeBeads = false): ActiveBeadsGroupNode {
  const step = (i: DispatchItem): number => WORKING_ORDER.indexOf(i.state === 'parked' ? 'parked' : activeNodeOf(i) ?? 'parked');
  const items = model.items.filter((i) => groupIn(i, activeBeads) === 'working').sort((a, b) => step(a) - step(b));
  return {
    kind: 'activeBeadsGroup',
    id: 'active.working',
    group: 'working',
    label: `${VISIBLE_GROUP_LABEL.working} (${items.length})`,
    icon: VISIBLE_GROUP_ICON.working,
    children: items.map((i) => activeBeadNode(i, pending)),
  };
}

/**
 * The Active Beads pane's Queued group (bw-hfze.8): beads waiting for a free session, a bead that must finish or a usage
 * reset -- not Working. bw-szyr.5: the conveyor. Queued beads fold per epic at the top, the next starters follow (next
 * starter lowest). `foldQueue` is the one function the Dispatch panel's queue list reads too. Always returned, an empty one
 * as 'Queued (0)'.
 */
export function queuedNode(model: DispatchModel, pending?: PendingView, activeBeads = false): ActiveBeadsGroupNode {
  const items = model.items.filter((i) => groupIn(i, activeBeads) === 'queued');
  const { folds, shown } = foldQueue(items);
  const byId = new Map(items.map((i) => [i.id, i]));
  return {
    kind: 'activeBeadsGroup',
    id: 'active.queued',
    group: 'queued',
    label: `${VISIBLE_GROUP_LABEL.queued} (${items.length})`,
    icon: VISIBLE_GROUP_ICON.queued,
    children: [...folds.map((f) => foldNode(f)), ...shown.map((q) => activeBeadNode(byId.get(q.id)!, pending))],
  };
}

/** `QueueFoldRow` as a plain leaf row (bw-szyr.5): "bw-jmuy: 9 more queued"; clicking it opens the epic's queue in the Dispatch panel. */
function foldNode(f: QueueFoldRow): BeadNode {
  return {
    id: foldRowId(f.epicId),
    label: foldRowLabel(f),
    description: '',
    tooltip: `${foldRowLabel(f)}\nClick to open the queue in the Dispatch panel.`,
    contextValue: FOLD_ROW_CONTEXT,
    icon: 'layers',
    fold: { epicId: f.epicId },
  };
}

/** The ids Waiting on you, Ready to merge included (bw-eptd.7). */
export const waitingOnYouIds = (model: DispatchModel): string[] => visibleGroupsOf(model.items).waitingOnYou;

/** The Active Beads pane's Done group (bw-eptd.7; Landed, bw-vkgh.4): the beads the landed model (bw-vkgh.1's
 * `landedBeads`) says closed within its window, newest first. */
export interface LandedNode {
  kind: 'landed';
  id: 'active.done';
  label: string;
  icon: string;
  children: BeadNode[];
}

export const LANDED_NODE_ICON = VISIBLE_GROUP_ICON.done;

/** "4h" for the default 4-hour window -- the node's label names the window, not a count, since
 * every other lifecycle node's `(n)` already means something else (how many beads are in it). */
function landedWindowLabel(windowMs: number): string {
  return `${windowMs / (60 * 60 * 1000)}h`;
}

/** One closed bead in the Landed node: close time, and how many beads it unblocked. */
function landedBeadNode(l: LandedBead, pending?: PendingView): BeadNode {
  // A pending Close shows its bead in Done at once (bw-gyke.7), still saying "Closing…" until the store has it closed.
  const entry = pending?.get(l.id);
  return {
    id: l.id,
    label: `${l.id} ${l.title}`,
    description: entry ? pendingLabel(entry) : `Closed ${l.age} · unblocked ${l.unblocked.length}`,
    tooltip: `${l.id}: ${l.title}\nClosed ${l.age}${l.unblocked.length > 0 ? `\nUnblocked ${l.unblocked.join(', ')}` : ''}`,
    contextValue: 'bead.landed',
    icon: 'check',
  };
}

/**
 * The Active Beads pane's Done group (bw-eptd.7; Landed, bw-vkgh.4, parity with the Now view's Done column,
 * bw-vkgh.2): last in order, undefined when the landed model is empty -- `dispatchTrees.ts` shows 'Done (0)'
 * in its place (bw-nzzt.6), since a closed bead is never a `DispatchItem`.
 */
export function landedNode(model: DispatchModel, pending?: PendingView): LandedNode | undefined {
  if (model.landed.length === 0) {
    return undefined;
  }
  return {
    kind: 'landed',
    id: 'active.done',
    label: `${VISIBLE_GROUP_LABEL.done} (${landedWindowLabel(DEFAULT_LANDED_WINDOW_MS)})`,
    icon: LANDED_NODE_ICON,
    children: model.landed.map((l) => landedBeadNode(l, pending)),
  };
}

/** The contextValue of a Done row whose cleanup the reconciler will retry (bw-hbeg): package.json offers Retry cleanup on it. */
export const CLEANUP_RETRYABLE_CONTEXT = 'bead.cleanup-retryable';

/** A merged bead whose worktree/branch removal the reconciler will retry itself (bw-hbeg): its work landed, so it is
 * Done, with a warning icon because something is still left behind, and Retry cleanup to run it now. */
function cleanupDoneNode(i: DispatchItem, pending?: PendingView): BeadNode {
  const { word, icon, color } = pendingOverride({ word: 'Merged · cleanup pending', icon: 'warning', color: stateToken('done') }, i.id, pending);
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: word,
    tooltip: `${i.id}: ${i.title}\nMerged, but its worktree or branch is still there. The reconciler retries the cleanup on its own; Retry cleanup runs it now.`,
    contextValue: CLEANUP_RETRYABLE_CONTEXT,
    icon,
    color,
  };
}

/**
 * The Active Beads pane's Done group (bw-hbeg): the beads whose cleanup the reconciler will retry (`activeBeadsGroupOf`
 * 'done'), then `landedNode`'s landed beads. Always returned: "Done (0)" with nothing in it, else "Done (4h)", the
 * landed window.
 */
export function doneNode(model: DispatchModel, pending?: PendingView): LandedNode {
  const cleanups = model.items.filter((i) => activeBeadsGroupOf(i) === 'done').map((i) => cleanupDoneNode(i, pending));
  // A closed bead still labelled cleanup-pending is in both lists; keep its cleanup row (it carries Retry cleanup) (bw-ecuk).
  const cleanupIds = new Set(cleanups.map((c) => c.id));
  const children = [...cleanups, ...(landedNode(model, pending)?.children ?? []).filter((c) => !cleanupIds.has(c.id))];
  return {
    kind: 'landed',
    id: 'active.done',
    label: `${VISIBLE_GROUP_LABEL.done} (${children.length === 0 ? 0 : landedWindowLabel(DEFAULT_LANDED_WINDOW_MS)})`,
    icon: LANDED_NODE_ICON,
    children,
  };
}

/** An epic in the Epics tree. Its beads are `epicBeadNodes`. */
export interface EpicNode {
  id: string;
  label: string;
  description: string;
  tooltip: string;
  contextValue: 'epic';
}

/** One priority band of the Epics tree: `label` is "P0".."P4". */
export interface EpicBand {
  priority: number;
  label: string;
  epics: EpicNode[];
}

/**
 * The open epics grouped by their bd priority (docs/design/dispatch-views.md Q11). Bands with no epic are
 * left out. `model.epics` is already in (priority, created_at, id) order, so grouping it keeps that order
 * inside each band. An epic's description is `●<in flight> ◌<open, not held> · <n> eligible`. Under `filter`
 * (bw-nzzt.4) an epic stays when it matches on type and text itself or still has a bead that passes; the
 * default filter keeps every open epic, an empty one included.
 */
export function epicBands(model: DispatchModel, filter: IssueFilter = DEFAULT_ISSUE_FILTER): EpicBand[] {
  const bands = new Map<number, EpicNode[]>();
  for (const e of model.epics) {
    if (!matchesIssueFilter(filter, { ...e, issueType: 'epic' }) && epicBeadNodes(model, e.id, undefined, filter).length === 0) {
      continue;
    }
    const nodes = bands.get(e.priority) ?? [];
    nodes.push(epicNode(e));
    bands.set(e.priority, nodes);
  }
  return [...bands.entries()].sort(([a], [b]) => a - b).map(([priority, epics]) => ({ priority, label: `P${priority}`, epics }));
}

function epicNode(e: EpicSummary): EpicNode {
  return {
    id: e.id,
    label: `${e.id} ${e.title}`,
    description: `●${e.inFlight} ◌${e.open - e.inFlight} · ${e.eligible} eligible`,
    tooltip: `${e.id}: ${e.title}
P${e.priority} · ${e.done} done, ${e.open} open${e.capstone ? `
${e.capstone}` : ''}`,
    contextValue: 'epic',
  };
}

/** One bead as a row under an epic, or under "No epic" (`noEpicBeadNodes`): lighter than `beadNode` (no session
 * badge detail beyond the word), since neither place is the Sessions tree. `queue.bead` marks an eligible bead
 * (so Sling works from here, same as the Queue tree); `bead.deferred` marks a deferred one, so Undefer Issue…
 * can find it (bw-nzzt.3 AC3) now that the Issues tree -- the only other place that distinguished it -- is gone;
 * A `.session` suffix, on any of the above, marks
 * a bead that records a real session (`i.session`, the id Copy session id… puts on the clipboard) -- package.json's
 * `closeIssue`/`undeferIssue`/`deleteIssue` tolerate it as an optional suffix so they keep matching a sessioned bead. */
function issueBeadNode(i: DispatchItem, pending?: PendingView): BeadNode {
  const p = presentationOf(i);
  const base = i.state === 'ready' ? 'queue.bead' : i.state === 'deferred' ? 'bead.deferred' : 'bead';
  const { word, icon, color } = pendingOverride({ ...p, word: currentPhaseWord(i, queueAwareWord(i, p)) }, i.id, pending);
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: `${word} · ${SESSION_BADGE_LABEL[sessionPresenceOf(i)]}`,
    tooltip: tooltip(i),
    contextValue: i.session !== undefined ? `${base}.session` : base,
    icon,
    color,
    waitingOnCount: i.unmet.length,
    unblocksCount: i.opens.length + i.advances.length,
  };
}

/** `mine`, the eligible ones first in queue order, then the rest by priority and id -- the order an epic's own
 * bead list, and the "No epic" node's list, both show their beads in. */
function byQueueThenPriority(mine: DispatchItem[], queue: readonly string[]): DispatchItem[] {
  const queueAt = new Map(queue.map((id, n) => [id, n]));
  const ready = mine.filter((i) => queueAt.has(i.id)).sort((a, b) => queueAt.get(a.id)! - queueAt.get(b.id)!);
  const rest = mine.filter((i) => !queueAt.has(i.id)).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [...ready, ...rest];
}

/** The All Issues filter's status buckets (bw-nzzt.4): bd's own statuses, as far as the dispatch model can tell
 * them apart. `blocked` is a bead waiting on an open blocker (`waiting`), not only bd's explicit `blocked`
 * status, which the model does not carry separately. */
export const ISSUE_STATUSES = ['open', 'in_progress', 'blocked', 'deferred', 'closed'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_STATUS_LABEL: Record<IssueStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  blocked: 'Waiting on other beads',
  deferred: 'Deferred',
  closed: 'Closed',
};

/** The types the type picker always offers; any other type a bead carries is added to the picker as found. */
export const ISSUE_TYPES: readonly string[] = ['epic', 'feature', 'task', 'bug', 'chore', 'spike'];

/** Which status bucket a dispatch state reads as. `cleanup-pending` names a closed bead (merged, its worktree
 * not yet removed), so it is `closed` and hidden by default like any other closed bead. */
export function statusOfState(state: DispatchState): IssueStatus {
  switch (state) {
    case 'deferred':
      return 'deferred';
    case 'cleanup-pending':
      return 'closed';
    case 'waiting':
      return 'blocked';
    case 'gated':
    case 'ready':
      return 'open';
    default:
      return 'in_progress';
  }
}

/**
 * The All Issues filter (bw-nzzt.4): a bead shows when its status is in `statuses`, its type is in `types`
 * (empty means every type) and `text` (trimmed, case-insensitive; empty means anything) is part of its id or
 * title. Status applies to beads only: every epic the tree shows is open, so an epic matches on type and text.
 */
export interface IssueFilter {
  statuses: readonly IssueStatus[];
  types: readonly string[];
  text: string;
}

/** Closed hidden, everything else shown: the tree as it was before filters existed. */
export const DEFAULT_ISSUE_FILTER: IssueFilter = { statuses: ISSUE_STATUSES.filter((s) => s !== 'closed'), types: [], text: '' };

/** What `matchesIssueFilter` reads of a bead or an epic. */
export interface FilterableIssue {
  id: string;
  title: string;
  issueType: string;
  /** Unset for an epic: status does not apply to it. */
  status?: IssueStatus;
}

/** The pure filter: status set, type set and text, all three must pass. */
export function matchesIssueFilter(filter: IssueFilter, issue: FilterableIssue): boolean {
  if (issue.status !== undefined && !filter.statuses.includes(issue.status)) {
    return false;
  }
  if (filter.types.length > 0 && !filter.types.includes(issue.issueType)) {
    return false;
  }
  const text = filter.text.trim().toLowerCase();
  return text === '' || issue.id.toLowerCase().includes(text) || issue.title.toLowerCase().includes(text);
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** True when the filter differs from `DEFAULT_ISSUE_FILTER` (what the Clear filters button resets to). */
export function isIssueFilterActive(filter: IssueFilter): boolean {
  return !sameSet(filter.statuses, DEFAULT_ISSUE_FILTER.statuses) || filter.types.length > 0 || filter.text.trim() !== '';
}

/** The active filters as text, for the All Issues view's description: `Status: Open, Closed · Type: bug ·
 * "login"`. Undefined when no filter is active, so the description goes away. */
export function issueFilterDescription(filter: IssueFilter): string | undefined {
  if (!isIssueFilterActive(filter)) {
    return undefined;
  }
  const parts: string[] = [];
  if (!sameSet(filter.statuses, DEFAULT_ISSUE_FILTER.statuses)) {
    const statuses = ISSUE_STATUSES.filter((s) => filter.statuses.includes(s));
    parts.push(`Status: ${statuses.length > 0 ? statuses.map((s) => ISSUE_STATUS_LABEL[s]).join(', ') : 'none'}`);
  }
  if (filter.types.length > 0) {
    parts.push(`Type: ${filter.types.join(', ')}`);
  }
  if (filter.text.trim() !== '') {
    parts.push(`"${filter.text.trim()}"`);
  }
  return parts.join(' · ');
}

/** A stored filter read back from workspaceState, defensively: anything malformed falls back to the default,
 * part by part, and an unknown status is dropped. */
export function parseIssueFilter(raw: unknown): IssueFilter {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
  const statuses = strings(o.statuses)?.filter((s): s is IssueStatus => (ISSUE_STATUSES as readonly string[]).includes(s));
  return {
    statuses: statuses ?? DEFAULT_ISSUE_FILTER.statuses,
    types: strings(o.types) ?? DEFAULT_ISSUE_FILTER.types,
    text: typeof o.text === 'string' ? o.text : DEFAULT_ISSUE_FILTER.text,
  };
}

const itemMatches = (filter: IssueFilter, i: DispatchItem): boolean => matchesIssueFilter(filter, { ...i, status: statusOfState(i.state) });

/** The contextValue kind of a closed bead's row (bw-vrtg: `rowContextValue` reads it to set the `closed` menu fact). */
export const CLOSED_ROW_KIND = 'bead.closed';

/** A closed bead (`model.closedItems`) as a row: no dispatch state left to show, so a plain "Closed". */
function closedBeadNode(c: ClosedItem): BeadNode {
  return {
    id: c.id,
    label: `${c.id} ${c.title}`,
    description: 'Closed',
    tooltip: `${c.id}: ${c.title}\nclosed · ${c.issueType}`,
    contextValue: CLOSED_ROW_KIND,
    icon: 'pass',
  };
}

/** The closed beads the filter lets through, when it lets `closed` through at all. A closed bead still in
 * `model.items` (cleanup pending) is already a row there, so it is not repeated. */
function closedMatches(model: DispatchModel, filter: IssueFilter): ClosedItem[] {
  if (!filter.statuses.includes('closed')) {
    return [];
  }
  const open = new Set(model.items.map((i) => i.id));
  return model.closedItems.filter((c) => !open.has(c.id) && matchesIssueFilter(filter, { ...c, status: 'closed' }));
}

/** The epic a closed bead is listed under: its own epic while that epic is open (in `model.epics`), else none,
 * so it lands under "No epic" rather than nowhere. */
const closedEpicOf = (model: DispatchModel, c: ClosedItem): string | undefined => (c.epicId !== undefined && model.epics.some((e) => e.id === c.epicId) ? c.epicId : undefined);

/** The beads of one epic that pass `filter` (closed hidden by default): the eligible ones first in queue order,
 * then the rest by priority and id, then any closed ones by id. */
export function epicBeadNodes(model: DispatchModel, epicId: string, pending?: PendingView, filter: IssueFilter = DEFAULT_ISSUE_FILTER): BeadNode[] {
  const open = byQueueThenPriority(model.items.filter((i) => i.epicId === epicId && itemMatches(filter, i)), model.queue).map((i) => issueBeadNode(i, pending));
  return [...open, ...closedMatches(model, filter).filter((c) => closedEpicOf(model, c) === epicId).map(closedBeadNode)];
}

/** Every non-epic bead with no parent epic that passes `filter` (bw-nzzt.3 AC2): the "No epic" node's children,
 * in the same order as an epic's own bead list. `model.items` already excludes epics by construction
 * (`WORK_TYPES`), so filtering on a missing `epicId` is the whole test for an open bead; a closed one whose epic
 * is closed too joins them. */
export function noEpicBeadNodes(model: DispatchModel, pending?: PendingView, filter: IssueFilter = DEFAULT_ISSUE_FILTER): BeadNode[] {
  const open = byQueueThenPriority(model.items.filter((i) => i.epicId === undefined && itemMatches(filter, i)), model.queue).map((i) => issueBeadNode(i, pending));
  return [...open, ...closedMatches(model, filter).filter((c) => closedEpicOf(model, c) === undefined).map(closedBeadNode)];
}

export type DependencyGroupKind = 'waitingOn' | 'unblocks';

/** One "Waiting on" / "Unblocks" header under a bead row (bw-eazq.4), its own children built by `dependencyNodes`. */
export interface DependencyGroupNode {
  kind: 'dependencyGroup';
  id: string;
  group: DependencyGroupKind;
  label: string;
  icon: string;
  children: BeadNode[];
}

const DEPENDENCY_GROUP_ICON: Record<DependencyGroupKind, string> = { waitingOn: 'arrow-up', unblocks: 'arrow-down' };
const DEPENDENCY_GROUP_LABEL: Record<DependencyGroupKind, string> = { waitingOn: 'Waiting on', unblocks: 'Unblocks' };

/**
 * The Waiting on / Unblocks child nodes for one bead (bw-eazq.4, docs/design/dispatch-views.md): a
 * bead with open blockers gets a "Waiting on (n)" node listing them (`unmet`), and a bead with open
 * dependents gets an "Unblocks (n)" node listing what closing it would open or advance (`opens` then
 * `advances` -- the same two arrays the Dispatch panel's own Unblocks column reads), each row built
 * with `issueBeadNode` so it carries its own state word, title and id. A group with nothing in it is
 * omitted rather than shown empty. Called only from `dispatchTrees.ts`'s `getChildren`, so this runs
 * once a bead row is actually expanded, never while building the row itself.
 */
export function dependencyNodes(model: DispatchModel, beadId: string): DependencyGroupNode[] {
  const byId = new Map(model.items.map((i) => [i.id, i]));
  const item = byId.get(beadId);
  if (!item) {
    return [];
  }
  const group = (kind: DependencyGroupKind, ids: readonly string[]): DependencyGroupNode | undefined =>
    ids.length === 0
      ? undefined
      : {
          kind: 'dependencyGroup',
          id: `${beadId}.${kind}`,
          group: kind,
          label: `${DEPENDENCY_GROUP_LABEL[kind]} (${ids.length})`,
          icon: DEPENDENCY_GROUP_ICON[kind],
          children: ids.map((id) => byId.get(id)).filter((i): i is DispatchItem => i !== undefined).map((i) => ({ ...issueBeadNode(i), inDependencyGroup: true as const })),
        };
  return [group('waitingOn', item.unmet), group('unblocks', [...item.opens, ...item.advances])].filter((g): g is DependencyGroupNode => g !== undefined);
}

/** A row's tooltip; its last line (bw-eptd.11) is what Verify now would do, the same words its notification uses. */
function tooltip(i: DispatchItem): string {
  const verify = i.verifyNowHint ? `\n${i.verifyNowHint}` : '';
  const pr = i.prUrl ? `\nPull request: ${i.prUrl}` : '';
  return `${i.id}: ${i.title}\nP${i.priority}${i.effectivePriority < i.priority ? ` (effective P${i.effectivePriority})` : ''} · ${i.issueType} · unblocks ${i.unblockCount}${pr}${verify}`;
}

export type CandidateKind = 'sling' | 'startSession' | 'stop' | 'relaunch' | 'verifyNow' | 'setAside' | 'merge' | 'review' | 'viewDecision' | 'viewOutput' | 'diff' | 'show' | 'confirmAlreadyMerged' | 'confirmMergedUnverified' | 'hold' | 'releaseHold' | 'showSession' | 'hideSession';
/** The states Set aside… is offered in: the beads waiting on the human, never a live session (bw-rdcs.9). */
export const SET_ASIDE_STATES: readonly DispatchState[] = ['session-lost', 'runner-offline', ...WAITING_STATES, 'yours'];

/** The states with a session whose output can be read: running, lost, or being retried (bw-eekp). */
export const VIEW_OUTPUT_STATES: readonly DispatchState[] = ['in-session', 'session-lost', 'retrying'];

/** `#rank P<prio>` at the head of a Queue node's label (`queueNodes`), captured so `pickItem` can move it. */
const QUEUE_RANK_PREFIX = /^(#\d+ P\d+) /;

/**
 * A QuickPick row for `n`, always headed by the bead id (bw-jdag): with a long title, VS Code
 * truncates the label and pushes the description off the row, so a Queue node's `#rank P<prio>
 * title` label (the id lives only in its description) can hide the id entirely. Session and plain
 * nodes already lead with the id and pass through unchanged. `queueNodes` itself is untouched —
 * only this picker mapping moves the rank and priority into the description.
 */
export function pickItem(n: BeadNode): { id: string; label: string; description: string; detail: string | undefined } {
  const detail = n.tooltip.split('\n')[1];
  const rank = QUEUE_RANK_PREFIX.exec(n.label);
  if (rank && n.description.startsWith(n.id)) {
    const title = n.label.slice(rank[0].length);
    return { id: n.id, label: `${n.id} ${title}`, description: `${rank[1]}${n.description.slice(n.id.length)}`, detail };
  }
  return { id: n.id, label: n.label, description: n.description, detail };
}

/**
 * Show Bead…'s picker rows (bw-etzv): the `show` candidates, then each open epic. Epics are not work items, so no
 * candidate list holds them; their row says "Epic" in words (the icon is only a second cue) so one is never
 * mistaken for a card that does not exist.
 */
export function showBeadPickItems(model: DispatchModel): { id: string; label: string; description: string; detail: string | undefined }[] {
  const epics = model.epics.map((e) => ({
    id: e.id,
    label: `$(layers) ${e.id} ${e.title}`,
    description: `Epic · P${e.priority} · ${e.open} open, ${e.done} done`,
    detail: e.capstone || undefined,
  }));
  return [...commandCandidates(model, 'show').map(pickItem), ...epics];
}

/** The ranked QuickPick behind each command: only the beads the command can act on, best first. */
export function commandCandidates(model: DispatchModel, kind: CandidateKind): BeadNode[] {
  const sessions = allBeadNodes(model);
  const byId = new Map(model.items.map((i) => [i.id, i]));
  const stateOf = new Map(model.items.map((i) => [i.id, i.state]));
  const neverStarted = new Set(model.items.filter((i) => i.neverStarted).map((i) => i.id));
  const stopped = new Set(model.items.filter((i) => i.sessionStopped).map((i) => i.id));
  const withState = (...states: DispatchState[]): BeadNode[] => sessions.filter((n) => states.includes(stateOf.get(n.id)!));
  const plain = (i: DispatchItem): BeadNode => ({ id: i.id, label: `${i.id} ${i.title}`, description: i.state, tooltip: tooltip(i), contextValue: 'bead' });
  // A dead retrying bead the reconciler offered is not a Sessions-tree node, but Set aside applies to it (bw-rzuv.3).
  const endedRetrying = (): BeadNode[] => model.items.filter((i) => i.endedNoHandoff && i.state === 'retrying').map(plain);
  switch (kind) {
    case 'sling':
      return queueNodes(model);
    case 'startSession':
      return model.items.filter((i) => i.state === 'ready').map(plain);
    case 'stop':
      return withState('in-session');
    case 'relaunch':
      // Session lost, or waiting on the user with a recorded session that never started (bw-jrmm): nothing to resume there.
      return sessions.filter((n) => stateOf.get(n.id) === 'session-lost' || neverStarted.has(n.id) || stopped.has(n.id));
    case 'verifyNow':
      // Every open bead (bw-eptd.11): the closed cleanup-pending one aside, whatever its label, held ones included (they
      // are told why nothing runs). Each row's detail is what Verify now would do for it, so a pick is never a surprise.
      return model.items
        .filter((i) => i.state !== 'cleanup-pending')
        .map((i) => ({ ...plain(i), tooltip: `${i.id}: ${i.title}\n${i.verifyNowHint ?? ''}` }));
    case 'merge':
      // Merge (bw-eptd.7): offered on every bead waiting on you; Ready to merge first, then a failed check it can override.
      return [...withState('awaiting-merge'), ...withState('failed', 'needs-input')];
    case 'review':
      return withState('awaiting-merge');
    case 'viewDecision':
      return withState('failed');
    case 'viewOutput':
      return withState(...VIEW_OUTPUT_STATES);
    case 'diff':
      return withState('awaiting-merge');
    case 'setAside':
      return [...withState(...SET_ASIDE_STATES), ...endedRetrying(), ...sessions.filter((n) => stopped.has(n.id))];
    case 'confirmAlreadyMerged':
      // Confirm Already Merged… (bw-buqh): the escape hatch for a bead waiting on a failure whose branch is
      // already on main, offered regardless of the merge queue's own auto-recovery -- it self-refuses when it
      // finds no matching commit.
      return withState('failed');
    case 'confirmMergedUnverified':
      // Confirm Merged… (bw-jvwf): `mergedUnverified` overrides every base state (dispatch.ts), so this
      // reads the flag directly rather than a fixed state list.
      return model.items.filter((i) => i.mergedUnverified).map(plain);
    case 'show': {
      // `sessions` (`allBeadNodes`) now covers every item, including the ready ones `queue` already lists:
      // excluded here so a ready bead is not offered twice (bw-xuxj).
      const queue = queueNodes(model);
      const shown = new Set(queue.map((n) => n.id));
      return [...queue, ...sessions.filter((n) => !shown.has(n.id))];
    }
    case 'hold':
      // Any non-closed bead not already held (bw-eptd.5); HOLDABLE_STATES excludes cleanup-pending, the one
      // state that only ever names a closed bead.
      return model.items.filter((i) => HOLDABLE_STATES.includes(i.state) && !i.onHold).map(plain);
    case 'releaseHold':
      return model.items.filter((i) => i.onHold).map(plain);
    case 'showSession':
      // Show session (bw-eptd.2): a live session is revealed, a recorded one is resumed into a new terminal.
      return model.items.filter((i) => SESSION_STATES.includes(i.state) && (i.hasDispatchSession || i.sessionShown)).map(plain);
    case 'hideSession':
      return model.items.filter((i) => SESSION_STATES.includes(i.state) && i.sessionShown).map(plain);
  }
}
