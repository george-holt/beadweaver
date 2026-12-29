'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const lib = require('./lib.js');

// Absolute paths on whatever OS runs this (a drive letter means nothing on Linux, and ':' is its PATH separator).
const at = (...p) => path.resolve(path.parse(process.cwd()).root, ...p);
const CHECKOUT = at('beadweaver');
const GIT_BIN = at('git', 'bin');
const NODE_BIN = at('node');

const base = (extra = {}) => ({
  SystemRoot: at('Windows'),
  TEMP: at('t'),
  APPDATA: at('Users', 'real', 'AppData', 'Roaming'),
  USERPROFILE: at('Users', 'real'),
  HOME: at('Users', 'real'),
  CLAUDE_CONFIG_DIR: at('Users', 'real', '.claude'),
  BEADS_DIR: path.join(CHECKOUT, '.beads'),
  PATH: [GIT_BIN, path.join(CHECKOUT, 'node_modules', '.bin'), NODE_BIN].join(path.delimiter),
  ...extra,
});

// bw-qvxq: the run looks the extension up under the manifest's ID; VS Code lowercases the installed directory's name.
test('the run looks for the ID the manifest publishes, and accepts only its installed directory', () => {
  const pkg = require('../../package.json');
  assert.strictEqual(lib.EXTENSION_ID, `${pkg.publisher}.${pkg.name}`);
  assert.strictEqual(lib.onlyExtension(['beadweaver.beadweaver-0.1.0']), true);
  assert.strictEqual(lib.onlyExtension(['other.beadweaver-0.1.0']), false);
  assert.strictEqual(lib.onlyExtension(['beadweaver.beadweaver-0.1.0', 'other.thing-1.0.0']), false);
  assert.strictEqual(lib.onlyExtension([]), false);
});

test('isolatedEnv points every home variable at the fake home and drops the host\'s', () => {
  const { env } = lib.isolatedEnv({ base: base(), home: path.resolve('/fake/home') });
  const home = path.resolve('/fake/home');
  assert.strictEqual(env.HOME, home);
  assert.strictEqual(env.USERPROFILE, home);
  assert.strictEqual(env.CLAUDE_CONFIG_DIR, path.join(home, '.claude'));
  assert.strictEqual(env.APPDATA, path.join(home, 'AppData', 'Roaming'));
  assert.strictEqual(env.BEADS_DIR, undefined, 'a store the shell points at never reaches the run');
  assert.strictEqual(env.SystemRoot, at('Windows'));
});

test('isolatedEnv removes PATH entries under the forbidden checkout and says which', () => {
  const { env, droppedPath } = lib.isolatedEnv({ base: base(), home: path.resolve('/fake/home'), forbidden: [CHECKOUT] });
  assert.deepStrictEqual(env.PATH.split(path.delimiter), [GIT_BIN, NODE_BIN]);
  assert.strictEqual(droppedPath.length, 1);
});

test('envLeaks names a variable that still reaches into a forbidden path, and passes a clean env', () => {
  const forbidden = [CHECKOUT];
  assert.deepStrictEqual(lib.envLeaks({ A: path.join(CHECKOUT, 'x'), B: at('other'), C: undefined }, forbidden), [`A=${path.join(CHECKOUT, 'x')}`]);
  const { env } = lib.isolatedEnv({ base: base(), home: path.resolve('/fake/home'), forbidden });
  assert.deepStrictEqual(lib.envLeaks(env, forbidden), []);
});

test('isUnder is true for the folder itself and what is inside it, false for a sibling with the same prefix', () => {
  assert.ok(lib.isUnder(path.resolve('/a/b'), path.resolve('/a/b')));
  assert.ok(lib.isUnder(path.resolve('/a/b/c'), path.resolve('/a/b')));
  assert.ok(!lib.isUnder(path.resolve('/a/bc'), path.resolve('/a/b')));
});

