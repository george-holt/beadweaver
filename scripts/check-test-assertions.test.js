'use strict';
// Run: node --test scripts/check-test-assertions.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scanSource } = require('./check-test-assertions.js');

const SCRIPT = path.resolve(__dirname, 'check-test-assertions.js');
const REPO_ROOT = path.resolve(__dirname, '..');

function makeTestDir(files) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-asserts-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function run(dir) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    return { status: 0, stdout };
  } catch (e) {
    return { status: e.status, stdout: e.stdout };
  }
}

function withDir(files, fn) {
  const dir = makeTestDir(files);
  try {
    fn(run(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('an assertion-free test fails the check, naming the file, line and test', () => {
  withDir({ 'a.test.ts': "suite('s', () => {\n  test('does work but checks nothing', () => {\n    doWork();\n  });\n});\n" }, ({ status, stdout }) => {
    assert.strictEqual(status, 1, stdout);
    assert.match(stdout, /a\.test\.ts:2: does work but checks nothing/);
  });
});

test('a test whose body has a regex literal containing braces passes (parsed, not brace-counted)', () => {
  const body = "test('matches braces', () => {\n  const re = /\\{[^}]*\\}/;\n  const other = /}}}/;\n  assert.match('{x}', re);\n  void other;\n});\n";
  withDir({ 'b.test.ts': body }, ({ status, stdout }) => {
    assert.strictEqual(status, 0, stdout);
  });
});

test('a regex literal with braces does not hide a later assertion-free test', () => {
  const src = "test('one', () => {\n  assert.ok(/}/.test('}'));\n});\ntest('two', () => {\n  run();\n});\n";
  assert.deepStrictEqual(scanSource('c.test.ts', src).map((v) => v.name), ['two']);
});

test('a marked does-not-throw test passes', () => {
  withDir({ 'd.test.ts': "test('construction is safe', () => {\n  // asserts: does not throw\n  new Thing();\n});\n" }, ({ status, stdout }) => {
    assert.strictEqual(status, 0, stdout);
  });
});

test('assertions in any form count: assert(), expect(), an assert* helper, a same-file helper, a top-level throw', () => {
  const src = [
    "test('a', () => { assert(x); });",
    "test('b', () => { expect(x).toBe(1); });",
    "test('c', () => { assertNoLeaks(); });",
    "function check(v) { assert.strictEqual(v, 1); }",
    "test('d', () => { check(1); });",
    "test('e', () => { if (!ok) throw new Error('bad'); });",
    "test('f', async () => { await assert.rejects(p); });",
  ].join('\n');
  assert.deepStrictEqual(scanSource('e.test.ts', src), []);
});

test('a throw inside a stub is not an assertion; a helper with no assertion is not one either', () => {
  const src = [
    "function helper() { doWork(); }",
    "test('stub', async () => { const run = async () => { throw new Error('boom'); }; await use(run); });",
    "test('helper', () => { helper(); });",
  ].join('\n');
  assert.deepStrictEqual(scanSource('f.test.ts', src).map((v) => v.name), ['stub', 'helper']);
});

// The modifiers are spliced in so this file never carries a literal skip/only marker, which
// verify's test-integrity check (src/dispatch/verify.ts SKIP_MARKER/ONLY_MARKER) would flag.
test('only/skip modifiers on test/it are checked; a RegExp .test() call is not a test', () => {
  const src = [
    'it' + ".skip('skipped', () => { work(); });",
    'test' + ".only('focused', () => { work(); });",
    "const m = /x/.test('x');",
  ].join('\n');
  assert.deepStrictEqual(scanSource('g.test.ts', src).map((v) => v.name), ['skipped', 'focused']);
});

test('the real src/test suite has no assertion-free test (bw-jztx.2 fixed the hits)', () => {
  const { status, stdout } = run(path.join(REPO_ROOT, 'src', 'test'));
  assert.strictEqual(status, 0, stdout);
});
