/**
 * The dependency slice of the posted DispatchView (docs/design/dispatch-views.md): every open bead with
 * its card look and the epic group it belongs to, plus the blocks edges between them. Beads carry the
 * whole `DispatchItem` (spread, not hand-picked), so a model field added later (e.g. child bw-uczr.1's
 * `steps`/`epicWaits`) reaches the Dependencies/Focus/Matrix views without an edit here. No `vscode`
 * import and no DOM, so it is unit-tested without a host.
 */

import { DispatchItem, DispatchModel } from '../dispatch/model/dispatch';
import { LaneHeadFacts, cardLook, laneHeadOf } from './dispatchGraphModel';

/** A bead with no epic (`epicId` unset, or naming an epic the model does not carry). */
export const OTHER_GROUP_ID = 'other';

export interface DependencyGroup {
  id: string;
  title: string;
  /** The beads level's group header (bw-uczr.15): the same facts, by the same rule, as the Graph view's lane head. */
  head: LaneHeadFacts;
}

export interface DependencyBead extends DispatchItem {
  /** The codicon and word a card leads with (`cardLook`), so every view draws the same look. */
  look: { icon: string; word: string };
  /** The epic this bead belongs to, or {@link OTHER_GROUP_ID}. */
  groupId: string;
}

export interface DependencyLine {
  /** The blocker. */
  from: string;
  /** The bead waiting on it. */
  to: string;
}

/** One counted line between two groups at the epics level (bw-uczr.4): every `DependencyLine` between two
 * concrete beads in different groups, aggregated by (from group, to group). A whole-epic wait
 * (`epicWaits`) is left out: the epic-to-epic `blocks` edge it comes from is inherited by every one of the
 * blocked epic's own children (`computeGraph`'s `effective()`), so counting it per child would overcount a
 * single epic-level fact once per bead rather than once. */
export interface GroupLine {
  /** The blocker's group. */
  from: string;
  /** The waiting bead's group. */
  to: string;
  /** How many bead-level lines this aggregates. */
  count: number;
}

export interface DependencyView {
  beads: DependencyBead[];
  /** In epic order; {@link OTHER_GROUP_ID} last, and only when a bead actually has no epic (or there are no epics at all). Only a group with at least one open or done bead gets an entry (an epic with no children yet is not shown, bw-uczr.4). */
  groups: DependencyGroup[];
  lines: DependencyLine[];
  groupLines: GroupLine[];
}

/** Every open bead, once, with its look and epic group; beads with no epic (or an epic the model does not carry) go in Other. */
export function buildDependencyView(model: DispatchModel): DependencyView {
  const epicIds = new Set(model.epics.map((e) => e.id));
  const groupIdOf = (epicId: string | undefined): string => (epicId !== undefined && epicIds.has(epicId) ? epicId : OTHER_GROUP_ID);

  const beads: DependencyBead[] = model.items.map((i) => ({ ...i, look: cardLook(i), groupId: groupIdOf(i.epicId) }));
  const beadGroup = new Map(beads.map((b) => [b.id, b.groupId]));

  const hasOther = beads.some((b) => b.groupId === OTHER_GROUP_ID);
  const ownOf = (groupId: string): DispatchItem[] => model.items.filter((i) => groupIdOf(i.epicId) === groupId);
  const otherClosed = model.closedItems.filter((c) => groupIdOf(c.epicId) === OTHER_GROUP_ID).length;
  const groups: DependencyGroup[] = [
    ...model.epics.filter((e) => e.open + e.done > 0).map((e) => ({ id: e.id, title: e.title, head: laneHeadOf(e, ownOf(e.id), 0) })),
    ...(hasOther || model.epics.length === 0 ? [{ id: OTHER_GROUP_ID, title: 'Other', head: laneHeadOf(undefined, ownOf(OTHER_GROUP_ID), otherClosed) }] : []),
  ];

  const lines: DependencyLine[] = model.items.flatMap((i) => i.unmet.map((from) => ({ from, to: i.id })));

  // Only a concrete bead-to-bead line counts: a whole-epic wait's `from` is an epic id, not in `beadGroup`,
  // and is left out (see GroupLine's doc comment).
  const counted = new Map<string, GroupLine>();
  for (const l of lines) {
    const from = beadGroup.get(l.from);
    const to = beadGroup.get(l.to);
    if (from === undefined || to === undefined || from === to) {
      continue;
    }
    const key = `${from}>${to}`;
    const existing = counted.get(key);
    if (existing) {
      existing.count++;
    } else {
      counted.set(key, { from, to, count: 1 });
    }
  }
  const groupLines = [...counted.values()];

  return { beads, groups, lines, groupLines };
}

/** The beads level's layout inputs (bw-uczr.5), shaped for `dependencyLayout.ts`'s `layoutBeads`: every
 * group, one `{id, epic}` per open bead (already joined to its group by `buildDependencyView`), and every
 * bead-to-bead dependency line as an edge. A whole-epic wait (a bead blocking directly on another open
 * epic, not one of its beads, `DispatchItem.epicWaits`) is still in `unmet`, so still in `view.lines` --
 * its `from` is an epic id, not a node `layoutBeads` ever lays out, and ELK rejects an edge naming a shape
 * that does not exist. Dropped here the same way `groupLines` drops it (both ends must be concrete open
 * beads), just checked per edge instead of aggregated. Plain duck-typed return (no import from
 * `dependencyLayout.ts`): this module is read by the extension host building the posted view, and that file
 * is a webview-only chunk carrying elkjs (bw-uczr.2). */
export function beadLayoutInputs(view: DependencyView): { groups: DependencyGroup[]; beads: { id: string; epic: string }[]; edges: DependencyLine[] } {
  const beadIds = new Set(view.beads.map((b) => b.id));
  return {
    groups: view.groups,
    beads: view.beads.map((b) => ({ id: b.id, epic: b.groupId })),
    edges: view.lines.filter((l) => beadIds.has(l.from) && beadIds.has(l.to)),
  };
}
