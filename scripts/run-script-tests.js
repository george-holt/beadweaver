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

function find(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return find(p);
    return e.name.endsWith('.test.js') ? [p] : [];
  });
}

const files = find(__dirname).sort();
console.log(`running ${files.length} script test files`);
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
