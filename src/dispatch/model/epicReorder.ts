/**
 * Band-boundary-only epic reordering (docs/design/dispatch-views.md Q11,
 * docs/decisions/product.md bw-bhmc.6): epic order is derived, not stored
 * (priority, created_at, id), and two epics in the same priority band cannot be hand-ordered.
 * So a reorder can only move one epic across a band boundary: it snaps to the priority of
 * whichever epic it now sits beside on the side it came from (the one it just passed). A move
 * that stays inside one band is a no-op. Pure and total, used identically by up/down, drag and
 * Reset to suggested, each of which already knows which epic it is moving.
 */

export interface EpicOrderInfo {
  id: string;
  priority: number;
}

export function isEpicPermutation(order: readonly string[], known: readonly string[]): boolean {
  if (order.length !== known.length) {
    return false;
  }
  const seen = new Set(order);
  if (seen.size !== order.length) {
    return false;
  }
  return known.every((id) => seen.has(id));
}

export type EpicReorderResult = { valid: false } | { valid: true; move: { id: string; priority: number } | undefined };

/**
 * `id` moved from its position in `current` to its position in `requestedOrder`. Compare it
 * against the neighbor it just passed: moving up, that is the epic now directly below it (the
 * one that used to be above); moving down, the epic now directly above it. That neighbor always
 * exists once `id` has actually moved, since `id` cannot land past either end without passing it.
 */
export function computeEpicReorder(current: readonly EpicOrderInfo[], id: string, requestedOrder: readonly string[]): EpicReorderResult {
  const knownIds = current.map((e) => e.id);
  if (!isEpicPermutation(requestedOrder, knownIds) || !knownIds.includes(id)) {
    return { valid: false };
  }
  const oldIndex = knownIds.indexOf(id);
  const newIndex = requestedOrder.indexOf(id);
  if (newIndex === oldIndex) {
    return { valid: true, move: undefined };
  }
  const priorityOf = new Map(current.map((e): [string, number] => [e.id, e.priority]));
  const own = priorityOf.get(id)!;
  const movedUp = newIndex < oldIndex;
  const passedId = movedUp ? requestedOrder[newIndex + 1] : requestedOrder[newIndex - 1];
  const passedP = priorityOf.get(passedId)!;
  const crossed = movedUp ? passedP < own : passedP > own;
  return { valid: true, move: crossed ? { id, priority: passedP } : undefined };
}
