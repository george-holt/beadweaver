'use strict';
/**
 * Full-page capture plan (bw-ygby). A screenshot shows only what is painted, so a page taller than its webview is
 * captured as ordered tiles: scroll to each tile's `top`, shoot the viewport. The last tile is pulled back so it ends
 * exactly at the bottom (it overlaps the one before; `top` is where it really starts).
 */

/** @returns {{ top: number, height: number }[]} tiles that together cover [0, scrollHeight). */
function planTiles(scrollHeight, viewHeight) {
  const total = Math.max(1, Math.ceil(scrollHeight));
  const view = Math.max(1, Math.floor(viewHeight));
  const tiles = [];
  for (let top = 0; top < total; top += view) {
    const start = Math.min(top, Math.max(0, total - view));
    tiles.push({ top: start, height: Math.min(view, total) });
  }
  return tiles;
}

/** True when the tiles leave no row of [0, scrollHeight) unshot. */
function covers(tiles, scrollHeight) {
  let reached = 0;
  for (const t of [...tiles].sort((a, b) => a.top - b.top)) {
    if (t.top > reached) return false;
    reached = Math.max(reached, t.top + t.height);
  }
  return reached >= Math.ceil(scrollHeight);
}

module.exports = { planTiles, covers };
