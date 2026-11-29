/**
 * Collapsing an epic group in the Graph view and in the Dependencies view's beads level (bw-tujc,
 * docs/design/dispatch-views.md "Collapsing an epic"). A collapsed epic is laid out as ONE pseudo-bead
 * (`collapsedId(epic)`, card-sized, inside the epic's own group) in place of its beads, and every line with an end in
 * it is re-pointed at that pseudo-bead and summed per (from box, to box) pair. Pure and free of preact / elkjs, so the
 * aggregation is unit-tested directly: no returned line ends at a hidden bead.
 */

export const COLLAPSED_PREFIX = 'collapsed:';

/** The id of the pseudo-bead standing for the whole of collapsed epic `epic`. */
export const collapsedId = (epic: string): string => `${COLLAPSED_PREFIX}${epic}`;

/** The epic id behind a {@link collapsedId}, or undefined for an ordinary bead id. */
export const collapsedEpicOf = (id: string): string | undefined => (id.startsWith(COLLAPSED_PREFIX) ? id.slice(COLLAPSED_PREFIX.length) : undefined);

/** The saved list of collapsed epic ids: only strings count, so a missing or corrupt value collapses nothing. */
export function restoreCollapsedEpics(saved: unknown): string[] {
  return Array.isArray(saved) ? [...new Set(saved.filter((x): x is string => typeof x === 'string'))] : [];
}

/** The list with `id` collapsed if it was open, opened if it was collapsed. */
export function toggleCollapsed(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** The slice of a graph lane `revealNeeds` reads. */
export interface RevealLane {
  id: string;
  columns: readonly (readonly { id: string }[])[];
  plan: readonly { id: string }[];
  doneCards: readonly { id: string }[];
}

/**
 * What Show Bead… / a view switch must undo for bead `id` to be drawn (bw-umqu): its lane leaves `collapsed` (the same list
 * back when it was not in it), and a closed bead needs Show done. A bead in no lane changes nothing.
 */
export function revealNeeds(lanes: readonly RevealLane[], id: string, collapsed: readonly string[]): { collapsed: string[]; showDone: boolean } {
  const lane = lanes.find((l) => l.doneCards.some((c) => c.id === id) || l.plan.some((c) => c.id === id) || l.columns.some((col) => col.some((c) => c.id === id)));
  const showDone = lane?.doneCards.some((c) => c.id === id) ?? false;
  const list = collapsed as string[];
  return { collapsed: lane && collapsed.includes(lane.id) ? collapsed.filter((x) => x !== lane.id) : list, showDone };
}

/** What the Collapse all / Expand all toolbar toggle does from the current state (bw-wxtv). */
export interface CollapseAll {
  action: 'collapse' | 'expand';
  /** The toggle's label and tooltip. */
  label: 'Collapse all' | 'Expand all';
  /** The codicon name (`codicon-<icon>`) VS Code tree title bars use for the same verb. */
  icon: 'collapse-all' | 'expand-all';
  /** The new collapsed list: ids the view does not draw are kept as they were. */
  next: string[];
}

/**
 * The one rule behind the toolbar toggle. `ids` are the epics the view draws. It reads Collapse all whenever any of them is
 * expanded (so a mixed state collapses everything), Expand all only when every one is collapsed. Collapsing lists exactly
 * today's ids, so an epic that appears later is not in the list and is drawn expanded.
 */
export function collapseAllRule(ids: readonly string[], collapsed: readonly string[]): CollapseAll {
  if (ids.some((id) => !collapsed.includes(id))) {
    return { action: 'collapse', label: 'Collapse all', icon: 'collapse-all', next: [...new Set([...collapsed, ...ids])] };
  }
  return { action: 'expand', label: 'Expand all', icon: 'expand-all', next: collapsed.filter((id) => !ids.includes(id)) };
}

/** A line between two boxes (a bead, or a collapsed epic) and how many bead-level lines it stands for. */
export interface BoxLine {
  from: string;
  to: string;
  count: number;
}

export interface Collapsed<B extends { id: string; epic: string }> {
  /** Beads of open epics, then one pseudo-bead per collapsed epic that has any bead. */
  beads: (B | { id: string; epic: string })[];
  /** One line per box pair; lines wholly inside a collapsed epic are gone. */
  edges: BoxLine[];
  /** The collapsed epics that have a pseudo-bead, with their member beads. */
  boxes: { epic: string; id: string; members: string[] }[];
}

export function collapseEpics<B extends { id: string; epic: string }>(beads: readonly B[], edges: readonly { from: string; to: string }[], collapsed: ReadonlySet<string>): Collapsed<B> {
  const epicOf = new Map(beads.map((b): [string, string] => [b.id, b.epic]));
  const boxOf = (id: string): string => {
    const epic = epicOf.get(id)!;
    return collapsed.has(epic) ? collapsedId(epic) : id;
  };
  const boxes = [...new Set(beads.filter((b) => collapsed.has(b.epic)).map((b) => b.epic))].map((epic) => ({
    epic,
    id: collapsedId(epic),
    members: beads.filter((b) => b.epic === epic).map((b) => b.id),
  }));
  const counts = new Map<string, BoxLine>();
  for (const e of edges) {
    if (!epicOf.has(e.from) || !epicOf.has(e.to)) {
      continue;
    }
    const [from, to] = [boxOf(e.from), boxOf(e.to)];
    if (from === to) {
      // Inside one collapsed epic (or a self-loop): not drawn.
      continue;
    }
    const key = `${from}>${to}`;
    const line = counts.get(key);
    if (line) {
      line.count++;
    } else {
      counts.set(key, { from, to, count: 1 });
    }
  }
  return {
    beads: [...beads.filter((b) => !collapsed.has(b.epic)), ...boxes.map((x) => ({ id: x.id, epic: x.epic }))],
    edges: [...counts.values()],
    boxes,
  };
}
