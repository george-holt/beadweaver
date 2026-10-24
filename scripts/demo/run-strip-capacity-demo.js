#!/usr/bin/env node
'use strict';

/*
 * The sidebar strip's capacity meters (bw-hjrn.16), two isolated runs through scripts/demo/capture-bw-hjrn16.ts:
 * one with a set reading (docs/demos/capacity-overrides/dale-ending.json) and one with no reading (a set file whose
 * window and week are null -- the probe's own "no reading", with the live probe off so the recorder's real plan
 * usage never shows).
 *
 *   npm run demo:strip-capacity
 *
 * Writes docs/demos/bw-hjrn.16/reading/ and docs/demos/bw-hjrn.16/no-reading/.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'demos', 'bw-hjrn.16');

const runs = [
  { name: 'reading', capacity: path.join(ROOT, 'docs', 'demos', 'capacity-overrides', 'dale-ending.json') },
  { name: 'no-reading', capacity: path.join(OUT, 'no-reading.json') },
];

for (const r of runs) {
  const env = { ...process.env, BW_DEMO_CAPACITY: r.capacity };
  const res = spawnSync(process.execPath, [
    path.join(__dirname, 'run-extest.js'),
    '--label', `demo:strip-capacity:${r.name}`,
    '--script', 'out/demo/capture-bw-hjrn16.js',
    '--settings', 'scripts/demo/code-settings.json',
    '--out', path.join(OUT, r.name),
  ], { stdio: 'inherit', cwd: ROOT, env });
  if (res.status !== 0) {
    console.error(`Strip capacity demo: the ${r.name} run exited ${res.status}`);
    process.exit(1);
  }
}
console.log('Strip capacity captures written to docs/demos/bw-hjrn.16/{reading,no-reading}');
