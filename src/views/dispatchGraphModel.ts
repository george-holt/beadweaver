/**
 * The bead graph, a skill tree per epic (docs/design/dispatch-views.md §9), as plain data plus a pure
 * layout. Tiers are the model's own `tier` (§4.3), so the graph cannot disagree with the bar or the
 * queue about what is blocked. No `vscode` import and no DOM: the page draws what this returns and
 * derives nothing, and the layout takes the measured width as an argument.
 */

import { Attention, ClosedItem, DispatchItem, DispatchModel, DispatchState, Group } from '../dispatch/model/dispatch';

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
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A done tile (closed work item) carries no dispatch state; `'closed'` is its own tile state. */
export type GraphTileState = DispatchState | 'closed';

export interface GraphTile {
  id: string;
  title: string;
  state: GraphTileState;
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
  /** The same closed beads as `done`, as real tiles: drawn instead of the summary tile when Show done is on. */
  doneTiles?: GraphTile[];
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
      return '◌ QUEUED';
    case 'retrying':
      return '● RETRYING';
    case 'verifying':
      return '● VERIFYING';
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

  /** A closed work item as a done tile: never on the unblock path, whatever is selected. */
  const closedTile = (c: ClosedItem): GraphTile => ({
    id: c.id,
    title: c.title,
    state: 'closed',
    tier: 0,
    label: 'DONE',
    badge: 0,
    stale: false,
    onPath: false,
    onDownstream: false,
    onCriticalPath: false,
    selected: c.id === selectedId,
  });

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
  const closedOwn = model.closedItems.filter((c) => c.epicId === epicId).sort(byId);
  const closedIds = new Set(closedOwn.map((c) => c.id));
  const tiers = TIER_ORDER.map((tier): GraphTier => ({
    tier,
    label: TIER_LABEL[tier],
    tiles: tiles.filter((t) => t.tier === tier).sort((a, b) => Number(!!a.outside) - Number(!!b.outside) || (a.rank ?? Infinity) - (b.rank ?? Infinity) || (a.id < b.id ? -1 : 1)),
    done: tier === 0 && epic && epic.done > 0 ? epic.done : undefined,
    doneTiles: tier === 0 && closedOwn.length > 0 ? closedOwn.map(closedTile) : undefined,
  })).filter((t) => t.tiles.length > 0 || t.done !== undefined);

  // Done tiles show their own edges to each other. A closed bead is on no highlight path, so these join after the critical path is fixed.
  for (const c of closedOwn) {
    for (const from of c.blocks) {
      if (closedIds.has(from)) {
        edges.push({ from, to: c.id, cross: false, onPath: false, onDownstream: false, onCriticalPath: false });
      }
    }
  }
  edges.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));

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
 * `showDone` false (the default) lays out exactly as before, the done count as one summary tile: the
 * Show-done toggle's "off" layout must stay byte-identical. True lays out `doneTiles` individually
 * instead, each a normal tile in `tiles`.
 */
