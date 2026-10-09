import { useEffect, useRef, useState } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { Camera, GraphDirection, LaneCard, LanesView } from '../../src/views/dispatchGraphModel';
import {
  CARD_H,
  CARD_W,
  COLUMN_HEADER_Y,
  IDLE_CAMERA,
  LANE_COLUMN_X,
  MAX_SCALE,
  MIN_SCALE,
  fitCamera,
  laneInputs,
  layoutLanes,
  neighborTile,
  scrollTileIntoView,
} from '../../src/views/dispatchGraphModel';

type Select = (id: string) => void;

const ZOOM_STEP = 0.0015;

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
}: {
  c: LaneCard;
  at: { x: number; y: number };
  onSelect: Select;
  tabIndex: number;
  onKeyDown: (e: KeyboardEvent) => void;
  cardRef: (el: HTMLButtonElement | null) => void;
  showCritical: boolean;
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
 */
function Canvas({ lanes, onSelect, showDone, showCritical }: { lanes: LanesView; onSelect: Select; showDone: boolean; showCritical: boolean }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>(IDLE_CAMERA);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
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
  const cards = new Map<string, LaneCard>();
  for (const l of lanes.lanes) {
    [...l.columns.flat(), ...l.plan, ...(showDone ? l.doneCards : [])].forEach((c) => cards.set(c.id, c));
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

  const fit = () => size.w > 0 && size.h > 0 && setCam(fitCamera(layout, size.w, size.h));

  const onWheel = (e: WheelEvent) => {
    const el = viewportRef.current;
    if (!el) {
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
    if ((e.target as HTMLElement).closest('.card')) {
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!drag.current) {
      return;
    }
    const { x, y, cx, cy } = drag.current;
    setCam((c) => ({ ...c, x: cx + (e.clientX - x), y: cy + (e.clientY - y) }));
  };
  const endDrag = () => {
    drag.current = null;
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
    } else if (e.key === 'Escape') {
      (e.target as HTMLElement).blur();
    }
  };

  return (
    <div class="tree-toolbar">
      <button type="button" class="secondary fit" onClick={fit} aria-label="Fit the graph to the view">
        Fit
      </button>
      <div
        class="tree-viewport"
        ref={viewportRef}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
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
                <section key={pl.id} class="lane" style={{ top: `${pl.y}px`, height: `${pl.height}px` }} aria-label={lane.title}>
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
                    <div class="band" style={{ left: `${pl.band.x}px`, top: `${pl.band.y - pl.y}px`, width: `${pl.band.width}px`, height: `${pl.band.height}px` }}>
                      <span class="band-head">
                        <span class="codicon codicon-checklist" aria-hidden="true" /> <b>Needs planning</b> <span>{lane.plan.length}</span>
                      </span>
                    </div>
                  )}
                </section>
              );
            })}
            <svg class="edges" width={layout.width} height={layout.height} aria-hidden="true">
              {lanes.edges.flatMap((e) => {
                const from = layout.cards.get(e.from);
                const to = layout.cards.get(e.to);
                if (!from || !to || (!showDone && (cards.get(e.from)?.done || cards.get(e.to)?.done))) {
                  return [];
                }
                const sx = from.x + CARD_W;
                const sy = from.y + CARD_H / 2;
                const tx = to.x;
                const ty = to.y + CARD_H / 2;
                const dx = Math.max(8, (tx - sx) * 0.5);
                const cls = `edge${e.cross ? ' cross' : ''}${e.onPath ? ' on-path' : ''}${e.onDownstream ? ' on-downstream' : ''}${showCritical && e.onCriticalPath ? ' critical' : ''}`;
                return [
                  <path key={`${e.from}>${e.to}`} class={cls} d={`M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`} />,
                  <circle key={`${e.from}>${e.to}.dot`} class={`dot${e.onPath ? ' on-path' : ''}${e.onDownstream ? ' on-downstream' : ''}`} cx={tx} cy={ty} r={3} />,
                ];
              })}
            </svg>
            {[...cards.values()].map((c) => (
              <Card
                key={c.id}
                c={c}
                at={layout.cards.get(c.id)!}
                onSelect={onSelect}
                showCritical={showCritical}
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

export function BeadGraph({ lanes, onSelect }: { lanes: LanesView; onSelect: Select }) {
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
      {empty ? <p class="note">No open beads.</p> : <Canvas lanes={lanes} onSelect={onSelect} showDone={showDone} showCritical={showCritical} />}
    </main>
  );
}
