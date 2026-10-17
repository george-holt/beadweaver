/**
 * What the Queue, Sessions and Epics trees show (docs/design/dispatch-views.md §4.1), as plain data: the
 * model's rank order and held states turned into labels, descriptions, icons and context values.
 * No `vscode` import, so it is unit-tested without a host; `dispatchTrees.ts` maps a `BeadNode`
 * onto a `TreeItem`.
 */

import { DispatchItem, DispatchModel, DispatchState, EpicSummary } from '../dispatch/model/dispatch';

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

/** Held and unmanaged states, in the order the Sessions tree lists them. */
export const SESSION_STATES = ['in-session', 'session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'outside'] as const satisfies readonly DispatchState[];
export type SessionState = (typeof SESSION_STATES)[number];

/** The §4.1 tile label for each state, with the codicon and theme colour that stand in for the handoff's visual grammar. */
export const STATE_PRESENTATION: Record<SessionState, { label: string } & Icon> = {
  'in-session': { label: 'In session', icon: 'pulse', color: 'charts.blue' },
  'session-lost': { label: 'Session lost', icon: 'debug-disconnect', color: 'charts.yellow' },
  'runner-offline': { label: 'Runner offline', icon: 'debug-disconnect', color: 'charts.orange' },
  'needs-input': { label: 'Needs input', icon: 'question', color: 'charts.yellow' },
  failed: { label: 'Failed', icon: 'error', color: 'errorForeground' },
  'awaiting-merge': { label: 'Ready to merge', icon: 'git-merge', color: 'charts.purple' },
  yours: { label: 'Yours', icon: 'account' },
  outside: { label: 'In progress outside the dispatcher', icon: 'circle-outline', color: 'disabledForeground' },
};

const isSessionState = (s: DispatchState): s is SessionState => (SESSION_STATES as readonly string[]).includes(s);

/** A session id short enough to fit a tree row's description, without hover (bw-vsnu). */
const shortSession = (id: string | undefined): string => (id ?? '').slice(0, 8);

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

/** Held beads and beads in progress outside the dispatcher, each with its state. */
export function sessionNodes(model: DispatchModel): BeadNode[] {
  const order = (s: DispatchState): number => SESSION_STATES.indexOf(s as SessionState);
  return model.items
    .filter((i) => isSessionState(i.state))
    .sort((a, b) => order(a.state) - order(b.state) || a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((i) => {
      const p = STATE_PRESENTATION[i.state as SessionState];
      // A manual claim (bw-vsnu) is visibly different from a taken-over `yours` row without hover: its
      // own description suffix and a distinct contextValue, so its context menu offers no verb that is
      // certain to refuse (Hand back to system) or do nothing (Take over).
      const manual = i.state === 'yours' && i.manualClaim;
      const manualNote = manual ? ` · in chat ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` : '';
      return {
        id: i.id,
        label: `${i.id} ${i.title}`,
        description: `${p.label}${manualNote}${i.stale ? ' · stale' : ''}`,
        tooltip: tooltip(i),
        contextValue: `${i.terminal ? `session.${i.state}-terminal` : manual ? 'session.yours-manual' : `session.${i.state}`}${shownSuffix(i, CONNECT_STATES.includes(i.state))}`,
        icon: p.icon,
        color: p.color,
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
    const p = isSessionState(i.state) ? STATE_PRESENTATION[i.state] : undefined;
    return {
      id: i.id,
      label: `${i.id} ${i.title}`,
      description: p?.label ?? i.state,
      tooltip: tooltip(i),
      contextValue: i.state === 'ready' ? 'queue.bead' : 'bead',
      icon: p?.icon ?? 'circle-outline',
      color: p?.color,
    };
  });
}

function tooltip(i: DispatchItem): string {
  return `${i.id}: ${i.title}\nP${i.priority}${i.effectivePriority < i.priority ? ` (effective P${i.effectivePriority})` : ''} · ${i.issueType} · unblocks ${i.unblockCount}`;
}

export type CandidateKind = 'sling' | 'attach' | 'stop' | 'relaunch' | 'verifyNow' | 'handBackToSystem' | 'setAside' | 'answer' | 'sendBack' | 'merge' | 'connect' | 'viewOutput' | 'diff' | 'approve' | 'show' | 'confirmAlreadyMerged';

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
  const sessions = sessionNodes(model);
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
    case 'show': {
      const queue = queueNodes(model);
      const shown = new Set([...queue, ...sessions].map((n) => n.id));
      const rest = model.items
        .filter((i) => !shown.has(i.id))
        .sort((a, b) => a.effectivePriority - b.effectivePriority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map(plain);
      return [...queue, ...sessions, ...rest];
    }
  }
}
