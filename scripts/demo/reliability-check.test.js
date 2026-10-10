'use strict';
// Run: node --test scripts/demo/reliability-check.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('./reliability-check');

function checkout(id, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-test-'));
  fs.mkdirSync(path.join(dir, 'scripted'));
  fs.writeFileSync(path.join(dir, 'scripted', `${id}.md`), body);
  return dir;
}

test('passes by default; fails for a bead in BW_CHECK_FAIL_UNTIL_REVISED until the file has the Revised after note', () => {
  const quiet = (fn) => { const e = console.error; const l = console.log; console.error = console.log = () => {}; try { return fn(); } finally { console.error = e; console.log = l; } };
  const env = { BW_CHECK_FAIL_UNTIL_REVISED: 'demo-r' };
  assert.strictEqual(quiet(() => main({}, checkout('demo-r', '# demo-r\n'))), 0);
  assert.strictEqual(quiet(() => main(env, checkout('demo-r', '# demo-r\n'))), 1);
  assert.strictEqual(quiet(() => main(env, checkout('demo-r', "# demo-r\n\nRevised after the reviewer's note:\nfix\n"))), 0);
  assert.strictEqual(quiet(() => main(env, checkout('demo-other', '# x\n'))), 0, 'other beads are unaffected');
});

test('fails when there is no scripted file to tell the bead by', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-test-'));
  const e = console.error; console.error = () => {};
  try { assert.strictEqual(main({}, dir), 1); } finally { console.error = e; }
});
