import { useEffect, useRef, useState } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { GraphTile, GraphView, NoEpicGroup } from '../../src/views/dispatchGraphModel';
import { NO_EPIC_PAGE, TILE_H, TILE_W, layoutGraph, visibleTiles } from '../../src/views/dispatchGraphModel';

type Select = (id: string) => void;

function tileTitle(t: GraphTile): string {
  return `${t.id}: ${t.title}${t.badge > 0 ? ` (waits on ${t.badge})` : ''}`;
}

function Tile({ t, onSelect, style }: { t: GraphTile; onSelect: Select; style?: Record<string, string> }) {
  const cls = ['gtile', `state-${t.state}`, t.outside !== undefined ? 'outside' : '', t.stale ? 'stale' : '', t.onPath ? 'on-path' : '', t.selected ? 'selected' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <button class={cls} style={style} title={tileTitle(t)} aria-pressed={t.selected} {...contextProps(t.id, t.state)} onClick={() => onSelect(t.id)}>
      <span class="gtitle">{t.title}</span>
      <span class="gid">{t.id}</span>
      <span class="gcaption">
        {t.label}
        {t.stale ? ' · stale' : ''}
      </span>
      {t.badge > 0 && (
        <span class="badge" aria-label={`waits on ${t.badge}`}>
          {t.badge}
        </span>
      )}
    </button>
  );
}

/** The epic's skill tree: tiers laid out from the measured width, edges as vertical béziers behind the tiles. */
function EpicTree({ graph, onSelect }: { graph: GraphView; onSelect: Select }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const layout = layoutGraph(graph, width);
  const tiles = graph.tiers.flatMap((t) => t.tiles);
  return (
    <div class="tree" ref={ref} style={{ height: `${layout.height}px` }}>
      {width > 0 && (
        <>
          <svg class="edges" width={layout.width} height={layout.height} aria-hidden="true">
            {layout.edges.map((e) => {
              const mid = (e.y1 + e.y2) / 2;
              return (
                <path
                  key={`${e.from}>${e.to}`}
                  class={`edge${e.cross ? ' cross' : ''}${e.onPath ? ' on-path' : ''}`}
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
            return <Tile key={t.id} t={t} onSelect={onSelect} style={{ left: `${at.x}px`, top: `${at.y}px` }} />;
          })}
          {layout.done && (
            <div class="gtile done" style={{ left: `${layout.done.x}px`, top: `${layout.done.y}px`, width: `${TILE_W}px`, height: `${TILE_H}px` }}>
              ✓ {graph.epic?.done} done
            </div>
          )}
        </>
      )}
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
  return (
    <main class="graph" aria-label="Bead graph">
      {graph.epic ? (
        <div class="capstone" title={graph.epic.capstone} {...contextProps(graph.epic.id, undefined)}>
          <b>{graph.epic.title}</b> <span class="meta">{graph.epic.id}</span>
          {graph.epic.capstone ? <span class="meta"> {graph.epic.capstone}</span> : null}
        </div>
      ) : (
        <div class="capstone">
          <b>No epic</b> <span class="meta">Pick an epic to see its graph.</span>
        </div>
      )}
      {graph.epic ? (
        graph.tiers.length === 0 ? (
          <p class="note">No open beads in this epic.</p>
        ) : (
          <EpicTree graph={graph} onSelect={onSelect} />
        )
      ) : (
        <NoEpic groups={graph.groups} onSelect={onSelect} />
      )}
    </main>
  );
}
