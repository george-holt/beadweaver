/**
 * The Focus view (docs/design/dispatch-views.md §9, option D): the selected bead in the middle, what
 * it waits on to one side and what it unlocks to the other, N hops each way. Pure; reads only
 * `DispatchModel` (no `vscode`, no DOM), built the same way `dependencyViewModel.ts`'s
 * `buildDependencyView` is. A whole-epic wait (`DispatchItem.epicWaits`) is its own node — an epic
 * carries no `unmet` of its own, so it is always a leaf, never walked into (unlike `rootCause.ts`,
 * which expands it to the epic's startable members for a different purpose, the trace panel).
 */

import { DispatchItem, DispatchModel, EpicSummary } from '../dispatch/model/dispatch';
import { cardLook } from './dispatchGraphModel';

export interface FocusEpicNode {
  kind: 'epic';
  id: string;
  title: string;
}

export interface FocusBeadNode extends DispatchItem {
  kind: 'bead';
  /** The codicon and word a card leads with (`cardLook`), so Focus draws the same look as every other view. */
  look: { icon: string; word: string };
}

export type FocusNode = FocusBeadNode | FocusEpicNode;

export interface FocusColumn {
  /** 1 nearest the centre, up to `hops`. */
  hop: number;
  /** Capped at `MAX_NODES_PER_COLUMN`; `more` carries the rest. */
  nodes: FocusNode[];
  /** How many more nodes this hop has past what `nodes` shows; 0 when none are hidden. */
  more: number;
}

export interface FocusView {
  /** Unset when `centerId` names no open bead the model carries. */
  center?: FocusBeadNode;
  /** What the centre waits on: hop 1 (its own direct blockers) first. Empty with no centre. */
  waits: FocusColumn[];
  /** What the centre unlocks: hop 1 (its own direct dependents) first. Empty with no centre. */
  unlocks: FocusColumn[];
}

export const MIN_FOCUS_HOPS = 1;
export const MAX_FOCUS_HOPS = 3;
export const DEFAULT_FOCUS_HOPS = 2;
export const MAX_NODES_PER_COLUMN = 7;

/** A requested hop count, clamped to the three the view supports; anything else (missing, fractional, out of range) falls back to the default. */
export function clampFocusHops(hops: unknown): 1 | 2 | 3 {
  return typeof hops === 'number' && (hops === 1 || hops === 2 || hops === 3) ? hops : DEFAULT_FOCUS_HOPS;
}

const byNodeId = (a: FocusNode, b: FocusNode): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function capColumn(hop: number, nodes: FocusNode[]): FocusColumn {
  const sorted = [...nodes].sort(byNodeId);
  return { hop, nodes: sorted.slice(0, MAX_NODES_PER_COLUMN), more: Math.max(0, sorted.length - MAX_NODES_PER_COLUMN) };
}

/**
 * Walks `unmet` outward from `centerId`, hop by hop: a blocker that is a whole-epic wait becomes an
 * {@link FocusEpicNode} and is not walked into; a bead blocker becomes a {@link FocusBeadNode} and
 * feeds the next hop. A node already shown at a nearer hop (a diamond, or a dependency cycle) is not
 * shown again and does not get walked a second time.
 */
function walkWaits(items: ReadonlyMap<string, DispatchItem>, epics: ReadonlyMap<string, EpicSummary>, centerId: string, hops: number): FocusColumn[] {
  const columns: FocusColumn[] = [];
  const seen = new Set<string>([centerId]);
  let frontier = [centerId];
  for (let hop = 1; hop <= hops && frontier.length > 0; hop++) {
    const epicIds = new Set<string>();
    const beadIds = new Set<string>();
    for (const id of frontier) {
      const item = items.get(id);
      if (!item) {
        continue; // an epic node, or an id the model no longer carries: a leaf, nothing to walk further.
      }
      for (const blockerId of item.unmet) {
        if (seen.has(blockerId)) {
          continue;
        }
        (item.epicWaits.includes(blockerId) ? epicIds : beadIds).add(blockerId);
      }
    }
    for (const id of epicIds) {
      seen.add(id);
    }
    for (const id of beadIds) {
      seen.add(id);
    }
    if (epicIds.size === 0 && beadIds.size === 0) {
      break;
    }
    const nodes: FocusNode[] = [
      ...[...epicIds].map((id): FocusEpicNode => ({ kind: 'epic', id, title: epics.get(id)?.title ?? id })),
      ...[...beadIds].map((id) => beadNode(items.get(id)!)),
    ];
    columns.push(capColumn(hop, nodes));
    frontier = [...beadIds]; // epic nodes are leaves; only a bead blocker can have blockers of its own.
  }
  return columns;
}

/** Walks direct dependents (the inverse of `unmet`) outward from `centerId`, hop by hop, with the same shortest-hop dedup as {@link walkWaits}. Never produces an epic node: `unmet` never names a bead among an epic's own fields, so nothing here points back at one. */
function walkUnlocks(items: ReadonlyMap<string, DispatchItem>, dependentsOf: ReadonlyMap<string, readonly string[]>, centerId: string, hops: number): FocusColumn[] {
  const columns: FocusColumn[] = [];
  const seen = new Set<string>([centerId]);
  let frontier = [centerId];
  for (let hop = 1; hop <= hops && frontier.length > 0; hop++) {
    const ids = new Set<string>();
    for (const id of frontier) {
      for (const dependentId of dependentsOf.get(id) ?? []) {
        if (!seen.has(dependentId)) {
          ids.add(dependentId);
        }
      }
    }
    for (const id of ids) {
      seen.add(id);
    }
    if (ids.size === 0) {
      break;
    }
    columns.push(capColumn(hop, [...ids].map((id) => beadNode(items.get(id)!))));
    frontier = [...ids];
  }
  return columns;
}

