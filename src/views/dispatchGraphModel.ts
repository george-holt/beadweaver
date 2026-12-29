/**
 * The bead graph, a box per epic (docs/design/dispatch-views.md §9), as plain data plus the layout input; the
 * layout itself is dependencyLayout.ts's (bw-pter). State and weight come from the model (`group`, `attention`),
 * so the graph cannot disagree with the ledger chips or the trees about what a bead is. No `vscode` import and no DOM: the
 * page draws what this returns and derives nothing.
 */

import { Attention, ClosedItem, CurrentPhase, DispatchItem, Fixing, DispatchModel, DispatchState, Group, VisibleGroup, visibleGroupOf, WAITING_REASON_PRESENTATION, waitingWordOf } from '../dispatch/model/dispatch';
import { stalledLive } from './beadContext';
import { type CardKind, cardKindOf } from './cardAnatomy';

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A done tile (closed work item) carries no dispatch state; `'closed'` is its own tile state. */
export type GraphTileState = DispatchState | 'closed';

export interface GraphEdge {
  /** The blocker. */
  from: string;
  /** The bead waiting on it. */
  to: string;
  /** The two beads belong to different epics: drawn at rest as a labelled stub at each end (bw-gkqm.4). */
  cross: boolean;
  /** Set only when `cross`: the label for the stub at the `from` end, naming `to` and its epic. */
  fromStubLabel?: string;
  /** Set only when `cross`: the label for the stub at the `to` end, naming `from` and its epic. */
  toStubLabel?: string;
  /** Part of the selected bead's unblock path. */
  onPath: boolean;
  /** Part of the selected bead's downstream chain. */
  onDownstream: boolean;
  /** Part of the epic's critical path. */
  onCriticalPath: boolean;
}

/** The card id without its `bw-` prefix (rev-4 §2 "Card anatomy"); also the stub label's own id (bw-gkqm.4). */
export const shortId = (id: string): string => id.replace(/^bw-/, '');

