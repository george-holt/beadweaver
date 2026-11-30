'use strict';
// `node --require` entry for scripts/script-test-guard.js (bw-qhkb.3): installs the guard on the real child_process.
// Not in the `node --test` process itself (its execArgv holds --test): that one runs the run-log reporter, which asks git
// where the shared log is. Only the per-file children, where the tests run, are guarded.
if (!process.execArgv.includes('--test')) require('./script-test-guard.js').install();
