/**
 * What the Queue, Sessions and Epics trees show (docs/design/dispatch-views.md §4.1), as plain data: the
 * model's rank order and held states turned into labels, descriptions, icons and context values.
 * No `vscode` import, so it is unit-tested without a host; `dispatchTrees.ts` maps a `BeadNode`
 * onto a `TreeItem`.
 */

import {
  DispatchItem,
  DispatchModel,
  DispatchState,
  EpicSummary,
  SessionPresence,
  sessionPresenceOf,
  SidebarGroup,
  sidebarGroupOf,
  STATE_PRESENTATION,
  STATES,
} from '../dispatch/model/dispatch';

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

/** One bead, as a row for any tree but Queue and Epics (whose own node builders have their own label/contextValue
 * shape): `STATE_PRESENTATION`'s word and icon, plus the non-colour session badge (AC3) and the manual-claim's
 * own chat note in place of it (bw-vsnu) -- that note already says live/ended, so the generic badge would only
 * repeat it. */
function beadNode(i: DispatchItem): BeadNode {
  const p = STATE_PRESENTATION[i.state];
  const manual = i.state === 'yours' && i.manualClaim;
  const manualNote = manual ? ` · in chat ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` : '';
  const badge = manual ? '' : ` · ${SESSION_BADGE_LABEL[sessionPresenceOf(i)]}`;
  return {
    id: i.id,
    label: `${i.id} ${i.title}`,
    description: `${p.word}${manualNote}${i.stale ? ' · stale' : ''}${badge}`,
    tooltip: tooltip(i),
    contextValue: stateContextValue(i),
    icon: p.icon,
    color: p.color,
  };
}

/** Every open bead as a row, in state order (`STATES`): the single source `commandCandidates` filters from,
 * independent of which tree (if any) a state's rows show in -- so narrowing the Sessions tree to the states
 * `sidebarGroupNodes` below actually displays never narrows what a command can act on. */
export function allBeadNodes(model: DispatchModel): BeadNode[] {
  return [...model.items].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(beadNode);
}

/** The sidebar groups `sidebarGroupNodes` draws as tree sections: Needs you and Ready already have their
 * own trees (needsYouModel.ts, `queueNodes`), so only these five need a home here. */
const SIDEBAR_TREE_GROUPS = ['active', 'queued', 'yours', 'blocked', 'needsPlanning'] as const satisfies readonly SidebarGroup[];
type SidebarTreeGroup = (typeof SIDEBAR_TREE_GROUPS)[number];

const SIDEBAR_GROUP_LABEL: Record<SidebarTreeGroup, string> = {
  active: 'Active',
  queued: 'Queued',
  yours: 'Yours',
  blocked: 'Blocked',
  needsPlanning: 'Needs planning',
};

const SIDEBAR_GROUP_ICON: Record<SidebarTreeGroup, string> = {
  active: 'pulse',
  queued: 'clock',
  yours: 'person',
  blocked: 'circle-slash',
  needsPlanning: 'checklist',
};

/** Lifecycle order inside each group (docs/decisions.md's §4.12 table's own row order), so a bead's position
 * among its peers never looks arbitrary. */
const SIDEBAR_GROUP_STATE_ORDER: Record<SidebarTreeGroup, readonly DispatchState[]> = {
  active: ['in-session', 'retrying', 'verifying', 'merging'],
  queued: ['queued', 'submitted'],
  yours: ['yours', 'outside'],
  blocked: ['waiting', 'deferred'],
  needsPlanning: ['draft', 'gated'],
};

export interface SidebarGroupNode {
  kind: 'sidebarGroup';
  id: string;
  group: SidebarTreeGroup;
  label: string;
  icon: string;
  children: BeadNode[];
}

/**
 * The Sessions tree's successor (docs/decisions.md's §4.12 table, bw-fvas; implemented here, bw-xuxj):
 * every open bead the Needs You and Queue trees don't already show (so no bead is ever a second home for
 * itself, and none is dropped either), grouped into Active / Queued / Yours / Blocked / Needs planning, in
 * lifecycle order inside each group. This is the fix for the bug the bead was filed over: `queued`,
 * `retrying`, `verifying`, `merging` and `submitted` had no Sessions-tree row at all before, so a bead
 * vanished from every session-based tree while it verified or merged.
 */
export function sidebarGroupNodes(model: DispatchModel): SidebarGroupNode[] {
  const byGroup = new Map<SidebarTreeGroup, DispatchItem[]>();
  for (const i of model.items) {
    const g = sidebarGroupOf(i);
    if (g === 'needsYou' || g === 'ready') {
      continue;
    }
    byGroup.set(g, [...(byGroup.get(g) ?? []), i]);
  }
  return SIDEBAR_TREE_GROUPS.filter((g) => (byGroup.get(g) ?? []).length > 0).map((g) => {
    const order = SIDEBAR_GROUP_STATE_ORDER[g];
    const items = [...byGroup.get(g)!].sort(
      (a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return {
      kind: 'sidebarGroup',
      id: `sidebar.${g}`,
      group: g,
      label: `${SIDEBAR_GROUP_LABEL[g]} (${items.length})`,
      icon: SIDEBAR_GROUP_ICON[g],
      children: items.map(beadNode),
    };
  });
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
 * inside each band. An epic's description is `●<in flight> ◌<open, not held> · <n> eligible`.
 */
export function epicBands(model: DispatchModel): EpicBand[] {
  const bands = new Map<number, EpicNode[]>();
  for (const e of model.epics) {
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

/** The open beads of one epic: the eligible ones first in queue order, then the rest by priority and id. */
export function epicBeadNodes(model: DispatchModel, epicId: string): BeadNode[] {
  const mine = model.items.filter((i) => i.epicId === epicId);
  const queueAt = new Map(model.queue.map((id, n) => [id, n]));
  const ready = mine.filter((i) => queueAt.has(i.id)).sort((a, b) => queueAt.get(a.id)! - queueAt.get(b.id)!);
  const rest = mine
    .filter((i) => !queueAt.has(i.id))
    .sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [...ready, ...rest].map((i): BeadNode => {
    const p = STATE_PRESENTATION[i.state];
    return {
      id: i.id,
      label: `${i.id} ${i.title}`,
      description: `${p.word} · ${SESSION_BADGE_LABEL[sessionPresenceOf(i)]}`,
      tooltip: tooltip(i),
      contextValue: i.state === 'ready' ? 'queue.bead' : 'bead',
      icon: p.icon,
      color: p.color,
    };
  });
}

function tooltip(i: DispatchItem): string {
  return `${i.id}: ${i.title}\nP${i.priority}${i.effectivePriority < i.priority ? ` (effective P${i.effectivePriority})` : ''} · ${i.issueType} · unblocks ${i.unblockCount}`;
}

export type CandidateKind = 'sling' | 'attach' | 'stop' | 'relaunch' | 'verifyNow' | 'handBackToSystem' | 'setAside' | 'answer' | 'sendBack' | 'merge' | 'viewDecision' | 'connect' | 'viewOutput' | 'diff' | 'approve' | 'show' | 'confirmAlreadyMerged' | 'confirmMergedUnverified';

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
  }
}
