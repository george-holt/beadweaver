'use strict';
/**
 * Shared JSONL test-run log (bw-auda.5): every tier/runner appends one line per run here, so
 * "where are our tests finding issues, and how much value do the integration/e2e tiers give" is
 * answerable from this file instead of being invisible in console scrollback. See docs/testing.md,
 * "The shared run log".
 *
 * Lives at the MAIN checkout's test-results/runs.jsonl, not the invoking bead worktree's own
 * (gitignored) test-results/ -- `git rev-parse --git-common-dir` resolves to the same absolute
 * path from any linked worktree, so every bead's own run lands beside main's and beside every
 * other bead's, in one file (AC2).
 *
 * bw-eawb: a line also says what was tested (treeId: HEAD plus the uncommitted diff), how much of the
 * suite (scope), whether a failure was expected (expectRed), who ran it (source, beads -- the merge
 * queue's runs), and what it cost (load, cpu; kit/scripts/run-measure.js). A runner calls
 * `beginRun()` at its start and passes the handle to `appendRun` as `measure`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, execFileSync } = require('node:child_process');
const { mainCheckoutOf } = require('../kit/hooks/lib/project-key.js');
const { loadEntries, partition } = require('./quarantine.js');
const measure = require('../kit/scripts/run-measure.js');
const { progressDirFor, beadsOf, trackMochaProgress } = require('./test-progress.js');

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

/**
 * The shared log file's absolute path, resolved from `cwd` (any worktree of this repo, or any repo at all).
 * BW_RUN_LOG_FILE overrides it -- for a meta-test that drives a runner end to end, pass cache included
 * (scripts/pass-cache.test.js), without touching the real log.
 */
function sharedLogFile(cwd = process.cwd()) {
  if (process.env.BW_RUN_LOG_FILE) return path.resolve(process.env.BW_RUN_LOG_FILE);
  // The extension host asks on every store refresh (live test progress), so no git process (bw-btnm, bw-ntkg): the main
  // checkout is found by reading the `.git` files. macOS: by its real path, as git names it (/private/var/...).
  let repoRoot = mainCheckoutOf(cwd) ?? path.resolve(cwd);
  if (process.platform === 'darwin') {
    try {
      repoRoot = fs.realpathSync.native(repoRoot);
    } catch {
      /* not on disk: the path as found */
    }
  }
  return path.join(repoRoot, 'test-results', 'runs.jsonl');
}

/** bw-szyr.4: the live log is rotated once it reaches this size, so a reader never meets a 50 MB file. `BW_RUN_LOG_MAX_BYTES` overrides it. */
const DEFAULT_MAX_LOG_BYTES = 8 * 1024 * 1024;

/** A rotated log's file name: `runs-YYYY-MM-DD.jsonl`, or `runs-YYYY-MM-DD-N.jsonl` for a second rotation the same day. */
const ROTATED_LOG_NAME = /^runs-\d{4}-\d{2}-\d{2}(?:-\d+)?\.jsonl$/;

/** Whether a file name in the log's directory is one of its rotated, dated files (src/dispatch/testRuns.ts reads them too). */
function isRotatedLogName(name) {
  return ROTATED_LOG_NAME.test(name);
}

/**
 * bw-szyr.4: moves the log at `file` to a dated file beside it once it is `maxBytes` or more, so the next append
 * starts a fresh small `runs.jsonl` and the older runs stay readable in `runs-YYYY-MM-DD[-N].jsonl`. Returns the
 * dated file's path, or undefined when nothing was rotated (small, missing, or another runner rotated it first).
 */
function rotateLogIfLarge(file, maxBytes = Number(process.env.BW_RUN_LOG_MAX_BYTES) || DEFAULT_MAX_LOG_BYTES) {
  try {
    if (fs.statSync(file).size < maxBytes) return undefined;
    const dir = path.dirname(file);
    const day = new Date().toISOString().slice(0, 10);
    for (let n = 0; ; n++) {
      const target = path.join(dir, n === 0 ? `runs-${day}.jsonl` : `runs-${day}-${n}.jsonl`);
      if (fs.existsSync(target)) continue;
      fs.renameSync(file, target);
      return target;
    }
  } catch {
    return undefined; // missing, or lost the race to another runner: either way the append below goes on
  }
}

/**
 * What a run's result depends on (bw-ctas), as 16 hex chars: the working tree (`treeId`: HEAD, the
 * uncommitted diff and every untracked, non-ignored file), package-lock.json's content, the node version,
 * the command and its filter. The pass cache (scripts/pass-cache.js) keys on it. `treeId` may be given when
 * the caller already took it at the start of the run. Null outside a git work tree: nothing is cached there.
 */
