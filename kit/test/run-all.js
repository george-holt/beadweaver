#!/usr/bin/env node
/**
 * Runs every kit/test/test-*.js as its own process and prints one line per file plus a total.
 * Exits non-zero if any file fails or times out (each file is a standalone script that exits
 * non-zero on failure).
 *
 *   npm run test:kit
 *
 * Runs files at bounded concurrency (bw-zary) rather than one at a time: each file builds its own
 * throwaway git+bd sandbox under a unique mkdtempSync directory, with no shared port, socket or
 * BEADWEAVER_HOME across files (confirmed before this change -- embedded bd needs no server
 * process at all), so concurrent files do not contend on any shared resource other than the host's
 * own CPU/disk, where contention shows up as each file running somewhat slower, not as a hang or a
 * correctness issue. BW_KIT_CONCURRENCY overrides the default; BW_KIT_FILE_TIMEOUT_MS overrides the
 * per-file timeout (default 1200000); BW_KIT_RUN_ALL_TEST_DIR overrides the directory scanned for
 * test-*.js files and BW_KIT_RUNLOG_PATH overrides the run-log destination -- both exist only so
 * kit/test/test-run-all-log.js can exercise this file's own logging against a small fixture
 * without spawning the real suite recursively.
 *
 * The pool itself (runFiles/runPool/runFile) is exported for scripts/linux/run-steps.js, so the
 * Linux lane runs kit files through this same code rather than keeping its own copy (bw-tkvx).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

// BW_KIT_CONCURRENCY=1 runs one file at a time, as this file did before bw-zary.
const CONCURRENCY = Number(process.env.BW_KIT_CONCURRENCY) || Math.max(2, Math.min(8, os.cpus().length));
// 1200s per file kills a hung file -- reported as TIMEOUT, not FAIL -- instead of letting it stall the whole
// suite. The slowest file takes ~300s alone (bw-wexg, bw-zary in docs/testing.md) but up to 598s under this
// suite's own concurrency (bw-qehh), so the old 600s bound had no headroom left: on 2026-10-21, with several
// dispatched sessions' kit runs overlapping on one host, test-bead-workspace.js (and in 6 of them
// test-close-guard.js) was killed at exactly 600s in 8 of the 17 kit runs logged 05:27-09:05Z (runs.jsonl
// lines 1436-1537) and finished under it in the other 9 -- reds from host load, not defects (bw-gdjt).
// 1200s is 2x the worst passing run: a passing file under load gets through, while a genuine hang still
// ends within 20 minutes. Lowering it again first needs those two files split or sped up.
const FILE_TIMEOUT_MS = Number(process.env.BW_KIT_FILE_TIMEOUT_MS) || 1200000;
const testDir = process.env.BW_KIT_RUN_ALL_TEST_DIR ? path.resolve(process.env.BW_KIT_RUN_ALL_TEST_DIR) : __dirname;
const usingTestDirOverride = Boolean(process.env.BW_KIT_RUN_ALL_TEST_DIR);

// bw-auda.5: a minimal, self-contained append to the shared test-run log (docs/testing.md, "Test reporter").
// Deliberately NOT a require of ../../scripts/test-log.js: kit/ is installed standalone into other repos
// (.claude/kit/, see kit/POLICY.md "Kit self-protection"), which have no scripts/test-log.js of their own --
// same reasoning scripts/kit/install.js already gives for duplicating kit-config.js's defaults rather than
// requiring the installed copy. Treats each test file as one test, named by its filename.
// bw-eawb: the run's tree identity, load and CPU come from ../scripts/run-measure.js, which is part of the
// kit (scripts/test-log.js requires the same file), with the same fields scripts/test-log.js writes.
const runMeasure = require('../scripts/run-measure.js');
const git = (args) => execFileSync('git', args, { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** The shared log's path (BW_KIT_RUNLOG_PATH, else the main checkout's test-results/runs.jsonl); null outside a git repo. */
function runLogFile() {
  if (process.env.BW_KIT_RUNLOG_PATH) return path.resolve(process.env.BW_KIT_RUNLOG_PATH);
  try {
    return path.join(path.dirname(git(['rev-parse', '--path-format=absolute', '--git-common-dir'])), 'test-results', 'runs.jsonl');
  } catch {
    return null;
  }
}

function beginRunLog() {
  if (process.env.BW_TEST_LOG_DISABLE) return null;
  const file = runLogFile();
  return runMeasure.startRun({ markerDir: file ? path.join(path.dirname(file), 'in-progress') : undefined, cwd: __dirname, tier: 'kit' });
}

