import { useEffect, useState } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { Box, EpicLayout, LayoutGroup, Pt } from '../../src/views/dependencyLayout';
import type { DependencyView, GroupLine } from '../../src/views/dependencyViewModel';
import { OTHER_GROUP_ID } from '../../src/views/dependencyViewModel';
import type { EpicRow } from '../../src/views/dispatchPanelModel';
import { StateBar } from './stateBar';
import './depGraph.css';

/**
 * Lazily loads the elkjs-backed layout adapter (`src/views/dependencyLayout.ts`, bw-uczr.2) as its own
 * `<script>`, the first time a dependency view actually renders. A static `import` of that module here
 * would pull elkjs into this page's own bundle (`dist/webview/dispatch.js`) -- exactly what building it as
 * a separate chunk (`dist/webview/dependencyLayout.js`) exists to avoid. The chunk sits beside this page's
 * own script in `dist/webview/`, so its URL is this script's own `src` with the filename swapped; the nonce
 * comes off this script's own element, captured here at module load (while it is still
 * `document.currentScript`, synchronous in an IIFE bundle) because the CSP nonce *content attribute* is
 * cleared from the DOM once the browser has checked it -- the element's `nonce` *IDL property* keeps the
 * value, and setting that property (not the attribute) on a script created later is how a dynamically
 * inserted script is meant to authenticate itself against a nonce-only `script-src`.
 */
const SELF_SCRIPT = document.currentScript as HTMLScriptElement | null;

export interface DependencyLayoutModule {
  layoutEpics: <E extends { from: string; to: string }>(groups: readonly LayoutGroup[], edges: readonly E[]) => Promise<EpicLayout<E>>;
}

declare global {
  interface Window {
    BwDependencyLayout?: DependencyLayoutModule;
  }
}

let dependencyLayoutLoad: Promise<DependencyLayoutModule> | undefined;

function loadDependencyLayout(): Promise<DependencyLayoutModule> {
  if (window.BwDependencyLayout) {
    return Promise.resolve(window.BwDependencyLayout);
  }
  if (!dependencyLayoutLoad) {
    dependencyLayoutLoad = new Promise((resolve, reject) => {
      const src = SELF_SCRIPT?.src.replace(/dispatch\.js(\?.*)?$/, 'dependencyLayout.js');
      if (!src || src === SELF_SCRIPT?.src) {
        reject(new Error("dependencyLayout.js: could not derive its URL from this page's own script"));
        return;
      }
      const el = document.createElement('script');
      el.src = src;
      if (SELF_SCRIPT?.nonce) {
        el.nonce = SELF_SCRIPT.nonce;
      }
      el.onload = () => (window.BwDependencyLayout ? resolve(window.BwDependencyLayout) : reject(new Error('dependencyLayout.js loaded but did not define window.BwDependencyLayout')));
      el.onerror = () => reject(new Error('failed to load dependencyLayout.js'));
      document.head.appendChild(el);
    });
  }
  return dependencyLayoutLoad;
}

/** One epic's (or Other's) box: the epic row it comes from (unset for Other), plus what the epics-level view
 * draws that `EpicRow` does not already carry. */
interface EpicBox {
  id: string;
  title: string;
  other: boolean;
  epic?: EpicRow;
  open: number;
  done: number;
  /** The longest chain of open blockers (`DispatchItem.steps`) among this group's own open beads. */
  steps: number;
}

/** One box per `dependencies.groups` entry (already only groups with open or done work, dependencyViewModel.ts),
 * joined back to its `EpicRow` for the rank, stripe and mini state bar; Other carries none of those. */
function epicBoxesOf(epics: readonly EpicRow[], dependencies: DependencyView): EpicBox[] {
  const steps = new Map<string, number>();
  const otherOpen = new Map<string, number>();
  for (const b of dependencies.beads) {
    steps.set(b.groupId, Math.max(steps.get(b.groupId) ?? 0, b.steps));
    otherOpen.set(b.groupId, (otherOpen.get(b.groupId) ?? 0) + 1);
  }
  const byId = new Map(epics.map((e): [string, EpicRow] => [e.id, e]));
  return dependencies.groups.map((g) => {
    const e = byId.get(g.id);
    return {
      id: g.id,
      title: g.title,
      other: g.id === OTHER_GROUP_ID,
      epic: e,
      open: e ? e.open : otherOpen.get(g.id) ?? 0,
      done: e ? e.done : 0,
      steps: steps.get(g.id) ?? 0,
    };
  });
}

