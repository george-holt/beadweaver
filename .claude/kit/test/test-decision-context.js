#!/usr/bin/env node
'use strict';

/*
 * Tests for scripts/decision-context.js and the decisions/components schema in lib/kit-config.js (bw-tvqe.2).
 * Run: node kit/test/test-decision-context.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'decision-context.js');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

// Removed when the run exits, pass or fail (bw-qtsp: kit tests run outside the sealed temp, so these piled up).
const dirs = [];
process.on('exit', () => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

function repo(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-dctx-'));
  dirs.push(dir);
  if (config !== undefined) {
    fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify(config));
  }
  return dir;
}
function run(dir, ...files) {
  const r = spawnSync('node', [SCRIPT, ...files], { cwd: dir, encoding: 'utf8' });
  return { code: r.status, out: r.stdout.split('\n').filter(Boolean), err: r.stderr };
}

const components = [
  { name: 'dispatch', spec: 'docs/design/dispatch-views.md', paths: ['src/dispatch/**'] },
  { name: 'cockpit', spec: 'docs/design/architecture.md', paths: ['src/**/*.ts'] },
  { name: 'kit', spec: 'docs/design/kit.md', paths: ['kit/**'] },
];

test('a path inside one component prints that spec page plus the log', () => {
  const r = run(repo({ components }), 'kit/hooks/x.js');
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.out, ['docs/decisions.md', 'docs/design/kit.md']);
});

test('a path matching two components prints both spec pages once each', () => {
  const r = run(repo({ components }), 'src/dispatch/a.ts', 'src/dispatch/b.ts');
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.out, ['docs/decisions.md', 'docs/design/dispatch-views.md', 'docs/design/architecture.md']);
});

test('an unmapped path prints only the log', () => {
  const r = run(repo({ components }), 'README.md');
  assert.deepStrictEqual(r.out, ['docs/decisions.md']);
});

test('no kit config prints the default log path', () => {
  const r = run(repo(), 'anything.js');
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.out, ['docs/decisions.md']);
});

test('decisions.log overrides the default', () => {
  const r = run(repo({ decisions: { log: 'docs/log.md' } }), 'x');
  assert.deepStrictEqual(r.out, ['docs/log.md']);
});

test('backslash paths match', () => {
  const r = run(repo({ components }), 'kit\\hooks\\x.js');
  assert.deepStrictEqual(r.out, ['docs/decisions.md', 'docs/design/kit.md']);
});

test('malformed components entry fails naming the offending key', () => {
  for (const [bad, key] of [
    [[{ name: 'a', paths: ['x'] }], 'components[0].spec'],
    [[{ name: 'a', spec: 's', paths: 'x' }], 'components[0].paths'],
    [[{ spec: 's', paths: ['x'] }], 'components[0].name'],
    [{ not: 'a list' }, 'components'],
  ]) {
    const r = run(repo({ components: bad }), 'x');
    assert.notStrictEqual(r.code, 0, `should fail for ${key}`);
    assert.ok(r.err.includes(key), `stderr should name ${key}: ${r.err}`);
  }
});

test('config schema defaults and validation', () => {
  const { decisionsConfig } = require(path.resolve(__dirname, '..', 'hooks', 'lib', 'kit-config'));
  assert.deepStrictEqual(decisionsConfig({}), { log: 'docs/decisions.md', archive: [], maxEntries: 40 });
  assert.strictEqual(decisionsConfig({ decisions: { maxEntries: 10, archive: ['a/**'] } }).maxEntries, 10);
  assert.throws(() => decisionsConfig({ decisions: { maxEntries: 'x' } }), /decisions\.maxEntries/);
  assert.throws(() => decisionsConfig({ decisions: { archive: 'a' } }), /decisions\.archive/);
});

process.exit(failed ? 1 : 0);
