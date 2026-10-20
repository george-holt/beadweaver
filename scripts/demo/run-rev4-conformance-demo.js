#!/usr/bin/env node
'use strict';

/*
 * The rev-4 conformance demo (bw-ypkh.6, the closing demo of epic bw-ypkh: one visual language across the decision
 * screen, forms and dependency views).
 *
 *   npm run demo:rev4-conformance                 (compiles first)
 *   node scripts/demo/run-rev4-conformance-demo.js [--before <ref>] [--phase before|after] [--out <dir>] [--keep]
 *
 * Before/after, in one command: builds the extension as it was on main just before the epic's first child landed
 * (`epicBaseRef`, or --before) into a temporary tree beside this checkout (`git archive` of everything but docs/,
 * this checkout's node_modules joined in, then its own esbuild.js), and runs src/test/demo/rev4Conformance.demo.ts
 * twice in a downloaded VS Code: once with that build as the extension under test, once with this checkout's. Each
 * run gets its own fresh complex-scenario workspace (scripts/demo-workspace.js) with the same three fixture beads
 * added, and its own profile, whose beadweaver.lite.sessionCommand runs scripts/demo/fake-rev4-ask-session.js (a
 * stand-in for Claude Code that raises one AskUserQuestion). Writes docs/demos/rev4-conformance/: screenshots/ (each
 * surface x Light/Dark Modern x before/after, named by scripts/demo/rev4-conformance.js) and walkthrough.md. Exits
 * non-zero if any screenshot is missing. --keep keeps the workspaces and the before build.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');
const { PHASES, missingShots, epicBaseRef, walkthrough } = require('./rev4-conformance.js');

const ROOT = path.resolve(__dirname, '..', '..');
const EPIC = 'demo-rev4';
const READY = 'demo-rev4-merge';
const ASK = 'demo-rev4-ask';

const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });

function parseArgs(argv) {
  const a = { before: undefined, out: path.join(ROOT, 'docs', 'demos', 'rev4-conformance'), keep: false, phases: PHASES };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--before') a.before = argv[++i];
    else if (argv[i] === '--phase' && PHASES.includes(argv[i + 1])) a.phases = [argv[++i]];
    else if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--keep') a.keep = true;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--before <ref>] [--phase before|after] [--out <dir>] [--keep]`);
  }
  return a;
}

/**
 * The extension built from `ref`, in <tmp>/bw-rev4-before-<sha>: a `git archive` of the commit (docs/ left out: demo
 * media, nothing the extension loads), this checkout's node_modules joined in (package-lock.json is the same file
 * across the epic), and that commit's own esbuild.js and plugin build. Returns { dir, remove }.
 */
function buildBefore(ref) {
  const dir = path.join(os.tmpdir(), `bw-rev4-before-${ref.slice(0, 12)}`);
  const modules = path.join(dir, 'node_modules');
  const remove = () => {
    // The junction first, on its own, so nothing below can reach through it into this checkout's node_modules.
    try {
      fs.unlinkSync(modules);
    } catch {
      // never made
    }
    if (fs.existsSync(modules)) throw new Error(`could not remove the node_modules junction in ${dir}; left in place`);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  };
  remove(); // a previous --keep run, or one that died midway
  fs.mkdirSync(dir, { recursive: true });
  const tar = path.join(os.tmpdir(), `bw-rev4-before-${ref.slice(0, 12)}.tar`);
  try {
    git(['archive', '--format=tar', '-o', tar, ref, '--', '.', ':(exclude)docs']);
    // Windows' own bsdtar: Git for Windows' tar reads a drive letter as a remote host.
    const tarExe = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    execFileSync(tarExe, ['-xf', tar, '-C', dir], { stdio: 'inherit' });
  } finally {
    fs.rmSync(tar, { force: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), modules, 'junction');
  execFileSync(process.execPath, ['esbuild.js'], { cwd: dir, stdio: 'inherit' });
  execFileSync(process.execPath, [path.join('scripts', 'kit', 'build-plugin.js')], { cwd: dir, stdio: 'inherit' });
  stageDriver(dir);
  return { dir, remove };
}

/**
 * This checkout's compiled driver, copied into the before build. VS Code hands extension-test code the `vscode` API
 * of the extension whose folder holds it, so the driver's stand-in for the first-session disclosure modal only
 * reaches the extension under test when it runs from inside that extension's own folder.
 */
function stageDriver(dir) {
  const copy = (rel) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  };
  for (const name of ['index.js', 'rev4Conformance.demo.js']) copy(path.join('out', 'test', 'demo', name));
  for (const name of ['screen-helper.js', 'screen-move-hook.js', 'notification-check.js', 'rev4-conformance.js', 'fake-rev4-ask-session.js']) copy(path.join('scripts', 'demo', name));
}

/**
 * The beads every surface shows: an epic with a Customer value paragraph; a child that is Ready to merge with a full
 * done handoff, verify result and bill (the decision screen and the bead panel); and a ready child the scripted
 * session asks about (the Ask form).
 */
