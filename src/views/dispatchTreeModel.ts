/**
 * What the Active Beads and Epics trees show (docs/design/dispatch-views.md §4.1), as plain data: the
 * model's rank order and held states turned into labels, descriptions, icons and context values.
 * No `vscode` import, so it is unit-tested without a host; `dispatchTrees.ts` maps a `BeadNode`
 * onto a `TreeItem`.
 */

import {
  ACTIVE_BEADS_NODE_LABEL,
  ActiveBeadsNode,
  activeBeadsGroupsOf,
  activeBlockerOf,
  activeNodeOf,
  ClosedItem,
  DispatchItem,
  DispatchModel,
  DispatchState,
  EpicSummary,
  HOLDABLE_STATES,
  SESSION_STATES,
  SessionPresence,
  sessionPresenceOf,
  STATE_PRESENTATION,
  stateIconOf,
  STATES,
  stateWordOf,
} from '../dispatch/model/dispatch';
import { currentPhaseWord, formatDuration } from './dispatchGraphModel';
import { PendingActionEntry, pendingLabel } from '../dispatch/pendingActions';
import { DEFAULT_LANDED_WINDOW_MS, LandedBead } from '../dispatch/model/landed';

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
}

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
      tooltip: tooltip(item),
      contextValue: 'queue.bead',
      icon: 'circle-large-outline',
    };
  });
}

/**
 * `.shown` (bw-mzcx) on a row Connect is offered on, while the bead's own session is already running in a terminal or a
 * VS Code Claude window: `beadweaver.connectBead`'s `enablement` reads it to gray Connect out. A tree row can tell a menu
 * nothing but its contextValue, so the flag lives there; every other `when` clause on these rows accepts it.
 */
export const shownSuffix = (i: DispatchItem, connectOffered: boolean): string => (connectOffered && i.sessionShown ? '.shown' : '');

/** `session.<state>`, `session.<state>-terminal` (a live in-session bead with a terminal to attach to) or
 * `session.yours-manual` (a manual claim, bw-vsnu): every row this module builds outside Queue and Epics
 * uses this same contextValue scheme, so package.json's `session.*` `when` clauses keep matching regardless
 * of which group now shows the row. */
function stateContextValue(i: DispatchItem): string {
  const manual = i.state === 'yours' && i.manualClaim;
  const base = i.terminal ? `session.${i.state}-terminal` : manual ? 'session.yours-manual' : `session.${i.state}`;
  return `${base}${shownSuffix(i, CONNECT_STATES.includes(i.state))}`;
}

/** The state word `currentPhaseWord` falls back to for a `queued` bead (bw-ajwn.7): "Queued · 3m", the wait
 * so far, since a queued bead carries no step events of its own to show instead -- the launcher's sling phases
 * (bw-ajwn.3) always close out before a bead ever becomes `dispatch-queued`, so `currentPhase` is never set for
 * one. Every other state's bare word is unchanged. */
function queueAwareWord(i: DispatchItem, p: { word: string }): string {
  return i.state === 'queued' && i.queuedAgeMs !== undefined ? `${p.word} · ${formatDuration(i.queuedAgeMs)}` : p.word;
}

/** One bead, as a row for any tree but Queue and Epics (whose own node builders have their own label/contextValue
 * shape): `STATE_PRESENTATION`'s word and icon, plus the non-colour session badge (AC3) and the manual-claim's
 * own chat note in place of it (bw-vsnu) -- that note already says live/ended, so the generic badge would only
 * repeat it. */
