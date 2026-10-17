// GENERATED FILE -- do not hand-edit.
//
// Source of truth: docs/design/source/logo/generate.mjs (the designer's handoff, final geometry
// and colour). This file is the one-off output of a single run of that script: per size, the
// thread/crossing mask rects, the thread bead rects (clockwise: top, right, bottom, left), the
// 16px centre bead, and the rotate/scale transform, taken from its exported `mark()` function
// (generate.mjs's own mask/bead construction, `parts()`, is not exported, so this file holds its
// computed output rather than re-deriving it).
//
// Regenerate by re-running the extraction against generate.mjs and replacing MARK_GEOMETRY below;
// generate.mjs cannot be imported into the webview bundle itself (the bundle is iife/browser,
// esbuild.js:42-43, and the script has a top-level `await import('node:fs')`).

export interface MarkRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: '#fff' | '#000';
  rx?: number;
}

export interface BeadRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MarkSizeGeometry {
  size: 16 | 24 | 32 | 96;
  /** The transform on both the mask's <g> and the drawing's own <g>: rotate 45°, scale 0.92, about the centre. */
  transform: string;
  /** The thread/crossing mask, in draw order: the two full-length thread bars, then each crossing's over/under cutout. */
  maskRects: MarkRect[];
  /** Thread beads in clockwise order (top, right, bottom, left); empty at 16px, which has only a centre bead. */
  beads: BeadRect[];
  /** 16px only: the single centre bead (thread beads are too small to read at this size). */
  centreBead?: { cx: number; cy: number; r: number };
}

