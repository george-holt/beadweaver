import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { Camera, GraphDirection, Lane, LaneCard, LanesView, PlacedTile } from '../../src/views/dispatchGraphModel';
import type { BeadColumn, EpicRow, GraphScope } from '../../src/views/dispatchPanelModel';
import type { Box, GraphViewLayout, LayoutEdge } from '../../src/views/dependencyLayout';
import { type FoldedChain, foldChains } from '../../src/views/chainFold';
import { impliedAt } from '../../src/views/transitiveReduction';
import { type Spotlight, type Target, edgeLit, laneLit, lit } from '../../src/views/dispatchSpotlight';
import { type PeekEvent, cardKeyAction, isInput, nextPeek, peekOnScreen, peekPlacement } from '../../src/views/dispatchPeek';
import { type FailureMap, NO_FAILURE, NO_PENDING, type PendingEntry, type PendingMap } from '../../src/views/pendingSling';
import { Peek } from './components';
import { DepBeadEdges } from './depBeadEdges';
import { loadDependencyLayout } from './dependencyLayoutLoader';
import { BeadweaverMark } from '../shared/BeadweaverMark';
import { MoreActions, openNativeMenu } from '../shared/MoreActions';
import { type CardKind, type CardProgress, ELAPSED_KINDS, KIND_SHAPE, liveNameOf, metaLineOf, progressOf, progressText } from '../../src/views/cardAnatomy';
import { CollapseAllToggle, type EpicBox, EpicBoxView, type Fold, type Move } from './epicBox';
import { type Neighbours, dropNeighbours, moveNeighbours } from '../../src/dispatch/model/epicReorder';
import { collapseEpics, collapsedEpicOf, revealNeeds } from '../../src/views/epicCollapse';
import {
  ACTIVITY_GLYPH_ICON,
  CARD_H,
  CARD_W,
  EPIC_NODE_W,
  GROUP_HEAD_H,
  GROUP_HEAD_Y,
  MAX_SCALE,
  MIN_SCALE,
  type TickerState,
  ageStamp,
  anchorScroll,
  fitCamera,
  formatDuration,
  graphLayoutInputs,
  neighborTile,
  openCamera,
  onScreen,
  revealDue,
  revealTargets,
  scrollContent,
  scrollTileIntoView,
  shortId,
  tickerAdvance,
  zoomAt,
} from '../../src/views/dispatchGraphModel';

type Select = (id: string) => void;

/** A Peek button (bw-zwhb): the verb, by the catalogue's kind, on a bead that need not be the selection. */
export type CardActionKind = 'showSession' | 'mergeReview' | 'viewDecision' | 'viewVerifyLog';
export type CardAction = (id: string, kind: CardActionKind) => void;

/** The context menu's Peek (bw-vczt.7): `n` changes on every request, so asking twice for one bead still opens it. */
export interface PeekRequest {
  id: string;
  n: number;
}

/** A Show Bead… request (`n` counts them) and the last one acted on; the page owns both so a re-mounted graph does not replay it. */
export interface Reveal {
  request?: PeekRequest;
  handled: number;
  done(n: number): void;
}

const ZOOM_STEP = 0.0015;

/** State, id, title, in that order (the ARIA label and the tooltip). */
function cardTitle(c: LaneCard): string {
  return `${c.word}, ${c.id}, ${c.title}`;
}

/** An epic lane's head (bw-tzap.6): the shared epic header control (epicBox.tsx), placed inside the lane's border at
 * GROUP_HEAD_Y, as the top strip of the boundary `w` wide (bw-cdjv). `epic` is the lane's row in the epic list (rank, stripe, state bar); the context menu is the epic's
 * when `lane.epicId` is set (No epic gets none). */
export function LaneHead({ lane, epic, fold, w = EPIC_NODE_W, move }: { lane: Lane; epic?: EpicRow; fold?: Fold; w?: number; move?: Move }) {
  const kinds = [...lane.columns.flat(), ...lane.plan].map((c) => c.kind).concat(Array.from({ length: lane.done }, (): CardKind => 'done'));
  const data: EpicBox = { id: lane.id, title: lane.title, other: lane.epicId === undefined, epic, open: lane.open, done: lane.done, steps: lane.steps, kinds };
  return <EpicBoxView box={{ id: lane.id, x: 0, y: GROUP_HEAD_Y, w, h: GROUP_HEAD_H }} data={data} fold={fold} strip move={move} />;
}

/** A collapsed lane (bw-tujc): the same header control, without the per-bead bar (so it shows the open / done counts), at the node the layout placed. */
function CollapsedLane({ lane, epic, at, fold, move }: { lane: Lane; epic?: EpicRow; at: Box; fold: Fold; move?: Move }) {
  const data: EpicBox = { id: lane.id, title: lane.title, other: lane.epicId === undefined, epic, open: lane.open, done: lane.done, steps: lane.steps };
  return <EpicBoxView box={at} data={data} fold={fold} move={move} />;
}

/** A folded run of 4+ beads (bw-uczr.6): "N steps · a -> b", opening the chain back into its own member
 * beads on click. Dashed, like the Other box, so a glance at the border -- not just the text -- already
 * says "this hides something"; the full span is also the title/aria-label, since the card is too small to
 * spell it out in full. Hovering it (bw-gkqm.5) reveals the full path of any cross-epic edge attached to it.
 * Drawn by both the Dependencies view's beads level and, since bw-pter, the Graph view. */
export function ChainNodeView({ node, data, onExpand, onHover }: { node: Box; data: FoldedChain; onExpand: () => void; onHover: (id: string | undefined) => void }) {
  const span = `${shortId(data.from)} → ${shortId(data.to)}`;
  const title = `${data.steps} steps · ${span} (opens on click)`;
  return (
    <button
      type="button"
      class="dep-bead dep-chain"
      style={{ left: `${node.x}px`, top: `${node.y}px`, width: `${node.w}px`, height: `${node.h}px` }}
      title={title}
      aria-label={title}
      onClick={onExpand}
      onPointerEnter={() => onHover(data.id)}
      onPointerLeave={() => onHover(undefined)}
    >
      <span class="codicon codicon-list-ordered" aria-hidden="true" />
      <span class="bid">{data.steps} steps</span>
      <span class="word">{span}</span>
    </button>
  );
}

