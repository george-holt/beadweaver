'use strict';

/*
 * The mocha reporter every extest run uses (.mocharc.js, bw-hfwc): mocha's own spec output, plus, when
 * BW_EXTEST_RESULTS names a file, a JSON summary of the run written there at the end -- counts and each
 * failure's title, whether it was a hook, and the first line of its error. run-extest.js reads it to tell
 * a failure in setup (no file: extest never reached mocha; or only the root "before all" hook failed,
 * which is where extest launches VS Code) from a failing test, since extest's own exit status is 1 for
 * either.
 */

const fs = require('node:fs');
// mocha 12 is an ES module: require() returns its namespace, with the Mocha class under `default`.
const mochaModule = require('mocha');
const Mocha = mochaModule.default ?? mochaModule;

const { EVENT_TEST_PASS, EVENT_TEST_FAIL, EVENT_TEST_PENDING, EVENT_RUN_END } = Mocha.Runner.constants;

class ExtestResultsReporter extends Mocha.reporters.Spec {
  constructor(runner, options) {
    super(runner, options);
    const file = process.env.BW_EXTEST_RESULTS;
    if (!file) return;
    const results = { passed: 0, failed: 0, skipped: 0, failures: [] };
    runner.on(EVENT_TEST_PASS, () => results.passed++);
    runner.on(EVENT_TEST_PENDING, () => results.skipped++);
    runner.on(EVENT_TEST_FAIL, (test, err) => {
      results.failed++;
      results.failures.push({
        title: test.fullTitle(),
        hook: test.type === 'hook',
        // The root suite's hooks are extest's own (suite/runner.js: launch VS Code before, quit after).
        root: Boolean(test.parent?.root),
        error: String(err?.message ?? err).split('\n')[0],
      });
    });
    runner.once(EVENT_RUN_END, () => {
      try {
        fs.writeFileSync(file, JSON.stringify(results));
      } catch (e) {
        console.warn(`extest-results-reporter: could not write ${file}: ${e.message}`);
      }
    });
  }
}

module.exports = ExtestResultsReporter;
