'use strict';

// The Dependencies view's paint order (webview/dispatch/depGraph.css): an epic's group box is an absolutely positioned
// panel with an opaque background, drawn after the lines' svg (depGraph.tsx), so without a z-index it covers every line
// inside the epic -- found filming the explainer (bw-bfyd, 2026-11-21), where the epic showed its cards and no lines.
// The lines must paint above the group panels, and the cards above the lines.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'webview', 'dispatch', 'depGraph.css'), 'utf8');

/** The z-index a selector's own rule blocks set (the last one wins), or 0 when none does. */
function zIndexOf(selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blocks = [...CSS.matchAll(new RegExp(`(?:^|[},\\s])${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]);
  const set = blocks.map((b) => /z-index:\s*(-?\d+)/.exec(b)?.[1]).filter((v) => v !== undefined);
  return set.length ? Number(set.at(-1)) : 0;
}

test('the dependency lines paint above an epic\'s group panel, so a line inside an epic is visible', () => {
  assert.ok(zIndexOf('.dep-edges') > zIndexOf('.dep-bead-group'), `.dep-edges z-index ${zIndexOf('.dep-edges')} vs .dep-bead-group ${zIndexOf('.dep-bead-group')}`);
});

test('the bead cards and folded chains paint above the lines, so a line never crosses a card\'s text', () => {
  // A bead is the Graph view's own .card placed in the canvas (depGraph.tsx DepBeadCard); a folded run is a .dep-bead.
  for (const sel of ['.dep-canvas .card', '.dep-bead']) {
    assert.ok(zIndexOf(sel) > zIndexOf('.dep-edges'), `${sel} z-index ${zIndexOf(sel)} vs .dep-edges ${zIndexOf('.dep-edges')}`);
  }
});
