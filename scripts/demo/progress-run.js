#!/usr/bin/env node
'use strict';

/*
 * The bead progress timeline epic's closing demo (bw-ajwn.9): watching a bead go from scope to Red/Green to merged,
 * and where the time went.
 *
 *   npm run demo:progress     (compiles first; a fresh isolated bw-demo by default; a path argument targets that one,
 *                              --keep keeps the fresh one, --out <dir> sets the output)
 *
 * Nothing in the bead's history is seeded. The bead is started through the real cockpit command (Start); the session is the
 * scripted stand-in scripts/demo/progress-session.js (a claude.cmd first on PATH), which reports each phase through
 * the real bw-phase.js and logs each test pass through the real scripts/test-log.js; the launcher, verify and the merge
 * queue record their own steps. src/test/demo/progress.demo.ts drives it in a downloaded VS Code and writes
 * docs/demos/bw-ajwn.9/ (screenshots, walkthrough.md).
 *
 * Isolation (docs/testing.md): a throwaway workspace and VS Code profile, no origin (so the queue's push is skipped,
 * mergeGit.ts), BEADWEAVER_HOME redirected to a throwaway directory holding this run's own project settings (the
 * gate's commands), so the real ~/.beadweaver/projects is never read or written, and BW_RUN_LOG_FILE cleared so the session's test runs land in the demo repo's own
 * test-results/runs.jsonl, never this repo's.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { commitDispatchCommand } = require('./run-merge-cleanup-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-progress';
/**
 * Verify's rerun and the queue's re-verify each run this: trivially passing, and long enough to be seen in flight --
 * the store re-reads a bead's events only on its own refreshes, which run tens of seconds apart in this workspace.
 */
const SLOW_CHECK = 'node -e "setTimeout(() => {}, 40000)"';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

function addBead(demo) {
  execFileSync(
    BD,
    [
      'create', '--id', BEAD_ID,
      '--title', 'Greet the user by name',
      '--description', 'The greeting names the user, and falls back to "there" when no name is given.',
      '--acceptance', '1. The greeting names the user, or says "there" for an empty name',
      '-t', 'task', '-p', '1', '--silent',
    ],
    { cwd: demo, encoding: 'utf8' },
  );
}

/** A directory holding claude.cmd, the scripted session: the extension takes its real launch path. */
function scriptedClaudeDir(log) {
  const dir = tempWorkspace('bw-progress-claude-');
  const js = path.join(__dirname, 'progress-session.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nnode "${js}" %* >> "${log}" 2>&1\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  delete process.env.BW_RUN_LOG_FILE; // the session's runs go to the demo repo's own log, resolved from its worktree
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:progress' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-ajwn.9');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin');
  } catch {
    // none: the normal case
  }
  fs.appendFileSync(path.join(demo, '.git', 'info', 'exclude'), '\ntest-results/\n'); // the session's runs.jsonl, never committed
  commitDispatchCommand(demo);
  addBead(demo);

  const scratch = tempWorkspace('bw-progress-home-');
  const beadweaverHome = path.join(scratch, '.beadweaver');
  // The gate's commands live in the per-user project settings file, not in VS Code settings (src/settings/projectSettings.ts).
  const { defaultProjectSettings, projectName, projectSettingsPath } = require(path.join(ROOT, 'out', 'settings', 'projectSettings.js'));
  const settingsFile = projectSettingsPath(beadweaverHome, projectName(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ ...defaultProjectSettings(), gateCommands: [SLOW_CHECK], sessionCap: 2 }, null, 2));
  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'workbench.colorTheme': 'Default Dark Modern',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );

  const log = path.join(scratch, 'sessions.log');
  const shim = scriptedClaudeDir(log);
  process.env.PATH = shim + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts
  process.env.BEADWEAVER_HOME = beadweaverHome;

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
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'progress.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_BEAD: BEAD_ID,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BEADWEAVER_HOME: beadweaverHome,
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    if (fs.existsSync(log)) console.log(`Scripted session log:\n${fs.readFileSync(log, 'utf8')}`);
    run.cleanup();
    removeTempWorkspace(shim);
    removeTempWorkspace(scratch);
  }
  if (failed) throw failed;
  console.log(`Progress demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Progress demo failed:', err);
  process.exit(1);
});
