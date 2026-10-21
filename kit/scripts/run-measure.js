'use strict';
/**
 * What a test run cost and what it ran against (bw-eawb), for the shared test-run log
 * (test-results/runs.jsonl; docs/testing.md "The shared run log"). Lives in kit/ rather than
 * scripts/ because kit/test/run-all.js is installed standalone into other repos (.claude/kit/) and
 * must not require anything outside kit/; scripts/test-log.js requires this file from here.
 *
 *   const handle = startRun({ markerDir, cwd, tier });   // at the start of a run
 *   const { treeId, load, cpu } = finishRun(handle);      // at its end; removes the in-progress marker
 *
 * Every probe is best effort: a probe that is missing or throws leaves its field null and names why in
 * the record's `reasons`, and never throws to the caller -- a measurement failure must not fail the run.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const MAX_BUFFER = 256 * 1024 * 1024;
const BUSY_SAMPLE_MS = 200;

const message = (e) => (e && e.message ? e.message.split('\n')[0] : String(e));

/**
 * A hash of HEAD plus everything uncommitted (tracked changes against HEAD and the content of untracked,
 * non-ignored files), so two runs on identical trees get the same id and any edit changes it -- HEAD
 * alone cannot tell a red-then-green TDD run from a flake (docs/testing.md). `{ treeId: null, reason }`
 * outside a git work tree.
 */
function treeId(cwd = process.cwd()) {
  try {
    const run = (args) => execFileSync('git', args, { cwd, maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const head = run(['rev-parse', 'HEAD']).toString().trim();
    const diff = run(['diff', 'HEAD', '--binary', '--no-color', '--no-ext-diff']);
    const untracked = run(['ls-files', '--others', '--exclude-standard', '-z']).toString().split('\0').filter(Boolean).sort();
    const h = crypto.createHash('sha256');
    h.update(head).update('\0').update(diff);
    for (const f of untracked) {
      h.update(`\0${f}\0`);
      try {
        h.update(fs.readFileSync(path.join(cwd, f)));
      } catch {
        h.update('<unreadable>');
      }
    }
    return { treeId: h.digest('hex').slice(0, 16) };
  } catch (e) {
    return { treeId: null, reason: `git could not describe the working tree: ${message(e)}` };
  }
}

/** Busy and idle milliseconds summed over every logical CPU. */
function cpuTimes(cpus) {
  let busy = 0;
  let idle = 0;
  for (const c of cpus) {
    busy += c.times.user + c.times.nice + c.times.sys + c.times.irq;
    idle += c.times.idle;
  }
  return { busy, idle };
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Image names of every running process: tasklist on Windows, ps elsewhere. */
function processNames() {
  if (process.platform === 'win32') {
    const out = execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: 10000, windowsHide: true, maxBuffer: MAX_BUFFER });
    return out.split(/\r?\n/).map((l) => /^"([^"]*)"/.exec(l)).filter(Boolean).map((m) => m[1]);
  }
  const out = execFileSync('ps', ['-A', '-o', 'comm='], { encoding: 'utf8', timeout: 10000, maxBuffer: MAX_BUFFER });
  return out.split('\n').map((l) => path.basename(l.trim())).filter(Boolean);
}

/**
 * Cumulative CPU microseconds of this container's cgroup, or null when it cannot be read exactly: only
 * inside a container (the Linux lane, `npm run test:linux`), where the cgroup holds the run's whole
 * process tree and nothing else from the host. Outside one the cgroup is a desktop session or the root,
 * which mixes in other load, so it is not reported as process-tree CPU at all.
 */