function addFixture(demo) {
  const create = (args) => execFileSync(BD, ['create', ...args, '--silent'], { cwd: demo, encoding: 'utf8' });
  const parent = (id) => execFileSync(BD, ['update', id, '--parent=' + EPIC, '--json'], { cwd: demo, encoding: 'utf8' });
  create([
    '--id', EPIC, '--title', 'Shout mode', '-t', 'epic', '-p', '1',
    '--description', 'Customer value: a user greeting a crowd, who currently has to retype the greeting in capitals, so they can pass --shout instead.',
  ]);
  const started = new Date(Date.now() - 47 * 60_000);
  const handedOff = new Date(started.getTime() + 38 * 60_000);
  create([
    '--id', READY, '--title', 'Add a --shout flag to greet.py', '-t', 'task', '-p', '1',
    '--description', 'greet.py --shout prints the greeting in capitals.',
    '--acceptance', '1. `python -m pytest -q` passes with a test of --shout\n2. [review] The shouted greeting reads right to a first-time user',
    '--labels', 'dispatch-needs-merge',
    '--metadata', JSON.stringify({
      outcome: 'done',
      summary: 'greet.py takes --shout and prints the greeting upper-cased; test_greet.py covers it.',
      handoff: 'Added the flag with argparse and one unit test. Nothing left open.',
      tests_touched: '[]',
      ac_evidence: JSON.stringify([
        { criterion: 1, met: true, evidence: 'test_greet.py::test_shout; python -m pytest -q: 3 passed, exit 0', check: { command: 'python -m pytest -q', exit: 0 } },
        { criterion: 2, met: true, evidence: 'Prints HELLO, WORLD for World.', review: 'Run python greet.py --shout World and judge the output.' },
      ]),
      verify: JSON.stringify({ checks: [{ name: 'python -m pytest -q', ok: true, detail: '3 passed in 0.04s' }, { name: 'branch', ok: true, detail: '1 commit beyond main, clean worktree' }] }),
      dispatch_started_at: started.toISOString(),
      handoff_at: handedOff.toISOString(),
      dispatch_retry_count: '0',
      dispatch_usage: JSON.stringify({ total_cost_usd: 1.37, input_tokens: 5200, output_tokens: 3400, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} }),
    }),
  ]);
  parent(READY);
  create([
    '--id', ASK, '--title', 'Document --shout in the README', '-t', 'task', '-p', '1',
    '--description', 'Say what --shout does, with an example.',
    '--acceptance', '1. The README shows a --shout example',
  ]);
  parent(ASK);
}

/** One phase: a fresh workspace and profile, `extension` as the extension under test, the driver writing into `out`. */
async function runPhase(phase, extension, out, keep) {
  const run = await createDemoRun({ scenario: 'complex', keep, label: `demo:rev4-conformance (${phase})` });
  try {
    addFixture(run.demo);
    // Read once per machine into BEADWEAVER_HOME's per-project settings (src/settings/projectSettings.ts), as run-decision-demo.js explains.
    fs.mkdirSync(path.join(run.demo, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(run.demo, '.vscode', 'settings.json'), JSON.stringify({ 'beadweaver.lite.verifyCommands': ['python -m pytest -q'], 'beadweaver.lite.maxSessions': 2 }, null, 2));
    const sessionLog = path.join(path.dirname(run.profile), 'rev4-ask-session.log');
    const fake = path.join(ROOT, 'scripts', 'demo', 'fake-rev4-ask-session.js').replace(/\\/g, '/');
    fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(run.profile, 'User', 'settings.json'),
      JSON.stringify(
        {
          // A background process under cmd.exe (processRunner shell:true): no `; exit`.
          'beadweaver.lite.sessionCommand': `node "${fake}" {id} {permissions} > "${sessionLog}" 2>&1`,
          // Asks reach the broker only from a background session (bw-kahf).
          'beadweaver.lite.sessionMode': 'background',
          'workbench.colorTheme': 'Light Modern',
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
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: extension,
      extensionTestsPath: path.join(extension, 'out', 'test', 'demo', 'index'), // see stageDriver
      launchArgs: [run.demo, '--user-data-dir', run.profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'rev4Conformance.demo.js',
        BW_DEMO_PATH: run.demo,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_REV4_PHASE: phase,
        BW_REV4_SESSION_LOG: sessionLog,
        ...resolveScreenEnv(),
      },
    });
  } finally {
    run.cleanup();
  }
}

function readObservations(out, phase) {
  const file = path.join(out, `observations-${phase}.json`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseArgs(process.argv.slice(2));
  const refs = {
    before: git(['rev-parse', '--verify', `${args.before ?? epicBaseRef(git)}^{commit}`]).trim(),
    after: git(['rev-parse', 'HEAD']).trim(),
  };
  console.log(`demo:rev4-conformance: before ${refs.before}, after ${refs.after}`);
  fs.rmSync(args.out, { recursive: true, force: true });
  fs.mkdirSync(path.join(args.out, 'screenshots'), { recursive: true });

  if (args.phases.includes('before')) {
    const before = buildBefore(refs.before);
    try {
      await runPhase('before', before.dir, args.out, args.keep);
    } finally {
      if (args.keep) console.error(`Kept the before build: ${before.dir}`);
      else before.remove();
    }
  }
  if (args.phases.includes('after')) await runPhase('after', ROOT, args.out, args.keep);

  const missing = missingShots(path.join(args.out, 'screenshots'), args.phases);
  if (missing.length > 0) throw new Error(`missing screenshots: ${missing.join(', ')}`);
  if (args.phases.length < PHASES.length) {
    console.log(`Only ${args.phases.join(', ')} captured (--phase); walkthrough.md is written by a full run.`);
    return;
  }
  const observations = Object.fromEntries(PHASES.map((p) => [p, readObservations(args.out, p)]));
  fs.writeFileSync(path.join(args.out, 'walkthrough.md'), walkthrough(refs, observations));
  console.log(`Rev-4 conformance demo written to ${path.relative(ROOT, args.out)}`);
}

main().catch((err) => {
  console.error('Rev-4 conformance demo failed:', err);
  process.exit(1);
});
