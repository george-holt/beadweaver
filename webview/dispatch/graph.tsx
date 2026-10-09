import { useEffect, useRef, useState } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { Camera, GraphDirection, GraphTile, GraphView, NoEpicGroup } from '../../src/views/dispatchGraphModel';
import {
  IDLE_CAMERA,
  MAX_SCALE,
  MIN_SCALE,
  NO_EPIC_PAGE,
  TILE_H,
  TILE_W,
  fitCamera,
  layoutGraph,
  neighborTile,
  scrollTileIntoView,
  visibleTiles,
} from '../../src/views/dispatchGraphModel';

type Select = (id: string) => void;

/** States the tier row and border already convey: no caption needed on the tile itself. */
const NO_CAPTION_STATES = new Set(['ready', 'waiting', 'in-session', 'outside']);

const ZOOM_STEP = 0.0015;

/** The tile's `label`, minus its leading session-dot icon, for the corner chip. */
function chipWord(t: GraphTile): string | undefined {
  if (NO_CAPTION_STATES.has(t.state)) {
    return undefined;
  }
  const word = t.label.replace(/^[●◌]\s*/, '');
  return t.stale ? `${word} · stale` : word;
}

/** State, id, title, in that order (the ARIA label and the tooltip), plus the blocker count when there is one. */
function tileTitle(t: GraphTile): string {
  const parts = [t.label, t.id, t.title];
  if (t.badge > 0) {
    parts.push(`waits on ${t.badge}`);
  }
  return parts.join(', ');
}

function Tile({
  t,
  onSelect,
  style,
  tabIndex,
  onKeyDown,
  tileRef,
  showCritical,
}: {
  t: GraphTile;
  onSelect: Select;
  style?: Record<string, string>;
  tabIndex?: number;
  onKeyDown?: (e: KeyboardEvent) => void;
  tileRef?: (el: HTMLButtonElement | null) => void;
  showCritical?: boolean;
}) {
  const title = tileTitle(t);
  const chip = chipWord(t);
  const cls = [
    'gtile',
    `state-${t.state}`,
    t.outside !== undefined ? 'outside' : '',
    t.stale ? 'stale' : '',
    t.onPath ? 'on-path' : '',
    t.onDownstream ? 'on-downstream' : '',
    showCritical && t.onCriticalPath ? 'critical' : '',
    t.selected ? 'selected' : '',
    chip !== undefined ? 'has-chip' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      class={cls}
      style={style}
      title={title}
      aria-label={title}
      aria-pressed={t.selected}
      tabIndex={tabIndex}
      ref={tileRef}
      {...contextProps(t.id, t.state === 'closed' ? undefined : t.state)}
      onClick={() => onSelect(t.id)}
      onKeyDown={onKeyDown}
    >
      <span class="gtitle">{t.title}</span>
      <span class="gid">{t.id}</span>
      {chip !== undefined && <span class={`chip state-${t.state}`}>{chip}</span>}
      {t.badge > 0 && (
        <span class="badge" aria-label={`waits on ${t.badge}`}>
          {t.badge}
        </span>
      )}
    </button>
  );
}

/**
 * The epic's skill tree: tiers laid out from the measured width, edges as vertical béziers behind the
 * tiles, in a pan/zoom viewport (wheel zooms at the pointer, drag pans, Fit resets). Tiles are a roving
 * tabindex: arrow keys move which one has it (`neighborTile`, pure geometry on the layout), Enter/Space
 * select (native `<button>` behaviour), Escape blurs back to the page.
 */