function cgroupUsageUsec() {
  if (process.platform !== 'linux') return { usec: null, reason: `process-tree CPU is measured exactly only in the Linux lane (cgroup accounting); this run is on ${process.platform} -- see cpu.machineBusyS` };
  if (!fs.existsSync('/.dockerenv')) return { usec: null, reason: 'not inside a container, so the cgroup is not this run alone -- see cpu.machineBusyS' };
  try {
    const stat = fs.readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8');
    const m = /^usage_usec (\d+)$/m.exec(stat);
    if (m) return { usec: Number(m[1]) };
  } catch {
    /* cgroup v1 below */
  }
  try {
    return { usec: Number(fs.readFileSync('/sys/fs/cgroup/cpuacct/cpuacct.usage', 'utf8').trim()) / 1000 };
  } catch (e) {
    return { usec: null, reason: `no readable cgroup CPU accounting: ${message(e)}` };
  }
}

const DEFAULT_PROBES = { cpus: () => os.cpus(), cpuUsage: (prev) => process.cpuUsage(prev), processNames, cgroupUsageUsec, sleep: sleepSync, now: () => Date.now() };

/** Calls `fn`; on a throw records `reasons[field]` and returns null. */
function probe(reasons, field, fn) {
  try {
    return fn();
  } catch (e) {
    reasons[field] = message(e);
    return null;
  }
}

function busyPct(probes) {
  const a = cpuTimes(probes.cpus());
  probes.sleep(BUSY_SAMPLE_MS);
  const b = cpuTimes(probes.cpus());
  const total = b.busy - a.busy + (b.idle - a.idle);
  if (total <= 0) throw new Error('no CPU time elapsed over the sample');
  return Math.round((1000 * (b.busy - a.busy)) / total) / 10;
}

/** Other runs with a live marker in `markerDir`; a marker whose pid is gone is a crashed run's, removed and not counted. */
function otherRuns(markerDir, ownFile) {
  let names;
  try {
    names = fs.readdirSync(markerDir);
  } catch (e) {
    if (e.code === 'ENOENT') return 0;
    throw e;
  }
  let n = 0;
  for (const name of names) {
    const file = path.join(markerDir, name);
    if (file === ownFile || !name.endsWith('.json')) continue;
    let pid;
    try {
      pid = JSON.parse(fs.readFileSync(file, 'utf8')).pid;
    } catch {
      continue; // being written, or torn: not counted either way
    }
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      alive = e.code === 'EPERM';
    }
    if (alive) n++;
    else fs.rmSync(file, { force: true });
  }
  return n;
}

function processCounts(probes, reasons) {
  const names = probe(reasons, 'claudeProcs', () => probes.processNames());
  if (names === null) {
    reasons.codeProcs = reasons.claudeProcs;
    return { claudeProcs: null, codeProcs: null };
  }
  return {
    claudeProcs: names.filter((n) => /^claude(\.exe)?$/i.test(n)).length,
    codeProcs: names.filter((n) => /^code(\.exe)?$/i.test(n)).length,
  };
}

/**
 * Starts measuring a run: tree identity, CPU counters, a start-of-run load sample, and an in-progress
 * marker in `markerDir` (beside runs.jsonl) so concurrent runs can count each other. Never throws.
 */
function startRun({ markerDir, cwd = process.cwd(), tier, probes: over } = {}) {
  const probes = { ...DEFAULT_PROBES, ...over };
  const reasons = {};
  const tree = treeId(cwd);
  let markerFile = null;
  if (markerDir) {
    try {
      fs.mkdirSync(markerDir, { recursive: true });
      markerFile = path.join(markerDir, `${process.pid}-${probes.now()}-${crypto.randomBytes(3).toString('hex')}.json`);
      fs.writeFileSync(markerFile, JSON.stringify({ pid: process.pid, tier, at: new Date(probes.now()).toISOString() }));
    } catch (e) {
      reasons.otherRunsStart = `could not write the in-progress marker: ${message(e)}`;
      markerFile = null;
    }
  } else {
    reasons.otherRunsStart = 'no marker directory given';
  }
  const start = {
    at: probes.now(),
    cpus: probe(reasons, 'machineBusyS', () => probes.cpus()),
    cpuUsage: probe(reasons, 'runnerS', () => probes.cpuUsage()),
    cgroup: probe(reasons, 'treeS', () => probes.cgroupUsageUsec()),
    busyPct: probe(reasons, 'busyPctStart', () => busyPct(probes)),
    otherRuns: markerFile ? probe(reasons, 'otherRunsStart', () => otherRuns(markerDir, markerFile)) : null,
    ...processCounts(probes, reasons),
  };
  return { probes, reasons, tree, markerDir, markerFile, start };
}

