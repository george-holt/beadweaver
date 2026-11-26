import type { Box, EpicRoutes, Pt } from '../../src/views/dependencyLayout';
import { STUB_LABEL_LINE_H, StubLabelPlacement, edgeStubs, showsFullPath, stubLabelPlacement } from '../../src/views/depGraphEdges';
import { DrawnPiece, Rect, depPathsWithJumps } from '../../src/views/depGraphJumps';

export { pathFor } from '../../src/views/depGraphJumps';

export interface DepBeadEdgeData {
  from: string;
  to: string;
  points: Pt[];
}

/** Arrowhead length and the junction dot's radius (bw-trds.3), in screen pixels like the strokes in depGraph.css. */
export const ARROW_HEAD = 8;
export const JUNCTION_R = 2.2;

/**
 * The beads whose lines a selection lights (bw-trds.3): the selected bead and its direct blockers and dependents
 * only, replacing the whole blocker/dependent chain the selection used to light.
 */
export function directNeighbours(selected: string | undefined, edges: readonly { from: string; to: string }[]): { blockers: Set<string>; dependents: Set<string> } {
  const blockers = new Set<string>();
  const dependents = new Set<string>();
  for (const e of edges) {
    if (e.to === selected) blockers.add(e.from);
    if (e.from === selected) dependents.add(e.to);
  }
  return { blockers, dependents };
}

/** A filled arrowhead with its tip at `tip`, pointing along `from` -> `tip`. */
function arrowPoints(from: Pt, tip: Pt): string {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const [ux, uy] = [(tip.x - from.x) / len, (tip.y - from.y) / len];
  const [bx, by] = [tip.x - ux * ARROW_HEAD, tip.y - uy * ARROW_HEAD];
  const half = ARROW_HEAD / 2;
  return `${tip.x},${tip.y} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}`;
}

/** The arrowhead at a polyline's last point, along its last segment of any length. */
function arrowAtEnd(points: readonly Pt[]): string | undefined {
  const tip = points[points.length - 1];
  const from = [...points].reverse().find((p) => p.x !== tip.x || p.y !== tip.y);
  return tip && from ? arrowPoints(from, tip) : undefined;
}

/** A stub label's box, for keeping jumps clear of it (bw-gkqm.7): the meta-size line at ~7px per character. */
function labelRect(p: StubLabelPlacement, text: string): Rect {
  const w = text.length * 7;
  return { x: p.anchor === 'end' ? p.x - w : p.x, y: p.y - STUB_LABEL_LINE_H, w, h: STUB_LABEL_LINE_H };
}

type Plan =
  | { kind: 'full'; key: string; cls: string; points: readonly Pt[] }
  | {
      kind: 'stub';
      key: string;
      cls: string;
      fromStub: Pt[];
      toStub: Pt[];
      fromLabel: StubLabelPlacement;
      toLabel: StubLabelPlacement;
      fromText: string;
      toText: string;
    };

/**
 * The Dependencies view's beads-level edges layer (bw-gkqm.5, amending bw-gkqm's cross-epic-stub decision
 * for this view): a same-group edge always draws in full. A cross-group edge draws, at rest, only the two
 * box-clipped stubs {@link edgeStubs} computes -- the piece of its path that stays inside its own
 * endpoint's group, never the gutter or another group's box or label (both sit entirely outside every box,
 * so the stub rule keeps "label intersections = 0" by construction, not by tuning a pixel length). Hovering
 * either endpoint, or the edge sitting on the current selection path, reveals the full path instead
 * (`revealed`, decided by the caller, which knows hover and selection state). A dot and a short label name
 * the far end at each stub's cut point, so collapsing the line to a stub does not also hide which epic it
 * leads to. Every piece drawn goes through {@link depPathsWithJumps} together (bw-gkqm.7), so a crossing
 * between two drawn pieces gets its arc and a hidden full path crosses nothing. Pulled out of depGraph.tsx
 * (bw-gkqm.5) so this layer -- preact only, no webview host, no vscode -- can be rendered and asserted on
 * directly (`preact-render-to-string`), the same way markGeometry.ts / BeadweaverMark.tsx are split for
 * beadweaverMark.test.ts.
 *
 * With `routes` (bw-trds.3), the in-group edges they cover draw the dependency router's output instead: each
 * edge's own branch, each fan-in's shared stem and merge rail once, a junction dot where the branches meet the
 * stem, and one arrowhead per destination. A drawn piece carries every edge it stands for (`data-members`), so
 * a shared piece is lit when any edge using it is (`lit`) and dimmed only when every one is (`dim`). Every line
 * that is drawn whole, or as the stub reaching its waiting bead, ends in an arrowhead too.
 */
