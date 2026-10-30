/**
 * A pure ELK layout adapter for the dependency views (bw-pwtv's option A.1, docs/design/dependency-graph.md).
 * elkjs (1.6 MB minified) runs in the webview only, bundled as its own lazy chunk by esbuild.js -- never in
 * dist/extension.js (bw-uczr.2). layoutEpics lays out one box per group and the lines between them; layoutBeads
 * lays out one container box per group, the beads inside it, and the lines between beads, including across
 * groups; layoutBeadRows lays out the same as one row per group instead (bw-uczr.18); layoutGraphView lays out and
 * routes the Graph view's packed epic boxes (bw-pter). With `elk.hierarchyHandling: INCLUDE_CHILDREN`, ELK reports an edge's points relative to the lowest
 * common ancestor of its two ends, even when the edge is declared at the root: scripts/spike/elk-layout/README.md
 * found 50 of 60 lines misplaced without correcting for this, so both functions translate points back to the
 * root's coordinate space before returning them.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import { DepRoutes, RouterGraph, routeDependencies } from './depRouter';
import { CARD_H, CARD_W, GRAPH_SCALE, GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y } from './dispatchGraphModel';

export interface Pt {
  x: number;
  y: number;
}

export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutGroup {
  id: string;
  title: string;
  /** The rendered width of this group's header (beads level, bw-uczr.15), measured by the caller: the box is
   * laid out at least this wide plus its {@link GROUP_HEAD_X} insets, so the header is never cut off. */
  headWidth?: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutBead {
  id: string;
  /** The id of the group (from `groups`) this bead belongs to. */
  epic: string;
}

/** The epic box's fixed size at the epics level (docs/design/dependency-graph.md's A.1 sketch). */
export const EPIC_NODE_W = 230;
export const EPIC_NODE_H = 96;
/** The bead box's fixed size at the beads level: the Graph view's own card size, since the beads level draws
 * each bead with that same card (bw-uczr.13). */
export const BEAD_NODE_W = CARD_W;
export const BEAD_NODE_H = CARD_H;
// Kept in dispatchGraphModel.ts so depGraph.tsx can place the header without importing this elkjs chunk.
export { GROUP_HEAD_H, GROUP_HEAD_X, GROUP_HEAD_Y };
const GROUP_PAD_TOP = GROUP_HEAD_Y + GROUP_HEAD_H + 14 * GRAPH_SCALE;

/** The beads level's target width:height (16:10, a typical editor panel): unlinked clusters are packed into
 * rows until the whole layout is at least this wide for its height (bw-uczr.14). */
export const BEADS_ASPECT_RATIO = 1.6;

const LAYERED = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.edgeNode': '10',
  'elk.spacing.edgeEdge': '6',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '6',
  'elk.layered.spacing.edgeNodeBetweenLayers': '10',
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sectionPoints(edge: any, dx = 0, dy = 0): Pt[] {
  const s = edge.sections[0];
  return [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p: Pt) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }));
}

export interface EpicLayout<E extends LayoutEdge> {
  width: number;
  height: number;
  groups: Box[];
  edges: (E & { points: Pt[] })[];
}

/**
 * One box per group (fixed EPIC_NODE_W x EPIC_NODE_H), with `edges` routed between them. `edges` carries
 * whatever payload the caller attached (e.g. a cross-group dependency count); it comes back unchanged, plus
 * `points`. The caller decides what counts as one edge here -- aggregating bead-level dependencies into one
 * line per group pair, or not -- this function only lays out what it is given.
 */
export async function layoutEpics<E extends LayoutEdge>(groups: readonly LayoutGroup[], edges: readonly E[]): Promise<EpicLayout<E>> {
  const elk = new ELK();
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      ...LAYERED,
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '70',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: groups.map((grp) => ({ id: grp.id, width: EPIC_NODE_W, height: EPIC_NODE_H })),
    edges: edges.map((e, i) => ({ id: String(i), sources: [e.from], targets: [e.to] })),
  });
  const at = new Map(g.children!.map((c) => [c.id, c]));
  const edgeAt = new Map((g.edges ?? []).map((e) => [e.id, e]));
  return {
    width: Math.round(g.width!),
    height: Math.round(g.height!),
    groups: groups.map((grp) => {
      const c = at.get(grp.id)!;
      return { id: grp.id, x: Math.round(c.x!), y: Math.round(c.y!), w: EPIC_NODE_W, h: EPIC_NODE_H };
    }),
    edges: edges.map((e, i) => ({ ...e, points: sectionPoints(edgeAt.get(String(i))!) })),
  };
}

export interface BeadLayout<E extends LayoutEdge> {
  width: number;
  height: number;
  groups: Box[];
  nodes: Box[];
  edges: (E & { points: Pt[] })[];
}

// The beads are the Graph view's cards, so every spacing around them is at that view's GRAPH_SCALE too (bw-hgdz).
const s = (n: number): string => String(n * GRAPH_SCALE);
/** Each cluster's margin; two packed side by side are twice this apart. */
const CLUSTER_PAD = 16 * GRAPH_SCALE;