/** The state icon (bw-zwhb): a distinct SHAPE per kind, so greyscale still tells them apart -- hollow ring, spinning ring, filled disc, dashed ring, filled disc with a cross, faint filled disc with a tick. */
function KindIcon({ kind }: { kind: CardKind }) {
  return <span class={`kind-icon kind-${KIND_SHAPE[kind]}`} aria-hidden="true" />;
}

/** A running card's progress (bw-zwhb): M segments with the current one pulsing when the activity reports a step total, a sweeping bar when it does not. */
function ProgressBar({ progress }: { progress: CardProgress }) {
  if (progress.mode === 'known') {
    return (
      <span class="progress-segs" aria-hidden="true">
        {Array.from({ length: progress.total }, (_, n) => (
          <i key={n} class={`progress-seg ${n + 1 < progress.step ? 'done' : n + 1 === progress.step ? 'current' : 'future'}`} />
        ))}
      </span>
    );
  }
  return (
    <span class="progress-track" aria-hidden="true">
      <i class="progress-sweep" />
    </span>
  );
}

/** The rev-4 card, redesigned (bw-zwhb); also drawn by the Dependencies view's beads level (bw-uczr.13, depGraph.tsx). */
export function Card({
  c,
  at,
  now,
  onSelect,
  onPeek,
  onRightClick,
  onHover,
  tabIndex,
  onKeyDown,
  cardRef,
  showCritical,
  dim,
  pending,
  failure,
}: {
  c: LaneCard;
  /** Canvas position. Unset draws the card in flow (the Now tab, bw-byxb): the same card, laid out by its container. */
  at?: { x: number; y: number };
  /** Clock reading for {@link ageStamp} (bw-jzjz.2); the page ticks this once a minute (bw-ypkh.1) while any card has `activity`. */
  now: number;
  onSelect: Select;
  /** Double-click opens Peek. */
  onPeek: Select;
  /** Right-click selects the card, on the right-button press: the native menu's own event (bw-jxcp) stays untouched. */
  onRightClick: Select;
  /** The card under the pointer, for the S / Space / Enter / Esc keys; undefined when it leaves. */
  onHover: (id: string | undefined) => void;
  tabIndex: number;
  onKeyDown: (e: KeyboardEvent) => void;
  cardRef: (el: HTMLButtonElement | null) => void;
  showCritical: boolean;
  /** Outside the spotlight: drawn at opacity .25, never moved. */
  dim: boolean;
  /** Pending sling (bw-xuhh): set from the instant Sling fires until the model shows this card's new state. */
  pending?: PendingEntry;
  /** The last sling's refusal reason (bw-xuhh AC6), shown inline until the card is slung again; never set while `pending` is. */
  failure?: string;
}) {
  const title = cardTitle(c);
  const activity = pending || failure ? undefined : c.activity;
  const stamp = activity ? ageStamp(now, activity.lastOutputAt) : undefined;
  const running = c.kind === 'running' && !pending && !failure;
  // A reported phase describes a live session only (bw-jjgt): a verifying or merging card has no step N of 8.
  const progress = progressOf(c.state === 'in-session' || c.state === 'retrying' ? c.phase : undefined);

  const cls = [
    'card',
    at ? '' : 'in-flow',
    `attn-${c.attention}`,
    `grp-${c.group}`,
    `state-${c.state}`,
    `kind-${c.kind}`,
    c.onPath ? 'on-path' : '',
    c.onDownstream ? 'on-downstream' : '',
    showCritical && c.onCriticalPath ? 'critical' : '',
    c.selected ? 'selected' : '',
    dim ? 'dim' : '',
    pending ? 'pending-sling' : '',
    failure ? 'sling-failed' : '',
    stamp ? 'has-activity' : '',
    running ? 'live' : '',
    stamp?.style === 'quiet' ? 'quiet' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const label = pending ? `Starting, ${c.id}, ${c.title}` : failure ? `Not started: ${failure}, ${c.id}, ${c.title}` : title;
  const stateLabel = pending ? (pending.phase ?? 'Starting…') : failure ? 'Not started' : running ? 'Running' : c.word;
  const ctx = contextProps(c.id, c.done ? undefined : (c.state as string), c.session, c.terminal === true, c.manualClaim === true, false, c.held === true, c.ended === true, c.stalled === true, c.neverStarted === true, c.stopped === true);
  const elapsed = c.elapsedMs !== undefined && ELAPSED_KINDS.has(c.kind) && !pending ? formatDuration(c.elapsedMs) : undefined;
  const meta = pending || failure ? undefined : metaLineOf({ kind: c.kind, waitingOn: c.waitingOn, unblocks: c.unblocks, state: c.state as string, ...(elapsed !== undefined ? { ago: `${elapsed} ago` } : {}) });
  // The newest three log lines, oldest first and dimmest (`lines` is newest first).
  const log = running && activity ? activity.lines.slice(0, 3).reverse() : [];
  // The ⋯ button and the live buttons are the card button's siblings (bw-hnwp: no nested interactive elements), placed over it.
  const body = (
    <>
    <button
      class={cls}
      // The size is the layout's own (bw-hgdz): the CSS reads these, so the drawn card cannot drift from CARD_W x CARD_H.
      style={{ ...(at ? { left: `${at.x}px`, top: `${at.y}px` } : {}), '--card-w': `${CARD_W}px`, '--card-h': `${CARD_H}px` }}
      title={label}
      aria-label={label}
      aria-pressed={c.selected}
      aria-busy={pending ? true : undefined}
      tabIndex={tabIndex}
      ref={cardRef}
      data-id={c.id}
      {...ctx}
      onClick={() => onSelect(c.id)}
      onDblClick={() => onPeek(c.id)}
      onPointerDown={(e) => e.button === 2 && onRightClick(c.id)}
      onPointerEnter={() => onHover(c.id)}
      onPointerLeave={() => onHover(undefined)}
      onKeyDown={onKeyDown}
      // Space is handled on keydown (Peek); keep the button from also clicking on keyup.
      onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
    >
      {c.breathing && !pending && <span class="edge-accent" aria-hidden="true" />}
      <span class="line1">
        <KindIcon kind={pending ? 'running' : failure ? 'failed' : c.kind} />
        <span class="cid">{shortId(c.id)}</span>
        <span class="dot" aria-hidden="true">·</span>
        <span class="state-label">{stateLabel}</span>
        {elapsed !== undefined && <span class="elapsed">{elapsed}</span>}
        {/* The ⋯ slot is always reserved, so the ID never shifts when the button appears. */}
        <span class="more-slot" aria-hidden="true" />
      </span>
      <span class="ctitle">{c.title}</span>
      {running ? (
        <span class="live-section">
          <span class="live-phase">
            <b class="phase-name">{liveNameOf(c)}</b>
            <span class="phase-step">{progressText(progress)}</span>
          </span>
          <ProgressBar progress={progress} />
          {log.length > 0 && (
            <span class="logbox">
              {log.map((line, n) => (
                <span key={n} class={`log-line log-${log.length - 1 - n}`}>
                  {line}
                </span>
              ))}
            </span>
          )}
        </span>
      ) : (
        <>
          {c.excerpt !== undefined && <span class="excerpt">{c.excerpt}</span>}
          {meta && <span class={`meta-line${meta.tone ? ` tone-${meta.tone}` : ''}`}>{meta.text}</span>}
        </>
      )}
    </button>
    <MoreActions context={ctx} shown={c.selected} tabIndex={tabIndex} class="card-more" {...(at ? { style: { left: `${at.x + CARD_W - 34}px`, top: `${at.y + 8}px` } } : {})} />
    </>
  );
  // In flow the card and its ⋯ sit in a positioned wrapper, the ⋯ placed by the CSS (.card-flow .card-more).
  return at ? body : <div class="card-flow">{body}</div>;
}


/**
 * The all-epic canvas (bw-pter): one box per epic, packed side by side, each holding its beads with a dependency
 * laid out as the Dependencies view lays them out, then the rest in a grid; a card's state is its own icon and
 * word, not its column. A scrolling viewport (bw-gptn) that opens at 1x and scrolls sideways when the canvas is wider
 * than the pane (bw-uktu): the wheel scrolls, Ctrl+wheel zooms at the pointer, drag pans, Fit shrinks the canvas to the
 * pane's width. Cards are a roving
 * tabindex: arrow keys move which one has it (`neighborTile`, pure geometry on the layout), Enter/Space
 * select (native `<button>` behaviour), Escape blurs back to the page.
 *
 * Peek (rev-4 §3, bw-vczt.7) replaces bw-pqcq's popover (human, 2026-10-09): one popover on the selected card,
 * opened by a click (which selects), Space, a double-click or Peek in the context menu, and closed by Space, Esc, its
 * close button or a click outside. No verb buttons: the card's context menu has them. It is placed by the README
 * rule (`peekPlacement`) and drawn at 340 viewport px (`peekOnScreen`), so it stays readable at any zoom. The keys
 * (`cardKeyAction`) act on the hovered card, else the focused one, and never while focus is in an input.
 */
function Canvas({
  lanes,
  scopeId,
  selected: column,
  epics,
  onSelect: select,
  onSling,
  onOpen,
  peekRequest,
  reveal,
  spotlight,
  showDone,
  showCritical,
  fits,
  pending,
  failures,
  onAction,
  collapsed,
  onToggleCollapse,
  onReorder,
}: {
  lanes: LanesView;
  /** The lanes collapsed to one box (bw-tujc) and the toggle that writes the page state. */
  collapsed: readonly string[];
  onToggleCollapse: (laneId: string) => void;
  /** A lane head's move (bw-jxpx): the epic and where it now sits among the epic lanes; the host rewrites its stack rank only. */
  onReorder?: (id: string, to: Neighbours) => void;
  /** Peek's actions (bw-zwhb); the card face has no buttons (bw-cfwm), its verbs are in the context menu and ⋯. */
  onAction: CardAction;
  /** The bead a Show in graph scope centres on (bw-vkgh.3): a new scope starts at the top-left at the reader's zoom (bw-uktu), like a new epic focus. */
  scopeId?: string;
  selected?: BeadColumn;
  epics: EpicRow[];
  onSelect: Select;
  /** S on a ready card. */
  onSling: Select;
  /** Enter: open the bead's tab. */
  onOpen: Select;
  peekRequest?: PeekRequest;
  reveal: Reveal;
  spotlight: Spotlight;
  showDone: boolean;
  showCritical: boolean;
  /** Fit presses so far: each change fits. */
  fits: number;
  /** Pending sling (bw-xuhh): which cards are mid-sling, and their current phase text. */
  pending: PendingMap;
  /** Pending sling (bw-xuhh AC6): which cards' last sling was refused, and why. */
  failures: FailureMap;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // bw-gptn: `cam` places the canvas in a box as tall as the whole scaled graph. The page's scrolling pane scrolls it
  // vertically (a plain wheel, natively); the box itself scrolls only sideways, when zoomed in past the width, and
  // `scrollLeft` mirrors that for Peek.
  // bw-uktu: it opens at 1x and stays at the reader's zoom; only Fit shrinks it to the pane.
  const [cam, setCam] = useState<Camera>(openCamera);
  // Scrolls to apply once the box has been resized for a new `cam` (Ctrl+wheel, Fit), and a card to bring on screen
  // then; the latest camera, for wheel events that arrive before the render.
  const pendingScroll = useRef<{ left?: number; top?: number; card?: string } | null>(null);
  const camNow = useRef(cam);
  camNow.current = cam;
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [peek, setPeek] = useState<string | undefined>(undefined);
  const [hovered, setHovered] = useState<string | undefined>(undefined);
  const peekEvent = (ev: PeekEvent) => setPeek((open) => nextPeek(open, ev));
  // A click selects and opens Peek; Peek shows once the host has posted that bead as the selection.
  const onSelect = (id: string) => {
    peekEvent({ type: 'select', id });
    select(id);
  };
  const onPeek = (id: string) => {
    peekEvent({ type: 'doubleClick', id });
    select(id);
  };
  // Right-click selects without opening Peek; an open Peek on another card would be left behind, so it closes.
  const onRightClick = (id: string) => {
    if (peek !== id) {
      peekEvent({ type: 'outsideClick' });
    }
    select(id);
  };
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusedId, setFocusedId] = useState<string | undefined>(undefined);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) {
      return;
    }
    const watch = new ResizeObserver(([entry]) => setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // The layout and every line through the Dependencies view's router (bw-pter), in graph space: computed when the
  // graph's structure changes (which beads, which lines), never per selection, hover, pan or zoom,
  // so the camera can never move a line. elkjs is its own chunk, loaded on first use.
  // Long one-blocker-one-dependent runs fold into one "N steps" node, as the Dependencies view folds them (bw-pter,
  // human: one 18-step chain otherwise made the canvas ~8,700px wide); a selected bead, one that needs you, or a done
  // one (the Dependencies view folds open beads only) never folds.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const unfolded = graphLayoutInputs(lanes, showDone);
  const keep = new Set(lanes.lanes.flatMap((l) => [...l.columns.flat(), ...l.plan, ...l.doneCards]).filter((c) => c.selected || c.group === 'you' || c.done).map((c) => c.id));
  // A collapsed lane is one box in place of its beads, its lines summed per box pair (bw-tujc); a bead next to such a box
  // stays a bead, so no folded chain swallows an end of a counted line.
  const shut = collapseEpics(unfolded.beads, unfolded.edges, new Set(collapsed));
  const boxLines = shut.edges.filter((x) => collapsedEpicOf(x.from) !== undefined || collapsedEpicOf(x.to) !== undefined);
  const nextToBox = new Set(boxLines.flatMap((x) => [x.from, x.to]));
  const counted = new Map(boxLines.map((x): [string, number] => [`${x.from}>${x.to}`, x.count]));
  const folded = foldChains(shut.beads, shut.edges, { neverFold: (id) => keep.has(id) || nextToBox.has(id) || collapsedEpicOf(id) !== undefined, expanded });
  const inputs = { groups: unfolded.groups, beads: folded.beads, edges: folded.edges };
  const chainAt = new Map(folded.chains.map((c): [string, FoldedChain] => [c.id, c]));
  const structure = JSON.stringify(inputs);
  // Tagged with the structure it was laid out for: until the next layout arrives, an older one is never drawn
  // against the newer cards (its lines would name beads no longer on the canvas).
  const [placed, setPlaced] = useState<{ structure: string; layout: GraphViewLayout<LayoutEdge> } | 'error' | undefined>(undefined);
  // bw-uktu: the grid of beads with no dependency wraps at the pane's width as it is when the layout is computed, so
  // the layout waits for the pane to be measured. A later resize alone does not lay out again: nothing moves under the reader.
  const measured = size.w > 0;
  useEffect(() => {
    if (!measured) {
      return;
    }
    let cancelled = false;
    loadDependencyLayout()
      .then((mod) => mod.layoutGraphView(inputs.groups, inputs.beads, inputs.edges, size.w))
      .then((layout) => !cancelled && setPlaced({ structure, layout }))
      .catch(() => !cancelled && setPlaced('error'));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, measured]);
  const routed = typeof placed === 'object' && placed.structure === structure ? placed.layout : undefined;
  // What the camera, the arrow keys and Peek place against: the canvas size and each card's top-left.
  const layout = useMemo(
    // A folded chain is no card: the arrow keys and Peek skip it.
    () => ({ width: routed?.width ?? 0, height: routed?.height ?? 0, cards: new Map<string, PlacedTile>((routed?.nodes ?? []).filter((n) => !chainAt.has(n.id) && collapsedEpicOf(n.id) === undefined).map((n) => [n.id, { x: n.x, y: n.y }])) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routed],
  );
  // Show Bead… scrolls to a card, or to an epic's lane when the id is an epic's (bw-spbf: an epic has no card).
  const revealAt = revealTargets(layout.cards, (routed?.groups ?? []).map((g) => ({ id: g.id, epicId: lanes.lanes.find((l) => l.id === g.id)?.epicId, x: g.x, y: g.y })));
  /** The epic whose lane the last Show Bead… landed on: its lane is outlined until the reader picks something else. */
  const [markedEpic, setMarkedEpic] = useState<string | undefined>(undefined);
  const cards = new Map<string, LaneCard>();
  const targets = new Map<string, Target>();
  for (const l of lanes.lanes) {
    [...l.columns.flat(), ...l.plan, ...(showDone ? l.doneCards : [])].forEach((c) => {
      cards.set(c.id, c);
      targets.set(c.id, { laneId: l.id, group: c.group });
    });
  }
  // A collapsed lane's box lights and dims with the lane's first card.
  for (const x of shut.boxes) {
    const first = targets.get(x.members.find((m) => targets.has(m)) ?? '');
    if (first) {
      targets.set(x.id, first);
    }
  }
  // A folded chain lights and dims with its first bead, in its own epic.
  for (const c of folded.chains) {
    const first = targets.get(c.from);
    if (first) {
      targets.set(c.id, first);
    }
  }
  const hasActivity = [...cards.values()].some((c) => c.activity !== undefined);
  const [now, setNow] = useState(() => Date.now());
  // The age stamp ticks on a timer (bw-jzjz.2), not on data refresh: only running while a card has activity to
  // date. Once a minute, not once a second (bw-ypkh.1): the stamp is minute-granular, so a faster tick would
  // only burn cycles re-rendering text that cannot have changed.
  useEffect(() => {
    if (!hasActivity) {
      return;
    }
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [hasActivity]);
  const selected = [...cards.values()].find((c) => c.selected)?.id;
  // A selection lights exactly the selected bead's own lines (bw-pter, as the Dependencies view does since bw-trds.3).
  const direct = (from: string, to: string): boolean => selected !== undefined && (from === selected || to === selected);
  const criticalEdges = new Set(lanes.edges.filter((e) => e.onCriticalPath).map((e) => `${e.from}>${e.to}`));
  const laneTitle = new Map(lanes.lanes.map((l) => [l.id, l.title]));
  // Falls back to the first card when nothing has roving focus yet, or the focused id no longer exists.
  const effectiveFocus = focusedId !== undefined && layout.cards.has(focusedId) ? focusedId : firstCard(layout.cards);
  const scope = scopeId !== undefined ? `hop:${scopeId}` : lanes.lanes.length === 1 ? lanes.lanes[0].id : '';
  // A new scope starts with every long chain folded again.
  useEffect(() => setExpanded(new Set()), [scope]);

  // Reordering epics from their lane heads (bw-jxpx): the lanes are one vertical stack in stack-rank order, so a lane's
  // neighbours are the lanes above and below it. The No epic lane has no rank and no control.
  const epicLaneIds = lanes.lanes.flatMap((l) => (l.epicId !== undefined ? [l.epicId] : []));
  const dragging = useRef<string | undefined>(undefined);
  const moveOf = (epicId: string | undefined): Move | undefined =>
    onReorder && epicId !== undefined
      ? {
          onMove: (direction) => {
            const to = moveNeighbours(direction, epicLaneIds, epicId);
            if (to) {
              onReorder(epicId, to);
            }
          },
          onDragStart: () => {
            dragging.current = epicId;
          },
          onDragEnd: () => {
            dragging.current = undefined;
          },
        }
      : undefined;
  const onLaneDragOver = (ev: DragEvent) => {
    if (dragging.current !== undefined) {
      ev.preventDefault();
    }
  };
  const onLaneDrop = (ev: DragEvent) => {
    const id = dragging.current;
    dragging.current = undefined;
    if (id === undefined || !onReorder) {
      return;
    }
    ev.preventDefault();
    const rows = epicLaneIds.flatMap((epicId) => {
      const r = (ev.currentTarget as HTMLElement).querySelector(`.dep-box[data-epic="${epicId}"]`)?.getBoundingClientRect();
      return r ? [{ id: epicId, top: r.top, bottom: r.bottom }] : [];
    });
    const to = dropNeighbours(ev.clientY, rows, id);
    if (to.before !== undefined || to.after !== undefined) {
      onReorder(id, to);
    }
  };

  const [, rerender] = useState(0);
  /** The page's scrolling pane: it scrolls the graph box vertically. */
  const pane = () => viewportRef.current?.closest<HTMLElement>('.page-scroll') ?? null;
  const placeCam = (c: Camera) => {
    camNow.current = c;
    setCam(c);
  };
  /** Scroll after the next render, once the box is sized for the camera: scrolling earlier would be clamped. */
  const scrollLater = (s: { left?: number; top?: number; card?: string }) => {
    pendingScroll.current = { ...pendingScroll.current, ...s };
    rerender((n) => n + 1);
  };
  /** Bring card `id` fully on screen after the next render, scrolling the least. */
  const scrollToCard = (id: string) => scrollLater({ card: id });

  // A card focused by the arrow keys is scrolled on screen natively: keep it out from under the frozen header.
  useLayoutEffect(() => {
    const p = pane();
    const head = viewportRef.current?.closest('main.graph')?.querySelector<HTMLElement>('.graph-sticky');
    if (p && head) {
      p.style.scrollPaddingTop = `${head.offsetHeight}px`;
    }
  });
  useEffect(() => {
    const p = pane();
    return () => p?.style.removeProperty('scroll-padding-top');
  }, []);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    const p = pane();
    const todo = pendingScroll.current;
    if (!todo || !vp || !p) {
      return;
    }
    pendingScroll.current = null;
    if (todo.left !== undefined) {
      vp.scrollLeft = todo.left;
    }
    if (todo.top !== undefined) {
      p.scrollTop = todo.top;
    }
    if (todo.card !== undefined) {
      // On screen: the box's width, and the pane's height below the frozen header.
      const pr = p.getBoundingClientRect();
      const top = pr.top + (vp.closest('main.graph')?.querySelector<HTMLElement>('.graph-sticky')?.offsetHeight ?? 0);
      const onScreenNow = { scale: cam.scale, x: cam.x - vp.scrollLeft, y: vp.getBoundingClientRect().top - top + cam.y };
      const moved = scrollTileIntoView(onScreenNow, revealAt, todo.card, vp.clientWidth, pr.top + p.clientHeight - top);
      vp.scrollLeft -= moved.x - onScreenNow.x;
      p.scrollTop -= moved.y - onScreenNow.y;
    }
  });

  // Fit the width (bw-pdhb: at most 1x, left-aligned in a wide box) only when Fit is pressed (bw-uktu), once a layout
  // is drawn. A new scope, a pane resize (panel, splitter, window zoom), Show done and a data change all keep the
  // reader's zoom: fitting on those shrank every card whenever one epic box was wider than the pane.
  const needFit = useRef(false);
  const fitsSeen = useRef(fits);
  useEffect(() => {
    if (fits !== fitsSeen.current) {
      fitsSeen.current = fits;
      needFit.current = true;
    }
  }, [fits]);
  useEffect(() => {
    if (needFit.current && size.w > 0 && layout.width > 0) {
      needFit.current = false;
      placeCam(fitCamera(layout, size.w, window.innerHeight));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fits, size.w, layout]);
  // A new scope and Show done draw a different graph: its first layout is not anchored to the old one's cards.
  const startOver = useRef(true);
  useEffect(() => {
    startOver.current = true;
  }, [scope, showDone]);
  useEffect(() => {
    if (startOver.current && layout.width > 0) {
      startOver.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, showDone, layout]);

  // Across a new layout that is not a refit (bw-mysd.4): the anchor card -- the selected one, else the focused one, else
  // the topmost visible -- stays at the same place on screen, so cards inserted above do not shift what the reader looked at.
  const drawnCards = useRef<ReadonlyMap<string, PlacedTile>>(new Map());
  useLayoutEffect(() => {
    const before = drawnCards.current;
    if (layout.cards.size === 0) {
      return;
    }
    drawnCards.current = layout.cards;
    const vp = viewportRef.current;
    const p = pane();
    if (needFit.current || startOver.current || !vp || !p || before.size === 0) {
      return;
    }
    const inBoth = (id: string) => before.has(id) && layout.cards.has(id);
    const vpTop = vp.getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop;
    const seen = p.scrollTop - vpTop;
    const topmost = [...before.entries()]
      .filter(([id, at]) => inBoth(id) && cam.y + at.y * cam.scale + CARD_H * cam.scale > seen)
      .sort((a, b) => a[1].y - b[1].y || a[1].x - b[1].x)[0]?.[0];
    const anchor = [selected, focusedId].find((id) => id !== undefined && inBoth(id)) ?? topmost;
    if (anchor === undefined) {
      return;
    }
    const was = { left: vp.scrollLeft, top: p.scrollTop };
    const next = anchorScroll(cam.scale, was, before.get(anchor), layout.cards.get(anchor));
    vp.scrollLeft = next.left;
    p.scrollTop = next.top;
  }, [layout]);

  // A focused card whose canvas was redrawn for a new layout is focused again (bw-mysd.4).
  // The render that takes the canvas down still sees the DOM as it was: a card holding focus then is the one to give it back to.
  const hadFocus = useRef<string | undefined>(undefined);
  const wasDrawn = useRef(false);
  if (!routed && wasDrawn.current) {
    hadFocus.current = [...cardRefs.current.entries()].find(([, el]) => el === document.activeElement)?.[0];
  }
  useLayoutEffect(() => {
    if (routed && !wasDrawn.current && hadFocus.current !== undefined) {
      cardRefs.current.get(hadFocus.current)?.focus();
    }
    if (routed) {
      hadFocus.current = undefined;
    }
    wasDrawn.current = routed !== undefined;
  });

  // A new scope, and Fit, start at the top-left. Only Fit changes the zoom (the effect above).
  useEffect(() => {
    scrollLater({ left: 0, top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, fits]);

  // The selected bead's card is brought on screen and focused once per selection, as soon as it is laid out (bw-umqu): a
  // view switched to with a bead already selected has no layout yet when this first runs, so it waits for the cards.
  const landedOn = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!selected) {
      landedOn.current = undefined;
    } else if (size.w > 0 && layout.cards.has(selected) && landedOn.current !== selected) {
      landedOn.current = selected;
      scrollToCard(selected);
      setFocusedId(selected);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, size.w, layout.cards.has(selected ?? '')]);

  useEffect(() => {
    if (focusedId !== undefined) {
      cardRefs.current.get(focusedId)?.focus();
    }
  }, [focusedId]);

  // Peek is docked beside the board (bw-zwhb), not placed over it: it needs no canvas geometry.
  const peekOpen = peek !== undefined && column?.id === peek && layout.cards.has(peek);
  const content = scrollContent(layout, cam);
  const lastContent = useRef<{ width: number; height: number } | undefined>(undefined);
  if (routed) {
    lastContent.current = content;
  }

  /** Close Peek and give focus back to its card. */
  const closePeek = (ev: PeekEvent) => {
    const id = peek;
    peekEvent(ev);
    if (id !== undefined) {
      cardRefs.current.get(id)?.focus();
    }
  };

  useEffect(() => {
    if (peekRequest) {
      peekEvent({ type: 'menu', id: peekRequest.id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peekRequest?.n]);

  // Show Bead… (bw-twjg): scroll to and focus the requested card once per request, as soon as it is laid out.
  useEffect(() => {
    const id = revealDue(reveal.request, reveal.handled, revealAt);
    if (id !== undefined && size.w > 0) {
      reveal.done(reveal.request!.n);
      scrollToCard(id);
      if (layout.cards.has(id)) {
        setMarkedEpic(undefined);
        setFocusedId(id);
        cardRefs.current.get(id)?.focus();
      } else {
        setMarkedEpic(id);
      }
    }
  });

  // The document-level handlers read the latest render through this ref rather than re-binding on every one.
  const latest = useRef({ hovered, peek, cards: new Map<string, LaneCard>(), selected, closePeek, onSling, onOpen, select });

  // A plain wheel is left to the browser: it scrolls the pane. Ctrl+wheel (and a trackpad pinch, which arrives as one)
  // zooms the graph at the pointer, and stops there so the page-wide Ctrl+wheel zoom (zoom.ts) does not also fire.
  const onWheel = (e: WheelEvent) => {
    const vp = viewportRef.current;
    const p = pane();
    if (!vp || !p || !(e.ctrlKey || e.metaKey)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    // Scrolls still pending from a wheel event this frame have not moved the box yet: measure as if they had.
    const left = pendingScroll.current?.left ?? vp.scrollLeft;
    const top = pendingScroll.current?.top ?? p.scrollTop;
    const rect = vp.getBoundingClientRect();
    const boxTop = rect.top - (top - p.scrollTop);
    const c = camNow.current;
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, c.scale * (1 - e.deltaY * ZOOM_STEP)));
    // The box does not scroll vertically (top 0): the vertical shift zoomAt asks for is the pane's to make.
    const z = zoomAt(layout, c, { left, top: 0 }, size.w, e.clientX - rect.left, e.clientY - boxTop, next);
    placeCam(z.cam);
    scrollLater({ left: z.scroll.left, top: top + z.scroll.top });
  };

  const onPointerDown = (e: PointerEvent) => {
    const vp = viewportRef.current;
    const p = pane();
    // A press on a card, or on the box's own scrollbar, is not a pan.
    if (!vp || !p || (e.target as HTMLElement).closest('.card, .more-actions') || (e.target === vp && e.offsetY >= vp.clientHeight)) {
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, left: vp.scrollLeft, top: p.scrollTop, moved: false };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const vp = viewportRef.current;
    const p = pane();
    if (!drag.current || !vp || !p) {
      return;
    }
    const { x, y, left, top } = drag.current;
    drag.current.moved ||= Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 3;
    vp.scrollLeft = left - (e.clientX - x);
    p.scrollTop = top - (e.clientY - y);
  };
  const endDrag = () => {
    drag.current = null;
  };
  // A click on empty canvas (a press that did not pan) closes Peek.
  const onPointerUp = () => {
    if (drag.current && !drag.current.moved) {
      peekEvent({ type: 'outsideClick' });
    }
    endDrag();
  };

  const moveFocus = (id: string, dir: GraphDirection) => {
    const next = neighborTile(layout.cards, id, dir);
    if (next) {
      setFocusedId(next);
      // The docked Peek follows the arrows (bw-zwhb): with it open, the next card becomes the selection and Peek shows it.
      const peekFollows = peek !== undefined;
      if (peekFollows) {
        onSelect(next);
      }
    }
  };

  const KEYS: Record<string, GraphDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  const keyHandlerFor = (id: string) => (e: KeyboardEvent) => {
    // Shift+F10 opens the card's native context menu (bw-zwhb, bw-jxcp: native, no messages), from its ⋯ button.
    if (e.key === 'F10' && e.shiftKey) {
      e.preventDefault();
      const more = cardRefs.current.get(id)?.nextElementSibling;
      if (more instanceof HTMLElement && more.classList.contains('more-actions')) {
        openNativeMenu(more);
      }
      return;
    }
    const dir = KEYS[e.key];
    if (dir) {
      e.preventDefault();
      moveFocus(id, dir);
    }
  };

  latest.current = { hovered, peek, cards, selected, closePeek, onSling, onOpen, select };
  useEffect(() => {
    // S, Space, Enter and Esc on the hovered card, else the focused one (rev-4 §3).
    const onKey = (e: KeyboardEvent) => {
      const now = latest.current;
      const active = document.activeElement as HTMLElement | null;
      const focusedCard = active?.closest<HTMLElement>('.card') ?? null;
      const id = now.hovered ?? focusedCard?.dataset.id;
      const card = id !== undefined ? now.cards.get(id) : undefined;
      // Space and Enter on another focused control (Fit, a link in Peek, its close button) are that control's.
      const onControl = active !== null && focusedCard === null && /^(BUTTON|A)$/.test(active.tagName) && (e.key === ' ' || e.key === 'Enter');
      const action = cardKeyAction(e.key, {
        inInput: isInput(active) || onControl,
        mods: e.ctrlKey || e.metaKey || e.altKey,
        card: card && { state: card.done ? 'closed' : card.state },
        peekOpen: now.peek !== undefined,
      });
      if (action === undefined || (id === undefined && action !== 'close')) {
        return;
      }
      if (action === 'close') {
        if (now.peek !== undefined) {
          e.preventDefault();
          now.closePeek({ type: 'escape' });
        } else if (e.key === 'Escape') {
          // Nothing to close: Escape leaves the canvas, as before.
          focusedCard?.blur();
        }
        return;
      }
      e.preventDefault();
      if (action === 'sling') {
        now.onSling(id!);
      } else if (action === 'togglePeek') {
        if (now.selected !== id) {
          now.select(id!);
        }
        setPeek((open) => nextPeek(open, { type: 'space', id: id! }));
      } else {
        now.select(id!);
        now.onOpen(id!);
      }
    };
    // A press anywhere outside the graph closes Peek; inside it, the canvas and the cards decide.
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.('.tree-toolbar')) {
        setPeek((open) => nextPeek(open, { type: 'outsideClick' }));
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, []);

  return (
    <div class="tree-toolbar">
      <div class="tree-frame">
        <div
          class="tree-viewport"
          ref={viewportRef}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={endDrag}
        >
          {!routed && placed !== 'error' && lastContent.current === undefined && <p class="note">Laying out the beads…</p>}
          {placed === 'error' && <p class="note">Could not load the graph layout.</p>}
          {/* While a new layout is computed the box keeps the last one's extent, so the page's scroll is not clamped away (bw-mysd.4). */}
          {size.w > 0 && !routed && lastContent.current && <div class="canvas-scroll" style={{ width: `${lastContent.current.width}px`, height: `${lastContent.current.height}px` }} />}
          {size.w > 0 && routed && (
            <div class="canvas-scroll" style={{ width: `${content.width}px`, height: `${content.height}px` }}>
              <div class="canvas-surface" style={{ width: `${layout.width}px`, height: `${layout.height}px`, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})` }} onDragOver={onLaneDragOver} onDrop={onLaneDrop}>
                {routed.groups.map((box) => {
                  const lane = lanes.lanes.find((l) => l.id === box.id);
                  const isShut = collapsed.includes(box.id);
                  const fold: Fold = { collapsed: isShut, onToggle: () => onToggleCollapse(box.id) };
                  return (
                    lane && (
                      <section key={box.id} class={`lane${isShut ? ' collapsed' : ''}${laneLit(spotlight, box.id) ? '' : ' dim'}${lane.epicId !== undefined && lane.epicId === markedEpic ? ' marked' : ''}`} style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }} aria-label={lane.title}>
                        {!isShut && <LaneHead lane={lane} epic={epics.find((e) => e.id === lane.epicId)} fold={fold} w={box.w} move={moveOf(lane.epicId)} />}
                      </section>
                    )
                  );
                })}
                {/* The Dependencies view's own edge layer (bw-pter): routed in-epic lines with shared stems and one
                    arrowhead per bead, cross-epic lines as a labelled stub at each end until hovered or selected. */}
                <svg class="edges dep-edges" width={layout.width} height={layout.height} aria-hidden="true">
                  <DepBeadEdges
                    edges={routed.edges}
                    groupBoxes={routed.groups}
                    groupOf={(id) => targets.get(id)?.laneId}
                    routes={routed.routes}
                    dim={(from, to) => !edgeLit(spotlight, targets.get(from)!, targets.get(to)!) || (selected !== undefined && !direct(from, to))}
                    lit={direct}
                    critical={(from, to) => showCritical && criticalEdges.has(`${from}>${to}`)}
                    revealed={(from, to) => hovered === from || hovered === to || direct(from, to)}
                    countOf={(from, to) => counted.get(`${from}>${to}`)}
                    labelOf={(id) => `${chainAt.has(id) ? `${chainAt.get(id)!.steps} steps` : shortId(id)} · ${laneTitle.get(targets.get(id)?.laneId ?? '') ?? ''}`}
                  />
                  {/* Implied lines (bw-ubdh): hidden at rest, drawn dotted while the selected bead is an end of one. */}
                  <DepBeadEdges
                    implied
                    edges={impliedAt(selected, routed.implied)}
                    groupBoxes={routed.groups}
                    groupOf={(id) => targets.get(id)?.laneId}
                    dim={() => false}
                    lit={direct}
                    revealed={() => true}
                    labelOf={shortId}
                  />
                </svg>
                {routed.nodes.map((node) => {
                  const shutLane = collapsedEpicOf(node.id);
                  const lane = shutLane !== undefined ? lanes.lanes.find((l) => l.id === shutLane) : undefined;
                  if (lane) {
                    return <CollapsedLane key={node.id} lane={lane} epic={epics.find((e) => e.id === lane.epicId)} at={node} fold={{ collapsed: true, onToggle: () => onToggleCollapse(lane.id) }} move={moveOf(lane.epicId)} />;
                  }
                  const chain = chainAt.get(node.id);
                  return chain && <ChainNodeView key={node.id} node={node} data={chain} onExpand={() => setExpanded(new Set([...expanded, chain.id]))} onHover={setHovered} />;
                })}
                {[...cards.values()].filter((c) => layout.cards.has(c.id)).map((c) => (
                  <Card
                    key={c.id}
                    c={c}
                    at={layout.cards.get(c.id)!}
                    now={now}
                    onSelect={onSelect}
                    onPeek={onPeek}
                    onRightClick={onRightClick}
                    onHover={setHovered}
                    showCritical={showCritical}
                    dim={!lit(spotlight, targets.get(c.id)!)}
                    pending={pending[c.id]}
                    failure={failures[c.id]}
                    tabIndex={effectiveFocus === c.id ? 0 : -1}
                    onKeyDown={keyHandlerFor(c.id)}
                    cardRef={(el) => {
                      if (el) {
                        cardRefs.current.set(c.id, el);
                      } else {
                        cardRefs.current.delete(c.id);
                      }
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Docked (bw-zwhb): a panel right of the board that drops below it when narrow; it follows the selection. */}
      {peekOpen && column && cards.has(column.id) && (
        <div
          class="peek docked"
          role="dialog"
          aria-label={`Peek: ${column.id}, ${column.stateLabel.toLowerCase()}`}
          {...contextProps(column.id, column.state, column.session, column.terminal === true, column.manualClaim, false, column.held, column.ended === true, column.stalled === true, column.neverStarted === true, column.stopped === true)}
        >
          <Peek column={column} epics={epics} card={cards.get(column.id)!} onClose={() => closePeek({ type: 'closeButton' })} onSelect={onSelect} onSling={onSling} onOpen={onOpen} onAction={onAction} />
        </div>
      )}
    </div>
  );
}

/** The top-left card: the roving-focus entry point before anything is focused. */
function firstCard(cards: ReadonlyMap<string, { x: number; y: number }>): string | undefined {
  let best: [string, { x: number; y: number }] | undefined;
  for (const entry of cards) {
    if (!best || entry[1].y < best[1].y || (entry[1].y === best[1].y && entry[1].x < best[1].x)) {
      best = entry;
    }
  }
  return best?.[0];
}

export function BeadGraph({
  lanes,
  scope,
  onClearScope,
  selected,
  epics,
  spotlight,
  onSelect,
  onSling,
  onOpen,
  peekRequest,
  reveal,
  pending = NO_PENDING,
  failures = NO_FAILURE,
  onAction,
  collapsed = [],
  onToggleCollapse = () => {},
  onSetCollapsed = () => {},
  onReorder,
}: {
  /** Replaces the whole collapsed list (the toolbar's Collapse all / Expand all, bw-wxtv). */
  onSetCollapsed?: (next: string[]) => void;
  /** The lanes collapsed to one box (bw-tujc), by lane id, and the toggle that writes the page state. */
  collapsed?: readonly string[];
  onToggleCollapse?: (laneId: string) => void;
  /** Lane-head reorder (bw-jxpx): the moved epic's new neighbours; absent, the heads carry no move control. */
  onReorder?: (id: string, to: Neighbours) => void;
  lanes: LanesView;
  /** Set while the Graph shows one bead and its one hop (the Now tab's Show in graph, bw-vkgh.3): `lanes` is already narrowed to it. */
  scope?: GraphScope;
  /** Show all: back to every bead. */
  onClearScope: () => void;
  selected?: BeadColumn;
  epics: EpicRow[];
  spotlight: Spotlight;
  onSelect: Select;
  onSling: Select;
  onOpen: Select;
  peekRequest?: PeekRequest;
  reveal: Reveal;
  /** Pending sling (bw-xuhh): which cards are mid-sling, and their current phase text. */
  pending?: PendingMap;
  /** Pending sling (bw-xuhh AC6): which cards' last sling was refused, and why. */
  failures?: FailureMap;
  /** Card and Peek buttons (bw-zwhb). */
  onAction: CardAction;
}) {
  const [showCritical, setShowCritical] = useState(false);
  const [showDone, setShowDone] = useState(false);
  // Fit is in the header, the camera in the canvas: each press counts up and the canvas fits on the change.
  const [fits, setFits] = useState(0);
  // bw-umqu: a closed bead Show Bead… names, or the selected one, turns Show done on so its card is drawn.
  useEffect(() => {
    if (!showDone && [reveal.request?.id, selected?.id].some((id) => id !== undefined && revealNeeds(lanes.lanes, id, []).showDone)) {
      setShowDone(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal.request?.n, selected?.id]);
  const hasClosed = lanes.lanes.some((l) => l.doneCards.length > 0);
  const empty = lanes.lanes.every((l) => l.columns.every((c) => c.length === 0) && l.plan.length === 0 && (!showDone || l.doneCards.length === 0));
  return (
    <main class="graph" aria-label="Bead graph">
      {/* Frozen at the top of the scrolling pane while the graph scrolls under it (bw-gptn). */}
      <div class="graph-sticky">
        <div class="graph-head">
          {scope && (
            <span class="graph-scope" role="status">
              Showing {scope.id} and its one hop ({scope.ids.length - 1} bead{scope.ids.length === 2 ? '' : 's'})
              <button type="button" class="secondary" onClick={onClearScope}>
                Show all
              </button>
            </span>
          )}
          {lanes.criticalPath.length > 0 && (
            <button class="secondary critical-toggle" aria-pressed={showCritical} onClick={() => setShowCritical(!showCritical)}>
              Critical path
            </button>
          )}
          {hasClosed && (
            <label class="show-done">
              <input type="checkbox" checked={showDone} onChange={(e) => setShowDone((e.target as HTMLInputElement).checked)} />
              Show done
            </label>
          )}
          {!empty && <CollapseAllToggle ids={lanes.lanes.map((l) => l.id)} collapsed={collapsed} onSet={onSetCollapsed} />}
          {!empty && (
            <button type="button" class="secondary fit" onClick={() => setFits((n) => n + 1)} aria-label="Fit the graph to the view">
              Fit
            </button>
          )}
        </div>
      </div>
      {empty ? <p class="note">No open beads.</p> : <Canvas lanes={lanes} scopeId={scope?.id} selected={selected} epics={epics} onSelect={onSelect} onSling={onSling} onOpen={onOpen} peekRequest={peekRequest} reveal={reveal} spotlight={spotlight} showDone={showDone} showCritical={showCritical} fits={fits} pending={pending} failures={failures} onAction={onAction} collapsed={collapsed} onToggleCollapse={onToggleCollapse} onReorder={scope ? undefined : onReorder} />}
    </main>
  );
}
