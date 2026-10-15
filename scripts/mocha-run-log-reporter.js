'use strict';
/**
 * A spec reporter that also appends one line to the shared test-run log when the run ends
 * (bw-auda.5). Used by [scripts/run-integration.js](./run-integration.js): plain node `mocha`, not
 * inside VS Code (bw-qhru.6), so `src/test/suite/reporter.ts`'s vscode-hosted `TimingReporter`
 * cannot be reused there. Mocha relays worker events to the reporter it instantiates in the main
 * process the same way under `--parallel` as without it, so the usual pass/fail/pending listeners
 * work unchanged. Options come through BW_RUN_LOG_* env vars, since mocha's CLI gives a reporter no
 * constructor arguments beyond --reporter-options (string key=value pairs).
 */
const Mocha = require('mocha');
const { appendRun } = require('./test-log.js');

class RunLogReporter extends Mocha.reporters.Spec {
  constructor(runner, options) {
    super(runner, options);
    const start = Date.now();
    const failingTests = [];
    let passed = 0;
    let skipped = 0;
    runner.on('pass', () => passed++);
    runner.on('fail', (test) => failingTests.push(test.fullTitle()));
    runner.on('pending', () => skipped++);
    runner.once('end', () => {
      appendRun({
        tier: process.env.BW_RUN_LOG_TIER || 'integration',
        command: process.env.BW_RUN_LOG_COMMAND || 'npm run test:integration',
        passed,
        failed: failingTests.length,
        skipped,
        failingTests,
        durationMs: Date.now() - start,
      });
    });
  }
}

module.exports = RunLogReporter;
