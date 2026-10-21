/**
 * Pure rules for the Dispatch and Planning panels' state across a window reload (bw-1wr.12): what each
 * panel keeps (the selection, the epic focus, the tab and the filters) and how a saved copy is read back.
 * The host keeps the saved copy in workspaceState (the webview's own `setState` does not outlive the panel,
 * which a reload closes); a saved copy is untrusted, so it is checked part by part, and a bead or epic that
 * no longer exists is dropped silently rather than shown as a stale selection.
 */
import type { EpicFilter } from './dispatchPanelModel';
import type { SortKey } from './planningPanelModel';

/** The workspaceState keys the two panels' state is stored under. */
export const DISPATCH_STATE_KEY = 'beadweaver.dispatch.viewState';
export const PLANNING_STATE_KEY = 'beadweaver.planning.viewState';

export type DispatchTab = 'now' | 'dispatch' | 'map';
export type PlanningTab = 'progress' | 'goalback' | 'board' | 'lanes';

const DISPATCH_TABS: readonly string[] = ['now', 'dispatch', 'map'];
const EPIC_FILTERS: readonly string[] = ['all', 'in-flight', 'has-eligible'];
const PLANNING_TABS: readonly string[] = ['progress', 'goalback', 'board', 'lanes'];
const SORT_KEYS: readonly string[] = ['priority', 'percentDone', 'lastActivity'];

export interface DispatchPanelState {
  selectedBeadId?: string;
  focusEpicId?: string;
  tab: DispatchTab;
  epicFilter: EpicFilter;
}

export interface PlanningPanelState {
  tab: PlanningTab;
  includeClosed: boolean;
  sort: SortKey;
  goalBackTarget?: string;
  /** The Board tab's filters (bw-1wr.3); absent means 'all'. Not checked here: `buildBoard` drops a value it no longer offers. */
  boardEpic?: string;
  boardType?: string;
}

export const DEFAULT_DISPATCH_STATE: DispatchPanelState = { tab: 'now', epicFilter: 'all' };
export const DEFAULT_PLANNING_STATE: PlanningPanelState = { tab: 'progress', includeClosed: false, sort: 'priority' };

const record = (raw: unknown): Record<string, unknown> => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {});
const oneOf = <T extends string>(v: unknown, allowed: readonly string[], fallback: T): T => (typeof v === 'string' && allowed.includes(v) ? (v as T) : fallback);
const knownId = (v: unknown, ids: readonly string[]): string | undefined => (typeof v === 'string' && ids.includes(v) ? v : undefined);

export const isDispatchTab = (v: unknown): v is DispatchTab => typeof v === 'string' && DISPATCH_TABS.includes(v);
export const isEpicFilter = (v: unknown): v is EpicFilter => typeof v === 'string' && EPIC_FILTERS.includes(v);
export const isPlanningTab = (v: unknown): v is PlanningTab => typeof v === 'string' && PLANNING_TABS.includes(v);

/** A saved Dispatch state read back against the current model: `beadIds` are the beads it shows, `epicIds` its epics. */
export function restoreDispatchState(raw: unknown, known: { beadIds: readonly string[]; epicIds: readonly string[] }): DispatchPanelState {
  const o = record(raw);
  const state: DispatchPanelState = {
    tab: oneOf(o.tab, DISPATCH_TABS, DEFAULT_DISPATCH_STATE.tab),
    epicFilter: oneOf(o.epicFilter, EPIC_FILTERS, DEFAULT_DISPATCH_STATE.epicFilter),
  };
  const selectedBeadId = knownId(o.selectedBeadId, known.beadIds);
  const focusEpicId = knownId(o.focusEpicId, known.epicIds);
  return { ...(selectedBeadId !== undefined && { selectedBeadId }), ...(focusEpicId !== undefined && { focusEpicId }), ...state };
}

/** A saved Planning state read back against the current model: `itemIds` are the work items Goal-back can target. */
export function restorePlanningState(raw: unknown, known: { itemIds: readonly string[] }): PlanningPanelState {
  const o = record(raw);
  const state: PlanningPanelState = {
    tab: oneOf(o.tab, PLANNING_TABS, DEFAULT_PLANNING_STATE.tab),
    includeClosed: typeof o.includeClosed === 'boolean' ? o.includeClosed : DEFAULT_PLANNING_STATE.includeClosed,
    sort: oneOf(o.sort, SORT_KEYS, DEFAULT_PLANNING_STATE.sort),
  };
  const goalBackTarget = knownId(o.goalBackTarget, known.itemIds);
  return {
    ...state,
    ...(goalBackTarget !== undefined && { goalBackTarget }),
    ...(typeof o.boardEpic === 'string' && { boardEpic: o.boardEpic }),
    ...(typeof o.boardType === 'string' && { boardType: o.boardType }),
  };
}
