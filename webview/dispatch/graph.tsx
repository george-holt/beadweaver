import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { Camera, GraphDirection, LaneCard, LanesView } from '../../src/views/dispatchGraphModel';
import type { BeadColumn, EpicRow } from '../../src/views/dispatchPanelModel';
import { routeEdge } from '../../src/views/dispatchEdges';
import { type Spotlight, type Target, bandLit, edgeLit, laneLit, lit } from '../../src/views/dispatchSpotlight';
import { BeadWhy } from './components';
import {
  COLUMN_HEADER_Y,
  IDLE_CAMERA,
  LANE_COLUMN_X,
  MAX_SCALE,
  MIN_SCALE,
  fitCamera,
  laneInputs,
  layoutLanes,
  neighborTile,
  popoverAt,
  scrollTileIntoView,
} from '../../src/views/dispatchGraphModel';

type Select = (id: string) => void;

const ZOOM_STEP = 0.0015;
/** The popover's width (matches `.bead-pop` in dispatch.css); its height is measured once drawn. */
const POPOVER_W = 300;

/** rev-4 §2 column headers: a name, then what it means. */
const COLUMNS = [
  { name: 'Ready', sub: 'can start' },
  { name: 'In flight', sub: 'now' },
  { name: 'Next', sub: 'blocked by 1 step' },
  { name: 'Later', sub: '2+ steps' },
];

/** State, id, title, in that order (the ARIA label and the tooltip). */
function cardTitle(c: LaneCard): string {
  return `${c.word}, ${c.id}, ${c.title}`;
}

/** The card id without its `bw-` prefix (rev-4 §2 "Card anatomy"); the inspector keeps the full id. */
const shortId = (id: string): string => id.replace(/^bw-/, '');

function Card({
  c,
  at,
  onSelect,
  tabIndex,
  onKeyDown,
  cardRef,
  showCritical,
  dim,
}: {
  c: LaneCard;
  at: { x: number; y: number };
  onSelect: Select;
  tabIndex: number;
  onKeyDown: (e: KeyboardEvent) => void;
  cardRef: (el: HTMLButtonElement | null) => void;
  showCritical: boolean;
  /** Outside the spotlight: drawn at opacity .25, never moved. */
  dim: boolean;
}) {
  const title = cardTitle(c);
  const cls = [
    'card',
    `attn-${c.attention}`,
    `grp-${c.group}`,
    `state-${c.state}`,
    c.onPath ? 'on-path' : '',
    c.onDownstream ? 'on-downstream' : '',
    showCritical && c.onCriticalPath ? 'critical' : '',
    c.selected ? 'selected' : '',
    dim ? 'dim' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      class={cls}
      style={{ left: `${at.x}px`, top: `${at.y}px` }}
      title={title}
      aria-label={title}
      aria-pressed={c.selected}
      tabIndex={tabIndex}
      ref={cardRef}
      {...contextProps(c.id, c.done ? undefined : (c.state as string))}
      onClick={() => onSelect(c.id)}
      onKeyDown={onKeyDown}
    >
      <span class="line1">
        <span class={`codicon codicon-${c.icon}`} aria-hidden="true" />
        <span class="word">{c.word}</span>
        <span class="cid">{shortId(c.id)}</span>
      </span>
      <span class="ctitle">{c.title}</span>
    </button>
  );
}

/**
 * The all-epic canvas (rev-4 §2): a lane per epic, four depth columns, a Needs planning band under each
 * lane. Pan/zoom viewport (wheel zooms at the pointer, drag pans, Fit resets). Cards are a roving
 * tabindex: arrow keys move which one has it (`neighborTile`, pure geometry on the layout), Enter/Space
 * select (native `<button>` behaviour), Escape blurs back to the page.
 *
 * The selected card gets a popover beside it (bw-pqcq) saying why it is, or is not, ready (`BeadWhy`), with no
 * buttons: its verbs are on the card's context menu. It is placed in viewport px (`popoverAt`), so it stays
 * readable at any zoom and follows the card as the canvas pans. Escape, its close button or a click on empty
 * canvas dismisses it; clicking the card again brings it back.
 */
