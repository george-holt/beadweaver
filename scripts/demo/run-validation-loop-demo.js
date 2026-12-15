#!/usr/bin/env node
'use strict';

/*
 * The epic bw-tfwx demo (bw-tfwx.17): a bead validates itself on GitHub CI. The agent asks for the checks it needs, fixes what it
 * broke, and the user is asked only when it is stuck.
 *
 *   npm run demo:capture -- validation-loop
 *   node scripts/demo/run-validation-loop-demo.js [--out <dir>] [--keep] [path-to-bw-demo]
 *
 * A fresh isolated bw-demo (a path argument targets that one), a bare repository in the scratch folder as its origin, and a
 * stand-in for GitHub: `gh.exe` first on PATH runs scripts/demo/fake-gh.js, which starts a run for each bead-branch commit that
 * reaches origin and shows each job finishing on the clock. BEADWEAVER_HOME is a scratch folder, never the real ~/.beadweaver.
 * The sessions are scripted (scripts/demo/fake-claude.js, first on PATH) but call the real `bw validate`. The driver
 * src/test/demo/validationLoop.demo.ts runs in the extension host; this script turns its frames into recording.mp4 and
 * exits non-zero if any check failed. Output: .beads/bw-media/bw-tfwx.17/ of the main checkout (never committed) unless --out.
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
const { ensureMediaDir } = require('./media-dir.js');
const { buildGhExe } = require('./fake-gh.js');
const scenario = require('./validation-loop-scenario.js');

const ROOT = path.resolve(__dirname, '..', '..');
const BEAD_ID = 'bw-tfwx.17';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

function addBeads(demo) {
  for (const b of scenario.BEADS) {
    execFileSync(
      BD,
      ['create', '--id', b.id, '--title', b.title, '--description', `${b.title}. A scripted demo bead.`, '--acceptance', `1. ${b.attempts[0].file} is committed on the bead branch`, '-t', b.type, '-p', '1', '--silent'],
      { cwd: demo, encoding: 'utf8' },
    );
    // the declared footprint: a bead without one is not started (as run-gates-demo.js)
    execFileSync(BD, ['update', b.id, '--set-metadata', `footprint=${JSON.stringify([b.attempts[0].file])}`], { cwd: demo, encoding: 'utf8' });
  }
}

/** A bare repository in `root` that stands for GitHub's copy of the project: origin, with main pushed. Never a real remote. */
function addOrigin(demo, root) {
  try {
    git(demo, 'remote', 'remove', 'origin'); // a seeded workspace may have one
  } catch {
    // none: the normal case
  }
  const origin = path.join(root, 'origin.git');
  git(root, 'init', '--bare', '-q', '-b', 'main', origin);
  git(demo, 'remote', 'add', 'origin', origin);
  git(demo, 'push', '-q', 'origin', 'main');
  return origin;
}

/** The project's local settings file content: the validations table (the GitHub one the gate requires and an agent may ask for) and the loop's limits. */
function projectSettings() {
  return { validations: [scenario.LOCAL_CHECK, scenario.VALIDATION], gates: { merge: { loop: scenario.LOOP } } };
}

/**
 * Everything the stand-in side of the demo needs, made under `root`: the bare origin, the stand-in GitHub's script and state
 * folder, and the PATH folder with `claude.cmd` and `gh.exe`. Returns the environment the VS Code process and the sessions inherit.
 * Nothing here touches the real repository, `~/.beadweaver` or GitHub.
 */
function standIn({ demo, root, logDir }) {
  fs.mkdirSync(logDir, { recursive: true });
  const origin = addOrigin(demo, root);
  const stateDir = path.join(root, 'gh-state');
  fs.mkdirSync(stateDir, { recursive: true });
  const script = path.join(root, 'gh-script.json');
  fs.writeFileSync(script, JSON.stringify({ ...scenario.ghScript(origin), mainSha: git(demo, 'rev-parse', 'main').trim() }, null, 2));
  const shims = path.join(root, 'shims');
  fs.mkdirSync(shims, { recursive: true });
  const claude = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(shims, 'claude.cmd'), `@echo off\nnode "${claude}" %* >> "${logDir}\\%RANDOM%%RANDOM%.log" 2>&1\n`);
  buildGhExe(shims);
  return {
    origin,
    shims,
    stateDir,
    script,
    env: {
      BW_FAKE_GH_SCRIPT: script,
      BW_FAKE_GH_STATE: stateDir,
      BW_FAKE_VALIDATION_LOOP: scenario.BEADS.map((b) => b.id).join(','),
      BW_CLI: path.join(ROOT, 'dist', 'bw.js'),
    },
  };
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:validation-loop' });
  const demo = run.demo;
  const out = args.out ? path.resolve(ROOT, args.out) : ensureMediaDir(BEAD_ID, ROOT);

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' });
  assertNoSessionCommandOverride(demo);
  commitDispatchCommand(demo);
  addBeads(demo);

  const root = tempWorkspace('bw-validation-loop-', { keep: args.keep });
  const home = path.join(root, 'beadweaver-home'); // BEADWEAVER_HOME: never the real ~/.beadweaver
  process.env.BEADWEAVER_HOME = home;
  const keys = require('../../kit/hooks/lib/project-key.js');
  const settingsFile = keys.projectSettingsFile(home, keys.projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(projectSettings(), null, 2));

  // Claude Code's trust of the workspace lives in <CLAUDE_CONFIG_DIR>/.claude.json; a scratch one that trusts only the demo
  // workspace means Start never raises the (modal, so refused in a test host) "does not trust this folder" question, and the
  // real ~/.claude.json is neither read nor written.
  const claudeConfig = path.join(root, 'claude-config');
  fs.mkdirSync(claudeConfig, { recursive: true });
  fs.writeFileSync(path.join(claudeConfig, '.claude.json'), JSON.stringify({ projects: { [demo.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }, null, 2));
  process.env.CLAUDE_CONFIG_DIR = claudeConfig;

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  const log = path.join(out, 'sessions'); // one log file per session; kept only when the run failed, and read by the driver to see a session was never resumed
  const side = standIn({ demo, root, logDir: log });
  Object.assign(process.env, side.env);
  process.env.PATH = side.shims + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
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

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'validationLoop.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(root);
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) recordFrames({ framesDir: frames, outDir: out, fps: 2 });
  fs.rmSync(frames, { recursive: true, force: true });
  if (failed) throw failed;
  fs.rmSync(log, { recursive: true, force: true });
  console.log(`Validation-loop demo written to ${out}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Validation-loop demo failed:', err);
    process.exit(1);
  });
}

module.exports = { standIn, addOrigin, projectSettings, addBeads };
