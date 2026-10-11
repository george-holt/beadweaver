'use strict';
// Run: node --test scripts/test-env.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTestEnv, snapshotLeaks, assertNoLeaks } = require('./test-env.js');

const DIRTY = {
  PATH: process.env.PATH,
  CLAUDE_CODE_SESSION_ID: 'abc',
  CLAUDE_FOO: '1',
  ELECTRON_RUN_AS_NODE: '1',
  BD_ACTOR: 'x',
  BEADS_DIR: 'y',
  SOME_SECRET: 'nope',
};

function inside(parent, p) {
  const rel = path.relative(parent, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

test('built environment drops CLAUDE_*, ELECTRON_RUN_AS_NODE, BD_*, BEADS_* and anything off the allowlist', () => {
  const t = createTestEnv({ base: DIRTY });
  try {
    for (const k of Object.keys(t.env)) {
      assert.ok(!/^(CLAUDE_|BD_|BEADS_)/.test(k), `leaked ${k}`);
    }
    assert.ok(!('CLAUDE_CODE_SESSION_ID' in t.env));
    assert.ok(!('ELECTRON_RUN_AS_NODE' in t.env));
    assert.ok(!('SOME_SECRET' in t.env));
    assert.strictEqual(t.env.PATH, DIRTY.PATH);
  } finally {
    t.cleanup();
  }
});

test('HOME, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP and TMP all resolve inside the run folder', () => {
  const t = createTestEnv({ base: DIRTY });
  try {
    for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) {
      assert.ok(t.env[k], `${k} unset`);
      assert.ok(inside(t.runDir, path.resolve(t.env[k])), `${k}=${t.env[k]} not inside ${t.runDir}`);
      assert.ok(fs.statSync(t.env[k]).isDirectory(), `${k} dir missing`);
    }
    assert.ok(inside(fs.realpathSync(os.tmpdir()), fs.realpathSync(t.runDir)));
  } finally {
    t.cleanup();
  }
});

test('GIT_CONFIG_GLOBAL is an existing empty file and GIT_CONFIG_NOSYSTEM is 1', () => {
  const t = createTestEnv({ base: DIRTY });
  try {
    assert.ok(fs.statSync(t.env.GIT_CONFIG_GLOBAL).isFile());
    assert.strictEqual(fs.statSync(t.env.GIT_CONFIG_GLOBAL).size, 0);
    assert.ok(inside(t.runDir, path.resolve(t.env.GIT_CONFIG_GLOBAL)));
    assert.strictEqual(t.env.GIT_CONFIG_NOSYSTEM, '1');
  } finally {
    t.cleanup();
  }
});

test('the run folder is gone after cleanup, including read-only files', () => {
  const t = createTestEnv({ base: DIRTY });
  const ro = path.join(t.env.TEMP, 'repo', '.git', 'objects');
  fs.mkdirSync(ro, { recursive: true });
  const f = path.join(ro, 'pack-ro');
  fs.writeFileSync(f, 'x');
  fs.chmodSync(f, 0o444);
  assert.ok(fs.existsSync(t.runDir));
  t.cleanup();
  assert.ok(!fs.existsSync(t.runDir));
});

function fakeMachine() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-testenv-self-'));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(path.join(home, '.beads'), { recursive: true });
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = a\n');
  return { root, home, tmp };
}

test('the leak check passes when nothing changed', () => {
  const m = fakeMachine();
  try {
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    assert.doesNotThrow(() => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp }));
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

test('the leak check fails, naming the path, when a file is written into ~/.beads', () => {
  const m = fakeMachine();
  try {
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    const leaked = path.join(m.home, '.beads', 'config.yaml');
    fs.writeFileSync(leaked, 'dolt: x\n');
    assert.throws(() => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp }), (e) => e.message.includes(leaked));
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

test('the leak check fails, naming the path, for a new bw-* temp entry and for a changed ~/.gitconfig', () => {
  const m = fakeMachine();
  try {
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    const entry = path.join(m.tmp, 'bw-leaky-123');
    fs.mkdirSync(entry);
    fs.mkdirSync(path.join(m.tmp, 'unrelated-dir'));
    fs.appendFileSync(path.join(m.home, '.gitconfig'), '[core]\n\tlongpaths = true\n');
    assert.throws(() => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp }), (e) => e.message.includes(entry) && e.message.includes(path.join(m.home, '.gitconfig')) && !e.message.includes('unrelated-dir'));
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

test('sealProcessEnv replaces the whole target environment, because child spawns merge process.env', () => {
  const { sealProcessEnv } = require('./test-env.js');
  const t = createTestEnv({ base: DIRTY });
  const target = { PATH: 'p', CLAUDE_CODE_SESSION_ID: 'abc', STRAY: 's' };
  try {
    sealProcessEnv(t.env, target);
    assert.deepStrictEqual(Object.assign({}, target), t.env);
  } finally {
    t.cleanup();
  }
});

test('cleanup reports how many bw-* scratch folders the run created inside its sealed temp', () => {
  const t = createTestEnv({ base: DIRTY });
  fs.mkdirSync(path.join(t.env.TEMP, 'bw-one'));
  fs.mkdirSync(path.join(t.env.TEMP, 'bw-two'));
  fs.mkdirSync(path.join(t.env.TEMP, 'other'));
  assert.strictEqual(t.cleanup(), 2);
});
