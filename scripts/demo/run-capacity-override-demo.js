#!/usr/bin/env node
'use strict';

/*
 * The capacity meters fed two ways (bw-tgnf): one isolated run with the live probe (BW_DEMO_CAPACITY unset), one
 * with a set reading (BW_DEMO_CAPACITY=<file>), both through scripts/demo/capture-bw-tgnf.ts, so the two captures
 * show the same control.
 *
 *   npm run demo:capacity-override [-- <override.json>]
 *
 * The override defaults to docs/demos/capacity-overrides/dale-ending.json. Writes docs/demos/bw-tgnf/live/ and
 * docs/demos/bw-tgnf/set/. Runs `vendor:sdk` first, as demo:capacity does, so the packaged extension under test
 * carries the Agent SDK and the live run has a real shot at a reading (it captures whatever the probe returns).
 */

const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

function main() {
  const override = path.resolve(process.argv[2] ?? path.join(ROOT, 'docs', 'demos', 'capacity-overrides', 'dale-ending.json'));
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'vendor-sdk', 'run.js')], { stdio: 'inherit' });
  } catch (e) {
    console.warn(`demo:capacity-override: vendor:sdk failed (${e.message}); the live run's probe will degrade to "no reading"`);
  }
  const runs = [
    { name: 'live', capacity: undefined },
    { name: 'set', capacity: override },
  ];
  for (const r of runs) {
    const env = { ...process.env };
    delete env.BW_DEMO_CAPACITY;
    if (r.capacity) env.BW_DEMO_CAPACITY = r.capacity;
    const res = spawnSync(process.execPath, [
      path.join(__dirname, 'run-extest.js'),
      '--label', `demo:capacity-override:${r.name}`,
      '--script', 'out/demo/capture-bw-tgnf.js',
      '--settings', 'scripts/demo/code-settings.json',
      '--out', path.join(ROOT, 'docs', 'demos', 'bw-tgnf', r.name),
    ], { stdio: 'inherit', cwd: ROOT, env });
    if (res.status !== 0) throw new Error(`the ${r.name} run exited ${res.status}`);
  }
  console.log('Capacity override captures written to docs/demos/bw-tgnf/{live,set}');
}

try {
  main();
} catch (err) {
  console.error('Capacity override demo failed:', err.message);
  process.exit(1);
}
