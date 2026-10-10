#!/usr/bin/env node
'use strict';

/*
 * The "[review] criteria are judged at Merge" demo (bw-puwb.4).
 *
 *   npm run demo:review       (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-review-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), adds two beads whose
 * second criterion starts with [review], and opens it in a downloaded VS Code with this extension and a throwaway
 * profile and a scripted stand-in for the claude executable first on PATH (scripts/demo/fake-claude.js, which runs
 * fake-session.js: it hands off done with a `review` pointer on the [review] criterion). src/test/demo/reviewAtMerge.demo.ts drives the window and writes
 * docs/demos/review-at-merge/ (screenshots, walkthrough.md, frames/); this script turns the frames into
 * recording.mp4 at window resolution with ffmpeg and exits non-zero if any check failed.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { BD } = require('../seed-bw-demo');

const ROOT = path.resolve(__dirname, '..', '..');

function findFfmpeg() {
  const links = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  return fs.existsSync(links) ? links : 'ffmpeg';
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** Launching refuses without /bw-dispatch in the workspace; committed, so bead worktrees cut from main carry it too. */
function commitDispatchCommand(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md');
  git(demo, 'commit', '-q', '-m', '/bw-dispatch for the review demo');
}

/**
 * A directory holding claude.cmd, a scripted stand-in for the claude executable (scripts/demo/fake-claude.js). Put first
 * on PATH, the extension takes its real launch and resume paths (a custom sessionCommand cannot be resumed).
 */
function fakeClaudeDir(log) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fake-claude-'));
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off
node "${js}" %* >> "${log}" 2>&1
`);
  return dir;
}

/** The two beads: the same shape, one the reviewer approves by merging, one the reviewer declines. */
function addReviewBeads(demo) {
  const beads = [
    ['demo-approve', 'Write the welcome blurb', 'Add a short welcome blurb for first-time visitors. The wording is a human judgement.'],
    ['demo-decline', 'Write the goodbye blurb', 'Add a short goodbye blurb for departing visitors. The wording is a human judgement.'],
  ];
  for (const [id, title, description] of beads) {
    execFileSync(
      BD,
      [
        'create', '--id', id, '--title', title, '--description', description,
        '--acceptance', '1. A blurb file is committed on the bead branch\n2. [review] The blurb reads warm and clear to a first-time visitor',
        '-t', 'task', '-p', '1', '--silent',
      ],
      { cwd: demo, encoding: 'utf8' },
    );
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:review' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'review-at-merge');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  // The merge queue pushes main when the workspace has an origin; another session's test setup may have left one. This demo is local.
  try {
    git(demo, 'remote', 'remove', 'origin');
  } catch {
    // none: the normal case
  }
  commitDispatchCommand(demo);
  addReviewBeads(demo);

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
        'window.dialogStyle': 'custom', // the Merge... confirmation is then in the page: capturable and clickable over DevTools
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
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'reviewAtMerge.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port) },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    fs.rmSync(shim, { recursive: true, force: true, maxRetries: 5 });
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    // 2 fps (the capture rate); padded to even dimensions for yuv420p
    execFileSync(
      findFfmpeg(),
      ['-y', '-loglevel', 'error', '-framerate', '2', '-i', path.join(frames, '%05d.png'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', path.join(out, 'recording.mp4')],
      { stdio: 'inherit' },
    );
    console.log(`recording.mp4: ${(fs.statSync(path.join(out, 'recording.mp4')).size / 1e6).toFixed(1)} MB`);
  }
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) {
    throw failed;
  }
  fs.rmSync(log, { force: true });
  console.log(`Review-at-merge demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Review-at-merge demo failed:', err);
  process.exit(1);
});
