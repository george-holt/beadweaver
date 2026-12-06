#!/usr/bin/env node
'use strict';

/*
 * The "start several epics and walk away" demo (bw-yjdk.11, epic bw-yjdk's user-point-of-view demo; the overlap scene
 * is bw-mafk.7's, widened into this).
 *
 *   npm run demo:walk-away       (compiles first; a fresh isolated bw-demo; --keep keeps it, --out <dir> sets the output)
 *
 * Seeds an isolated bw-demo (docs/testing.md: never bw-demo itself, a real repo or the live store) with three planned
 * epics: two children in different epics that both declare the same hot file (with conflict history on it), a
 * dependency chain, and enough queued work to reach the quota pause. A scripted stand-in for `claude`
 * (scripts/demo/fake-claude.js) does the sessions, a scripted capacity reading (BW_DEMO_CAPACITY) climbs into the
 * reserve mid-run. src/test/demo/walkAway.demo.ts slings the three epics and screenshots the cockpit at each point the
 * human would otherwise have had to step in; it writes docs/demos/bw-yjdk/ (README.md, screenshots/). The infra scene
 * cannot be staged here (the verify timeout is ten minutes, and not configurable): the README shows the real
 * integration test's evidence instead, marked as such.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { commitDispatchCommand } = require('./run-review-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** The hot file two beads in different epics both edit. */
const HOT_FILE = 'shared_feature.py';

/** Epics in sling order, each with its children (oldest first). `footprint` is what `/plan-epic` would have declared. */
const EPICS = [
  {
    id: 'demo-e1',
    title: 'Settings page',
    children: [
      // Holds one session slot for the whole run: the bead the overlap is measured against.
      { id: 'demo-a1', title: 'Add the shared settings loader', footprint: [HOT_FILE], sharedEdit: true, linger: 400 },
      { id: 'demo-a2', title: 'Show the loaded settings on the page', footprint: ['app/page.py'], blockedBy: 'demo-a1', linger: 6 },
    ],
  },
  {
    id: 'demo-e2',
    title: 'Notification preferences',
    children: [
      // Takes the second slot, ends first; the queue then has to choose between b1 (hot-file overlap with a1) and the rest.
      { id: 'demo-b0', title: 'Draft the notification wording', footprint: ['docs/notify.md'], linger: 40 },
      { id: 'demo-b1', title: 'Add the notification toggles to the settings loader', footprint: [HOT_FILE], linger: 6 },
      { id: 'demo-b2', title: 'Write the notification FAQ', footprint: ['docs/notify-faq.md'], linger: 6 },
    ],
  },
  {
    id: 'demo-e3',
    title: 'Help centre',
    children: [1, 2, 3, 4, 5].map((n) => ({ id: `demo-c${n}`, title: `Write help centre page ${n}`, footprint: [`docs/help-${n}.md`], linger: 25 })),
  },
];

const ACCEPTANCE = '1. A note file is committed on the bead branch\n2. The note says what it is for';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}
const bd = (demo, ...args) => execFileSync(BD, args, { cwd: demo, encoding: 'utf8' });

/** The three epics, their children (with footprints and the one dependency), and the conflict history that makes HOT_FILE hot. */
function seed(demo) {
  for (const epic of EPICS) {
    bd(demo, 'create', '--id', epic.id, '--title', epic.title, '--description', `The ${epic.title} epic.`, '--acceptance', '1. Every child is merged', '-t', 'epic', '-p', '1', '--silent');
    for (const c of epic.children) {
      bd(demo, 'create', '--id', c.id, '--title', c.title, '--description', `${c.title}.\n\nFootprint: ${c.footprint.join(', ')}.`, '--acceptance', ACCEPTANCE, '-t', 'task', '-p', '1', '--silent');
      bd(demo, 'update', c.id, '--parent', epic.id);
      if (c.blockedBy) bd(demo, 'dep', 'add', c.id, c.blockedBy);
    }
  }
  // Conflict history: an earlier, already-merged bead whose rebases conflicted on HOT_FILE twice (the threshold, hotspots.ts).
  bd(demo, 'create', '--id', 'demo-hist', '--title', 'Earlier work on the settings loader', '--description', 'History only: it conflicted on the settings loader twice.', '--acceptance', '1. n/a', '-t', 'task', '-p', '3', '--silent');
  bd(demo, 'update', 'demo-hist', '--set-metadata', 'dispatch_sling=2026-10-20T09:00:00.000Z/r1');
  const day = 24 * 60 * 60 * 1000;
  for (const ago of [2, 5]) {
    const at = new Date(Date.now() - ago * day).toISOString();
    bd(demo, 'comments', 'add', 'demo-hist', `bw-event ${JSON.stringify({ v: 1, at, kind: 'conflict', files: [HOT_FILE] })}`);
  }
}

