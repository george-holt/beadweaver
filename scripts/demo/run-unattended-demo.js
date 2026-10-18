#!/usr/bin/env node
'use strict';

/*
 * The unattended-verification demo (bw-phxb.5): three beads slung at once, real Claude Code sessions, none needs
 * the human to validate.
 *
 *   npm run demo:unattended            (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-unattended-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), commits a UI-test
 * stand-in to its main (`npm run test:ui`) and adds a third bead, `demo-ui`, whose criterion needs that command; then
 * opens it in a downloaded VS Code with this checkout's extension and a throwaway profile (maxSessions 3, no
 * sessionCommand: the real Claude session). src/test/demo/unattendedVerification.demo.ts drives the window and
 * writes docs/demos/unattended-verification/ (screenshots, walkthrough.md); this script turns the recorded frames
 * (captured about 1/s, at the window's native resolution) into recording.mp4 with ffmpeg (PATH, else the WinGet
 * Links location), falling back to recording.gif via scripts/demo/gif.js only when ffmpeg is unavailable, and
 * exits non-zero if any check failed. It spends real Claude capacity: three sessions, typically several minutes.
 */

const fs = require('node:fs');
const path = require('node:path');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode, installShippedCommands, SHIPPED_COMMAND_NAMES } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { execFileSync } = require('node:child_process');
const { recordFrames } = require('./recorder.js');
const { BD } = require('../seed-bw-demo');

const ROOT = path.resolve(__dirname, '..', '..');
const UI_COMMAND = 'npm run test:ui';
const FRAME_DELAY_CS = 25; // GIF fallback only: frames are ~1 s apart in real time, played at 4 per second
const RECORDING_FPS = 4; // mp4: frames are ~1 s apart in real time (FRAME_EVERY_MS), played back faster for a watchable pace

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** The third bead and the UI-test stand-in it needs, on top of a freshly seeded bw-demo. */
function addUiBead(demo) {
  fs.writeFileSync(path.join(demo, 'ui-standin.js'), "console.log('UI TEST PASS (stand-in for a suite that drives a UI)');\n");
  fs.writeFileSync(path.join(demo, 'package.json'), JSON.stringify({ name: 'bw-demo', private: true, scripts: { 'test:ui': 'node ui-standin.js' } }, null, 2) + '\n');
  // The real session runs `/bw-dispatch`, which the workspace must have (the extension refuses to launch without it
  // and offers "Install Commands"). createDemoWorkspace already seeds a fresh workspace with it (bw-jbdn); this
  // call is only load-bearing for an explicit `--demo <path>` run against a workspace whose own baseline predates
  // that fix (e.g. the shared, manually-maintained bw-demo).
  installShippedCommands(demo);
  git(demo, 'add', 'ui-standin.js', 'package.json', ...SHIPPED_COMMAND_NAMES.map((n) => `.claude/commands/${n}.md`));
  git(demo, 'commit', '-q', '-m', 'UI-test stand-in and the shipped commands for the unattended demo');
  execFileSync(
    BD,
    [
      'create', '--id', 'demo-ui', '--title', 'Record that the UI was checked',
      '--description', 'Add ui_note.txt containing the line `ui-checked`. The second criterion is a UI test; it is part of the work, not something for the owner to run. Touches ui_note.txt only.',
      '--acceptance', `1. ui_note.txt exists and contains the line: ui-checked\n2. \`${UI_COMMAND}\` exits 0. It drives the UI; the session runs it itself.`,
      '-t', 'task', '-p', '1', '--silent',
    ],
    { cwd: demo, encoding: 'utf8' },
  );
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:unattended' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'unattended-verification');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo); // the reseed removes one; this refuses if it could not
  addUiBead(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
        'beadweaver.lite.maxSessions': 3,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );

  // keep the harness report (criterion 3) and README; replace what this run regenerates
  for (const f of ['screenshots', 'frames', 'walkthrough.md', 'recording.mp4', 'recording.gif', 'run.log']) {
    fs.rmSync(path.join(out, f), { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'unattendedVerification.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_UI_COMMAND: UI_COMMAND, BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
  }

  const framesDir = path.join(out, 'frames');
  if (fs.existsSync(framesDir)) {
    const files = fs.readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort();
    if (files.length > 0) {
      const { file: recordingFile } = recordFrames({ framesDir, outDir: out, fps: RECORDING_FPS, framePattern: '%04d.png', gifFallback: { delayCs: FRAME_DELAY_CS, maxWidth: 900 } });
      const walkthroughPath = path.join(out, 'walkthrough.md');
      if (fs.existsSync(walkthroughPath)) {
        fs.writeFileSync(walkthroughPath, fs.readFileSync(walkthroughPath, 'utf8').replace('__RECORDING_LINK__', `[${recordingFile}](${recordingFile})`));
      }
    }
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
  if (failed) {
    throw failed;
  }
  fs.rmSync(path.join(out, 'run.log'), { force: true }); // kept only when the run failed, to diagnose it
  console.log(`Unattended-verification demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Unattended-verification demo failed:', err);
  process.exit(1);
});
