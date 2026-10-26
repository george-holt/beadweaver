import type { Box, Pt } from '../../src/views/dependencyLayout';
import { STUB_LABEL_GAP, STUB_LABEL_LINE_H, StubLabelPlacement, edgeStubs, showsFullPath, stubLabelPlacement } from '../../src/views/depGraphEdges';
import { DrawnPiece, Rect, depPathsWithJumps } from '../../src/views/depGraphJumps';

export { pathFor } from '../../src/views/depGraphJumps';

export interface DepBeadEdgeData {
  from: string;
  to: string;
  points: Pt[];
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
  // Labels cut on a top or bottom border (the epic-rows layout, bw-uczr.18) share that row's gap: where several
  // lines leave one bead, or two labels' text would run into each other, each later one stacks a line further out.
  const taken = new Map<string, [number, number][][]>();
  const stackFor = (tip: Pt, box: Box, text: string): number => {
    const side = tip.y === box.y + box.h ? 'bottom' : tip.y === box.y ? 'top' : undefined;
    if (side === undefined) {
      return 0;
    }
    const key = `${box.id}:${side}`;
    const levels = taken.get(key) ?? [];
    taken.set(key, levels);
    const span: [number, number] = [tip.x, tip.x + STUB_LABEL_GAP + text.length * 7];
    let k = levels.findIndex((spans) => spans.every(([l, r]) => span[1] < l || span[0] > r));
    if (k < 0) {
      k = levels.length;
      levels.push([]);
    }
    levels[k].push(span);
    return k;
  };
  const plans = edges.map((e): Plan => {
    const key = `${e.from}>${e.to}`;
    const cross = groupOf(e.from) !== groupOf(e.to);
    const cls = ['dep-edge', cross ? 'cross' : '', dim(e.from, e.to) ? 'dim' : ''].filter(Boolean).join(' ');
    const [fromBox, toBox] = [boxAt.get(groupOf(e.from) ?? ''), boxAt.get(groupOf(e.to) ?? '')];
    if (!(cross && fromBox && toBox) || showsFullPath(cross, revealed(e.from, e.to))) {
      return { kind: 'full', key, cls, points: e.points };
    }
    const { fromStub, toStub } = edgeStubs(e.points, fromBox, toBox);
    // Outside the box, in the gutter (bw-uczr.13): never over a card.
    const [fromText, toText] = [labelOf(e.to), labelOf(e.from)];
    const [fromTip, toTip] = [fromStub[fromStub.length - 1], toStub[0]];
    const fromLabel = stubLabelPlacement(fromTip, fromBox, 'from', stackFor(fromTip, fromBox, fromText));
    const toLabel = stubLabelPlacement(toTip, toBox, 'to', stackFor(toTip, toBox, toText));
    return { kind: 'stub', key, cls, fromStub, toStub, fromLabel, toLabel, fromText, toText };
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
  return (
    <>
      {plans.map((p) => {
        if (p.kind === 'full') {
          return (
            <g key={p.key} class="dep-edge-group full">
              <path class={p.cls} d={d.get(p.key)} />
            </g>
          );
        }
        const fromTip = p.fromStub[p.fromStub.length - 1];
        const toTip = p.toStub[0];
        return (
          <g key={p.key} class="dep-edge-group stub">
            <path class={`${p.cls} dep-edge-stub`} d={d.get(`${p.key}#from`)} />
            <circle class="dep-edge-dot" cx={fromTip.x} cy={fromTip.y} r={2.5} />
            <text class="dep-edge-stub-label" x={p.fromLabel.x} y={p.fromLabel.y} text-anchor={p.fromLabel.anchor}>
              {p.fromText}
            </text>
            <path class={`${p.cls} dep-edge-stub`} d={d.get(`${p.key}#to`)} />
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