function beadNode(i: DispatchItem, pending?: PendingView): BeadNode {
  const p = presentationOf(i);
  const manual = i.state === 'yours' && i.manualClaim;
  const manualNote = manual ? ` · in chat ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` : '';
  const badge = manual ? '' : ` · ${SESSION_BADGE_LABEL[sessionPresenceOf(i)]}`;
  const { word, icon, color } = pendingOverride({ ...p, word: currentPhaseWord(i, queueAwareWord(i, p)) }, i.id, pending);
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: `${word}${manualNote}${i.stale ? ' · stale' : ''}${badge}`,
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

/** One Active Beads lifecycle node, every node but `needsYou` (bw-nzzt.2): its own first-move sub-grouping
 * lives in `needsYouModel.ts`'s `activeBeadsNeedsYouChildren`, since it also folds in pending asks. */
export interface ActiveBeadsGroupNode {
  kind: 'activeBeadsGroup';
  id: string;
  activeNode: ActiveBeadsNode;
  label: string;
  icon: string;
  children: BeadNode[];
}

export const ACTIVE_BEADS_NODE_ICON: Record<ActiveBeadsNode, string> = {
  blocked: 'circle-slash',
  queued: 'clock',
  working: 'pulse',
  verifying: 'beaker',
  needsYou: 'bell',
  readyToMerge: 'git-merge',
  merging: 'sync',
};

/** Like `beadNode`, but the Active Beads pane's own session pill (`SESSION_PILL_LABEL`) instead of the
 * generic badge every other tree uses, plus -- for a `blocked` row only -- the active blocker it names
 * (docs/design/dispatch-views.md's Active Beads table). */
function activeBeadNode(i: DispatchItem, blockerId: string | undefined, pending?: PendingView): BeadNode {
  const p = presentationOf(i);
  const manual = i.state === 'yours' && i.manualClaim;
  const manualNote = manual ? ` · in chat ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` : '';
  const pillWord = manual ? undefined : SESSION_PILL_LABEL[sessionPresenceOf(i)];
  const pill = pillWord ? ` · ${pillWord}` : '';
  const blocked = blockerId !== undefined ? ` · blocked by ${blockerId}` : '';
  const { word, icon, color } = pendingOverride({ ...p, word: currentPhaseWord(i, queueAwareWord(i, p)) }, i.id, pending);
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: `${word}${manualNote}${i.stale ? ' · stale' : ''}${blocked}${pill}`,
    tooltip: tooltip(i),
    // A Ready to merge row keeps the `needsyou.awaiting-merge` contextValue it had while awaiting-merge lived
    // under Needs you (bw-nzzt.2 moved it out): every Merge/Merge…/Send back… `when` clause matches only that.
    contextValue: i.state === 'awaiting-merge' ? `needsyou.awaiting-merge${shownSuffix(i, true)}` : stateContextValue(i),
    icon,
    color,
    waitingOnCount: i.unmet.length,
    unblocksCount: i.opens.length + i.advances.length,
  };
}

/**
 * The Active Beads pane's own lifecycle nodes (bw-nzzt.2, wiring bw-nzzt.1's `activeBeadsGroupsOf`): every
 * node but `needsYou`, which `dispatchTrees.ts` fills in separately via `needsYouModel.ts`'s
 * `activeBeadsNeedsYouChildren` (first-move sub-grouping, pending asks folded in) -- this function still
 * reports `needsYou`'s own header (empty children) so callers only need to replace one node, not re-derive
 * `ACTIVE_BEADS_NODE_ORDER`'s placement of it.
 */
export function activeBeadsNodes(model: DispatchModel, pending?: PendingView): ActiveBeadsGroupNode[] {
  const byId = new Map(model.items.map((i) => [i.id, i]));
  const activeNodes = new Map(model.items.map((i) => [i.id, activeNodeOf(i)]));
  return activeBeadsGroupsOf(model.items).map((g) => ({
    kind: 'activeBeadsGroup',
    id: `active.${g.node}`,
    activeNode: g.node,
    label: `${ACTIVE_BEADS_NODE_LABEL[g.node]} (${g.ids.length})`,
    icon: ACTIVE_BEADS_NODE_ICON[g.node],
    children:
      g.node === 'needsYou'
        ? []
        : g.ids.map((id) => activeBeadNode(byId.get(id)!, g.node === 'blocked' ? activeBlockerOf(byId.get(id)!, activeNodes) : undefined, pending)),
  }));
}

