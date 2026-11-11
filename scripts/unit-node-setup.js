'use strict';
/**
 * Loaded into the plain-node unit run with `mocha --require` (bw-nxhe), before any test file: the process guard
 * src/test/suite/index.ts installs for the extension-host unit tier. Every file in this run is a unit file, so the
 * guard is on for the whole run: a unit test that starts a process throws GUARD_MESSAGE
 * ("unit tests may not start processes: move this test to the integration tier").
 */
const path = require('node:path');

const { installProcessGuard } = require(path.join(__dirname, '..', 'out', 'test', 'suite', 'processGuard.js'));

installProcessGuard().setActive(true);
