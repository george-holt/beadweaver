#!/usr/bin/env node
'use strict';
/**
 * Continuous machine sampling (bw-jbnb.11, docs/design/delivery-metrics.md "Host"): one sample
 * (host-sample.js) every 15 s, appended to `~/.beadweaver/metrics/host/YYYY-MM-DD.jsonl` (UTC day,
 * or `BEADWEAVER_HOME`'s / `--home`'s), files older than 14 days deleted -- never in a transcript,
 * and no command line is ever recorded.
 *
 *   node scripts/metrics/host-collector.js [--home <dir>] [--slots <dir>] [--interval <s>] [--duration <s>]
 *   npm run metrics:host:install [-- --dry-run]     per-user Scheduled Task, no admin rights
 *   npm run metrics:host:uninstall [-- --dry-run]   removes it and stops a running collector
 *
 * One long-lived PowerShell process prints a sample per interval (host-sample.js psScript), so
 * sampling pays PowerShell's start-up once, not every 15 s; if it dies it is restarted.
 *
 * At most one collector runs per host directory (an OS-owned lock, scripts/os-lock.js: freed the
 * moment its holder exits, however it exits). The Scheduled Task fires every 5 minutes -- an ONLOGON trigger needs admin rights,
 * a MINUTE one does not -- and a fire that finds a live collector exits at once, so the task is a
 * restart-after-logon/crash, not a second sampler. It starts the collector through wscript.exe
 * and a small .vbs written next to the samples, so no console window opens on the desktop.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const osLock = require('../os-lock.js');
const { spawn, spawnSync } = require('node:child_process');
const { defaultHome } = require('./frame.js');
const hostSample = require('./host-sample.js');

const INTERVAL_SECONDS = 15;
const RETENTION_DAYS = 14;
const TASK_NAME = 'Beadweaver host metrics';
const TASK_EVERY_MINUTES = 5;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

function hostDir(home = defaultHome()) {
  return path.join(home, 'metrics', 'host');
}

/** The day file a sample taken at `at` (ISO) belongs in: its UTC date. */
function dayFile(dir, at) {
  return path.join(dir, `${at.slice(0, 10)}.jsonl`);
}

/** Deletes day files older than `days` days before `now`'s UTC date (today and the `days` days
 * before it are kept); other files in `dir` are never touched. Returns the names deleted. */
function prune(dir, now = new Date(), days = RETENTION_DAYS) {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - days * 86_400_000).toISOString().slice(0, 10);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const deleted = [];
  for (const name of names) {
    const m = DAY_FILE.exec(name);
    if (!m || m[1] >= cutoff) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
      deleted.push(name);
    } catch {
      /* in use or already gone; the next prune retries */
    }
  }
  return deleted.sort();
}

/** Appends `sample` as one line to its day file, pruning when the day changes (and on the first
 * write). `state` carries the last day seen across calls. */
function record(dir, sample, state = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const day = sample.at.slice(0, 10);
  if (state.day !== day) {
    prune(dir, new Date(sample.at));
    state.day = day;
  }
  fs.appendFileSync(dayFile(dir, sample.at), JSON.stringify(sample) + '\n');
}

// ---------------------------------------------------------------------------
// Single instance.
// ---------------------------------------------------------------------------

/** The os-lock name for a host directory: one lock per directory, so a test's temp dir and the real one never clash. */
function lockName(dir) {
  return `host-collector-${crypto.createHash('sha1').update(path.resolve(dir)).digest('hex').slice(0, 16)}`;
}

/** Takes the collector lock for this process (bw-rrde: an OS-owned lock, freed the moment the holder exits however it
 * exits, so a killed collector never blocks the next). Resolves to `{ taken: true, heldBy: null, release }`, or
 * `{ taken: false, heldBy: <pid of the running collector> }`, which comes from asking the holder. */
async function takeLock(dir, { pid = process.pid } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const got = await osLock.take(lockName(dir), { pid, startedAt: new Date().toISOString() });
  if (got.held) return { taken: true, heldBy: null, release: got.release };
  return { taken: false, heldBy: got.holder && typeof got.holder.pid === 'number' ? got.holder.pid : null };
}

