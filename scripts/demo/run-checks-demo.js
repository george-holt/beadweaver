#!/usr/bin/env node
'use strict';

/*
 * The checks epic's closing demo (bw-tucp, epic bw-xtbk): from a red check to its cause without leaving VS Code.
 *
 *   npm run demo:checks     (compiles first; a fresh isolated bw-demo by default; --keep keeps it, --out <dir> sets the output)
 *
 * What is real: the run records, logs and JUnit results are written by the extension's own `RunHandle` (src/dispatch/runRecord.ts)
 * around real commands (`node --test` in two scratch checkouts, one with the failing test and one without it); the Checks view,
 * the log editor, Test Results and the bead panel's Runs list are the extension's own, read back from the live DOM before each
 * screenshot. What is substituted: no Claude capacity is spent, so the agent's session runs are recorded by the same `RunHandle`
 * the kit's wrapper uses (check "session", agent true) rather than by a hook in a live session, and the bead is not worked, only
 * checked. src/test/demo/checks.demo.ts drives it and writes docs/demos/bw-tucp/ (screenshots, checks.gif, walkthrough.md).
 *
 * Isolation (docs/testing.md): a throwaway workspace and VS Code profile, BEADWEAVER_HOME and BW_TEST_SLOT_DIR redirected to
 * throwaway directories, no origin. The real ~/.beadweaver, ~/.claude and the live bead store are never read or written.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { decodePng, encodeGif } = require('./gif.js');
const { BD } = require('../seed-bw-demo');

const ROOT = path.resolve(__dirname, '..', '..');
const BEADS = [
  { id: 'demo-greeting', title: 'Greet the user by name', description: 'The greeting names the user, and says "there" when no name is given.', acceptance: '1. The greeting names the user, or says "there" for an empty name' },
  { id: 'demo-statusbar', title: 'Show the greeting in the status bar', description: 'The status bar shows the same greeting.', acceptance: '1. The status bar shows the greeting' },
];

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

function addBeads(demo) {
  for (const b of BEADS) {
    execFileSync(BD, ['create', '--id', b.id, '--title', b.title, '--description', b.description, '--acceptance', b.acceptance, '-t', 'task', '-p', '1', '--silent'], { cwd: demo, encoding: 'utf8' });
  }
}

/** The frames of `checks.gif`: every screenshot, in name order, shown for 2.5 seconds. */
function writeGif(out) {
  const dir = path.join(out, 'screenshots');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  if (files.length === 0) return;
  const frames = files.map((f) => decodePng(fs.readFileSync(path.join(dir, f))));
  fs.writeFileSync(path.join(out, 'checks.gif'), encodeGif(frames, 250, 1000));
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:checks' });
  const demo = run.demo;
  // Demo output is not committed (the media rule): the bead's own folder in the main checkout, shared by every worktree.
  const out = args.out ?? execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'demo', 'media-dir.js'), 'bw-tucp'], { encoding: 'utf8' }).trim();

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin');
  } catch {
    // none: the normal case
  }
  addBeads(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0 }, null, 2),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  const scratch = tempWorkspace('bw-checks-demo-');
  const slotDir = path.join(scratch, 'slots');
  const beadweaverHome = path.join(scratch, '.beadweaver');
  fs.mkdirSync(slotDir, { recursive: true });
  fs.mkdirSync(beadweaverHome, { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'checks.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_SCRATCH: scratch,
        BW_DEMO_BEADS: BEADS.map((b) => b.id).join(','),
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: profile,
        BW_TEST_SLOT_DIR: slotDir,
        BEADWEAVER_HOME: beadweaverHome,
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(scratch);
  }
  if (failed) throw failed;
  writeGif(out);
  console.log(`Checks demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Checks demo failed:', err);
  process.exit(1);
});
