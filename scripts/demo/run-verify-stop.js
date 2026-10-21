#!/usr/bin/env node
'use strict';

/*
 * Live-window check of the Stop verb (bw-vbvr): stages an isolated bw-demo copy, a scripted `claude` stand-in
 * (scripts/demo/fake-claude.js, so no quota is spent) and one trivial bead, then runs scripts/demo/verify-stop.ts
 * in a real VS Code window (driven by vscode-extension-tester) against it.
 *
 *   npm run demo:verify-stop   [--keep]
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { createDemoRun } = require('../demo-workspace.js');
const { BD } = require('../seed-bw-demo.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-stop-verb';

function bd(cwd, ...args) {
  const env = { ...process.env };
  delete env.BEADS_DIR; // the demo copy's own store, never one the shell happens to point at
  const r = spawnSync(BD, args, { cwd, encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} failed in ${cwd}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** Launching refuses without /bw-dispatch in the workspace (the command-shadow check). */
function commitDemoFiles(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md');
  git(demo, 'commit', '-q', '-m', '/bw-dispatch for the Stop-verb check');
}

/** A directory holding claude.cmd, the scripted stand-in for the claude executable; first on PATH. */
function fakeClaudeDir(logDir) {
  const dir = tempWorkspace('bw-fake-claude-');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\nnode "${path.join(ROOT, 'scripts', 'demo', 'fake-claude.js')}" %* >> "${logDir}\\claude-%RANDOM%%RANDOM%.log" 2>&1\r\n`);
  return dir;
}

function rmDir(p) {
  fs.rmSync(p, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}

async function main() {
  const keep = process.argv.includes('--keep');
  const run = await createDemoRun({ scenario: 'basic', keep, label: 'demo:verify-stop' });
  const scratch = path.dirname(run.storage);
  const logDir = path.join(scratch, 'session-logs');
  fs.mkdirSync(logDir, { recursive: true });
  let fakeDir;
  try {
    ensureTemplate();
    rmDir(run.storage);
    fs.cpSync(path.join(os.tmpdir(), 'bw-extest-template'), run.storage, { recursive: true });
    Object.assign(process.env, { BW_DEMO_STORAGE: run.storage, ...resolveScreenEnv() });

    try {
      git(run.demo, 'remote', 'remove', 'origin'); // local-only: nothing here should ever push
    } catch {
      /* none: the normal case */
    }
    commitDemoFiles(run.demo);
    bd(
      run.demo, 'create', '--id', BEAD_ID, '--title', 'Write the stop note', '--description', 'A small note for the Stop-verb check.',
      '--acceptance', '1. A note file is committed on the bead branch\n2. The note says what it is for', '-t', 'task', '-p', '1', '--silent',
    );

    fakeDir = fakeClaudeDir(logDir);
    Object.assign(process.env, {
      PATH: fakeDir + path.delimiter + process.env.PATH,
      // A real `claude -p` process that stays up long enough for the window to right-click and press Stop on it.
      BW_FAKE_LINGERS: `${BEAD_ID}:90`,
      BW_VERIFY_STOP_BEAD: BEAD_ID,
      BW_VERIFY_STOP_LOGDIR: logDir,
      BW_WINDOW_DEMO: run.demo,
    });

    const settings = path.join(scratch, 'settings.json');
    fs.writeFileSync(
      settings,
      JSON.stringify(
        {
          'window.newWindowDimensions': 'maximized',
          'window.restoreWindows': 'none',
          'security.workspace.trust.enabled': false,
          'window.dialogStyle': 'custom',
        },
        null,
        2,
      ),
    );

    extest([
      'setup-and-run', 'out/demo/verify-stop.js',
      '--storage', run.storage,
      '--extensions_dir', extensionsDirOf(run),
      '--mocha_config', 'scripts/demo/.mocharc.js',
      '--code_settings', settings,
      '--open_resource', run.demo,
    ]);
    console.log('demo:verify-stop: PASSED');
  } finally {
    if (fakeDir) removeTempWorkspace(fakeDir);
    if (!keep) run.cleanup();
    else console.error(`Kept run storage/workspace: ${run.demo}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