export function layoutGraph(view: GraphView, width: number, showDone = false): GraphLayout {
  const perRow = Math.max(1, Math.floor((width + TILE_GAP) / (TILE_W + TILE_GAP)));
  const tiles = new Map<string, PlacedTile>();
  const tiers: GraphLayout['tiers'] = [];
  let done: PlacedTile | undefined;
  let y = 0;
  for (const tier of view.tiers) {
    tiers.push({ tier: tier.tier, label: tier.label, y });
    const top = y + LABEL_H;
    const doneTiles = showDone ? tier.doneTiles ?? [] : [];
    const slots = tier.tiles.length + (showDone ? doneTiles.length : tier.done !== undefined ? 1 : 0);
    const place = (n: number): PlacedTile => ({ x: (n % perRow) * (TILE_W + TILE_GAP), y: top + Math.floor(n / perRow) * (TILE_H + TILE_GAP) });
    tier.tiles.forEach((t, n) => tiles.set(t.id, place(n)));
    if (showDone) {
      doneTiles.forEach((t, n) => tiles.set(t.id, place(tier.tiles.length + n)));
    } else if (tier.done !== undefined) {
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

export type GraphDirection = 'up' | 'down' | 'left' | 'right';

/**
 * The tile in `layout` adjacent to `currentId` in arrow-key direction `dir`, or undefined at an edge.
 * Pure geometry on the laid-out positions: left/right pick the nearest tile in the same row (same
 * `y`, i.e. the same tier wrap-line); up/down pick the nearest row above or below, then the closest
 * by `x` within it. Lets the page move focus across tiers without walking the model's own edges.
 */
export function neighborTile(layout: GraphLayout, currentId: string, dir: GraphDirection): string | undefined {
  const cur = layout.tiles.get(currentId);
  if (!cur) {
    return undefined;
  }
  const others = [...layout.tiles.entries()].filter(([id]) => id !== currentId);
  const nearest = (candidates: Array<[string, PlacedTile]>): string | undefined =>
    candidates.length === 0
      ? undefined
      : candidates.reduce((best, c) => (Math.abs(c[1].x - cur.x) < Math.abs(best[1].x - cur.x) ? c : best))[0];

  if (dir === 'left' || dir === 'right') {
    return nearest(others.filter(([, p]) => p.y === cur.y && (dir === 'right' ? p.x > cur.x : p.x < cur.x)));
  }
  const rows = others.filter(([, p]) => (dir === 'down' ? p.y > cur.y : p.y < cur.y));
  if (rows.length === 0) {
    return undefined;
  }
  const closestY = Math.min(...rows.map(([, p]) => Math.abs(p.y - cur.y)));
  return nearest(rows.filter(([, p]) => Math.abs(p.y - cur.y) === closestY));
}

/** The page's pan/zoom state over a laid-out graph: `scale` plus a translate (screen pixels, pre-scale). */
export interface Camera {
  scale: number;
  x: number;
  y: number;
}

export const IDLE_CAMERA: Camera = { scale: 1, x: 0, y: 0 };
export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2.5;

/** Fit `layout` inside a `vw` x `vh` viewport: shrink to fit (never enlarge past 1x), top-left aligned with a small margin. */
export function fitCamera(layout: GraphLayout, vw: number, vh: number): Camera {
  if (layout.width <= 0 || layout.height <= 0 || vw <= 0 || vh <= 0) {
    return IDLE_CAMERA;
  }
  const margin = 16;
  const scale = Math.max(MIN_SCALE, Math.min(1, (vw - margin) / layout.width, (vh - margin) / layout.height));
  const x = Math.max(margin / 2, (vw - layout.width * scale) / 2);
  return { scale, x, y: margin / 2 };
}

/** Nudge `cam` by the least amount that brings tile `id` fully into a `vw` x `vh` viewport; unchanged if it is already visible or unplaced. */
export function scrollTileIntoView(cam: Camera, layout: GraphLayout, id: string, vw: number, vh: number): Camera {
  const p = layout.tiles.get(id);
  if (!p) {
    return cam;
  }
  const left = p.x * cam.scale + cam.x;
  const top = p.y * cam.scale + cam.y;
  const w = TILE_W * cam.scale;
  const h = TILE_H * cam.scale;
  let { x, y } = cam;
  if (left < 0) {
    x -= left;
  } else if (left + w > vw) {
    x -= left + w - vw;
  }
  if (top < 0) {
    y -= top;
  } else if (top + h > vh) {
    y -= top + h - vh;
  }
  return { ...cam, x, y };
}

// ---- rev-4 §2 canvas: one lane per epic, four depth columns, a Needs planning band ----

/** Left edge of the Ready, In flight, Next and Later columns (rev-4 §2 "Canvas geometry"). */
export const LANE_COLUMN_X = [16, 238, 524, 810] as const;
export const CARD_W = 208;
export const CARD_H = 52;
/** Card height plus the 8px gap. */
export const CARD_STEP = 60;
export const CANVAS_W = 1024;
export const COLUMN_HEADER_Y = 12;
const LANE_TOP = 40;
const LANE_CARDS_OFFSET = 40;
const BAND_X = 10;
const BAND_W = 1002;
const BAND_GAP = 6;
const BAND_HEAD = 32;
const BAND_FOOT = 4;
const BAND_BOTTOM = 16;
const NO_BAND_BOTTOM = 8;

/** One lane's cards by column (Ready, In flight, Next, Later), already in order, and its band cards. */
export interface LaneInput {
  id: string;
  columns: [string[], string[], string[], string[]];
  plan: string[];
}

export interface PlacedLane {
  id: string;
  y: number;
  height: number;
  /** The band's rectangle in canvas coordinates; unset when the lane has no planning cards. */
  band?: { x: number; y: number; width: number; height: number };
}

export interface LanesLayout {
  width: number;
  height: number;
  lanes: PlacedLane[];
  cards: Map<string, PlacedTile>;
}

/** Stack `lanes` top to bottom from y 40, per the rev-4 geometry table. */
export function layoutLanes(lanes: readonly LaneInput[]): LanesLayout {
  const cards = new Map<string, PlacedTile>();
  const placed: PlacedLane[] = [];
  let y = LANE_TOP;
  for (const lane of lanes) {
    const y0 = y + LANE_CARDS_OFFSET;
    lane.columns.forEach((ids, col) => ids.forEach((id, n) => cards.set(id, { x: LANE_COLUMN_X[col], y: y0 + n * CARD_STEP })));
    const columnsH = Math.max(1, ...lane.columns.map((c) => c.length)) * CARD_STEP;
    let band: PlacedLane['band'];
    let bottom = y0 + columnsH + NO_BAND_BOTTOM;
    if (lane.plan.length > 0) {
      const bandY = y0 + columnsH + BAND_GAP;
      lane.plan.forEach((id, n) => cards.set(id, { x: LANE_COLUMN_X[n % 4], y: bandY + BAND_HEAD + Math.floor(n / 4) * CARD_STEP }));
      const height = BAND_HEAD + Math.ceil(lane.plan.length / 4) * CARD_STEP + BAND_FOOT;
      band = { x: BAND_X, y: bandY, width: BAND_W, height };
      bottom = bandY + height + BAND_BOTTOM;
    }
    placed.push({ id: lane.id, y, height: bottom - y, band });
    y = bottom;
  }
  return { width: CANVAS_W, height: y, lanes: placed, cards };
}

/** The lane for beads that belong to no epic. */
export const NO_EPIC_LANE = 'none';

/** The codicon and sentence-case word a card leads with (rev-4 §1 "State → icon + word"), minus the durations the model does not carry. */
export function cardLook(i: Pick<DispatchItem, 'state' | 'stale' | 'stalled' | 'working' | 'mergedUnverified' | 'unmet' | 'firstFailedGate' | 'gateLabels'>): { icon: string; word: string } {
  if (i.mergedUnverified) {
    return { icon: 'warning', word: 'Merged, unverified' };
  }
  switch (i.state) {
    case 'draft':
      return { icon: 'edit', word: 'Draft · approve' };
    case 'gated':
      return { icon: 'lock', word: i.firstFailedGate === 'label' ? (i.gateLabels[0] ?? 'gate label').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'No criteria' };
    case 'ready':
      return { icon: 'circle-large-outline', word: 'Ready' };
    case 'waiting':
      return { icon: 'circle-slash', word: `Blocked by ${i.unmet.length}` };
    case 'deferred':
      return { icon: 'circle-slash', word: 'Deferred' };
    case 'queued':
      return { icon: 'clock', word: 'Queued' };
    case 'in-session':
      return i.stalled ? { icon: 'watch', word: 'Silent' } : i.working ? { icon: 'sync', word: 'Working' } : { icon: 'sync', word: 'Running' };
    case 'retrying':
      return { icon: 'refresh', word: 'Retry' };
    case 'verifying':
      return { icon: 'beaker', word: 'Verifying' };
    case 'merging':
      return { icon: 'git-merge', word: 'Merging' };
    case 'session-lost':
      return { icon: 'debug-disconnect', word: 'Session lost' };
    case 'needs-input':
      return { icon: 'question', word: 'Question' };
    case 'failed':
      return { icon: 'error', word: 'Stuck' };
    case 'awaiting-merge':
      return { icon: 'git-pull-request', word: 'Ready to merge' };
    case 'cleanup-pending':
      return { icon: 'trash', word: 'Cleanup' };
    case 'yours':
      return { icon: 'person', word: i.stale ? 'Stale' : 'Yours' };
    case 'outside':
      return { icon: 'link-external', word: 'Outside' };
  }
}

export interface LaneCard {
  id: string;
  title: string;
  state: GraphTileState;
  attention: Attention;
  group: Group | 'done';
  icon: string;
  word: string;
  /** The card is a closed work item (a Show-done card). */
  done: boolean;
  onPath: boolean;
  onDownstream: boolean;
  onCriticalPath: boolean;
  selected: boolean;
}

export interface Lane {
  /** The epic id, or {@link NO_EPIC_LANE}. */
  id: string;
  title: string;
  /** `bw-id · P1` for an epic; empty for No epic. */
  ident: string;
  open: number;
  done: number;
  deferred: number;
  /** Ready, In flight, Next, Later. */
  columns: [LaneCard[], LaneCard[], LaneCard[], LaneCard[]];
  /** Needs planning: gated and draft beads. */
  plan: LaneCard[];
  /** The lane's closed work items, shown only with Show done. */
  doneCards: LaneCard[];
}

export interface LanesView {
  lanes: Lane[];
  edges: GraphEdge[];
  path: string[];
  downstream: string[];
  criticalPath: string[];
}

const FLIGHT_GROUPS: readonly Group[] = ['you', 'system', 'queue', 'yours'];
const ATTENTION_ORDER: Record<Attention, number> = { act: 0, glance: 1, ignore: 2 };

/**
 * rev-4 §2 for the whole store: one lane per epic in epic order, then No epic. `scopeEpicId` narrows
 * it to one lane (the single-epic view). Done cards ride along on each lane; the page decides whether
 * to show them. Edges are drawn only between beads both on the canvas.
 */
export function buildLanesView(model: DispatchModel, opts: { scopeEpicId?: string; selectedId?: string }): LanesView {
  const { scopeEpicId, selectedId } = opts;
  const items = new Map(model.items.map((i) => [i.id, i]));
  const rankOf = new Map(model.queue.map((id, n) => [id, n]));
  const epicIds = new Set(model.epics.map((e) => e.id));
  const laneOf = (epicId: string | undefined): string => (epicId !== undefined && epicIds.has(epicId) ? epicId : NO_EPIC_LANE);
  const path = pathOf(selectedId, items);
  const onPath = new Set(path);
  const downstream = downstreamOf(selectedId, items);
  const onDownstream = new Set(downstream);

  const laneIds = [...model.epics.map((e) => e.id), NO_EPIC_LANE].filter((id) => scopeEpicId === undefined || id === scopeEpicId);
  const rowOf = new Map<string, number>();
  const edgesAll: GraphEdge[] = [];
  const critical = new Set<string>();
  const criticalEdges = new Set<string>();
  const lanes: Lane[] = [];

  const card = (i: DispatchItem): LaneCard => ({
    id: i.id,
    title: i.title,
    state: i.state,
    attention: i.attention,
    group: i.group,
    ...cardLook(i),
    done: false,
    onPath: onPath.has(i.id),
    onDownstream: onDownstream.has(i.id),
    onCriticalPath: false,
    selected: i.id === selectedId,
  });

  for (const laneId of laneIds) {
    const own = model.items.filter((i) => laneOf(i.epicId) === laneId);
    const closed = model.closedItems.filter((c) => laneOf(c.epicId) === laneId).sort(byId);
    const epic = model.epics.find((e) => e.id === laneId);
    if (laneId === NO_EPIC_LANE && own.length === 0 && closed.length === 0 && laneIds.length > 1) {
      continue;
    }
    const byUrgency = (a: DispatchItem, b: DispatchItem): number => a.priority - b.priority || byId(a, b);
    const ready = own.filter((i) => i.group === 'ready').sort((a, b) => (rankOf.get(a.id) ?? Infinity) - (rankOf.get(b.id) ?? Infinity) || byUrgency(a, b));
    const flight = own
      .filter((i) => FLIGHT_GROUPS.includes(i.group as Group))
      .sort((a, b) => ATTENTION_ORDER[a.attention] - ATTENTION_ORDER[b.attention] || byUrgency(a, b) || FLIGHT_GROUPS.indexOf(a.group as Group) - FLIGHT_GROUPS.indexOf(b.group as Group));
    ready.forEach((i, n) => rowOf.set(i.id, n));
    flight.forEach((i, n) => rowOf.set(i.id, n));
    const blocked = own.filter((i) => i.group === 'blocked');
    // A deferred bead waits on nothing, so it is Later, not Next.
    const isNext = (i: DispatchItem): boolean => i.state !== 'deferred' && i.depth <= 1;
    const bary = (i: DispatchItem): number => Math.min(...i.unmet.map((u) => rowOf.get(u) ?? Infinity), Infinity);
    const next = blocked.filter(isNext).sort((a, b) => bary(a) - bary(b) || byUrgency(a, b));
    next.forEach((i, n) => rowOf.set(i.id, n));
    const later = blocked.filter((i) => !isNext(i)).sort((a, b) => bary(a) - bary(b) || byUrgency(a, b));
    later.forEach((i, n) => rowOf.set(i.id, n));
    const plan = own.filter((i) => i.group === 'plan').sort((a, b) => ATTENTION_ORDER[a.attention] - ATTENTION_ORDER[b.attention] || byUrgency(a, b));

    const ids = new Set(own.map((i) => i.id));
    const laneEdges: GraphEdge[] = [];
    for (const i of [...own].sort(byId)) {
      for (const from of [...i.unmet].sort()) {
        if (items.has(from) && (scopeEpicId === undefined || ids.has(from))) {
          laneEdges.push({
            from,
            to: i.id,
            cross: laneOf(items.get(from)!.epicId) !== laneId,
            onPath: onPath.has(from) && (onPath.has(i.id) || i.id === selectedId),
            onDownstream: (from === selectedId || onDownstream.has(from)) && onDownstream.has(i.id),
            onCriticalPath: false,
          });
        }
      }
    }
    edgesAll.push(...laneEdges);
    // The critical path is per lane: the longest chain among edges whose two ends are both in it.
    const inLane = laneEdges.filter((e) => ids.has(e.from));
    const chain = longestChain(inLane, [...ids]);
    chain.forEach((id) => critical.add(id));
    chain.slice(0, -1).forEach((id, n) => criticalEdges.add(`${id}>${chain[n + 1]}`));

    const closedIds = new Set(closed.map((c) => c.id));
    for (const c of closed) {
      for (const from of c.blocks) {
        if (closedIds.has(from)) {
          edgesAll.push({ from, to: c.id, cross: false, onPath: false, onDownstream: false, onCriticalPath: false });
        }
      }
    }
    lanes.push({
      id: laneId,
      title: epic?.title ?? 'No epic',
      ident: epic ? `${epic.id} · P${epic.priority}` : '',
      open: own.length,
      done: epic ? epic.done : closed.length,
      deferred: own.filter((i) => i.state === 'deferred').length,
      columns: [ready.map(card), flight.map(card), next.map(card), later.map(card)],
      plan: plan.map(card),
      doneCards: closed.map(
        (c): LaneCard => ({
          id: c.id,
          title: c.title,
          state: 'closed',
          attention: 'ignore',
          group: 'done',
          icon: 'check',
          word: 'Done',
          done: true,
          onPath: false,
          onDownstream: false,
          onCriticalPath: false,
          selected: c.id === selectedId,
        }),
      ),
    });
  }

  for (const lane of lanes) {
    for (const c of [...lane.columns.flat(), ...lane.plan]) {
      c.onCriticalPath = critical.has(c.id);
    }
  }
  for (const e of edgesAll) {
    e.onCriticalPath = criticalEdges.has(`${e.from}>${e.to}`);
  }
  edgesAll.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { lanes, edges: edgesAll, path, downstream, criticalPath: [...critical].sort() };
}

/** The layout input for `view`: with Show done on, each lane's closed beads are appended to its In flight column. */
export function laneInputs(view: LanesView, showDone: boolean): LaneInput[] {
  return view.lanes.map((l) => {
    const [ready, flight, next, later] = l.columns.map((c) => c.map((x) => x.id));
    return { id: l.id, columns: [ready, showDone ? [...flight, ...l.doneCards.map((d) => d.id)] : flight, next, later], plan: l.plan.map((x) => x.id) };
  });
}
