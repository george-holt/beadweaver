'use strict';
// Run: node --test scripts/vscode-done-watch.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DONE_ENV, signalDone, untilDone } = require('./vscode-done-watch.js');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-done-watch-')), 'done.json');
const never = () => new Promise(() => {});

test('signalDone writes the verdict only where a launcher asked for it', () => {
  const file = tmp();
  signalDone(true, {});
  assert.ok(!fs.existsSync(file));
  signalDone(false, { [DONE_ENV]: file });
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).ok, false);
});

test('off macOS the run promise is returned untouched', () => {
  const p = never();
  assert.strictEqual(untilDone(p, tmp(), { platform: 'win32' }), p);
});

test('on macOS a done file ends a run whose window never closes, after the grace period', async () => {
  const file = tmp();
  const state = {};
  const started = Date.now();
  setTimeout(() => signalDone(true, { [DONE_ENV]: file }), 30);
  await untilDone(never(), file, { platform: 'darwin', graceMs: 60, pollMs: 10, state });
  assert.ok(state.orphaned);
  assert.ok(Date.now() - started >= 80, 'waited for the grace period after the file appeared');
});

test('on macOS a failed verdict rejects, and a window that closes first wins with no orphan', async () => {
  const file = tmp();
  signalDone(false, { [DONE_ENV]: file });
  await assert.rejects(untilDone(never(), file, { platform: 'darwin', graceMs: 0, pollMs: 10 }), /tests failed/);
  const state = {};
  const closed = new Promise((r) => setTimeout(() => r('exit'), 20));
  assert.strictEqual(await untilDone(closed, tmp(), { platform: 'darwin', graceMs: 0, pollMs: 10, state }), 'exit');
  assert.ok(!state.orphaned);
});