function beadNode(item: DispatchItem): FocusBeadNode {
  return { ...item, kind: 'bead', look: cardLook(item) };
}

/**
 * `centerId`'s neighbourhood: itself in the middle, its blockers to one side and its dependents to
 * the other, `hops` deep each way (clamped, {@link clampFocusHops}). `centerId` unset, or naming a
 * bead the model does not carry as an open item, gives an empty view (no centre, no columns) —
 * the page shows its own "select a bead" state for that.
 */
export function buildFocusView(model: DispatchModel, centerId: string | undefined, hops: number = DEFAULT_FOCUS_HOPS): FocusView {
  const items = new Map(model.items.map((i): [string, DispatchItem] => [i.id, i]));
  const center = centerId !== undefined ? items.get(centerId) : undefined;
  if (!center) {
    return { waits: [], unlocks: [] };
  }
  const n = clampFocusHops(hops);
  const epics = new Map(model.epics.map((e): [string, EpicSummary] => [e.id, e]));
  const dependentsOf = new Map<string, string[]>();
  for (const item of model.items) {
    for (const blockerId of item.unmet) {
      (dependentsOf.get(blockerId) ?? dependentsOf.set(blockerId, []).get(blockerId)!).push(item.id);
    }
  }
  return {
    center: beadNode(center),
    waits: walkWaits(items, epics, center.id, n),
    unlocks: walkUnlocks(items, dependentsOf, center.id, n),
  };
}

// --- Keyboard and click navigation (page state; these stay pure so they are unit-tested without a host) ---

export type FocusArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

interface FocusGridColumn {
  ids: string[];
}

/**
 * The view's node ids as the page lays them out left to right: `waits` far-hop-first (so hop 1 sits
 * nearest the centre), the centre itself, then `unlocks` near-hop-first. Each column keeps the
 * top-to-bottom order `buildFocusView` already sorted its nodes into. Empty columns are dropped, so
 * an arrow key never lands on a gap.
 */
function focusGrid(view: FocusView): FocusGridColumn[] {
  const left = [...view.waits].sort((a, b) => b.hop - a.hop).map((c) => ({ ids: c.nodes.map((n) => n.id) }));
  const right = [...view.unlocks].sort((a, b) => a.hop - b.hop).map((c) => ({ ids: c.nodes.map((n) => n.id) }));
  const centre: FocusGridColumn = { ids: view.center ? [view.center.id] : [] };
  return [...left, centre, ...right].filter((c) => c.ids.length > 0);
}

/**
 * The id arrow `key` moves the highlight to, from `current` (the highlighted node's id). Left/Right
 * moves to the neighbouring column, same row where it exists else the column's last row; Up/Down
 * moves within the current column, clamped at its ends (neither wraps). `current` not found in any
 * column (nothing highlighted yet, or it scrolled out of the rebuilt view) starts from the centre;
 * an empty view (no centre, nothing shown) answers undefined.
 */
export function moveFocusHighlight(view: FocusView, current: string | undefined, key: FocusArrowKey): string | undefined {
  const grid = focusGrid(view);
  if (grid.length === 0) {
    return undefined;
  }
  let colIndex = current !== undefined ? grid.findIndex((c) => c.ids.includes(current)) : -1;
  let rowIndex = colIndex >= 0 ? grid[colIndex].ids.indexOf(current!) : 0;
  if (colIndex < 0) {
    colIndex = view.center ? grid.findIndex((c) => c.ids.includes(view.center!.id)) : 0;
    colIndex = colIndex < 0 ? 0 : colIndex;
    rowIndex = 0;
  }
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const col = grid[colIndex];
    const next = rowIndex + (key === 'ArrowDown' ? 1 : -1);
    return col.ids[Math.max(0, Math.min(col.ids.length - 1, next))];
  }
  const nextColIndex = colIndex + (key === 'ArrowRight' ? 1 : -1);
  if (nextColIndex < 0 || nextColIndex >= grid.length) {
    return grid[colIndex].ids[rowIndex];
  }
  const col = grid[nextColIndex];
  return col.ids[Math.min(rowIndex, col.ids.length - 1)];
}

/** Enter: the bead being left behind, pushed so Backspace can return to it. */
export function pushFocusTrail(trail: readonly string[], leavingId: string): string[] {
  return [...trail, leavingId];
}

/** Backspace: the id it returns to, and the trail left after popping it. `id` is undefined with an empty trail (nothing to go back to). */
export function popFocusTrail(trail: readonly string[]): { trail: string[]; id: string | undefined } {
  if (trail.length === 0) {
    return { trail: [], id: undefined };
  }
  return { trail: trail.slice(0, -1), id: trail[trail.length - 1] };
}