/** Everything that must finish before `id` can start, transitively; closed beads are not in `items`. A cycle never lists the bead itself. */
export function pathOf(id: string | undefined, items: ReadonlyMap<string, DispatchItem>): string[] {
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
export function downstreamOf(id: string | undefined, items: ReadonlyMap<string, DispatchItem>): string[] {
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

export interface PlacedTile {
  x: number;
  y: number;
}

export type GraphDirection = 'up' | 'down' | 'left' | 'right';

/**
 * The card in `cards` adjacent to `currentId` in arrow-key direction `dir`, or undefined at an edge.
 * Pure geometry on the laid-out positions: left/right pick the nearest card in the same row (same
 * `y`); up/down pick the nearest row above or below, then the closest by `x` within it. Lets the page
 * move focus across columns, lanes and the planning band without walking the model's own edges.
 */
export function neighborTile(cards: ReadonlyMap<string, PlacedTile>, currentId: string, dir: GraphDirection): string | undefined {
  const cur = cards.get(currentId);
  if (!cur) {
    return undefined;
  }
  const others = [...cards.entries()].filter(([id]) => id !== currentId);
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
/** Fit never enlarges past 1x (bw-pdhb, superseding bw-reme.11's 2x): the Graph's cards and text at the Dependencies/Focus views' scale. */
export const MAX_FIT_SCALE = 1;

/** The margin around the canvas inside the scrolling viewport (half of it on each side). */
export const MARGIN = 16;

/**
 * Fit a `size` canvas to a `vw`-wide viewport (bw-reme.11, capped at 1x by bw-pdhb): width-first. 1x in a box wider than
 * the canvas, left at the margin; in a narrower one the scale that makes the canvas span the width less its margin,
 * floored at MIN_SCALE (a narrow pane). Height never shrinks it: a canvas taller than the viewport is read by scrolling
 * (bw-gptn), since fitting a 100-bead graph's height would make it a speck. `vh` only guards the empty viewport. The
 * camera is in scroll-content coordinates: `onScreen` subtracts the scroll offset.
 */
export function fitCamera(size: { width: number; height: number }, vw: number, vh: number): Camera {
  if (size.width <= 0 || size.height <= 0 || vw <= 0 || vh <= 0) {
    return IDLE_CAMERA;
  }
  return placeCanvas(Math.max(MIN_SCALE, Math.min(MAX_FIT_SCALE, (vw - MARGIN) / size.width)));
}

/**
 * The camera the Graph opens with, and keeps until the reader zooms or presses Fit (bw-uktu): 1x at the left margin,
 * whatever the canvas and the pane measure. A canvas wider than the pane scrolls sideways; shrinking it to the pane
 * made one long dependency chain draw every card too small to read. {@link fitCamera} is now Fit's alone.
 */
export function openCamera(): Camera {
  return placeCanvas(1);
}

/** A scroll container's offset, as `scrollLeft` / `scrollTop`. */
export interface Scroll {
  left: number;
  top: number;
}

/** Where a canvas drawn at `scale` sits in the scrolling content: at the left margin, however wide the viewport (bw-pdhb; it was centred while narrower). */
export function placeCanvas(scale: number): Camera {
  return { scale, x: MARGIN / 2, y: MARGIN / 2 };
}

/** The scrolling content's size: the whole scaled canvas plus its margins, so the last lane can always be scrolled to. */
export function scrollContent(size: { width: number; height: number }, cam: Camera): { width: number; height: number } {
  return { width: cam.x + size.width * cam.scale + MARGIN / 2, height: cam.y + size.height * cam.scale + MARGIN / 2 };
}

/** The camera on screen (viewport pixels): the content camera less the scroll offset. */
export function onScreen(cam: Camera, scroll: Scroll): Camera {
  return { scale: cam.scale, x: cam.x - scroll.left, y: cam.y - scroll.top };
}

/** Ctrl+wheel: rescale to `next`, re-placed in the content, with the scroll that keeps the canvas point under the pointer (`px`, `py`, viewport pixels) under it. */
export function zoomAt(size: { width: number; height: number }, cam: Camera, scroll: Scroll, vw: number, px: number, py: number, next: number): { cam: Camera; scroll: Scroll } {
  const gx = (scroll.left + px - cam.x) / cam.scale;
  const gy = (scroll.top + py - cam.y) / cam.scale;
  const placed = placeCanvas(next);
  return { cam: placed, scroll: { left: placed.x + gx * next - px, top: placed.y + gy * next - py } };
}

/** Nudge `cam` by the least amount that brings card `id` fully into a `vw` x `vh` viewport; unchanged if it is already visible or unplaced. */
export function scrollTileIntoView(cam: Camera, cards: ReadonlyMap<string, PlacedTile>, id: string, vw: number, vh: number): Camera {
  const p = cards.get(id);
  if (!p) {
    return cam;
  }
  const left = p.x * cam.scale + cam.x;
  const top = p.y * cam.scale + cam.y;
  const w = CARD_W * cam.scale;
  const h = CARD_H * cam.scale;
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

/**
 * The scroll that keeps an anchor card at the same on-screen position when a new layout moves it from `from` to `to`
 * (graph space, at an unchanged `scale`, bw-mysd.4): the old scroll plus how far the card moved, scaled. Unchanged if the
 * card is in only one of the two layouts.
 */
export function anchorScroll(scale: number, scroll: Scroll, from: PlacedTile | undefined, to: PlacedTile | undefined): Scroll {
  if (!from || !to) {
    return scroll;
  }
  return { left: scroll.left + (to.x - from.x) * scale, top: scroll.top + (to.y - from.y) * scale };
}

/**
 * The card a Show Bead… request (bw-twjg) should scroll into view now: the requested one, once per request (`n`
 * counts them; `handled` is the last one acted on), and only once it is laid out, which after an epic switch is a
 * render later. Selection alone cannot do this: re-showing the bead already selected changes no selection.
 */
/**
 * What a Show Bead… request can scroll to (bw-spbf): every laid-out card, and each epic's lane box (an epic has no card,
 * so its box's top-left is the place; a lane that is not an epic's, No epic, is not one). A card wins an id clash.
 */
export function revealTargets(
  cards: ReadonlyMap<string, PlacedTile>,
  lanes: readonly { id: string; epicId?: string; x: number; y: number }[],
): Map<string, PlacedTile> {
  const out = new Map<string, PlacedTile>();
  for (const l of lanes) {
    if (l.epicId !== undefined) {
      out.set(l.epicId, { x: l.x, y: l.y });
    }
  }
  for (const [id, at] of cards) {
    out.set(id, at);
  }
  return out;
}

export function revealDue(request: { id: string; n: number } | undefined, handled: number, cards: ReadonlyMap<string, unknown>): string | undefined {
  return request && request.n !== handled && cards.has(request.id) ? request.id : undefined;
}


// ---- the canvas: one packed box per epic, its dependencies laid out, the rest in a grid (bw-pter) ----

/**
 * Every length on the canvas is rev-4's at this multiple (bw-hgdz): the card is twice as wide and tall, so it has room
 * for its full title, a description excerpt and several activity lines, and every gap around it doubles with it
 * (dependencyLayout.ts spaces the cards at this scale too). Font sizes do not scale.
 */
export const GRAPH_SCALE = 2;
export const CARD_W = 208 * GRAPH_SCALE;
export const CARD_H = 66 * GRAPH_SCALE;
/** Where a Dependencies-view beads-level group's header (this view's lane head, bw-uczr.15) sits inside its box,
 * and the height `dependencyLayout.ts`'s `layoutBeads` reserves for it above the beads. */
/** The epic box's title line height, as depGraph.css's `.dep-box-title` sets it. The title is one ellipsised line
 * (bw-tzap.5), so the box is this much shorter than the 96px it had when the title could wrap to two. */
export const EPIC_TITLE_LINE_H = 18;
/** The epic header control's fixed size (bw-tzap.5, docs/design/dependency-graph.md's A.1 sketch): the Dependencies
 * epics-level box, and since bw-tzap.6 the header of each group at the beads level and of each Graph lane. */
export const EPIC_NODE_W = 460;
export const EPIC_NODE_H = 96 - EPIC_TITLE_LINE_H;
/** A group's or lane's header is the top strip of its boundary (bw-cdjv, rev4 README "lane header"): flush with the
 * boundary's top and side edges (GROUP_HEAD_Y 0, as wide as the box), one row GROUP_HEAD_H tall, its content inset
 * GROUP_HEAD_X from the sides. The epics-level node / collapsed epic keeps EPIC_NODE_W x EPIC_NODE_H as a card. */
export const GROUP_HEAD_X = 10 * GRAPH_SCALE;
export const GROUP_HEAD_Y = 0;
export const GROUP_HEAD_H = 18 * GRAPH_SCALE;
/** One epic's box on the Graph view's canvas (bw-pter): the lane's id and title, for its header. */
export interface GraphLayoutGroup {
  id: string;
  title: string;
}

/** The Graph view's layout input (bw-pter), shaped for `dependencyLayout.ts`'s `layoutEpicParts` (which this module
 * cannot import: it would pull elkjs in), one group per lane in lane order. */
export interface GraphLayoutInputs {
  groups: GraphLayoutGroup[];
  /** Every card drawn, with its lane's id as `epic`: Ready, In flight, Next, Later, Needs planning, then done (with Show done). */
  beads: { id: string; epic: string }[];
  /** The edges whose two ends are both drawn. */
  edges: { from: string; to: string }[];
}

/**
 * The layout input for `view` (bw-pter): a card's position no longer says its state -- its icon and word do -- so
 * each lane is just its cards, in the order the lanes model sorts them, closed ones only with Show done.
 */
export function graphLayoutInputs(view: LanesView, showDone: boolean): GraphLayoutInputs {
  const beads = view.lanes.flatMap((l) => [...l.columns.flat(), ...l.plan, ...(showDone ? l.doneCards : [])].map((c) => ({ id: c.id, epic: l.id })));
  const drawn = new Set(beads.map((b) => b.id));
  return {
    groups: view.lanes.map((l) => ({ id: l.id, title: l.title })),
    beads,
    edges: view.edges.filter((e) => drawn.has(e.from) && drawn.has(e.to)).map((e) => ({ from: e.from, to: e.to })),
  };
}

/** The lane for beads that belong to no epic. */
export const NO_EPIC_LANE = 'none';

/** A session id short enough to fit a card's word without crowding out its icon and id (bw-vsnu). */
const shortSession = (id: string | undefined): string => (id ?? '').slice(0, 8);

/**
 * rev-4 §1's duration rule: `<60m` -> plain minutes (`23m`); `<24h` -> hours and minutes (`3h 20m`); otherwise
 * whole days (`5d`). Pure -- no clock, so a caller computes the elapsed ms itself (bw-vczt.12).
 */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ${minutes % 60}m`;
  }
  return `${Math.floor(hours / 24)}d`;
}

/**
 * The static glyph a working card's icon swaps to once its session has a known latest action
 * (bw-jzjz.2): the Beadweaver mark (`BeadweaverMark`, `working={false}`), reused rather than redrawn, in
 * place of the spinning `sync` codicon -- the handoff's reduced-motion baseline applies to every card,
 * not only `prefers-reduced-motion`. A sentinel string, not a real codicon name: the webview checks for
 * it before falling back to `codicon-${icon}`.
 */
export const ACTIVITY_GLYPH_ICON = 'beadweaver-mark';

/** What `cardActivity` exposes: the activity lines' text, and the raw clock reading `ageStamp` formats. */
export interface CardActivity {
  /** `${verb} ${target}`, e.g. "Editing src/foo.ts" -- the newest activity line, the one the ticker rolls in; ellipsis in the view. */
  line: string;
  /** Every activity line the card shows, newest first (bw-hgdz): `line`, then the older recent actions below it. */
  lines: string[];
  /** Epoch ms of the session's newest output; the view recomputes {@link ageStamp} from this every tick. */
  lastOutputAt: number;
}

/**
 * The glyph, activity line and age stamp all gate on one thing (bw-jzjz.2 AC1): a working, non-stalled
 * `in-session` item whose transcript has a known latest action. No activity data (a transcript not yet
 * read) means the card looks exactly as it did before this bead -- `undefined`, not a partial result.
 * A live manual `/bead` claim (bw-jztr) shows the line and stamp too, busy or idle: its "In chat" word has
 * no other sign of what the chat is doing or how long it has been quiet. Its icon stays its own.
 */
export function cardActivity(
  i: Pick<DispatchItem, 'state' | 'working' | 'stalled' | 'latestAction' | 'lastOutputAt'> & Partial<Pick<DispatchItem, 'recentActions' | 'manualClaim' | 'sessionDead'>>,
): CardActivity | undefined {
  const liveManual = i.state === 'yours' && i.manualClaim === true && i.sessionDead !== true;
  const workingDispatched = i.state === 'in-session' && i.working && !i.stalled;
  if (!(liveManual || workingDispatched) || i.latestAction === undefined || i.lastOutputAt === undefined) {
    return undefined;
  }
  const lines = (i.recentActions ?? [i.latestAction]).map((a) => `${a.verb} ${a.target}`);
  return { line: `${i.latestAction.verb} ${i.latestAction.target}`, lines, lastOutputAt: i.lastOutputAt };
}

/** The age stamp's three looks (bw-jzjz.2): bold light blue just after output, muted while recent, bold amber once quiet. */
export type AgeStampStyle = 'now' | 'recent' | 'quiet';

export interface AgeStamp {
  text: string;
  style: AgeStampStyle;
}

/** "· now" holds for this long after the newest output before counting up in whole minutes (bw-jzjz.2, bw-ypkh.1: the user manages work by the minute and hour, no seconds granularity). */
const AGE_NOW_MS = 60_000;
/** The quiet-at-2m early cue (bw-jzjz.2, docs/design/dispatch-views.md "card anatomy"): a card-level cue only -- the Stalled word and Needs-you entry are unchanged. */
const AGE_QUIET_MS = 120_000;

/**
 * The state word's age stamp (bw-jzjz.2, bw-ypkh.1): "now" for {@link AGE_NOW_MS} after `lastOutputAt`, then
 * {@link formatDuration}'s minutes/hours, suffixed "ago". Pure on the two clock readings -- the webview
 * re-renders on a timer to keep it ticking, this never reads the clock itself.
 */
export function ageStamp(now: number, lastOutputAt: number): AgeStamp {
  const elapsed = Math.max(0, now - lastOutputAt);
  if (elapsed < AGE_NOW_MS) {
    return { text: 'now', style: 'now' };
  }
  const style: AgeStampStyle = elapsed >= AGE_QUIET_MS ? 'quiet' : 'recent';
  return { text: `${formatDuration(elapsed)} ago`, style };
}

/** `label`, sentence-cased, plus ` <ac>.<behavior>` when the phase event carried both (bw-ajwn.6, docs/design/progress.md's numbering). */
function phaseWordText(p: CurrentPhase): string {
  const label = p.label.charAt(0).toUpperCase() + p.label.slice(1);
  return p.ac !== undefined && p.behavior !== undefined ? `${label} ${p.ac}.${p.behavior}` : label;
}

/**
 * The current phase/step's own word (bw-ajwn.6, docs/design/progress.md) in place of `bareWord` -- what every
 * card, tree row and strip word fell back to before this bead, and what they still show when `i.currentPhase`
 * is unset (no events read this pass): a self-reported phase (`in-session`/`retrying`) replaces the word
 * outright -- "Green 3.2 · 4m", no "Working" -- since the agent's own announcement is more informative than a
 * bare duration; an observed step (`verifying`/`merging`) is appended to the state's own word instead --
 * "Verifying: rerun · 1m" -- since that word is already system-set, not guessed, and the step only adds detail
 * to it. Any other pairing of state and entry kind (nothing reports one today) falls back to `bareWord` too.
 *
 * What the system is doing comes first (bw-xncg.5): a verifying bead reads its own verify step -- "Verifying · running
 * npm test" -- whatever the timeline's current entry is, and a session sent back to work again reads what it is
 * fixing and how much of that budget it has used -- "Working · fixing: conflict with main (1 of 2)" -- in place of
 * its phase, unless it is waiting at its prompt (that word is the card's and the tree's own).
 */
export function currentPhaseWord(
  i: Pick<DispatchItem, 'state' | 'currentPhase' | 'currentPhaseAgeMs'> & Partial<Pick<DispatchItem, 'verifyStep' | 'fixing' | 'waitingReason' | 'testProgress' | 'runStep' | 'sessionRuns'>>,
  bareWord: string,
): string {
  const tests = i.testProgress ? ` · ${testProgressText(i.testProgress)}` : '';
  // bw-wrwc: the live run's own step ("step 2 of 3: npm test") is what a check is on, so it replaces the verify phrase.
  if (i.state === 'verifying' && i.runStep !== undefined) {
    return `Verifying · ${i.runStep}${tests}`;
  }
  if (i.state === 'verifying' && i.verifyStep !== undefined) {
    return `Verifying · ${i.verifyStep}${tests}`;
  }
  if (i.state === 'merging' && i.runStep !== undefined && !(i.currentPhase?.kind === 'step')) {
    return `${bareWord} · ${i.runStep}${tests}`;
  }
  if (i.state === 'in-session' && i.fixing !== undefined && i.waitingReason === undefined) {
    return `Working · fixing: ${FIXING_WORD[i.fixing.what]} (${i.fixing.attempt} of ${i.fixing.budget})`;
  }
  // The agent's own runs going (bw-dnek), background ones too: what the system can see beats the phase the agent announced.
  // This is a count of the agent's runs, never a verdict: they are not evidence.
  if ((i.state === 'in-session' || i.state === 'retrying') && i.sessionRuns !== undefined && i.sessionRuns > 0 && i.waitingReason === undefined) {
    return `Working · ${i.sessionRuns} run${i.sessionRuns === 1 ? '' : 's'} in progress`;
  }
  const p = i.currentPhase;
  if (!p) {
    return bareWord;
  }
  if (p.kind === 'phase' && (i.state === 'in-session' || i.state === 'retrying')) {
    const dur = i.currentPhaseAgeMs !== undefined ? ` · ${formatDuration(i.currentPhaseAgeMs)}` : '';
    return `${phaseWordText(p)}${dur}`;
  }
  if (p.kind === 'step' && (i.state === 'verifying' || i.state === 'merging')) {
    // Seconds-precise (bw-ajwn.7), unlike every other duration here: a retried step (push, re-verify, …) is
    // usually seconds old, and `formatDuration`'s minute floor would read "0m" for every one of them.
    const dur = i.currentPhaseAgeMs !== undefined ? ` · ${stepDurationStamp(i.currentPhaseAgeMs)}` : '';
    const retry = p.retry ? ` (retry ${p.retry.attempt}/${p.retry.cap})` : '';
    return `${bareWord}: ${p.label}${retry}${tests}${dur}`;
  }
  return i.testProgress && (i.state === 'verifying' || i.state === 'merging') ? `${bareWord}${tests}` : bareWord;
}

/**
 * A running test suite's progress (bw-awcj, docs/design/progress.md "Test-run progress"): "tests 212/480", or
 * "tests 212 run" where the runner cannot know the total, then ", 1 failed" once anything has failed -- so a
 * failure shows while the run is still going. Capped at the total: a `done` past it (a hook failure counted
 * beside its test) never reads "481/480".
 */
export function testProgressText(p: { done: number; failed: number; total?: number }): string {
  const count = p.total !== undefined ? `${Math.min(p.done, p.total)}/${p.total}` : `${p.done} run`;
  return `tests ${count}${p.failed > 0 ? `, ${p.failed} failed` : ''}`;
}

/** `Fixing.what` as the row says it (bw-xncg.5). */
const FIXING_WORD: Record<Fixing['what'], string> = {
  conflict: 'conflict with main',
  'main-tests': 'tests failing on main',
  'failed-check': 'failed check',
};

/** A step's own duration (bw-ajwn.7), in seconds under a minute -- `formatDuration`'s floor-to-minutes would
 * otherwise read "0m" for a step that is usually done in seconds. One minute and over defers to it unchanged. */
function stepDurationStamp(ms: number): string {
  return ms < 60_000 ? `${Math.floor(ms / 1000)}s` : formatDuration(ms);
}

/** The codicon and sentence-case word a card leads with (rev-4 §1 "State → icon + word"), with the durations and counts the model carries (bw-vczt.12). */
export function cardLook(
  i: Pick<
    DispatchItem,
    | 'state'
    | 'stale'
    | 'stalled'
    | 'working'
    | 'mergedUnverified'
    | 'unmet'
    | 'firstFailedGate'
    | 'gateLabels'
    | 'manualClaim'
    | 'sessionDead'
    | 'session'
    | 'sessionAgeMs'
    | 'queuedAgeMs'
    | 'touchedAgeMs'
    | 'retryCount'
    | 'retryBudget'
    | 'latestAction'
    | 'lastOutputAt'
    | 'currentPhase'
    | 'currentPhaseAgeMs'
  > &
    Partial<Pick<DispatchItem, 'waitingReason' | 'verifyStep' | 'fixing' | 'testProgress' | 'runStep' | 'sessionRuns'>>,
): { icon: string; word: string } {
  if (i.mergedUnverified) {
    return { icon: 'warning', word: 'Merged, unverified' };
  }
  switch (i.state) {
    case 'gated':
      return { icon: 'lock', word: i.firstFailedGate === 'label' ? (i.gateLabels[0] ?? 'blocking label').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Needs acceptance criteria' };
    case 'ready':
      return { icon: 'circle-large-outline', word: 'Ready' };
    case 'waiting':
      return { icon: 'circle-slash', word: `Waiting on ${i.unmet.length}` };
    case 'deferred':
      return { icon: 'circle-slash', word: 'Later' };
    case 'queued':
      return { icon: 'clock', word: i.queuedAgeMs !== undefined ? `Queued ${formatDuration(i.queuedAgeMs)}` : 'Queued' };
    case 'in-session': {
      if (i.waitingReason !== undefined) {
        // bw-eptd.3: its live session is waiting at its prompt (R8 moved it to dispatch-waiting).
        return { icon: WAITING_REASON_PRESENTATION[i.waitingReason].icon, word: waitingWordOf(i)! };
      }
      const age = i.sessionAgeMs !== undefined ? ` ${formatDuration(i.sessionAgeMs)}` : '';
      if (i.stalled) {
        return { icon: 'watch', word: currentPhaseWord(i, `Stalled${age}`) };
      }
      if (!i.working) {
        return { icon: 'sync', word: currentPhaseWord(i, 'Running') };
      }
      return { icon: cardActivity(i) ? ACTIVITY_GLYPH_ICON : 'sync', word: currentPhaseWord(i, `Working${age}`) };
    }
    case 'retrying':
      return { icon: 'refresh', word: currentPhaseWord(i, i.retryCount !== undefined && i.retryBudget !== undefined ? `Retry ${i.retryCount}/${i.retryBudget}` : 'Retry') };
    case 'verifying':
      return { icon: 'beaker', word: currentPhaseWord(i, 'Verifying') };
    case 'merging':
      // No source for a merge attempt count (bw-vczt.12, docs/design/dispatch-views.md's Why): bare, like the handoff's own "Merging" absent a count, unless a step event names what it's doing (bw-ajwn.6).
      return { icon: 'git-merge', word: currentPhaseWord(i, 'Merging') };
    case 'pr-open':
      return { icon: 'git-pull-request', word: 'Merging' };
    case 'session-lost':
      return { icon: 'debug-disconnect', word: 'Session ended' };
    case 'runner-offline':
      return { icon: 'debug-disconnect', word: 'Runner offline' };
    case 'needs-input':
    case 'failed': {
      // bw-eptd.3: one state, Waiting on you, with its reason's own word and icon.
      const reason = i.waitingReason ?? (i.state === 'failed' ? 'checks-failed' : 'question');
      return { icon: WAITING_REASON_PRESENTATION[reason].icon, word: waitingWordOf({ waitingReason: reason })! };
    }
    case 'awaiting-merge':
      return { icon: 'git-pull-request', word: 'Ready to merge' };
    case 'review':
      // bw-uvke.20: merged, kept open for its [after-merge] steps. The word is the state's; it is not the [review] criterion tag.
      return { icon: 'eye', word: 'Review' };
    case 'cleanup-pending':
      return { icon: 'trash', word: 'Cleanup' };
    case 'parked':
      return { icon: 'circle-slash', word: 'Merging · main is red' };
    case 'yours':
      // A manual claim is visibly different from a taken-over bead without hover (bw-vsnu): its own
      // word, plus the owning chat session so it is clear which session holds it.
      if (i.manualClaim) {
        return { icon: i.sessionDead ? 'debug-disconnect' : 'comment-discussion', word: `Working ${shortSession(i.session)}${i.sessionDead ? ' · ended' : ''}` };
      }
      // No source for time since take-over/claim (bw-vczt.12, docs/design/dispatch-views.md's Why): "Yours" stays bare.
      return i.stale
        ? { icon: 'person', word: i.touchedAgeMs !== undefined ? `Claim idle ${formatDuration(i.touchedAgeMs)}` : 'Claim idle' }
        : { icon: 'person', word: 'Working' };
    case 'outside':
      return { icon: 'link-external', word: 'In progress elsewhere' };
  }
}

/**
 * rev-4 §4: the Breathe layer marks agent activity, meaning anything spending tokens: a running or retrying bead whose
 * session is mid-turn, the verify step, the merge step. Never queued, quiet, stalled, waiting or any act-now state.
 */
export function breathes(i: Pick<DispatchItem, 'state' | 'stalled' | 'working'>): boolean {
  switch (i.state) {
    case 'in-session':
      return i.working && !i.stalled;
    case 'retrying':
      return i.working;
    case 'verifying':
    case 'merging':
      return true;
    default:
      return false;
  }
}

/** The sync and refresh icons spin only while the card breathes (rev-4 §4); the beaker and merge icons never do. */
export function cardSpins(i: Pick<DispatchItem, 'state' | 'stalled' | 'working'>): boolean {
  return (i.state === 'in-session' || i.state === 'retrying') && breathes(i);
}

/** bw-appv §3: the ticker rolls at most this often; faster updates collapse to showing only the latest line, unanimated. */
export const TICKER_THROTTLE_MS = 1500;

/** The ticker's roll state (bw-appv §3): the line currently shown, and when it last actually rolled in. */
export interface TickerState {
  text: string;
  rolledAt: number;
}

/**
 * Advances the ticker's roll state (bw-appv §3, design handoff): never rolls for unchanged text, and
 * throttles rolls to one per {@link TICKER_THROTTLE_MS} -- a burst of updates inside that window
 * collapses to showing only the final line, with no roll animation for the ones skipped. The webview
 * keeps one `TickerState` per card (a `useRef`, since it must survive a re-render) and calls this on
 * every new {@link cardActivity} line; pure, so the throttle and no-op rules are unit-testable without
 * mounting anything.
 */
export function tickerAdvance(prev: TickerState | undefined, text: string, now: number): { state: TickerState; rolled: boolean } {
  if (prev === undefined) {
    return { state: { text, rolledAt: now }, rolled: false };
  }
  if (text === prev.text) {
    return { state: prev, rolled: false };
  }
  if (now - prev.rolledAt < TICKER_THROTTLE_MS) {
    return { state: { text, rolledAt: prev.rolledAt }, rolled: false };
  }
  return { state: { text, rolledAt: now }, rolled: true };
}

export interface LaneCard {
  id: string;
  title: string;
  state: GraphTileState;
  attention: Attention;
  group: Group | 'done';
  /** Which of the three visible groups it is in (bw-eptd.7): Working, Waiting on you, or Done for a closed card; unset for one not in flight. */
  visibleGroup?: VisibleGroup;
  icon: string;
  word: string;
  /** The card carries the Breathe motion layer (rev-4 §4). */
  breathing: boolean;
  /** Its icon spins; only ever while the card breathes. */
  spinning: boolean;
  /** The card is a closed work item (a Show-done card). */
  done: boolean;
  onPath: boolean;
  onDownstream: boolean;
  onCriticalPath: boolean;
  selected: boolean;
  /** The session the bead records (bw-vczt.7): its context menu offers Copy session ID. */
  session?: string;
  /** In session with a registered session terminal (bw-zfkb.5): its context menu offers Attach. Set only when true. */
  terminal?: true;
  /** A manual claim (bw-vsnu): its context menu offers no verb that is certain to refuse or do nothing. */
  manualClaim?: true;
  /** The hold overlay (bw-eptd.5), ended without a handoff, a live stall: its context menu gates on them as the sidebar's does (bw-cmmw). Set only when true. */
  held?: true;
  ended?: true;
  stalled?: true;
  /** Its recorded session never wrote a transcript (bw-jrmm): its context menu offers Relaunch. */
  neverStarted?: true;
  /** Its session stopped with no handoff (bw-cymg): its context menu offers Set aside and Relaunch. */
  stopped?: true;
  /** The activity line and age-stamp source (bw-jzjz.2); set only when {@link cardActivity} finds one. */
  activity?: CardActivity;
  /** The description excerpt under the title (bw-hgdz); set only when the bead has a description. */
  excerpt?: string;
  /** Which of the six redesigned looks it is (bw-zwhb, cardAnatomy.ts). */
  kind: CardKind;
  /** The reported phase of a running card, for its live section. */
  phase?: { label: string; ac?: number; behavior?: number };
  /** The one elapsed time the header shows (running and decision cards only). */
  elapsedMs?: number;
  /** Open blockers and direct unblocks, as the card's meta line names them. */
  waitingOn: string[];
  unblocks: string[];
}

/** The counts a lane head's muted meta line is built from; the Dependencies view's group header carries the
 * same facts (bw-uczr.15), so both views print one string from {@link laneMeta}. */
export interface LaneHeadFacts {
  /** `bw-id · P1` for an epic; empty for No epic / Other. */
  ident: string;
  open: number;
  done: number;
  deferred: number;
  /** The longest chain of open blockers (`DispatchItem.steps`) among the group's own open items. */
  steps: number;
}

/** A lane's head facts from its epic (unset for No epic / Other), its own open items and, with no epic,
 * how many closed beads it has (an epic's own `done` count is used otherwise). */
export function laneHeadOf(epic: { id: string; priority: number; done: number } | undefined, own: readonly DispatchItem[], closedCount: number): LaneHeadFacts {
  return {
    ident: epic ? `${epic.id} · P${epic.priority}` : '',
    open: own.length,
    done: epic ? epic.done : closedCount,
    deferred: own.filter((i) => i.state === 'deferred').length,
    steps: own.reduce((most, i) => Math.max(most, i.steps), 0),
  };
}

/** `bw-id · P1 · N open[ · N done][ · N deferred]`: the lane head's meta line. */
export function laneMeta(h: LaneHeadFacts): string {
  return [h.ident, `${h.open} open`, h.done > 0 ? `${h.done} done` : '', h.deferred > 0 ? `${h.deferred} deferred` : ''].filter(Boolean).join(' · ');
}

export interface Lane extends LaneHeadFacts {
  /** The epic id, or {@link NO_EPIC_LANE}. */
  id: string;
  /** Set for an epic's lane, unset for No epic: the id its context menu acts on. */
  epicId?: string;
  title: string;
  /** Ready, In flight, Next, Later. */
  columns: [LaneCard[], LaneCard[], LaneCard[], LaneCard[]];
  /** Needs planning: gated beads. */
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

/**
 * One open bead's card: look, motion, activity and context-menu facts from the item, the selection marks from
 * the caller (which knows the whole selection). Shared by the Graph view and the Dependencies view's beads
 * level (bw-uczr.13), so both draw the same card from the same bead.
 */
export function laneCardOf(i: DispatchItem, marks: { onPath: boolean; onDownstream: boolean; selected: boolean }): LaneCard {
  const activity = cardActivity(i);
  const visible = visibleGroupOf(i);
  const kind = cardKindOf({ state: i.state, ...(i.waitingReason !== undefined ? { waitingReason: i.waitingReason } : {}), stalled: stalledLive(i), ...(i.waitReason !== undefined ? { queueWaitReason: i.waitReason } : {}) });
  const elapsed = kind === 'running' ? (i.sessionAgeMs ?? i.queuedAgeMs) : kind === 'decision' ? i.touchedAgeMs : undefined;
  return {
    id: i.id,
    title: i.title,
    state: i.state,
    attention: i.attention,
    group: i.group,
    ...(visible !== undefined ? { visibleGroup: visible } : {}),
    ...cardLook(i),
    breathing: breathes(i),
    spinning: cardSpins(i),
    done: false,
    ...marks,
    onCriticalPath: false,
    ...(i.session !== undefined ? { session: i.session } : {}),
    ...(i.terminal ? { terminal: true as const } : {}),
    ...(i.manualClaim ? { manualClaim: true as const } : {}),
    ...(i.onHold ? { held: true as const } : {}),
    ...(i.endedNoHandoff ? { ended: true as const } : {}),
    ...(stalledLive(i) ? { stalled: true as const } : {}),
    ...(i.neverStarted ? { neverStarted: true as const } : {}),
    ...(i.sessionStopped ? { stopped: true as const } : {}),
    ...(activity ? { activity } : {}),
    ...(i.descriptionExcerpt !== undefined ? { excerpt: i.descriptionExcerpt } : {}),
    kind,
    ...(i.currentPhase?.kind === 'phase' ? { phase: { label: i.currentPhase.label, ...(i.currentPhase.ac !== undefined ? { ac: i.currentPhase.ac } : {}), ...(i.currentPhase.behavior !== undefined ? { behavior: i.currentPhase.behavior } : {}) } } : {}),
    ...(elapsed !== undefined ? { elapsedMs: elapsed } : {}),
    waitingOn: i.unmet.map(shortId),
    unblocks: i.opens.map(shortId),
  };
}

/**
 * A closed bead's card (Show-done cards on the Graph, the Now tab's Done column, bw-byxb): one builder, so a
 * landed bead is the same card wherever it is drawn. `excerpt` is the line under the title, when the caller has one.
 */
export function doneLaneCard(id: string, title: string, selected: boolean, excerpt?: string): LaneCard {
  return {
    id,
    title,
    state: 'closed',
    attention: 'ignore',
    group: 'done',
    visibleGroup: 'done',
    icon: 'check',
    word: 'Done',
    breathing: false,
    spinning: false,
    done: true,
    onPath: false,
    onDownstream: false,
    onCriticalPath: false,
    selected,
    ...(excerpt !== undefined ? { excerpt } : {}),
    kind: 'done',
    waitingOn: [],
    unblocks: [],
  };
}

const FLIGHT_GROUPS: readonly Group[] = ['you', 'system', 'queue', 'yours'];
/** The In flight column's visible groups, top first (bw-eptd.7); a card in neither sorts last. */
const FLIGHT_VISIBLE_ORDER: readonly (VisibleGroup | undefined)[] = ['waitingOnYou', 'working', 'queued', undefined];
const ATTENTION_ORDER: Record<Attention, number> = { act: 0, glance: 1, ignore: 2 };

/**
 * rev-4 §2 for the whole store: one lane per epic in epic order, then No epic; never narrowed to one epic
 * (bw-dmsk). Done cards ride along on each lane; the page decides whether to show them. Edges are drawn
 * only between beads both on the canvas.
 */
export function buildLanesView(model: DispatchModel, opts: { scopeIds?: readonly string[]; selectedId?: string }): LanesView {
  const { selectedId } = opts;
  // Show in graph (bw-vkgh.3): only these beads, each in its own epic's lane; no done cards.
  const scopeIds = opts.scopeIds !== undefined ? new Set(opts.scopeIds) : undefined;
  const inScope = (id: string): boolean => scopeIds === undefined || scopeIds.has(id);
  const items = new Map(model.items.map((i) => [i.id, i]));
  const rankOf = new Map(model.queue.map((id, n) => [id, n]));
  const epicIds = new Set(model.epics.map((e) => e.id));
  const laneOf = (epicId: string | undefined): string => (epicId !== undefined && epicIds.has(epicId) ? epicId : NO_EPIC_LANE);
  const laneTitle = (id: string): string => model.epics.find((e) => e.id === id)?.title ?? 'No epic';
  const path = pathOf(selectedId, items);
  const onPath = new Set(path);
  const downstream = downstreamOf(selectedId, items);
  const onDownstream = new Set(downstream);

  const laneIds = [...model.epics.map((e) => e.id), NO_EPIC_LANE];
  const rowOf = new Map<string, number>();
  const edgesAll: GraphEdge[] = [];
  const critical = new Set<string>();
  const criticalEdges = new Set<string>();
  const lanes: Lane[] = [];

  const card = (i: DispatchItem): LaneCard => laneCardOf(i, { onPath: onPath.has(i.id), onDownstream: onDownstream.has(i.id), selected: i.id === selectedId });

  for (const laneId of laneIds) {
    const own = model.items.filter((i) => laneOf(i.epicId) === laneId && inScope(i.id));
    const closed = model.closedItems.filter((c) => laneOf(c.epicId) === laneId && scopeIds === undefined).sort(byId);
    const epic = model.epics.find((e) => e.id === laneId);
    if ((scopeIds !== undefined || laneId === NO_EPIC_LANE) && own.length === 0 && closed.length === 0 && laneIds.length > 1) {
      continue;
    }
    const byUrgency = (a: DispatchItem, b: DispatchItem): number => a.priority - b.priority || byId(a, b);
    const ready = own.filter((i) => i.group === 'ready').sort((a, b) => (rankOf.get(a.id) ?? Infinity) - (rankOf.get(b.id) ?? Infinity) || byUrgency(a, b));
    // bw-eptd.7: Waiting on you first, then Working, each by attention and urgency as before.
    const flight = own
      .filter((i) => FLIGHT_GROUPS.includes(i.group as Group))
      .sort(
        (a, b) =>
          FLIGHT_VISIBLE_ORDER.indexOf(visibleGroupOf(a)) - FLIGHT_VISIBLE_ORDER.indexOf(visibleGroupOf(b)) ||
          ATTENTION_ORDER[a.attention] - ATTENTION_ORDER[b.attention] ||
          byUrgency(a, b) ||
          FLIGHT_GROUPS.indexOf(a.group as Group) - FLIGHT_GROUPS.indexOf(b.group as Group),
      );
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
        if (items.has(from) && inScope(from)) {
          const fromLaneId = laneOf(items.get(from)!.epicId);
          const cross = fromLaneId !== laneId;
          laneEdges.push({
            from,
            to: i.id,
            cross,
            ...(cross ? { fromStubLabel: `${shortId(i.id)} · ${laneTitle(laneId)}`, toStubLabel: `${shortId(from)} · ${laneTitle(fromLaneId)}` } : {}),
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
      epicId: epic?.id,
      title: epic?.title ?? 'No epic',
      ...laneHeadOf(epic, own, closed.length),
      columns: [ready.map(card), flight.map(card), next.map(card), later.map(card)],
      plan: plan.map(card),
      doneCards: closed.map(
        (c): LaneCard => doneLaneCard(c.id, c.title, c.id === selectedId),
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
