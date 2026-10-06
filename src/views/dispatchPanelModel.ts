/**
 * What the Dispatch panel renders (docs/design/dispatch-views.md §9, §10), as plain data: the
 * model's ledger, slot and held strips, epic rows and the selected bead's column. The page draws
 * this and derives nothing; the host posts all of it each time and acts on an id only if it is in
 * `ids`. No `vscode` import and no DOM, so it is unit-tested without a host and the webview bundle
 * can import its types.
 */

import { DispatchItem, DispatchModel, DispatchState, GateName } from '../dispatch/model/dispatch';
import { GraphView, buildGraphView } from './dispatchGraphModel';

/** The held states with no live session: the handoff's "in flight, no session" (§4.1). */
const HATCHED: readonly DispatchState[] = ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours'];
const HELD: readonly DispatchState[] = ['in-session', ...HATCHED, 'outside'];

/** The tile label for every state (§4.1 for the held ones). */
export const STATE_LABEL: Record<DispatchState, string> = {
  'in-session': 'In session',
  'session-lost': 'Session lost',
  'needs-input': 'Needs input',
  failed: 'Failed',
  'awaiting-merge': 'Awaiting merge',
  yours: 'Yours',
  outside: 'In progress outside the dispatcher',
  draft: 'Draft',
  deferred: 'Deferred',
  waiting: 'Blocked',
  gated: 'Gated',
  ready: 'Eligible',
};

export interface BarView {
  inSession: number;
  heldNoSession: number;
  eligible: number;
  gated: number;
  blocked1: number;
  blocked2plus: number;
}

export interface SlotCell {
  /** Unset for a free slot. */
  id?: string;
  title?: string;
  state?: DispatchState;
}

export interface HeldCell {
  id: string;
  title: string;
  state: DispatchState;
  stale: boolean;
}

/** Epic identity is the rank number and a thin stripe; the stripe never carries state (§5). */
export type Stripe = 'orange' | 'purple' | 'neutral';
const STRIPES: readonly Stripe[] = ['orange', 'purple', 'neutral'];

export interface EpicRow {
  id: string;
  title: string;
  rank: number;
  stripe: Stripe;
  inSession: number;
  held: number;
  eligible: number;
  open: number;
  done: number;
}

export interface BeadRow {
  id: string;
  title: string;
  state: DispatchState;
  stateLabel: string;
  priority: number;
  effectivePriority: number;
  epicId?: string;
  /** 1-based position in the queue; set only for an eligible bead. */
  rank?: number;
  stale: boolean;
}

/** What the bead column can ask the host to do. */
export type ActionKind = 'sling' | 'attach' | 'relaunch' | 'handBack' | 'answer' | 'openDiff' | 'openDetails' | 'openDrafts' | 'select';

export interface PanelAction {
  kind: ActionKind;
  label: string;
  /** `select` only: the bead to select. */
  target?: string;
}

export type UnblockGroup = 'start' | 'in-flight' | 'gated' | 'blocked';
export const UNBLOCK_GROUP_LABEL: Record<UnblockGroup, string> = {
  start: 'Start now',
  'in-flight': 'In flight',
  gated: 'Gated',
  blocked: 'Also blocked',
};

export interface BeadColumn {
  id: string;
  title: string;
  state: DispatchState;
  stateLabel: string;
  issueType: string;
  epicId?: string;
  priority: number;
  effectivePriority: number;
  priorityFrom?: string;
  rank?: number;
  unblockCount: number;
  stale: boolean;
  gates: Array<{ gate: GateName; ok: boolean; detail?: string }>;
  reason: string;
  unblockPath: Array<{ group: UnblockGroup; beads: Array<{ id: string; title: string; state: DispatchState }> }>;
  actions: PanelAction[];
}

export interface DispatchView {
  bar: BarView;
  slots: { cap: number; used: number; free: number; cells: SlotCell[] };
  held: HeldCell[];
  headline: string;
  heldLine: string;
  gatedBreakdown: { criteria: number; label: number };
  epics: EpicRow[];
  /** The epic the cockpit is focused on (the store's `focusEpicId`), if it is still an open epic. */
  focusEpicId?: string;
  beads: BeadRow[];
  /** The bead graph for the focused epic (or the No-epic scope), with the selected bead's unblock path. */
  graph: GraphView;
  /** Every bead id above (an epic is page-local focus, never named to the host): the host acts on an id only if it is in the model it last posted. */
  ids: string[];
  selected?: BeadColumn;
}

