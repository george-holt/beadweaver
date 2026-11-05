import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { foldChains } from '../../src/views/chainFold';
import type { FoldedChain } from '../../src/views/chainFold';
import type { BeadLayout, Box, EpicLayout, EpicRoutes, LayoutGroup, Pt } from '../../src/views/dependencyLayout';
import { OTHER_GROUP_ID, beadLayoutInputs } from '../../src/views/dependencyViewModel';
import type { DependencyBead, DependencyGroup, DependencyLine, DependencyView, GroupLine } from '../../src/views/dependencyViewModel';
import { EPIC_NODE_H, EPIC_NODE_W, GRAPH_SCALE, GROUP_HEAD_X, GROUP_HEAD_Y, laneCardOf } from '../../src/views/dispatchGraphModel';
import type { EpicRow } from '../../src/views/dispatchPanelModel';
import { INITIAL_DEP_VIEW_STATE, depViewReducer, seekTarget } from '../../src/views/dependencyViewState';
import { depPathsWithJumps } from '../../src/views/depGraphJumps';
import { DepBeadEdges, directNeighbours, pathFor } from './depBeadEdges';
import { anchorOf, keepAnchor } from './depAnchor';
import type { DepAnchor } from './depAnchor';
import { loadDependencyLayout } from './dependencyLayoutLoader';
import { type EpicBox, EpicBoxView } from './epicBox';
import { collapseEpics, collapsedEpicOf } from '../../src/views/epicCollapse';
import { Card, ChainNodeView } from './graph';
import './depGraph.css';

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

/** The bead id without its `bw-` prefix (same rule as `graph.tsx`'s own `shortId`), for a folded chain's span
 * and a cross-epic stub's label; the title attribute keeps the full id. */
const shortId = (id: string): string => id.replace(/^bw-/, '');

function midpoint(points: readonly Pt[]): Pt {
  return points[Math.floor((points.length - 1) / 2)] ?? { x: 0, y: 0 };
}

// The epics-level box and (since bw-tzap.6) the beads-level group header are one component, epicBox.tsx.
export { EpicBoxView };

const noop = (): void => {};
const NO_COLLAPSED: readonly string[] = [];

/** bw-mysd.3: layouts resolved per level, and placeholders drawn after a level's first layout. Read only by `probeView`. */
export const depLayoutStats = { epicLayouts: 0, beadLayouts: 0, placeholders: 0 };

/** The strip above an ungrouped card that names its epic: dependencyLayout.ts's LOOSE_TAG_H, which this page cannot
 * import (it would pull elkjs into the page's own bundle), so the two are kept equal by hand. */
const LOOSE_TAG_H = 14 * GRAPH_SCALE;

/** One bead at the beads level, drawn with the Graph view's own card (bw-uczr.13: title, state icon and word,
 * activity, motion), since position here shows structure only and the card has to carry the state. Selecting
 * it (bw-uczr.5) dims every bead and line not directly attached to it (bw-trds.3) -- `dim` and the marks are decided by the caller,
 * which knows the whole selection. Hovering it (bw-gkqm.5) reveals the full path of any cross-epic edge
 * attached to it, in place of that edge's stub. No Peek or arrow-key roving here: those stay the Graph's. */
function BeadNodeView({
  node,
  data,
  now,
  dim,
  marks,
  onSelect,
  onHover,
}: {
  node: Box;
  data: DependencyBead;
  now: number;
  dim: boolean;
  marks: { onPath: boolean; onDownstream: boolean; selected: boolean };
  onSelect: () => void;
  onHover: (id: string | undefined) => void;
}) {
  return (
    <Card
      c={laneCardOf(data, marks)}
      at={node}
      now={now}
      onSelect={onSelect}
      onPeek={onSelect}
      onRightClick={noop}
      onHover={onHover}
      tabIndex={0}
      onKeyDown={noop}
      cardRef={noop}
      showCritical={false}
      dim={dim}
    />
  );
}

/**
 * The Dependencies view: one box per group with open or done work at the epics level (bw-uczr.4), every open
 * bead as a small card inside its own group's box at the beads level (bw-uczr.5). Both levels share one
 * `DepGraph`: a button pair (always visible, `.dep-level-toggle`) and a Ctrl+wheel semantic zoom
 * (`dependencyViewState.ts`'s `depViewReducer`, a pure reducer so the switch itself is unit-tested without
 * rendering anything) both drive the same `level`/`scale` state, and a bead selection
 * (`state.selected`) survives every transition between them, since none of the reducer's level-changing
 * actions touch it. Selecting a bead (beads level only) lights it, its direct blockers and dependents and the
 * lines to them, shared stems included, and dims everything else (bw-trds.3, `directNeighbours`; it lit the whole
 * transitive chain before, bw-uczr.5).
 */
