#!/usr/bin/env node
'use strict';

/*
 * Tests for hooks/run.js, the resolver every installed kit guard runs through (bw-rchw): it runs the
 * MAIN checkout's copy of a hook, passes stdin/stdout/exit code through, and fails open (exit 0 with a
 * stderr note) when it cannot find a hook to run. Plus a static check that every hook name the settings
 * fragment references has a kit/hooks/<name>.js, since a missing one is one of those silent fail-opens.
 * Run: node kit/test/test-run-resolver.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const KIT_DIR = path.resolve(__dirname, '..');
const RUN_JS_SOURCE = path.join(KIT_DIR, 'hooks', 'run.js');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

// A stub hook that echoes which copy ran and the stdin it got, then exits with the code stdin asks for.
const stubSource = (label) => `'use strict';
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const req = JSON.parse(input);
  process.stdout.write(JSON.stringify({ ranFrom: ${JSON.stringify(label)}, got: req, hookSpecificOutput: { permissionDecision: 'deny' } }));
  process.exit(req.exit);
});
`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-resolver-'));
process.on('exit', () => {
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* leave in tmp */ }
});

function writeStub(root, label, file = 'stub-guard.js', source = stubSource(label)) {
  const dir = path.join(root, '.claude', 'kit', 'hooks');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), source);
}

// bw-axzc.1: run.js runs main's COMMITTED .claude/kit, extracted to <git-common-dir>/beadweaver/kit/<tree id>/, and
// the resolver itself is installed at <git-common-dir>/beadweaver/run.js. So the fixture commits its stubs on main
// (the stub that kills itself too), installs run.js where the installer would, and gives the worktree its own,
// different, uncommitted stubs: the resolver must ignore those.
const MAIN = path.join(tmp, 'main');
const WORKTREE = path.join(tmp, 'worktree');
fs.mkdirSync(MAIN);
git(MAIN, 'init', '-q', '-b', 'main', '.');
git(MAIN, 'config', 'user.email', 't@example.com');
git(MAIN, 'config', 'user.name', 't');
fs.writeFileSync(path.join(MAIN, 'README.md'), 'x\n');
writeStub(MAIN, 'main');
writeStub(MAIN, 'main', 'stub-killed.js', "process.kill(process.pid, 'SIGKILL');\n");
git(MAIN, 'add', '-A');
git(MAIN, 'commit', '-q', '-m', 'init');
git(MAIN, 'worktree', 'add', '-q', '-b', 'bead/x', WORKTREE);
writeStub(WORKTREE, 'worktree');
const RUN_JS = path.join(MAIN, '.git', 'beadweaver', 'run.js');
fs.mkdirSync(path.dirname(RUN_JS), { recursive: true });
fs.copyFileSync(RUN_JS_SOURCE, RUN_JS);

function run(name, { projectDir, input = '' } = {}) {
  const env = { ...process.env };
  if (projectDir) env.CLAUDE_PROJECT_DIR = projectDir;
  else delete env.CLAUDE_PROJECT_DIR;
  const args = name === undefined ? [RUN_JS] : [RUN_JS, name];
  return spawnSync(process.execPath, args, { cwd: projectDir || tmp, env, input, encoding: 'utf8' });
}

test('runs the MAIN checkout\'s copy of the hook, not the worktree\'s', () => {
  const r = run('stub-guard', { projectDir: WORKTREE, input: JSON.stringify({ exit: 0 }) });
  assert.strictEqual(JSON.parse(r.stdout).ranFrom, 'main');
});

test('the hook\'s stdin arrives unchanged', () => {
  const payload = { exit: 0, tool_name: 'Bash', tool_input: { command: 'git status' } };
  const r = run('stub-guard', { projectDir: WORKTREE, input: JSON.stringify(payload) });
  assert.deepStrictEqual(JSON.parse(r.stdout).got, payload);
});

test('a deny: stdout JSON and exit code 2 come back unchanged', () => {
  const r = run('stub-guard', { projectDir: WORKTREE, input: JSON.stringify({ exit: 2 }) });
  assert.strictEqual(r.status, 2);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepStrictEqual(out.got, { exit: 2 });
});

test('exit 0 passes through', () => {
  const r = run('stub-guard', { projectDir: WORKTREE, input: JSON.stringify({ exit: 0 }) });
  assert.strictEqual(r.status, 0, r.stderr);
});

test('a hook killed by a signal (null status) is exit 1, not a silent 0', () => {
  const r = run('stub-killed', { projectDir: WORKTREE });
  assert.notStrictEqual(r.status, 0);
});

test('fail-open 1: a name that is not a hook name exits 1 with a stderr note', () => {
  for (const bad of [undefined, '', '../hooks/stub-guard', 'stub guard', '-x']) {
    const r = run(bad, { projectDir: WORKTREE });
    assert.strictEqual(r.status, 1, `name ${JSON.stringify(bad)}`);
    assert.match(r.stderr, /not a kit hook name/);
  }
});

test('fail-open 2: outside a git repository exits 0 with a stderr note, running nothing', () => {
  const nogit = fs.mkdtempSync(path.join(tmp, 'nogit-'));
  const r = run('stub-guard', { projectDir: nogit, input: JSON.stringify({ exit: 2 }) });
  assert.strictEqual(r.status, 0);
  assert.match(r.stderr, /not inside a git repository/);
  assert.strictEqual(r.stdout, '');
});

test('fail-open 3: no such hook in main\'s committed kit exits 0 with a stderr note, even if the worktree has one', () => {
  writeStub(WORKTREE, 'worktree', 'only-in-worktree.js');
  const r = run('only-in-worktree', { projectDir: WORKTREE, input: JSON.stringify({ exit: 2 }) });
  assert.strictEqual(r.status, 0);
  assert.match(r.stderr, /does not exist, kit hook not run/);
  assert.match(r.stderr, /only-in-worktree\.js/);
  assert.strictEqual(r.stdout, '');
});

// A renamed hook silently turns its guard off (fail-open 3), so the fragment's names must all exist.
test('every hook name settings.fragment.json runs through run.js has a kit/hooks/<name>.js', () => {
  const fragment = fs.readFileSync(path.join(KIT_DIR, 'settings.fragment.json'), 'utf8');
  const commands = [];
  (function walk(v) {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.command === 'string') commands.push(v.command);
      Object.values(v).forEach(walk);
    }
  })(JSON.parse(fragment));
  const names = commands.map((c) => /--git-common-dir\)\/beadweaver\/run\.js"\s+(\S+)\s*$/.exec(c)?.[1]);
  assert.ok(commands.length >= 10, `expected the fragment's hook entries, found ${commands.length}`);
  assert.ok(!names.includes(undefined), `a command does not run through run.js <name>: ${commands.filter((c, i) => !names[i]).join(' | ')}`);
  const missing = [...new Set(names)].filter((n) => !fs.existsSync(path.join(KIT_DIR, 'hooks', `${n}.js`)));
  assert.deepStrictEqual(missing, [], `no kit/hooks/<name>.js for: ${missing.join(', ')}`);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
