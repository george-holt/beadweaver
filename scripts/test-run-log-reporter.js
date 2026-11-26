'use strict';
/**
 * A silent `node:test` custom reporter (bw-auda.5): run as a second `--test-reporter` alongside a
 * human-readable one (`spec`, in scripts/run-script-tests.js), it appends one line to the shared
 * test-run log when the run ends. It tallies the run's own final `test:summary` event (the one
 * with no `file` -- every file combined) rather than counting `test:pass` itself, because a skipped
 * test also emits `test:pass` (node:test has no distinct `test:skip` event). Options come through
 * BW_RUN_LOG_* env vars, since a CLI reporter module takes no constructor arguments from its caller.
 *
 * bw-eawb: per-file durations are the sum of each file's top-level tests' own durations (nesting 0),
 * and a file is timedOut when any of its tests failed on its timeout.
 */
const path = require('node:path');
const { appendRun, beginRun, perFileTally, failureDetail } = require('./test-log.js');

module.exports = async function* testRunLogReporter(source) {
  const start = Date.now();
  const handle = beginRun({ tier: process.env.BW_RUN_LOG_TIER || 'script' });
  const failingTests = [];
  const failures = [];
  const knownGaps = [];
  const perFile = perFileTally();
  for await (const event of source) {
    if (event.type === 'test:fail') {
      const file = event.data.file ? path.relative(process.cwd(), event.data.file) : undefined;
      const title = file ? `${event.data.name} (${file})` : event.data.name;
      // bw-xfat: a failing test marked `todo` is an acknowledged gap: node does not fail the run for it, so the
      // record keeps it visible under knownGaps instead of counting it failed or naming it in failingTests.
      if (event.data.todo) {
        knownGaps.push(title);
        continue;
      }
      failingTests.push(title);
      // bw-xscq: node:test wraps what the test threw in an ERR_TEST_FAILURE whose `cause` is the original.
      const error = event.data.details?.error;
      failures.push(failureDetail(title, error?.cause ?? error));
      const timedOut = event.data.details?.error?.failureType === 'testTimeoutFailure';
      if (event.data.nesting === 0 || timedOut) perFile.add(event.data.file, event.data.nesting === 0 ? event.data.details?.duration_ms : 0, timedOut);
    } else if (event.type === 'test:pass' && event.data.nesting === 0) {
      perFile.add(event.data.file, event.data.details?.duration_ms);
    } else if (event.type === 'test:summary' && !event.data.file) {
      appendRun(
        {
          tier: process.env.BW_RUN_LOG_TIER || 'script',
          command: process.env.BW_RUN_LOG_COMMAND || 'npm run test:scripts',
          passed: event.data.counts.passed,
          // The summary's failed count includes a failing todo test; the todo ones are knownGaps, so they come off it.
          failed: Math.max(failingTests.length, event.data.counts.failed - knownGaps.length),
          skipped: event.data.counts.skipped,
          failingTests,
          failures,
          knownGaps,
          durationMs: Date.now() - start,
          perFile: perFile.list(),
          // bw-ctas: the key scripts/run-script-tests.js looked the pass cache up with.
          inputsHash: process.env.BW_RUN_INPUTS_HASH || undefined,
        },
        { measure: handle },
      );
    }
  }
};
