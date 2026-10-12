#!/usr/bin/env node
/**
 * Runs every scripts/**\/*.test.js under `node --test` (bw-ezrv). Node 20 (CI) has no glob support in
 * `node --test`, and passing a directory would also run non-test .js helpers, so the files are listed here.
 *
 *   npm run test:scripts
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createTestEnv, snapshotLeaks, assertNoLeaks } = require('./test-env.js');

function find(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return find(p);
    return e.name.endsWith('.test.js') ? [p] : [];
  });
}

const files = find(__dirname).sort();
console.log(`running ${files.length} script test files`);
// Sealed-off run (bw-qhru.2): allowlisted env, per-run HOME/TEMP, leak check afterwards.
const before = snapshotLeaks();
const sealed = createTestEnv();
// nodeEnv preloads scripts/leak-hook.js, so bw-* entries the tests create in the real temp are attributed to them (bw-snxn).
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env: sealed.nodeEnv });
console.log(`sealed test environment: ${sealed.cleanup()} bw-* scratch folder(s) created in the run temp, removed with it`);
let status = r.status === null ? 1 : r.status;
try {
  assertNoLeaks(before, { ownWrites: sealed.ownWrites() });
} catch (e) {
  console.error(e.message);
  status = 1;
}
process.exit(status);
