/**
 * The planning display model (bw-1wr.1): per-epic progress, open or closed, and a readiness bucket
 * for every open work item. Pure, and built on `deriveDispatch`'s output so a bead's bucket always
 * agrees with its dispatch state and tier; it adds no dispatch-only concepts of its own.
 */

import { Issue } from '../backend/types';
import { DispatchItem, DispatchModel, DispatchSnapshot, EpicSummary, resolveEpic } from '../dispatch/model/dispatch';

/** Bead Cards 2b's lanes: held, ready, gated, waiting at tier 2, waiting deeper. */
export type ReadinessBucket = 'in-flight' | 'ready-now' | 'ready-gated' | 'one-step' | 'further-out';

export interface EpicProgress {
  /** Unset for the No-epic bucket. */
  id?: string;
  title: string;
  closed: boolean;
  /** The epic's own bd priority (0 most urgent to 4); unset for the No-epic bucket. */
  priority?: number;
  /** Closed work items. */
  done: number;
  /** Open work items in a held state (tier 0). */
  inProgress: number;
  /** Open work items in any other non-ready state: waiting, gated, draft, deferred. */
  blocked: number;
  ready: number;
  /** done + inProgress + blocked + ready; each work item counted once, however deeply nested. */
  total: number;
  percentDone: number;
  /** Latest updatedAt (else createdAt) over the epic and its work items, as bd gave it. */
  lastActivity?: string;
  /** Cumulative created and closed counts per UTC day over the same work items (bw-1wr.5); see `buildBurnup`. */
  burnup: BurnupPoint[];
}

/** One day of an epic's burn-up: how many of its work items exist, and how many are closed, by the end of `day`. */
export interface BurnupPoint {
  /** UTC date, `YYYY-MM-DD`. */
  day: string;
  created: number;
  closed: number;
}

export interface PlanningModel {
  /** Every epic, open or closed, in id order. */
  epics: EpicProgress[];
  noEpic: EpicProgress;
  /** Open work item id → its one bucket. */
  buckets: Map<string, ReadinessBucket>;
}

export function bucketOf(item: DispatchItem): ReadinessBucket {
  if (item.tier === 0) {
    return 'in-flight';
  }
  switch (item.state) {
    case 'ready':
      return 'ready-now';
    case 'gated':
    case 'draft':
      return 'ready-gated';
    case 'waiting':
      return item.tier <= 2 ? 'one-step' : 'further-out';
    default:
      return 'further-out';
  }
}

export function derivePlanning(snapshot: DispatchSnapshot, dispatch: DispatchModel): PlanningModel {
  const known = new Map(snapshot.issues.map((i) => [i.id, i]));
  const openItems = new Map(dispatch.items.map((i) => [i.id, i]));
  const buckets = new Map(dispatch.items.map((i) => [i.id, bucketOf(i)]));

  const blank = (id: string | undefined, title: string, closed: boolean, priority?: number): EpicProgress => ({
    id,
    title,
    closed,
    priority,
    done: 0,
    inProgress: 0,
    blocked: 0,
    ready: 0,
    total: 0,
    percentDone: 0,
    burnup: [],
  });
  const touch = (p: EpicProgress, i: Issue): void => {
    const t = i.updatedAt ?? i.createdAt;
    if (t !== undefined && (p.lastActivity === undefined || Date.parse(t) > Date.parse(p.lastActivity))) {
      p.lastActivity = t;
    }
  };

  const epics = new Map<string, EpicProgress>();
  for (const e of snapshot.issues.filter((i) => i.issueType === 'epic')) {
    const p = blank(e.id, e.title, e.status === 'closed', e.priority);
    touch(p, e);
    epics.set(e.id, p);
  }
  const noEpic = blank(undefined, 'No epic', false);
  const counted = new Map<EpicProgress, Issue[]>();

  for (const i of snapshot.issues) {
    const item = openItems.get(i.id);
    const closedWork = i.status === 'closed' && i.issueType !== 'epic' && isWorkType(i.issueType);
    if (!item && !closedWork) {
      continue;
    }
    const epicId = item ? item.epicId : resolveEpic(i, known);
    const p = (epicId !== undefined ? epics.get(epicId) : undefined) ?? noEpic;
    if (!item) {
      p.done++;
    } else {
      const b = buckets.get(i.id)!;
      if (b === 'in-flight') p.inProgress++;
      else if (b === 'ready-now') p.ready++;
      else p.blocked++;
    }
    p.total++;
    touch(p, i);
    counted.set(p, [...(counted.get(p) ?? []), i]);
  }
  for (const p of [...epics.values(), noEpic]) {
    p.percentDone = p.total === 0 ? (p.closed ? 100 : 0) : Math.round((p.done / p.total) * 100);
    p.burnup = buildBurnup(counted.get(p) ?? [], snapshot.now);
  }
  const sorted = [...epics.values()].sort((a, b) => (a.id! < b.id! ? -1 : a.id! > b.id! ? 1 : 0));
  return { epics: sorted, noEpic, buckets };
}

