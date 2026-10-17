/**
 * The matrix (DSM) view (docs/design/dependency-graph.md option E; docs/design/dispatch-views.md §9): every
 * open bead as both a row and a column, epics in topological order (a topological sort of the epic
 * dependency graph derived from the cross-epic and whole-epic-wait lines) then, within an epic, beads by
 * `steps` ascending — the longest open-blocker chain is monotone along any acyclic dependency, so that
 * ordering alone puts every non-cyclic dependency below the diagonal (decision bw-pwtv: "position comes
 * only from its dependencies and, in the matrix, epic order"). Built from the Dependencies/Focus/Matrix
 * views' shared slice (`DependencyView`, bw-uczr.3) rather than `DispatchModel` directly, so the three
 * views can never disagree about which bead belongs to which epic or which line exists. Pure, no `vscode`
 * import and no DOM, so it is unit-tested without a host.
 */

import { DependencyBead, DependencyView, OTHER_GROUP_ID } from './dependencyViewModel';

export interface MatrixEpicBlock {
  /** An epic id, or {@link OTHER_GROUP_ID}. */
  id: string;
  title: string;
  /** Inclusive start index into {@link MatrixView.beads} (both the row and the column order). */
  start: number;
  /** Exclusive end index. */
  end: number;
}

export interface MatrixCell {
  /** The blocker (column). */
  from: string;
  /** The bead waiting on it (row). */
  to: string;
  row: number;
  col: number;
  /** The two beads belong to different epic blocks (or one of them has no epic). */
  crossEpic: boolean;
  /**
   * The blocker's column comes *after* the dependent's row in matrix order: a back edge the chosen
   * order could not avoid, almost always one side of a dependency cycle (docs/design/dependency-graph.md
   * §3.1, "a cycle is its own reason").
   */
  againstOrder: boolean;
}

export interface MatrixEpicWait {
  /** The bead waiting on the whole epic (row). */
  to: string;
  row: number;
  /** The open epic being waited on: its block spans `colStart`..`colEnd`. */
  epicId: string;
  colStart: number;
  colEnd: number;
  /** The epic's block sits, in whole or in part, after the dependent's row. */
  againstOrder: boolean;
}

export interface MatrixView {
  /** Every open bead once, in matrix order: `beads[i]` is both row i and column i. */
  beads: DependencyBead[];
  /** Epic blocks (and, when present, {@link OTHER_GROUP_ID} last), in matrix order; contiguous and non-overlapping. */
  epics: MatrixEpicBlock[];
  /** One per dependency between two concrete beads. */
  cells: MatrixCell[];
  /** One per dependency on a whole open epic (a grey bar spanning that epic's columns), rather than a single cell. */
  epicWaits: MatrixEpicWait[];
}

const byStepsThenId = (a: DependencyBead, b: DependencyBead): number => (a.steps !== b.steps ? a.steps - b.steps : a.id < b.id ? -1 : 1);

/**
 * A stable topological sort of `ids` against `edges` (from -> the set of ids that must come after it):
 * repeatedly takes the first remaining id (in `ids`' own order) with no remaining predecessor. A cycle
 * leaves no such id once its members are all that remain; the first of them (in `ids`' order) is taken
 * anyway, so the sort always terminates and still places everything once, with the cycle's own edges
 * left to be flagged `againstOrder` by the caller.
 */
function topoSort(ids: readonly string[], edges: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const [from, tos] of edges) {
    if (!indegree.has(from)) {
      continue;
    }
    for (const to of tos) {
      if (indegree.has(to)) {
        indegree.set(to, indegree.get(to)! + 1);
      }
    }
  }
  const remaining = new Set(ids);
  const out: string[] = [];
  while (remaining.size > 0) {
    const ready = ids.find((id) => remaining.has(id) && indegree.get(id) === 0);
    const pick = ready ?? ids.find((id) => remaining.has(id))!;
    out.push(pick);
    remaining.delete(pick);
    for (const to of edges.get(pick) ?? []) {
      if (remaining.has(to)) {
        indegree.set(to, indegree.get(to)! - 1);
      }
    }
  }
  return out;
}