function Canvas({
  lanes,
  selected: column,
  epics,
  onSelect: select,
  spotlight,
  showDone,
  showCritical,
}: {
  lanes: LanesView;
  selected?: BeadColumn;
  epics: EpicRow[];
  onSelect: Select;
  spotlight: Spotlight;
  showDone: boolean;
  showCritical: boolean;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>(IDLE_CAMERA);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [popH, setPopH] = useState(200);
  const [dismissed, setDismissed] = useState<string | undefined>(undefined);
  const onSelect = (id: string) => {
    setDismissed(undefined);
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

  const layout = layoutLanes(laneInputs(lanes, showDone));
  // Routing samples every hop against every card, so it runs when the graph or the layout changes, not on each pan/zoom frame.
  const routes = useMemo(() => {
    const m = new Map<string, ReturnType<typeof routeEdge>>();
    for (const e of lanes.edges) {
      if (layout.cards.has(e.from) && layout.cards.has(e.to)) {
        m.set(`${e.from}>${e.to}`, routeEdge(e.from, e.to, layout.cards));
      }
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lanes, showDone]);
  const cards = new Map<string, LaneCard>();
  const targets = new Map<string, Target>();
  for (const l of lanes.lanes) {
    [...l.columns.flat(), ...l.plan, ...(showDone ? l.doneCards : [])].forEach((c) => {
      cards.set(c.id, c);
      targets.set(c.id, { laneId: l.id, group: c.group });
    });
  }
  const selected = [...cards.values()].find((c) => c.selected)?.id;
  // Falls back to the first card when nothing has roving focus yet, or the focused id no longer exists.
  const effectiveFocus = focusedId !== undefined && cards.has(focusedId) ? focusedId : layout.lanes.length > 0 ? firstCard(layout.cards) : undefined;
  const scope = lanes.lanes.length === 1 ? lanes.lanes[0].id : '';

  // Fit whenever the scope, the content size or the viewport changes; a selection always stays visible.
  useEffect(() => {
    if (size.w > 0 && size.h > 0) {
      setCam(fitCamera(layout, size.w, size.h));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, layout.height, size.w, size.h, showDone]);

  useEffect(() => {
    if (selected && size.w > 0 && size.h > 0) {
      setCam((c) => scrollTileIntoView(c, layout.cards, selected, size.w, size.h));
      setFocusedId(selected);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  useEffect(() => {
    if (focusedId !== undefined) {
      cardRefs.current.get(focusedId)?.focus();
    }
  }, [focusedId]);

  const popAnchor = selected !== undefined && column?.id === selected && dismissed !== selected ? layout.cards.get(selected) : undefined;
  const pop = popAnchor ? popoverAt(cam, popAnchor, { w: POPOVER_W, h: popH }, size.w, size.h) : undefined;

  useLayoutEffect(() => {
    const h = popRef.current?.offsetHeight;
    if (h !== undefined && h > 0 && h !== popH) {
      setPopH(h);
    }
  });

  const dismiss = () => {
    setDismissed(selected);
    if (selected !== undefined) {
      cardRefs.current.get(selected)?.focus();
    }
  };

  const fit = () => size.w > 0 && size.h > 0 && setCam(fitCamera(layout, size.w, size.h));

  const inPopover = (e: Event) => (e.target as HTMLElement).closest('.bead-pop') !== null;

  const onWheel = (e: WheelEvent) => {
    const el = viewportRef.current;
    if (!el || inPopover(e)) {
      return;
    }
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    setCam((c) => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, c.scale * (1 - e.deltaY * ZOOM_STEP)));
      const ratio = next / c.scale;
      return { scale: next, x: px - (px - c.x) * ratio, y: py - (py - c.y) * ratio };
    });
  };

  const onPointerDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('.card') || inPopover(e)) {
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!drag.current) {
      return;
    }
    const { x, y, cx, cy } = drag.current;
    drag.current.moved ||= Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 3;
    setCam((c) => ({ ...c, x: cx + (e.clientX - x), y: cy + (e.clientY - y) }));
  };
  const endDrag = () => {
    drag.current = null;
  };
  // A click on empty canvas (a press that did not pan) dismisses the popover.
  const onPointerUp = () => {
    if (drag.current && !drag.current.moved && pop) {
      setDismissed(selected);
    }
    endDrag();
  };

  const moveFocus = (id: string, dir: GraphDirection) => {
    const next = neighborTile(layout.cards, id, dir);
    if (next) {
      setFocusedId(next);
    }
  };

  const KEYS: Record<string, GraphDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  const keyHandlerFor = (id: string) => (e: KeyboardEvent) => {
    const dir = KEYS[e.key];
    if (dir) {
      e.preventDefault();
      moveFocus(id, dir);
    } else if (e.key === 'Escape' && !pop) {
      // With a popover open, Escape bubbles to the toolbar and dismisses it instead.
      (e.target as HTMLElement).blur();
    }
  };
  // Escape anywhere in the graph (a card, Fit, the popover) dismisses the popover first.
  const onToolbarKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && pop) {
      e.stopPropagation();
      dismiss();
    }
  };

  return (
    <div class="tree-toolbar" onKeyDown={onToolbarKeyDown}>
      <button type="button" class="secondary fit" onClick={fit} aria-label="Fit the graph to the view">
        Fit
      </button>
      <div
        class="tree-viewport"
        ref={viewportRef}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={endDrag}
      >
        {size.w > 0 && (
          <div class="canvas-surface" style={{ width: `${layout.width}px`, height: `${layout.height}px`, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})` }}>
            {COLUMNS.map((col, n) => (
              <h3 key={col.name} class="col-head" style={{ left: `${LANE_COLUMN_X[n]}px`, top: `${COLUMN_HEADER_Y}px` }}>
                <b>{col.name}</b> <span>{col.sub}</span>
              </h3>
            ))}
            {layout.lanes.map((pl) => {
              const lane = lanes.lanes.find((l) => l.id === pl.id)!;
              const meta = [lane.ident, `${lane.open} open`, lane.done > 0 ? `${lane.done} done` : '', lane.deferred > 0 ? `${lane.deferred} deferred` : ''].filter(Boolean).join(' · ');
              return (
                <section key={pl.id} class={`lane${laneLit(spotlight, pl.id) ? '' : ' dim'}`} style={{ top: `${pl.y}px`, height: `${pl.height}px` }} aria-label={lane.title}>
                  {lane.epicId !== undefined ? (
                    <h3 class="lane-head" {...contextProps(lane.epicId, undefined)}>
                      <b>{lane.title}</b> <span>{meta}</span>
                    </h3>
                  ) : (
                    <h3 class="lane-head">
                      <b>{lane.title}</b> <span>{meta}</span>
                    </h3>
                  )}
                  {pl.band && (
                    <div class={`band${bandLit(spotlight, pl.id) ? '' : ' dim'}`} style={{ left: `${pl.band.x}px`, top: `${pl.band.y - pl.y}px`, width: `${pl.band.width}px`, height: `${pl.band.height}px` }}>
                      <span class="band-head">
                        <span class="codicon codicon-checklist" aria-hidden="true" /> <b>Needs planning</b> <span>{lane.plan.length}</span>
                      </span>
                    </div>
                  )}
                </section>
              );
            })}
            <svg class="edges" width={layout.width} height={layout.height} aria-hidden="true">
              {/* Two passes: the selection path (transitive blockers and dependents) is drawn after, so on top of, the default edges. */}
              {[false, true].flatMap((onTop) =>
                lanes.edges.flatMap((e) => {
                  const from = layout.cards.get(e.from);
                  const to = layout.cards.get(e.to);
                  if (!from || !to || (!showDone && (cards.get(e.from)?.done || cards.get(e.to)?.done)) || (e.onPath || e.onDownstream) !== onTop) {
                    return [];
                  }
                  const route = routes.get(`${e.from}>${e.to}`)!;
                  const dim = !edgeLit(spotlight, targets.get(e.from)!, targets.get(e.to)!) ? ' dim' : '';
                  const cls = `edge${e.cross ? ' cross' : ''}${e.onPath ? ' on-path' : ''}${e.onDownstream ? ' on-downstream' : ''}${showCritical && e.onCriticalPath ? ' critical' : ''}${dim}`;
                  return [
                    <path key={`${e.from}>${e.to}`} class={cls} d={route.d} />,
                    <circle key={`${e.from}>${e.to}.dot`} class={`dot${e.onPath ? ' on-path' : ''}${e.onDownstream ? ' on-downstream' : ''}${dim}`} cx={route.end.x} cy={route.end.y} r={3} />,
                  ];
                }),
              )}
            </svg>
            {[...cards.values()].map((c) => (
              <Card
                key={c.id}
                c={c}
                at={layout.cards.get(c.id)!}
                onSelect={onSelect}
                showCritical={showCritical}
                dim={!lit(spotlight, targets.get(c.id)!)}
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
        )}
        {pop && column && (
          <div
            class={`bead-pop side-${pop.side}`}
            ref={popRef}
            role="dialog"
            aria-label={`Why ${column.id} is ${column.stateLabel.toLowerCase()}`}
            style={{ left: `${pop.x}px`, top: `${pop.y}px` }}
            {...contextProps(column.id, column.state)}
          >
            <button type="button" class="close" aria-label="Close" title="Close (Escape)" onClick={dismiss}>
              <span class="codicon codicon-close" aria-hidden="true" />
            </button>
            <BeadWhy column={column} epics={epics} onSelect={onSelect} />
          </div>
        )}
      </div>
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

export function BeadGraph({ lanes, selected, epics, spotlight, onSelect }: { lanes: LanesView; selected?: BeadColumn; epics: EpicRow[]; spotlight: Spotlight; onSelect: Select }) {
  const [showCritical, setShowCritical] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const hasClosed = lanes.lanes.some((l) => l.doneCards.length > 0);
  const empty = lanes.lanes.every((l) => l.columns.every((c) => c.length === 0) && l.plan.length === 0 && (!showDone || l.doneCards.length === 0));
  return (
    <main class="graph" aria-label="Bead graph">
      <div class="graph-head">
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
      </div>
      {empty ? <p class="note">No open beads.</p> : <Canvas lanes={lanes} selected={selected} epics={epics} onSelect={onSelect} spotlight={spotlight} showDone={showDone} showCritical={showCritical} />}
    </main>
  );
}
