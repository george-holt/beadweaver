/**
 * A pure ELK layout adapter for the dependency views (bw-pwtv's option A.1, docs/design/dependency-graph.md).
 * elkjs (1.6 MB minified) runs in the webview only, bundled as its own lazy chunk by esbuild.js -- never in
 * dist/extension.js (bw-uczr.2). layoutEpics lays out one box per group and the lines between them; layoutBeads
 * lays out one container box per group, the beads inside it, and the lines between beads, including across
 * groups. With `elk.hierarchyHandling: INCLUDE_CHILDREN`, ELK reports an edge's points relative to the lowest
 * common ancestor of its two ends, even when the edge is declared at the root: scripts/spike/elk-layout/README.md
 * found 50 of 60 lines misplaced without correcting for this, so both functions translate points back to the
 * root's coordinate space before returning them.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import { CARD_H, CARD_W, GRAPH_SCALE } from './dispatchGraphModel';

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

/**
 * One container box per group that owns at least one bead, the beads inside it (fixed BEAD_NODE_W x
 * BEAD_NODE_H), and `edges` routed between beads, including across groups.
 */
export async function layoutBeads<E extends LayoutEdge>(
  groups: readonly LayoutGroup[],
  beads: readonly LayoutBead[],
  edges: readonly E[],
): Promise<BeadLayout<E>> {
  const elk = new ELK();
  const own = new Map<string, LayoutBead[]>();
  for (const b of beads) {
    const list = own.get(b.epic);
    if (list) list.push(b);
    else own.set(b.epic, [b]);
  }
  const nonEmpty = groups.filter((grp) => (own.get(grp.id) ?? []).length > 0);
  // The beads are the Graph view's cards, so every spacing around them is at that view's GRAPH_SCALE too (bw-hgdz).
  const s = (n: number): string => String(n * GRAPH_SCALE);
  const g = await elk.layout({
    id: 'root',
    layoutOptions: {
      ...LAYERED,
      'elk.spacing.edgeNode': s(10),
      'elk.spacing.edgeEdge': s(6),
      'elk.layered.spacing.edgeEdgeBetweenLayers': s(6),
      'elk.layered.spacing.edgeNodeBetweenLayers': s(10),
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': s(22),
      // The gutter between groups holds a cross-epic stub's far-end label (depGraphEdges.ts's
      // stubLabelPlacement, bw-uczr.13): wide enough for a ~10-character id at the 12px meta font.
      'elk.layered.spacing.nodeNodeBetweenLayers': s(80),
      'elk.padding': `[top=${s(16)},left=${s(16)},bottom=${s(16)},right=${s(16)}]`,
    },
    children: nonEmpty.map((grp) => ({
      id: `g:${grp.id}`,
      layoutOptions: {
        'elk.padding': `[top=${s(34)},left=${s(10)},bottom=${s(10)},right=${s(10)}]`,
        'elk.spacing.nodeNode': s(8),
        'elk.layered.spacing.nodeNodeBetweenLayers': s(26),
      },
      children: (own.get(grp.id) ?? []).map((b) => ({ id: b.id, width: BEAD_NODE_W, height: BEAD_NODE_H })),
    })),
    edges: edges.map((e, i) => ({ id: String(i), sources: [e.from], targets: [e.to] })),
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

  const byId = new Map<string, E>(edges.map((e, i) => [String(i), e]));
  const placed = new Map<string, Pt[]>();
  // ELK reports an edge's points relative to the lowest common ancestor of its two ends, wherever the edge
  // was declared: an edge whose two ends share one group is relative to that group's box; one that crosses
  // groups is relative to the root, already absolute.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (node: any, dx: number, dy: number) => {
    for (const e of node.edges ?? []) {
      const edge = byId.get(e.id)!;
      const [ga, gb] = [groupAt.get(edge.from), groupAt.get(edge.to)];
      const inOneGroup = ga !== undefined && gb !== undefined && ga.x === gb.x && ga.y === gb.y;
      placed.set(e.id, sectionPoints(e, dx + (inOneGroup ? ga!.x : 0), dy + (inOneGroup ? ga!.y : 0)));
    }
    for (const child of node.children ?? []) if (String(child.id).startsWith('g:')) collect(child, dx + child.x, dy + child.y);
  };
  collect(g, 0, 0);

  return {
    width: Math.round(g.width!),
    height: Math.round(g.height!),
    groups: groupBoxes,
    nodes,
    edges: edges.map((e, i) => ({ ...e, points: placed.get(String(i))! })),
  };
}
