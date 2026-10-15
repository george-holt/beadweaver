'use strict';
// Run: node --test scripts/kit/build-plugin.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPlugin } = require('./build-plugin.js');

function write(root, rel, text) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

// A fixture kit, so these tests do not depend on the real kit content.
function makeKit() {
  const kit = fs.mkdtempSync(path.join(os.tmpdir(), 'kitsrc-'));
  write(kit, 'POLICY.md', 'policy text\n');
  write(kit, 'commands/bead.md', 'bead command\n');
  write(kit, 'commands/plan-epic.md', 'plan-epic command\n');
  write(kit, 'agents/checker.md', 'not a command: must not be copied\n');
  write(kit, 'hooks/bd-claim.js', 'module.exports = {};\n');
  return kit;
}

function makeOut() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kitplugin-'));
}

test('AC2: builds the manifest, an empty hook registry, and the kit commands and policy, unmodified', () => {
  const kit = makeKit();
  const out = path.join(makeOut(), 'plugin');
  buildPlugin(kit, out);

  const manifest = JSON.parse(fs.readFileSync(path.join(out, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.strictEqual(manifest.name, 'beadweaver-kit');

  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(out, 'hooks', 'hooks.json'), 'utf8')), { hooks: {} });

  assert.strictEqual(fs.readFileSync(path.join(out, 'commands', 'bead.md'), 'utf8'), 'bead command\n');
  assert.strictEqual(fs.readFileSync(path.join(out, 'commands', 'plan-epic.md'), 'utf8'), 'plan-epic command\n');
  assert.strictEqual(fs.readFileSync(path.join(out, 'POLICY.md'), 'utf8'), 'policy text\n');

  assert.ok(!fs.existsSync(path.join(out, 'agents')), 'only commands/ and POLICY.md are shipped by this bead');
  assert.ok(!fs.existsSync(path.join(out, 'hooks', 'bd-claim.js')), 'no hook scripts are shipped yet (bw-jhhv.2 adds the merge gate)');
});

test('a stale file from a previous build is removed (buildPlugin replaces outDir wholesale)', () => {
  const kit = makeKit();
  const out = path.join(makeOut(), 'plugin');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'stale.md'), 'leftover from an earlier kit/\n');
  buildPlugin(kit, out);
  assert.ok(!fs.existsSync(path.join(out, 'stale.md')));
});

test('plugin isolation: rebuilding from an edited kit/ changes the next build, but never a build already on disk', () => {
  const kit = makeKit();
  const outRoot = makeOut();
  const pinned = path.join(outRoot, 'pinned', 'plugin');
  buildPlugin(kit, pinned);
  const before = fs.readFileSync(path.join(pinned, 'commands', 'bead.md'), 'utf8');

  // A bead worktree editing its own copy of kit/ (a different directory entirely) must never reach a plugin
  // already built from this checkout's kit/ -- the pinned extension install keeps what it built, byte for byte.
  write(kit, 'commands/bead.md', 'edited in a worktree\n');
  assert.strictEqual(fs.readFileSync(path.join(pinned, 'commands', 'bead.md'), 'utf8'), before);

  const rebuilt = path.join(outRoot, 'rebuilt', 'plugin');
  buildPlugin(kit, rebuilt);
  assert.strictEqual(fs.readFileSync(path.join(rebuilt, 'commands', 'bead.md'), 'utf8'), 'edited in a worktree\n');
  assert.strictEqual(fs.readFileSync(path.join(pinned, 'commands', 'bead.md'), 'utf8'), before, 'the already-built plugin is still untouched');
});