function inputsHash({ cwd = process.cwd(), command, filter, treeId, nodeVersion = process.version } = {}) {
  const tree = treeId === undefined ? measure.treeId(cwd).treeId : treeId;
  if (!tree) return null;
  const root = git(['rev-parse', '--show-toplevel'], cwd) || cwd;
  let lock = null;
  try {
    lock = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'package-lock.json'))).digest('hex');
  } catch {
    /* no lockfile: null is part of the key */
  }
  return crypto.createHash('sha256').update(JSON.stringify([tree, lock, nodeVersion, command ?? null, filter ?? null])).digest('hex').slice(0, 16);
}

/** Where runs in progress leave a marker, beside the log they will append to. */
function markerDirFor(logFile) {
  return path.join(path.dirname(logFile), 'in-progress');
}

/** `bead/<id>` -> `<id>`; undefined off a branch with no `bead/` prefix (main, a manual topic branch). */
function beadFromBranch(branch) {
  const m = /^bead\/(.+)$/.exec(branch || '');
  return m ? m[1] : undefined;
}

/**
 * Starts measuring a run (bw-eawb): call when the run starts, pass the result to `appendRun` as
 * `measure`. Null when logging is disabled. `probes` is for tests (kit/scripts/run-measure.js).
 */
function beginRun({ cwd = process.cwd(), logFile, tier, probes } = {}) {
  if (process.env.BW_TEST_LOG_DISABLE) return null;
  return measure.startRun({ markerDir: markerDirFor(logFile ?? sharedLogFile(cwd)), cwd, tier, probes });
}

/** Who started the run, from the env the merge queue sets on the commands it runs (src/dispatch/verifyWorkspace.ts runLogEnv). */
function runTag(env = process.env) {
  const beads = (env.BW_RUN_BEADS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    ...(env.BW_RUN_SOURCE ? { source: env.BW_RUN_SOURCE } : {}),
    ...(beads.length ? { beads } : {}),
  };
}

/**
 * Appends one JSON line recording a test run. `entry`: tier, command (the npm script a human would
 * type), passed/failed/skipped counts, failingTests (title strings, [] if none), durationMs, and
 * optionally perFile ([{file, durationMs, timedOut}]) and failures ([{test, message, stack?}] from
 * `failureDetail`, one per failing title, quarantined ones included; bw-xscq). `entry.scope` is the grep/filter and file list
 * a run was narrowed to ({grep?, files?}); the line records it as `scope: "narrowed"` plus `filter`,
 * or `scope: "full"` when absent (bw-eawb; lines before it carry the object itself as `scope`, or no
 * scope for a full run -- src/dispatch/testRuns.ts reads both); `BW_RUN_SCOPE` overrides either (bw-atnb: "shadow"). commit, branch, bead, host, the
 * timestamp, treeId, expectRed, source/beads and the load and cpu records are filled in here so every
 * call site stays short. `cwd` (whose git state to record; defaults to process.cwd()), `logFile` and
 * `probes` are overridable for scripts/test-log.test.js and for callers whose cwd is not where the
 * run's own git state lives (e.g. an extension host whose process.cwd() is not the repo).
 *
 * bw-hgax: failing titles test/quarantine.json covers (scripts/quarantine.js; `quarantine` overrides
 * the list) move out of failingTests/failed into `quarantined: [{ test, bead }]`, always present.
 * Returns the line; with BW_RUN_RESULT_FILE set it is also written there (overwriting), so a runner
 * whose tests ran in a child process (node --test, mocha) can settle its exit status from it.
 */
