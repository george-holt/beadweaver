'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const lib = require('./lib.js');

const base = (extra = {}) => ({
  SystemRoot: 'C:\\Windows',
  TEMP: 'C:\\t',
  APPDATA: 'C:\\Users\\real\\AppData\\Roaming',
  USERPROFILE: 'C:\\Users\\real',
  HOME: 'C:\\Users\\real',
  CLAUDE_CONFIG_DIR: 'C:\\Users\\real\\.claude',
  BEADS_DIR: 'Z:\\beadweaver\\.beads',
  PATH: ['C:\\git\\bin', 'Z:\\beadweaver\\node_modules\\.bin', 'C:\\node'].join(path.delimiter),
  ...extra,
});

test('isolatedEnv points every home variable at the fake home and drops the host\'s', () => {
  const { env } = lib.isolatedEnv({ base: base(), home: path.resolve('/fake/home') });
  const home = path.resolve('/fake/home');
  assert.strictEqual(env.HOME, home);
  assert.strictEqual(env.USERPROFILE, home);
  assert.strictEqual(env.CLAUDE_CONFIG_DIR, path.join(home, '.claude'));
  assert.strictEqual(env.APPDATA, path.join(home, 'AppData', 'Roaming'));
  assert.strictEqual(env.BEADS_DIR, undefined, 'a store the shell points at never reaches the run');
  assert.strictEqual(env.SystemRoot, 'C:\\Windows');
});

test('isolatedEnv removes PATH entries under the forbidden checkout and says which', () => {
  const { env, droppedPath } = lib.isolatedEnv({ base: base(), home: path.resolve('/fake/home'), forbidden: [path.resolve('Z:/beadweaver')] });
  assert.deepStrictEqual(env.PATH.split(path.delimiter), ['C:\\git\\bin', 'C:\\node']);
  assert.strictEqual(droppedPath.length, 1);
});

test('envLeaks names a variable that still reaches into a forbidden path, and passes a clean env', () => {
  const forbidden = [path.resolve('Z:/beadweaver')];
  assert.deepStrictEqual(lib.envLeaks({ A: path.resolve('Z:/beadweaver/x'), B: 'C:\\other', C: undefined }, forbidden), [`A=${path.resolve('Z:/beadweaver/x')}`]);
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

test('parseRecord reads stage=status:note and refuses anything else', () => {
  assert.deepStrictEqual(lib.parseRecord('merge=ok'), ['merge', 'ok', '']);
  assert.deepStrictEqual(lib.parseRecord('sling=fail:claude not signed in'), ['sling', 'fail', 'claude not signed in']);
  assert.throws(() => lib.parseRecord('merge'), /--record wants/);
});