/** The activity-bar/view badge for the Active Beads pane (bw-nzzt.2, the epic's AC3): Needs you count plus
 * Ready to merge count, from the pure model alone -- pending asks are a live, separate signal
 * (`AskSource`), not counted here, same as they are not part of `activeBeadsGroupsOf`'s own `needsYou`
 * bucket. */
export function activeBeadsBadge(model: DispatchModel): number {
  const groups = activeBeadsGroupsOf(model.items);
  const count = (node: ActiveBeadsNode): number => groups.find((g) => g.node === node)?.ids.length ?? 0;
  return count('needsYou') + count('readyToMerge');
}

/** The Active Beads pane's Landed node (bw-vkgh.4): the beads the landed model (bw-vkgh.1's
 * `landedBeads`) says closed within its window, newest first. */
export interface LandedNode {
  kind: 'landed';
  id: 'active.landed';
  label: string;
  icon: string;
  children: BeadNode[];
}

export const LANDED_NODE_ICON = 'history';

/** "4h" for the default 4-hour window -- the node's label names the window, not a count, since
 * every other lifecycle node's `(n)` already means something else (how many beads are in it). */
function landedWindowLabel(windowMs: number): string {
  return `${windowMs / (60 * 60 * 1000)}h`;
}

/** One closed bead in the Landed node: close time, and how many beads it unblocked. */
function landedBeadNode(l: LandedBead): BeadNode {
  return {
    id: l.id,
    label: `${l.id} ${l.title}`,
    description: `Closed ${l.age} · unblocked ${l.unblocked.length}`,
    tooltip: `${l.id}: ${l.title}\nClosed ${l.age}${l.unblocked.length > 0 ? `\nUnblocked ${l.unblocked.join(', ')}` : ''}`,
    contextValue: 'bead.landed',
    icon: 'check',
  };
}

/**
 * The Active Beads pane's own Landed node (bw-vkgh.4, parity with the Now view's Landed column,
 * bw-vkgh.2): last in order, omitted when the landed model is empty -- `dispatchTrees.ts` appends
 * it after `ACTIVE_BEADS_NODE_ORDER`'s groups rather than folding it into that order, since a
 * closed bead has no `ActiveBeadsNode` of its own.
 */