function pathFor(points: readonly Pt[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
}

function midpoint(points: readonly Pt[]): Pt {
  return points[Math.floor((points.length - 1) / 2)] ?? { x: 0, y: 0 };
}

function EpicBoxView({ box, data, onOpen }: { box: Box; data: EpicBox; onOpen: () => void }) {
  const e = data.epic;
  const needsYou = e?.stateBar.find((s) => s.group === 'you');
  const act = (needsYou?.count ?? 0) > 0;
  const cls = ['dep-box', data.other ? 'other' : `stripe-${e!.stripe}`, act ? 'act' : ''].filter(Boolean).join(' ');
  return (
    <div class={cls} style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}>
      <button
        type="button"
        class="dep-box-title"
        {...(data.other ? {} : contextProps(data.id, undefined, undefined, false, false, true))}
        title={data.other ? 'Open the beads with no epic' : `Open ${data.title} at the beads level`}
        onClick={onOpen}
      >
        {!data.other && <b class="rank">#{e!.rank}</b>}
        <span class="title">{data.title}</span>
        {act && (
          <span class="flag" title={`${needsYou!.count} need you`}>
            <span class="codicon codicon-bell-dot" aria-hidden="true" /> {needsYou!.count}
          </span>
        )}
      </button>
      {e && <StateBar mini segments={e.stateBar} onPin={() => {}} onHover={() => {}} />}
      <span class="dep-box-meta">
        <span class="meta">
          {data.open} open{data.done > 0 ? ` · ${data.done} done` : ''}
        </span>
        <span class="meta chain">
          <span class="codicon codicon-list-ordered" aria-hidden="true" /> {data.steps} step{data.steps === 1 ? '' : 's'}
        </span>
      </span>
    </div>
  );
}

/**
 * The Dependencies view's epics level (bw-uczr.4): one box per group with open or done work (an epic with
 * no children yet draws no box, `buildDependencyView`), each with its mini state bar, open/done counts and
 * longest open-blocker chain; lines between boxes carry the count of bead-level dependencies crossing that
 * pair (Other included). Clicking a box opens the beads level at that group (not built yet; bw-uczr.5).
 */
export function DepGraph({ epics, dependencies }: { epics: EpicRow[]; dependencies: DependencyView }) {
  const boxes = epicBoxesOf(epics, dependencies);
  const groups: LayoutGroup[] = boxes.map((b) => ({ id: b.id, title: b.title }));
  const [layout, setLayout] = useState<EpicLayout<GroupLine> | 'loading' | 'error'>('loading');
  const [level, setLevel] = useState<'epics' | 'beads'>('epics');
  const [focused, setFocused] = useState<EpicBox | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setLayout('loading');
    loadDependencyLayout()
      .then((mod) => mod.layoutEpics(groups, dependencies.groupLines))
      .then((l) => {
        if (!cancelled) {
          setLayout(l);
        }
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
  }, [dependencies]);

  const openLevel = (box: EpicBox) => {
    setFocused(box);
    setLevel('beads');
  };

  if (level === 'beads') {
    return (
      <div class="dep-graph">
        <div class="dep-level-head">
          <button type="button" class="secondary" onClick={() => setLevel('epics')}>
            <span class="codicon codicon-arrow-left" aria-hidden="true" /> Epics
          </button>
          <h3>{focused?.title}</h3>
        </div>
        {/* Beads level (bw-uczr.5): drawing every bead inside its group's box, the level switch and the
            Ctrl+wheel zoom threshold. Not built yet. */}
        <p class="note">Beads level: not built yet.</p>
      </div>
    );
  }

  if (layout === 'loading') {
    return (
      <div class="dep-graph">
        <p class="note">Laying out the epics…</p>
      </div>
    );
  }
  if (layout === 'error') {
    return (
      <div class="dep-graph">
        <p class="note">Could not load the dependency layout.</p>
      </div>
    );
  }

  const boxAt = new Map(boxes.map((b): [string, EpicBox] => [b.id, b]));
  return (
    <div class="dep-graph">
      <div class="dep-canvas" style={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
        <svg class="dep-edges" width={layout.width} height={layout.height} aria-hidden="true">
          {layout.edges.map((e) => {
            const mid = midpoint(e.points);
            const end = e.points[e.points.length - 1];
            return (
              <g key={`${e.from}>${e.to}`}>
                <path class="dep-edge" d={pathFor(e.points)} />
                <circle class="dep-edge-dot" cx={end.x} cy={end.y} r={3} />
                <text class="dep-edge-label" x={mid.x} y={mid.y}>
                  {e.count}
                </text>
              </g>
            );
          })}
        </svg>
        {layout.groups.map((box) => {
          const data = boxAt.get(box.id)!;
          return <EpicBoxView key={box.id} box={box} data={data} onOpen={() => openLevel(data)} />;
        })}
      </div>
    </div>
  );
}