/**
 * Every open bead as both a row and a column (docs/design/dependency-graph.md option E). `dependencies`
 * is the shared slice: its `groups` are epic order candidates ({@link OTHER_GROUP_ID} always pinned last,
 * never part of the topological sort, matching `buildDependencyView`'s own treatment of it), and its
 * `lines` carry both bead-to-bead edges and whole-epic waits (a `from` that names a group rather than a
 * bead) undistinguished -- this function tells them apart.
 */
export function buildMatrixView(dependencies: DependencyView): MatrixView {
  const { beads, groups, lines } = dependencies;
  const groupIdOf = new Map(beads.map((b) => [b.id, b.groupId]));
  const epicGroupIds = new Set(groups.map((g) => g.id).filter((id) => id !== OTHER_GROUP_ID));

  const byGroup = new Map<string, DependencyBead[]>();
  for (const b of beads) {
    (byGroup.get(b.groupId) ?? byGroup.set(b.groupId, []).get(b.groupId)!).push(b);
  }

  // Edges between groups (blocker group -> dependent group), from both kinds of line: a whole-epic wait's
  // `from` already names a group (the epic itself); a bead-to-bead line's `from` is looked up.
  const groupEdges = new Map<string, Set<string>>();
  const addGroupEdge = (from: string, to: string): void => {
    if (from === to) {
      return;
    }
    (groupEdges.get(from) ?? groupEdges.set(from, new Set()).get(from)!).add(to);
  };
  for (const line of lines) {
    const toGroup = groupIdOf.get(line.to);
    if (toGroup === undefined) {
      continue;
    }
    if (epicGroupIds.has(line.from)) {
      addGroupEdge(line.from, toGroup);
    } else {
      const fromGroup = groupIdOf.get(line.from);
      if (fromGroup !== undefined) {
        addGroupEdge(fromGroup, toGroup);
      }
    }
  }

  const sortableGroupIds = groups.map((g) => g.id).filter((id) => id !== OTHER_GROUP_ID);
  const orderedGroupIds = [...topoSort(sortableGroupIds, groupEdges), ...(byGroup.has(OTHER_GROUP_ID) ? [OTHER_GROUP_ID] : [])];

  const orderedBeads: DependencyBead[] = [];
  const epicBlocks: MatrixEpicBlock[] = [];
  for (const gid of orderedGroupIds) {
    const members = [...(byGroup.get(gid) ?? [])].sort(byStepsThenId);
    if (members.length === 0) {
      continue;
    }
    const start = orderedBeads.length;
    orderedBeads.push(...members);
    epicBlocks.push({ id: gid, title: groups.find((g) => g.id === gid)?.title ?? gid, start, end: orderedBeads.length });
  }

  const posOf = new Map(orderedBeads.map((b, i) => [b.id, i]));
  const blockOf = new Map(epicBlocks.map((e) => [e.id, e]));

  const cells: MatrixCell[] = [];
  const epicWaits: MatrixEpicWait[] = [];
  for (const line of lines) {
    const row = posOf.get(line.to);
    if (row === undefined) {
      continue;
    }
    if (epicGroupIds.has(line.from)) {
      const block = blockOf.get(line.from);
      if (block === undefined) {
        continue;
      }
      epicWaits.push({ to: line.to, row, epicId: line.from, colStart: block.start, colEnd: block.end, againstOrder: block.start > row });
    } else {
      const col = posOf.get(line.from);
      if (col === undefined) {
        continue;
      }
      cells.push({ from: line.from, to: line.to, row, col, crossEpic: groupIdOf.get(line.from) !== groupIdOf.get(line.to), againstOrder: col > row });
    }
  }

  return { beads: orderedBeads, epics: epicBlocks, cells, epicWaits };
}