function appendRun(entry, { cwd = process.cwd(), logFile, quarantine, measure: handle, probes, maxLogBytes, facts } = {}) {
  let entries = quarantine;
  if (!entries) {
    try {
      entries = loadEntries();
    } catch (e) {
      // The runner's own settle() reports a malformed list and fails the run; here it only means nothing is quarantined.
      console.warn(`test-log: ${e.message}`);
      entries = [];
    }
  }
  const { failing, quarantined } = partition(entry.tier, entry.failingTests ?? [], entries);
  const file = logFile ?? sharedLogFile(cwd);
  // A meta-test's run (BW_TEST_LOG_DISABLE, below) is never logged, so it is not measured either.
  // `facts` (appendUnmeasuredRun): the caller read git itself, and nothing about a run is measured.
  const measured = process.env.BW_TEST_LOG_DISABLE || facts ? {} : measure.finishRun(handle, { cwd, markerDir: markerDirFor(file), probes });
  const branch = facts ? facts.branch : git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const narrowed = entry.scope !== undefined;
  const line = {
    at: new Date().toISOString(),
    tier: entry.tier,
    command: entry.command,
    commit: facts ? facts.commit : git(['rev-parse', 'HEAD'], cwd),
    branch,
    bead: beadFromBranch(branch),
    host: os.hostname(),
    passed: entry.passed ?? 0,
    // A count the runner tallied may exceed its titles (a node:test suite fails beside its test), so only the quarantined titles come off it.
    failed: Math.max(failing.length, (entry.failed ?? 0) - quarantined.length),
    skipped: entry.skipped ?? 0,
    failingTests: failing,
    quarantined,
    // bw-xfat: failing tests marked todo (known gaps): visible, but not failed and not in failingTests. Only present when there are any.
    ...(entry.knownGaps?.length ? { knownGaps: entry.knownGaps } : {}),
    durationMs: entry.durationMs,
    // bw-hfwc: the run failed before its tests could (an e2e run's VS Code download, package, install or launch).
    ...(entry.setupFailed ? { setupFailed: true } : {}),
    // bw-atnb: BW_RUN_SCOPE (the merge queue's shadow runs after merge, src/dispatch/shadowRuns.ts) names the scope outright.
    scope: process.env.BW_RUN_SCOPE || (narrowed ? 'narrowed' : 'full'),
    ...(narrowed ? { filter: entry.scope } : {}),
    // bw-ctas: the runner's own key when it passed one (taken at its start, the one its cache lookup used).
    inputsHash: entry.inputsHash ?? (facts ? null : inputsHash({ cwd, command: entry.command, filter: entry.scope, treeId: measured.treeId })),
    // bw-ctas: a pass-cache hit -- these tests did not run; the evidence is the cited run.
    ...(entry.cached ? { cached: entry.cached } : {}),
    ...(process.env.BW_EXPECT_RED === '1' ? { expectRed: true } : {}),
    ...runTag(),
    // bw-unfy.1: the merge queue skipped this rerun (the rebased tree is the tree verify passed); nothing ran, `rerunSkipped` says why.
    ...(entry.rerunSkipped ? { rerunSkipped: entry.rerunSkipped } : {}),
    // bw-jxjg.2: a scheduled check stopped because a bead landed; its tests did not finish, so it is neither passed nor failed.
    ...(entry.stopped ? { stopped: true } : {}),
    ...(entry.tag ?? {}),
    ...measured,
    ...(entry.perFile !== undefined ? { perFile: entry.perFile } : {}),
    ...(entry.failures !== undefined ? { failures: entry.failures } : {}),
  };
  if (process.env.BW_RUN_RESULT_FILE) {
    try {
      fs.writeFileSync(process.env.BW_RUN_RESULT_FILE, JSON.stringify(line));
    } catch (e) {
      console.warn(`test-log: could not write ${process.env.BW_RUN_RESULT_FILE}: ${e.message}`);
    }
  }
  // Set by a meta-test that spawns a runner script against a tiny synthetic fixture to test the
  // runner's OWN mechanics (scripts/run-integration.test.js, scripts/clean-install/run.test.js) --
  // that is not a real validation run of this repo's suite, so it must not pollute the shared log.
  if (process.env.BW_TEST_LOG_DISABLE) return line;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    rotateLogIfLarge(file, maxLogBytes);
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch (e) {
    // A logging failure (disk full, permissions) must never be mistaken for the test run's own
    // result, nor mask it by throwing from a caller's `finally`: warn and move on.
    console.warn(`test-log: could not append to ${file}: ${e.message}`);
  }
  return line;
}

/**
 * `appendRun` for the extension host (bw-ntkg), which logs only runs that did not happen or were stopped: git is read
 * without blocking the thread, and the tree, load and cpu records are left out (measuring them runs git and the process
 * list on the calling thread, and there is no run of this line's to measure).
 */
