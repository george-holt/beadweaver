#!/usr/bin/env node
'use strict';
/**
 * Machine-wide test slots (bw-jbnb.7). Each `npm test` launches a full VS Code test instance and each
 * `npm run test:integration` a pool of mocha workers; several sessions running them at once were the likeliest
 * memory spike on 2026-10-20. A run takes one of BW_TEST_SLOTS (default 2) slots before it starts and waits,
 * first in, first served, while all are held.
 *
 * Slots are lock files in the git common dir (`<common>/bw-test-slots/slot-<n>.lock`), so every worktree of a
 * clone shares them. A lock holds `{ pid, token, at, cwd }`; one whose pid is gone is reclaimed, so a killed run
 * never holds a slot for good. Waiters queue as `wait-<ms>-<pid>.json` files; position is the waiter's rank among
 * live ones.
 *
 * Waiting prints `waiting for a test slot (position k)` at once and every REPORT_MS (under 30 s), so a caller
 * watching output sees progress rather than a hang. A wait that may outlast a tool's own timeout belongs in the
 * background (docs/testing.md "Test slots").
 *
 *   node scripts/test-slot.js <command> [args...]   runs a command while holding a slot
 *
 * BW_TEST_SLOT_DIR overrides the directory (tests); BW_TEST_SLOT_POLL_MS the poll interval.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const DEFAULT_SLOTS = 2;
const REPORT_MS = 20_000;
const POLL_MS = 1_000;
/** Printed once, only after at least one `waiting for a test slot` line, when the wait ends (src/dispatch/verify.ts reads it). */
const GOT_SLOT_MESSAGE = 'got a test slot';
// A lock or wait file that cannot be parsed is mid-write; past this age it is a leftover instead.
const UNREADABLE_GRACE_MS = 60_000;
/** Contention log beside the locks (bw-unfy.5): a `grant` line per run, a `release` line when it lets go. scripts/metrics/slots.js reads it. */
const WAITS_LOG = 'waits.jsonl';

function slotCount(env = process.env) {
  const n = Number(env.BW_TEST_SLOTS);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_SLOTS;
}

function slotDir({ env = process.env, cwd = process.cwd() } = {}) {
  if (env.BW_TEST_SLOT_DIR) return env.BW_TEST_SLOT_DIR;
  const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  return path.join(path.resolve(cwd, common), 'bw-test-slots');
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

function createExclusive(file, body) {
  try {
    fs.writeFileSync(file, body, { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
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

function tryTake(dir, slots, body) {
  for (let i = 0; i < slots; i++) {
    const file = path.join(dir, `slot-${i}.lock`);
    if (createExclusive(file, body)) return file;
    removeIfStale(file);
    if (createExclusive(file, body)) return file;
  }
  return undefined;
}

function holderEntries(dir, slots) {
  const entries = [];
  for (let i = 0; i < slots; i++) {
    const e = readEntry(path.join(dir, `slot-${i}.lock`));
    if (e && typeof e.pid === 'number') entries.push(e);
  }
  return entries;
}

function holders(dir, slots) {
  return holderEntries(dir, slots).map((e) => e.pid);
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
async function acquire({ env = process.env, cwd = process.cwd(), log = console.log, pollMs, reportMs = REPORT_MS } = {}) {
  const dir = slotDir({ env, cwd });
  const slots = slotCount(env);
  const poll = pollMs ?? (Number(env.BW_TEST_SLOT_POLL_MS) || POLL_MS);
  fs.mkdirSync(dir, { recursive: true });
  const token = crypto.randomUUID();
  const cls = runClass(env);
  const startedAt = Date.now();
  const body = JSON.stringify({ pid: process.pid, token, at: new Date(startedAt).toISOString(), cwd, class: cls });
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
      if (k === 1) {
        const file = tryTake(dir, slots, body);
        if (file) {
          // bw-cbqz.3: a caller reading this run's output (the merge queue's verify) tells "never got a slot" from
          // "got one, then the tests failed" by whether a wait message is followed by this one.
          if (lastReport !== 0) log(GOT_SLOT_MESSAGE);
          const grantedAt = Date.now();
          // Others still queued behind this run at grant: our own wait file is still there, so it is not counted.
          const depth = fs.readdirSync(dir).filter((n) => n.startsWith('wait-') && n !== waitName).length;
          logRecord(dir, { kind: 'grant', token, at: new Date(grantedAt).toISOString(), pid: process.pid, class: cls, slots, waitMs: grantedAt - startedAt, depth, behind });
          return held(file, token, dir, cls, grantedAt);
        }
      }
      for (const e of holderEntries(dir, slots)) {
        const c = e.class || 'session';
        if (e.token !== token && !behind.includes(c)) behind.push(c);
      }
      if (Date.now() - lastReport >= reportMs) {
        lastReport = Date.now();
        log(`waiting for a test slot (position ${k}) -- ${slots} slot(s), held by pid ${holders(dir, slots).join(', ') || '?'}; BW_TEST_SLOTS sets the count`);
      }
      await new Promise((r) => setTimeout(r, poll));
    }
  } finally {
    dropWait();
    process.removeListener('exit', dropWait);
  }
}

function held(file, token, dir, cls, grantedAt) {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.removeListener('exit', release);
    logRecord(dir, { kind: 'release', token, at: new Date().toISOString(), class: cls, heldMs: Date.now() - grantedAt });
    // Only our own lock: if it was reclaimed from under us (pid reuse aside, it should not be), leave the new one.
    if (readEntry(file)?.token === token) removeQuietly(file);
  };
  process.on('exit', release);
  return { file, release };
}

async function main(argv) {
  if (argv.length === 0) {
    console.error('usage: node scripts/test-slot.js <command> [args...]');
    return 2;
  }
  const slot = await acquire();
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

module.exports = { acquire, slotCount, slotDir, runClass, REPORT_MS, GOT_SLOT_MESSAGE, WAITS_LOG };
