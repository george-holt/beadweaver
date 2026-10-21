#!/usr/bin/env node
'use strict';

/*
 * Live-host check for bw-yrka: after a dispatched bead merges, its worktree is gone and
 * dispatch-cleanup-pending never gets set -- observed through the real, already-running extension
 * host (bd reads, no VS Code restart), the same way scripts/demo/run-review-demo.js drives
 * src/test/demo/reviewAtMerge.demo.ts. No screenshots or recording: this is a check, not a demo.
 *
 *   npm run demo:merge-cleanup
 *   node scripts/demo/run-merge-cleanup-demo.js [path-to-bw-demo] [--keep]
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

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-merge-cleanup';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** A no-op when the workspace already has /bw-dispatch committed (bw-jbdn's createDemoWorkspace seeds it into the baseline). */
function commitDispatchCommand(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md');
  if (git(demo, 'diff', '--cached', '--name-only').trim() === '') return;
  git(demo, 'commit', '-q', '-m', '/bw-dispatch for the merge-cleanup check');
}

function addBead(demo) {
  execFileSync(
    BD,
    ['create', '--id', BEAD_ID, '--title', 'Add a line to README', '--description', 'Append one line to README.md on the bead branch.', '--acceptance', '1. README.md has the new line', '-t', 'task', '-p', '1', '--silent'],
    { cwd: demo, encoding: 'utf8' },
  );
}

/** A directory holding claude.cmd, a scripted stand-in (scripts/demo/fake-claude.js): the extension takes its real launch path. */
function fakeClaudeDir(log) {
  const dir = tempWorkspace('bw-fake-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nnode "${js}" %* >> "${log}" 2>&1\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:merge-cleanup' });
  const demo = run.demo;

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  // land() skips the push when there is no origin (mergeGit.ts): this check is local only.
  try {
    git(demo, 'remote', 'remove', 'origin');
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
        // A fast, trivially-passing check in place of a real `npm test`: this check is about cleanup after
        // merge, not about re-proving verify runs the project's own tests.
        'beadweaver.lite.verifyCommands': [process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true'],
        'beadweaver.lite.maxSessions': 2,
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );

  const log = path.join(os.tmpdir(), `bw-merge-cleanup-sessions-${process.pid}.log`);
  const shim = fakeClaudeDir(log);
  process.env.PATH = shim + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'mergeCleanup.demo.js', BW_DEMO_PATH: demo, BW_DEMO_BEAD: BEAD_ID, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(shim);
  }
  if (failed) throw failed;
  fs.rmSync(log, { force: true });
  console.log('Merge-cleanup check passed: worktree removed, no dispatch-cleanup-pending, no restart.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Merge-cleanup check failed:', err);
    process.exit(1);
  });
}

module.exports = { commitDispatchCommand };