export const MARK_GEOMETRY: Record<16 | 24 | 32 | 96, MarkSizeGeometry> = {
  16: {
    size: 16,
    transform: 'translate(8 8) rotate(45) scale(0.92) translate(-8 -8)',
    maskRects: [
      { x: 2, y: 3.917, width: 12, height: 1.5, rx: 0.667, fill: '#fff' },
      { x: 2, y: 10.583, width: 12, height: 1.5, rx: 0.667, fill: '#fff' },
      { x: 3.917, y: 2, width: 1.5, height: 12, rx: 0.667, fill: '#fff' },
      { x: 10.583, y: 2, width: 1.5, height: 12, rx: 0.667, fill: '#fff' },
      { x: 2.917, y: 3.25, width: 3.5, height: 2.833, fill: '#000' },
      { x: 3.25, y: 3.917, width: 2.833, height: 1.5, fill: '#fff' },
      { x: 3.25, y: 9.583, width: 2.833, height: 3.5, fill: '#000' },
      { x: 3.917, y: 9.917, width: 1.5, height: 2.833, fill: '#fff' },
      { x: 9.917, y: 2.917, width: 2.833, height: 3.5, fill: '#000' },
      { x: 10.583, y: 3.25, width: 1.5, height: 2.833, fill: '#fff' },
      { x: 9.583, y: 9.917, width: 3.5, height: 2.833, fill: '#000' },
      { x: 9.917, y: 10.583, width: 2.833, height: 1.5, fill: '#fff' },
    ],
    beads: [],
    centreBead: { cx: 8, cy: 8, r: 1.75 },
  },
  24: {
    size: 24,
    transform: 'translate(12 12) rotate(45) scale(0.92) translate(-12 -12)',
    maskRects: [
      { x: 3, y: 6, width: 18, height: 2, rx: 1, fill: '#fff' },
      { x: 3, y: 16, width: 18, height: 2, rx: 1, fill: '#fff' },
      { x: 6, y: 3, width: 2, height: 18, rx: 1, fill: '#fff' },
      { x: 16, y: 3, width: 2, height: 18, rx: 1, fill: '#fff' },
      { x: 5, y: 5, width: 4, height: 4, fill: '#000' },
      { x: 5, y: 6, width: 4, height: 2, fill: '#fff' },
      { x: 5, y: 15, width: 4, height: 4, fill: '#000' },
      { x: 6, y: 15, width: 2, height: 4, fill: '#fff' },
      { x: 15, y: 5, width: 4, height: 4, fill: '#000' },
      { x: 16, y: 5, width: 2, height: 4, fill: '#fff' },
      { x: 15, y: 15, width: 4, height: 4, fill: '#000' },
      { x: 15, y: 16, width: 4, height: 2, fill: '#fff' },
    ],
    beads: [
      { x: 10.25, y: 4.75, width: 3.5, height: 4.5 },
      { x: 14.75, y: 10.25, width: 4.5, height: 3.5 },
      { x: 10.25, y: 14.75, width: 3.5, height: 4.5 },
      { x: 4.75, y: 10.25, width: 4.5, height: 3.5 },
    ],
  },
  32: {
    size: 32,
    transform: 'translate(16 16) rotate(45) scale(0.92) translate(-16 -16)',
    maskRects: [
      { x: 4, y: 8, width: 24, height: 2.667, rx: 1.333, fill: '#fff' },
      { x: 4, y: 21.333, width: 24, height: 2.667, rx: 1.333, fill: '#fff' },
      { x: 8, y: 4, width: 2.667, height: 24, rx: 1.333, fill: '#fff' },
      { x: 21.333, y: 4, width: 2.667, height: 24, rx: 1.333, fill: '#fff' },
      { x: 7, y: 6.667, width: 4.667, height: 5.333, fill: '#000' },
      { x: 6.667, y: 8, width: 5.333, height: 2.667, fill: '#fff' },
      { x: 6.667, y: 20.333, width: 5.333, height: 4.667, fill: '#000' },
      { x: 8, y: 20, width: 2.667, height: 5.333, fill: '#fff' },
      { x: 20, y: 7, width: 5.333, height: 4.667, fill: '#000' },
      { x: 21.333, y: 6.667, width: 2.667, height: 5.333, fill: '#fff' },
      { x: 20.333, y: 20, width: 4.667, height: 5.333, fill: '#000' },
      { x: 20, y: 21.333, width: 5.333, height: 2.667, fill: '#fff' },
    ],
    beads: [
      { x: 13.667, y: 6.333, width: 4.667, height: 6 },
      { x: 19.667, y: 13.667, width: 6, height: 4.667 },
      { x: 13.667, y: 19.667, width: 4.667, height: 6 },
      { x: 6.333, y: 13.667, width: 6, height: 4.667 },
    ],
  },
  96: {
    size: 96,
    transform: 'translate(48 48) rotate(45) scale(0.92) translate(-48 -48)',
    maskRects: [
      { x: 12, y: 24, width: 72, height: 8, rx: 4, fill: '#fff' },
      { x: 12, y: 64, width: 72, height: 8, rx: 4, fill: '#fff' },
      { x: 24, y: 12, width: 8, height: 72, rx: 4, fill: '#fff' },
      { x: 64, y: 12, width: 8, height: 72, rx: 4, fill: '#fff' },
      { x: 23, y: 20, width: 10, height: 16, fill: '#000' },
      { x: 20, y: 24, width: 16, height: 8, fill: '#fff' },
      { x: 20, y: 63, width: 16, height: 10, fill: '#000' },
      { x: 24, y: 60, width: 8, height: 16, fill: '#fff' },
      { x: 60, y: 23, width: 16, height: 10, fill: '#000' },
      { x: 64, y: 20, width: 8, height: 16, fill: '#fff' },
      { x: 63, y: 60, width: 10, height: 16, fill: '#000' },
      { x: 60, y: 64, width: 16, height: 8, fill: '#fff' },
    ],
    beads: [
      { x: 41, y: 19, width: 14, height: 18 },
      { x: 59, y: 41, width: 18, height: 14 },
      { x: 41, y: 59, width: 14, height: 18 },
      { x: 19, y: 41, width: 18, height: 14 },
    ],
  },
};
