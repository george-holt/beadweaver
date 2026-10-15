'use strict';
// Run: node --test scripts/clean-install/run.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('run.js exits non-zero before launching anything when the demo carries a sessionCommand override (bw-phxb.10)', () => {
  const demo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ci-runtest-'));
  try {
    fs.mkdirSync(path.join(demo, '.vscode'));
    const file = path.join(demo, '.vscode', 'settings.json');
    fs.writeFileSync(file, '{ "beadweaver.lite.sessionCommand": "node sleeper.js" }');
    // BW_TEST_LOG_DISABLE: this deliberately-failing fixture run is not a real clean-install run, so
    // it must not append a bogus entry to the shared test-run log.
    const r = spawnSync(process.execPath, [path.join(__dirname, 'run.js'), '--demo', demo, '--no-compile'], { encoding: 'utf8', env: { ...process.env, BW_TEST_LOG_DISABLE: '1' } });
    assert.notStrictEqual(r.status, 0);
    assert.ok(r.stderr.includes(file), r.stderr);
    assert.ok(!/not signed in|claude/i.test(r.stderr.replace(file, '')), 'failed on something other than the preflight: ' + r.stderr);
  } finally {
    fs.rmSync(demo, { recursive: true, force: true });
  }
});
