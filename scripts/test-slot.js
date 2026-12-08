#!/usr/bin/env node
'use strict';
/**
 * Machine-wide test slots (bw-jbnb.7). Each `npm test` launches a full VS Code test instance and each
 * `npm run test:integration` a pool of mocha workers; several sessions running them at once were the likeliest
 * memory spike on 2026-10-20. A run takes one of the machine's slots (`~/.beadweaver/machine.json` `testSlots`,
 * default 2) before it starts and waits while none is free for it.
 *
 * Shared by every project on the machine (bw-unfy.6): slots are lock files in `~/.beadweaver/test-slots/slot-<n>.lock`,
 * each naming its project (the main checkout's directory name, so every worktree of a clone is one project). A
 * project's `testSlotLimit` (`~/.beadweaver/projects/<key>/settings.json`, default 2) is a ceiling, not a reservation, and is
 * capped at the machine total. A run starts only when its project holds fewer than its limit and a slot is free; a
 * freed slot goes to the waiting project holding the fewest slots, a tie to the longest waiter. A lock holds
 * `{ pid, token, at, cwd, class, project }`; one whose pid is gone is reclaimed, so a killed run never holds a slot
 * for good. Waiters queue as `wait-<ms>-<pid>.json` files; position is the waiter's rank among live ones, oldest first.
 *
 * Waiting prints `waiting for a test slot (position k)` at once and every REPORT_MS (under 30 s), so a caller
 * watching output sees progress rather than a hang. A wait that may outlast a tool's own timeout belongs in the
 * background (docs/testing.md "Test slots").
 *
 *   node scripts/test-slot.js <command> [args...]   runs a command while holding a slot
 *
 * BW_TEST_SLOT_DIR overrides the directory (tests, never the real one); BW_TEST_SLOT_PROJECT the project name;
 * BW_TEST_SLOT_POLL_MS the poll interval; BEADWEAVER_HOME the home that holds machine.json and projects/.
 * A holder passes its slot down with BW_TEST_SLOT_HELD=<its token> (`slot.env`, bw-unfy.8): a run started with it,
 * while a live lock carries that token, takes no second slot and releases nothing.
 * (src/settings/machineSettings.ts and projectSettings.ts read the same files for the extension.)
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');
// The one function that names a project's settings folder (bw-egej.5); a slot's project is its key.
const { projectKey, projectSettingsFile } = require('../kit/hooks/lib/project-key.js');
const osLock = require('./os-lock.js');

const DEFAULT_SLOTS = 2;
const REPORT_MS = 20_000;
const POLL_MS = 1_000;
/** Printed once, only after at least one `waiting for a test slot` line, when the wait ends (src/dispatch/verify.ts reads it). */
const GOT_SLOT_MESSAGE = 'got a test slot';
// A lock or wait file that cannot be parsed is mid-write; past this age it is a leftover instead.
const UNREADABLE_GRACE_MS = 60_000;
/** Contention log beside the locks (bw-unfy.5): a `grant` line per run, a `release` line when it lets go. scripts/metrics/slots.js reads it. */
const WAITS_LOG = 'waits.jsonl';

function beadweaverHome(env = process.env) {
  return env.BEADWEAVER_HOME ? env.BEADWEAVER_HOME : path.join(os.homedir(), '.beadweaver');
}

function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const positiveInt = (v, fallback) => (Number.isInteger(v) && v >= 1 ? v : fallback);

/** The machine's slot total: machine.json `testSlots`, default 2. */
function slotCount(env = process.env) {
  return positiveInt(readJson(path.join(beadweaverHome(env), 'machine.json')).testSlots, DEFAULT_SLOTS);
}

/** A project's ceiling: its `testSlotLimit` (default 2), never above the machine total. */
function projectSlotLimit(env = process.env, project) {
  const own = positiveInt(readJson(projectSettingsFile(beadweaverHome(env), project)).testSlotLimit, DEFAULT_SLOTS);
  return Math.min(own, slotCount(env));
}

/** The project a run belongs to: the main checkout's directory name, the same from any of its worktrees. */
function projectOf({ env = process.env, cwd = process.cwd() } = {}) {
  if (env.BW_TEST_SLOT_PROJECT) return env.BW_TEST_SLOT_PROJECT;
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return projectKey(path.dirname(common));
  } catch {
    return projectKey(cwd);
  }
}