function appendRunLog({ files, narrowed, failedFiles, quarantined, durationMs, perFile, measure }) {
  if (process.env.BW_TEST_LOG_DISABLE) return; // a meta-test of this script itself, not a real kit run
  try {
    const file = runLogFile();
    if (!file) return;
    const measured = runMeasure.finishRun(measure, { cwd: __dirname, markerDir: path.join(path.dirname(file), 'in-progress') });
    let commit = null;
    let branch = null;
    let bead = null;
    try {
      commit = git(['rev-parse', 'HEAD']);
      branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
      bead = /^bead\/(.+)$/.exec(branch || '')?.[1] || null;
    } catch {
      // BW_KIT_RUNLOG_PATH callers may run outside a git repo at all -- the log line still matters
    }
    const beads = (process.env.BW_RUN_BEADS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const line = {
      at: new Date().toISOString(),
      tier: 'kit',
      command: 'npm run test:kit',
      commit,
      branch,
      bead,
      host: os.hostname(),
      passed: files.length - failedFiles.length - quarantined.length,
      failed: failedFiles.length,
      skipped: 0,
      failingTests: failedFiles,
      quarantined,
      durationMs,
      scope: process.env.BW_RUN_SCOPE || (narrowed ? 'narrowed' : 'full'), // bw-atnb: "shadow" for the merge queue's runs after merge
      ...(process.env.BW_EXPECT_RED === '1' ? { expectRed: true } : {}),
      ...(process.env.BW_RUN_SOURCE ? { source: process.env.BW_RUN_SOURCE } : {}),
      ...(beads.length ? { beads } : {}),
      ...measured,
      concurrency: CONCURRENCY,
      perFile,
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch {
    /* no git on PATH, or not inside a git repo: the test run itself still matters, so this never fails it */
  }
}

// A scenario here asserts a tight wall-clock budget against a documented baseline (the guard
// cache's warm-call latency, machineTranslate-0pdg.11 AC1: <200ms) -- meaningful only with no
// contention from other files, so it always runs alone, never inside the concurrent pool below.
// Resource contention (CPU/disk, not a shared port/socket/BEADWEAVER_HOME -- see this file's own
// header comment) makes every file somewhat slower; most scenarios here only check correctness, so
// that's harmless, but this one specifically checks that the guard's cache makes a call fast
// relative to a fixed millisecond figure, which concurrency would make flaky for a reason that has
// nothing to do with the guard cache itself (bw-ugmk already documents this exact scenario failing
// under incidental system load, pre-dating this file's own concurrency).
// test-run-all-log.js (bw-zary) asserts its own fixture files' wall-clock durationMs against a
// tight timeout budget to prove the timedOut flag works -- also only meaningful without
// contention from sibling files (confirmed the hard way: it flaked once in the concurrent pool).
const SERIAL_ONLY = new Set(['test-claim-guard-cache.js', 'test-run-all-log.js']);

// bw-hgax: the host repo's quarantine list (scripts/quarantine.js, test/quarantine.json), when it has one. Found
// through the repo root rather than a relative require for the same standalone-install reason as appendRunLog:
// a repo with no scripts/quarantine.js simply has no quarantine.
function loadQuarantine() {
  try {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname, encoding: 'utf8' }).trim();
    const mod = path.join(root, 'scripts', 'quarantine.js');
    return fs.existsSync(mod) ? require(mod) : undefined;
  } catch {
    return undefined;
  }
}

/* Runs one file, resolving with its result once it exits or is killed for exceeding timeoutMs. */
function runFile(f, { dir = testDir, timeoutMs = FILE_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const fileStart = Date.now();
    // bw-esdf: bd's usage-metrics flusher is a detached `bd send-metrics` that keeps the command's cwd (a test's sandbox)
    // as its working directory for 10-20 s, so on Windows the sandbox cannot be removed (EBUSY). DO_NOT_TRACK=1 turns it off.
    const env = { ...process.env, DO_NOT_TRACK: '1' };
    const child = spawn(process.execPath, [path.join(dir, f)], { stdio: ['ignore', 'pipe', 'pipe'], env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on('error', (e) => (stderr += `${e.message}\n`));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ f, code, stdout, stderr, elapsedS: (Date.now() - fileStart) / 1000, timedOut });
    });
  });
}

/*
 * Runs `fileList` at bounded `concurrency`, writing each file's RUN line as it starts and its
 * status line (plus, on failure, its failing lines) as one `log` call when it finishes, so
 * concurrent files' output never interleaves. Returns results in completion order, not input order.
 */
async function runPool(fileList, concurrency, { dir = testDir, timeoutMs = FILE_TIMEOUT_MS, log = console.log } = {}) {
  const results = [];
  let next = 0;
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= fileList.length) return;
      const f = fileList[i];
      log(`RUN   ${f}  (started ${new Date().toISOString()})`);
      const r = await runFile(f, { dir, timeoutMs });
      results.push(r);
      const ok = r.code === 0 && !r.timedOut;
      const tail = (r.stdout + r.stderr).trim().split('\n').slice(-1)[0] || '';
      let line = r.timedOut
        ? `TIMEOUT  ${f}  ${r.elapsedS.toFixed(1)}s  (killed at the ${timeoutMs / 1000}s per-file limit)  ${tail}`
        : `${ok ? 'PASS' : 'FAIL'}  ${f}  ${r.elapsedS.toFixed(1)}s  ${tail}`;
      if (!ok) line += `\n${(r.stdout + r.stderr).split('\n').filter((l) => /fail|not ok|error/i.test(l)).slice(0, 10).join('\n')}`;
      // A test file's "REPORT " lines are its output for the reader, printed whether it passed or not.
      const report = r.stdout.split('\n').filter((l) => l.startsWith('REPORT '));
      if (report.length) line += `\n${report.map((l) => l.slice('REPORT '.length).trimEnd()).join('\n')}`;
      // bw-esdf: a passing file's sandbox it could not remove is in the run's log too, not only its last line.
      const cleanup = (r.stdout + r.stderr).split('\n').filter((l) => l.startsWith('(cleanup)'));
      if (cleanup.length) line += `\n${cleanup.map((l) => l.trimEnd()).join('\n')}`;
      log(line);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, fileList.length) }, worker));
  return results;
}

