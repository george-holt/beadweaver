'use strict';
// Run: node --test scripts/kit/kit-location.test.js
//
// bw-typq: a checkout whose folder is named "beadweaver" (CI: /home/runner/work/beadweaver/beadweaver) has
// beadweaver/kit/hooks/lib in its path. That is not a materialized kit (<git-common-dir>/beadweaver/kit/<tree id>/hooks),
// and treating it as one sent hook state to <checkout>/state and config reads past the sandbox's own config.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { beadweaverDir, materializedKitDir, stateDir } = require('../../kit/hooks/lib/kit-location');

test('a checkout folder named beadweaver is not a materialized kit', () => {
  const lib = path.join(path.sep, 'home', 'runner', 'work', 'beadweaver', 'beadweaver', 'kit', 'hooks', 'lib');
  assert.strictEqual(beadweaverDir(lib), null);
});

test('a copy under <git-common-dir>/beadweaver/kit/<tree id>/hooks is a materialized kit', () => {
  const base = path.resolve(path.sep, 'r', '.git', 'beadweaver');
  assert.strictEqual(beadweaverDir(path.join(base, 'kit', 'abc123', 'hooks', 'lib')), base);
});

test('this checkout is not treated as materialized: state falls back, no config redirect', () => {
  assert.strictEqual(materializedKitDir(), null);
  assert.strictEqual(stateDir('fallback'), 'fallback');
});