export function DepGraph({
  epics,
  dependencies,
  initialLevel = INITIAL_DEP_VIEW_STATE.level,
  open,
  collapsed = NO_COLLAPSED,
  onToggleCollapse,
}: {
  epics: EpicRow[];
  dependencies: DependencyView;
  initialLevel?: 'epics' | 'beads';
  /** A sidebar "open this epic" request and the last one acted on (the Show Bead… pattern, `reveal` in graph.tsx). */
  open?: { request?: { id: string; n: number }; handled: number; done: (n: number) => void };
  /** The epic groups collapsed to one box (bw-tujc), shared with the Graph view through the page state. */
  collapsed?: readonly string[];
  onToggleCollapse?: (epicId: string) => void;
}) {
  const boxes = epicBoxesOf(epics, dependencies);
  const groups: LayoutGroup[] = boxes.map((b) => ({ id: b.id, title: b.title }));
  const boxAt = new Map(boxes.map((b): [string, EpicBox] => [b.id, b]));
  const beadAt = new Map(dependencies.beads.map((b): [string, DependencyBead] => [b.id, b]));

  const [epicLayout, setEpicLayout] = useState<EpicLayout<GroupLine> | 'loading' | 'error'>('loading');
  // The layout plus each group's in-group lines through the dependency router (bw-trds.3), routed once per layout,
  // never per hover or selection.
  // `chains` belong to the layout they were folded for, so a layout kept drawn while the next one resolves keeps its own.
  const [beadsLayout, setBeadsLayout] = useState<(BeadLayout<DependencyLine> & { routes: EpicRoutes[]; chains: FoldedChain[] }) | 'loading' | 'error' | undefined>(undefined);
  // What each layout reads, as content: a model post deserializes a new `dependencies` every time, but a layout is only
  // redone when this changes (bw-mysd.3). Card state (the beads' own fields) does not move a card, so it is not in it.
  const epicsKey = JSON.stringify([groups, dependencies.groupLines]);
  const beadsKey = JSON.stringify([beadLayoutInputs(dependencies), collapsed]);
  // The bead held still across the next layout, read from the old one just before it is replaced.
  const anchorRef = useRef<DepAnchor | null>(null);
  // Chain ids (chainFold.ts) the human has clicked open, back to their own member beads.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [state, dispatch] = useReducer(depViewReducer, { ...INITIAL_DEP_VIEW_STATE, level: initialLevel });
  // The bead or chain node currently under the pointer (beads level, bw-gkqm.5): reveals the full path of
  // a cross-epic edge attached to it, in place of that edge's stub.
  const [hoveredNode, setHoveredNode] = useState<string | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const groupAt = new Map(dependencies.groups.map((g): [string, DependencyGroup] => [g.id, g]));

  useEffect(() => {
    let cancelled = false;
    // No 'loading' here: the layout already drawn stays until the new one resolves (bw-mysd.3).
    loadDependencyLayout()
      .then((mod) => mod.layoutEpics(groups, dependencies.groupLines))
      .then((l) => {
        if (!cancelled) {
          depLayoutStats.epicLayouts++;
          setEpicLayout(l);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEpicLayout('error');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epicsKey]);

  // Loaded only once the beads level is actually reached (button or zoom threshold), and reloaded every
  // time it is reached again; redone under an open beads level only when what the layout reads changed
  // (`beadsKey`), with the previous layout drawn until the new one resolves (bw-mysd.3).
  useEffect(() => {
    if (state.level !== 'beads') {
      // Dropped, so re-entering never shows (or seeks within) the previous visit's layout while the new one is laid out.
      setBeadsLayout(undefined);
      return;
    }
    let cancelled = false;
    setBeadsLayout((prev) => prev ?? 'loading');
    const { groups: g, beads: b, edges: allEdges } = beadLayoutInputs(dependencies);
    // A collapsed epic is one box in place of its beads, its lines summed per box pair (bw-tujc); a bead next to
    // such a box stays a bead, so no folded chain swallows an end of a counted line.
    const shut = collapseEpics(b, allEdges, new Set(collapsed));
    const nextToBox = new Set(shut.edges.flatMap((x) => (collapsedEpicOf(x.from) !== undefined || collapsedEpicOf(x.to) !== undefined ? [x.from, x.to] : [])));
    // Fold long one-blocker-one-dependent runs before layout (bw-uczr.6): a selected bead or one that
    // needs you never folds away, since either is exactly the bead a person is there to look at.
    const folded = foldChains(shut.beads, shut.edges, { neverFold: (id) => nextToBox.has(id) || id === state.selected || beadAt.get(id)?.group === 'you', expanded });
    const epicOf = new Map(folded.beads.map((x): [string, string] => [x.id, x.epic]));
    loadDependencyLayout()
      .then(async (mod) => {
        // The ungrouped beads wrap at the pane's width as it is now (bw-tzap.4); panning or zooming does not re-flow them.
        const l = await mod.layoutBeads(g, folded.beads, folded.edges, rootRef.current?.clientWidth || undefined);
        // An epic whose beads fall in several dependency groups has a box in each band: route each box on its own.
        return { ...l, routes: mod.routeEpicEdges(l.nodes, l.edges, (id) => `${epicOf.get(id)}@${l.band[id]}`), chains: folded.chains };
      })
      .then((l) => {
        if (!cancelled) {
          depLayoutStats.beadLayouts++;
          // The old layout is still in the DOM here: note where its anchor bead sits, to put it back after the swap.
          anchorRef.current = anchorOf(rootRef.current);
          setBeadsLayout(l);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBeadsLayout('error');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.level, state.selected, beadsKey, expanded]);

  // The new layout is in the DOM and not yet painted: scroll so the anchor bead is where it was.
  useLayoutEffect(() => {
    keepAnchor(rootRef.current, anchorRef.current);
    anchorRef.current = null;
  }, [beadsLayout]);

  // An epic opened from the sidebar epic map while Dependencies shows (bw-uczr.16): the same as clicking its box.
  // `handled` lives in the page, so re-opening this view later does not replay an old request.
  useEffect(() => {
    const req = open?.request;
    if (req && req.n > open.handled && boxAt.has(req.id)) {
      dispatch({ type: 'openGroup', groupId: req.id });
      open.done(req.n);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.request, epics]);

  // Scroll the opened group into view once its beads layout exists (bw-uczr.16). A layout redone while the request
  // is still pending (a model refresh re-lays the canvas out, and the page scroll falls back to the top while it is
  // gone) seeks again; the first pointer, wheel or key press in the view ends the request, so a layout redone for a
  // later selection or an expanded chain never pulls the view back.
  const seekPendingRef = useRef(0);
  const endSeek = () => {
    seekPendingRef.current = 0;
  };
  useEffect(() => {
    if (state.seek) {
      seekPendingRef.current = state.seek.n;
    }
  }, [state.seek]);
  useEffect(() => {
    const seek = state.seek;
    const scroller = rootRef.current?.closest('.page-scroll') as HTMLElement | null;
    const canvas = rootRef.current?.querySelector('.dep-canvas') as HTMLElement | null;
    if (!seek || seekPendingRef.current !== seek.n || state.level !== 'beads' || typeof beadsLayout !== 'object' || !scroller || !canvas) {
      return;
    }
    const box = beadsLayout.groups.find((g) => g.id === seek.group);
    if (!box) {
      return;
    }
    const c = canvas.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    // The frozen Beads / Graph toggle covers the top of the scroller, so the group lands below it.
    const frozen = (scroller.querySelector('.centre > .views') as HTMLElement | null)?.offsetHeight ?? 0;
    const canvasAt = { x: c.left - s.left + scroller.scrollLeft, y: c.top - s.top + scroller.scrollTop - frozen };
    const { left, top } = seekTarget(box, canvasAt, { width: scroller.scrollWidth, height: scroller.scrollHeight }, { width: scroller.clientWidth, height: scroller.clientHeight });
    scroller.scrollTo({ left, top });
  }, [beadsLayout, state.seek, state.level]);

  // Ctrl+wheel (and a trackpad pinch, which arrives as one): a semantic zoom between the two levels, not a
  // continuous visual scale (dependencyViewState.ts). A plain wheel is left to the page's own scroll.
  const onWheel = (e: WheelEvent) => {
    endSeek();
    if (!(e.ctrlKey || e.metaKey)) {
      return;
    }
    e.preventDefault();
    dispatch({ type: 'wheel', deltaY: e.deltaY });
  };

  // A selection lights the bead's direct blockers and dependents and the lines to them only (bw-trds.3), not the
  // whole chain either way; every other bead and line dims.
  const { blockers: onPathSet, dependents: onDownstreamSet } = directNeighbours(state.selected, typeof beadsLayout === 'object' ? beadsLayout.edges : []);
  const litBead = (id: string): boolean => state.selected === undefined || id === state.selected || onPathSet.has(id) || onDownstreamSet.has(id);
  const direct = (from: string, to: string): boolean => state.selected !== undefined && (from === state.selected || to === state.selected);

  const levelToggle = (
    <div class="dep-level-toggle" role="group" aria-label="Dependency view level">
      <button type="button" class={state.level === 'epics' ? 'active' : ''} aria-pressed={state.level === 'epics'} onClick={() => dispatch({ type: 'switchLevel', level: 'epics' })}>
        Epics
      </button>
      <button type="button" class={state.level === 'beads' ? 'active' : ''} aria-pressed={state.level === 'beads'} onClick={() => dispatch({ type: 'switchLevel', level: 'beads' })}>
        Beads
      </button>
    </div>
  );

  if (state.level === 'beads') {
    const focused = state.focusedGroup ? boxAt.get(state.focusedGroup) : undefined;
    const chainAt = new Map((typeof beadsLayout === 'object' ? beadsLayout.chains : []).map((c): [string, FoldedChain] => [c.id, c]));
    const groupIdOf = (id: string): string | undefined => beadAt.get(id)?.groupId ?? chainAt.get(id)?.epic ?? collapsedEpicOf(id);
    // The lines with an end in a collapsed epic, each with the count of bead-level lines it stands for (bw-tujc).
    const inputs = beadLayoutInputs(dependencies);
    const counted = new Map(
      collapseEpics(inputs.beads, inputs.edges, new Set(collapsed))
        .edges.filter((x) => collapsedEpicOf(x.from) !== undefined || collapsedEpicOf(x.to) !== undefined)
        .map((x): [string, number] => [`${x.from}>${x.to}`, x.count]),
    );
    const isShut = (epicId: string): boolean => collapsed.includes(epicId);
    const foldOf = (epicId: string) => (onToggleCollapse && boxAt.has(epicId) ? { collapsed: isShut(epicId), onToggle: () => onToggleCollapse(epicId) } : undefined);
    const firstTag = new Set<string>();
    // The cards' age stamp reads this clock; it advances with every re-render (a model refresh), not on a timer.
    const now = Date.now();
    return (
      <div class="dep-graph" ref={rootRef} onWheel={onWheel} onPointerDown={endSeek} onKeyDown={endSeek}>
        <div class="dep-level-head">
          {levelToggle}
          {focused && <h3>{focused.title}</h3>}
        </div>
        {beadsLayout === undefined || beadsLayout === 'loading' ? (
          <p class="note" ref={(el) => void (el && depLayoutStats.beadLayouts > 0 && depLayoutStats.placeholders++)}>Laying out the beads…</p>
        ) : beadsLayout === 'error' ? (
          <p class="note">Could not load the dependency layout.</p>
        ) : (
          <div class="dep-canvas" style={{ width: `${beadsLayout.width}px`, height: `${beadsLayout.height}px` }}>
            <svg class="dep-edges" width={beadsLayout.width} height={beadsLayout.height} aria-hidden="true">
              <DepBeadEdges
                edges={beadsLayout.edges}
                groupBoxes={beadsLayout.groups}
                groupOf={groupIdOf}
                routes={beadsLayout.routes}
                countOf={(from, to) => counted.get(`${from}>${to}`)}
                dim={(from, to) => state.selected !== undefined && !direct(from, to)}
                lit={direct}
                revealed={(from, to) => hoveredNode === from || hoveredNode === to || direct(from, to)}
                labelOf={(id) => {
                  const chain = chainAt.get(id);
                  return chain ? `${chain.steps} steps` : shortId(id);
                }}
              />
            </svg>
            {beadsLayout.groups.map((box) => {
              const head = boxAt.get(box.id);
              const other = box.id === OTHER_GROUP_ID;
              const shut = isShut(box.id);
              const cls = ['dep-bead-group', other ? 'other' : '', shut ? 'collapsed' : ''].filter(Boolean).join(' ');
              return (
                <div key={`${box.id}@${box.y}`} class={cls} style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}>
                  {/* A collapsed epic's frame is empty: its one box is the node the layout placed (below). */}
                  {head && !shut && <EpicBoxView box={{ id: box.id, x: GROUP_HEAD_X, y: GROUP_HEAD_Y, w: EPIC_NODE_W, h: EPIC_NODE_H }} data={head} fold={foldOf(box.id)} />}
                </div>
              );
            })}
            {/* A bead in no dependency group has no epic box, so its epic is named in the strip above its card (bw-tzap.4). */}
            {beadsLayout.nodes
              .filter((node) => beadsLayout.band[node.id] === -1 && collapsedEpicOf(node.id) === undefined)
              .map((node) => {
                const epicId = groupIdOf(node.id) ?? '';
                const title = groupAt.get(epicId)?.title;
                // The first of an epic's loose beads carries its collapse control: such an epic has no header box.
                const fold = !firstTag.has(epicId) ? foldOf(epicId) : undefined;
                firstTag.add(epicId);
                return (
                  title && (
                    <span key={`epic:${node.id}`} class="dep-bead-epic" title={title} data-epic={epicId} style={{ left: `${node.x}px`, top: `${node.y - LOOSE_TAG_H}px`, width: `${node.w}px`, height: `${LOOSE_TAG_H}px` }}>
                      {fold && (
                        <button type="button" class="epic-fold" aria-expanded={!fold.collapsed} aria-label={`Collapse ${title}`} title={`Collapse ${title}`} onClick={fold.onToggle}>
                          <span class="codicon codicon-chevron-down" aria-hidden="true" />
                        </button>
                      )}
                      {title}
                    </span>
                  )
                );
              })}
            {beadsLayout.nodes.map((node) => {
              const shutEpic = collapsedEpicOf(node.id);
              const shutHead = shutEpic !== undefined ? boxAt.get(shutEpic) : undefined;
              if (shutEpic !== undefined) {
                return shutHead && <EpicBoxView key={node.id} box={node} data={shutHead} fold={foldOf(shutEpic)} />;
              }
              const chain = chainAt.get(node.id);
              if (chain) {
                return <ChainNodeView key={node.id} node={node} data={chain} onExpand={() => setExpanded(new Set([...expanded, chain.id]))} onHover={setHoveredNode} />;
              }
              const data = beadAt.get(node.id);
              return (
                data && (
                  <BeadNodeView
                    key={node.id}
                    node={node}
                    data={data}
                    now={now}
                    dim={!litBead(node.id)}
                    marks={{ onPath: onPathSet.has(node.id), onDownstream: onDownstreamSet.has(node.id), selected: state.selected === node.id }}
                    onSelect={() => dispatch({ type: 'select', id: node.id })}
                    onHover={setHoveredNode}
                  />
                )
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (epicLayout === 'loading') {
    return (
      <div class="dep-graph" onWheel={onWheel}>
        <div class="dep-level-head">{levelToggle}</div>
        <p class="note" ref={(el) => void (el && depLayoutStats.epicLayouts > 0 && depLayoutStats.placeholders++)}>Laying out the epics…</p>
      </div>
    );
  }
  if (epicLayout === 'error') {
    return (
      <div class="dep-graph" onWheel={onWheel}>
        <div class="dep-level-head">{levelToggle}</div>
        <p class="note">Could not load the dependency layout.</p>
      </div>
    );
  }

  // Epic-level edges always draw in full; every crossing between two of them gets its arc (bw-gkqm.7), kept clear
  // of each edge's end dot and count label.
  const epicPaths = depPathsWithJumps(
    epicLayout.edges.map((e) => ({ key: `${e.from}>${e.to}`, points: e.points })),
    { points: epicLayout.edges.flatMap((e) => [e.points[e.points.length - 1], midpoint(e.points)]) },
  );
  return (
    <div class="dep-graph" onWheel={onWheel}>
      <div class="dep-level-head">{levelToggle}</div>
      <div class="dep-canvas" style={{ width: `${epicLayout.width}px`, height: `${epicLayout.height}px` }}>
        <svg class="dep-edges" width={epicLayout.width} height={epicLayout.height} aria-hidden="true">
          {epicLayout.edges.map((e) => {
            const mid = midpoint(e.points);
            const end = e.points[e.points.length - 1];
            return (
              <g key={`${e.from}>${e.to}`}>
                <path class="dep-edge" d={epicPaths.get(`${e.from}>${e.to}`) ?? pathFor(e.points)} />
                <circle class="dep-edge-dot" cx={end.x} cy={end.y} r={3} />
                <text class="dep-edge-label" x={mid.x} y={mid.y}>
                  {e.count}
                </text>
              </g>
            );
          })}
        </svg>
        {epicLayout.groups.map((box) => {
          // The layout drawn may be the previous one (bw-mysd.3): a group the new data no longer has draws nothing.
          const data = boxAt.get(box.id);
          return data && <EpicBoxView key={box.id} box={box} data={data} onOpen={() => dispatch({ type: 'openGroup', groupId: data.id })} />;
        })}
      </div>
    </div>
  );
}