const BEAD_SPACING = {
  ...LAYERED,
  'elk.spacing.edgeNode': s(10),
  'elk.spacing.edgeEdge': s(6),
  'elk.layered.spacing.edgeEdgeBetweenLayers': s(6),
  'elk.layered.spacing.edgeNodeBetweenLayers': s(10),
} as const;

/** The gap between two bead columns inside a group (bw-trds.3): routeEpicEdges draws the cards where the layout puts
 * them, and depRouter.ts widens any graph whose fan-in has less than 64.5px before its target for the shared stem
 * (its stretch: 1.5 + a 38px stem + a 13px guard + 12), so the columns are placed at least that far apart. */
const COLUMN_GAP = 34 * GRAPH_SCALE;

// The top padding reserves the group's header (the Graph view's lane head, bw-uczr.15) above its beads.
const GROUP_OPTIONS = {
  'elk.padding': `[top=${GROUP_PAD_TOP},left=${GROUP_HEAD_X},bottom=${s(10)},right=${GROUP_HEAD_X}]`,
  'elk.spacing.nodeNode': s(8),
  'elk.layered.spacing.nodeNodeBetweenLayers': String(COLUMN_GAP),
} as const;

/** The narrowest a group's box may be so its measured header fits inside it, insets included (bw-uczr.15). */
const minGroupWidth = (grp: LayoutGroup): number => (grp.headWidth !== undefined ? Math.ceil(grp.headWidth) + 2 * GROUP_HEAD_X : 0);

const beadNodes = (list: readonly LayoutBead[]) => list.map((b) => ({ id: b.id, width: BEAD_NODE_W, height: BEAD_NODE_H }));

/**
 * One container box per group that owns at least one bead, the beads inside it (fixed BEAD_NODE_W x
 * BEAD_NODE_H), and `edges` routed between beads, including across groups.
 *
 * ELK's layered algorithm puts every bead with no edge in layer 0 and every group with no edge in one root
 * layer, and ignores its own component packing (`elk.separateConnectedComponents`, `elk.aspectRatio`) under
 * INCLUDE_CHILDREN, so a store with few cross-epic dependencies came out as one tall column (this repo's own:
 * 3,481 x 20,835px, bw-uczr.14). So the groups are split into clusters joined by cross-group edges, each
 * cluster is laid out by ELK on its own -- a lone group flat, where ELK's component packing does work, so its
 * unlinked beads wrap too -- and the clusters are packed into rows toward BEADS_ASPECT_RATIO. No edge crosses
 * two clusters, so every edge keeps ELK's left-to-right routing.
 */
export async function layoutBeads<E extends LayoutEdge>(
  groups: readonly LayoutGroup[],
  beads: readonly LayoutBead[],
  edges: readonly E[],
): Promise<BeadLayout<E>> {
  const own = new Map<string, LayoutBead[]>();
  for (const b of beads) {
    const list = own.get(b.epic);
    if (list) list.push(b);
    else own.set(b.epic, [b]);
  }
  const nonEmpty = groups.filter((grp) => (own.get(grp.id) ?? []).length > 0);

  // Union-find over groups: a cross-group edge joins its two ends' groups into one cluster.
  const root = new Map(nonEmpty.map((grp) => [grp.id, grp.id]));
  const find = (id: string): string => {
    const up = root.get(id)!;
    if (up === id) return id;
    const top = find(up);
    root.set(id, top);
    return top;
  };
  const groupOf = new Map(beads.map((b) => [b.id, b.epic]));
  for (const e of edges) {
    const [a, b] = [groupOf.get(e.from), groupOf.get(e.to)];
    if (a !== undefined && b !== undefined && root.has(a) && root.has(b)) root.set(find(a), find(b));
  }
  // In the caller's group order, by each cluster's first group.
  const clusters = new Map<string, { groups: LayoutGroup[]; edges: { edge: E; index: number }[] }>();
  for (const grp of nonEmpty) {
    const key = find(grp.id);
    const c = clusters.get(key);
    if (c) c.groups.push(grp);
    else clusters.set(key, { groups: [grp], edges: [] });
  }
  edges.forEach((edge, index) => {
    const from = groupOf.get(edge.from);
    if (from !== undefined && root.has(from)) clusters.get(find(from))!.edges.push({ edge, index });
  });

  const laid = await Promise.all(
    [...clusters.values()].map((c) =>
      c.groups.length === 1 ? layoutLoneGroup(c.groups[0], own.get(c.groups[0].id)!, c.edges) : layoutCluster(c.groups, own, c.edges),
    ),
  );
  const packed = packRows(laid, BEADS_ASPECT_RATIO);

  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  const points: Pt[][] = [];
  laid.forEach((l, i) => {
    const { x: dx, y: dy } = packed.at[i];
    const move = (b: Box): Box => ({ ...b, x: b.x + dx, y: b.y + dy });
    groupBoxes.push(...l.groups.map(move));
    nodes.push(...l.nodes.map(move));
    for (const [index, pts] of l.points) points[index] = pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  });
  return {
    width: laid.length > 0 ? packed.width : 2 * CLUSTER_PAD,
    height: laid.length > 0 ? packed.height : 2 * CLUSTER_PAD,
    groups: groupBoxes,
    nodes,
    edges: edges.map((e, i) => ({ ...e, points: points[i] })),
  };
}

