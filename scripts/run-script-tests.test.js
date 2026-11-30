'use strict';
// bw-qhkb.3 AC1: a tooling test that starts a process fails in the unit run and says where it belongs.
// Drives the real runner (a child process, so this file is integration) against fixture test files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RUNNER = path.join(__dirname, 'run-script-tests.js');
const MOVE = /move its file from "unit" to "integration" in scripts\/script-test-tiers\.json/;

function runFixtures(files, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tiers-fixture-'));
  try {
    const paths = Object.entries(files).map(([name, body]) => {
      const p = path.join(dir, name);
      fs.writeFileSync(p, body);
      return p;
    });
    const env = { ...process.env, BW_SCRIPT_TEST_FILES: paths.join(','), BW_NO_CACHE: '1', BW_RUN_LOG_FILE: path.join(dir, 'runs.jsonl'), BW_QUARANTINE_FILE: path.join(dir, 'no-quarantine.json'), BW_QUARANTINE_BEAD_STATUS: '{}' };
    for (const k of ['BW_TEST_LOG_DISABLE', 'BW_RUN_RESULT_FILE', 'BW_RUN_INPUTS_HASH', 'BW_RUN_LOG_TIER', 'BW_RUN_LOG_COMMAND', 'BW_TEST_GREP']) delete env[k];
    const r = spawnSync(process.execPath, [RUNNER, ...args], { env, encoding: 'utf8', timeout: 120000 });
    return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const SPAWNS = "const t = require('node:test'); const cp = require('node:child_process');\nt('starts a process', () => { cp.execFileSync(process.execPath, ['-e', '0']); });\n";
const SWALLOWS = "const t = require('node:test'); const cp = require('node:child_process');\nt('swallows the guard', () => { try { cp.spawnSync(process.execPath, ['-e', '0']); } catch {} });\n";
const PURE = "require('node:test')('starts nothing', () => {});\n";

test('AC1: in the unit run a test that starts a process fails, and the output says it belongs in the integration list', () => {
  const r = runFixtures({ 'spawns.test.js': SPAWNS }, ['--unit']);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /unit tests may not start processes: move this tooling test file from "unit" to "integration" in scripts\/script-test-tiers\.json/);
  assert.match(r.out, MOVE);
});

test('AC1: a test that swallows the guard error still fails the unit run, naming the file', () => {
  const r = runFixtures({ 'swallows.test.js': SWALLOWS }, ['--unit']);
  assert.notEqual(r.status, 0);
  assert.match(r.out, MOVE);
  assert.match(r.out, /swallows\.test\.js/);
});

test('AC1: a test that starts nothing passes the unit run', () => {
  const r = runFixtures({ 'pure.test.js': PURE }, ['--unit']);
  assert.equal(r.status, 0, r.out);
});

test('the same process-starting test passes the integration run (no guard there)', () => {
  const r = runFixtures({ 'spawns.test.js': SPAWNS }, []);
  assert.equal(r.status, 0, r.out);
});
