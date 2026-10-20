#!/usr/bin/env node
'use strict';

/*
 * The "Bead CRUD from VS Code" demo (bw-yzwf.10, the epic's user-point-of-view demo).
 *
 *   npm run demo:bead-crud       (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-bead-crud-demo.js [path-to-bw-demo]
 *
 * Seeds a throwaway bw-demo (never this repo's own live store) with the "complex" scenario, opens it in a
 * downloaded VS Code with this extension and a throwaway profile, and runs src/test/demo/beadCrud.demo.ts in the
 * extension host. That script creates a child of the `demo-obs` epic and drives every bead-CRUD surface on it
 * (edit acceptance criteria and save, a refused stale save, edit labels, resolve a label conflict from Needs You,
 * add/remove a dependency, rename, delete with the dependents warning), writing docs/demos/bead-crud/ (screenshots,
 * walkthrough.md, frames/). This script turns the frames into bead-crud.mp4 at window resolution with ffmpeg, and
 * asserts this repo's own live bead store's count is unchanged before and after (bw-yzwf.10 AC2: the whole run
 * happens against the throwaway workspace, never this one).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo.js');

const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** This repo's own live bead store's issue count (docs/testing.md: the demo never runs against it). */
function liveStoreBeadCount() {
  const out = execFileSync(BD, ['list', '--all', '--json', '--limit', '0'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });
  return JSON.parse(out).length;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const beforeLiveCount = liveStoreBeadCount();

  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:bead-crud' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bead-crud');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), '--scenario', 'complex', demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'beadCrud.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // 2 fps (the capture rate); padded to even dimensions for yuv420p
    recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  }
  fs.rmSync(frames, { recursive: true, force: true });

  // The recorder always writes recording.mp4 (and recording.gif on an ffmpeg-less fallback); this demo's own
  // acceptance criterion names bead-crud.mp4, so rename in place rather than teaching the shared module a new name.
  for (const [from, to] of [['recording.mp4', 'bead-crud.mp4'], ['recording.gif', 'bead-crud.gif'], ['recording.srt', 'bead-crud.srt']]) {
    const src = path.join(out, from);
    if (fs.existsSync(src)) fs.renameSync(src, path.join(out, to));
  }
  const walkthrough = path.join(out, 'walkthrough.md');
  if (fs.existsSync(walkthrough)) {
    fs.writeFileSync(walkthrough, fs.readFileSync(walkthrough, 'utf8').replace(/recording\.(mp4|gif|srt)/g, 'bead-crud.$1'));
  }

  const afterLiveCount = liveStoreBeadCount();
  assert.strictEqual(afterLiveCount, beforeLiveCount, `this repo's own live bead store changed: ${beforeLiveCount} -> ${afterLiveCount} issues (the demo must run only against its throwaway workspace)`);

  if (failed) {
    throw failed;
  }
  console.log(`Bead-CRUD demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Bead-CRUD demo failed:', err);
  process.exit(1);
});
