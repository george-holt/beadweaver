#!/usr/bin/env node
'use strict';

/*
 * The "customer-value thread, end to end" demo (bw-jmqz.7, the closing demo of epic bw-jmqz).
 *
 *   npm run demo:decision       (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-decision-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), adds an epic with a
 * Customer value paragraph and one child bead whose second criterion is [review], and opens it in a downloaded
 * VS Code with this extension and a throwaway profile whose beadweaver.lite.sessionCommand runs
 * scripts/demo/fake-decision-session.js (a stand-in for Claude Code that raises a real AskUserQuestion shaped as
 * the Scope ask, bw-jmqz.6, then hands off done). src/test/demo/decision.demo.ts drives the window through: Sling
 * Epic... and its preview; the Scope ask answered with Defer to a new bead; Merge... opening the decision screen,
 * where the [review] criterion is marked unsatisfied and Accept and defer... both queues the merge and files a
 * second follow-up; and, once both follow-ups exist, Sling Epic... run again on the same epic, now showing them
 * as new children carrying the inherited customer value. Writes docs/demos/decision-screen/ (screenshots,
 * walkthrough.md, frames/); this script turns the frames into recording.mp4 with ffmpeg.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');

const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const EPIC = 'demo-flow';
const BEAD = 'demo-flow-a';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** The epic (with its Customer value paragraph) and the one child bead the session works, carrying a [review] criterion. */
function addDecisionFixture(demo) {
  const create = (args) => execFileSync(BD, ['create', ...args, '--silent'], { cwd: demo, encoding: 'utf8' });
  create([
    '--id', EPIC, '--title', 'Welcome and goodbye blurbs', '-t', 'epic', '-p', '1',
    '--description', 'Customer value: a first-time visitor who currently lands on a bare page, so they get a warm welcome and a clear goodbye instead.',
  ]);
  create([
    '--id', BEAD, '--title', 'Write the welcome blurb', '-t', 'task', '-p', '1',
    '--description', 'Add a short welcome blurb for first-time visitors. The wording is a human judgement.',
    '--acceptance', '1. A blurb file is committed on the bead branch\n2. [review] The blurb reads warm and clear to a first-time visitor',
  ]);
  execFileSync(BD, ['update', BEAD, '--parent=' + EPIC, '--json'], { cwd: demo, encoding: 'utf8' });
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:decision' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'decision-screen');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo); // the reseed removes one; this refuses if it could not
  // The merge queue pushes main when the workspace has an origin; another session's test setup may have left one. This demo is local.
  try {
    git(demo, 'remote', 'remove', 'origin');
  } catch {
    // none: the normal case
  }
  addDecisionFixture(demo);

  // beadweaver.lite.verifyCommands/maxSessions are migrated once from the WORKSPACE's own .vscode/settings.json
  // into a per-project file under BEADWEAVER_HOME (src/settings/projectSettings.ts, "Tool and workpiece", bw-nqdy);
  // a profile-level User/settings.json (below) is never read for them. Every disposable bw-demo shares the same
  // basename, so this migrates at most once per machine; harmless to repeat since the values match what the
  // other scripted-session demos already (ineffectively) ask for in their own profile settings.
  fs.mkdirSync(path.join(demo, '.vscode'), { recursive: true });
  fs.writeFileSync(
    path.join(demo, '.vscode', 'settings.json'),
    JSON.stringify({ 'beadweaver.lite.verifyCommands': ['python -m pytest -q'], 'beadweaver.lite.maxSessions': 2 }, null, 2),
  );

  const profile = run.profile;
  const sessionLog = path.join(path.dirname(profile), 'decision-session.log'); // per run, so parallel runs do not share it
  const fake = path.join(ROOT, 'scripts', 'demo', 'fake-decision-session.js').replace(/\\/g, '/');
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        // Sessions are background processes under cmd.exe (processRunner shell:true), so no `; exit`: the process ending is the session-ended signal verify runs on.
        'beadweaver.lite.sessionCommand': `node "${fake}" {id} {permissions} > "${sessionLog}" 2>&1`,
        // Asks reach the broker only from a background session; terminal mode asks in its own terminal and passes no --mcp-config (found in bw-kahf).
        'beadweaver.lite.sessionMode': 'background',
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom', // notifications and webviews stay capturable and clickable over DevTools
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'decision.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: profile,
        ...resolveScreenEnv(),
      },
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
  if (failed) {
    throw failed;
  }
  fs.rmSync(sessionLog, { force: true });
  console.log(`Decision-screen demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Decision-screen demo failed:', err);
  process.exit(1);
});
