'use strict';
/**
 * The reporter of the plain-node unit run (bw-nxhe): the extension-host unit tier's TimingReporter (elapsed times,
 * slow-test heartbeat, summary, a timings file) plus the shared run-log line scripts/mocha-run-log-reporter.js
 * writes for the integration tier, so a moved file is still timed and logged. The timings go to
 * test-results/timings-node.json, not timings.json: the host run keeps that one for its own files.
 */
const path = require('node:path');
const { TimingReporter } = require(path.join(__dirname, '..', 'out', 'test', 'suite', 'reporter.js'));
const { appendRun, beginRun, trackMochaRun } = require('./test-log.js');
const { trackFileProgress } = require('./wall-clock-limit.js');

class UnitNodeReporter extends TimingReporter {
  constructor(runner, options) {
    const started = Date.now();
    super(runner, {
      ...options,
      reporterOptions: { startedAt: started, outFile: path.resolve(__dirname, '..', 'test-results', 'timings-node.json') },
    });
    const tier = process.env.BW_RUN_LOG_TIER || 'unit';
    const handle = beginRun({ tier });
    const tracked = trackMochaRun(runner);
    // Which files were mid-run if the parent's wall-clock limit kills this process (bw-pxaz).
    trackFileProgress(runner);
    // Ahead of the Spec epilogue, as in mocha-run-log-reporter.js: a worker dying must not lose the run line.
    runner.prependOnceListener('end', () => {
      appendRun(
        {
          tier,
          command: process.env.BW_RUN_LOG_COMMAND || 'npm test',
          ...(process.env.BW_TEST_GREP ? { scope: { grep: process.env.BW_TEST_GREP } } : {}),
          ...tracked.counts,
          failed: tracked.failingTests.length,
          failingTests: tracked.failingTests,
          failures: tracked.failures,
          durationMs: Date.now() - started,
          perFile: tracked.perFile(),
        },
        { measure: handle },
      );
    });
  }
}

module.exports = UnitNodeReporter;
