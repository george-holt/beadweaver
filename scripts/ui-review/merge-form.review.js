#!/usr/bin/env node
'use strict';
/*
 * UI review of the Merge form's Checks section (bw-xyyk):  node scripts/ui-review/merge-form.review.js <out-dir>
 *
 * Shows the merge-form-failed-recheck fixture (a passed Build and tests, then a failed Re-check) in dark and light, whole page,
 * and writes <theme>-NN.png tiles and <theme>.snapshot.txt to <out-dir> (the bead's ignored media folder,
 * `node scripts/demo/media-dir.js <bead-id>`). Needs `npm run compile` and `npm run compile:tests`. Runs in the isolated
 * review window only: nothing touches a real repo, ~/.claude or the live bead store.
 *
 * It drives the window directly rather than through the MCP `show`: the Ready to merge label the fixture sets is the
 * dispatcher's, and the demo workspace's dispatcher takes it off again a few seconds later (the bead has no real session), so the
 * theme is set first and the fixture, the open and the capture follow at once.
 */
const fs = require('node:fs');
const path = require('node:path');
const { openWindow } = require('./window.js');
const fixtures = require('./fixtures/index.js');

const FIXTURE = 'merge-form-failed-recheck';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('usage: merge-form.review.js <out-dir>');
  fs.mkdirSync(out, { recursive: true });
  const w = await openWindow({ log: (m) => console.log(`ui-review ${m}`) });
  try {
    for (const theme of ['dark', 'light']) {
      await w.setTheme(theme);
      await w.loadFixture((ctx) => fixtures.applyFixture(ctx.workspace, ctx.home, FIXTURE));
      await w.open('merge-form', { expect: 'Checks', args: fixtures.FIXTURES[FIXTURE].openArgs });
      const cap = await w.capture({ target: 'webview', fullPage: true });
      const tiles = cap.tiles && cap.tiles.length > 0 ? cap.tiles.map((t) => t.png) : [cap.png];
      tiles.forEach((png, i) => fs.writeFileSync(path.join(out, `${theme}-${String(i + 1).padStart(2, '0')}.png`), png));
      fs.writeFileSync(path.join(out, `${theme}.snapshot.txt`), cap.snapshot);
      console.log(`${theme}: ${tiles.length} images written to ${out}`);
    }
  } finally {
    await w.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
