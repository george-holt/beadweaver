/**
 * The bead graph, a skill tree per epic (docs/design/dispatch-views.md §9), as plain data plus a pure
 * layout. Tiers are the model's own `tier` (§4.3), so the graph cannot disagree with the bar or the
 * queue about what is blocked. No `vscode` import and no DOM: the page draws what this returns and
 * derives nothing, and the layout takes the measured width as an argument.
 */

import { DispatchItem, DispatchModel, DispatchState } from '../dispatch/model/dispatch';

export const TILE_W = 132;
export const TILE_H = 84;
export const TILE_GAP = 16;
const LABEL_H = 22;
const TIER_GAP = 48;
/** Tiles shown per page in a No-epic group: the largest real store has 101 of them (§12). */
export const NO_EPIC_PAGE = 24;

export type GraphTierNumber = 0 | 1 | 2 | 3;
const TIER_LABEL: Record<GraphTierNumber, string> = { 3: 'BLOCKED 2+', 2: 'BLOCKED 1', 1: 'READY', 0: 'IN FLIGHT' };
/** Top to bottom: what waits on the most is drawn highest, what is being worked drawn lowest. */
const TIER_ORDER: readonly GraphTierNumber[] = [3, 2, 1, 0];
/** The order a No-epic group lists its tiles in: the ready frontier first. */
const GROUP_TIER_ORDER: readonly number[] = [1, 0, 2, 3];
const TYPE_ORDER = ['task', 'bug', 'feature', 'chore', 'spike'];

export interface GraphTile {
  id: string;
  title: string;
  state: DispatchState;
  tier: GraphTierNumber;
  /** State by word as well as colour: the tile's caption. */
  label: string;
  /** 1-based position in the queue; set only for an eligible bead. */
  rank?: number;
  /** Open beads this one directly waits on. Drawn only when above zero. */
  badge: number;
  stale: boolean;
  /** Set on a blocker that lives outside the scope: the epic it belongs to ("No epic" for none). */
  outside?: string;
  /** One of the selected bead's transitive unfinished blockers. */
  onPath: boolean;
  /** One of the selected bead's transitive open dependents: what selecting it opens up. */
  onDownstream: boolean;
  /** Part of the epic's critical path (the longest chain of unfinished blocks edges). */
  onCriticalPath: boolean;
  selected: boolean;
}

export interface GraphTier {
  tier: GraphTierNumber;
  label: string;
  tiles: GraphTile[];
  /** On the in-flight tier of an epic: how many of its beads are closed (the done summary tile). */
  done?: number;
}

export interface GraphEdge {
  /** The blocker. */
  from: string;
  /** The bead waiting on it. */
  to: string;
  /** The two beads belong to different epics: drawn dashed. */
  cross: boolean;
  /** Part of the selected bead's unblock path. */
  onPath: boolean;
  /** Part of the selected bead's downstream chain. */
  onDownstream: boolean;
  /** Part of the epic's critical path. */
  onCriticalPath: boolean;
}

export interface NoEpicGroup {
  type: string;
  tiles: GraphTile[];
}

export interface GraphView {
  /** The focused epic, the graph's capstone; unset for the No-epic scope. */
  epic?: { id: string; title: string; capstone: string; done: number; open: number };
  /** An epic's tiers; empty for the No-epic scope. */
  tiers: GraphTier[];
  edges: GraphEdge[];
  /** The No-epic scope's beads by type; empty for an epic. */
  groups: NoEpicGroup[];
  /** Ids of the selected bead's transitive unfinished blockers. */
  path: string[];
  /** Ids of the selected bead's transitive open dependents (what it opens up). */
  downstream: string[];
  /** The epic's critical path: the longest chain of unfinished blocks edges, in order. Empty outside an epic scope. */
  criticalPath: string[];
}

/** Everything that must finish before `id` can start, transitively; closed beads are not in `items`. A cycle never lists the bead itself. */
function pathOf(id: string | undefined, items: ReadonlyMap<string, DispatchItem>): string[] {
  const start = id === undefined ? undefined : items.get(id);
  if (!start) {
    return [];
  }
  const seen = new Set<string>([start.id]);
  const stack = [...start.unmet];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (!seen.has(next)) {
      seen.add(next);
      stack.push(...(items.get(next)?.unmet ?? []));
    }
  }
  seen.delete(start.id);
  return [...seen].sort();
}

