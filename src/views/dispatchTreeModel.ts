/**
 * What the Queue and Sessions trees show (docs/design/dispatch-views.md §4.1), as plain data: the
 * model's rank order and held states turned into labels, descriptions, icons and context values.
 * No `vscode` import, so it is unit-tested without a host; `dispatchTrees.ts` maps a `BeadNode`
 * onto a `TreeItem`.
 */

import { DispatchItem, DispatchModel, DispatchState } from '../dispatch/model/dispatch';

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
export const SESSION_STATES = ['in-session', 'session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'outside'] as const satisfies readonly DispatchState[];
export type SessionState = (typeof SESSION_STATES)[number];

/** The §4.1 tile label for each state, with the codicon and theme colour that stand in for the handoff's visual grammar. */
export const STATE_PRESENTATION: Record<SessionState, { label: string } & Icon> = {
  'in-session': { label: 'In session', icon: 'pulse', color: 'charts.blue' },
  'session-lost': { label: 'Session lost', icon: 'debug-disconnect', color: 'charts.yellow' },
  'needs-input': { label: 'Needs input', icon: 'question', color: 'charts.yellow' },
  failed: { label: 'Failed', icon: 'error', color: 'errorForeground' },
  'awaiting-merge': { label: 'Awaiting merge', icon: 'git-merge', color: 'charts.purple' },
  yours: { label: 'Yours', icon: 'account' },
  outside: { label: 'In progress outside the dispatcher', icon: 'circle-outline', color: 'disabledForeground' },
};

const isSessionState = (s: DispatchState): s is SessionState => (SESSION_STATES as readonly string[]).includes(s);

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

/** Held beads and beads in progress outside the dispatcher, each with its state. */
export function sessionNodes(model: DispatchModel): BeadNode[] {
  const order = (s: DispatchState): number => SESSION_STATES.indexOf(s as SessionState);
  return model.items
    .filter((i) => isSessionState(i.state))
    .sort((a, b) => order(a.state) - order(b.state) || a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((i) => {
      const p = STATE_PRESENTATION[i.state as SessionState];
      return {
        id: i.id,
        label: `${i.id} ${i.title}`,
        description: `${p.label}${i.stale ? ' · stale' : ''}`,
        tooltip: tooltip(i),
        contextValue: `session.${i.state}`,
        icon: p.icon,
        color: p.color,
      };
    });
}

function tooltip(i: DispatchItem): string {
  return `${i.id}: ${i.title}\nP${i.priority}${i.effectivePriority < i.priority ? ` (effective P${i.effectivePriority})` : ''} · ${i.issueType} · unblocks ${i.unblockCount}`;
}

export type CandidateKind = 'sling' | 'attach' | 'relaunch' | 'handBack' | 'show';

/** The ranked QuickPick behind each command: only the beads the command can act on, best first. */
export function commandCandidates(model: DispatchModel, kind: CandidateKind): BeadNode[] {
  const sessions = sessionNodes(model);
  const stateOf = new Map(model.items.map((i) => [i.id, i.state]));
  const withState = (...states: DispatchState[]): BeadNode[] => sessions.filter((n) => states.includes(stateOf.get(n.id)!));
  switch (kind) {
    case 'sling':
      return queueNodes(model);
    case 'attach':
      return withState('in-session');
    case 'relaunch':
      return withState('session-lost', 'needs-input');
    case 'handBack':
      return sessions.filter((n) => stateOf.get(n.id) !== 'outside');
    case 'show': {
      const queue = queueNodes(model);
      const shown = new Set([...queue, ...sessions].map((n) => n.id));
      const rest = model.items
        .filter((i) => !shown.has(i.id))
        .sort((a, b) => a.effectivePriority - b.effectivePriority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((i): BeadNode => ({
          id: i.id,
          label: `${i.id} ${i.title}`,
          description: i.state,
          tooltip: tooltip(i),
          contextValue: 'bead',
        }));
      return [...queue, ...sessions, ...rest];
    }
  }
}
