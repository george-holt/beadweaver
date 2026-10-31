import { useEffect, useState } from 'preact/hooks';
import { OTHER_GROUP_ID, type DependencyView } from '../../src/views/dependencyViewModel';
import { MINIMAP_MODES, MINIMAP_SHAPES, type MinimapClass, type MinimapMode, type MinimapView } from '../../src/views/minimapModel';
import { loadDependencyLayout } from './dependencyLayoutLoader';
import './minimap.css';

type Select = (id: string) => void;

/** The mini-map's small canvas, in CSS px -- the Map mode's whole laid-out graph is scaled to fit inside it. */
const MAP_W = 260;
const MAP_H = 170;

function Shape({ cls }: { cls: MinimapClass }) {
  return <span class={`mm-shape mm-${MINIMAP_SHAPES[cls].shape}`} aria-hidden="true" />;
}

interface PackedBead {
  id: string;
  title: string;
  cls: MinimapClass;
  cx: number;
  cy: number;
}

interface PackedGroup {
  id: string;
  title: string;
  other: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PackedLayout {
  width: number;
  height: number;
  groups: PackedGroup[];
  beads: PackedBead[];
  edges: { x1: number; y1: number; x2: number; y2: number }[];
}

/**
 * The Map mode's geometry (bw-uczr.9): the same elkjs adapter the Dependencies view's epics level
 * already loads lazily (`dependencyLayoutLoader.ts`, bw-uczr.2), but its *beads*-level layout
 * (`layoutBeads`) -- one small mark per bead, grouped inside its epic's box, with the real
 * cross-group edges -- rather than a hand-packed grid. The mini-map draws this whole canvas at a
 * small, fixed size (`MAP_W`/`MAP_H`), scaled down by a CSS transform, so it reads as a miniature of
 * the epics-level view rather than a second full-size graph. Not derived from the model: an elkjs
 * layout is page geometry, the same as `depGraph.tsx`'s own.
 */
function useMapLayout(dependencies: DependencyView, minimap: MinimapView): PackedLayout | 'loading' | 'error' {
  const [layout, setLayout] = useState<PackedLayout | 'loading' | 'error'>('loading');
  // Every post hands over new `dependencies`/`minimap` objects, so keying the effect on them re-laid the map out
  // (and swapped it for the placeholder, dropping the focused mark) on each bd refresh (bw-mysd.6). Key on what the
  // layout reads instead, and keep the last layout drawn while the next is computed.
  const inputs = JSON.stringify([
    dependencies.groups.map((g) => [g.id, g.title]),
    dependencies.beads.map((b) => [b.id, b.groupId, b.title]),
    dependencies.lines.map((l) => [l.from, l.to]),
    minimap.beads.map((b) => [b.id, b.cls]),
  ]);
  useEffect(() => {
    let cancelled = false;
    setLayout((prev) => (typeof prev === 'object' ? prev : 'loading'));
    const clsOf = new Map(minimap.beads.map((b): [string, MinimapClass] => [b.id, b.cls]));
    const titleOf = new Map(dependencies.beads.map((b): [string, string] => [b.id, b.title]));
    const groups = dependencies.groups;
    const beads = dependencies.beads.map((b) => ({ id: b.id, epic: b.groupId }));
    const edges = dependencies.lines.filter((l) => clsOf.has(l.from) && clsOf.has(l.to));
    loadDependencyLayout()
      .then((mod) => mod.layoutBeads(groups, beads, edges))
      .then((l) => {
        if (cancelled) {
          return;
        }
        const nodeAt = new Map(l.nodes.map((n) => [n.id, n]));
        setLayout({
          width: l.width,
          height: l.height,
          groups: l.groups.map((g) => ({ id: g.id, title: groups.find((x) => x.id === g.id)?.title ?? g.id, other: g.id === OTHER_GROUP_ID, x: g.x, y: g.y, w: g.w, h: g.h })),
          beads: l.nodes.map((n) => ({ id: n.id, title: titleOf.get(n.id) ?? n.id, cls: clsOf.get(n.id) ?? 'other', cx: n.x + n.w / 2, cy: n.y + n.h / 2 })),
          edges: l.edges.map((e) => {
            const from = nodeAt.get(e.from);
            const to = nodeAt.get(e.to);
            return { x1: (from?.x ?? 0) + (from?.w ?? 0) / 2, y1: (from?.y ?? 0) + (from?.h ?? 0) / 2, x2: (to?.x ?? 0) + (to?.w ?? 0) / 2, y2: (to?.y ?? 0) + (to?.h ?? 0) / 2 };
          }),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLayout('error');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputs]);
  return layout;
}

function MapCanvas({ dependencies, minimap, onSelect }: { dependencies: DependencyView; minimap: MinimapView; onSelect: Select }) {
  const layout = useMapLayout(dependencies, minimap);
  if (layout === 'loading') {
    return <p class="note mm-note">Laying out the map…</p>;
  }
  if (layout === 'error') {
    return <p class="note mm-note">Could not load the map.</p>;
  }
  const scale = layout.width > 0 && layout.height > 0 ? Math.min(1, MAP_W / layout.width, MAP_H / layout.height) : 1;
  return (
    <div class="mm-map" style={{ width: `${MAP_W}px`, height: `${MAP_H}px` }}>
      <div class="mm-map-surface" style={{ width: `${layout.width}px`, height: `${layout.height}px`, transform: `scale(${scale})` }}>
        <svg class="mm-edges" width={layout.width} height={layout.height} aria-hidden="true">
          {layout.edges.map((e, n) => (
            <line key={n} class="mm-edge" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
          ))}
        </svg>
        {layout.groups.map((g) => (
          <div key={`${g.id}@${g.y}`} class={`mm-group${g.other ? ' other' : ''}`} style={{ left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` }} title={g.title} />
        ))}
        {layout.beads.map((b) => (
          <button
            key={b.id}
            type="button"
            data-id={b.id}
            class={`mm-mark mm-${b.cls}`}
            style={{ left: `${b.cx}px`, top: `${b.cy}px` }}
            title={`${MINIMAP_SHAPES[b.cls].label}: ${b.title}`}
            aria-label={`${MINIMAP_SHAPES[b.cls].label}: ${b.title}`}
            onClick={() => onSelect(b.id)}
          >
            <Shape cls={b.cls} />
          </button>
        ))}
      </div>
    </div>
  );
}

function ListRow({ bead, onSelect }: { bead: MinimapView['beads'][number]; onSelect: Select }) {
  const shape = MINIMAP_SHAPES[bead.cls];
  return (
    <li>
      <button type="button" class={`row mm-row mm-${bead.cls}`} aria-pressed={bead.cls === 'focus'} title={`${shape.label}: ${bead.title}`} onClick={() => onSelect(bead.id)}>
        <Shape cls={bead.cls} />
        <span class="mm-marker" aria-hidden="true">
          {shape.marker}
        </span>
        <span class={`codicon codicon-${bead.icon}`} aria-hidden="true" />
        <span class="grow">
          <span class="title">{bead.title}</span>
          <span class="meta">
            {bead.id} · {shape.label}
          </span>
        </span>
      </button>
    </li>
  );
}

function ListView({ minimap, onSelect }: { minimap: MinimapView; onSelect: Select }) {
  const groups = minimap.groups.filter((g) => g.beads.length > 0);
  if (groups.length === 0) {
    return <p class="note mm-note">No open beads.</p>;
  }
  return (
    <div class="mm-list">
      {groups.map((g) => (
        <section key={g.id} class="mm-list-group">
          <h3>{g.title}</h3>
          <ul>
            {g.beads.map((b) => (
              <ListRow key={b.id} bead={b} onSelect={onSelect} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * The Focus mini-map (bw-uczr.9): a Map/List toggle beside the Focus board, drawn from
 * `DispatchView.minimap` (`minimapModel.ts`, host-derived) and, for Map mode only, this page's own
 * lazy elkjs layout. Every bead is one of focus / upstream / downstream / other (colour never the
 * only signal: each class also gets its own shape, `MINIMAP_SHAPES`), clicking a mark or a row
 * recentres Focus on it through the shared selection channel (the same `onSelect` Focus itself
 * takes). `mode` is page state the caller persists (`vscode.setState`, `index.tsx`), not this
 * component's own -- re-mounting Focus (a different centre view, then back) must not lose the
 * viewer's Map/List choice.
 */
export function MiniMap({
  dependencies,
  minimap,
  mode,
  onModeChange,
  onSelect,
}: {
  dependencies: DependencyView;
  minimap: MinimapView;
  mode: MinimapMode;
  onModeChange: (mode: MinimapMode) => void;
  onSelect: Select;
}) {
  return (
    <aside class="minimap" aria-label="Mini-map">
      <div class="minimap-toggle" role="tablist" aria-label="Mini-map mode">
        {MINIMAP_MODES.map((m) => (
          <button key={m.id} type="button" role="tab" aria-selected={mode === m.id} onClick={() => onModeChange(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      {mode === 'map' ? <MapCanvas dependencies={dependencies} minimap={minimap} onSelect={onSelect} /> : <ListView minimap={minimap} onSelect={onSelect} />}
    </aside>
  );
}
