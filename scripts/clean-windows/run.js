#!/usr/bin/env node
'use strict';

/*
 * The clean-Windows install check (bw-egej.11; docs/testing.md "Clean Windows install").
 *
 *   node scripts/clean-windows/run.js                       build the VSIX, run guest.ps1 in Windows Sandbox, keep log + screenshots
 *   node scripts/clean-windows/run.js --status [--max-age-days N]   print the date and result of the last run; exit 1 if none, failed or older than N days
 *   node scripts/clean-windows/run.js --prepare-only        stage the folder and .wsb, print their paths, do not launch
 *   options: --vsix <file> (use a built VSIX instead of building one), --timeout-min N (default 45)
 *
 * Windows Sandbox starts a clean Windows, so nothing on this machine leaks in. guest.ps1 installs VS Code and the VSIX, opens a
 * folder and screenshots the Beadweaver sidebar with nothing else installed, then again with git, bd and Claude Code. The log,
 * screenshots and last-run.json are kept under keepDir() (%LOCALAPPDATA%\Beadweaver\clean-windows, or BW_CLEAN_WINDOWS_DIR),
 * outside the repo. Needs the Windows Sandbox feature (Windows Pro/Enterprise, enabled, rebooted) and network access.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const lib = require('./lib');

const ROOT = path.resolve(__dirname, '..', '..');

function parseArgs(argv) {
  const a = { status: false, prepareOnly: false, maxAgeDays: undefined, vsix: undefined, timeoutMin: 45 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--status') a.status = true;
    else if (k === '--prepare-only') a.prepareOnly = true;
    else if (k === '--max-age-days') a.maxAgeDays = Number(argv[++i]);
    else if (k === '--vsix') a.vsix = path.resolve(argv[++i]);
    else if (k === '--timeout-min') a.timeoutMin = Number(argv[++i]);
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${(r.stdout || '') + (r.stderr || '')}`);
  return r.stdout;
}

function sandboxExe() {
  const exe = path.join(process.env.windir || 'C:\\Windows', 'System32', 'WindowsSandbox.exe');
  return fs.existsSync(exe) ? exe : undefined;
}

const STALE_MS = 20 * 60000; // the guest logs at least every installer wait (10 min), so a quieter log means it is dead or hung

/** Resolves true when `file` appears; false at the timeout, or when `logFile` has not been written for STALE_MS (a dead or hung sandbox). */
function waitForFile(file, timeoutMs, logFile) {
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const last = fs.existsSync(logFile) ? fs.statSync(logFile).mtimeMs : started;
      if (fs.existsSync(file)) (clearInterval(timer), resolve(true));
      else if (Date.now() - started > timeoutMs || Date.now() - last > STALE_MS) (clearInterval(timer), resolve(false));
    }, 5000);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const keep = lib.keepDir();
  if (args.status) {
    const s = lib.statusOf(lib.readLastRun(keep), new Date(), args.maxAgeDays);
    console.log(s.message);
    process.exit(s.ok ? 0 : 1);
  }
  if (!args.prepareOnly && process.platform !== 'win32') throw new Error('Windows Sandbox runs on Windows only');
  if (!args.prepareOnly && !sandboxExe()) {
    throw new Error('Windows Sandbox is not installed: enable the "Windows Sandbox" optional feature (Windows Pro/Enterprise), reboot, and run again');
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const started = new Date();
  const runDir = path.join(keep, lib.runName(started));
  const stage = path.join(runDir, 'stage');
  fs.mkdirSync(path.join(stage, 'out'), { recursive: true });

  const vsixFile = 'beadweaver.vsix';
  if (args.vsix) fs.copyFileSync(args.vsix, path.join(stage, vsixFile));
  else {
    console.error('building the VSIX (npm run compile, vendor-sdk, vsce package) ...');
    sh('npm', ['run', 'compile'], ROOT);
    sh('node', ['scripts/vendor-sdk/run.js'], ROOT);
    sh('npx', ['vsce', 'package', '--no-dependencies', '--out', path.join(stage, vsixFile)], ROOT);
  }
  fs.copyFileSync(path.join(__dirname, 'guest.ps1'), path.join(stage, 'guest.ps1'));
  fs.writeFileSync(path.join(stage, 'config.json'), JSON.stringify(lib.buildGuestConfig({ vsixFile, publisherDotName: `${pkg.publisher}.${pkg.name}` }), null, 2));
  const wsb = path.join(runDir, 'beadweaver.wsb');
  fs.writeFileSync(wsb, lib.buildWsb(stage));
  console.error(`staged ${stage}\nconfiguration ${wsb}`);
  if (args.prepareOnly) return;

  console.error(`starting Windows Sandbox (up to ${args.timeoutMin} min); the guest installs VS Code and shuts itself down ...`);
  const child = spawn(sandboxExe(), [wsb], { stdio: 'ignore', detached: true });
  child.unref();
  const resultFile = path.join(stage, 'out', 'result.json');
  const finished = await waitForFile(resultFile, args.timeoutMin * 60000, path.join(stage, 'out', 'log.txt'));

  // The guest's output stays in runDir/out: the log and screenshots, whatever the outcome.
  const outDir = path.join(runDir, 'out');
  fs.cpSync(path.join(stage, 'out'), outDir, { recursive: true });
  fs.rmSync(stage, { recursive: true, force: true });
  const evaluated = finished ? lib.evaluateResult(fs.readFileSync(path.join(outDir, 'result.json'), 'utf8')) : { ok: false, problems: [`no result.json (waited up to ${args.timeoutMin} min; gave up early if the guest log went quiet for 20 min)`] };
  lib.writeLastRun(keep, { at: new Date().toISOString(), passed: evaluated.ok, version: pkg.version, runDir, problems: evaluated.problems });
  for (const p of evaluated.problems) console.log(p);
  console.log(`log and screenshots: ${outDir}`);
  console.log(evaluated.ok ? 'RESULT: PASS' : 'RESULT: FAIL');
  process.exit(evaluated.ok ? 0 : 1);
}

main().catch((err) => {
  console.error('RESULT: FAIL');
  console.error(err.message || err);
  process.exit(1);
});
