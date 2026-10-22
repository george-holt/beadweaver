'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('bd() spawns with windowsHide (bw-vzhd.19): it polls from inside the extension host, which has no console on Windows', () => {
  const src = fs.readFileSync(path.join(__dirname, 'bd-poll.js'), 'utf8');
  const call = /execFile\(cmd, \[\.\.\.pre, \.\.\.args\], \{[^}]*\}/.exec(src);
  assert.ok(call, 'bd() execFile call not found');
  assert.match(call[0], /windowsHide: true/);
});

// bw-vzhd.14: a poll of N beads was N bd processes, competing with the product's own bd calls for the store (each
// bd process takes the embedded store in turn) and slowing the footage it was there to record.
test('labelsOf reads every listed bead\'s labels in ONE bd call, closed beads included', async () => {
  const calls = [];
  const run = async (cwd, ...args) => {
    calls.push([cwd, ...args]);
    return JSON.stringify([{ id: 'a', labels: ['dispatch-needs-merge'] }, { id: 'b' }]);
  };
  const { labelsOf } = require('./bd-poll.js');
  const labels = await labelsOf('C:/demo', ['a', 'b'], run);
  assert.deepStrictEqual(calls, [['C:/demo', 'list', '--id', 'a,b', '--all', '--brief', '--flat', '--limit', '0', '--json']]);
  assert.deepStrictEqual([...labels], [['a', ['dispatch-needs-merge']], ['b', []]]);
});

/** A PATH dir laid out like an npm global install of @beads/bd: bd.cmd shim, bin/bd.js wrapper, bin/bd.exe. */
function fakeNpmBd() {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-poll-'));
  const bin = path.join(dir, 'node_modules', '@beads', 'bd', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const f of [path.join(dir, 'bd.cmd'), path.join(bin, 'bd.js'), path.join(bin, 'bd.exe')]) fs.writeFileSync(f, '');
  return { dir, exe: path.join(bin, 'bd.exe') };
}

test('bdCommand runs bd.exe directly, not through bd.js (bw-vzhd.19): bd.js re-spawns bd.exe without windowsHide, so a hidden node parent leaves bd.exe to open its own visible console', { skip: process.platform !== 'win32' }, () => {
  const { dir, exe } = fakeNpmBd();
  const saved = process.env.PATH;
  process.env.PATH = dir;
  try {
    const { bdCommand } = require('./bd-poll.js');
    assert.deepStrictEqual(bdCommand(), { cmd: exe, pre: [] });
  } finally {
    process.env.PATH = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