/** Which dependencies set a row's columns: `own`, those inside the bead's own epic (bw-uczr.18); `shared`, every
 * one, so a column means the same depth in every row (bw-uczr.19). */
export type RowAxis = 'own' | 'shared';

/** How many beads with no blocker and no dependent inside their own epic sit side by side in a row's grid. */
export const ROW_GRID_COLS = 4;
/** The gap between two epic rows: it holds the cross-epic lines' horizontal runs and their stub labels. */
const ROW_GAP = 48 * GRAPH_SCALE;
/** A column gap inside a row, also between two grid beads. */
const ROW_COLUMN_GAP = COLUMN_GAP;

/**
 * The beads level as epic rows, "Rows, own epic" (bw-uczr.18): one row per group that owns a bead, top to
 * bottom in the caller's `groups` order, each row as wide as the widest. Inside a row a bead's column is its
 * depth among the dependencies inside its own epic; beads with no blocker and no dependent inside their epic
 * wrap ROW_GRID_COLS wide after the last column. Spike bw-uczr.17's approach (b) (scripts/spike/elk-rows/):
 * one flat ELK run per row, columns pinned with partitions, stacked here; the lines between rows are routed
 * here too ({@link routeBetweenRows}), since one ELK run over every row ignores each row's own direction under
 * INCLUDE_CHILDREN. Returns the same shape as {@link layoutBeads}, so the view draws either.
 *
 * With `axis` 'shared' ("Rows, shared axis", bw-uczr.19), a bead's column is its depth across every dependency,
 * other epics' included, and each column sits at one x in every row ({@link sharedColumnLefts}), so a blocker
 * is always left of what waits on it. A folded chain is one node, so it counts as one column: the axis means
 * order, not exact depth. A bead with a line to another epic is on the axis, never in the grid.
 */
export async function layoutBeadRows<E extends LayoutEdge>(
  groups: readonly LayoutGroup[],
  beads: readonly LayoutBead[],
  edges: readonly E[],
  axis: RowAxis = 'own',
): Promise<BeadLayout<E>> {
  const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
  const indexed = edges.map((edge, index) => ({ edge, index }));
  const inEpic = indexed.filter(({ edge }) => epicOf.get(edge.from) === epicOf.get(edge.to));
  // Shared: a bead with a line to another epic has a fixed column too, so it never wraps into the grid, where it
  // could land right of a bead that waits on it.
  const axisEdges = (axis === 'shared' ? indexed : inEpic).map(({ edge }) => edge);
  const onAxis = new Set(axisEdges.flatMap((edge) => [edge.from, edge.to]));
  const column = longestPath(axisEdges);
  const rows = groups
    .map((grp) => ({ grp, list: beads.filter((b) => b.epic === grp.id) }))
    .filter((r) => r.list.length > 0);

  const axes = await Promise.all(
    rows.map(({ grp, list }) =>
      layoutRowAxis(
        list.filter((b) => onAxis.has(b.id)),
        inEpic.filter(({ edge }) => epicOf.get(edge.from) === grp.id),
        column,
      ),
    ),
  );
  const lefts = axis === 'shared' ? sharedColumnLefts(axes) : undefined;
  const laid = axes.map((a, i) => placeRowGrid(lefts ? moveColumns(a, lefts) : a, rows[i].list.filter((b) => !onAxis.has(b.id))));
  const width = Math.max(0, ...laid.map((l) => l.width), ...rows.map((r) => minGroupWidth(r.grp)));

  const p = CLUSTER_PAD;
  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  const points: Pt[][] = [];
  let y = p;
  laid.forEach((l, i) => {
    groupBoxes.push({ id: rows[i].grp.id, x: p, y, w: width, h: l.height });
    nodes.push(...l.nodes.map((n) => ({ ...n, x: n.x + p, y: n.y + y })));
    for (const [index, pts] of l.points) points[index] = pts.map((q) => ({ x: q.x + p, y: q.y + y }));
    y += l.height + ROW_GAP;
  });
  const rowIndex = new Map(rows.map((r, i) => [r.grp.id, i]));
  const nodeAt = new Map(nodes.map((n) => [n.id, n]));
  routeBetweenRows(
    edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => epicOf.get(edge.from) !== epicOf.get(edge.to)),
    groupBoxes,
    (id) => rowIndex.get(epicOf.get(id) ?? ''),
    nodeAt,
  ).forEach((pts, index) => (points[index] = pts));

  return {
    width: laid.length > 0 ? width + 2 * p : 2 * p,
    height: laid.length > 0 ? y - ROW_GAP + p : 2 * p,
    groups: groupBoxes,
    nodes,
    edges: edges.map((e, i) => ({ ...e, points: points[i] ?? [] })),
  };
}