/** claude.cmd running the scripted stand-in, first on PATH. Each session logs to its own file: two sessions appending to one file through cmd's redirect collide on Windows and the second never runs. */
function fakeClaudeDir(logDir) {
  const dir = tempWorkspace('bw-fake-claude-');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off
node "${path.join(ROOT, 'scripts', 'demo', 'fake-claude.js')}" %* >> "${logDir}\\%RANDOM%%RANDOM%.log" 2>&1
`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-yjdk');
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:walk-away' });
  const demo = run.demo;
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin'); // a demo never pushes
  } catch {
    // none: the normal case
  }
  commitDispatchCommand(demo);
  seed(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom',
        'window.menuStyle': 'custom',
        'git.openRepositoryInParentFolders': 'never',
      },
      null,
      2,
    ),
  );

  // Two sessions at a time; the project's gate command. A fixture BEADWEAVER_HOME, never the real one.
  const home = tempWorkspace('bw-walk-away-home-');
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  const settingsFile = require('../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../kit/hooks/lib/project-key.js').projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ gateCommands: ['python -m pytest -q'], sessionCap: 2 }, null, 2));

  // The capacity meter: comfortable, then (from 170 s after activation) the window nearly spent, while the Help centre
  // beads are still queued; the next free slot finds the window past its reserve and the queue asks.
  const capacity = path.join(home, 'capacity.json');
  fs.writeFileSync(
    capacity,
    JSON.stringify({
      steps: [
        { atSeconds: 0, window: { utilization: 25, resetsInMinutes: 240 }, week: { utilization: 30, resetsInMinutes: 8000 } },
        { atSeconds: 170, window: { utilization: 93, resetsInMinutes: 150 }, week: { utilization: 32, resetsInMinutes: 8000 } },
      ],
    }),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  // The infra scene cannot be staged in a window (see the header): the integration test that runs that path, as evidence.
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const infra = spawnSync(npm, ['run', 'test:integration'], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, BW_TEST_GREP: 'bw-yjdk.3' }, maxBuffer: 1 << 26 });
  const keep = ((infra.stdout || '') + (infra.stderr || '')).split('\n').filter((l) => /bw-yjdk\.3|✔|✓|passing|failing|infra/.test(l));
  fs.writeFileSync(path.join(out, 'infra-evidence.txt'), [`BW_TEST_GREP='bw-yjdk.3' npm run test:integration  (exit ${infra.status})`, ...keep, ''].join('\n'));

  // A JSON value in the environment breaks the extension's own `bd` spawns (cmd.exe, shell: true): the driver reads a file instead.
  const epicsFile = path.join(home, 'epics.json');
  fs.writeFileSync(epicsFile, JSON.stringify(EPICS.map((e) => ({ id: e.id, title: e.title, children: e.children.map((c) => c.id) }))));

  const log = path.join(out, 'sessions.log'); // kept only when the run failed, to diagnose it
  const logDir = tempWorkspace('bw-walk-logs-');
  const shim = fakeClaudeDir(logDir);
  const claudeConfig = tempWorkspace('bw-claude-config-');
  const children = EPICS.flatMap((e) => e.children);
  Object.assign(process.env, {
    PATH: shim + path.delimiter + process.env.PATH,
    CLAUDE_CONFIG_DIR: claudeConfig,
    BW_DEMO_CAPACITY: capacity,
    BW_FAKE_LINGERS: children.map((c) => `${c.id}:${c.linger}`).join(','),
    BW_FAKE_SHARED_EDIT: children.filter((c) => c.sharedEdit).map((c) => c.id).join(',') || 'none',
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
        BW_DEMO_SCRIPT: 'walkAway.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: profile,
        BW_DEMO_HOT_FILE: HOT_FILE,
        BW_DEMO_EPICS_FILE: epicsFile,
        BEADWEAVER_HOME: home,
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    if (failed) fs.writeFileSync(log, fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('\n----\n'));
    removeTempWorkspace(logDir);
    removeTempWorkspace(shim);
    removeTempWorkspace(claudeConfig);
    removeTempWorkspace(home);
  }
  if (failed) {
    throw failed;
  }
  fs.rmSync(log, { force: true });
  console.log(`Walk-away demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Walk-away demo failed:', err);
    process.exit(1);
  });
}

module.exports = { EPICS, HOT_FILE };
