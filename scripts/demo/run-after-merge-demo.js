#!/usr/bin/env node
'use strict';

/*
 * The "[after-merge] criterion: Ready to merge, Merge, Review, Done, closed" demo (bw-uvke.24, split from bw-jjmt AC11).
 *
 *   npm run demo:after-merge   (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-after-merge-demo.js [path-to-bw-demo]
 *
 * Seeds one bead whose second criterion starts with [after-merge] into a fresh isolated bw-demo and opens it in a
 * downloaded VS Code with this extension, a throwaway profile and a scripted stand-in for the claude executable first on
 * PATH (scripts/demo/fake-claude.js, which runs fake-session.js: it hands off done with an after_merge step on the
 * [after-merge] criterion). src/test/demo/afterMerge.demo.ts drives the window and writes docs/demos/after-merge/
 * (screenshots, walkthrough.md, frames/); this script turns the frames into recording.mp4 with ffmpeg and exits non-zero
 * if any check failed. Same shape as run-review-demo.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { recordFrames } = require('./recorder.js');
const { commitDispatchCommand } = require('./run-review-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-after-merge';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** A directory holding claude.cmd, a scripted stand-in for the claude executable (scripts/demo/fake-claude.js). */
function fakeClaudeDir(log) {
  const dir = tempWorkspace('bw-fake-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nnode "${js}" %* >> "${log}" 2>&1\n`);
  return dir;
}

function addBead(demo) {
  execFileSync(
    BD,
    [
      'create', '--id', BEAD_ID, '--title', 'Write the welcome blurb', '--description', 'Add a short welcome blurb for first-time visitors.',
      '--acceptance', '1. A blurb file is committed on the bead branch\n2. [after-merge] Open the blurb on main and check it is there',
      '-t', 'task', '-p', '1', '--silent',
    ],
    { cwd: demo, encoding: 'utf8' },
  );
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:after-merge' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'after-merge');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin'); // the merge queue pushes main when there is an origin; this demo is local
  } catch {
    // none: the normal case
  }
  commitDispatchCommand(demo);
  addBead(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
        'beadweaver.lite.maxSessions': 2,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom',
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const log = path.join(out, 'sessions.log'); // kept only when the run failed, to diagnose it
  const shim = fakeClaudeDir(log);
  process.env.PATH = shim + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'afterMerge.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(shim);
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) {
    throw failed;
  }
  fs.rmSync(log, { force: true });
  console.log(`After-merge demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('After-merge demo failed:', err);
    process.exit(1);
  });
}