/**
 * The Graph view's canvas (bw-pter): one box per group that owns a bead, each as wide as its own content, packed
 * into rows toward BEADS_ASPECT_RATIO rather than one full-width row per epic, so as much of every epic as fits is
 * on screen at once. Inside a box, the beads with a dependency (to or from any bead, other epics' included) are laid
 * out exactly as the Dependencies view's "Own epic" rows lay them out ({@link layoutRowAxis}: a bead's column is its
 * depth among the dependencies inside its epic), and every other bead wraps in a grid ROW_GRID_COLS wide after them
 * ({@link placeRowGrid}). Position no longer says a bead's state: its card does. A line to another epic gets no
 * points here; {@link routeCrossEdges} routes it over the packed boxes.
 */
export async function layoutEpicParts<E extends LayoutEdge>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[]): Promise<BeadLayout<E>> {
  const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
  const indexed = edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => epicOf.has(edge.from) && epicOf.has(edge.to));
  const inEpic = indexed.filter(({ edge }) => epicOf.get(edge.from) === epicOf.get(edge.to));
  const linked = new Set(indexed.flatMap(({ edge }) => [edge.from, edge.to]));
  const column = longestPath(inEpic.map(({ edge }) => edge));
  const rows = groups.map((grp) => ({ grp, list: beads.filter((b) => b.epic === grp.id) })).filter((r) => r.list.length > 0);

  const p = CLUSTER_PAD;
  const laid = await Promise.all(
    rows.map(async ({ grp, list }): Promise<ClusterLayout> => {
      const axis = await layoutRowAxis(
        list.filter((b) => linked.has(b.id)),
        inEpic.filter(({ edge }) => epicOf.get(edge.from) === grp.id),
        column,
      );
      const part = placeRowGrid(axis, list.filter((b) => !linked.has(b.id)));
      const w = Math.max(part.width, minGroupWidth(grp));
      return {
        width: w + 2 * p,
        height: part.height + 2 * p,
        groups: [{ id: grp.id, x: p, y: p, w, h: part.height }],
        nodes: part.nodes.map((n) => ({ ...n, x: n.x + p, y: n.y + p })),
        points: new Map([...part.points].map(([i, pts]) => [i, pts.map((q) => ({ x: q.x + p, y: q.y + p }))])),
      };
    }),
  );
  const packed = packRows(laid, BEADS_ASPECT_RATIO);
  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  const points: Pt[][] = [];
  laid.forEach((l, i) => {
    const { x: dx, y: dy } = packed.at[i];
    groupBoxes.push(...l.groups.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })));
    nodes.push(...l.nodes.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })));
    for (const [index, pts] of l.points) points[index] = pts.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  });
  return {
    width: laid.length > 0 ? packed.width : 2 * p,
    height: laid.length > 0 ? packed.height : 2 * p,
    groups: groupBoxes,
    nodes,
    edges: edges.map((e, i) => ({ ...e, points: points[i] ?? [] })),
  };
}

/** The lines between groups through the dependency router (bw-pter): `routes` is set when they were routed together,
 * `points` is each line's orthogonal polyline keyed by its index in the layout's `edges`. */
export interface CrossRoutes {
  edges: number[];
  graph: RouterGraph;
  routes?: DepRoutes;
  points: Map<number, Pt[]>;
}

/**
 * Routes every line between two groups with depRouter.ts over every placed bead (bw-pter), unbundled: such a line
 * may run in any direction between packed boxes, and is drawn whole only on hover or selection (as a stub at each
 * end at rest, bw-gkqm.4), so it keeps its own arrowhead rather than joining a stem. Routed together when the router
 * can do so without moving a card; otherwise each line alone, and a line with no clear route at all is a plain
 * three-run polyline from its blocker's right side to its dependent's left.
 */
export function routeCrossEdges(nodes: readonly Box[], edges: readonly LayoutEdge[], groupOf: (id: string) => string | undefined): CrossRoutes {
  const at = new Map(nodes.map((n) => [n.id, n]));
  const index = edges.flatMap((e, i) => (at.has(e.from) && at.has(e.to) && groupOf(e.from) !== groupOf(e.to) ? [i] : []));
  const graph: RouterGraph = {
    nodes: nodes.map((n) => ({ id: n.id, x: n.x + n.w / 2, y: n.y + n.h / 2 })),
    edges: index.map((i): [string, string] => [edges[i].from, edges[i].to]),
  };
  const options = { nodeWidth: BEAD_NODE_W, nodeHeight: BEAD_NODE_H, shared: false };
  const inPlace = (g: RouterGraph): DepRoutes | undefined => {
    try {
      const r = routeDependencies(g, options);
      return r.stretch === 1 ? r : undefined;
    } catch {
      return undefined;
    }
  };
  const points = new Map<number, Pt[]>();
  if (index.length === 0) return { edges: index, graph, points };
  const routes = inPlace(graph);
  index.forEach((i, k) => {
    const own = routes ?? inPlace({ nodes: graph.nodes, edges: [graph.edges[k]] });
    if (own) {
      points.set(i, own.routes[routes ? k : 0].points);
      return;
    }
    const [a, b] = [at.get(edges[i].from)!, at.get(edges[i].to)!];
    const [s, t] = [{ x: a.x + a.w, y: a.y + a.h / 2 }, { x: b.x - 1.5, y: b.y + b.h / 2 }];
    const mid = (s.x + t.x) / 2;
    points.set(i, [s, { x: mid, y: s.y }, { x: mid, y: t.y }, t]);
  });
  return { edges: index, graph, ...(routes ? { routes } : {}), points };
}