async function appendUnmeasuredRun(entry, opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  const read = (args) =>
    new Promise((resolve) => {
      try {
        execFile('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000 }, (err, stdout) => resolve(err ? undefined : String(stdout).trim()));
      } catch {
        resolve(undefined);
      }
    });
  const [branch, commit] = await Promise.all([read(['rev-parse', '--abbrev-ref', 'HEAD']), read(['rev-parse', 'HEAD'])]);
  return appendRun(entry, { ...opts, facts: { branch, commit } });
}

/** Per-file durations in the shape kit/test/run-all.js writes: [{file, durationMs, timedOut}], in first-seen order. */
function perFileTally(root = process.cwd()) {
  const files = new Map();
  return {
    add(file, durationMs, timedOut = false) {
      const key = file ? path.relative(root, file).split(path.sep).join('/') : '(no file)';
      const f = files.get(key) || { file: key, durationMs: 0, timedOut: false };
      f.durationMs += Math.round(durationMs || 0);
      f.timedOut = f.timedOut || timedOut;
      files.set(key, f);
    },
    list() {
      return [...files.values()];
    },
  };
}

/** bw-xscq: a failure's message plus stack stays within this many characters, so a run line stays small. */
const FAILURE_DETAIL_MAX = 2048;
/** ...and keeps at most this many stack frames: where it was thrown, not the whole runner beneath it. */
const STACK_FRAMES = 10;

function clip(text, max) {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * One failure's record for a run line (bw-xscq): `{ test, message, stack? }`. `stack` is the first
 * STACK_FRAMES `at ...` lines of `err.stack` -- its leading `Name: message` line(s) would only repeat
 * `message` -- and absent when the thrown value has no stack (a thrown string). The message takes up
 * to half of FAILURE_DETAIL_MAX, the stack the rest.
 */
function failureDetail(test, err) {
  const raw = err !== null && typeof err === 'object' && 'message' in err ? err.message : err;
  const message = clip(raw === undefined || raw === null ? '' : String(raw), FAILURE_DETAIL_MAX / 2);
  const frames = typeof err?.stack === 'string' ? err.stack.split('\n').filter((l) => /^\s+at /.test(l)).slice(0, STACK_FRAMES) : [];
  const out = frames.length ? { test, message, stack: clip(frames.join('\n'), FAILURE_DETAIL_MAX - message.length) } : { test, message };
  // bw-hxaa: node's AssertionError and mocha's carry `expected` and `actual`; Test Results shows them as a diff. Each is clipped like the message.
  if (err !== null && typeof err === 'object' && err.expected !== undefined && err.actual !== undefined) {
    out.expected = clip(valueText(err.expected), FAILURE_DETAIL_MAX / 4);
    out.actual = clip(valueText(err.actual), FAILURE_DETAIL_MAX / 4);
  }
  return out;
}

/** An assertion's expected or actual value as text: a string as it is, anything else as JSON (else String()). */
function valueText(v) {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2) ?? String(v);
  } catch {
    return String(v);
  }
}

/** Whether a mocha failure was its own timeout ("Timeout of Nms exceeded"), not an assertion. */
function isMochaTimeout(err) {
  return !!err && (err.code === 'ERR_MOCHA_TIMEOUT' || /^Timeout of \d+ms exceeded/.test(String(err.message)));
}

/**
 * Counts a mocha runner's results for a run line: passed/failed/skipped, failing titles, and per-file
 * durations (the sum of the file's test durations -- under `--parallel` mocha replays a file's events
 * only after the file finished, so suite timestamps would not measure it). Used by both mocha tiers
 * (scripts/mocha-run-log-reporter.js, src/test/suite/index.ts).
 */
function trackMochaRun(runner, root, opts = {}) {
  // bw-awcj: live progress for the cockpit (scripts/test-progress.js). `opts.progress` is for tests; otherwise the
  // run's beads come from BW_RUN_BEADS or the branch, and nothing is written for a run that has none.
  if (!process.env.BW_TEST_LOG_DISABLE) {
    try {
      const cwd = root ?? process.cwd();
      const progress = opts.progress ?? {
        dir: progressDirFor(sharedLogFile(cwd)),
        beads: beadsOf(process.env, beadFromBranch(git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd))),
        tier: process.env.BW_RUN_LOG_TIER,
      };
      if (progress.beads.length) trackMochaProgress(runner, progress);
    } catch {
      /* progress is display only: never fail a run over it */
    }
  }
  const tally = perFileTally(root);
  const counts = { passed: 0, failed: 0, skipped: 0 };
  const failingTests = [];
  const failures = [];
  runner.on('pass', (test) => {
    counts.passed++;
    tally.add(test.file, test.duration);
  });
  // Mocha also emits 'fail' for an error thrown while no test runs, on a phony Runnable titled "Uncaught error
  // outside test suite". Relayed from a --parallel worker it arrives with its title only: no fullTitle(), since
  // only a real Test serializes one (bw-xscq) -- calling it threw here and replaced the real error with that one.
  runner.on('fail', (test, err) => {
    const title = typeof test.fullTitle === 'function' ? test.fullTitle() : String(test.title);
    counts.failed++;
    failingTests.push(title);
    failures.push(failureDetail(title, err));
    tally.add(test.file, test.duration, isMochaTimeout(err));
  });
  runner.on('pending', () => counts.skipped++);
  return { counts, failingTests, failures, perFile: () => tally.list() };
}

module.exports = { appendRun, appendUnmeasuredRun,rotateLogIfLarge, isRotatedLogName, DEFAULT_MAX_LOG_BYTES, beginRun, inputsHash, sharedLogFile, markerDirFor, beadFromBranch, runTag, perFileTally, isMochaTimeout, trackMochaRun, failureDetail, FAILURE_DETAIL_MAX, STACK_FRAMES };
