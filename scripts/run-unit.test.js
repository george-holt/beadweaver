'use strict';
// Run: node --test scripts/run-unit.test.js
// bw-qhkb.2: `npm test` is the plain-node unit tier and never launches VS Code; the extension-host half has its own command.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { buildSteps } = require('./run-unit.js');
const { mochaFileArgs } = require('./run-unit-node.js');

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const launchesVscode = (argv) => argv.some((a) => /runTest|quiet-launch/.test(String(a)));

test('npm test runs only plain-node steps: nothing launches VS Code', () => {
  assert.strictEqual(pkg.scripts.test, 'node scripts/run-unit.js');
  for (const args of [[], ['--grep', 'x']]) {
    const steps = buildSteps(args, 'node');
    assert.ok(steps.length >= 1);
    for (const s of steps) assert.ok(!launchesVscode(s.argv), `${s.name} must not launch VS Code: ${s.argv.join(' ')}`);
  }
  assert.deepStrictEqual(buildSteps([], 'node').map((s) => path.basename(s.argv[0])), ['run-unit-node.js', 'run-script-tests.js']);
});

test('--grep narrows the node half and skips the tooling step', () => {
  const steps = buildSteps(['--grep', 'x'], 'node');
  assert.deepStrictEqual(steps.map((s) => path.basename(s.argv[0])), ['run-unit-node.js']);
  assert.deepStrictEqual(steps[0].argv.slice(1), ['--grep', 'x']);
});

// bw-ghwn: absolute paths from a temp checkout passed Windows' 32,767-character command line, and mocha never started.
test('the node half names its files relative to the repo, so the command line does not grow with the checkout path', () => {
  const root = path.resolve(__dirname, '..');
  const rel = 'out/test/suite/dispatch/a.test.js';
  assert.deepStrictEqual(mochaFileArgs([{ abs: path.join(root, rel) }]), [path.normalize(rel)]);
});

test('the VS Code tests keep their own command, and test:all and test:coverage still run everything', () => {
  assert.match(pkg.scripts['test:integration-host'], /quiet-launch\.js node \.\/out\/test\/runTest\.js --tier=unit$/);
  assert.strictEqual(pkg.scripts['test:unit-host'], undefined);
  assert.match(pkg.scripts['test:all'], /--tier=all/);
  assert.match(pkg.scripts['test:coverage'], /--tier=all/);
});

test('the default merge gate of check-main-health still runs the VS Code half', () => {
  const src = fs.readFileSync(path.join(__dirname, 'dispatch', 'check-main-health.js'), 'utf8');
  const m = /const DEFAULT_CMDS = (\[[^\]]*\]);/.exec(src);
  assert.ok(m, 'DEFAULT_CMDS not found');
  const cmds = JSON.parse(m[1].replace(/'/g, '"'));
  assert.deepStrictEqual(cmds, ['npm run compile', 'npm test', 'npm run test:integration-host']);
});
