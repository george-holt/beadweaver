'use strict';
// bw-qhkb.3: the guard on a stand-in child_process module, so this file starts nothing and is a unit test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { install, GUARD_MESSAGE, GUARDED } = require('./script-test-guard.js');

test('every guarded function throws a message naming the integration list, and is logged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guard-'));
  const log = path.join(dir, 'hits.log');
  try {
    const mod = Object.fromEntries(GUARDED.map((n) => [n, () => 'started']));
    install(mod, { log });
    for (const name of GUARDED) assert.throws(() => mod[name]('x'), { message: GUARD_MESSAGE }, name);
    assert.match(GUARD_MESSAGE, /integration/);
    assert.match(GUARD_MESSAGE, /scripts\/script-test-tiers\.json/);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, GUARDED.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a hit is logged even when the test swallows the error', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guard-'));
  const log = path.join(dir, 'hits.log');
  try {
    const mod = { spawn: () => 'started' };
    install(mod, { log });
    try {
      mod.spawn('git');
    } catch {
      // swallowed
    }
    assert.match(fs.readFileSync(log, 'utf8'), /\tspawn\t/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the promisified exec form is guarded too', () => {
  const exec = () => 'started';
  exec[promisify.custom] = async () => ({ stdout: 'started' });
  const mod = { exec };
  install(mod, { log: null }); // null, not undefined: undefined falls back to the run's own BW_SCRIPT_GUARD_LOG
  assert.throws(() => promisify(mod.exec)('x'), { message: GUARD_MESSAGE });
});
