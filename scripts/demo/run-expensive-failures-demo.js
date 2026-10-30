#!/usr/bin/env node
'use strict';

/*
 * The "expensive failures caught early" demo (bw-jbnb.12, epic bw-jbnb's user-point-of-view demo).
 *
 *   npm run demo:expensive-failures   (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-expensive-failures-demo.js [path-to-bw-demo]
 *
 * Four of the epic's failure classes, each shown solved:
 *   1. finished work marked Failed by a format mismatch: a needs-input handoff carrying only a decision (contract 6)
 *      is shown as a question with its options, not Failed (bw-jbnb.1);
 *   2. a runaway session spending unnoticed: a session whose transcript cost climbs past beadweaver.lite.spendAlertUsd
 *      is in Needs You with Stop offered, while the amount is small (bw-jbnb.8);
 *   3. human-only work dispatched: Sling refuses a `human-only` bead and says why (bw-jbnb.9);
 *   4. only a hand audit could say which failure class cost most: the failure-cost and efficiency report (bw-jbnb.10).
 *
 * 1 to 3 run in a throwaway bw-demo opened in a downloaded VS Code with this extension, a throwaway profile, a scripted
 * stand-in for the claude executable first on PATH (scripts/demo/fake-claude.js) and CLAUDE_CONFIG_DIR pointed at a
 * throwaway directory, so the runaway session's cost transcript never lands in the real ~/.claude. 4 is this repo's own
 * history, read-only (the human's call: a throwaway store has no failure history to report): the report reads the live
 * bead store and the transcripts on disk, and its spend-window snapshot goes to a throwaway BEADWEAVER_HOME seeded with a
 * copy of the real one. The live store's bead count is printed before and after and must be equal.
 *
 * src/test/demo/expensiveFailures.demo.ts drives the window and writes docs/demos/expensive-failures/ (screenshots,
 * walkthrough.md, frames/); this script runs the report first, turns the frames into recording.mp4 and appends the
 * live-store check to walkthrough.md.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { commitDispatchCommand } = require('./run-review-demo.js');
const { recordFrames } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** Spend limit for the demo window: low, so the runaway session crosses it within seconds. */
const SPEND_ALERT_USD = 5;
/** What the runaway session adds to its transcript cost every 2 s: slow enough that the 60 s spend check catches it near the limit. */
const SPEND_STEP_USD = 0.1;

const BEADS = [
  { id: 'demo-ask', title: 'Add a language choice to the greeting', description: 'The greeting should speak more than English. Which languages, and how a user picks one, is not specified.' },
  { id: 'demo-runaway', title: 'Tidy the greeting module', description: 'A small tidy-up of the greeting module. Its session will keep running and spending.' },
  { id: 'demo-human', title: 'Choose the release name', description: 'A naming decision only a person can make: worked by hand with /bead, never dispatched.', labels: ['human-only'] },
];

/** This repo's own live bead store's ids (docs/testing.md: the demo never writes to it). */
function liveStoreBeadIds() {
  const out = execFileSync(BD, ['list', '--all', '--json', '--limit', '0'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });
  return new Set(JSON.parse(out).map((b) => b.id));
}

/**
 * The live-store check (bw-jbnb.12 AC2): counts before and after, and what changed. The store is shared with other
 * sessions working while the demo runs, so a bead someone else created is reported, not blamed on the demo; the demo
 * fails if one of its own beads reached the live store or any bead disappeared.
 */
function liveStoreCheck(before, after) {
  const added = [...after].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !after.has(id));
  const ours = added.filter((id) => BEADS.some((b) => b.id === id));
  return { before: before.size, after: after.size, added, removed, ok: ours.length === 0 && removed.length === 0, ours };
}

/** The main checkout (this may run from a bead worktree): the parent of the shared `.git`. */
function mainCheckout() {
  return path.dirname(execFileSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim());
}

/**
 * `node scripts/metrics/report.js --failures|--efficiency <main checkout>`, read-only against the live store, with its
 * spend-window snapshot in `home` (a throwaway copy of ~/.beadweaver's). Returns the output; throws on a non-zero exit.
 */
