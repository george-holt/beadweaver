'use strict';
/**
 * A silent `node:test` custom reporter (bw-auda.5): run as a second `--test-reporter` alongside a
 * human-readable one (`spec`, in scripts/run-script-tests.js), it appends one line to the shared
 * test-run log when the run ends. It tallies the run's own final `test:summary` event (the one
 * with no `file` -- every file combined) rather than counting `test:pass` itself, because a skipped
 * test also emits `test:pass` (node:test has no distinct `test:skip` event). Options come through
 * BW_RUN_LOG_* env vars, since a CLI reporter module takes no constructor arguments from its caller.
 */
const path = require('node:path');
const { appendRun } = require('./test-log.js');

module.exports = async function* testRunLogReporter(source) {
  const start = Date.now();
  const failingTests = [];
  for await (const event of source) {
    if (event.type === 'test:fail') {
      const file = event.data.file ? path.relative(process.cwd(), event.data.file) : undefined;
      failingTests.push(file ? `${event.data.name} (${file})` : event.data.name);
    } else if (event.type === 'test:summary' && !event.data.file) {
      appendRun({
        tier: process.env.BW_RUN_LOG_TIER || 'script',
        command: process.env.BW_RUN_LOG_COMMAND || 'npm run test:scripts',
        passed: event.data.counts.passed,
        failed: event.data.counts.failed,
        skipped: event.data.counts.skipped,
        failingTests,
        durationMs: Date.now() - start,
      });
    }
  }
};