/** Everything that transitively waits on `id`, directly or indirectly, among open beads. Reverse of {@link pathOf}. */
function downstreamOf(id: string | undefined, items: ReadonlyMap<string, DispatchItem>): string[] {
  const start = id === undefined ? undefined : items.get(id);
  if (!start) {
    return [];
  }
  const dependents = new Map<string, string[]>();
  for (const i of items.values()) {
    for (const u of i.unmet) {
      const arr = dependents.get(u);
      if (arr) {
        arr.push(i.id);
      } else {
        dependents.set(u, [i.id]);
      }
    }
  }
  const seen = new Set<string>([start.id]);
  const stack = [...(dependents.get(start.id) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (!seen.has(next)) {
      seen.add(next);
      stack.push(...(dependents.get(next) ?? []));
    }
  }
  seen.delete(start.id);
  return [...seen].sort();
}

/**
 * The longest chain of `edges` among `nodeIds`, as an ordered list of ids. Deterministic on ties: among
 * equally long chains, the one with the lexicographically smallest id at the first point of difference wins
 * (`edges` is assumed sorted by `from` then `to`, and `nodeIds` is sorted before scanning). Cycle-safe: an
 * edge back into a node already on the current path is never taken, so the walk cannot loop and never
 * repeats an id. Real epics are small (§13: the largest is 18 beads), so this does not memoize.
 */
function longestChain(edges: readonly GraphEdge[], nodeIds: readonly string[]): string[] {
  const byFrom = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    const arr = byFrom.get(e.from);
    if (arr) {
      arr.push(e);
    } else {
      byFrom.set(e.from, [e]);
    }
  }
  const longestFrom = (id: string, visiting: ReadonlySet<string>): string[] => {
    const inPath = new Set(visiting).add(id);
    let best: string[] = [id];
    for (const e of byFrom.get(id) ?? []) {
      if (inPath.has(e.to)) {
        continue;
      }
      const sub = longestFrom(e.to, inPath);
      if (sub.length + 1 > best.length) {
        best = [id, ...sub];
      }
    }
    return best;
  };

  let best: string[] = [];
  for (const id of [...nodeIds].sort()) {
    const chain = longestFrom(id, new Set());
    if (chain.length > best.length) {
      best = chain;
    }
  }
  return best;
}

function captionOf(i: DispatchItem): string {
  switch (i.state) {
    case 'ready':
      return 'ELIGIBLE';
    case 'in-session':
      return '● IN SESSION';
    case 'session-lost':
      return '◌ SESSION LOST';
    case 'needs-input':
      return '◌ NEEDS INPUT';
    case 'failed':
      return '◌ FAILED';
    case 'awaiting-merge':
      return '◌ AWAITING MERGE';
    case 'yours':
      return '◌ YOURS';
    case 'outside':
      return '◌ NOT DISPATCHED';
    case 'queued':
      return '● QUEUED';
    case 'retrying':
      return '● RETRYING';
    case 'merging':
      return '● MERGING';
    case 'cleanup-pending':
      return '◌ CLEANUP PENDING';
    case 'gated':
      return i.firstFailedGate === 'label' ? (i.gateLabels[0] ?? 'gate label').toUpperCase().replace(/[-_]/g, ' ') : 'NO CRITERIA';
    case 'waiting':
      return 'BLOCKED';
    case 'draft':
      return 'DRAFT';
    case 'deferred':
      return 'DEFERRED';
  }
}

