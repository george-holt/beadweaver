#!/usr/bin/env node
'use strict';

/*
 * The low-fuel warning (bw-hjrn.9), isolated runs through scripts/demo/capture-bw-hjrn9.ts, one per reading:
 *
 *   reaches-reserve  docs/demos/capacity-overrides/dale-ending.json: the window is on pace into its 15% reserve.
 *   runs-out         docs/demos/capacity-overrides/window-running-out.json, first step: on pace to run out.
 *   in-reserve       the same file, caught after its 40s step: already in the reserve.
 *   both             docs/demos/bw-hjrn.9/both-running-low.json: window in its reserve, week on pace to run out.
 *
 *   npm run demo:capacity-warning
 *
 * Writes docs/demos/bw-hjrn.9/<run>/.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'demos', 'bw-hjrn.9');
const OVERRIDES = path.join(ROOT, 'docs', 'demos', 'capacity-overrides');

const runs = [
  { name: 'reaches-reserve', capacity: path.join(OVERRIDES, 'dale-ending.json') },
  { name: 'runs-out', capacity: path.join(OVERRIDES, 'window-running-out.json') },
  { name: 'in-reserve', capacity: path.join(OVERRIDES, 'window-running-out.json'), settleSeconds: 40 },
  { name: 'both', capacity: path.join(OUT, 'both-running-low.json') },
];

for (const r of runs) {
  const env = { ...process.env, BW_DEMO_CAPACITY: r.capacity, BW_DEMO_SETTLE_SECONDS: String(r.settleSeconds ?? 0) };
  const res = spawnSync(process.execPath, [
    path.join(__dirname, 'run-extest.js'),
    '--label', `demo:capacity-warning:${r.name}`,
    '--script', 'out/demo/capture-bw-hjrn9.js',
    '--settings', 'scripts/demo/code-settings.json',
    '--out', path.join(OUT, r.name),
  ], { stdio: 'inherit', cwd: ROOT, env });
  if (res.status !== 0) {
    console.error(`Capacity warning demo: the ${r.name} run exited ${res.status}`);
    process.exit(1);
  }
}
console.log('Capacity warning captures written to docs/demos/bw-hjrn.9/{reaches-reserve,runs-out,in-reserve,both}');
