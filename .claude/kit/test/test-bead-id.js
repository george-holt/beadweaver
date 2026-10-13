#!/usr/bin/env node
'use strict';

/*
 * Tests for lib/bead-id.js (generator + validator + `bd create` parser) and
 * bd-create-guard.js (PreToolUse: deny `bd create` without a conformant --id).
 * Spec (bw-7z1): id = 'bw-' + 4 letters from a-z minus o,l,i; child ids are
 * the parent id + '.' + integer. Run: node hooks/test/test-bead-id.js
 */

const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const ids = require(path.join(HOOKS_DIR, 'lib', 'bead-id'));
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

test('alphabet is 23 letters, none of o/l/i, no digits', () => {
  assert.strictEqual(ids.ALPHABET.length, 23);
  assert.ok(!/[oli0-9]/.test(ids.ALPHABET));
});

test('isValidId accepts conformant ids and child ids', () => {
  assert.ok(ids.isValidId('bw-abcd'));
  assert.ok(ids.isValidId('bw-abcd.1'));
  assert.ok(ids.isValidId('bw-abcd.12'));
});

test('isValidId rejects confusables, digits, wrong length, case, bad child', () => {
  for (const bad of ['bw-abco', 'bw-abcl', 'bw-abci', 'bw-ab1d', 'bw-abc', 'bw-abcde',
    'bw-ABCD', 'xx-abcd', 'bw-abcd.', 'bw-abcd.x', 'bw-abcd.1.2x', 'bw-abcd.01a']) {
    assert.ok(!ids.isValidId(bad), `should reject ${bad}`);
  }
});

test('generateId yields conformant ids, retries on collision', () => {
  const taken = new Set(['bw-aaaa']);
  const seq = ['aaaa', 'aaaa', 'bbbb'];
  const rand = () => [...seq.shift()].map((c) => ids.ALPHABET.indexOf(c));
  const id = ids.generateId({ exists: (x) => taken.has(x), randomIndexes: rand });
  assert.strictEqual(id, 'bw-bbbb');
  assert.ok(ids.isValidId(ids.generateId({ exists: () => false })));
});

test('generateId fails loudly after too many collisions', () => {
  assert.throws(() => ids.generateId({ exists: () => true, maxAttempts: 5 }), /collision/i);
});

test('parseCreate: finds --id / --parent, ignores non-create and prose', () => {
  assert.deepStrictEqual(ids.parseCreate('bd create --title=x --id bw-abcd'), [{ id: 'bw-abcd', parent: null }]);
  assert.deepStrictEqual(ids.parseCreate('bd create --id=bw-abcd --parent bw-wxyz'), [{ id: 'bw-abcd', parent: 'bw-wxyz' }]);
  assert.deepStrictEqual(ids.parseCreate('bd create --title=x'), [{ id: null, parent: null }]);
  assert.deepStrictEqual(ids.parseCreate('bd show bw-abcd'), []);
  assert.deepStrictEqual(ids.parseCreate('git commit -m "bd create later"'), []);
});

// Throwaway bd workspaces with different prefixes: the guard is global, so it
// must only enforce in a 'bw' workspace.
const fs = require('fs');
const os = require('os');
function sandbox(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `beadid-${prefix}-`));
  spawnSync('git', ['init', '-q', '.'], { cwd: dir });
  runBd(['init', '--prefix', prefix, '--non-interactive'], { cwd: dir });
  return dir;
}
function withConfig(dir, config) {
  fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify(config));
  return dir;
}
// bw-dtmc: enforcement is keyed on .claude/kit/config.json idFormat, not on the bd issue_prefix.
const BW = withConfig(sandbox('bw'), { idFormat: 'bw' });
const OTHER = sandbox('zz');
const BW_NOCONFIG = sandbox('bw'); // prefix bw, but no kit config: not enforced
const NOWS = fs.mkdtempSync(path.join(os.tmpdir(), 'beadid-none-'));
// Best-effort: on Windows a bd/dolt process can still hold the dir (EBUSY).
process.on('exit', () => {
  for (const d of [BW, OTHER, BW_NOCONFIG, NOWS]) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch { /* leave in tmp */ }
  }
});

function runGuard(command, cwd = BW) {
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-create-guard.js')], {
    input: JSON.stringify({ tool_name: 'Bash', cwd, tool_input: { command } }), encoding: 'utf8',
  });
  const out = r.stdout.trim();
  return out ? JSON.parse(out) : null;
}
const denied = (o) => o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === 'deny';

test('guard denies bd create without --id, pointing at the generator', () => {
  const o = runGuard('bd create --title=x');
  assert.ok(denied(o));
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /bd-id\.js/);
});

test('guard denies a nonconformant --id', () => {
  assert.ok(denied(runGuard('bd create --title=x --id bw-ab1d')));
  assert.ok(denied(runGuard('bd create --title=x --id=bw-abcl')));
});

test('guard allows a conformant --id, and non-create commands', () => {
  assert.ok(!denied(runGuard('bd create --title=x --id bw-abcd')));
  assert.ok(!denied(runGuard('bd show bw-7z1')));
  assert.ok(!denied(runGuard('git status')));
});

test('guard: --parent without --id is allowed (bd assigns the integer child id); bad --id still denied', () => {
  assert.ok(!denied(runGuard('bd create --title=x --parent bw-abcd')));
  assert.ok(denied(runGuard('bd create --title=x --parent bw-abcd --id bw-abcd.x')));
});