/** Host → page. The full view model each time (docs/design/dispatch-views.md §10): the page derives nothing. */
export type HostMessage = { type: 'model'; view: DispatchView } | { type: 'message'; text: string };

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function buildDispatchView(model: DispatchModel, selectedId: string | undefined, focusEpicId?: string): DispatchView {
  const { ledger } = model;
  const items = new Map(model.items.map((i) => [i.id, i]));
  const waiting = model.items.filter((i) => i.state === 'waiting');

  const using = model.items.filter((i) => i.usesSlot).sort(byId);
  const cells: SlotCell[] = using.map((i) => ({ id: i.id, title: i.title, state: i.state }));
  while (cells.length < ledger.cap) {
    cells.push({});
  }

  const held = model.items
    .filter((i) => HELD.includes(i.state) && !i.usesSlot)
    .sort((a, b) => HELD.indexOf(a.state) - HELD.indexOf(b.state) || a.priority - b.priority || byId(a, b))
    .map((i): HeldCell => ({ id: i.id, title: i.title, state: i.state, stale: i.stale }));
  const stale = held.filter((h) => h.stale).length;

  const rankOf = new Map(model.queue.map((id, n) => [id, n + 1]));
  const beads = model.items.map(
    (i): BeadRow => ({
      id: i.id,
      title: i.title,
      state: i.state,
      stateLabel: STATE_LABEL[i.state],
      priority: i.priority,
      effectivePriority: i.effectivePriority,
      epicId: i.epicId,
      rank: rankOf.get(i.id),
      stale: i.stale,
    }),
  );

  const epics = model.epics.map(
    (e): EpicRow => {
      const mine = model.items.filter((i) => i.epicId === e.id);
      return {
        id: e.id,
        title: e.title,
        rank: e.order,
        stripe: STRIPES[(e.order - 1) % STRIPES.length],
        inSession: mine.filter((i) => i.state === 'in-session').length,
        held: mine.filter((i) => HATCHED.includes(i.state)).length,
        eligible: e.eligible,
        open: e.open,
        done: e.done,
      };
    },
  );

  const focus = epics.some((e) => e.id === focusEpicId) ? focusEpicId : undefined;
  const idle = Math.max(0, ledger.cap - ledger.slotsUsed);
  const heldNoSession = HATCHED.reduce((n, s) => n + ledger.byState[s], 0);
  return {
    bar: {
      inSession: ledger.byState['in-session'],
      heldNoSession,
      eligible: ledger.byState.ready,
      gated: ledger.byState.gated,
      blocked1: waiting.filter((i) => i.unmet.length === 1).length,
      blocked2plus: waiting.filter((i) => i.unmet.length >= 2).length,
    },
    slots: { cap: ledger.cap, used: ledger.slotsUsed, free: idle, cells },
    held,
    headline: `${idle} of ${ledger.cap} session slots idle · ${ledger.byState.ready} eligible beads not started`,
    heldLine:
      heldNoSession === 0
        ? 'No held beads without a session'
        : `${heldNoSession} held with no session${stale > 0 ? ` · ${stale} stale` : ''}`,
    gatedBreakdown: {
      criteria: model.items.filter((i) => i.state === 'gated' && i.gates.some((g) => g.gate === 'criteria' && !g.ok)).length,
      label: model.items.filter((i) => i.state === 'gated' && i.gates.some((g) => g.gate === 'label' && !g.ok)).length,
    },
    epics,
    focusEpicId: focus,
    beads,
    graph: buildGraphView(model, focus, selectedId),
    ids: model.items.map((i) => i.id),
    selected: selectedId === undefined ? undefined : column(items.get(selectedId), items, rankOf),
  };
}

