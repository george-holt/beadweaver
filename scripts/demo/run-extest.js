#!/usr/bin/env node
'use strict';

/*
 * Runs an extest (ExTester) demo script against an isolated bw-demo (bw-evtx).
 *
 *   node scripts/demo/run-extest.js --label <name> --script <out/demo/x.js> --settings <code-settings.json>
 *        [--scenario basic|complex] [--stage] [path-to-bw-demo] [--keep]
 *
 * Without a path, builds a fresh workspace (scripts/demo-workspace.js) and gives the run its own extest storage, so
 * two runs never share a workspace, profile or VS Code user-data directory. With a path, that workspace is targeted
 * under its bw-vhyy lock. --stage reseeds the complex scenario and stages dispatch labels (setup-demo-state.js).
 *
 * The VS Code download is large, so it is fetched once into a shared template (<tmp>/bw-extest-template, built beside
 * it and renamed into place, so two first runs cannot corrupt it) and copied into each run's storage.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createDemoRun, parseRunArgs } = require('../demo-workspace.js');
const { getScreens, resolveScreenEnv, formatScreenList } = require('./screen-helper.js');
const { appendRun } = require('../test-log.js');
const { settle } = require('../quarantine.js');

const ROOT = path.resolve(__dirname, '..', '..');
const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
// Resolved from node_modules/.bin, so it works whether or not npm put that on PATH (the npm scripts do; a direct node call does not).
const EXTEST = `"${path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'extest.cmd' : 'extest')}"`;

function extest(args, env = process.env) {
  // A shell so the npm .cmd shim runs on Windows; every argument here is a path or flag with no shell metacharacters.
  const r = spawnSync([EXTEST, ...args.map((a) => (/[\s&|<>^%"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))].join(' '), { stdio: 'inherit', shell: true, cwd: ROOT, env });
  if (r.status !== 0) throw new Error(`extest ${args[0]} exited ${r.status}`);
}

function ensureTemplate() {
  if (fs.existsSync(TEMPLATE)) return;
  const building = `${TEMPLATE}-${process.pid}`;
  try {
    extest(['get-vscode', '--storage', building]);
    extest(['get-chromedriver', '--storage', building]);
    try {
      fs.renameSync(building, TEMPLATE);
    } catch {
      /* another run finished first: use theirs */
    }
  } finally {
    fs.rmSync(building, { recursive: true, force: true });
  }
}

/** This run's own extensions directory, beside its storage, so a driven window loads only the extension under test. */
function extensionsDirOf(run) {
  return path.join(path.dirname(run.storage), 'extensions');
}

function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const argv = process.argv.slice(2);
  if (argv.includes('--list-screens')) {
    console.log(formatScreenList(getScreens()));
    return Promise.resolve();
  }
  const take = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv.splice(i, 2)[1];
  };
  const label = take('--label');
  const script = take('--script');
  let settings = take('--settings');
  const capture = argv.includes('--capture'); // the demo:capture settings (capture-settings.js), logging into this run's own directory
  if (capture) {
    argv.splice(argv.indexOf('--capture'), 1);
    settings = settings ?? 'capture';
  }
  const scenario = take('--scenario') ?? 'basic';
  const stage = argv.includes('--stage');
  if (stage) argv.splice(argv.indexOf('--stage'), 1);
  if (!label || !script || !settings) throw new Error('usage: run-extest.js --label <name> --script <file> --settings <file> [--scenario S] [--stage] [path] [--keep]');
  const args = parseRunArgs(argv);

  const started = Date.now();
  return createDemoRun({ demo: args.demo, keep: args.keep, scenario, label }).then((run) => {
    try {
      if (stage) {
        const r = spawnSync(process.execPath, [path.join(__dirname, 'setup-demo-state.js'), run.demo], { stdio: 'inherit' });
        if (r.status !== 0) throw new Error('setup-demo-state.js failed');
      }
      ensureTemplate();
      fs.rmSync(run.storage, { recursive: true, force: true });
      fs.cpSync(TEMPLATE, run.storage, { recursive: true });
      if (capture) {
        const logDir = path.join(path.dirname(run.storage), 'session-logs');
        fs.mkdirSync(logDir, { recursive: true });
        settings = path.join(path.dirname(run.storage), 'capture-settings.json');
        fs.writeFileSync(settings, JSON.stringify(require('./capture-settings.js').buildCaptureSettings(ROOT, logDir), null, 2));
      }
      console.log(`${label}: workspace ${run.demo}, storage ${run.storage}`);
      extest([
        'setup-and-run', script,
        '--storage', run.storage,
        // Not the user's ~/.vscode/extensions: their GitLens webview covered the Dispatch panel and failed demo:verify-graph (bw-rdef).
        '--extensions_dir', extensionsDirOf(run),
        '--mocha_config', 'scripts/demo/.mocharc.js',
        '--code_settings', settings,
        '--open_resource', run.demo,
        // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
        '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
      ], { ...process.env, BW_DEMO_PATH: run.demo, BW_DEMO_STORAGE: run.storage, ...resolveScreenEnv(), ...(args.out ? { BW_DEMO_OUT: args.out } : {}) });
      // bw-auda.5: one line per run, the whole extest run as a single pass/fail test named by --label.
      appendRun({ tier: 'e2e', command: label, passed: 1, failed: 0, skipped: 0, failingTests: [], durationMs: Date.now() - started }, { cwd: ROOT });
    } catch (e) {
      const line = appendRun({ tier: 'e2e', command: label, passed: 0, failed: 1, skipped: 0, failingTests: [`${label}: ${e.message}`], durationMs: Date.now() - started }, { cwd: ROOT });
      if (settle({ tier: 'e2e', status: 1, line, cwd: ROOT }) !== 0) throw e;
      return; // quarantined (bw-hgax): reported above, does not fail the run
    } finally {
      run.cleanup();
    }
    if (settle({ tier: 'e2e', status: 0, cwd: ROOT }) !== 0) throw new Error(`${label}: the quarantine list names a closed bead (above)`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`${err.message}`);
    process.exit(1);
  });
}

module.exports = { ensureTemplate, extest, extensionsDirOf };