export function buildGraphView(model: DispatchModel, epicId: string | undefined, selectedId: string | undefined): GraphView {
  const items = new Map(model.items.map((i) => [i.id, i]));
  const rankOf = new Map(model.queue.map((id, n) => [id, n + 1]));
  const epicTitle = new Map(model.epics.map((e) => [e.id, e.title]));
  const path = pathOf(selectedId, items);
  const onPath = new Set(path);
  const downstream = downstreamOf(selectedId, items);
  const onDownstream = new Set(downstream);
  let onCriticalPath = new Set<string>();

  const tile = (i: DispatchItem, outside?: string): GraphTile => {
    const rank = rankOf.get(i.id);
    return {
      id: i.id,
      title: i.title,
      state: i.state,
      tier: i.tier as GraphTierNumber,
      label: outside !== undefined ? `OUTSIDE · ${outside.toUpperCase()}` : rank !== undefined && i.state === 'ready' ? `ELIGIBLE · #${rank}` : captionOf(i),
      rank: i.state === 'ready' ? rank : undefined,
      badge: i.unmet.length,
      stale: i.stale,
      outside,
      onPath: onPath.has(i.id),
      onDownstream: onDownstream.has(i.id),
      onCriticalPath: onCriticalPath.has(i.id),
      selected: i.id === selectedId,
    };
  };

  if (epicId === undefined) {
    const lone = model.items.filter((i) => i.epicId === undefined);
    const types = [...new Set(lone.map((i) => i.issueType))].sort(
      (a, b) => (TYPE_ORDER.indexOf(a) + 1 || 99) - (TYPE_ORDER.indexOf(b) + 1 || 99) || (a < b ? -1 : 1),
    );
    const groups = types.map((type): NoEpicGroup => ({
      type,
      tiles: lone
        .filter((i) => i.issueType === type)
        .sort((a, b) => GROUP_TIER_ORDER.indexOf(a.tier) - GROUP_TIER_ORDER.indexOf(b.tier) || (a.id < b.id ? -1 : 1))
        .map((i) => tile(i)),
    }));
    return { tiers: [], edges: [], groups, path, downstream, criticalPath: [] };
  }

  const own = model.items.filter((i) => i.epicId === epicId);
  const shown = new Set(own.map((i) => i.id));
  // Blockers from outside the epic are drawn so a cross-epic wait is visible: the epic's direct ones, and the selected bead's whole path.
  const outsiders = new Set<string>();
  for (const i of own) {
    i.unmet.forEach((id) => outsiders.add(id));
  }
  path.forEach((id) => outsiders.add(id));
  const extra = [...outsiders].filter((id) => !shown.has(id) && items.has(id)).sort();
  extra.forEach((id) => shown.add(id));

  const edges: GraphEdge[] = [];
  for (const id of [...shown].sort()) {
    const to = items.get(id)!;
    for (const from of [...to.unmet].sort()) {
      if (shown.has(from)) {
        edges.push({
          from,
          to: id,
          cross: items.get(from)!.epicId !== to.epicId,
          onPath: onPath.has(from) && (onPath.has(id) || id === selectedId),
          onDownstream: (from === selectedId || onDownstream.has(from)) && onDownstream.has(id),
          onCriticalPath: false,
        });
      }
    }
  }
  edges.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));

  const criticalPath = longestChain(edges, [...shown]);
  onCriticalPath = new Set(criticalPath);
  const criticalEdges = new Set(criticalPath.slice(0, -1).map((id, n) => `${id}>${criticalPath[n + 1]}`));
  edges.forEach((e) => {
    e.onCriticalPath = criticalEdges.has(`${e.from}>${e.to}`);
  });

  const epic = model.epics.find((e) => e.id === epicId);
  const tiles = [
    ...own.map((i) => tile(i)),
    ...extra.map((id) => tile(items.get(id)!, items.get(id)!.epicId !== undefined ? epicTitle.get(items.get(id)!.epicId!) ?? items.get(id)!.epicId! : 'No epic')),
  ];
  const tiers = TIER_ORDER.map((tier): GraphTier => ({
    tier,
    label: TIER_LABEL[tier],
    tiles: tiles.filter((t) => t.tier === tier).sort((a, b) => Number(!!a.outside) - Number(!!b.outside) || (a.rank ?? Infinity) - (b.rank ?? Infinity) || (a.id < b.id ? -1 : 1)),
    done: tier === 0 && epic && epic.done > 0 ? epic.done : undefined,
  })).filter((t) => t.tiles.length > 0 || t.done !== undefined);

  return {
    epic: epic && { id: epic.id, title: epic.title, capstone: epic.capstone, done: epic.done, open: epic.open },
    tiers,
    edges,
    groups: [],
    path,
    downstream,
    criticalPath,
  };
}

/** The tiles a No-epic group shows after `pages` pages: the first pages, plus the selected bead and its unblock path wherever they are. */
export function visibleTiles(group: NoEpicGroup, pages: number): GraphTile[] {
  const limit = Math.max(1, pages) * NO_EPIC_PAGE;
  return group.tiles.filter((t, n) => n < limit || t.selected || t.onPath);
}

export interface PlacedTile {
  x: number;
  y: number;
}

export interface PlacedEdge extends GraphEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface GraphLayout {
  width: number;
  height: number;
  tiers: Array<{ tier: GraphTierNumber; label: string; y: number }>;
  tiles: Map<string, PlacedTile>;
  /** Where the done summary tile sits. */
  done?: PlacedTile;
  edges: PlacedEdge[];
}

/**
 * Tier rows from the top, each wrapped to as many tiles as fit `width` (at least one). An edge runs
 * from the top of the blocker, which is lower on the page, to the bottom of the bead it blocks.
 */
export function layoutGraph(view: GraphView, width: number): GraphLayout {
  const perRow = Math.max(1, Math.floor((width + TILE_GAP) / (TILE_W + TILE_GAP)));
  const tiles = new Map<string, PlacedTile>();
  const tiers: GraphLayout['tiers'] = [];
  let done: PlacedTile | undefined;
  let y = 0;
  for (const tier of view.tiers) {
    tiers.push({ tier: tier.tier, label: tier.label, y });
    const top = y + LABEL_H;
    const slots = tier.tiles.length + (tier.done !== undefined ? 1 : 0);
    const place = (n: number): PlacedTile => ({ x: (n % perRow) * (TILE_W + TILE_GAP), y: top + Math.floor(n / perRow) * (TILE_H + TILE_GAP) });
    tier.tiles.forEach((t, n) => tiles.set(t.id, place(n)));
    if (tier.done !== undefined) {
      done = place(tier.tiles.length);
    }
    y = top + Math.ceil(Math.max(slots, 1) / perRow) * (TILE_H + TILE_GAP) - TILE_GAP + TIER_GAP;
  }
  const edges = view.edges.flatMap((e): PlacedEdge[] => {
    const from = tiles.get(e.from);
    const to = tiles.get(e.to);
    return from && to ? [{ ...e, x1: from.x + TILE_W / 2, y1: from.y, x2: to.x + TILE_W / 2, y2: to.y + TILE_H }] : [];
  });
  return {
    width: perRow * (TILE_W + TILE_GAP) - TILE_GAP,
    height: Math.max(0, y - TIER_GAP),
    tiers,
    tiles,
    done,
    edges,
  };
}
