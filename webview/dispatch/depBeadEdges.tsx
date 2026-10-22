import type { Box, Pt } from '../../src/views/dependencyLayout';
import { edgeStubs, showsFullPath, stubLabelPlacement } from '../../src/views/depGraphEdges';

export interface DepBeadEdgeData {
  from: string;
  to: string;
  points: Pt[];
}

export function pathFor(points: readonly Pt[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
}

/**
 * The Dependencies view's beads-level edges layer (bw-gkqm.5, amending bw-gkqm's cross-epic-stub decision
 * for this view): a same-group edge always draws in full. A cross-group edge draws, at rest, only the two
 * box-clipped stubs {@link edgeStubs} computes -- the piece of its path that stays inside its own
 * endpoint's group, never the gutter or another group's box or label (both sit entirely outside every box,
 * so the stub rule keeps "label intersections = 0" by construction, not by tuning a pixel length). Hovering
 * either endpoint, or the edge sitting on the current selection path, reveals the full path instead
 * (`revealed`, decided by the caller, which knows hover and selection state). A dot and a short label name
 * the far end at each stub's cut point, so collapsing the line to a stub does not also hide which epic it
 * leads to. Pulled out of depGraph.tsx (bw-gkqm.5) so this layer -- preact only, no webview host, no vscode
 * -- can be rendered and asserted on directly (`preact-render-to-string`), the same way markGeometry.ts /
 * BeadweaverMark.tsx are split for beadweaverMark.test.ts.
 */
export function DepBeadEdges({
  edges,
  groupBoxes,
  groupOf,
  dim,
  revealed,
  labelOf,
}: {
  edges: readonly DepBeadEdgeData[];
  groupBoxes: readonly Box[];
  groupOf: (id: string) => string | undefined;
  dim: (from: string, to: string) => boolean;
  revealed: (from: string, to: string) => boolean;
  labelOf: (id: string) => string;
}) {
  const boxAt = new Map(groupBoxes.map((b): [string, Box] => [b.id, b]));
  return (
    <>
      {edges.map((e) => {
        const key = `${e.from}>${e.to}`;
        const cross = groupOf(e.from) !== groupOf(e.to);
        const cls = ['dep-edge', cross ? 'cross' : '', dim(e.from, e.to) ? 'dim' : ''].filter(Boolean).join(' ');
        const [fromBox, toBox] = [boxAt.get(groupOf(e.from) ?? ''), boxAt.get(groupOf(e.to) ?? '')];
        if (!(cross && fromBox && toBox) || showsFullPath(cross, revealed(e.from, e.to))) {
          return (
            <g key={key} class="dep-edge-group full">
              <path class={cls} d={pathFor(e.points)} />
            </g>
          );
        }
        const { fromStub, toStub } = edgeStubs(e.points, fromBox, toBox);
        const fromTip = fromStub[fromStub.length - 1];
        const toTip = toStub[0];
        // Outside the box, in the gutter (bw-uczr.13): never over a card.
        const fromLabel = stubLabelPlacement(fromTip, fromBox, 'from');
        const toLabel = stubLabelPlacement(toTip, toBox, 'to');
        return (
          <g key={key} class="dep-edge-group stub">
            <path class={`${cls} dep-edge-stub`} d={pathFor(fromStub)} />
            <circle class="dep-edge-dot" cx={fromTip.x} cy={fromTip.y} r={2.5} />
            <text class="dep-edge-stub-label" x={fromLabel.x} y={fromLabel.y} text-anchor={fromLabel.anchor}>
              {labelOf(e.to)}
            </text>
            <path class={`${cls} dep-edge-stub`} d={pathFor(toStub)} />
            <circle class="dep-edge-dot" cx={toTip.x} cy={toTip.y} r={2.5} />
            <text class="dep-edge-stub-label" x={toLabel.x} y={toLabel.y} text-anchor={toLabel.anchor}>
              {labelOf(e.from)}
            </text>
          </g>
        );
      })}
    </>
  );
}
