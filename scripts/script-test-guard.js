'use strict';
/**
 * The process guard for the unit half of the tooling tests (bw-qhkb.3), loaded with `node --require` into every
 * `node --test` child the unit runner starts (scripts/run-script-tests.js --unit). The same rule the extension-host and
 * plain-node unit tiers apply (src/test/suite/processGuard.ts, bw-qhru.4): a unit test may not start a process.
 *
 * A test that does throws GUARD_MESSAGE, which names where the file belongs: the integration list in
 * scripts/script-test-tiers.json. Because a test can swallow that error (two did in bw-qhru.4, and then hid from the
 * guard), every hit is also appended to the file BW_SCRIPT_GUARD_LOG names; the runner fails the run on a non-empty log,
 * so a swallowed hit still fails.
 */
const fs = require('node:fs');
const childProcess = require('node:child_process');
const { promisify } = require('node:util');

const GUARD_MESSAGE =
  'unit tests may not start processes: move this tooling test file from "unit" to "integration" in scripts/script-test-tiers.json';

const GUARDED = ['spawn', 'exec', 'execFile', 'fork', 'spawnSync', 'execSync', 'execFileSync'];

function install(mod = childProcess, { log = process.env.BW_SCRIPT_GUARD_LOG } = {}) {
  for (const name of GUARDED) {
    const original = mod[name];
    if (typeof original !== 'function') continue;
    const hit = () => {
      if (log) {
        try {
          const where = (new Error().stack || '').split('\n').slice(3, 6).join(' | ');
          fs.appendFileSync(log, `${process.argv[1] || '?'}\t${name}\t${where}\n`);
        } catch {
          // the throw below is still the signal
        }
      }
      throw new Error(GUARD_MESSAGE);
    };
    const wrapper = (...args) => hit() || original.apply(mod, args);
    const custom = original[promisify.custom];
    if (custom) wrapper[promisify.custom] = (...args) => hit() || custom.apply(mod, args);
    mod[name] = wrapper;
  }
}

module.exports = { GUARD_MESSAGE, GUARDED, install };
