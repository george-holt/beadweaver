import { Issue } from '../backend/types';
import {
  LABEL_DRAFT,
  LABEL_FAILED,
  LABEL_HUMAN,
  LABEL_NEEDS_INPUT,
  LABEL_NEEDS_MERGE,
  LABEL_RUNNING,
  META_FOOTPRINT,
} from '../dispatch/conventions';
import { footprintsOverlap, parseFootprint } from '../dispatch/footprint';

/** The lifecycle states of docs/design/conventions.md#lifecycle, plus `blocked` (open, waiting on an open bead). */
export type GraphState =
  | 'draft'
  | 'blocked'
  | 'eligible'
  | 'running'
  | 'needs-input'
  | 'failed'
  | 'needs-merge'
  | 'human';

export interface GraphNode {
  id: string;
  title: string;
  state: GraphState;
  /** Column: length of the longest chain of open blockers above this bead. */
  layer: number;
  /** Ids of open beads whose footprint overlaps this one's. */
  conflicts: string[];
}

export interface GraphEdge {
  /** The blocker. */
  from: string;
  /** The bead waiting on it. */
  to: string;
}

export interface FootprintConflict {
  a: string;
  b: string;
  /** The first overlapping glob pair, one from each bead. */
  globs: [string, string];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  conflicts: FootprintConflict[];
}

const BLOCKS = 'blocks';

const LABEL_STATE: [string, GraphState][] = [
  [LABEL_DRAFT, 'draft'],
  [LABEL_RUNNING, 'running'],
  [LABEL_NEEDS_INPUT, 'needs-input'],
  [LABEL_FAILED, 'failed'],
  [LABEL_NEEDS_MERGE, 'needs-merge'],
  [LABEL_HUMAN, 'human'],
];

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The cockpit graph: open (not closed) beads, `blocks` edges between them, each bead's dispatch
 * state, and every pair of open beads whose footprints overlap. Pure.
 *
 * Footprint conflicts are reported between all open beads, not only held ones: two ready beads
 * that overlap are a conflict the dispatcher will refuse once the first launches
 * (docs/design/conventions.md#eligibility, rule 3).
 */
export function buildGraph(all: readonly Issue[]): Graph {
  const open = all.filter((b) => b.status !== 'closed').sort(byId);
  const openIds = new Set(open.map((b) => b.id));

  const blockers = new Map<string, string[]>();
  const edges: GraphEdge[] = [];
  for (const b of open) {
    const mine = [...new Set(b.dependencies.filter((d) => d.type === BLOCKS && openIds.has(d.dependsOnId)).map((d) => d.dependsOnId))].sort();
    blockers.set(b.id, mine);
    for (const from of mine) {
      edges.push({ from, to: b.id });
    }
  }
  edges.sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : x.to < y.to ? -1 : x.to > y.to ? 1 : 0));

  // Longest-chain depth; a bead reached again while still being computed is a cycle and adds nothing.
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const layerOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) {
      return known;
    }
    if (visiting.has(id)) {
      return -1;
    }
    visiting.add(id);
    const layer = Math.max(-1, ...(blockers.get(id) ?? []).map(layerOf)) + 1;
    visiting.delete(id);
    depth.set(id, layer);
    return layer;
  };

  const footprints = new Map<string, string[]>();
  for (const b of open) {
    const fp = parseFootprint(b.metadata?.[META_FOOTPRINT]);
    if (fp.ok) {
      footprints.set(b.id, fp.globs);
    }
  }
  const conflicts: FootprintConflict[] = [];
  const withFootprint = open.filter((b) => footprints.has(b.id));
  for (let i = 0; i < withFootprint.length; i++) {
    for (let j = i + 1; j < withFootprint.length; j++) {
      const pair = footprintsOverlap(footprints.get(withFootprint[i].id)!, footprints.get(withFootprint[j].id)!);
      if (pair) {
        conflicts.push({ a: withFootprint[i].id, b: withFootprint[j].id, globs: pair });
      }
    }
  }

  const nodes: GraphNode[] = open.map((b) => ({
    id: b.id,
    title: b.title,
    state: stateOf(b, (blockers.get(b.id) ?? []).length > 0),
    layer: layerOf(b.id),
    conflicts: conflicts.flatMap((c) => (c.a === b.id ? [c.b] : c.b === b.id ? [c.a] : [])).sort(),
  }));
  return { nodes, edges, conflicts };
}

function stateOf(b: Issue, waiting: boolean): GraphState {
  for (const [label, state] of LABEL_STATE) {
    if (b.labels?.includes(label)) {
      return state;
    }
  }
  return waiting ? 'blocked' : 'eligible';
}
