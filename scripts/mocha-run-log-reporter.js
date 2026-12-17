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
// mocha 12 is an ES module: require() returns its namespace, with the Mocha class under `default`.
const mochaModule = require('mocha');
const Mocha = mochaModule.default ?? mochaModule;
const { appendRun, beginRun, trackMochaRun } = require('./test-log.js');

class RunLogReporter extends Mocha.reporters.Spec {
  constructor(runner, options) {
    super(runner, options);
    const start = Date.now();
    const tier = process.env.BW_RUN_LOG_TIER || 'integration';
    const handle = beginRun({ tier });
    const tracked = trackMochaRun(runner);
    // bw-xscq: ahead of Spec's own 'end' listener, whose epilogue throws (`test.titlePath is not a function`) when a
    // --parallel worker dies on an uncaught error -- registered after it, the run line would never be written.
    runner.prependOnceListener('end', () => {
      appendRun(
        {
          tier,
          command: process.env.BW_RUN_LOG_COMMAND || 'npm run test:integration',
          ...(process.env.BW_TEST_GREP ? { scope: { grep: process.env.BW_TEST_GREP } } : {}),
          ...tracked.counts,
          failed: tracked.failingTests.length,
          failingTests: tracked.failingTests,
          failures: tracked.failures,
          durationMs: Date.now() - start,
          perFile: tracked.perFile(),
          // bw-ctas: the key scripts/run-integration.js looked the pass cache up with.
          inputsHash: process.env.BW_RUN_INPUTS_HASH || undefined,
        },
        { measure: handle },
      );
    });
  }
}

module.exports = RunLogReporter;
