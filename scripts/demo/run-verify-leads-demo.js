#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:verify-leads` (bw-xncg.6): the epic's user-point-of-view demo -- a developer hands work off and the
 * Active Beads row says at every moment that the system has the bead and what it is doing.
 *
 * Stages an isolated bw-demo copy, a scripted `claude` stand-in (scripts/demo/fake-claude.js, so no quota is spent)
 * and one bead whose branch will conflict with main, then runs scripts/demo/capture-verify-leads.ts in a real VS Code
 * window (vscode-extension-tester). That script samples the real Active Beads row, asserts the sequence and its
 * timing (Verifying within 5 s of the handoff, then Working . fixing: conflict with main, Verifying, Ready to merge,
 * never Needs you) and writes the screenshots and frames; this wrapper turns the frames into the recording.
 *
 *   npm run demo:verify-leads [--keep] [--out <dir>]
 *
 * Output: docs/demos/bw-xncg.6/ (screenshots/, timeline.json, recording.mp4 or recording.gif). Exits non-zero if the
 * sequence or the timing did not hold. Windows only (the stand-in is a claude.cmd on PATH, as in demo:verify-stop).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { BD } = require('../seed-bw-demo.js');
const { ensureTemplate, extest, extensionsDirOf } = require('./run-extest.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'demo-verify-leads';
const SHARED_FILE = 'shared_feature.py';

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

/** The shared file's starting content on main, and what the bead's session writes over it (and main later changes under it). */
function sharedFile(who) {
  return `# ${SHARED_FILE}\n# ${who}\ndef feature():\n    return "${who}"\n`;
}

/** Launching refuses without /bw-dispatch in the workspace (the command-shadow check); the file both sides will edit. */
function commitDemoFiles(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  fs.writeFileSync(path.join(demo, SHARED_FILE), sharedFile('start'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md', SHARED_FILE);
  git(demo, 'commit', '-q', '-m', 'Demo: /bw-dispatch and the file the bead and main will both change');
}

/** A directory holding claude.cmd, the scripted stand-in for the claude executable; first on PATH. */
function fakeClaudeDir(logDir) {
  const dir = tempWorkspace('bw-fake-claude-');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\nnode "${path.join(ROOT, 'scripts', 'demo', 'fake-claude.js')}" %* >> "${logDir}\\claude-%RANDOM%%RANDOM%.log" 2>&1\r\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:verify-leads' });
  const scratch = path.dirname(run.storage);
  const logDir = path.join(scratch, 'session-logs');
  fs.mkdirSync(logDir, { recursive: true });
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-xncg.6');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  let fakeDir;
  let failed = null;
  try {
    ensureTemplate();
    fs.rmSync(run.storage, { recursive: true, force: true });
    fs.cpSync(path.join(os.tmpdir(), 'bw-extest-template'), run.storage, { recursive: true });
    try {
      git(run.demo, 'remote', 'remove', 'origin'); // local-only: nothing here should ever push, and verify rebases onto local main
    } catch {
      /* none: the normal case */
    }
    commitDemoFiles(run.demo);
    bd(
      run.demo, 'create', '--id', BEAD_ID, '--title', 'Add feature', '--description', 'Change the shared feature file. Main will change it too while this is being worked.',
      '--acceptance', '1. The feature file is changed on the bead branch\n2. It says who changed it', '-t', 'task', '-p', '0', '--silent',
    );

    fakeDir = fakeClaudeDir(logDir);
    const env = {
      ...process.env,
      PATH: fakeDir + path.delimiter + process.env.PATH,
      // The first session stays up long enough for main to move under its branch; the one that fixes the conflict
      // stays up long enough for the row to be seen saying so.
      BW_FAKE_LINGERS: `${BEAD_ID}:20`,
      BW_FAKE_RESUME_LINGER: '15',
      BW_FAKE_OUTPUT: JSON.stringify({ [BEAD_ID]: { file: SHARED_FILE, content: sharedFile('bead') } }),
      BW_DEMO_PATH: run.demo,
      BW_DEMO_STORAGE: run.storage,
      BW_DEMO_OUT: out,
      BW_VERIFY_LEADS_BEAD: BEAD_ID,
      BW_VERIFY_LEADS_FILE: SHARED_FILE,
      BW_BD_BIN: BD,
      ...resolveScreenEnv(),
    };

    const settings = path.join(scratch, 'verify-leads-settings.json');
    fs.writeFileSync(
      settings,
      JSON.stringify(
        {
          'window.newWindowDimensions': 'maximized',
          'window.restoreWindows': 'none',
          'security.workspace.trust.enabled': false,
          'window.dialogStyle': 'custom',
          'workbench.startupEditor': 'none',
          'beadweaver.setup.promptOnOpen': false,
          // A check that takes a few seconds (not a real suite): long enough for the Verifying row to be seen.
          'beadweaver.lite.verifyCommands': ['node -e "setTimeout(() => {}, 6000)"'],
          'beadweaver.lite.maxSessions': 2,
        },
        null,
        2,
      ),
    );

    try {
      extest(
        [
          'setup-and-run', 'out/demo/capture-verify-leads.js',
          '--storage', run.storage,
          '--extensions_dir', extensionsDirOf(run),
          '--mocha_config', 'scripts/demo/.mocharc.js',
          '--code_settings', settings,
          '--open_resource', run.demo,
          '--package_options', JSON.stringify({ packagePath: path.join(scratch, 'beadweaver.vsix').replace(/\\/g, '/') }),
        ],
        env,
      );
    } catch (err) {
      failed = err;
    }
  } finally {
    if (fakeDir) removeTempWorkspace(fakeDir);
    if (!args.keep) run.cleanup();
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // ~3 frames a second were taken (one per sample, about 300 ms of sleep plus the capture); play them at 3 fps.
    recordFrames({ framesDir: frames, outDir: out, fps: 3, gifFallback: { delayCs: 33, maxWidth: 1000 } });
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  console.log(`demo:verify-leads passed; written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error(`demo:verify-leads failed: ${err.message}`);
  process.exit(1);
});