test('guard allows bd create --help / -h (mints nothing), but not a create that merely follows a help-like title', () => {
  for (const cmd of ['bd create --help', 'bd create -h', 'bd create --help | head -20']) {
    assert.ok(!denied(runGuard(cmd)), `should allow: ${cmd}`);
  }
  assert.ok(denied(runGuard('bd create --title="--help me"')), 'a title containing --help is still a create');
});

test('guard closes the id-generating bypasses: bd q, create --file/-f/--graph, mol pour', () => {
  for (const cmd of ['bd q "quick"', 'bd create -f plan.md', 'bd create --file plan.md',
    'bd create --graph plan.json', 'bd mol pour mol-feature --var a=b']) {
    const o = runGuard(cmd);
    assert.ok(denied(o), `should deny: ${cmd}`);
    assert.match(o.hookSpecificOutput.permissionDecisionReason, /bd-id\.js/);
  }
});

test('guard closes the remaining bypasses found by auditing bd --help (bw-dvjz): create-form, mol wisp/bond/squash, todo add, cook --persist', () => {
  for (const cmd of ['bd create-form', 'bd create-form --parent bw-abcd', 'bd mol wisp mol-feature --var a=b',
    'bd mol wisp create mol-feature', 'bd mol bond mol-a mol-b', 'bd mol squash bd-abc123',
    'bd todo add "Title"', 'bd cook mol-feature --persist']) {
    const o = runGuard(cmd);
    assert.ok(denied(o), `should deny: ${cmd}`);
    assert.match(o.hookSpecificOutput.permissionDecisionReason, /bd-id\.js/);
  }
});

test('guard leaves the non-minting variants of those same verbs alone: wisp list/gc, todo done/list, cook without --persist', () => {
  for (const cmd of ['bd mol wisp list', 'bd mol wisp gc', 'bd todo done bw-abcd', 'bd todo list', 'bd todo',
    'bd cook mol-feature', 'bd cook mol-feature --dry-run']) {
    assert.ok(!denied(runGuard(cmd)), `should allow: ${cmd}`);
  }
});

test('guard allows --id given as a shell expansion (cannot be checked statically), still denies literal bad ids', () => {
  assert.ok(!denied(runGuard('bd create --title=x --id "$(node .claude/kit/hooks/bd-id.js)"')));
  assert.ok(!denied(runGuard('ID=$(node .claude/kit/hooks/bd-id.js); bd create --title=x --id "$ID"')));
  assert.ok(!denied(runGuard('bd create --title=x --id=$ID')));
  assert.ok(!denied(runGuard('bd create --title=x --id `node .claude/kit/hooks/bd-id.js`')));
  assert.ok(denied(runGuard('bd create --title=x --id bw-ab1d')));
});

test('guard denies --type outcome (-t or --type, case-insensitive), naming the no-outcome-layer decision (bw-tvqe.13)', () => {
  for (const cmd of [
    'bd create --title=x --id bw-abcd --type outcome',
    'bd create --title=x --id=bw-abcd --type=Outcome',
    'bd create --title=x --id bw-abcd -t OUTCOME',
  ]) {
    const o = runGuard(cmd);
    assert.ok(denied(o), `should deny: ${cmd}`);
    assert.match(o.hookSpecificOutput.permissionDecisionReason, /outcome/i);
  }
});

test('guard allows other types with a conformant id', () => {
  assert.ok(!denied(runGuard('bd create --title=x --id bw-abcd --type task')));
  assert.ok(!denied(runGuard('bd create --title=x --id bw-abcd --type=epic')));
  assert.ok(!denied(runGuard('bd create --title=x --id bw-abcd -t bug')));
});

test('guard enforces only where .claude/kit/config.json sets idFormat bw (bw-dtmc)', () => {
  assert.ok(!denied(runGuard('bd create --title=x', BW_NOCONFIG)));
  assert.ok(!denied(runGuard('bd q "quick"', BW_NOCONFIG)));
  const sub = path.join(BW, 'sub');
  fs.mkdirSync(sub, { recursive: true });
  assert.ok(denied(runGuard('bd create --title=x', sub)), 'config found by walking up from a subdirectory');
  const bad = withConfig(fs.mkdtempSync(path.join(os.tmpdir(), 'beadid-badcfg-')), {});
  fs.writeFileSync(path.join(bad, '.claude', 'kit', 'config.json'), '{not json');
  assert.ok(!denied(runGuard('bd create --title=x', bad)), 'unreadable config means not enforced');
  fs.rmSync(bad, { recursive: true, force: true });
  assert.ok(!denied(runGuard('bd create --title=x', OTHER)));
  assert.ok(!denied(runGuard('bd q "quick"', OTHER)));
  assert.ok(!denied(runGuard('bd create --title=x', NOWS)));
});

test('bd-id.js with no idFormat configured fails with a pointer to the config', () => {
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-id.js')], { cwd: BW_NOCONFIG, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /idFormat/);
});

test('bd-id.js CLI prints a conformant id that bd then accepts, and a child gets integer id', () => {
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-id.js')], { cwd: BW, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const id = r.stdout.trim();
  assert.ok(ids.isValidId(id), `CLI printed ${JSON.stringify(id)}`);
  const made = JSON.parse(runBd(['create', '--title=t', '--type=task', `--id=${id}`, '--json'], { cwd: BW }).out);
  assert.strictEqual(made.id, id);
  const child = JSON.parse(runBd(['create', '--title=c', '--type=task', `--parent=${id}`, '--json'], { cwd: BW }).out);
  assert.strictEqual(child.id, `${id}.1`);
  assert.ok(ids.isValidId(child.id));
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