export function landedNode(model: DispatchModel): LandedNode | undefined {
  if (model.landed.length === 0) {
    return undefined;
  }
  return {
    kind: 'landed',
    id: 'active.landed',
    label: `Landed (${landedWindowLabel(DEFAULT_LANDED_WINDOW_MS)})`,
    icon: LANDED_NODE_ICON,
    children: model.landed.map(landedBeadNode),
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
 * `bead.draft` marks a draft, so Approve (bw-eazq.5) can find it. A `.session` suffix, on any of the above, marks
 * a bead that records a real session (`i.session`, the id Copy session id… puts on the clipboard) -- package.json's
 * `closeIssue`/`undeferIssue`/`deleteIssue` tolerate it as an optional suffix so they keep matching a sessioned bead. */
function issueBeadNode(i: DispatchItem, pending?: PendingView): BeadNode {
  const p = presentationOf(i);
  const base = i.state === 'ready' ? 'queue.bead' : i.state === 'deferred' ? 'bead.deferred' : i.state === 'draft' ? 'bead.draft' : 'bead';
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
  blocked: 'Blocked',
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
    case 'draft':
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

/** A closed bead (`model.closedItems`) as a row: no dispatch state left to show, so a plain "Closed". */
function closedBeadNode(c: ClosedItem): BeadNode {
  return {
    id: c.id,
    label: `${c.id} ${c.title}`,
    description: 'Closed',
    tooltip: `${c.id}: ${c.title}\nclosed · ${c.issueType}`,
    contextValue: 'bead.closed',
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
          children: ids.map((id) => byId.get(id)).filter((i): i is DispatchItem => i !== undefined).map((i) => issueBeadNode(i)),
        };
  return [group('waitingOn', item.unmet), group('unblocks', [...item.opens, ...item.advances])].filter((g): g is DependencyGroupNode => g !== undefined);
}

function tooltip(i: DispatchItem): string {
  return `${i.id}: ${i.title}\nP${i.priority}${i.effectivePriority < i.priority ? ` (effective P${i.effectivePriority})` : ''} · ${i.issueType} · unblocks ${i.unblockCount}`;
}

export type CandidateKind = 'sling' | 'attach' | 'stop' | 'relaunch' | 'verifyNow' | 'handBackToSystem' | 'setAside' | 'answer' | 'sendBack' | 'merge' | 'viewDecision' | 'connect' | 'viewOutput' | 'diff' | 'approve' | 'show' | 'confirmAlreadyMerged' | 'confirmMergedUnverified' | 'hold' | 'releaseHold' | 'showSession' | 'hideSession';
/** The states Set aside… is offered in: the beads waiting on the human, never a live session (bw-rdcs.9). */
export const SET_ASIDE_STATES: readonly DispatchState[] = ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours'];

/** The states whose bead has an ended session a human can connect to (bw-rdcs.8); never in-session, where Connect refuses a live one (bw-eekp, bw-jnxr). */
export const CONNECT_STATES: readonly DispatchState[] = ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'retrying'];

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
  const withState = (...states: DispatchState[]): BeadNode[] => sessions.filter((n) => states.includes(stateOf.get(n.id)!));
  const plain = (i: DispatchItem): BeadNode => ({ id: i.id, label: `${i.id} ${i.title}`, description: i.state, tooltip: tooltip(i), contextValue: 'bead' });
  // A dead retrying bead the reconciler offered is not a Sessions-tree node, but Connect and Set aside apply to it (bw-rzuv.3).
  const endedRetrying = (): BeadNode[] => model.items.filter((i) => i.endedNoHandoff && i.state === 'retrying').map(plain);
  switch (kind) {
    case 'sling':
      return queueNodes(model);
    case 'attach':
      return sessions.filter((n) => {
        const state = stateOf.get(n.id);
        return state === 'needs-input' || state === 'failed' || state === 'awaiting-merge' || (state === 'in-session' && model.items.find((i) => i.id === n.id)?.terminal === true);
      });
    case 'stop':
      return withState('in-session');
    case 'relaunch':
      return withState('session-lost');
    case 'verifyNow':
      // The reconciler's offer (bw-rzuv.3): ended without a handoff. A dead retrying bead is not a session node, so these come from the items.
      return model.items.filter((i) => i.endedNoHandoff).map(plain);
    case 'answer':
      return withState('needs-input', 'failed');
    case 'sendBack':
    case 'merge':
      return withState('awaiting-merge');
    case 'viewDecision':
      return withState('failed');
    case 'connect':
      return [...withState(...CONNECT_STATES), ...endedRetrying()];
    case 'viewOutput':
      return withState(...VIEW_OUTPUT_STATES);
    case 'diff':
      return withState('awaiting-merge');
    case 'approve':
      return model.items.filter((i) => i.state === 'draft').map(plain);
    case 'handBackToSystem':
      // A manual claim is never taken over, so it has nothing to hand back (bw-vsnu).
      return withState('yours').filter((n) => !byId.get(n.id)?.manualClaim);
    case 'setAside':
      return [...withState(...SET_ASIDE_STATES), ...endedRetrying()];
    case 'confirmAlreadyMerged':
      // Confirm Already Merged… (bw-buqh): the escape hatch for a dispatch-failed or dispatch-human bead
      // whose branch is already on main, offered on both labels regardless of the merge queue's own
      // auto-recovery -- it self-refuses when it finds no matching commit.
      return withState('failed', 'yours');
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