/** The Graph view's whole canvas (bw-pter): the layout, each group's in-group lines through the router exactly as
 * the Dependencies view routes them (routeEpicEdges), and the lines between groups (routeCrossEdges), whose
 * polylines replace their empty layout points. */
export interface GraphViewLayout<E extends LayoutEdge> extends BeadLayout<E> {
  routes: EpicRoutes[];
  cross: CrossRoutes;
}

export async function layoutGraphView<E extends LayoutEdge>(groups: readonly LayoutGroup[], beads: readonly LayoutBead[], edges: readonly E[]): Promise<GraphViewLayout<E>> {
  const l = await layoutEpicParts(groups, beads, edges);
  const epicOf = new Map(beads.map((b) => [b.id, b.epic]));
  const groupOf = (id: string): string | undefined => epicOf.get(id);
  const cross = routeCrossEdges(l.nodes, l.edges, groupOf);
  return {
    ...l,
    edges: l.edges.map((e, i) => {
      const points = cross.points.get(i);
      return points ? { ...e, points } : e;
    }),
    routes: routeEpicEdges(l.nodes, l.edges, groupOf),
    cross,
  };
}

/** Each node's depth along `edges`: 0 with no blocker in them, else one more than its deepest blocker's. */
function longestPath(edges: readonly LayoutEdge[]): Map<string, number> {
  const preds = new Map<string, string[]>();
  for (const e of edges) preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
  const depth = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0; // a cycle: bd refuses them, but never loop
    seen.add(id);
    const ps = preds.get(id) ?? [];
    const d = ps.length === 0 ? 0 : 1 + Math.max(...ps.map((q) => visit(q, seen)));
    depth.set(id, d);
    return d;
  };
  for (const e of edges) {
    visit(e.from, new Set());
    visit(e.to, new Set());
  }
  return depth;
}

/** One epic row's dependency axis in the row's own coordinates, its header and padding included; `colX` is each
 * column's left x, keyed by the column number the beads were pinned to. */
interface RowAxisLayout extends ClusterLayout {
  colX: Map<number, number>;
}

