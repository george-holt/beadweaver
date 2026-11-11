'use strict';
// Run: node --test scripts/unit-node-split.test.js   (needs out/: `npm run compile:tests`; skipped without it)
// bw-nxhe: the plain-node half of the unit tier keeps the guards the extension-host half has.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const HAS_OUT = fs.existsSync(path.join(ROOT, 'out', 'test', 'suite', 'processGuard.js'));
const MOCHA = require.resolve('mocha/bin/mocha.js');

function mochaOn(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-unit-node-split-'));
  const file = path.join(dir, 'x.test.js');
  fs.writeFileSync(file, `suite('s', () => { test('t', () => { ${body} }); });`);
  try {
    return spawnSync(
      process.execPath,
      [MOCHA, '--ui', 'tdd', '--require', path.join(__dirname, 'vscode-guard.js'), '--require', path.join(__dirname, 'unit-node-setup.js'), file],
      { encoding: 'utf8', env: { ...process.env, BW_TEST_LOG_DISABLE: '1' } },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('classify splits the unit tier into disjoint vscode-needing and vscode-free files', { skip: !HAS_OUT }, () => {
  const { rows, needs, free } = require('./unit-vscode-walk.js').classify();
  assert.ok(free.length > 0 && needs.length > 0);
  assert.strictEqual(free.length + needs.length, rows.length);
  assert.strictEqual(new Set(rows.map((r) => r.abs)).size, rows.length);
  assert.ok(free.every((r) => !r.needsVscode && path.isAbsolute(r.abs)));
});

test('the process guard is on for the whole plain-node run: a unit test that spawns fails by name', { skip: !HAS_OUT }, () => {
  const r = mochaOn(`require('child_process').spawnSync(process.execPath, ['-e', '0']);`);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /unit tests may not start processes/);
});

test('the vscode guard fails a file that loads vscode, naming it', { skip: !HAS_OUT }, () => {
  const r = mochaOn(`require('vscode');`);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /run without VS Code/);
});
