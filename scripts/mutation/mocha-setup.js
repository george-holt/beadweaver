'use strict';
/**
 * Loaded by Stryker's mocha workers (stryker*.conf.json mochaOptions.require), bw-jztx.4. Stryker runs the
 * compiled test files directly, skipping src/test/runTest.ts and src/test/suite/index.ts, so this gives each
 * worker what those give the unit tier: the sealed environment (scripts/test-env.js: HOME, APPDATA, TEMP and
 * git config in a throwaway folder, no CLAUDE_/BD_/BEADS_ variables) and the process guard (no child
 * processes). Stryker's own __STRYKER_* variables survive the seal: it reads them to activate mutants.
 *
 * Stryker kills its workers rather than letting them exit, so the seal's exit-time cleanup never runs: the
 * sealed folder goes under .stryker-tmp/ instead (inside the sandbox, which cleanTempDir removes after the run).
 */
const fs = require('node:fs');
const path = require('node:path');
const testEnv = require('../test-env.js');

const stryker = Object.fromEntries(Object.entries(process.env).filter(([k]) => /stryker/i.test(k)));
// Diagnosing a hang: BW_MUTATION_TRACE=<file> appends each test's title as it starts (read before the seal).
const traceFile = process.env.BW_MUTATION_TRACE;
const tmpRoot = path.resolve(__dirname, '../../.stryker-tmp/sealed');
fs.mkdirSync(tmpRoot, { recursive: true });
const sealed = testEnv.createTestEnv({ tmpRoot });
testEnv.sealProcessEnv({ ...sealed.env, ...stryker });
process.on('exit', () => sealed.cleanup());

const { installProcessGuard } = require(path.resolve(__dirname, '../../out/test/suite/processGuard.js'));
installProcessGuard().setActive(true);

if (traceFile) {
  exports.mochaHooks = {
    beforeEach() {
      fs.appendFileSync(traceFile, `${process.pid} ${this.currentTest?.file ?? ''} :: ${this.currentTest?.fullTitle() ?? ''}\n`);
    },
  };
}
