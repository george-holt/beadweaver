'use strict';
// Run: node --test scripts/kit/build-plugin.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPlugin, HOOKS } = require('./build-plugin.js');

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

// A fixture dispatch dir, so these tests do not depend on the real merge-gate.js/handoff.js content.
function makeDispatch() {
  const dispatch = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatchsrc-'));
  write(dispatch, 'merge-gate.js', 'merge gate source\n');
  write(dispatch, 'handoff.js', 'handoff source\n');
  return dispatch;
}

function makeOut() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kitplugin-'));
}

test('AC2: builds the manifest, the kit commands and policy, and the merge gate hook, unmodified', () => {
  const kit = makeKit();
  const dispatch = makeDispatch();
  const out = path.join(makeOut(), 'plugin');
  buildPlugin(kit, out, dispatch);

  const manifest = JSON.parse(fs.readFileSync(path.join(out, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.strictEqual(manifest.name, 'beadweaver-kit');

  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(out, 'hooks', 'hooks.json'), 'utf8')), HOOKS);
  assert.match(HOOKS.hooks.PreToolUse[0].hooks[0].command, /\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/merge-gate\.js/);
  assert.strictEqual(HOOKS.hooks.PreToolUse[0].matcher, 'Bash|PowerShell');

  assert.strictEqual(fs.readFileSync(path.join(out, 'commands', 'bead.md'), 'utf8'), 'bead command\n');
  assert.strictEqual(fs.readFileSync(path.join(out, 'commands', 'plan-epic.md'), 'utf8'), 'plan-epic command\n');
  assert.strictEqual(fs.readFileSync(path.join(out, 'POLICY.md'), 'utf8'), 'policy text\n');
  assert.strictEqual(fs.readFileSync(path.join(out, 'hooks', 'merge-gate.js'), 'utf8'), 'merge gate source\n');
  assert.strictEqual(fs.readFileSync(path.join(out, 'hooks', 'handoff.js'), 'utf8'), 'handoff source\n');

  assert.ok(!fs.existsSync(path.join(out, 'agents')), 'only commands/, POLICY.md and hooks/ are shipped');
  assert.ok(!fs.existsSync(path.join(out, 'hooks', 'bd-claim.js')), 'only merge-gate.js and handoff.js are shipped from dispatch/');
});

test('a stale file from a previous build is removed (buildPlugin replaces outDir wholesale)', () => {
  const kit = makeKit();
  const dispatch = makeDispatch();
  const out = path.join(makeOut(), 'plugin');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'stale.md'), 'leftover from an earlier kit/\n');
  buildPlugin(kit, out, dispatch);
  assert.ok(!fs.existsSync(path.join(out, 'stale.md')));
});

test('plugin isolation: rebuilding from an edited kit/ changes the next build, but never a build already on disk', () => {
  const kit = makeKit();
  const dispatch = makeDispatch();
  const outRoot = makeOut();
  const pinned = path.join(outRoot, 'pinned', 'plugin');
  buildPlugin(kit, pinned, dispatch);
  const before = fs.readFileSync(path.join(pinned, 'commands', 'bead.md'), 'utf8');

  // A bead worktree editing its own copy of kit/ (a different directory entirely) must never reach a plugin
  // already built from this checkout's kit/ -- the pinned extension install keeps what it built, byte for byte.
  write(kit, 'commands/bead.md', 'edited in a worktree\n');
  assert.strictEqual(fs.readFileSync(path.join(pinned, 'commands', 'bead.md'), 'utf8'), before);

  const rebuilt = path.join(outRoot, 'rebuilt', 'plugin');
  buildPlugin(kit, rebuilt, dispatch);
  assert.strictEqual(fs.readFileSync(path.join(rebuilt, 'commands', 'bead.md'), 'utf8'), 'edited in a worktree\n');
  assert.strictEqual(fs.readFileSync(path.join(pinned, 'commands', 'bead.md'), 'utf8'), before, 'the already-built plugin is still untouched');
});

test('merge gate source: rebuilding from an edited merge-gate.js changes the next build, but never a build already on disk (bw-jhhv.2)', () => {
  const kit = makeKit();
  const dispatch = makeDispatch();
  const outRoot = makeOut();
  const pinned = path.join(outRoot, 'pinned', 'plugin');
  buildPlugin(kit, pinned, dispatch);
  const before = fs.readFileSync(path.join(pinned, 'hooks', 'merge-gate.js'), 'utf8');
  assert.strictEqual(before, 'merge gate source\n');

  // A bead worktree editing its own copy of scripts/dispatch/merge-gate.js (the thing this bead is about)
  // must never reach a plugin already built from this checkout's scripts/dispatch/ -- the pinned extension
  // install keeps what it built, byte for byte.
  write(dispatch, 'merge-gate.js', 'edited in a worktree\n');
  assert.strictEqual(fs.readFileSync(path.join(pinned, 'hooks', 'merge-gate.js'), 'utf8'), before);

  const rebuilt = path.join(outRoot, 'rebuilt', 'plugin');
  buildPlugin(kit, rebuilt, dispatch);
  assert.strictEqual(fs.readFileSync(path.join(rebuilt, 'hooks', 'merge-gate.js'), 'utf8'), 'edited in a worktree\n');
  assert.strictEqual(fs.readFileSync(path.join(pinned, 'hooks', 'merge-gate.js'), 'utf8'), before, 'the already-built plugin is still untouched');
});
