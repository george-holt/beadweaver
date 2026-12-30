#!/usr/bin/env node
'use strict';
/**
 * Continuous machine sampling (bw-jbnb.11, docs/design/delivery-metrics.md "Host"): one sample
 * (host-sample.js) every 15 s, appended to `~/.beadweaver/metrics/host/YYYY-MM-DD.jsonl` (UTC day,
 * or `BEADWEAVER_HOME`'s / `--home`'s), files older than 14 days deleted -- never in a transcript,
 * and no command line is ever recorded.
 *
 *   node scripts/metrics/host-collector.js [--home <dir>] [--slots <dir>] [--interval <s>] [--duration <s>]
 *
 * The extension runs it inside its own host (src/metrics/hostCollector.ts, `keepCollecting`), so it
 * lives exactly as long as a window does. It installs nothing on the machine -- no Scheduled Task,
 * service or login item (bw-erfe): Beadweaver's background work stays inside Beadweaver's runtime.
 * The CLI above is for a one-off run by hand.
 *
 * One long-lived PowerShell process prints a sample per interval (host-sample.js psScript), so
 * sampling pays PowerShell's start-up once, not every 15 s; if it dies it is restarted.
 *
 * At most one collector runs per host directory (an OS-owned lock, scripts/os-lock.js: freed the
 * moment its holder exits, however it exits); every other window waits and takes over.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const osLock = require('../os-lock.js');
const { spawn } = require('node:child_process');
const { defaultHome } = require('./frame.js');
const hostSample = require('./host-sample.js');

const INTERVAL_SECONDS = 15;
const RETENTION_DAYS = 14;
const RETRY_MS = 60_000;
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

/** Runs the collector until `signal` aborts or `durationSeconds` pass (forever when neither),
 * resolving with the number of samples written. `spawnPs(script) -> ChildProcess` is injectable: a test hands it a fake that
 * prints canned lines, and checks the script asks for `intervalSeconds`. */
function collect({
  dir,
  intervalSeconds = INTERVAL_SECONDS,
  durationSeconds,
  signal,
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
    let ownCpuUs = 0;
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
            const slots = await hostSample.slotHolders(slotDir, heldSlots);
            // The collector's own cost, next to PowerShell's (bw-ykfx): only the cpu spent handling samples, a running
            // total, since the process is usually the extension host, whose other work is not the sampler's (bw-erfe).
            const before = process.cpuUsage();
            const sample = hostSample.parseSample(line, { now: at, slots, load });
            if (!sample) return;
            if (sample.sampler) sample.sampler.nodeCpuMs = Math.round(ownCpuUs / 1000);
            record(dir, sample, state);
            written++;
            const used = process.cpuUsage(before);
            ownCpuUs += used.user + used.system;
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
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
    start();
    if (durationSeconds) setTimeout(stop, durationSeconds * 1000);
  });
}

/** Collects into `dir` for as long as `signal` is not aborted: while another process holds the lock, asks again every
 * `retryMs`, so closing the collecting window hands the job to another open one. Other options go to `collect`. */
async function keepCollecting({ dir, signal, retryMs = RETRY_MS, slotDir = hostSample.defaultSlotDir(), ...options }) {
  while (!signal.aborted) {
    const lock = await takeLock(dir);
    if (lock.taken) {
      try {
        await collect({ dir, signal, slotDir, ...options });
      } finally {
        await lock.release();
      }
      return;
    }
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, retryMs);
      signal.addEventListener('abort', done, { once: true });
    });
  }
}

function spawnPowerShell(script) {
  return spawn('powershell.exe', hostSample.psArgs(script), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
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
  const dir = hostDir(home);
  const lock = await takeLock(dir);
  if (!lock.taken) {
    console.log(lock.heldBy ? `host-collector: already running (pid ${lock.heldBy})` : 'host-collector: could not take the lock');
    return 0;
  }
  const slotsArg = opt(argv, '--slots');
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  process.once('SIGTERM', () => abort.abort());
  const written = await collect({
    dir,
    signal: abort.signal,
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
  hostDir,
  dayFile,
  prune,
  record,
  takeLock,
  runningCollector,
  collect,
  keepCollecting,
  main,
};