/** The Board tab's columns (bw-1wr.3), one per bucket, left to right. */
export const BOARD_COLUMNS: readonly { bucket: ReadinessBucket; label: string }[] = [
  { bucket: 'in-flight', label: 'In flight' },
  { bucket: 'ready-now', label: 'Ready now' },
  { bucket: 'ready-gated', label: 'Ready-gated' },
  { bucket: 'one-step', label: 'One step' },
  { bucket: 'further-out', label: 'Further out' },
];

/** The epic filter's value for work items with no epic. */
export const NO_EPIC = 'none';

/** `epic`: 'all', `NO_EPIC`, or an epic id; `type`: 'all' or a bd issue type. */
export interface BoardFilter {
  epic: string;
  type: string;
}

export const ALL_BOARD: BoardFilter = { epic: 'all', type: 'all' };

export interface BoardCard {
  id: string;
  title: string;
  issueType: string;
  priority: number;
  epicId?: string;
  /** What the shared bead context menu keys on (`contextProps`). */
  state: string;
  session?: string;
  terminal: boolean;
  manualClaim: boolean;
  held: boolean;
  /** Ready-gated only: which gate fails and why, e.g. `criteria: no acceptance criteria`. */
  gate?: string;
  /** Open blockers, for the One step and Further out cards. */
  waitingOn: number;
}

export interface BoardColumn {
  bucket: ReadinessBucket;
  label: string;
  cards: BoardCard[];
}

export interface BoardView {
  columns: BoardColumn[];
  /** The filter applied: a value no longer offered falls back to 'all'. */
  filter: BoardFilter;
  /** Epics with an open work item, by id, plus the No-epic entry when one has none. */
  epicOptions: { id: string; title: string }[];
  /** The issue types among open work items, sorted. */
  typeOptions: string[];
  /** Every card's id, for the host to check a click against. */
  ids: string[];
}

const gateOf = (item: DispatchItem): string | undefined => {
  if (item.state === 'draft') {
    return 'draft: awaiting approval';
  }
  const failed = item.gates.find((g) => !g.ok);
  return failed ? `${failed.gate}${failed.detail ? `: ${failed.detail}` : ''}` : undefined;
};

/**
 * The Board tab (bw-1wr.3): every open work item as a card in the column of the bucket `derivePlanning` gave it,
 * so a card can never sit in a column the model disagrees with; filtered by epic and type, most urgent first.
 */
