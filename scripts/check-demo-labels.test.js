'use strict';
// Run: node --test scripts/check-demo-labels.test.js  (bw-jtmm)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { definedLabels, scan } = require('./check-demo-labels.js');

const SCRIPT = path.join(__dirname, 'check-demo-labels.js');

function run(dir) {
  try {
    execFileSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', stdio: 'pipe' });
    return { status: 0, stderr: '' };
  } catch (e) {
    return { status: e.status, stderr: String(e.stderr) };
  }
}

function withScenario(name, text, fn) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-demo-labels-'));
  try {
    fs.writeFileSync(path.join(dir, name), text);
    fn(run(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the labels are read from the source: Needs the user is a group, Waiting on the user is not, Graph is a tab', () => {
  const d = definedLabels();
  assert.deepStrictEqual([...d.groups].sort(), ['Done', 'Needs the user', 'Queued', 'Working']); // Queued is its own group since bw-hfze.8
  assert.ok(d.tabs.has('Graph') && d.tabs.has('Now'));
  assert.ok(!d.tabs.has('Dispatch'));
});

test('a scenario matching "Waiting on the user" fails, naming the file and the string', () => {
  withScenario('stale.demo.ts', "const OPEN = /^(Working|Waiting on the user|Done) \\(/;\n", (r) => {
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /stale\.demo\.ts:1: "Waiting on the user"/);
  });
});

test('a removed tab compared by its label fails, naming the file and the string', () => {
  withScenario('tab.demo.ts', "const t = `[...document.querySelectorAll('button[role=tab]')].find((b) => b.textContent.trim() === 'Dispatch')`;\n", (r) => {
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /tab\.demo\.ts:1: "Dispatch"/);
  });
});

test('a scenario that takes its labels from the constants passes', () => {
  withScenario('ok.demo.ts', "const re = new RegExp(`^(${[G.working, G.needsYou].join('|')}) \\\\(`);\nconst t = `x.trim() === ${JSON.stringify(L)}`;\n", (r) => {
    assert.strictEqual(r.status, 0, r.stderr);
  });
});

test('the real demo scenarios pass', () => {
  assert.strictEqual(run(path.join(__dirname, '..', 'src', 'test', 'demo')).status, 0);
});

test('scan finds a quoted group header too', () => {
  assert.deepStrictEqual(scan("x('Waiting on the user (1)')", definedLabels()).map((f) => f.label), ['Waiting on the user']);
});
