#!/usr/bin/env node
'use strict';
/**
 * Runs the integration tier (src/test/integration/**, src/test/contracts/**, compiled to out/) under plain node
 * mocha --parallel, instead of inside a launched VS Code (bw-qhru.6). None of those suites load vscode, even
 * indirectly (checked 2026-10-11: grep for `from 'vscode'`/`require('vscode')` across src/, then walked every
 * import these suites reach), so no extension host is needed. scripts/vscode-guard.js (loaded into every mocha
 * worker via --require) turns a suite that starts loading vscode anyway into a named failure instead of a bare
 * MODULE_NOT_FOUND.
 *
 *   npm run test:integration
 *
 * BW_TEST_GREP narrows it, same as the other tiers. BW_INTEGRATION_FILES (comma-separated absolute paths) and
 * BW_INTEGRATION_JOBS override file discovery and job count; only scripts/run-integration.test.js sets them, to
 * run this against small fixtures instead of the real compiled suite.
 *
 * bw-ctas: a pass already logged on these exact inputs is not re-run (scripts/pass-cache.js); BW_NO_CACHE=1 or
 * `npm run test:integration -- --no-cache` forces a real run.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createTestEnv, snapshotLeaks, assertNoLeaks } = require('./test-env.js');
const { settle, readResultFile } = require('./quarantine.js');
const { checkCache, vetoFailedPass } = require('./pass-cache.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const MOCHA_BIN = require.resolve('mocha/bin/mocha.js');
const GUARD = path.join(__dirname, 'vscode-guard.js');

function findTestFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return findTestFiles(p);
    return e.name.endsWith('.test.js') ? [p] : [];
  });
}

function discoverFiles() {
  const envFiles = process.env.BW_INTEGRATION_FILES;
  if (envFiles !== undefined) return envFiles.split(',').filter(Boolean);
  const integrationRoot = path.join(REPO_ROOT, 'out', 'test', 'integration');
  const contractsRoot = path.join(REPO_ROOT, 'out', 'test', 'contracts');
  return [...findTestFiles(integrationRoot), ...findTestFiles(contractsRoot)].sort();
}

function jobsFor(fileCount) {
  const override = process.env.BW_INTEGRATION_JOBS;
  if (override) return Number(override);
  // Each worker can itself spawn several real git/bd child processes (e.g. MergeBatch's bisection), so maxing
  // out every CPU thread as a mocha worker oversubscribes the machine and starts timing out the heaviest tests;
  // 4 gave a stable run in testing. Still "at least 2" per bw-qhru.6's AC even on a 2-core box.
  return Math.max(2, Math.min(4, os.cpus().length - 1, fileCount));
}

/** What narrows this run, for the pass cache's key (bw-ctas): BW_TEST_GREP and the BW_INTEGRATION_FILES override. */
function cacheFilter() {
  const grep = process.env.BW_TEST_GREP;
  const files = process.env.BW_INTEGRATION_FILES;
  if (!grep && files === undefined) return undefined;
  return { ...(grep ? { grep } : {}), ...(files !== undefined ? { files: files.split(',').filter(Boolean) } : {}) };
}

function run({ inputsHash } = {}) {
  const files = discoverFiles();
  if (files.length === 0) {
    console.error('no integration test files found');
    return 1;
  }
  const jobs = jobsFor(files.length);
  console.log(`integration tests: ${files.length} file(s), mocha --parallel --jobs ${jobs}, no VS Code`);

  const before = snapshotLeaks();
  const sealed = createTestEnv();
  const start = Date.now();
  // bw-hgax: the reporter writes the run line here, so a run failing only on quarantined tests can settle to 0.
  const resultFile = path.join(sealed.runDir, 'run-result.json');
  let status;
  let line;
  try {
    const args = [
      MOCHA_BIN,
      '--ui', 'tdd',
      '--timeout', '30000',
      '--parallel',
      '--jobs', String(jobs),
      '--require', GUARD,
      '--reporter', path.join(__dirname, 'mocha-run-log-reporter.js'),
      ...(process.env.BW_TEST_GREP ? ['--grep', process.env.BW_TEST_GREP] : []),
      ...files,
    ];
    const r = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: REPO_ROOT, env: { ...sealed.nodeEnv, BW_RUN_LOG_TIER: 'integration', BW_RUN_LOG_COMMAND: 'npm run test:integration', BW_RUN_RESULT_FILE: resultFile, ...(inputsHash ? { BW_RUN_INPUTS_HASH: inputsHash } : {}) } });
    status = r.status === null ? 1 : r.status;
    line = readResultFile(resultFile);
  } finally {
    console.log(`integration tests: wall ${Date.now() - start}ms`);
    console.log(`sealed test environment: ${sealed.cleanup()} bw-* scratch folder(s) created in the run temp, removed with it`);
  }
  status = settle({ tier: 'integration', status, line, cwd: REPO_ROOT });
  try {
    assertNoLeaks(before, { ownWrites: sealed.ownWrites() });
  } catch (e) {
    console.error(e.message);
    status = status || 1;
  }
  vetoFailedPass({ line, status, cwd: REPO_ROOT });
  return status;
}

if (require.main === module) {
  // bw-ctas: a pass on these exact inputs already in the log is not re-run -- and does not queue for a slot.
  const cache = checkCache({ tier: 'integration', command: 'npm run test:integration', cwd: REPO_ROOT, filter: cacheFilter() });
  if (cache.hit) process.exit(0);
  // bw-jbnb.7: a machine-wide test slot first, so concurrent runs across sessions queue instead of piling up.
  require('./test-slot.js').acquire({ cwd: REPO_ROOT }).then(
    (slot) => {
      const status = run({ inputsHash: cache.inputsHash });
      slot.release();
      process.exit(status);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}

module.exports = { run, discoverFiles, jobsFor };
