/**
 * Grouped-by-priority epic drag (docs/design/dispatch-views.md Q11, docs/decisions/product.md
 * bw-bhmc.6): the epic list has one header per priority band P0..P4, and two epics in the same band
 * cannot be hand-ordered (order within a band is fixed by age). So a drag or a keyboard move only
 * ever answers one question — which band does the epic land in. Pure and total: no DOM, no
 * `vscode`; the page computes the drop target with these, and `DispatchActions.reorderEpic` writes
 * the result through the existing `setEpicPriority` path.
 */

export interface Rect {
  top: number;
  bottom: number;
}

export interface PriorityGroup {
  priority: number;
  /** The group's header rect; present even for an empty group, which is still a drop target while a drag is in progress. */
  header: Rect;
  /** Rects of the epic rows currently shown in this group, top to bottom. */
  rows: readonly Rect[];
}

/**
 * The band a drop at `pointerY` lands in. Each band's own rect runs from its header through its
 * last row (or just its header, when the band is empty); the first band (top to bottom) whose rect
 * reaches past `pointerY` wins. A pointer above every band's bottom lands in the first band; one
 * below every band's bottom lands in the last.
 */
export function dropTargetPriority(pointerY: number, groups: readonly PriorityGroup[]): number {
  if (groups.length === 0) {
    throw new Error('dropTargetPriority needs at least one group');
  }
  const sorted = [...groups].sort((a, b) => a.priority - b.priority);
  for (const g of sorted) {
    const bottom = g.rows.length > 0 ? g.rows[g.rows.length - 1].bottom : g.header.bottom;
    if (pointerY < bottom) {
      return g.priority;
    }
  }
  return sorted[sorted.length - 1].priority;
}

/**
 * Alt+Up/Down on the focused handle: the adjacent band, or `undefined` when the key is not
 * Alt+Up/Down, or the move would leave P0..P4.
 */
export function epicHandleKeyTarget(key: string, altKey: boolean, currentPriority: number): number | undefined {
  if (!altKey || (key !== 'ArrowUp' && key !== 'ArrowDown')) {
    return undefined;
  }
  const next = currentPriority + (key === 'ArrowUp' ? -1 : 1);
  return next < 0 || next > 4 ? undefined : next;
}