/** The beads on one row's dependency axis, laid out by ELK, each pinned to its column. */
async function layoutRowAxis<E extends LayoutEdge>(
  axis: readonly LayoutBead[],
  edges: readonly { edge: E; index: number }[],
  column: ReadonlyMap<string, number>,
): Promise<RowAxisLayout> {
  let [width, height] = [2 * GROUP_HEAD_X, GROUP_PAD_TOP + 10 * GRAPH_SCALE];
  const nodes: Box[] = [];
  const points = new Map<number, Pt[]>();
  const colX = new Map<number, number>();
  if (axis.length > 0) {
    const g = await new ELK().layout({
      id: 'row',
      layoutOptions: {
        ...BEAD_SPACING,
        ...GROUP_OPTIONS,
        'elk.layered.spacing.nodeNodeBetweenLayers': String(ROW_COLUMN_GAP),
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.partitioning.activate': 'true',
        // Without this ELK lays out each connected component on its own and packs them side by side,
        // and a partition then only holds inside its component (bw-uczr.17's finding).
        'elk.separateConnectedComponents': 'false',
      },
      children: axis.map((b) => ({ id: b.id, width: BEAD_NODE_W, height: BEAD_NODE_H, layoutOptions: { 'elk.partitioning.partition': String(column.get(b.id) ?? 0) } })),
      edges: edges.map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
    });
    [width, height] = [Math.round(g.width!), Math.round(g.height!)];
    for (const c of g.children ?? []) nodes.push({ id: c.id, x: Math.round(c.x!), y: Math.round(c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H });
    for (const e of g.edges ?? []) points.set(Number(e.id), sectionPoints(e));
    for (const n of nodes) {
      const c = column.get(n.id) ?? 0;
      colX.set(c, Math.min(colX.get(c) ?? Infinity, n.x));
    }
  }
  return { width, height, groups: [], nodes, points, colX };
}

/**
 * The shared axis (bw-uczr.19): each column's left x, the same in every row. ELK widens a row's column gap by
 * the line slots that row needs, so a column's x drifts from row to row (spike bw-uczr.17's finding); each
 * column here sits as far right as any row needs it, keeping every row's own gap before it at least.
 */
function sharedColumnLefts(rows: readonly RowAxisLayout[]): Map<number, number> {
  const lefts = new Map<number, number>();
  const columns = [...new Set(rows.flatMap((r) => [...r.colX.keys()]))].sort((a, b) => a - b);
  columns.forEach((c, k) => {
    let x = k === 0 ? GROUP_HEAD_X : lefts.get(columns[k - 1])! + BEAD_NODE_W + ROW_COLUMN_GAP;
    for (const r of rows) {
      const at = r.colX.get(c);
      if (at === undefined) continue;
      const before = [...r.colX.keys()].filter((p) => p < c);
      const p = before.length > 0 ? Math.max(...before) : undefined;
      x = Math.max(x, p === undefined ? at : lefts.get(p)! + at - r.colX.get(p)!);
    }
    lefts.set(c, x);
  });
  return lefts;
}

/** One row moved onto the shared axis by a monotone piecewise-linear map of x taking each of its columns'
 * [left, left + card width] to the shared one: orthogonal lines stay orthogonal, and nothing moves on y. */
function moveColumns(row: RowAxisLayout, lefts: ReadonlyMap<number, number>): RowAxisLayout {
  const knots: [number, number][] = [...row.colX.keys()]
    .sort((a, b) => a - b)
    .flatMap((c): [number, number][] => [
      [row.colX.get(c)!, lefts.get(c)!],
      [row.colX.get(c)! + BEAD_NODE_W, lefts.get(c)! + BEAD_NODE_W],
    ]);
  if (knots.length === 0) return row;
  const map = (x: number): number => {
    if (x <= knots[0][0]) return x + knots[0][1] - knots[0][0];
    for (let k = 1; k < knots.length; k++) {
      const [[x0, y0], [x1, y1]] = [knots[k - 1], knots[k]];
      if (x <= x1) return Math.round(x1 === x0 ? y1 : y0 + ((x - x0) * (y1 - y0)) / (x1 - x0));
    }
    const [xl, yl] = knots[knots.length - 1];
    return x + yl - xl;
  };
  return {
    ...row,
    width: map(row.width),
    nodes: row.nodes.map((n) => ({ ...n, x: map(n.x) })),
    points: new Map([...row.points].map(([i, pts]) => [i, pts.map((q) => ({ x: map(q.x), y: q.y }))])),
    colX: new Map([...row.colX.keys()].map((c) => [c, lefts.get(c)!])),
  };
}

/** One epic row complete: its axis, then the beads off it in a grid ROW_GRID_COLS wide after the last column. */
function placeRowGrid(row: RowAxisLayout, grid: readonly LayoutBead[]): ClusterLayout {
  let { width, height } = row;
  const nodes = [...row.nodes];
  if (grid.length > 0) {
    const x0 = row.nodes.length > 0 ? width - GROUP_HEAD_X + ROW_COLUMN_GAP : GROUP_HEAD_X;
    const rowGap = 8 * GRAPH_SCALE;
    grid.forEach((b, k) => {
      const [col, line] = [k % ROW_GRID_COLS, Math.floor(k / ROW_GRID_COLS)];
      nodes.push({ id: b.id, x: x0 + col * (BEAD_NODE_W + ROW_COLUMN_GAP), y: GROUP_PAD_TOP + line * (BEAD_NODE_H + rowGap), w: BEAD_NODE_W, h: BEAD_NODE_H });
    });
    const cols = Math.min(grid.length, ROW_GRID_COLS);
    const lines = Math.ceil(grid.length / ROW_GRID_COLS);
    width = x0 + cols * BEAD_NODE_W + (cols - 1) * ROW_COLUMN_GAP + GROUP_HEAD_X;
    height = Math.max(height, GROUP_PAD_TOP + lines * BEAD_NODE_H + (lines - 1) * rowGap + 10 * GRAPH_SCALE);
  }
  return { width, height, groups: [], nodes, points: row.points };
}

/**
 * The lines between two epic rows, orthogonal (spike bw-uczr.17's `routeCross`): out of the blocker's right
 * side into the column gap beside it, down (or up) that gap to the gap between rows, along it, down (or up) a
 * channel in the canvas margin beside the rows passed over, along the gap next to the waiting bead's row, and
 * into that bead's left side out of the column gap before it. A column gap holds no card, so a line never
 * crosses its own row's cards; each line takes its own lane in a gap between rows and in the margin. Every row
 * spans the canvas, so the margin is the only way past a row that is neither end's (bw-uczr.20): a channel
 * between two cards would still cross that row's box, which the full path drawn on hover must never do.
 */
function routeBetweenRows<E extends LayoutEdge>(
  cross: readonly { edge: E; index: number }[],
  rows: readonly Box[],
  rowOf: (id: string) => number | undefined,
  nodeAt: ReadonlyMap<string, Box>,
): Map<number, Pt[]> {
  const out = new Map<number, Pt[]>();
  const lanes = new Map<number, number>();
  const laneY = (gapBelowRow: number): number => {
    const k = lanes.get(gapBelowRow) ?? 0;
    lanes.set(gapBelowRow, k + 1);
    const r = rows[gapBelowRow];
    return r.y + r.h + 4 * GRAPH_SCALE + ((k * 4) % (ROW_GAP - 8 * GRAPH_SCALE));
  };
  // The canvas margin either side of the rows (CLUSTER_PAD wide), nearer side first: one lane per line, wrapping.
  const margins = { left: 0, right: 0 };
  const [rowLeft, rowRight] = [rows[0].x, rows[0].x + rows[0].w];
  const marginX = (from: number, to: number): number => {
    const side = (from + to) / 2 - rowLeft <= rowRight - (from + to) / 2 ? 'left' : 'right';
    const k = margins[side]++;
    const inset = 4 * GRAPH_SCALE + ((k * 4) % (CLUSTER_PAD - 6 * GRAPH_SCALE));
    return side === 'left' ? rowLeft - inset : rowRight + inset;
  };
  for (const { edge, index } of cross) {
    const [a, b] = [nodeAt.get(edge.from), nodeAt.get(edge.to)];
    const [ra, rb] = [rowOf(edge.from), rowOf(edge.to)];
    if (!a || !b || ra === undefined || rb === undefined) continue;
    const [sx, tx] = [a.x + a.w + 6 * GRAPH_SCALE, b.x - 6 * GRAPH_SCALE];
    const [sy, ty] = [a.y + a.h / 2, b.y + b.h / 2];
    const down = rb > ra;
    const adjacent = Math.abs(rb - ra) === 1;
    const y1 = laneY(down ? ra : ra - 1);
    const y2 = adjacent ? y1 : laneY(down ? rb - 1 : rb);
    const start = [{ x: a.x + a.w, y: sy }, { x: sx, y: sy }, { x: sx, y: y1 }];
    const end = [{ x: tx, y: y2 }, { x: tx, y: ty }, { x: b.x, y: ty }];
    const xc = adjacent ? undefined : marginX(sx, tx);
    const pts = xc === undefined ? [...start, ...end] : [...start, { x: xc, y: y1 }, { x: xc, y: y2 }, ...end];
    out.set(index, pts.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })));
  }
  return out;
}