/** The pid of the collector running for `dir`, or null. */
async function runningCollector(dir) {
  const rec = await osLock.holder(lockName(dir));
  return rec && typeof rec.pid === 'number' ? rec.pid : null;
}

// ---------------------------------------------------------------------------
// The sampling loop.
// ---------------------------------------------------------------------------

/** Runs the collector until `durationSeconds` pass (forever when unset), resolving with the number
 * of samples written. `spawnPs(script) -> ChildProcess` is injectable: a test hands it a fake that
 * prints canned lines, and checks the script asks for `intervalSeconds`. */
function collect({
  dir,
  intervalSeconds = INTERVAL_SECONDS,
  durationSeconds,
  slotDir = null,
  spawnPs = spawnPowerShell,
  now = () => new Date(),
  heldSlots,
  log = () => {},
} = {}) {
  return new Promise((resolve) => {
    const state = {};
    const load = { prev: null, atMs: 0 }; // the process table the last sample saw, for the by-kind deltas (bw-ykfx)
    let written = 0;
    let child = null;
    let stopped = false;
    let restartTimer = null;
    let pending = Promise.resolve();
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(restartTimer);
      if (child) child.kill();
      // Samples still waiting on a holder's answer are written before the count is reported.
      pending.then(() => resolve(written), () => resolve(written));
    };
    const start = () => {
      if (stopped) return;
      child = spawnPs(hostSample.psScript({ loopSeconds: intervalSeconds, parentPid: process.pid }));
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('{')) continue;
          const at = now();
          // Who holds a slot is asked of the holders (bw-skzw), so a sample waits for the answer; samples stay in order.
          pending = pending.then(async () => {
            const sample = hostSample.parseSample(line, { now: at, slots: await hostSample.slotHolders(slotDir, heldSlots), load });
            if (!sample) return;
            if (sample.sampler) { // the collector's own cost: this process's cpu next to PowerShell's (bw-ykfx)
              const u = process.cpuUsage();
              sample.sampler.nodeCpuMs = Math.round((u.user + u.system) / 1000);
            }
            record(dir, sample, state);
            written++;
          }).catch((e) => log(`host-collector: a sample was not written (${e.message})`));
        }
      });
      child.on('error', (e) => log(`host-collector: PowerShell failed to start (${e.message})`));
      child.on('exit', (code) => {
        if (stopped) return;
        log(`host-collector: PowerShell exited (${code}); restarting in ${intervalSeconds}s`);
        restartTimer = setTimeout(start, intervalSeconds * 1000);
      });
    };
    start();
    if (durationSeconds) setTimeout(stop, durationSeconds * 1000);
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

function spawnPowerShell(script) {
  return spawn('powershell.exe', hostSample.psArgs(script), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
}

// ---------------------------------------------------------------------------
// Scheduled Task install / uninstall.
// ---------------------------------------------------------------------------

/** The .vbs the task runs: starts the collector hidden (window style 0) and returns at once. */
function launcherVbs({ nodePath, collectorPath, home, slotDir }) {
  const q = (s) => `""${s}""`;
  const cmd = [q(nodePath), q(collectorPath), '--home', q(home), ...(slotDir ? ['--slots', q(slotDir)] : [])].join(' ');
  return `' Written by host-collector.js --install (bw-jbnb.11): starts the host metrics collector with no window.\r\nCreateObject("WScript.Shell").Run "${cmd}", 0, False\r\n`;
}

function vbsPath(home) {
  return path.join(hostDir(home), 'run-collector.vbs');
}

/** The schtasks argv for `action` ('install' | 'uninstall'). No /RU: the task runs as the current
 * user, only while they are logged on, which needs no admin rights. */
function schtasksArgs(action, { home } = {}) {
  if (action === 'uninstall') return ['/Delete', '/TN', TASK_NAME, '/F'];
  return ['/Create', '/TN', TASK_NAME, '/SC', 'MINUTE', '/MO', String(TASK_EVERY_MINUTES), '/TR', `wscript.exe "${vbsPath(home)}"`, '/F'];
}

/** A printable form of the schtasks command, for --dry-run. */
function commandLine(args) {
  return ['schtasks', ...args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))].join(' ');
}