export function buildBoard(model: PlanningModel, items: readonly DispatchItem[], filter: BoardFilter): BoardView {
  const epicTitle = new Map(model.epics.map((e) => [e.id!, e.title]));
  const epicIds = [...new Set(items.map((i) => i.epicId).filter((id): id is string => id !== undefined))].sort();
  const epicOptions = epicIds.map((id) => ({ id, title: epicTitle.get(id) ?? id }));
  if (items.some((i) => i.epicId === undefined)) {
    epicOptions.push({ id: NO_EPIC, title: model.noEpic.title });
  }
  const typeOptions = [...new Set(items.map((i) => i.issueType))].sort();
  const applied: BoardFilter = {
    epic: epicOptions.some((o) => o.id === filter.epic) ? filter.epic : 'all',
    type: typeOptions.includes(filter.type) ? filter.type : 'all',
  };
  const shown = items.filter(
    (i) => (applied.epic === 'all' || (i.epicId ?? NO_EPIC) === applied.epic) && (applied.type === 'all' || i.issueType === applied.type),
  );
  const ordered = [...shown].sort((a, b) => a.effectivePriority - b.effectivePriority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const columns = BOARD_COLUMNS.map(({ bucket, label }) => ({
    bucket,
    label,
    cards: ordered
      .filter((i) => model.buckets.get(i.id) === bucket)
      .map(
        (i): BoardCard => ({
          id: i.id,
          title: i.title,
          issueType: i.issueType,
          priority: i.priority,
          ...(i.epicId !== undefined && { epicId: i.epicId }),
          state: i.state,
          ...(i.session !== undefined && { session: i.session }),
          terminal: i.terminal,
          manualClaim: i.manualClaim,
          held: i.onHold,
          ...(bucket === 'ready-gated' && { gate: gateOf(i) }),
          waitingOn: i.unmet.length,
        }),
      ),
  }));
  return { columns, filter: applied, epicOptions, typeOptions, ids: columns.flatMap((c) => c.cards.map((card) => card.id)) };
}

/** The Lanes tab's columns (bw-1wr.4), indexed by readiness step: `DispatchItem.tier`, 0 held, else min(3, 1 + wait). */
export const LANE_COLUMN_LABELS: readonly string[] = ['In flight', 'Ready', '2 steps', '3+ steps'];

export interface SwimlaneCard {
  id: string;
  title: string;
  issueType: string;
  priority: number;
  /** What the shared bead context menu keys on (`contextProps`). */
  state: string;
  session?: string;
  terminal: boolean;
  manualClaim: boolean;
  held: boolean;
  /** The shared selection (`DispatchStore.selectedBeadId`). */
  selected: boolean;
}

export interface Swimlane {
  /** An open epic's id, or `NO_EPIC`. */
  id: string;
  title: string;
  /** One list of cards per `LANE_COLUMN_LABELS` entry, most urgent first. */
  columns: SwimlaneCard[][];
}

/** An unmet `blocks` edge between two lanes: `to` waits on `from`. */
export interface SwimlaneEdge {
  from: string;
  to: string;
}

export interface SwimlanesView {
  columnLabels: readonly string[];
  lanes: Swimlane[];
  /** Cross-lane edges only, sorted by (from, to); an edge inside one lane is not drawn. */
  edges: SwimlaneEdge[];
  /** The shared selection, when it is a card here. */
  selected?: string;
  /** Every card's id, for the host to check a click against. */
  ids: string[];
}

/**
 * The Lanes tab (bw-1wr.4): one lane per open epic with open work, in epic order (`DispatchModel.epics`, the epics'
 * bd priority, Q11), then No epic -- a bead whose epic is not open rides there too, as the Dispatch graph's lanes do.
 * A card's column is its tier, never re-derived, so it agrees with the Board's buckets and the Dispatch ranking.
 */
export function buildSwimlanes(epics: readonly EpicSummary[], items: readonly DispatchItem[], selectedId?: string): SwimlanesView {
  const open = new Set(epics.map((e) => e.id));
  const laneOf = (i: DispatchItem): string => (i.epicId !== undefined && open.has(i.epicId) ? i.epicId : NO_EPIC);
  const byLane = new Map<string, DispatchItem[]>();
  for (const i of items) {
    byLane.set(laneOf(i), [...(byLane.get(laneOf(i)) ?? []), i]);
  }
  const ids = new Set(items.map((i) => i.id));
  const selected = selectedId !== undefined && ids.has(selectedId) ? selectedId : undefined;
  const card = (i: DispatchItem): SwimlaneCard => ({
    id: i.id,
    title: i.title,
    issueType: i.issueType,
    priority: i.priority,
    state: i.state,
    ...(i.session !== undefined && { session: i.session }),
    terminal: i.terminal,
    manualClaim: i.manualClaim,
    held: i.onHold,
    selected: i.id === selected,
  });
  const lanes = [...epics.map((e) => ({ id: e.id, title: e.title })), { id: NO_EPIC, title: 'No epic' }]
    .filter((l) => byLane.has(l.id))
    .map(({ id, title }): Swimlane => {
      const own = [...byLane.get(id)!].sort((a, b) => a.effectivePriority - b.effectivePriority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { id, title, columns: LANE_COLUMN_LABELS.map((_, step) => own.filter((i) => Math.min(i.tier, 3) === step).map(card)) };
    });
  const lane = new Map(items.map((i) => [i.id, laneOf(i)]));
  const edges = items
    .flatMap((w) => [...new Set(w.unmet)].filter((b) => lane.has(b) && lane.get(b) !== lane.get(w.id)).map((b) => ({ from: b, to: w.id })))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return {
    columnLabels: LANE_COLUMN_LABELS,
    lanes,
    edges,
    ...(selected !== undefined && { selected }),
    ids: lanes.flatMap((l) => l.columns.flatMap((c) => c.map((x) => x.id))),
  };
}

/**
 * An epic's burn-up (bw-1wr.5): one point per UTC day from its first work item's creation to `now`'s day, each the
 * cumulative count created and closed by the end of that day. Drawn from each bead's current state, not a history:
 *
 * - A bead counts as closed only while its status is `closed`, on its `closedAt` day (else `updatedAt`). A reopened
 *   bead (`bd reopen` clears `closedAt`) counts as created only: its earlier close is not drawn, so the closed line
 *   never has to step down, and a re-close counts once, on its latest `closedAt`.
 * - A close dated before its own creation counts on its creation day, so closed never exceeds created.
 * - A bead with no usable date counts on the last day, so the last point always equals the epic's total and done.
 */
export function buildBurnup(items: readonly Issue[], now: number): BurnupPoint[] {
  if (items.length === 0) {
    return [];
  }
  const dayOf = (t: string | undefined): number | undefined => {
    const ms = t === undefined ? NaN : Date.parse(t);
    return Number.isNaN(ms) ? undefined : Math.floor(ms / DAY_MS);
  };
  const dated = items.map((i) => {
    const created = dayOf(i.createdAt);
    const closed = i.status === 'closed' ? (dayOf(i.closedAt ?? i.updatedAt) ?? Infinity) : undefined;
    // An undated creation lands on the last day, so its close does too.
    return { created, closed: closed === undefined ? undefined : created === undefined ? Infinity : Math.max(created, closed) };
  });
  const known = dated.flatMap((d) => [d.created, d.closed]).filter((d): d is number => d !== undefined && Number.isFinite(d));
  const last = Math.max(Math.floor(now / DAY_MS), ...known);
  const first = Math.min(last, ...known);
  // Counts per day (undated on the last), then running sums.
  const createdOn = new Array<number>(last - first + 1).fill(0);
  const closedOn = new Array<number>(last - first + 1).fill(0);
  for (const d of dated) {
    createdOn[(d.created ?? last) - first]++;
    if (d.closed !== undefined) {
      closedOn[Math.min(d.closed, last) - first]++;
    }
  }
  let created = 0;
  let closed = 0;
  return createdOn.map((c, k) => ({
    day: new Date((first + k) * DAY_MS).toISOString().slice(0, 10),
    created: (created += c),
    closed: (closed += closedOn[k]),
  }));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The dispatch model's work types; epics and decisions are containers, not work. */
const isWorkType = (t: string): boolean => ['task', 'bug', 'feature', 'chore', 'spike'].includes(t);
