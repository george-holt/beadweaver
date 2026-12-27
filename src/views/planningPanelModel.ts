/**
 * What the Planning panel's Progress tab renders (bw-1wr.2): one row per epic, open or closed,
 * with the No-epic bucket left out (it is not an epic to track progress on), filtered by
 * `includeClosed` and sorted by `sort`. Pure: the page draws this and derives nothing.
 */

import { DispatchItem } from '../dispatch/model/dispatch';
import { computeGoalBack, GoalBackNode } from '../dispatch/model/goalback';
import { BoardView, EpicProgress, LANE_COLUMN_LABELS, LedgerView, OptionsView, PlanningModel, SwimlanesView } from './planningModel';
import type { PlanningTab } from './panelState';

export type SortKey = 'priority' | 'percentDone' | 'lastActivity';
export type SortDirection = 'asc' | 'desc';

export interface EpicProgressRow extends EpicProgress {
  id: string;
}

export interface GoalBackCandidate {
  id: string;
  title: string;
}

export interface GoalBackSelection {
  target: string;
  route: string[];
  waves: string[][];
  untouched: number;
}

export interface GoalBackView {
  /** Every open work item, sorted by id: what the picker offers. */
  candidates: GoalBackCandidate[];
  slots: number;
  /** Unset until a target is picked, or if the picked id is no longer an open work item. */
  selected?: GoalBackSelection;
}

export interface PlanningView {
  epics: EpicProgressRow[];
  includeClosed: boolean;
  sort: SortKey;
  /** The order `epics` is in, by the sort's own value: priority number, percent, activity time. */
  sortDirection: SortDirection;
  /** Every id above, for the host to check a click against. */
  ids: string[];
  goalBack: GoalBackView;
  board: BoardView;
  lanes: SwimlanesView;
  ledger: LedgerView;
  options: OptionsView;
}

/** No lanes: what a caller with no dispatch model to build them from passes. */
export const NO_LANES: SwimlanesView = { columnLabels: LANE_COLUMN_LABELS, lanes: [], edges: [], ids: [] };

/** No ledger: likewise, with no model and so no cap. */
export const NO_LEDGER: LedgerView = { blocks: [], cap: 0, inSession: 0, idle: 0, valueWaiting: 0, unjudged: 0, line: '0 slots idle, 0 value waiting', ids: [] };

/** No option cards: likewise. */
export const NO_OPTIONS: OptionsView = { cards: [], ids: [] };

/** `restoreView` (bw-1wr.12) is a one-shot nudge before the first model: the tab the page had before a reload. */
export type HostMessage = { type: 'model'; view: PlanningView; stale?: string } | { type: 'message'; text: string } | { type: 'restoreView'; tab: PlanningTab };

const byId = (a: EpicProgressRow, b: EpicProgressRow): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The direction each key starts in, matching its `COMPARE` order. */
const DEFAULT_DIRECTION: Record<SortKey, SortDirection> = { priority: 'asc', percentDone: 'desc', lastActivity: 'desc' };

const COMPARE: Record<SortKey, (a: EpicProgressRow, b: EpicProgressRow) => number> = {
  priority: (a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity),
  percentDone: (a, b) => b.percentDone - a.percentDone,
  lastActivity: (a, b) => (b.lastActivity ? Date.parse(b.lastActivity) : -Infinity) - (a.lastActivity ? Date.parse(a.lastActivity) : -Infinity),
};

export function buildPlanningView(model: PlanningModel, includeClosed: boolean, sort: SortKey, goalBack: GoalBackView, board: BoardView, lanes: SwimlanesView = NO_LANES, ledger: LedgerView = NO_LEDGER, options: OptionsView = NO_OPTIONS, sortReversed = false): PlanningView {
  const rows = model.epics.filter((e): e is EpicProgressRow => e.id !== undefined && (includeClosed || !e.closed));
  const compare = COMPARE[sort];
  // Reversing turns the key's order round; the id tie-break stays ascending.
  const sign = sortReversed ? -1 : 1;
  const epics = [...rows].sort((a, b) => sign * compare(a, b) || byId(a, b));
  const sortDirection = sortReversed ? (DEFAULT_DIRECTION[sort] === 'asc' ? 'desc' : 'asc') : DEFAULT_DIRECTION[sort];
  return { epics, includeClosed, sort, sortDirection, ids: epics.map((e) => e.id), goalBack, board, lanes, ledger, options };
}

const byCandidateId = (a: GoalBackCandidate, b: GoalBackCandidate): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The Goal-back tab's view: every open work item as a pickable candidate, plus the route to
 * `targetId` once one is picked. Pure over `items` (`DispatchModel.items`, bw-1wr.1), the same
 * `unmet` edges the Progress tab's buckets and the Dispatch panel's graph read, so the route can
 * never disagree with either.
 */
export function buildGoalBackView(items: readonly DispatchItem[], targetId: string | undefined, slots: number): GoalBackView {
  const candidates = items.map((i) => ({ id: i.id, title: i.title })).sort(byCandidateId);
  if (targetId === undefined || !items.some((i) => i.id === targetId)) {
    return { candidates, slots };
  }
  const nodes: GoalBackNode[] = items.map((i) => ({ id: i.id, unmet: i.unmet }));
  return { candidates, slots, selected: computeGoalBack(nodes, targetId, slots) };
}
