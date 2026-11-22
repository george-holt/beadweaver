/**
 * Where a webview's elements sit in the recorded window, as shares of it (bw-vjme). The film frames the State and graph beats
 * on regions of the screen (scripts/demo/explainer/assemble.js regionFrame); the take measures them from the page it
 * records, in the window shape it is recorded in, so the framing follows the layout and nothing is guessed.
 */

import { inPage, inWebview } from './promoUi';

/** A rectangle as shares of the window: 0 is its left/top edge, 1 its right/bottom. */
export interface Region {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The union of `elements` (expressions over the webview's `document`) as a share of the window. `marker` is the expression
 * (over `document_`) that picks the webview, as inWebview's.
 */
export async function regionOf(marker: string, elements: string[]): Promise<Region> {
  const inner = await inWebview<{ l: number; t: number; r: number; b: number; w: number; h: number } | null>(
    marker,
    `(() => { const els = [${elements.join(', ')}].filter(Boolean); if (els.length !== ${elements.length}) return null; const rs = els.map((e) => e.getBoundingClientRect());
      return { l: Math.min(...rs.map((r) => r.left)), t: Math.min(...rs.map((r) => r.top)), r: Math.max(...rs.map((r) => r.right)), b: Math.max(...rs.map((r) => r.bottom)), w: window.innerWidth, h: window.innerHeight }; })()`,
  );
  if (!inner) {
    throw new Error(`regionOf: not every element is on the page: ${elements.join(', ')}`);
  }
  // The webview's own frame in the workbench page: the largest visible one (the editor showing it).
  const host = await inPage<{ left: number; top: number; width: number; height: number; ww: number; wh: number } | null>(
    `(() => { const fs = [...document.querySelectorAll('iframe.webview')].map((f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => b.width * b.height - a.width * a.height);
      return fs.length ? { left: fs[0].left, top: fs[0].top, width: fs[0].width, height: fs[0].height, ww: window.innerWidth, wh: window.innerHeight } : null; })()`,
  );
  if (!host) {
    throw new Error('regionOf: no webview frame is visible in the workbench page');
  }
  const [sx, sy] = [host.width / inner.w, host.height / inner.h];
  const share = (v: number, origin: number, scale: number, whole: number): number => Math.max(0, Math.min(1, (origin + v * scale) / whole));
  return {
    left: share(inner.l, host.left, sx, host.ww),
    top: share(inner.t, host.top, sy, host.wh),
    right: share(inner.r, host.left, sx, host.ww),
    bottom: share(inner.b, host.top, sy, host.wh),
  };
}
