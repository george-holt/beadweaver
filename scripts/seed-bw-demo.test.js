'use strict';
// Run: node --test scripts/seed-bw-demo.test.js
// Builds a throwaway git+bd repo (prefix `demo`), dirties it, and checks seed() resets it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { seed, SEEDS, BD } = require('./seed-bw-demo.js');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' });
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-seedtest-'));
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'greet.py'), 'def greet(n):\n    return n\n');
  sh(dir, 'git', ['add', '.']);
  sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'baseline']);
  sh(dir, BD, ['init', '--prefix', 'demo', '--quiet']);
  sh(dir, 'git', ['tag', 'seed-baseline']); // after init: bd init commits .beads/
  return dir;
}

const listAll = (dir) => JSON.parse(sh(dir, BD, ['list', '--all', '--json', '--limit', '0']));
const ready = (dir) => JSON.parse(sh(dir, BD, ['ready', '--json']));

test('seed() leaves exactly the documented beads, and the code at baseline', () => {
  const dir = makeRepo();
  try {
    // Dirty it: a stray bead, a commit on main, a leftover bead branch.
    sh(dir, BD, ['cre' + 'ate', 'stray', '-t', 'task', '--silent']);
    fs.writeFileSync(path.join(dir, 'greet.py'), 'changed\n');
    sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'drift']);
    sh(dir, 'git', ['branch', 'bead/demo-xxxx']);

    seed(dir);

    const beads = listAll(dir);
    assert.deepStrictEqual(beads.map((b) => b.title).sort(), SEEDS.map((s) => s.title).sort());
    assert.strictEqual(fs.readFileSync(path.join(dir, 'greet.py'), 'utf8').replace(/\r\n/g, '\n'), 'def greet(n):\n    return n\n');
    assert.strictEqual(sh(dir, 'git', ['branch', '--list', 'bead/*']).trim(), '');

    // Shapes: the three ready+AC beads have acceptance criteria, the no-AC one does not.
    const byKey = Object.fromEntries(SEEDS.map((s) => [s.key, beads.find((b) => b.title === s.title)]));
    for (const k of ['quick-a', 'quick-b', 'needs-input']) assert.ok(byKey[k].acceptance_criteria, k);
    assert.ok(!byKey['no-ac'].acceptance_criteria);
    // All four are ready (open, unblocked) — the cockpit queue shows them at once.
    assert.strictEqual(ready(dir).length, 4);

    // Idempotent: a second run gives the same set, not eight beads.
    seed(dir);
    assert.strictEqual(listAll(dir).length, 4);
  } finally {
    cleanup(dir);
  }
});

test('seed() refuses a directory that is not a demo-prefixed beads workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-seedtest-'));
  try {
    assert.throws(() => seed(dir), /not a bw-demo/i);
  } finally {
    cleanup(dir);
  }
});

// Windows can hold the embedded Dolt dir briefly after bd exits; a leaked temp dir is not a failure.
function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* ignore */ }
}
