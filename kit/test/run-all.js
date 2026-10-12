#!/usr/bin/env node
/**
 * Runs every kit/test/test-*.js as its own process and prints one line per file plus a total.
 * Exits non-zero if any file fails (each file is a standalone script that exits non-zero on failure).
 *
 *   npm run test:kit
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const files = fs.readdirSync(__dirname).filter((f) => /^test-.*\.js$/.test(f)).sort();
let failed = 0;
const suiteStart = Date.now();
const timings = [];
for (const f of files) {
  console.log(`RUN   ${f}  (started ${new Date().toISOString()})`);
  const fileStart = Date.now();
  const r = spawnSync('node', [path.join(__dirname, f)], { encoding: 'utf8', timeout: 600000 });
  const elapsedS = (Date.now() - fileStart) / 1000;
  timings.push({ f, elapsedS });
  const ok = r.status === 0;
  if (!ok) failed++;
  const tail = (r.stdout + r.stderr).trim().split('\n').slice(-1)[0] || '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${f}  ${elapsedS.toFixed(1)}s  ${tail}`);
  if (!ok) console.log((r.stdout + r.stderr).split('\n').filter((l) => /fail|not ok|error/i.test(l)).slice(0, 10).join('\n'));
}
const suiteElapsedS = (Date.now() - suiteStart) / 1000;
const slowest = [...timings].sort((a, b) => b.elapsedS - a.elapsedS).slice(0, 5);
console.log(`\nSlowest files:`);
for (const t of slowest) console.log(`  ${t.elapsedS.toFixed(1)}s  ${t.f}`);
console.log(`\n${files.length - failed}/${files.length} test files passed  (${suiteElapsedS.toFixed(1)}s total)`);
process.exit(failed ? 1 : 0);