function EpicTree({ graph, onSelect, showDone, showCritical }: { graph: GraphView; onSelect: Select; showDone: boolean; showCritical: boolean }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Camera>(IDLE_CAMERA);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const tileRefs = useRef(new Map<string, HTMLButtonElement>());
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

  const layout = layoutGraph(graph, size.w, showDone);
  const tiles = graph.tiers.flatMap((t) => [...t.tiles, ...(showDone ? t.doneTiles ?? [] : [])]);
  const selected = tiles.find((t) => t.selected)?.id;
  // Falls back to the first tile when nothing has roving focus yet, or the focused id no longer exists (the epic or Show-done changed).
  const effectiveFocus = tiles.some((t) => t.id === focusedId) ? focusedId : tiles[0]?.id;

  // Fit whenever the epic, its content or the viewport size changes; a selection always stays visible.
  useEffect(() => {
    if (size.w > 0 && size.h > 0) {
      setCam(fitCamera(layout, size.w, size.h));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.epic?.id, layout.width, layout.height, size.w, size.h, showDone]);

  useEffect(() => {
    if (selected && size.w > 0 && size.h > 0) {
      setCam((c) => scrollTileIntoView(c, layout, selected, size.w, size.h));
      setFocusedId(selected);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  useEffect(() => {
    if (focusedId !== undefined) {
      tileRefs.current.get(focusedId)?.focus();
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
    if ((e.target as HTMLElement).closest('.gtile')) {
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
    const next = neighborTile(layout, id, dir);
    if (next) {
      setFocusedId(next);
    }
  };

  const keyHandlerFor = (id: string) => (e: KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        moveFocus(id, 'up');
        break;
      case 'ArrowDown':
        e.preventDefault();
        moveFocus(id, 'down');
        break;
      case 'ArrowLeft':
        e.preventDefault();
        moveFocus(id, 'left');
        break;
      case 'ArrowRight':
        e.preventDefault();
        moveFocus(id, 'right');
        break;
      case 'Escape':
        (e.target as HTMLElement).blur();
        break;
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
          <div class="tree" style={{ width: `${layout.width}px`, height: `${layout.height}px`, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})` }}>
            <svg class="edges" width={layout.width} height={layout.height} aria-hidden="true">
              {layout.edges.map((e) => {
                const mid = (e.y1 + e.y2) / 2;
                return (
                  <path
                    key={`${e.from}>${e.to}`}
                    class={`edge${e.cross ? ' cross' : ''}${e.onPath ? ' on-path' : ''}${e.onDownstream ? ' on-downstream' : ''}${showCritical && e.onCriticalPath ? ' critical' : ''}`}
                    d={`M ${e.x1} ${e.y1} C ${e.x1} ${mid}, ${e.x2} ${mid}, ${e.x2} ${e.y2}`}
                  />
                );
              })}
            </svg>
            {layout.tiers.map((t) => {
              const tier = graph.tiers.find((x) => x.tier === t.tier)!;
              return (
                <h3 key={t.tier} class="tier-label" style={{ top: `${t.y}px` }}>
                  {t.label} <span class="count">{tier.tiles.length}</span>
                </h3>
              );
            })}
            {tiles.map((t) => {
              const at = layout.tiles.get(t.id)!;
              return (
                <Tile
                  key={t.id}
                  t={t}
                  onSelect={onSelect}
                  style={{ left: `${at.x}px`, top: `${at.y}px` }}
                  showCritical={showCritical}
                  tabIndex={effectiveFocus === t.id ? 0 : -1}
                  onKeyDown={keyHandlerFor(t.id)}
                  tileRef={(el) => {
                    if (el) {
                      tileRefs.current.set(t.id, el);
                    } else {
                      tileRefs.current.delete(t.id);
                    }
                  }}
                />
              );
            })}
            {!showDone && layout.done && (
              <div class="gtile done" style={{ left: `${layout.done.x}px`, top: `${layout.done.y}px`, width: `${TILE_W}px`, height: `${TILE_H}px` }}>
                ✓ {graph.epic?.done} done
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Beads that belong to no epic, by type, a page at a time: there can be a hundred of them. */
function NoEpic({ groups, onSelect }: { groups: NoEpicGroup[]; onSelect: Select }) {
  const [pages, setPages] = useState<Record<string, number>>({});
  if (groups.length === 0) {
    return <p class="note">No beads without an epic.</p>;
  }
  return (
    <div class="no-epic">
      {groups.map((g) => {
        const shown = visibleTiles(g, pages[g.type] ?? 1);
        return (
          <section key={g.type}>
            <h3 class="tier-label">
              {g.type} <span class="count">{g.tiles.length}</span>
            </h3>
            <div class="flat">
              {shown.map((t) => (
                <Tile key={t.id} t={t} onSelect={onSelect} />
              ))}
            </div>
            {shown.length < g.tiles.length && (
              <button class="secondary more" onClick={() => setPages({ ...pages, [g.type]: (pages[g.type] ?? 1) + 1 })}>
                Show {Math.min(NO_EPIC_PAGE, g.tiles.length - shown.length)} more ({g.tiles.length - shown.length} hidden)
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function BeadGraph({ graph, onSelect }: { graph: GraphView; onSelect: Select }) {
  const [showCritical, setShowCritical] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const hasClosed = graph.tiers.some((t) => (t.doneTiles?.length ?? 0) > 0);
  return (
    <main class="graph" aria-label="Bead graph">
      <div class="graph-head">
        {graph.epic ? (
          <div class="capstone" title={graph.epic.capstone} {...contextProps(graph.epic.id, undefined)}>
            <b>{graph.epic.title}</b> <span class="meta">{graph.epic.id}</span>
            {graph.epic.capstone ? <span class="meta capstone-text">{graph.epic.capstone}</span> : null}
            {graph.criticalPath.length > 0 && (
              <button class="secondary critical-toggle" aria-pressed={showCritical} onClick={() => setShowCritical(!showCritical)}>
                Critical path
              </button>
            )}
          </div>
        ) : (
          <div class="capstone">
            <b>No epic</b> <span class="meta">Pick an epic to see its graph.</span>
          </div>
        )}
        {graph.epic && hasClosed && (
          <label class="show-done">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone((e.target as HTMLInputElement).checked)} />
            Show done
          </label>
        )}
      </div>
      {graph.epic ? (
        graph.tiers.length === 0 ? (
          <p class="note">No open beads in this epic.</p>
        ) : (
          <EpicTree graph={graph} onSelect={onSelect} showDone={showDone} showCritical={showCritical} />
        )
      ) : (
        <NoEpic groups={graph.groups} onSelect={onSelect} />
      )}
    </main>
  );
}
