#!/usr/bin/env node
'use strict';
/**
 * Runs the named test files of one integration subdivision, through that subdivision's own runner (bw-qhkb.5).
 * Verify and the merge queue build `node scripts/run-selected.js <tier> <file>...` from `scripts/select-tests.js`'s
 * answer, so a handoff runs only the integration tests its change reaches.
 *
 *   node scripts/run-selected.js host        src/test/suite/views/x.test.ts ...   (a VS Code window, narrowed to those files)
 *   node scripts/run-selected.js integration src/test/integration/x.test.ts ...   (plain node, real git and bd)
 *   node scripts/run-selected.js kit         kit/test/test-x.js ...               (one process per file, pooled by run-all.js)
 *   node scripts/run-selected.js tooling     scripts/x.test.js ...                (node:test, the files that start processes)
 *
 * Files are repo-relative sources; host and integration are run from their compiled copies in out/ (`npm test`'s pretest
 * builds them). Exit 0 only if every file's run exits 0. `plan` is pure and is what the unit test checks.
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const compiled = (f) => path.join(ROOT, 'out', f.replace(/^src\//, '').replace(/\.ts$/, '.js'));

/** The runs for `tier` and `files`: `[{ argv: string[], env: object }]`, each `node <argv...>` with `env` added. Throws on an unknown tier. */
function plan(tier, files) {
  const list = (abs) => abs.join(',');
  switch (tier) {
    case 'host':
      return [{ argv: [path.join('scripts', 'quiet-launch.js'), 'node', './out/test/runTest.js', '--tier=unit'], env: { BW_TEST_FILES: list(files.map(compiled)) } }];
    case 'integration':
      return [{ argv: [path.join('scripts', 'run-integration.js')], env: { BW_INTEGRATION_FILES: list(files.map(compiled)) } }];
    case 'tooling':
      return [{ argv: [path.join('scripts', 'run-script-tests.js')], env: { BW_SCRIPT_TEST_FILES: list(files.map((f) => path.join(ROOT, f))) } }];
    case 'kit':
      // One pooled run, not one per file: in turn, the whole tier takes 30 minutes, past verify's limit (bw-ylpcq).
      return [{ argv: [path.join('scripts', 'test-slot.js'), 'node', 'kit/test/run-all.js', ...files], env: {} }];
    default:
      throw new Error(`unknown tier "${tier}": expected host, integration, kit or tooling`);
  }
}

function main(argv) {
  const [tier, ...files] = argv.map((a) => a.replace(/\\/g, '/'));
  if (!tier || files.length === 0) {
    console.error('usage: node scripts/run-selected.js <host|integration|kit|tooling> <test file>...');
    return 2;
  }
  let status = 0;
  for (const run of plan(tier, files)) {
    console.log(`run-selected ${tier}: node ${run.argv.join(' ')}`);
    const r = spawnSync(process.execPath, run.argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...run.env } });
    if ((r.status === null ? 1 : r.status) !== 0 && status === 0) status = r.status === null ? 1 : r.status;
  }
  return status;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { plan, main };
