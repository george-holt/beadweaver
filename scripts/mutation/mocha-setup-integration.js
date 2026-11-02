'use strict';
/**
 * Loaded by stryker.integration.conf.json's mocha workers (mochaOptions.require), bw-jztx.6. The integration-tier
 * twin of mocha-setup.js: Stryker runs the compiled integration test files directly, skipping
 * scripts/run-integration.js, so this gives each worker what that runner gives the tier -- the sealed environment
 * (scripts/test-env.js: HOME, APPDATA, TEMP and git config in a throwaway folder, no CLAUDE_/BD_/BEADS_ variables,
 * so a test can never reach a real repo, ~/.claude or the live bead store) and the vscode guard.
 *
 * Unlike mocha-setup.js it does NOT install the process guard: these tests start real git, node and npm
 * processes, which is why they live in src/test/integration/ (docs/testing.md "Why"). Stryker's own __STRYKER_*
 * variables survive the seal: it reads them to activate mutants.
 *
 * Stryker kills its workers rather than letting them exit, so the seal's exit-time cleanup never runs: the sealed
 * folder, and so every TEMP-rooted repo and sandbox the tests create (os.tmpdir() reads TEMP at call time), goes
 * under .stryker-tmp/ instead, which cleanTempDir removes after the run.
 */
const fs = require('node:fs');
const path = require('node:path');
const testEnv = require('../test-env.js');

const stryker = Object.fromEntries(Object.entries(process.env).filter(([k]) => /stryker/i.test(k)));
const tmpRoot = path.resolve(__dirname, '../../.stryker-tmp/sealed');
fs.mkdirSync(tmpRoot, { recursive: true });
const sealed = testEnv.createTestEnv({ tmpRoot });
testEnv.sealProcessEnv({ ...sealed.env, ...stryker });
process.on('exit', () => sealed.cleanup());

require('../vscode-guard.js');