/**
 * Ends a run started by `startRun`: `{ treeId, load, cpu }` for the run line. With no handle (a runner
 * that never called startRun), only the end-of-run sample is taken and the run-spanning fields are null
 * with that reason. Removes the marker. Never throws.
 */
function finishRun(handle, { cwd = process.cwd(), markerDir, probes: over } = {}) {
  const h = handle || { probes: { ...DEFAULT_PROBES, ...over }, reasons: {}, tree: treeId(cwd), markerDir, markerFile: null, start: null };
  const { probes, start } = h;
  const reasons = { ...h.reasons };
  const unstarted = 'the runner did not measure the start of the run';
  if (!start) for (const f of ['machineBusyS', 'runnerS', 'treeS', 'busyPctStart', 'otherRunsStart']) reasons[f] = unstarted;

  const cpusEnd = probe(reasons, 'machineBusyS', () => probes.cpus());
  let machineBusyS = null;
  if (start && start.cpus && cpusEnd) machineBusyS = Math.round(cpuTimes(cpusEnd).busy - cpuTimes(start.cpus).busy) / 1000;
  let runnerS = null;
  if (start && start.cpuUsage) {
    const u = probe(reasons, 'runnerS', () => probes.cpuUsage(start.cpuUsage));
    if (u) runnerS = Math.round((u.user + u.system) / 1000) / 1000;
  }
  let treeS = null;
  if (start && start.cgroup) {
    if (start.cgroup.usec === null) reasons.treeS = start.cgroup.reason;
    else {
      const end = probe(reasons, 'treeS', () => probes.cgroupUsageUsec());
      if (end && end.usec !== null) treeS = Math.round((end.usec - start.cgroup.usec) / 1000) / 1000;
      else if (end) reasons.treeS = end.reason;
    }
  }

  let otherRunsEnd = null;
  const dir = h.markerDir || markerDir;
  if (dir) otherRunsEnd = probe(reasons, 'otherRunsEnd', () => otherRuns(dir, h.markerFile));
  else reasons.otherRunsEnd = 'no marker directory given';
  if (h.markerFile) {
    try {
      fs.rmSync(h.markerFile, { force: true });
    } catch {
      /* a stale marker is removed by the next run that finds its pid gone */
    }
  }
  const endCounts = start ? null : processCounts(probes, reasons);

  const pick = (fields) => {
    const out = {};
    for (const f of fields) if (reasons[f] !== undefined) out[f] = reasons[f];
    return out;
  };
  const load = {
    cpuCount: probe(reasons, 'cpuCount', () => probes.cpus().length),
    busyPctStart: start ? start.busyPct : null,
    busyPctEnd: probe(reasons, 'busyPctEnd', () => busyPct(probes)),
    otherRunsStart: start ? start.otherRuns : null,
    otherRunsEnd,
    claudeProcs: start ? start.claudeProcs : endCounts.claudeProcs,
    codeProcs: start ? start.codeProcs : endCounts.codeProcs,
  };
  load.reasons = pick(Object.keys(load).filter((k) => load[k] === null));
  const cpu = { machineBusyS, runnerS, treeS };
  cpu.reasons = pick(Object.keys(cpu).filter((k) => cpu[k] === null));
  return { treeId: h.tree.treeId, ...(h.tree.treeId === null ? { treeIdReason: h.tree.reason } : {}), load, cpu };
}

module.exports = { treeId, startRun, finishRun, cpuTimes };
