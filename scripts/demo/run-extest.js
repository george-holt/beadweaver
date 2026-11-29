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
const { takeSlot } = require('../take-slot.js');
const { takeScenario } = require('./capture-scenarios.js');
const { installSlowBd } = require('./slow-bd.js');
const { tempWorkspace } = require('../temp-workspace.js');
const { resolveVscodeTestCache } = require('../vscode-test-cache.js');
const { templateUsable, saveChromedriver, assembleFromCache, withOffline } = require('./extest-template.js');

const ROOT = path.resolve(__dirname, '..', '..');
const TEMPLATE = path.join(os.tmpdir(), 'bw-extest-template');
// Resolved from node_modules/.bin, so it works whether or not npm put that on PATH (the npm scripts do; a direct node call does not).
const EXTEST = `"${path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'extest.cmd' : 'extest')}"`;

/** The VS Code version the template holds, from the `<version>-stable.zip` extest leaves beside it; undefined when none. */
function templateCodeVersion(dir = TEMPLATE) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return undefined;
  }
  return names.map((n) => /^(\d+\.\d+\.\d+)-stable\.zip$/.exec(n)?.[1]).find(Boolean);
}

/**
 * Pins `setup-and-run` to the template's VS Code (bw-mbhu). Unpinned it asks for the latest, so once VS Code ships past
 * the template's version every run re-downloads over the copied tree, and extest's already-resolved cli.js path points
 * at the hashed folder the new release replaced: the extension install fails before any test. A caller's own
 * --code_version wins. To move to a newer VS Code, delete <tmp>/bw-extest-template and the next run rebuilds it.
 */
function pinCodeVersion(args, version) {
  if (args[0] !== 'setup-and-run' || !version || args.includes('--code_version') || args.includes('-c')) return args;
  return [...args, '--code_version', version];
}

