'use strict';
// Run: node --test scripts/unit-vscode-walk.test.js
// bw-jkug: test selection runs this walk on the extension host, so it must not go back to disk for a file per test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { classify } = require('./unit-vscode-walk.js');

test('classify reads each compiled file once, however many tests reach it', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vscode-walk-'));
  const put = (rel, body) => {
    const file = path.join(out, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  put('shared.js', `require('./leaf');`);
  put('leaf.js', '');
  put('host.js', `require('vscode');`);
  put('test/suite/a.test.js', `require('../../shared');`);
  put('test/suite/b.test.js', `require('../../shared');`);
  put('test/suite/c.test.js', `require('../../shared'); require('../../host');`);

  const reads = new Map();
  const real = fs.readFileSync;
  fs.readFileSync = (file, ...rest) => {
    reads.set(file, (reads.get(file) || 0) + 1);
    return real(file, ...rest);
  };
  try {
    const { rows } = classify(out);
    assert.deepStrictEqual(rows.map((r) => [r.file, r.needsVscode, r.via]), [
      ['test/suite/a.test.js', false, []],
      ['test/suite/b.test.js', false, []],
      ['test/suite/c.test.js', true, [path.relative(path.resolve(__dirname, '..', 'out'), path.join(out, 'host.js')).split(path.sep).join('/')]],
    ]);
    assert.deepStrictEqual([...reads.values()].filter((n) => n > 1), [], 'a file was read more than once');
    // A second call sees the files as they are now: verify compiles each merged tree afresh.
    put('leaf.js', `require('vscode');`);
    assert.strictEqual(classify(out).needs.length, 3);
  } finally {
    fs.readFileSync = real;
    fs.rmSync(out, { recursive: true, force: true });
  }
});
