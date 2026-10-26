/**
 * Geometry for the Dependencies view's beads-level edges (bw-gkqm.5, amending bw-gkqm's "cross-epic edges
 * are labelled stubs at rest" decision for this view). ELK's `ORTHOGONAL` edge routing (`dependencyLayout.ts`)
 * gives every edge an axis-aligned polyline; a same-group edge stays inside its one shared group box the
 * whole way (ELK scopes it there, `layoutBeads`'s own doc comment), so it always draws in full. A
 * cross-group edge instead draws, at rest, only the piece of that polyline inside its own endpoint's group
 * box -- clipped exactly at the box border -- never the gutter between groups or another group's box or
 * label, both of which sit entirely outside every box. The two clipped pieces are what a reader calls the
 * "stub"; the full, joined path is what the caller (`depGraph.tsx`) draws instead once either end is
 * hovered or the edge sits on the current selection path.
 */
import type { Box, Pt } from './dependencyLayout';

function inside(p: Pt, box: Box): boolean {
  return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
}

/** Where the axis-aligned segment `a`->`b` first leaves `box`, given `a` is inside it; `undefined` when `b` is inside too (the segment never leaves). */
function exitPoint(a: Pt, b: Pt, box: Box): Pt | undefined {
  if (inside(b, box)) {
    return undefined;
  }
  if (a.x === b.x) {
    if (b.y > box.y + box.h) {
      return { x: a.x, y: box.y + box.h };
    }
    if (b.y < box.y) {
      return { x: a.x, y: box.y };
    }
    return undefined;
  }
  if (b.x > box.x + box.w) {
    return { x: box.x + box.w, y: a.y };
  }
  if (b.x < box.x) {
    return { x: box.x, y: a.y };
  }
  return undefined;
}

/**
 * `points` from its start, up to and including the exact point where the path first leaves `box`
 * (inclusive); the whole path when it never leaves. `points[0]` is assumed inside `box` -- true for every
 * edge this view lays out, since an edge always starts on its own bead, and `layoutBeads` places every bead
 * inside its own group's box.
 */
export function clipToBox(points: readonly Pt[], box: Box): Pt[] {
  const out: Pt[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const exit = exitPoint(points[i - 1], points[i], box);
    if (exit) {
      out.push(exit);
      return out;
    }
    out.push(points[i]);
  }
  return out;
}

export interface EdgeStubs {
  fromStub: Pt[];
  toStub: Pt[];
}

/** Both ends' stubs for a cross-group edge: `points` clipped to `fromBox` from the start, and to `toBox` from the end. */
export function edgeStubs(points: readonly Pt[], fromBox: Box, toBox: Box): EdgeStubs {
  const fromStub = clipToBox(points, fromBox);
  const toStub = clipToBox([...points].reverse(), toBox).reverse();
  return { fromStub, toStub };
}

/**
 * What revealing a cross-group edge adds between its two stubs (bw-uczr.20): `points` from the from-stub's cut
 * point to the to-stub's, so `fromStub`, this and `toStub` join into the full path. In the epic-rows layout
 * (`layoutBeadRows`) this piece runs only through the gaps between rows and the canvas margin beside them, never
 * through another row's box.
 */
export function crossRoute(points: readonly Pt[], fromBox: Box, toBox: Box): Pt[] {
  const fromStub = clipToBox(points, fromBox);
  const rest = [fromStub[fromStub.length - 1], ...points.slice(fromStub.length - 1)];
  const back = clipToBox([...rest].reverse(), toBox);
  const m = back.length - 1;
  return [...rest.slice(0, rest.length - m), back[m]];
}

export interface StubLabelPlacement {
  x: number;
  /** The text baseline. */
  y: number;
  anchor: 'start' | 'end';
}

/** A stub label's text is a meta-size line (depGraph.css's `.dep-edge-stub-label`, 12px): the gap kept between it and the line or border it labels. */
export const STUB_LABEL_GAP = 4;
/** One meta-size line's height, for placing a label below its stub's line. */
export const STUB_LABEL_LINE_H = 12;

/**
 * Where a stub's far-end label goes (`tip` is the stub's cut point, on its own group `box`'s border): outside
 * the box, in the gutter, so it never prints over a card inside it (bw-uczr.13 -- the Graph view's card
 * fills its group to 10px of the border). A from-stub's label sits above the line, a to-stub's below it, so
 * one edge's two labels never share a band when ELK routes it straight across a gutter.
 *
 * A cut on the top or bottom border (the epic-rows layout, bw-uczr.18, whose cross-epic lines leave a row
 * vertically into the gap between rows) puts the label in that gap instead: below a bottom cut, above a top
 * one, beside the line. `stack` moves it one line further into the gap per step, for labels the caller found
 * would otherwise overprint at the same border.
 */
export function stubLabelPlacement(tip: Pt, box: Box, end: 'from' | 'to', stack = 0): StubLabelPlacement {
  const step = stack * (STUB_LABEL_LINE_H + STUB_LABEL_GAP);
  if (tip.y === box.y + box.h && tip.x !== box.x && tip.x !== box.x + box.w) {
    return { x: tip.x + STUB_LABEL_GAP, y: tip.y + STUB_LABEL_GAP + STUB_LABEL_LINE_H + step, anchor: 'start' };
  }
  if (tip.y === box.y && tip.x !== box.x && tip.x !== box.x + box.w) {
    return { x: tip.x + STUB_LABEL_GAP, y: tip.y - STUB_LABEL_GAP - step, anchor: 'start' };
  }
  const y = end === 'from' ? tip.y - STUB_LABEL_GAP : tip.y + STUB_LABEL_GAP + STUB_LABEL_LINE_H;
  // Cut on the left border: the text runs leftward, away from the box. Right border: rightward from the line.
  return tip.x === box.x ? { x: tip.x - STUB_LABEL_GAP, y, anchor: 'end' } : { x: tip.x + STUB_LABEL_GAP, y, anchor: 'start' };
}

/** Whether an edge draws its full path right now: a same-group edge always does; a cross-group edge only once `revealed` (hover or selection path -- the caller decides which). */
export function showsFullPath(cross: boolean, revealed: boolean): boolean {
  return !cross || revealed;
}