function runReport(flag, home) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'metrics', 'report.js'), flag, mainCheckout()], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    env: { ...process.env, BEADWEAVER_HOME: home },
  });
  if (r.status !== 0) throw new Error(`report.js ${flag} exited ${r.status}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

/** A throwaway BEADWEAVER_HOME holding a copy of the real spend-window snapshot, so the report keeps windows of pruned transcripts without writing to ~/.beadweaver. */
function reportHome() {
  const home = tempWorkspace('bw-report-home-');
  const real = path.join(process.env.BEADWEAVER_HOME || path.join(os.homedir(), '.beadweaver'), 'metrics', 'spend-windows.jsonl');
  if (fs.existsSync(real)) {
    fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
    fs.copyFileSync(real, path.join(home, 'metrics', 'spend-windows.jsonl'));
  }
  return home;
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

function addBeads(demo) {
  for (const b of BEADS) {
    execFileSync(
      BD,
      ['create', '--id', b.id, '--title', b.title, '--description', b.description, '--acceptance', '1. A note file is committed on the bead branch\n2. The note says what it is for', '-t', 'task', '-p', '1', '--silent'],
      { cwd: demo, encoding: 'utf8' },
    );
    for (const l of b.labels ?? []) execFileSync(BD, ['update', b.id, '--add-label', l], { cwd: demo, encoding: 'utf8' });
  }
}

/** claude.cmd running the scripted stand-in (scripts/demo/fake-claude.js), first on PATH: the extension takes its real launch path. */
function fakeClaudeDir(log) {
  const dir = tempWorkspace('bw-fake-claude-');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\nnode "${path.join(ROOT, 'scripts', 'demo', 'fake-claude.js')}" %* >> "${log}" 2>&1\r\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'expensive-failures');
  const beforeLive = liveStoreBeadIds();
  console.log(`live bead store before the run: ${beforeLive.size} beads`);

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  // Scene 4 first, so the window can open its output: this repo's own history, read-only.
  const home = reportHome();
  try {
    for (const [flag, file] of [['--failures', 'failure-report.txt'], ['--efficiency', 'efficiency-report.txt']]) {
      console.log(`running report.js ${flag} (read-only, against ${mainCheckout()})`);
      fs.writeFileSync(path.join(out, file), runReport(flag, home));
    }
  } finally {
    removeTempWorkspace(home);
  }

  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:expensive-failures' });
  const demo = run.demo;
  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin'); // nothing here may push
  } catch {
    // none: the normal case
  }
  commitDispatchCommand(demo);
  addBeads(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
        'beadweaver.lite.maxSessions': 2,
        'beadweaver.lite.spendAlertUsd': SPEND_ALERT_USD,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom',
        'window.menuStyle': 'custom', // the Needs You row's context menu is then in the page: capturable and clickable over DevTools
        'git.openRepositoryInParentFolders': 'never', // the report files sit inside this repo: no "repositories found" toast over them
        'editor.fontSize': 20, // the report screenshots are read at a glance
      },
      null,
      2,
    ),
  );

  const log = path.join(out, 'sessions.log'); // kept only when the run failed, to diagnose it
  const shim = fakeClaudeDir(log);
  const claudeConfig = tempWorkspace('bw-claude-config-');
  // Inherited by the VS Code that runTests starts, so by the extension host and the sessions it launches.
  Object.assign(process.env, {
    PATH: shim + path.delimiter + process.env.PATH,
    CLAUDE_CONFIG_DIR: claudeConfig,
    BW_FAKE_ASK: 'demo-ask',
    BW_FAKE_DECISION_ONLY: 'demo-ask',
    BW_FAKE_LINGERS: 'demo-runaway:900',
    BW_FAKE_SPEND: `demo-runaway:${SPEND_STEP_USD}`,
  });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'expensiveFailures.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: profile,
        BW_DEMO_SPEND_ALERT_USD: String(SPEND_ALERT_USD),
        BW_DEMO_SPEND_STEP_USD: String(SPEND_STEP_USD),
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(shim);
    removeTempWorkspace(claudeConfig);
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    recordFrames({ framesDir: frames, outDir: out, fps: 2 }); // 2 fps, the capture rate
  }
  fs.rmSync(frames, { recursive: true, force: true });

  const live = liveStoreCheck(beforeLive, liveStoreBeadIds());
  console.log(`live bead store after the run: ${live.after} beads`);
  const others = live.added.length > 0 ? ` Created meanwhile by other sessions, not by this demo (none is a demo bead): ${live.added.join(', ')}.` : '';
  if (others) console.log(others.trim());
  const walkthrough = path.join(out, 'walkthrough.md');
  if (fs.existsSync(walkthrough)) {
    fs.appendFileSync(
      walkthrough,
      ['', '## The live bead store was not touched', '', `\`bd list --all\` in this repo: **${live.before}** beads before the run, **${live.after}** after.${others} Scenes 1 to 3 ran in a throwaway bw-demo; scene 4 only read the live store.`, ''].join('\n'),
    );
  }
  assert.ok(live.ok, `the demo touched this repo's own live bead store: its beads ${live.ours.join(', ') || '(none)'} appeared, ${live.removed.join(', ') || '(none)'} disappeared`);

  if (failed) {
    throw failed;
  }
  fs.rmSync(log, { force: true });
  console.log(`Expensive-failures demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Expensive-failures demo failed:', err);
    process.exit(1);
  });
}

module.exports = { liveStoreCheck };