export function DepBeadEdges({
  edges,
  groupBoxes,
  groupOf,
  dim,
  revealed,
  labelOf,
  routes = [],
  lit = () => false,
  critical = () => false,
  implied = false,
  countOf,
}: {
  edges: readonly DepBeadEdgeData[];
  groupBoxes: readonly Box[];
  groupOf: (id: string) => string | undefined;
  dim: (from: string, to: string) => boolean;
  revealed: (from: string, to: string) => boolean;
  labelOf: (id: string) => string;
  routes?: readonly EpicRoutes[];
  lit?: (from: string, to: string) => boolean;
  /** On the critical path while the Graph view shows it (bw-pter); a shared piece is when any edge using it is. */
  critical?: (from: string, to: string) => boolean;
  /** These lines are implied by another path (bw-ubdh): drawn dotted, whole, only while a selection has one of their ends. */
  implied?: boolean;
  /** A line with an end in a collapsed epic (bw-tujc) stands for this many bead-level lines: it is always drawn whole, with the count at its middle. Unset for an ordinary line. */
  countOf?: (from: string, to: string) => number | undefined;
}) {
  // An epic whose beads fall in several dependency groups has a box in each band (bw-tzap.4): the one an end of a
  // line belongs to is the one holding that end.
  const boxesAt = new Map<string, Box[]>();
  for (const b of groupBoxes) boxesAt.set(b.id, [...(boxesAt.get(b.id) ?? []), b]);
  const boxFor = (group: string | undefined, at: Pt | undefined): Box | undefined => {
    const boxes = boxesAt.get(group ?? '') ?? [];
    return boxes.find((b) => at !== undefined && at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h) ?? boxes[0];
  };
  const routed = new Set(routes.flatMap((r) => r.edges));
  // Labels cut on a top or bottom border (the epic-rows layout, bw-uczr.18) share that row's gap: where several
  // lines leave one bead, or two labels' text would run into each other, each later one stacks a line further out.
  // The labels of both boxes either side of one gap land in that gap (bw-fjwc), so every placed label is checked
  // against every other by its real rect, not per box side.
  const placed: Rect[] = [];
  const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const placeLabel = (tip: Pt, box: Box, end: 'from' | 'to', text: string): StubLabelPlacement => {
    const onBorder = tip.y === box.y + box.h || tip.y === box.y;
    let k = 0;
    let at = stubLabelPlacement(tip, box, end, k);
    if (onBorder) {
      while (placed.some((r) => overlaps(r, labelRect(at, text))) && k < 64) {
        at = stubLabelPlacement(tip, box, end, ++k);
      }
    }
    placed.push(labelRect(at, text));
    return at;
  };
  const plans = edges.flatMap((e, i): Plan[] => {
    if (routed.has(i)) {
      return [];
    }
    const key = `${e.from}>${e.to}`;
    const cross = groupOf(e.from) !== groupOf(e.to);
    const cls = ['dep-edge', cross ? 'cross' : '', dim(e.from, e.to) ? 'dim' : '', lit(e.from, e.to) ? 'lit' : '', critical(e.from, e.to) ? 'critical' : '', implied ? 'implied' : ''].filter(Boolean).join(' ');
    const [fromBox, toBox] = [boxFor(groupOf(e.from), e.points[0]), boxFor(groupOf(e.to), e.points[e.points.length - 1])];
    if (implied || countOf?.(e.from, e.to) !== undefined || !(cross && fromBox && toBox) || showsFullPath(cross, revealed(e.from, e.to))) {
      return [{ kind: 'full', key, cls, points: e.points }];
    }
    const { fromStub, toStub } = edgeStubs(e.points, fromBox, toBox);
    // Outside the box, in the gutter (bw-uczr.13): never over a card.
    const [fromText, toText] = [labelOf(e.to), labelOf(e.from)];
    const [fromTip, toTip] = [fromStub[fromStub.length - 1], toStub[0]];
    const fromLabel = placeLabel(fromTip, fromBox, 'from', fromText);
    const toLabel = placeLabel(toTip, toBox, 'to', toText);
    return [{ kind: 'stub', key, cls, fromStub, toStub, fromLabel, toLabel, fromText, toText }];
  });
  const pieces: DrawnPiece[] = plans.flatMap((p): DrawnPiece[] =>
    p.kind === 'full'
      ? [{ key: p.key, points: p.points }]
      : [
          { key: `${p.key}#from`, points: p.fromStub },
          { key: `${p.key}#to`, points: p.toStub },
        ],
  );
  const stubs = plans.flatMap((p) => (p.kind === 'stub' ? [p] : []));
  const d = depPathsWithJumps(pieces, {
    points: stubs.flatMap((p) => [p.fromStub[p.fromStub.length - 1], p.toStub[0]]),
    rects: stubs.flatMap((p) => [labelRect(p.fromLabel, p.fromText), labelRect(p.toLabel, p.toText)]),
  });
  const arrowCls = (cls: string): string => cls.replace(/\bdep-edge\b/, 'dep-arrow');
  return (
    <>
      {routes.map((r) => {
        const keysOf = (members: readonly number[]) => members.map((k) => edges[r.edges[k]]);
        const classOf = (members: readonly number[]): string => {
          const es = keysOf(members);
          const dimmed = es.every((e) => dim(e.from, e.to));
          const lighted = es.some((e) => lit(e.from, e.to));
          const onCritical = es.some((e) => critical(e.from, e.to));
          return ['dep-edge', dimmed ? 'dim' : '', lighted ? 'lit' : '', onCritical ? 'critical' : ''].filter(Boolean).join(' ');
        };
        const membersAttr = (members: readonly number[]) =>
          keysOf(members)
            .map((e) => `${e.from}>${e.to}`)
            .join(' ');
        return (
          <g key={`routes:${r.group}`} class="dep-edge-group routed">
            {[...r.routes.branches, ...r.routes.shared].map((p, k) => {
              const cls = classOf(p.members);
              return (
                <g key={k}>
                  <path class={cls} d={p.d} data-members={membersAttr(p.members)} />
                  {p.head > 0 && <polygon class={arrowCls(cls)} points={arrowPoints({ x: p.tip.x - 1, y: p.tip.y }, p.tip)} data-to={p.target} />}
                </g>
              );
            })}
            {r.routes.junctions.map((j) => (
              <circle key={`j:${j.target}`} class={classOf(j.members).replace(/\bdep-edge\b/, 'dep-junction')} cx={j.x} cy={j.y} r={JUNCTION_R} data-to={j.target} />
            ))}
          </g>
        );
      })}
      {plans.map((p) => {
        if (p.kind === 'full') {
          const arrow = arrowAtEnd(p.points);
          const [from, to] = [p.key.slice(0, p.key.indexOf('>')), p.key.slice(p.key.indexOf('>') + 1)];
          const count = countOf?.(from, to);
          const mid = p.points[Math.floor((p.points.length - 1) / 2)];
          return (
            <g key={p.key} class="dep-edge-group full" data-count={count}>
              <path class={p.cls} d={d.get(p.key)} />
              {arrow && <polygon class={arrowCls(p.cls)} points={arrow} data-to={p.key.slice(p.key.indexOf('>') + 1)} />}
              {count !== undefined && mid && (
                <text class="dep-edge-count" x={mid.x} y={mid.y - 4}>
                  {count}
                </text>
              )}
            </g>
          );
        }
        const fromTip = p.fromStub[p.fromStub.length - 1];
        const toTip = p.toStub[0];
        const arrow = arrowAtEnd(p.toStub);
        return (
          <g key={p.key} class="dep-edge-group stub">
            <path class={`${p.cls} dep-edge-stub`} d={d.get(`${p.key}#from`)} />
            <circle class="dep-edge-dot" cx={fromTip.x} cy={fromTip.y} r={2.5} />
            <text class="dep-edge-stub-label" x={p.fromLabel.x} y={p.fromLabel.y} text-anchor={p.fromLabel.anchor}>
              {p.fromText}
            </text>
            <path class={`${p.cls} dep-edge-stub`} d={d.get(`${p.key}#to`)} />
            {arrow && <polygon class={arrowCls(p.cls)} points={arrow} data-to={p.key.slice(p.key.indexOf('>') + 1)} />}
            <circle class="dep-edge-dot" cx={toTip.x} cy={toTip.y} r={2.5} />
            <text class="dep-edge-stub-label" x={p.toLabel.x} y={p.toLabel.y} text-anchor={p.toLabel.anchor}>
              {p.toText}
            </text>
          </g>
        );
      })}
    </>
  );
}
