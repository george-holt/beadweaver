#!/usr/bin/env node
'use strict';

/*
 * The epic bw-uvke demo (bw-uvke.16): set how strictly each part of the product is checked, then watch three beads
 * meet three different outcomes: one merges with no human, one waits at launch for Approve launch, one lands and
 * waits in Needs You under Review.
 *
 *   npm run demo:capture -- gates-demo    (or: npm run demo:gates)
 *   node scripts/demo/run-gates-demo.js [--out <dir>] [--keep] [path-to-bw-demo]
 *
 * A fresh isolated bw-demo (a path argument targets that one). The team's gate policy is committed to its main as
 * `.beadweaver/settings.json` (the repo layer is read from the landed tree) and BEADWEAVER_HOME is a scratch directory,
 * never the real ~/.beadweaver. The sessions are scripted (scripts/demo/fake-claude.js, first on PATH). The driver
 * src/test/demo/gatesDemo.demo.ts runs in the extension host and writes README.md and screenshots/ to docs/demos/bw-uvke/;
 * this script turns its frames into recording.mp4 and exits non-zero if any check failed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { recordFrames } = require('./recorder.js');
const { commitDispatchCommand } = require('./run-review-demo.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** The team's policy: the sentence the demo sets, as gate settings (docs/design/gates.md "Schema"). */
const TEAM_SETTINGS = {
  areas: { docs: ['docs/'], 'kit-hooks': ['kit/hooks/'], decisions: ['docs/decisions/'] },
  gates: {
    launch: { entries: [{ type: 'human', mode: 'human-before', when: { areas: ['kit-hooks'] } }] },
    merge: {
      entries: [
        { type: 'human', mode: 'automatic', when: { type: 'bug', areas: ['docs'] } },
        { type: 'human', mode: 'human-before', when: { areas: ['kit-hooks'] } },
        { type: 'human', mode: 'automatic', when: { areas: ['decisions'] } },
        { type: 'decision-review', mode: 'human-after' },
      ],
    },
  },
};

/** The three beads: id, title, type, declared footprint, and the one file the scripted session commits. */
const BEADS = [
  { id: 'demo-docs', title: 'Fix a typo in the install guide', type: 'bug', footprint: ['docs/**'], file: 'docs/install.md', content: '# Install\n\nRun the installer, then restart the editor.\n' },
  { id: 'demo-kit', title: 'Make the commit hook reject empty messages', type: 'task', footprint: ['kit/hooks/**'], file: 'kit/hooks/commit-msg.js', content: "'use strict';\n// rejects an empty commit message\nmodule.exports = (message) => message.trim() !== '';\n" },
  {
    id: 'demo-decision',
    title: 'Record how long a demo recording may run',
    type: 'task',
    footprint: ['docs/decisions/**'],
    file: 'docs/decisions/demo.md',
    content:
      '# Demo decisions\n\n## A demo recording stays under two minutes (2026-11-06, demo-decision)\n\n**Rule.** A demo recording is cut to two minutes or less.\n\n**Why.** A longer recording is not watched to the end.\n\n**Rejected.** No limit.\n\n**Kind.** convention\n\n**Applies to.** docs/demos/**\n\n**Revisit if.** Recordings need narration.\n',
  },
];

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

function addBeads(demo) {
  for (const b of BEADS) {
    execFileSync(
      BD,
      ['create', '--id', b.id, '--title', b.title, '--description', `${b.title}. A scripted demo bead.`, '--acceptance', `1. ${b.file} is committed on the bead branch`, '-t', b.type, '-p', '1', '--silent'],
      { cwd: demo, encoding: 'utf8' },
    );
    execFileSync(BD, ['update', b.id, '--set-metadata', `footprint=${JSON.stringify(b.footprint)}`], { cwd: demo, encoding: 'utf8' });
  }
}

/** The team layer is read from the landed tree: commit the settings to main, then point the integration ref at it. */
function landTeamSettings(demo) {
  fs.mkdirSync(path.join(demo, '.beadweaver'), { recursive: true });
  fs.writeFileSync(path.join(demo, '.beadweaver', 'settings.json'), JSON.stringify(TEAM_SETTINGS, null, 2) + '\n');
  git(demo, 'add', '.beadweaver/settings.json');
  git(demo, 'commit', '-q', '-m', 'Team gate settings for the gates demo');
  git(demo, 'update-ref', 'refs/beadweaver/main', git(demo, 'rev-parse', 'main').trim());
}

function fakeClaudeDir(log) {
  const dir = tempWorkspace('bw-fake-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nnode "${js}" %* >> "${log}" 2>&1\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:gates-demo' });
  const demo = run.demo;
  const out = args.out ? path.resolve(ROOT, args.out) : path.join(ROOT, 'docs', 'demos', 'bw-uvke');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' });
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin'); // this demo is local: the queue would push main
  } catch {
    // none: the normal case
  }
  commitDispatchCommand(demo);
  addBeads(demo);
  landTeamSettings(demo);

  const home = tempWorkspace('bw-gates-demo-');
  process.env.BEADWEAVER_HOME = home; // never the real ~/.beadweaver
  // Verify's rerun commands live in the project file now (gateCommands); a scratch home has none to migrate.
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  const settingsFile = require('../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../kit/hooks/lib/project-key.js').projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ gateCommands: ['python -m pytest -q'] }, null, 2));
  process.env.BW_FAKE_OUTPUT = JSON.stringify(Object.fromEntries(BEADS.map((b) => [b.id, { file: b.file, content: b.content }])));

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
        'beadweaver.lite.maxSessions': 3,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom',
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  const log = path.join(out, 'sessions.log'); // kept only when the run failed
  const shim = fakeClaudeDir(log);
  process.env.PATH = shim + path.delimiter + process.env.PATH;

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'gatesDemo.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(shim);
    removeTempWorkspace(home);
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  fs.rmSync(log, { force: true });
  console.log(`Gates demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Gates demo failed:', err);
    process.exit(1);
  });
}

module.exports = { TEAM_SETTINGS, BEADS };
