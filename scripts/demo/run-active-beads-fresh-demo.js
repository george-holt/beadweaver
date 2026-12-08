#!/usr/bin/env node
'use strict';

/*
 * The Active Beads freshness demo (bw-qkja, epic bw-uevc): one bead goes In session, Verifying, Ready to merge, then
 * merged with cleanup pending, and its Active Beads row follows each store change without a window reload and is
 * listed once.
 *
 *   npm run demo:active-beads-fresh      (compiles first; a fresh isolated workspace; a path argument targets that one, --keep keeps it, --out <dir> sets the output)
 *   node scripts/demo/run-active-beads-fresh-demo.js [path-to-bw-demo]
 *
 * Same harness as run-show-session-demo.js: a createDemoRun workspace (never bw-demo or a real repo), a downloaded VS Code
 * with this extension and a throwaway profile. The extension-host script src/test/demo/activeBeadsFresh.demo.ts changes the
 * bead's labels with `bd`, reads the Active Beads rows from the window's own DOM and writes docs/demos/active-beads-fresh/
 * (screenshots, walkthrough.md; this runner turns its frames into recording.mp4). It exits non-zero if a row is late or a bead is listed twice.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-fresh';
const SESSION_ID = 'demo-fresh-session';

function addBead(demo) {
  execFileSync(
    BD,
    ['create', '--id', BEAD_ID, '--title', 'Freshness check', '--description', 'Append one line to README.md on the bead branch.', '--acceptance', '1. README.md has the new line', '-t', 'task', '-p', '1', '--silent'],
    { cwd: demo, encoding: 'utf8' },
  );
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:active-beads-fresh' });
  const demo = run.demo;
  // Demo output is not committed (the media rule): the shared, ignored .beads/bw-media/<bead>/ folder, same as media-dir.js.
  const out = args.out ?? execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'demo', 'media-dir.js'), 'bw-qkja'], { encoding: 'utf8' }).trim();

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  addBead(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.maxSessions': 1,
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

  // A real, harmless process and a Claude Code session file under a throwaway home (never the real ~/.claude), so the
  // bead's session is genuinely live while it is In session: the store counts a session live only when its pid is alive.
  const fakeHome = path.join(path.dirname(profile), 'fakehome');
  const sessionsDir = path.join(fakeHome, '.claude', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(sessionsDir, `${holder.pid}.json`), JSON.stringify({ pid: holder.pid, sessionId: SESSION_ID, cwd: demo, status: 'busy' }));
  const realHome = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME };
  process.env.USERPROFILE = fakeHome; // inherited by the VS Code that runTests starts
  process.env.HOME = fakeHome;

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'activeBeadsFresh.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_BEAD: BEAD_ID, BW_DEMO_SESSION: SESSION_ID,BW_DEMO_DEBUG_PORT: String(run.port), ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    holder.kill();
    for (const [k, v] of Object.entries(realHome)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    recordFrames({ framesDir: frames, outDir: out, fps: 2 }); // 2 fps, the capture rate
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  console.log(`Active Beads freshness demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Active Beads freshness demo failed:', err);
    process.exit(1);
  });
}