/** The main checkout's root: the task must point at a script that outlives this bead's worktree. */
function mainRepoRoot(cwd = __dirname) {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return null;
  return path.dirname(r.stdout.trim());
}

/** Installs or uninstalls the task. `dryRun` prints what would run and changes nothing. Returns an
 * exit code. `run(args) -> {status, stdout, stderr}` is injectable. */
async function manageTask(action, { dryRun = false, home = defaultHome(), repoRoot = mainRepoRoot(), slotDir = hostSample.defaultSlotDir(), nodePath = process.execPath, run = runSchtasks, out = console.log, err = console.error, running = runningCollector } = {}) {
  const args = schtasksArgs(action, { home });
  if (action === 'install') {
    const collectorPath = repoRoot ? path.join(repoRoot, 'scripts', 'metrics', 'host-collector.js') : null;
    const launcher = vbsPath(home);
    if (dryRun) {
      out(`would write ${launcher}:`);
      out(launcherVbs({ nodePath, collectorPath: collectorPath || '<main checkout>/scripts/metrics/host-collector.js', home, slotDir }).trimEnd());
      out(commandLine(args));
      return 0;
    }
    if (!collectorPath || !fs.existsSync(collectorPath)) {
      err(`host-collector: ${collectorPath || 'the main checkout'} not found -- install from a checkout whose main branch has this script, so the task does not point into a bead worktree that will be retired`);
      return 1;
    }
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    fs.writeFileSync(launcher, launcherVbs({ nodePath, collectorPath, home, slotDir }));
  } else if (dryRun) {
    out(commandLine(args));
    const pid = await running(hostDir(home));
    if (pid) out(`would stop the running collector (pid ${pid})`);
    return 0;
  }
  const r = run(args);
  if (r.status !== 0) {
    err(`schtasks ${args[0]} failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim()}`);
    return r.status || 1;
  }
  out((r.stdout || '').trim() || `${commandLine(args)}: done`);
  if (action === 'uninstall') {
    const pid = await running(hostDir(home));
    if (pid) {
      try {
        process.kill(pid);
        out(`stopped the running collector (pid ${pid})`);
      } catch (e) {
        err(`could not stop the running collector (pid ${pid}): ${e.message}`);
      }
    }
  }
  return 0;
}

function runSchtasks(args) {
  return spawnSync('schtasks', args, { encoding: 'utf8', windowsHide: true });
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------

function opt(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv) {
  const home = opt(argv, '--home') || defaultHome();
  const dryRun = argv.includes('--dry-run');
  if (argv.includes('--install')) return manageTask('install', { dryRun, home });
  if (argv.includes('--uninstall')) return manageTask('uninstall', { dryRun, home });
  const dir = hostDir(home);
  const lock = await takeLock(dir);
  if (!lock.taken) {
    console.log(lock.heldBy ? `host-collector: already running (pid ${lock.heldBy})` : 'host-collector: could not take the lock');
    return 0;
  }
  const slotsArg = opt(argv, '--slots');
  const written = await collect({
    dir,
    intervalSeconds: Number(opt(argv, '--interval')) || INTERVAL_SECONDS,
    durationSeconds: Number(opt(argv, '--duration')) || undefined,
    slotDir: slotsArg !== undefined ? slotsArg : hostSample.defaultSlotDir(),
    log: (m) => console.error(m),
  });
  console.log(`host-collector: ${written} sample(s) written to ${dir}`);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}

module.exports = {
  INTERVAL_SECONDS,
  RETENTION_DAYS,
  TASK_NAME,
  hostDir,
  dayFile,
  prune,
  record,
  takeLock,
  runningCollector,
  collect,
  launcherVbs,
  schtasksArgs,
  commandLine,
  manageTask,
  main,
};