function slotDir({ env = process.env } = {}) {
  return env.BW_TEST_SLOT_DIR ? env.BW_TEST_SLOT_DIR : path.join(beadweaverHome(env), 'test-slots');
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function readEntry(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** True when `file` belongs to nobody any more: its pid is gone, or it never became readable. */
function isStale(file) {
  const entry = readEntry(file);
  if (entry && typeof entry.pid === 'number') return !isAlive(entry.pid);
  try {
    return Date.now() - fs.statSync(file).mtimeMs > UNREADABLE_GRACE_MS;
  } catch {
    return false;
  }
}

// On Windows a file that another process is reading or deleting at this moment answers EPERM/EBUSY/EACCES instead of
// EEXIST; all of them mean "not yours right now", never a failure of the run (bw-qtcj).
const OCCUPIED = new Set(['EEXIST', 'EPERM', 'EBUSY', 'EACCES']);

function createExclusive(file, body) {
  try {
    fs.writeFileSync(file, body, { flag: 'wx' });
    return true;
  } catch (e) {
    if (OCCUPIED.has(e.code)) return false;
    throw e;
  }
}

function removeIfStale(file) {
  const before = fs.existsSync(file) && fs.readFileSync(file, 'utf8');
  if (!isStale(file)) return;
  // Re-read just before removing, so a reclaimer that won the race a moment ago is not unlinked in turn.
  try {
    if (fs.readFileSync(file, 'utf8') === before) fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
}

/**
 * Slot n is the OS lock `test-slot-<n>` (scripts/os-lock.js, bw-qtcj): the OS frees it the moment its holder exits, however
 * it exits, so no pid is judged. A directory other than the real one (tests) gets its own lock names, so two test dirs
 * never contend. `slot-<n>.lock` stays as a display copy (the Background runs pane and metrics read it) and as the way an
 * older Beadweaver, which still excludes by that file, sees this holder: a live old-style file counts as held.
 */
function lockName(dir, i) {
  const real = path.join(os.homedir(), '.beadweaver', 'test-slots');
  if (path.resolve(dir) === path.resolve(real)) return `test-slot-${i}`;
  return `test-slot-${crypto.createHash('sha1').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 10)}-${i}`;
}

function slotFile(dir, i) {
  return path.join(dir, `slot-${i}.lock`);
}

/** The display copy of a slot, when its holder is alive: the old-style lock file, or this code's own copy. */
function liveFileEntry(dir, i) {
  const e = readEntry(slotFile(dir, i));
  return e && typeof e.pid === 'number' && isAlive(e.pid) ? e : undefined;
}

/**
 * Takes the first free slot: its OS lock, then the display file. A live file already there is an old-style holder, so the
 * OS lock is given back and the slot counts as held; a dead one is reclaimed. Resolves `{ file, slot }` or undefined.
 */
async function tryTake(dir, slots, body) {
  for (let i = 0; i < slots; i++) {
    const got = await osLock.take(lockName(dir, i), JSON.parse(body));
    if (!got.held) continue;
    const file = slotFile(dir, i);
    let wrote = createExclusive(file, body);
    if (!wrote && !liveFileEntry(dir, i)) {
      removeIfStale(file);
      wrote = createExclusive(file, body);
    }
    if (wrote) return { file, slot: got };
    await got.release();
  }
  return undefined;
}

/**
 * Who holds slot `i`: its OS lock's record; when the holder is busy and does not answer (bw-dsrq, e.g. blocked in
 * spawnSync), the display file it wrote; else a live old-style file. A dead holder holds nothing (bw-zphx).
 */
async function slotRecord(dir, i) {
  const got = await osLock.holder(lockName(dir, i));
  if (got && !got.silent) return got;
  return liveFileEntry(dir, i);
}

async function holderEntries(dir, slots) {
  const entries = [];
  for (let i = 0; i < slots; i++) {
    const e = await slotRecord(dir, i);
    if (e && typeof e.pid === 'number') entries.push(e);
  }
  return entries;
}

/**
 * The one query for who holds a slot right now (bw-skzw): each held slot's record, asked of its lock, never read from a
 * `slot-<n>.lock` file alone, so a killed run's leftover file is not a holder. Async: it talks to the holders, so a
 * caller on the extension host's UI thread (bw-szyr.4) awaits it. `dir` defaults to the machine's slot directory.
 */
function heldSlots({ env = process.env, dir } = {}) {
  return holderEntries(dir ?? slotDir({ env }), slotCount(env));
}

/**
 * Who a run is, inferred from the caller (bw-unfy.5): the dispatcher and merge queue tag the runs they start with
 * BW_RUN_SOURCE / BW_RUN_SCOPE (src/dispatch/verifyWorkspace.ts runLogEnv); a run with neither is a session's own.
 * BW_TEST_SLOT_CLASS overrides.
 */
function runClass(env = process.env) {
  if (env.BW_TEST_SLOT_CLASS) return env.BW_TEST_SLOT_CLASS;
  if (env.BW_RUN_SCOPE === 'shadow') return 'shadow';
  return env.BW_RUN_SOURCE || 'session';
}

/** Appends one JSON line to the contention log; measuring must never stop a run, so a failed write is dropped. */
function logRecord(dir, record) {
  try {
    fs.appendFileSync(path.join(dir, WAITS_LOG), JSON.stringify(record) + '\n');
  } catch {
    /* measurement only */
  }
}

/**
 * The three slot classes (bw-unfy.7): `sessions` = session runs and verify; `merging` = the merge queue's rerun/batch
 * (and the main baseline it re-checks); `background` = shadow, interval and full-pass (`pass`, bw-hmmn) runs. An unknown
 * class is a session's.
 */
function classGroup(cls) {
  if (cls === 'queue' || cls === 'baseline') return 'merging';
  if (cls === 'shadow' || cls === 'interval' || cls === 'pass') return 'background';
  return 'sessions';
}

/** How long the favoured class may hold a slot back from the other, per `testPriority` (placeholders until bw-unfy.5's data sets them). */
const PRIORITY_BOUND_MS = { sessions: 15 * 60_000, merging: 5 * 60_000 };
const PRIORITIES = ['sessions', 'balanced', 'merging'];

/**
 * A project's `testPriority` (projects/<name>.json): sessions, balanced or merging. Merging is the default (bw-hmmn, the
 * user's call 2026-12-05): a merge's verification first, then a session's, then background runs.
 */
function projectPriority(env = process.env, project) {
  const v = readJson(projectSettingsFile(beadweaverHome(env), project)).testPriority;
  return PRIORITIES.includes(v) ? v : 'merging';
}

/** Live wait entries, oldest first, as { name, project, group, since }; dead waiters' files are removed on the way. */
function liveWaiters(dir, mine) {
  const out = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.startsWith('wait-')).sort()) {
    const file = path.join(dir, name);
    if (name !== mine) {
      removeIfStale(file);
      if (!fs.existsSync(file)) continue;
    }
    const e = readEntry(file);
    const since = Date.parse(e?.at);
    out.push({ name, project: e?.project, group: classGroup(e?.class), since: Number.isNaN(since) ? 0 : since });
  }
  return out;
}

/**
 * The waiter that may take the next free slot. Background waiters are out while any other waiter is queued anywhere on
 * the machine. Of the rest, those whose project holds fewer than its limit compete: the project holding the fewest slots
 * first; within it (and on a tie) by tier -- under "sessions"/"merging" the favoured class first, unless the other class
 * has waited past PRIORITY_BOUND_MS, which then goes first -- and last by the longest waiter. `undefined` when none may.
 */
function nextWaiter(waiters, held, limitOf, { priorityOf = () => 'merging', now = Date.now() } = {}) {
  const heldBy = (p) => held.filter((e) => e.project === p).length;
  const othersWaiting = waiters.some((w) => w.group !== 'background');
  const tier = (w) => {
    const priority = priorityOf(w.project);
    if (priority === 'balanced' || w.group === 'background') return 0;
    if (w.group === priority) return 1;
    return now - w.since > PRIORITY_BOUND_MS[priority] ? 0 : 2;
  };
  const before = (a, b) => heldBy(a.project) - heldBy(b.project) || tier(a) - tier(b) || a.since - b.since;
  let best;
  for (const w of waiters) {
    if (w.group === 'background' && othersWaiting) continue;
    if (heldBy(w.project) >= limitOf(w.project)) continue;
    if (!best || before(w, best) < 0) best = w;
  }
  return best;
}

/** 1-based rank of `mine` among the live wait files, oldest first; dead waiters' files are removed on the way. */
function position(dir, mine) {
  const waiters = fs.readdirSync(dir).filter((n) => n.startsWith('wait-')).sort();
  let k = 0;
  for (const name of waiters) {
    const file = path.join(dir, name);
    if (name !== mine) {
      removeIfStale(file);
      if (!fs.existsSync(file)) continue;
    }
    k++;
    if (name === mine) return k;
  }
  return k + 1;
}

function removeQuietly(file) {
  try {
    fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
}

/**
 * Waits for a free slot and takes it. Resolves `{ file, release }`; release() is idempotent, and the slot is
 * also released on process exit. A process killed outright leaves its lock behind, which the next run reclaims.
 */
async function acquire({ env = process.env, cwd = process.cwd(), project: project_, log = console.log, pollMs, reportMs = REPORT_MS, command } = {}) {
  const dir = slotDir({ env, cwd });
  const slots = slotCount(env);
  const project = project_ ?? projectOf({ env, cwd });
  const limit = projectSlotLimit(env, project);
  const poll = pollMs ?? (Number(env.BW_TEST_SLOT_POLL_MS) || POLL_MS);
  fs.mkdirSync(dir, { recursive: true });
  const inherited = await inheritedSlot(dir, slots, env);
  if (inherited) return inherited;
  const token = crypto.randomUUID();
  const cls = runClass(env);
  const startedAt = Date.now();
  // beads / command (bw-caxn): what the Background runs pane shows for a lock or wait file; display only.
  const beads = (env.BW_RUN_BEADS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const body = JSON.stringify({ pid: process.pid, token, at: new Date(startedAt).toISOString(), cwd, class: cls, project, ...(beads.length ? { beads } : {}), ...(command ? { command } : {}) });
  const behind = [];
  const waitName = `wait-${String(Date.now()).padStart(15, '0')}-${process.pid}-${token.slice(0, 8)}.json`;
  const waitFile = path.join(dir, waitName);
  fs.writeFileSync(waitFile, body);
  const dropWait = () => removeQuietly(waitFile);
  process.on('exit', dropWait);
  let lastReport = 0;
  try {
    for (;;) {
      const k = position(dir, waitName);
      const turn = nextWaiter(liveWaiters(dir, waitName), await holderEntries(dir, slots), (p) => (p === project ? limit : projectSlotLimit(env, p)), { priorityOf: (p) => projectPriority(env, p) });
      if (turn?.name === waitName) {
        const taken = await tryTake(dir, slots, body);
        if (taken) {
          // bw-cbqz.3: a caller reading this run's output (the merge queue's verify) tells "never got a slot" from
          // "got one, then the tests failed" by whether a wait message is followed by this one.
          if (lastReport !== 0) log(GOT_SLOT_MESSAGE);
          const grantedAt = Date.now();
          // Others still queued behind this run at grant: our own wait file is still there, so it is not counted.
          const depth = fs.readdirSync(dir).filter((n) => n.startsWith('wait-') && n !== waitName).length;
          logRecord(dir, { kind: 'grant', token, project, at: new Date(grantedAt).toISOString(), pid: process.pid, class: cls, slots, waitMs: grantedAt - startedAt, depth, behind });
          return held(taken, token, dir, cls, grantedAt);
        }
      }
      const current = await holderEntries(dir, slots);
      for (const e of current) {
        const c = e.class || 'session';
        if (e.token !== token && !behind.includes(c)) behind.push(c);
      }
      if (Date.now() - lastReport >= reportMs) {
        lastReport = Date.now();
        log(`waiting for a test slot (position ${k}) -- ${slots} slot(s) on this machine, ${limit} for ${project}, held by pid ${current.map((e) => e.pid).join(', ') || '?'}; machine.json testSlots and the project's testSlotLimit set them`);
      }
      await new Promise((r) => setTimeout(r, poll));
    }
  } finally {
    dropWait();
    process.removeListener('exit', dropWait);
  }
}

/**
 * A slot passed down by its holder (bw-unfy.8): the merge queue takes one, then starts gate commands that would each
 * queue for a second. `BW_TEST_SLOT_HELD` names the holder's token; it is honoured only while a live lock carries it.
 */
async function inheritedSlot(dir, slots, env) {
  const token = env.BW_TEST_SLOT_HELD;
  if (!token) return undefined;
  for (let i = 0; i < slots; i++) {
    const e = await slotRecord(dir, i);
    if (e && e.token === token && typeof e.pid === 'number') return { file: slotFile(dir, i), token, env: { BW_TEST_SLOT_HELD: token }, inherited: true, release() {} };
  }
  return undefined;
}

function held({ file, slot }, token, dir, cls, grantedAt) {
  let released;
  // Synchronous on exit: the display file goes first, then the OS lock (which the OS frees anyway when the process ends).
  // File before lock, so a run that takes the freed lock never finds this run's file and mistakes it for an old holder.
  const release = () => {
    if (released) return released;
    process.removeListener('exit', release);
    logRecord(dir, { kind: 'release', token, at: new Date().toISOString(), class: cls, heldMs: Date.now() - grantedAt });
    if (readEntry(file)?.token === token) removeQuietly(file);
    released = slot.release();
    return released;
  };
  process.on('exit', release);
  return { file, token, env: { BW_TEST_SLOT_HELD: token }, release };
}

async function main(argv) {
  if (argv.length === 0) {
    console.error('usage: node scripts/test-slot.js <command> [args...]');
    return 2;
  }
  const slot = await acquire({ command: argv.join(' ') });
  try {
    const r = spawnSync(argv[0], argv.slice(1), { stdio: 'inherit', shell: process.platform === 'win32' });
    return r.status === null ? 1 : r.status;
  } finally {
    slot.release();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { acquire, heldSlots, slotCount, projectSlotLimit, projectOf, nextWaiter, slotDir, runClass, classGroup, projectPriority, PRIORITY_BOUND_MS, REPORT_MS, GOT_SLOT_MESSAGE, WAITS_LOG };