test('homeExtras allows only the sign-in in the fake home', () => {
  assert.deepStrictEqual(lib.homeExtras(['.claude', 'AppData'], ['.credentials.json']), []);
  assert.deepStrictEqual(lib.homeExtras(['.claude', 'Documents'], ['.credentials.json', 'CLAUDE.md', 'hooks']), ['Documents', '.claude/CLAUDE.md', '.claude/hooks']);
});

test('a report starts all pending, records stages, renders one line each and exits 1 only on a failure', () => {
  const r = lib.newReport({ version: '1.2.3', vsix: 'x.vsix', root: 'r' });
  assert.ok(Object.values(r.stages).every((s) => s.status === 'pending'));
  assert.strictEqual(lib.exitCode(r), 0);
  lib.setStage(r, 'vsix', 'ok');
  lib.setStage(r, 'repo', 'ok', 'master');
  assert.strictEqual(lib.exitCode(r), 0);
  lib.setStage(r, 'install', 'fail', 'no extension');
  assert.strictEqual(lib.exitCode(r), 1);
  const lines = lib.renderReport(r).split('\n');
  assert.strictEqual(lines.length, lib.STAGES.length);
  assert.match(lines[2], /^OK\s+repo\s.*: master$/);
  assert.throws(() => lib.setStage(r, 'nope', 'ok'), /unknown stage/);
});

test('applyFlow records each stage the probe reached and marks everything after the first failure as not reached', () => {
  const r = lib.newReport({ version: '1', vsix: 'x', root: 'r' });
  lib.applyFlow(r, { setup: { status: 'ok', note: 'gates set' }, 'create-bead': { status: 'ok' }, sling: { status: 'fail', note: 'no worktree' } });
  assert.deepStrictEqual(r.stages.setup, { status: 'ok', note: 'gates set' });
  assert.deepStrictEqual(r.stages.sling, { status: 'fail', note: 'no worktree' });
  for (const id of ['handoff', 'verify', 'merge']) assert.deepStrictEqual(r.stages[id], { status: 'skipped', note: 'not reached: sling failed' });
  assert.strictEqual(r.stages['real-session'].status, 'pending', 'the real-session stage is never touched by the flow');
  assert.strictEqual(lib.exitCode(r), 1);
});

test('applyFlow turns a probe that reported nothing, or crashed, into a failure at the first stage rather than a pass', () => {
  const none = lib.applyFlow(lib.newReport({ version: '1', vsix: 'x', root: 'r' }), {}, 'host exited');
  assert.strictEqual(none.stages.setup.status, 'fail');
  assert.match(none.stages.setup.note, /host exited/);
  assert.strictEqual(none.stages.merge.status, 'skipped');
  const all = lib.applyFlow(lib.newReport({ version: '1', vsix: 'x', root: 'r' }), Object.fromEntries(lib.FLOW.map((id) => [id, { status: 'ok' }])));
  assert.ok(lib.FLOW.every((id) => all.stages[id].status === 'ok'));
  assert.strictEqual(lib.exitCode(all), 0);
});

test('slingPipeName is one pipe per workspace, the same for any spelling of its path', () => {
  const drive = require('./drive.js');
  const a = drive.slingPipeName(at('r', 'Repo'), 'win32', at('t'));
  assert.match(a, /^\\\\\.\\pipe\\beadweaver-sling-[0-9a-f]{12}$/);
  assert.strictEqual(drive.slingPipeName(at('r', 'REPO') + path.sep, 'win32', at('t')), a, 'case and a trailing separator do not matter on Windows');
  assert.notStrictEqual(drive.slingPipeName(at('r', 'other'), 'win32', at('t')), a);
  assert.strictEqual(path.posix.dirname(drive.slingPipeName(at('r', 'Repo'), 'linux', '/tmp/x')), '/tmp/x');
});

test('parseRecord reads stage=status:note and refuses anything else', () => {
  assert.deepStrictEqual(lib.parseRecord('merge=ok'), ['merge', 'ok', '']);
  assert.deepStrictEqual(lib.parseRecord('sling=fail:claude not signed in'), ['sling', 'fail', 'claude not signed in']);
  assert.throws(() => lib.parseRecord('merge'), /--record wants/);
});