function spawnExtest(args, env) {
  args = withOffline(pinCodeVersion(args, templateCodeVersion()), TEMPLATE);
  // A shell so the npm .cmd shim runs on Windows; every argument here is a path or flag with no shell metacharacters.
  return spawnSync([EXTEST, ...args.map((a) => (/[\s&|<>^%"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))].join(' '), { stdio: 'inherit', shell: true, cwd: ROOT, env });
}

function extest(args, env = process.env) {
  const r = spawnExtest(args, env);
  if (r.status !== 0) throw new Error(`extest ${args[0]} exited ${r.status}`);
}

/**
 * Runs `extest setup-and-run ...` with the results reporter on (.mocharc.js, extest-results-reporter.js) and
 * returns `{ status, results }`: extest's exit status and the reporter's summary, undefined when mocha never
 * reached its end. Never throws on a failing run; pass the result to classifyExtest.
 */
function runExtest(args, env = process.env) {
  const resultsFile = path.join(os.tmpdir(), `bw-extest-results-${process.pid}-${Date.now()}.json`);
  const r = spawnExtest(args, { ...env, BW_EXTEST_RESULTS: resultsFile });
  let results;
  try {
    results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
  } catch {
    /* no summary: extest stopped before mocha finished */
  } finally {
    fs.rmSync(resultsFile, { force: true });
  }
  return { status: r.status, results };
}

/**
 * One extest run -> the run log's counts and failing titles (bw-hfwc). extest exits 1 for a failing test and for a
 * failed download, package, install or VS Code launch alike, so "extest setup-and-run exited 1" said nothing about
 * which. A setup failure -- `error` (thrown before extest ran, e.g. by ensureTemplate), no results (extest never
 * finished mocha), or only the root "before all" hook failed (where extest launches VS Code) -- is one failing
 * title `<label>: setup: ...` with `setupFailed: true`; a failing test is `<label>: <its full title>`.
 */
function classifyExtest(label, { status, results, error }) {
  const setup = (why) => ({ passed: 0, failed: 1, skipped: 0, failingTests: [`${label}: setup: ${why}`], setupFailed: true });
  if (error) return setup(error.message);
  if (status === 0) return { passed: results?.passed ?? 1, failed: 0, skipped: results?.skipped ?? 0, failingTests: [] };
  if (!results) return setup(`extest exited ${status} before any test ran (VS Code download, extension packaging or install)`);
  const failures = results.failures ?? [];
  if (failures.length > 0 && results.passed === 0 && failures.every((f) => f.hook && f.root && /"before all" hook/.test(f.title))) {
    return setup(`VS Code did not start: ${failures[0].error}`);
  }
  const failingTests = failures.length ? failures.map((f) => `${label}: ${f.title}`) : [`${label}: extest exited ${status} with no failing test reported`];
  return { passed: results.passed ?? 0, failed: failingTests.length, skipped: results.skipped ?? 0, failingTests };
}

/**
 * Logs one classified run as an e2e line (bw-auda.5) and settles it against the quarantine list (bw-hgax). Throws
 * on a failure the list does not cover; returns whether the run passed (false: failed but quarantined).
 */
function logExtestRun(label, outcome, started) {
  const line = appendRun({ tier: 'e2e', command: label, ...outcome, durationMs: Date.now() - started }, { cwd: ROOT });
  const passed = outcome.failingTests.length === 0;
  if (settle({ tier: 'e2e', status: passed ? 0 : 1, line, cwd: ROOT }) !== 0) {
    throw new Error(passed ? `${label}: the quarantine list names a closed bead (above)` : outcome.failingTests.join('; '));
  }
  return passed;
}

function ensureTemplate() {
  const cacheDir = resolveVscodeTestCache({ repoRoot: ROOT });
  if (templateUsable(TEMPLATE)) {
    saveChromedriver(TEMPLATE, cacheDir);
    return;
  }
  // bw-cpbw: a template that exists but cannot start (a half-extracted download) is rebuilt, not trusted.
  if (fs.existsSync(TEMPLATE)) fs.rmSync(TEMPLATE, { recursive: true, force: true });
  const building = `${TEMPLATE}-${process.pid}`;
  try {
    // bw-cpbw: prefer the VS Code `npm test` already cached in the main checkout: no network, nothing to extract.
    const cached = assembleFromCache(cacheDir, building);
    if (cached) console.log(`extest template: VS Code ${cached} from ${cacheDir} (offline)`);
    else {
      fs.rmSync(building, { recursive: true, force: true });
      extest(['get-vscode', '--storage', building]);
      extest(['get-chromedriver', '--storage', building]);
      saveChromedriver(building, cacheDir);
    }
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
  let script = take('--script');
  let captureOpts; // a scenario's own capture settings (bw-gyke.7)
  // bw-mjzh.11: `npm run demo:capture -- main-authority` swaps in another capture script, its output folder and its builds.
  const picked = takeScenario(argv);
  if (picked.scenario?.runner) {
    // bw-uvke.16: a scenario with its own runner (an extension-host demo, not an extest one): build, then hand over the arguments.
    for (const step of picked.scenario.prepare) {
      const r = spawnSync(`npm run ${step}`, { stdio: 'inherit', shell: true, cwd: ROOT });
      if (r.status !== 0) throw new Error(`npm run ${step} failed (${r.status}) preparing the ${picked.scenario.name} scenario`);
    }
    const r = spawnSync(process.execPath, [path.join(ROOT, picked.scenario.runner), ...picked.argv.filter((a) => a !== '--capture' && a !== '--stage')], { stdio: 'inherit', cwd: ROOT });
    process.exit(r.status ?? 1);
  }
  if (picked.scenario) {
    argv.splice(0, argv.length, ...picked.scenario.out && !argv.includes('--out') ? [...picked.argv, '--out', picked.scenario.out] : picked.argv);
    script = picked.scenario.script;
    // bw-uvke.5: a scenario that seeds settings gets a scratch BEADWEAVER_HOME, never the real ~/.beadweaver (removed at exit).
    if (picked.scenario.scratchHome) process.env.BEADWEAVER_HOME = tempWorkspace('bw-gates-demo-');
    // bw-gyke.7: a `bd` that is slow to write, first on PATH for the extension host and the script alike; the script switches it on per click.
    if (picked.scenario.slowBd) {
      const shim = installSlowBd(path.join(tempWorkspace('bw-slow-bd-'), 'bin'));
      process.env.PATH = `${shim}${path.delimiter}${process.env.PATH}`;
      process.env.BW_REAL_BD = require('../seed-bw-demo.js').BD;
      process.env.BW_SLOW_BD_FLAG = path.join(path.dirname(shim), 'slow-flag');
    }
    if (picked.scenario.captureSettings) captureOpts = picked.scenario.captureSettings;
    for (const step of picked.scenario.prepare) {
      const r = spawnSync(`npm run ${step}`, { stdio: 'inherit', shell: true, cwd: ROOT });
      if (r.status !== 0) throw new Error(`npm run ${step} failed (${r.status}) preparing the ${picked.scenario.name} scenario`);
    }
  }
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

  // bw-unfy.10: a slot before the workspace and VS Code are built (every demo:capture*, the e2e shadow tier); released at exit.
  return takeSlot({ cwd: ROOT }).then(() => start(args, { label, script, settings, scenario, stage, capture, captureOpts }));
}

function start(args, { label, script, settings, scenario, stage, capture, captureOpts }) {
  const started = Date.now();
  return createDemoRun({ demo: args.demo, keep: args.keep, scenario, label }).then((run) => {
    let outcome;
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
        fs.writeFileSync(settings, JSON.stringify(require('./capture-settings.js').buildCaptureSettings(ROOT, logDir, captureOpts), null, 2));
      }
      console.log(`${label}: workspace ${run.demo}, storage ${run.storage}`);
      outcome = classifyExtest(label, runExtest([
        'setup-and-run', script,
        '--storage', run.storage,
        // Not the user's ~/.vscode/extensions: their GitLens webview covered the Dispatch panel and failed demo:verify-graph (bw-rdef).
        '--extensions_dir', extensionsDirOf(run),
        '--mocha_config', 'scripts/demo/.mocharc.js',
        '--code_settings', settings,
        '--open_resource', run.demo,
        // extest packages the extension to <repo>/beadweaver-<version>.vsix by default: one shared file that concurrent runs overwrite mid-install.
        '--package_options', JSON.stringify({ packagePath: path.join(path.dirname(run.storage), 'beadweaver.vsix').replace(/\\/g, '/') }),
      ], { ...process.env, BW_DEMO_PATH: run.demo, BW_DEMO_STORAGE: run.storage, ...resolveScreenEnv(), ...(args.out ? { BW_DEMO_OUT: args.out } : {}) }));
    } catch (e) {
      outcome = classifyExtest(label, { error: e });
    } finally {
      run.cleanup();
    }
    logExtestRun(label, outcome, started);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`${err.message}`);
    process.exit(1);
  });
}

module.exports = { ensureTemplate, extest, extensionsDirOf, runExtest, classifyExtest, logExtestRun, templateCodeVersion, pinCodeVersion };
