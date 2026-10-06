/**
 * What the Planning panel's Progress tab renders (bw-1wr.2): one row per epic, open or closed,
 * with the No-epic bucket left out (it is not an epic to track progress on), filtered by
 * `includeClosed` and sorted by `sort`. Pure: the page draws this and derives nothing.
 */

import { EpicProgress, PlanningModel } from './planningModel';

export type SortKey = 'priority' | 'percentDone' | 'lastActivity';

export interface EpicProgressRow extends EpicProgress {
  id: string;
}

export interface PlanningView {
  epics: EpicProgressRow[];
  includeClosed: boolean;
  sort: SortKey;
  /** Every id above, for the host to check a click against. */
  ids: string[];
}

export type HostMessage = { type: 'model'; view: PlanningView } | { type: 'message'; text: string };

const byId = (a: EpicProgressRow, b: EpicProgressRow): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const COMPARE: Record<SortKey, (a: EpicProgressRow, b: EpicProgressRow) => number> = {
  priority: (a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity),
  percentDone: (a, b) => b.percentDone - a.percentDone,
  lastActivity: (a, b) => (b.lastActivity ? Date.parse(b.lastActivity) : -Infinity) - (a.lastActivity ? Date.parse(a.lastActivity) : -Infinity),
};

export function buildPlanningView(model: PlanningModel, includeClosed: boolean, sort: SortKey): PlanningView {
  const rows = model.epics.filter((e): e is EpicProgressRow => e.id !== undefined && (includeClosed || !e.closed));
  const compare = COMPARE[sort];
  const epics = [...rows].sort((a, b) => compare(a, b) || byId(a, b));
  return { epics, includeClosed, sort, ids: epics.map((e) => e.id) };
}