function column(item: DispatchItem | undefined, items: ReadonlyMap<string, DispatchItem>, rankOf: ReadonlyMap<string, number>): BeadColumn | undefined {
  if (!item) {
    return undefined;
  }
  return {
    id: item.id,
    title: item.title,
    state: item.state,
    stateLabel: STATE_LABEL[item.state],
    issueType: item.issueType,
    epicId: item.epicId,
    priority: item.priority,
    effectivePriority: item.effectivePriority,
    priorityFrom: item.priorityFrom,
    rank: rankOf.get(item.id),
    unblockCount: item.unblockCount,
    stale: item.stale,
    gates: item.gates,
    reason: reasonOf(item, rankOf.get(item.id)),
    unblockPath: unblockPath(item, items),
    actions: actionsOf(item),
  };
}

function reasonOf(i: DispatchItem, rank: number | undefined): string {
  switch (i.state) {
    case 'ready':
      return `Eligible: #${rank} in the queue`;
    case 'gated':
      return `Needs a human first: ${i.gates.filter((g) => !g.ok).map((g) => g.detail).join('; ')}`;
    case 'waiting':
      return `Waiting on ${i.unmet.join(', ')}`;
    case 'in-session':
      return 'A session is working on it';
    case 'session-lost':
      return 'Marked running, but its terminal is gone';
    case 'needs-input':
      return 'The session stopped to ask a question';
    case 'failed':
      return 'The session ended without finishing; see its handoff';
    case 'awaiting-merge':
      return 'Finished and verified; its branch is waiting for a merge';
    case 'yours':
      return 'Handed to you';
    case 'outside':
      return 'In progress, but not started by the dispatcher';
    case 'draft':
      return 'A draft: it is not queued until it is approved';
    case 'deferred':
      return 'Deferred';
  }
}

/** Everything that must clear before `item` can start: its unmet blockers, transitively, grouped by what to do about each. */
function unblockPath(item: DispatchItem, items: ReadonlyMap<string, DispatchItem>): BeadColumn['unblockPath'] {
  const seen = new Set<string>([item.id]);
  const queue = [...item.unmet];
  const found: DispatchItem[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const b = items.get(id);
    if (b) {
      found.push(b);
      queue.push(...b.unmet);
    }
  }
  const groupOf = (b: DispatchItem): UnblockGroup =>
    b.state === 'ready' ? 'start' : HELD.includes(b.state) ? 'in-flight' : b.state === 'gated' ? 'gated' : 'blocked';
  return (['start', 'in-flight', 'gated', 'blocked'] as const)
    .map((group) => ({
      group,
      beads: found
        .filter((b) => groupOf(b) === group)
        .sort(byId)
        .map((b) => ({ id: b.id, title: b.title, state: b.state })),
    }))
    .filter((g) => g.beads.length > 0);
}

/** The action that names the fix (§4.1 for held beads; the failing gate or first blocker for the rest). */
function actionsOf(i: DispatchItem): PanelAction[] {
  const handBack: PanelAction = { kind: 'handBack', label: 'Hand back' };
  switch (i.state) {
    case 'in-session':
      return [{ kind: 'attach', label: 'Attach to session' }];
    case 'session-lost':
      return [{ kind: 'relaunch', label: 'Relaunch' }, handBack];
    case 'needs-input':
      return [{ kind: 'answer', label: 'Answer' }, handBack];
    case 'failed':
      return [{ kind: 'openDetails', label: 'Open handoff' }, { kind: 'attach', label: 'Take over' }, handBack];
    case 'awaiting-merge':
      return [{ kind: 'openDiff', label: 'Open diff' }, handBack];
    case 'yours':
      return [{ kind: 'attach', label: 'Open terminal' }, handBack];
    case 'outside':
      return [];
    case 'ready':
      return [{ kind: 'sling', label: 'Sling now' }];
    case 'gated': {
      const criteria = i.gates.find((g) => g.gate === 'criteria' && !g.ok);
      const label = i.gates.find((g) => g.gate === 'label' && !g.ok);
      return [
        { kind: 'openDetails', label: label ? `Resolve: ${i.gateLabels[0] ?? label.detail}` : criteria ? 'Write acceptance criteria' : 'Open details' },
      ];
    }
    case 'waiting': {
      const first = i.unmet[0];
      return first ? [{ kind: 'select', label: `Open ${first}`, target: first }] : [];
    }
    case 'draft':
      return [{ kind: 'openDrafts', label: 'Approve in Drafts' }];
    case 'deferred':
      return [{ kind: 'openDetails', label: 'Open details' }];
  }
}
