#!/usr/bin/env node
'use strict';

/*
 * The persistent capacity alert (bw-cbxp AC2), one isolated run through scripts/demo/capture-bw-cbxp.ts with the
 * window on pace to run out (docs/demos/capacity-overrides/window-running-out.json).
 *
 *   npm run demo:persistent-alert
 *
 * Writes .beads/bw-media/bw-cbxp/ (not committed).
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
// Screenshots are not committed (media rule): they go to the bead's shared folder, .beads/bw-media/bw-cbxp/.
const OUT = require('./media-dir.js').ensureMediaDir('bw-cbxp', ROOT);
const CAPACITY = path.join(ROOT, 'docs', 'demos', 'capacity-overrides', 'window-running-out.json');

const res = spawnSync(process.execPath, [
  path.join(__dirname, 'run-extest.js'),
  '--label', 'demo:persistent-alert',
  '--script', 'out/demo/capture-bw-cbxp.js',
  '--settings', 'scripts/demo/code-settings.json',
  '--out', OUT,
], { stdio: 'inherit', cwd: ROOT, env: { ...process.env, BW_DEMO_CAPACITY: CAPACITY } });
if (res.status !== 0) {
  console.error(`Persistent alert demo: the run exited ${res.status}`);
  process.exit(1);
}
console.log(`Persistent alert captures written to ${OUT}`);
