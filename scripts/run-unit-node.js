#!/usr/bin/env node
'use strict';
/**
 * The vscode-free half of the unit tier, under plain node mocha instead of a launched VS Code (bw-nxhe).
 * Which files: scripts/unit-vscode-walk.js `classify().free`, the unit-tier files whose compiled import graph never
 * reaches `require('vscode')`. The rest stay in src/test/suite/index.ts's extension host.
 *
 * What it carries over from the host run (src/test/suite/index.ts + src/test/runTest.ts):
 *   process guard   scripts/unit-node-setup.js (--require): unit tests may not start processes
 *   vscode guard    scripts/vscode-guard.js (--require): a file the walk called free that loads vscode fails by name
 *   sealed env      scripts/test-env.js createTestEnv, with the leak hook preloaded and assertNoLeaks after
 *   quarantine      scripts/quarantine.js settle, from the run line the reporter writes
 *   run log+timing  scripts/unit-node-reporter.js
 *
 *   node scripts/run-unit-node.js [--grep <pattern>]      (also `npm test`, which runs this and then the host half)
 *
 * Needs out/ (`npm run compile:tests`); `npm test` builds it first.
 */
const fs = require('node:fs');
const path = require('node:path');
const { runLimited, limitMs } = require('./wall-clock-limit.js');
const { createTestEnv, snapshotLeaks, assertNoLeaks } = require('./test-env.js');
const { settle, readResultFile } = require('./quarantine.js');
const { classify } = require('./unit-vscode-walk.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const MOCHA_BIN = require.resolve('mocha/bin/mocha.js');
// Same bound as the host run's DEFAULT_TEST_TIMEOUT_MS (src/test/suite/index.ts).
const TIMEOUT_MS = '30000';

/**
 * The test files as mocha's arguments, relative to the repo root it runs in (bw-ghwn): every file is on one command
 * line, and from a temp checkout (the merge queue's) absolute paths passed Windows' 32,767-character limit.
 */
function mochaFileArgs(free) {
  return free.map((r) => path.relative(REPO_ROOT, r.abs));
}

function run({ argv = process.argv.slice(2) } = {}) {
  const grepAt = argv.findIndex((a) => a === '--grep' || a.startsWith('--grep='));
  if (grepAt >= 0) process.env.BW_TEST_GREP = argv[grepAt] === '--grep' ? (argv[grepAt + 1] ?? '') : argv[grepAt].slice('--grep='.length);

  const { free } = classify();
  console.log(`unit tests (vscode-free): ${free.length} file(s), plain node mocha, no VS Code`);
  const files = free.map((r) => r.abs);

  const before = snapshotLeaks();
  const sealed = createTestEnv();
  const resultFile = path.join(sealed.runDir, 'run-result.json');
  let status;
  let line;
  try {
    const args = [
      MOCHA_BIN,
      '--ui', 'tdd',
      '--timeout', TIMEOUT_MS,
      // Some unit file leaves a handle open (a timer, a socket); without --exit mocha prints its results and then
      // never exits (seen 2026-11-10: alive 3 h after "4172 passing"). The extension host ends its own run, so the
      // host half never showed it. The run line is written on the runner's 'end' event, before the exit.
      '--exit',
      '--require', path.join(__dirname, 'vscode-guard.js'),
      '--require', path.join(__dirname, 'unit-node-setup.js'),
      '--reporter', path.join(__dirname, 'unit-node-reporter.js'),
      ...(process.env.BW_TEST_GREP ? ['--grep', process.env.BW_TEST_GREP] : []),
      ...mochaFileArgs(free),
    ];
    // Wall-clock limit (bw-pxaz): --exit above ends a finished run, not a test that never ends.
    const r = runLimited(args, {
      files,
      progressFile: path.join(sealed.runDir, 'run-progress.log'),
      limitMs: limitMs(),
      cwd: REPO_ROOT,
      env: { ...sealed.nodeEnv, BW_RUN_LOG_TIER: 'unit', BW_RUN_LOG_COMMAND: 'npm test', BW_RUN_RESULT_FILE: resultFile },
    });
    status = r.status;
    if (r.message) console.error(r.message);
    line = readResultFile(resultFile);
  } finally {
    console.log(`sealed test environment: ${sealed.cleanup()} bw-* scratch folder(s) created in the run temp, removed with it`);
  }
  status = settle({ tier: 'unit', status, line, cwd: REPO_ROOT });
  try {
    assertNoLeaks(before, { ownWrites: sealed.ownWrites() });
  } catch (e) {
    console.error(e.message);
    status = status || 1;
  }
  return status;
}

if (require.main === module) {
  if (!fs.existsSync(path.join(REPO_ROOT, 'out'))) {
    console.error('out/ missing: run `npm run compile:tests` first');
    process.exit(2);
  }
  process.exit(run());
}

module.exports = { run, mochaFileArgs };
