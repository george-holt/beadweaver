#!/usr/bin/env node
'use strict';

/*
 * run-all.js's own runs.jsonl line (bw-zary, AC1): per-file durationMs and a timedOut flag for
 * every file, not just the suite-wide totals. Exercises the real run-all.js against a small
 * fixture directory (BW_KIT_RUN_ALL_TEST_DIR) with a tiny per-file timeout
 * (BW_KIT_FILE_TIMEOUT_MS) and a redirected log destination (BW_KIT_RUNLOG_PATH), rather than the
 * real kit/test/ -- a recursive run of the whole suite here would defeat the point of the bead
 * this test guards against regressing.
 *
 *   node kit/test/test-run-all-log.js
 *
 * Exits non-zero if any assertion fails.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

const { makeRecorder, finish, sleep } = require('./bead-workspace-helpers');
const { record, results } = makeRecorder();

function main() {
  const fixtureDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-run-all-fixture-'));
  const logFile = path.join(fixtureDir, 'runs.jsonl');
  try {
    fs.writeFileSync(path.join(fixtureDir, 'test-fast-ok.js'), 'process.exit(0);\n');
    fs.writeFileSync(path.join(fixtureDir, 'test-slow-timeout.js'), 'setTimeout(() => process.exit(0), 5000);\n');

    record('run-all.js logs per-file durationMs and timedOut for every file', () => {
      const runAllJs = path.join(__dirname, 'run-all.js');
      let exitCode = 0;
      let stdout = '';
      try {
        stdout = execFileSync('node', [runAllJs], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            BW_RUN_SCOPE: '', // bw-atnb: a shadow run of the kit tier must not make this fixture run's scope "shadow"
            BW_KIT_RUN_ALL_TEST_DIR: fixtureDir,
            BW_KIT_RUNLOG_PATH: logFile,
            BW_KIT_FILE_TIMEOUT_MS: '1500',
            BW_KIT_CONCURRENCY: '2',
          },
        });
      } catch (e) {
        exitCode = typeof e.status === 'number' ? e.status : 1;
        stdout = String(e.stdout || '');
      }
      assert.strictEqual(exitCode, 1, 'the timed-out fixture file must make run-all.js exit non-zero');
      // bw-tkvx AC3: a timeout is its own status naming the limit, not a FAIL.
      assert.match(stdout, /^TIMEOUT {2}test-slow-timeout\.js {2}[\d.]+s {2}\(killed at the 1\.5s per-file limit\)/m);
      assert.ok(!/^FAIL {2}test-slow-timeout\.js/m.test(stdout), 'a timed-out file must not also be reported as FAIL');

      assert.ok(fs.existsSync(logFile), `expected a run log at ${logFile}`);
      const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean);
      assert.strictEqual(lines.length, 1, 'exactly one line for this one run-all.js invocation');
      const entry = JSON.parse(lines[0]);

      assert.strictEqual(entry.tier, 'kit');
      // bw-eawb: the same identity, scope, load and cpu records scripts/test-log.js writes for every other tier.
      assert.strictEqual(entry.scope, 'full');
      assert.ok(typeof entry.treeId === 'string' || entry.treeIdReason, 'expected a treeId, or the reason there is none');
      assert.strictEqual(entry.concurrency, 2);
      for (const k of ['cpuCount', 'busyPctStart', 'busyPctEnd', 'otherRunsStart', 'otherRunsEnd', 'claudeProcs', 'codeProcs']) {
        assert.ok(k in entry.load && (entry.load[k] !== null || entry.load.reasons[k]), `load.${k}: a value or a reason`);
      }
      for (const k of ['machineBusyS', 'runnerS', 'treeS']) {
        assert.ok(k in entry.cpu && (entry.cpu[k] !== null || entry.cpu.reasons[k]), `cpu.${k}: a value or a reason`);
      }
      assert.strictEqual(typeof entry.cpu.machineBusyS, 'number');
      assert.strictEqual(entry.passed, 1);
      assert.strictEqual(entry.failed, 1);
      assert.ok(Array.isArray(entry.perFile), 'expected a perFile array');
      assert.strictEqual(entry.perFile.length, 2);

      const fast = entry.perFile.find((p) => p.file === 'test-fast-ok.js');
      const slow = entry.perFile.find((p) => p.file === 'test-slow-timeout.js');
      assert.ok(fast, 'expected a perFile entry for test-fast-ok.js');
      assert.ok(slow, 'expected a perFile entry for test-slow-timeout.js');

      assert.strictEqual(typeof fast.durationMs, 'number');
      assert.strictEqual(fast.timedOut, false);
      assert.ok(fast.durationMs < 1500, `expected the fast file to finish well under the 1500ms timeout, got ${fast.durationMs}`);

      assert.strictEqual(typeof slow.durationMs, 'number');
      assert.strictEqual(slow.timedOut, true, 'expected the slow fixture file to be flagged as timed out');
      assert.ok(
        slow.durationMs >= 1000 && slow.durationMs < 5000,
        `expected the timed-out file's durationMs to reflect the ~1500ms timeout, not the full 5000ms sleep, got ${slow.durationMs}`
      );
    });

    record('files named on the command line are the only ones run, through the same pool, logged as narrowed (bw-ylpcq)', () => {
      const namedDir = path.join(fixtureDir, 'named');
      const namedLog = path.join(fixtureDir, 'named-runs.jsonl');
      fs.mkdirSync(namedDir);
      for (const n of ['a', 'b']) fs.writeFileSync(path.join(namedDir, `test-${n}.js`), 'process.exit(0);\n');
      fs.writeFileSync(path.join(namedDir, 'test-not-named.js'), 'process.exit(1);\n');
      execFileSync('node', [path.join(__dirname, 'run-all.js'), 'kit/test/test-a.js', 'kit/test/test-b.js'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, BW_RUN_SCOPE: '', BW_KIT_RUN_ALL_TEST_DIR: namedDir, BW_KIT_RUNLOG_PATH: namedLog },
      });
      const entry = JSON.parse(fs.readFileSync(namedLog, 'utf8').trim());
      assert.deepStrictEqual(entry.perFile.map((p) => p.file).sort(), ['test-a.js', 'test-b.js']);
      assert.strictEqual(entry.scope, 'narrowed');
    });

    record('a passing file\'s "(cleanup)" warnings are in the run\'s output (bw-esdf)', () => {
      const warnDir = path.join(fixtureDir, 'warn');
      fs.mkdirSync(warnDir);
      fs.writeFileSync(path.join(warnDir, 'test-warns.js'), "console.warn('(cleanup) could not remove sandbox X: EBUSY');\nconsole.log('all passed');\n");
      const out = execFileSync('node', [path.join(__dirname, 'run-all.js'), 'test-warns.js'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, BW_RUN_SCOPE: '', BW_KIT_RUN_ALL_TEST_DIR: warnDir, BW_KIT_RUNLOG_PATH: path.join(fixtureDir, 'warn-runs.jsonl') },
      });
      assert.match(out, /^\(cleanup\) could not remove sandbox X: EBUSY$/m);
    });

    record('bw-atnb AC1: a shadow run after merge logs scope "shadow" with its source and bead', () => {
      const shadowDir = path.join(fixtureDir, 'shadow');
      const shadowLog = path.join(fixtureDir, 'shadow-runs.jsonl');
      fs.mkdirSync(shadowDir);
      fs.writeFileSync(path.join(shadowDir, 'test-fast-ok.js'), 'process.exit(0);\n');
      execFileSync('node', [path.join(__dirname, 'run-all.js')], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, BW_KIT_RUN_ALL_TEST_DIR: shadowDir, BW_KIT_RUNLOG_PATH: shadowLog, BW_RUN_SCOPE: 'shadow', BW_RUN_SOURCE: 'shadow', BW_RUN_BEADS: 'bw-test' },
      });
      const entry = JSON.parse(fs.readFileSync(shadowLog, 'utf8').trim());
      assert.strictEqual(entry.scope, 'shadow');
      assert.strictEqual(entry.source, 'shadow');
      assert.deepStrictEqual(entry.beads, ['bw-test']);
    });
  } finally {
    // The fixture's "slow" file is still exiting on its own 5s timer in the background on some
    // runs (killed, but a just-killed Windows process can hold the directory briefly) -- best
    // effort, mirrors bead-workspace-helpers.js's own sandbox teardown.
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        fs.rmSync(fixtureDir, { recursive: true, force: true });
        break;
      } catch {
        sleep(300);
      }
    }
  }

  // bw-tzrz: a file's throwaway sandboxes land in one per-run temp dir that run-all.js removes at the end.
  const probeDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-run-all-probe-'));
  try {
    const seen = path.join(probeDir, 'seen.txt');
    fs.writeFileSync(
      path.join(probeDir, 'test-probe.js'),
      `const fs = require('fs'), os = require('os'), path = require('path');\n` +
        `fs.writeFileSync(${JSON.stringify(seen)}, fs.mkdtempSync(path.join(os.tmpdir(), 'probe-')));\n`
    );
    record('run-all.js gives its files a per-run temp dir and removes it, sandboxes and all (bw-tzrz)', () => {
      execFileSync('node', [path.join(__dirname, 'run-all.js')], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, BW_KIT_RUN_ALL_TEST_DIR: probeDir, BW_KIT_RUNLOG_PATH: path.join(probeDir, 'runs.jsonl') },
      });
      const sandbox = fs.readFileSync(seen, 'utf8');
      assert.match(path.basename(path.dirname(sandbox)), /^bw-kit-run-/, `the file's sandbox ${sandbox} is not in a per-run temp dir`);
      assert.ok(!fs.existsSync(sandbox), `${sandbox} was left behind`);
      assert.ok(!fs.existsSync(path.dirname(sandbox)), `${path.dirname(sandbox)} was left behind`);
    });
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true });
  }

  process.exit(finish(results));
}

main();
