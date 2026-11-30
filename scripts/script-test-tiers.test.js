'use strict';
// bw-qhkb.3 AC2: every tooling test file runs in exactly one category. Starts git, so this file is itself integration.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readTiers, listedFiles, REPO_ROOT } = require('./script-test-tiers.js');

const tracked = () =>
  execFileSync('git', ['ls-files', '--', 'scripts/**/*.test.js', 'scripts/*.test.js'], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .sort();

test('AC2: unit and integration are disjoint and together are exactly the tracked scripts/**/*.test.js', () => {
  const { unit, integration } = readTiers();
  const both = unit.filter((f) => integration.includes(f));
  assert.deepEqual(both, [], `in both lists: ${both.join(', ')}`);
  assert.equal(new Set(unit).size, unit.length, 'a file is listed twice in unit');
  assert.equal(new Set(integration).size, integration.length, 'a file is listed twice in integration');
  const listed = [...unit, ...integration].sort();
  const files = tracked();
  const missing = files.filter((f) => !listed.includes(f));
  const stale = listed.filter((f) => !files.includes(f));
  assert.deepEqual(missing, [], `tooling test files in neither list (add them to scripts/script-test-tiers.json, or run node scripts/sort-script-tests.js --write): ${missing.join(', ')}`);
  assert.deepEqual(stale, [], `listed but not tracked by git: ${stale.join(', ')}`);
});

test('the files on disk are the tracked files (no untracked test file hides from both lists)', () => {
  assert.deepEqual(listedFiles(), tracked());
});