/* The SERIAL_ONLY files one at a time first, then the rest through the pool. */
async function runFiles(fileList, concurrency, opts = {}) {
  const serialResults = await runPool(fileList.filter((f) => SERIAL_ONLY.has(f)), 1, opts);
  const concurrentResults = await runPool(fileList.filter((f) => !SERIAL_ONLY.has(f)), concurrency, opts);
  return [...serialResults, ...concurrentResults];
}

function testFiles(dir = testDir) {
  return fs.readdirSync(dir).filter((f) => /^test-.*\.js$/.test(f)).sort();
}

async function main() {
  // Named files (scripts/run-selected.js, what verify runs) narrow the run; with none, every test file runs.
  const named = process.argv.slice(2).map((a) => path.basename(a));
  const files = named.length ? named : testFiles();
  // bw-vzgs.3: the labelled guard corpus (kit/test/corpus/guards.jsonl) must run in every kit test
  // pass, not just when someone remembers it is there -- a silently deleted or renamed
  // test-corpus.js would otherwise drop out of this loop without a trace. Skipped under the fixture
  // override: a test fixture directory is not the real kit/test/ and need not carry it.
  if (!usingTestDirOverride && !named.length && !files.includes('test-corpus.js')) {
    console.error('kit/test/run-all.js: test-corpus.js is missing from kit/test/ -- the guard corpus must run here.');
    process.exit(1);
  }
  const suiteStart = Date.now();
  const measure = beginRunLog();
  // bw-tzrz: the files' own throwaway sandboxes go in one per-run temp dir, removed when the run ends, instead of
  // straight into the OS temp dir: most files never remove theirs (rid-create-*, no-progress-*, bd-ws-test-* ...
  // piled up by the hundred). A run killed before the end leaves one bw-kit-run-* dir for scripts/sweep-temp.js.
  const runTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-kit-run-'));
  const savedTemp = Object.fromEntries(['TEMP', 'TMP', 'TMPDIR'].map((k) => [k, process.env[k]]));
  for (const k of Object.keys(savedTemp)) process.env[k] = runTemp;
  const results = await runFiles(files, CONCURRENCY);
  for (const [k, v] of Object.entries(savedTemp)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fs.rmSync(runTemp, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  } catch (e) {
    console.error(`could not remove the run's temp dir ${runTemp}: ${e.message}`);
  }
  const suiteElapsedS = (Date.now() - suiteStart) / 1000;

  // A fixture run (test-run-all-log.js) is not this repo's kit suite: no quarantine, and no bead lookup, unless it brings its own list.
  const quarantine = usingTestDirOverride && !process.env.BW_QUARANTINE_FILE ? undefined : loadQuarantine();
  let failedFiles = results.filter((r) => r.code !== 0 || r.timedOut).map((r) => r.f);
  let quarantined = [];
  if (quarantine) {
    try {
      ({ failing: failedFiles, quarantined } = quarantine.partition('kit', failedFiles, quarantine.loadEntries()));
    } catch (e) {
      console.error(e.message); // a malformed list: settle() below reports it again and fails the run
    }
  }
  const slowest = [...results].sort((a, b) => b.elapsedS - a.elapsedS).slice(0, 5);
  console.log(`\nSlowest files:`);
  for (const r of slowest) console.log(`  ${r.elapsedS.toFixed(1)}s  ${r.f}${r.timedOut ? ' (TIMED OUT)' : ''}`);
  console.log(`\n${files.length - failedFiles.length - quarantined.length}/${files.length} test files passed  (${suiteElapsedS.toFixed(1)}s total, concurrency ${CONCURRENCY})`);

  appendRunLog({
    files,
    narrowed: named.length > 0,
    failedFiles,
    quarantined,
    durationMs: Date.now() - suiteStart,
    perFile: results.map((r) => ({ file: r.f, durationMs: Math.round(r.elapsedS * 1000), timedOut: r.timedOut })),
    measure,
  });
  const status = failedFiles.length ? 1 : 0;
  process.exit(quarantine ? quarantine.settle({ tier: 'kit', status, line: { failed: failedFiles.length, quarantined } }) : status);
}

module.exports = { runFile, runPool, runFiles, testFiles, SERIAL_ONLY, FILE_TIMEOUT_MS };

if (require.main === module) main();
