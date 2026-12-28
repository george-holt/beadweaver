'use strict';
// Run: node --test scripts/kit/kit-location.test.js
//
// bw-typq: a checkout whose folder is named "beadweaver" (CI: /home/runner/work/beadweaver/beadweaver) has
// beadweaver/kit/hooks/lib in its path. That is not a materialized kit (<git-common-dir>/beadweaver/kit/<tree id>/hooks),
// and treating it as one sent hook state to <checkout>/state and config reads past the sandbox's own config.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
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

// bw-vbhm: the stamp is the file that turned up in <checkout>/state. The hooks are copied into a sandbox
// checkout named "beadweaver" so a regression writes there, never into a real checkout.
test('in a checkout named beadweaver, the guard stamp lands under its .claude/kit/hooks/state', (t) => {
  const sandbox = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'kit-location-'));
  t.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
  const checkout = path.join(sandbox, 'beadweaver');
  const hooks = path.join(checkout, 'kit', 'hooks');
  fs.cpSync(path.join(__dirname, '..', '..', 'kit', 'hooks', 'lib'), path.join(hooks, 'lib'), { recursive: true });
  const workspaceDir = path.join(checkout, '.beads');
  fs.mkdirSync(workspaceDir);
  const guardCache = require(path.join(hooks, 'lib', 'guard-cache'));

  guardCache.bumpInvalidation(workspaceDir);

  const stamp = guardCache.stampFile(workspaceDir);
  assert.strictEqual(path.dirname(stamp), path.join(checkout, '.claude', 'kit', 'hooks', 'state'));
  assert.ok(fs.existsSync(stamp), 'the stamp was not written');
  assert.ok(!fs.existsSync(path.join(checkout, 'state')), 'state/ appeared at the checkout root');
});

test('this checkout is not treated as materialized: state falls back, no config redirect', () => {
  assert.strictEqual(materializedKitDir(), null);
  assert.strictEqual(stateDir('fallback'), 'fallback');
});