/** One cluster laid out in its own coordinates, its margin included; `points` is keyed by the edge's index in
 * layoutBeads' `edges`. */
interface ClusterLayout {
  width: number;
  height: number;
  groups: Box[];
  nodes: Box[];
  points: Map<number, Pt[]>;
}

/** A group with no edge to any other group, as a flat graph: ELK packs its unconnected beads (and chains)
 * into rows toward BEADS_ASPECT_RATIO, which it will not do for a group nested under INCLUDE_CHILDREN. */
async function layoutLoneGroup<E extends LayoutEdge>(grp: LayoutGroup, list: readonly LayoutBead[], edges: readonly { edge: E; index: number }[]): Promise<ClusterLayout> {
  const g = await new ELK().layout({
    id: `g:${grp.id}`,
    layoutOptions: {
      ...BEAD_SPACING,
      ...GROUP_OPTIONS,
      'elk.separateConnectedComponents': 'true',
      'elk.aspectRatio': String(BEADS_ASPECT_RATIO),
      // Two packed components side by side keep the 42.5px the router wants between any two level cards
      // (bw-trds.3, depRouter.ts's stretch), so it never widens the group.
      'elk.spacing.componentComponent': s(22),
    },
    children: beadNodes(list),
    edges: edges.map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
  });
  const p = CLUSTER_PAD;
  // The group is ELK's root graph here, which a minimum node size does not reach: widen the box to its header
  // after layout instead. The beads keep their places from the left edge.
  const w = Math.max(Math.round(g.width!), minGroupWidth(grp));
  return {
    width: w + 2 * p,
    height: Math.round(g.height! + 2 * p),
    groups: [{ id: grp.id, x: p, y: p, w, h: Math.round(g.height!) }],
    nodes: (g.children ?? []).map((c) => ({ id: c.id, x: Math.round(p + c.x!), y: Math.round(p + c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H })),
    points: new Map((g.edges ?? []).map((e) => [Number(e.id), sectionPoints(e, p, p)])),
  };
}

/** Two or more groups joined by cross-group edges, laid out together with INCLUDE_CHILDREN. */
async function layoutCluster<E extends LayoutEdge>(
  clusterGroups: readonly LayoutGroup[],
  own: ReadonlyMap<string, LayoutBead[]>,
  edges: readonly { edge: E; index: number }[],
): Promise<ClusterLayout> {
  const g = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      ...BEAD_SPACING,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': s(22),
      // The gutter between groups holds a cross-epic stub's far-end label (depGraphEdges.ts's
      // stubLabelPlacement, bw-uczr.13): wide enough for a ~10-character id at the 12px meta font.
      'elk.layered.spacing.nodeNodeBetweenLayers': s(80),
      'elk.padding': `[top=${CLUSTER_PAD},left=${CLUSTER_PAD},bottom=${CLUSTER_PAD},right=${CLUSTER_PAD}]`,
    },
    children: clusterGroups.map((grp) => ({
      id: `g:${grp.id}`,
      layoutOptions: {
        ...GROUP_OPTIONS,
        ...(grp.headWidth !== undefined ? { 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': `(${minGroupWidth(grp)}, 0)` } : {}),
      },
      children: beadNodes(own.get(grp.id)!),
    })),
    edges: edges.map(({ edge, index }) => ({ id: String(index), sources: [edge.from], targets: [edge.to] })),
  });

  const groupAt = new Map<string, { x: number; y: number }>();
  const groupBoxes: Box[] = [];
  const nodes: Box[] = [];
  for (const grp of g.children ?? []) {
    groupBoxes.push({ id: grp.id.slice(2), x: Math.round(grp.x!), y: Math.round(grp.y!), w: Math.round(grp.width!), h: Math.round(grp.height!) });
    for (const c of grp.children ?? []) {
      groupAt.set(c.id, { x: grp.x!, y: grp.y! });
      nodes.push({ id: c.id, x: Math.round(grp.x! + c.x!), y: Math.round(grp.y! + c.y!), w: BEAD_NODE_W, h: BEAD_NODE_H });
    }
  }

  const byId = new Map<string, E>(edges.map(({ edge, index }) => [String(index), edge]));
  const placed = new Map<number, Pt[]>();
  // ELK reports an edge's points relative to the lowest common ancestor of its two ends, wherever the edge
  // was declared: an edge whose two ends share one group is relative to that group's box; one that crosses
  // groups is relative to the root, already absolute.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (node: any, dx: number, dy: number) => {
    for (const e of node.edges ?? []) {
      const edge = byId.get(e.id)!;
      const [ga, gb] = [groupAt.get(edge.from), groupAt.get(edge.to)];
      const inOneGroup = ga !== undefined && gb !== undefined && ga.x === gb.x && ga.y === gb.y;
      placed.set(Number(e.id), sectionPoints(e, dx + (inOneGroup ? ga!.x : 0), dy + (inOneGroup ? ga!.y : 0)));
    }
    for (const child of node.children ?? []) if (String(child.id).startsWith('g:')) collect(child, dx + child.x, dy + child.y);
  };
  collect(g, 0, 0);

  return { width: Math.round(g.width!), height: Math.round(g.height!), groups: groupBoxes, nodes, points: placed };
}

