'use strict';
// The plain-node unit run's wall-clock limit (bw-pxaz): a fixture file that never ends is killed, named, and the run exits non-zero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runLimited, limitMs, DEFAULT_LIMIT_MS, LIMIT_ENV } = require('./wall-clock-limit.js');

const MOCHA_BIN = require.resolve('mocha/bin/mocha.js');

function fixtures() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-wall-clock-'));
  const write = (name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, body); return f; };
  const reporter = write('reporter.js', [
    "const Spec = require('" + path.dirname(MOCHA_BIN).replace(/\\/g, '/') + "/../lib/reporters/spec.js');",
    "const { trackFileProgress } = require('" + path.join(__dirname, 'wall-clock-limit.js').replace(/\\/g, '/') + "');",
    'module.exports = class extends Spec { constructor(runner, o) { super(runner, o); trackFileProgress(runner); } };',
  ].join('\n'));
  const ok = write('a-ok.test.js', "suite('ok', () => { test('passes', () => {}); });");
  // A synchronous loop: mocha's own --timeout cannot interrupt it, which is the hang the limit exists for.
  const hang = write('b-hang.test.js', "suite('hang', () => { test('never ends', () => { for (;;) {} }); });");
  const later = write('c-later.test.js', "suite('later', () => { test('would pass', () => {}); });");
  return { dir, reporter, files: [ok, hang, later], ok, hang, later };
}

test('kills a never-ending unit file, names it, exits non-zero, within seconds', () => {
  const fx = fixtures();
  try {
    const started = Date.now();
    const r = runLimited(
      [MOCHA_BIN, '--ui', 'tdd', '--exit', '--reporter', fx.reporter, ...fx.files],
      { files: fx.files, progressFile: path.join(fx.dir, 'progress.log'), limitMs: 3000, cwd: fx.dir, env: { ...process.env } },
    );
    const elapsed = Date.now() - started;
    assert.strictEqual(r.timedOut, true);
    assert.notStrictEqual(r.status, 0, 'a killed run exits non-zero');
    assert.ok(elapsed < 15000, `killed within seconds, took ${elapsed} ms`);
    assert.deepStrictEqual(r.unfinished.inFlight, [fx.hang]);
    assert.deepStrictEqual(r.unfinished.notStarted, [fx.later]);
    assert.match(r.message, /3000 ms wall-clock limit/);
    assert.match(r.message, /running when killed:\s+b-hang\.test\.js/);
    assert.match(r.message, /c-later\.test\.js/);
    assert.doesNotMatch(r.message, /a-ok\.test\.js/, 'a file that finished is not named');
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('a run that finishes inside the limit is not killed and keeps its own exit code', () => {
  const fx = fixtures();
  try {
    const r = runLimited(
      [MOCHA_BIN, '--ui', 'tdd', '--exit', '--reporter', fx.reporter, fx.ok],
      { files: [fx.ok], progressFile: path.join(fx.dir, 'progress.log'), limitMs: 20000, cwd: fx.dir, env: { ...process.env } },
    );
    assert.strictEqual(r.timedOut, false);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.message, '');
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('a mocha that cannot be started says why instead of failing silently (bw-ghwn)', () => {
  const r = runLimited(['x'.repeat(5_000_000)], { files: [], progressFile: path.join(os.tmpdir(), 'bw-wall-clock-unused.log'), limitMs: 10_000 });
  assert.strictEqual(r.status, 1);
  assert.match(r.message, /could not start: .*(E2BIG|ENAMETOOLONG)/);
});

test('limitMs: five minutes by default, overridable by BW_UNIT_NODE_LIMIT_MS, bad values refused', () => {
  assert.strictEqual(DEFAULT_LIMIT_MS, 300000);
  assert.strictEqual(limitMs({}), DEFAULT_LIMIT_MS);
  assert.strictEqual(limitMs({ [LIMIT_ENV]: '1500' }), 1500);
  assert.throws(() => limitMs({ [LIMIT_ENV]: 'soon' }), /positive integer/);
  assert.throws(() => limitMs({ [LIMIT_ENV]: '0' }), /positive integer/);
});