/** One group's lines inside it, through the dependency router (bw-trds.3): the router's edge `k` is the layout's
 * `edges[edges[k]]`, so a drawn path's `members` map back to the layout's own edges. */
export interface EpicRoutes {
  group: string;
  edges: number[];
  routes: DepRoutes;
}

/**
 * Routes each group's in-group lines with depRouter.ts over the placed beads (bw-trds.3): shared stems, junctions
 * and one arrowhead per destination. A cross-group line is left out -- it keeps its stub and its route from the
 * layout until spike bw-trds.7 decides whether the router takes those over too. The router may widen a graph so
 * a fan-in's stem fits; the view draws the cards where the layout put them, so a group the router would widen is
 * routed again without bundling, and left out (drawn from its layout points) if even that would move a card.
 */
export function routeEpicEdges(nodes: readonly Box[], edges: readonly LayoutEdge[], groupOf: (id: string) => string | undefined): EpicRoutes[] {
  const inGroup = new Map<string, number[]>();
  edges.forEach((e, i) => {
    const group = groupOf(e.from);
    if (group === undefined || group !== groupOf(e.to)) return;
    inGroup.set(group, [...(inGroup.get(group) ?? []), i]);
  });
  const out: EpicRoutes[] = [];
  for (const [group, index] of inGroup) {
    const graph: RouterGraph = {
      nodes: nodes.filter((n) => groupOf(n.id) === group).map((n) => ({ id: n.id, x: n.x + n.w / 2, y: n.y + n.h / 2 })),
      edges: index.map((i): [string, string] => [edges[i].from, edges[i].to]),
    };
    const routes = routeInPlace(graph);
    if (routes) out.push({ group, edges: index, routes });
  }
  return out;
}

function routeInPlace(graph: RouterGraph): DepRoutes | undefined {
  for (const shared of [true, false]) {
    try {
      const routes = routeDependencies(graph, { nodeWidth: BEAD_NODE_W, nodeHeight: BEAD_NODE_H, shared });
      if (routes.stretch === 1) return routes;
    } catch {
      // No clear route for some line: try unbundled, then leave the group to its layout points.
    }
  }
  return undefined;
}

/** Left-to-right rows, top-aligned, in the given order, wrapping before an item that would pass `rowWidth`. */
function shelve(sizes: readonly { width: number; height: number }[], rowWidth: number): { width: number; height: number; at: Pt[] } {
  let [x, y, rowH, width] = [0, 0, 0, 0];
  const at: Pt[] = [];
  for (const sz of sizes) {
    if (x > 0 && x + sz.width > rowWidth) [x, y, rowH] = [0, y + rowH, 0];
    at.push({ x, y });
    x += sz.width;
    rowH = Math.max(rowH, sz.height);
    width = Math.max(width, x);
  }
  return { width, height: y + rowH, at };
}

/**
 * The narrowest row packing at least `ratio` wide for its height, or, if no row width reaches it (one
 * cluster alone taller than that), the widest-for-its-height one. A packing only changes where a row breaks,
 * so the candidate row widths are the sums of every contiguous run of items.
 */
function packRows(sizes: readonly { width: number; height: number }[], ratio: number): { width: number; height: number; at: Pt[] } {
  const widest = Math.max(0, ...sizes.map((sz) => sz.width));
  const candidates = new Set<number>();
  for (let i = 0; i < sizes.length; i++) {
    let run = 0;
    for (let j = i; j < sizes.length; j++) {
      run += sizes[j].width;
      if (run >= widest) candidates.add(run);
    }
  }
  let best = shelve(sizes, Infinity);
  for (const w of [...candidates].sort((a, b) => a - b)) {
    const p = shelve(sizes, w);
    if (p.width / p.height >= ratio) return p;
    if (p.width / p.height > best.width / best.height) best = p;
  }
  return best;
}
