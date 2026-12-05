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

test('NODE_V8_COVERAGE survives the seal, so c8 still collects the extension host (bw-bdhg)', () => {
  const t = createTestEnv({ base: { ...DIRTY, NODE_V8_COVERAGE: 'C:\\cov\\tmp' } });
  try {
    assert.strictEqual(t.env.NODE_V8_COVERAGE, 'C:\\cov\\tmp');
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

test('GIT_EDITOR is true, so a commit opened mid-test (e.g. `git rebase --continue`) never blocks on an editor (bw-eych)', () => {
  const t = createTestEnv({ base: DIRTY });
  try {
    assert.strictEqual(t.env.GIT_EDITOR, 'true');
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

// bw-qtsp: a runner that dies between createTestEnv() and cleanup() (a throw, a failed spawn) still removes its run folder.
function sealedChild(root, tail, env = {}) {
  const code = `const t = require(${JSON.stringify(path.join(__dirname, 'test-env.js'))}).createTestEnv();
    console.log(t.runDir);
    ${tail}`;
  const base = { ...process.env };
  delete base.BW_KEEP_TEMP;
  const r = require('node:child_process').spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...base, TEMP: root, TMP: root, TMPDIR: root, ...env } });
  return { status: r.status, dir: r.stdout.trim().split(/\r?\n/)[0], stderr: r.stderr };
}

test('temp workspace (sealed run): the run folder is removed when the runner throws before cleanup', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'twsealed-'));
  try {
    const r = sealedChild(root, "throw new Error('runner died');");
    assert.notStrictEqual(r.status, 0);
    assert.ok(r.dir.startsWith(root), r.dir);
    assert.strictEqual(fs.existsSync(r.dir), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('temp workspace (sealed run): BW_KEEP_TEMP=1 keeps the run folder through cleanup() and prints it', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'twsealed-'));
  try {
    // sealProcessEnv drops BW_KEEP_TEMP, as runTest.ts does: the choice made at createTestEnv() still holds.
    const r = sealedChild(root, "require(" + JSON.stringify(path.join(__dirname, 'test-env.js')) + ").sealProcessEnv(t.env); t.cleanup();", { BW_KEEP_TEMP: '1' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.existsSync(r.dir), true);
    assert.ok(r.stderr.includes(r.dir), r.stderr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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

test('the leak check ignores bd-owned volatile files in ~/.beads but still fails on other files (bw-vafg)', () => {
  const m = fakeMachine();
  try {
    const beads = path.join(m.home, '.beads');
    fs.writeFileSync(path.join(beads, 'last-touched'), '1');
    fs.writeFileSync(path.join(beads, 'config.yaml'), 'a: 1\n');
    fs.writeFileSync(path.join(beads, 'metadata.json'), '{}');
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    const later = new Date(Date.now() + 60000);
    fs.writeFileSync(path.join(beads, 'last-touched'), '2222');
    fs.utimesSync(path.join(beads, 'last-touched'), later, later);
    fs.writeFileSync(path.join(beads, 'config.yaml'), 'a: 22222\n');
    fs.utimesSync(path.join(beads, 'config.yaml'), later, later);
    fs.writeFileSync(path.join(beads, '.local_version'), 'x');
    fs.writeFileSync(path.join(beads, 'dolt-server.pid'), '1');
    assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp });
    fs.rmSync(path.join(beads, 'config.yaml'));
    assert.throws(() => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp }), /config\.yaml/);
    fs.writeFileSync(path.join(beads, 'config.yaml'), 'a: 1\n');
    fs.writeFileSync(path.join(beads, 'metadata.json'), '{"x":1}');
    assert.throws(() => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp }), /metadata\.json/);
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

test('the leak check fails, naming the path, for a changed ~/.gitconfig and for a bw-* temp entry the run created', () => {
  const m = fakeMachine();
  try {
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    const entry = path.join(m.tmp, 'bw-leaky-123');
    const notOurs = path.join(m.tmp, 'bw-not-ours');
    fs.mkdirSync(entry);
    fs.mkdirSync(notOurs);
    fs.mkdirSync(path.join(m.tmp, 'unrelated-dir'));
    fs.appendFileSync(path.join(m.home, '.gitconfig'), '[core]\n\tlongpaths = true\n');
    const warnings = [];
    assert.throws(
      () => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp, ownWrites: [entry], warn: (s) => warnings.push(s) }),
      (e) => e.message.includes(entry) && e.message.includes(path.join(m.home, '.gitconfig')) && !e.message.includes('unrelated-dir') && !e.message.includes(notOurs),
    );
    assert.ok(warnings.join('\n').includes(notOurs) && !warnings.join('\n').includes('unrelated-dir'));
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

// bw-snxn: the real temp dir is shared with other sessions, which create bw-* entries there all the time.
function nodeRun(env, code) {
  const r = require('node:child_process').spawnSync(process.execPath, ['-e', code], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
}

test('the leak check passes, warning with the path, when another process creates bw-* entries in the real temp during the run', () => {
  const m = fakeMachine();
  try {
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    const t = createTestEnv({ base: DIRTY, tmpRoot: m.tmp });
    const other = path.join(m.tmp, 'bw-other-session');
    nodeRun(process.env, `require('fs').mkdirSync(${JSON.stringify(other)})`);
    t.cleanup();
    const warnings = [];
    assert.doesNotThrow(() => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp, ownWrites: t.ownWrites(), warn: (s) => warnings.push(s) }));
    assert.ok(warnings.join('\n').includes(other), warnings.join('\n'));
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

test('the leak check still fails, naming only its own path, when the run itself writes a bw-* entry into the real temp', () => {
  const m = fakeMachine();
  try {
    const before = snapshotLeaks({ home: m.home, tmpRoot: m.tmp });
    const t = createTestEnv({ base: DIRTY, tmpRoot: m.tmp });
    const other = path.join(m.tmp, 'bw-other-session');
    nodeRun(process.env, `require('fs').mkdirSync(${JSON.stringify(other)})`);
    // A sealed child that bypasses os.tmpdir() with a hard-coded path: mkdtemp, mkdir and writeFile.
    const code = `const fs = require('fs'), p = require('path'), r = ${JSON.stringify(m.tmp)};
      console.log(fs.mkdtempSync(p.join(r, 'bw-leaky-')));
      fs.mkdirSync(p.join(r, 'bw-leaky-dir', 'sub'), { recursive: true });
      fs.writeFileSync(p.join(r, 'bw-leaky-file.txt'), 'x');`;
    const r = require('node:child_process').spawnSync(process.execPath, ['-e', code], { env: t.nodeEnv, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const made = r.stdout.trim();
    t.cleanup();
    assert.throws(
      () => assertNoLeaks(before, { home: m.home, tmpRoot: m.tmp, ownWrites: t.ownWrites(), warn: () => {} }),
      (e) => e.message.includes(made) && e.message.includes(path.join(m.tmp, 'bw-leaky-dir')) && e.message.includes(path.join(m.tmp, 'bw-leaky-file.txt')) && !e.message.includes(other),
    );
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

test('the leak hook records async and promise writes too, and nothing under the run folder', async () => {
  const m = fakeMachine();
  try {
    const t = createTestEnv({ base: DIRTY, tmpRoot: m.tmp });
    const code = `const fs = require('fs'), p = require('path'), r = ${JSON.stringify(m.tmp)};
      fs.mkdtemp(p.join(r, 'bw-cb-'), (e, d) => { if (e) throw e; console.log(d); });
      fs.promises.mkdtemp(p.join(r, 'bw-pr-')).then((d) => console.log(d));
      fs.writeFileSync(p.join(require('os').tmpdir(), 'bw-inside.txt'), 'x');`;
    const r = require('node:child_process').spawnSync(process.execPath, ['-e', code], { env: t.nodeEnv, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const made = r.stdout.trim().split(/\r?\n/).sort();
    t.cleanup();
    assert.deepStrictEqual([...t.ownWrites()].sort(), made);
  } finally {
    fs.rmSync(m.root, { recursive: true, force: true });
  }
});

// bw-xwpv: the one Beadweaver temp folder (BW_TEMP_DIR).
test('with BW_TEMP_DIR named, the sealed run folder is made inside it and the variable itself stays out (bw-xwpv)', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-xwpv-folder-'));
  try {
    const t = createTestEnv({ base: { ...DIRTY, BW_TEMP_DIR: folder } });
    try {
      assert.ok(inside(fs.realpathSync(folder), fs.realpathSync(t.runDir)), `${t.runDir} is not inside ${folder}`);
      assert.ok(inside(fs.realpathSync(folder), fs.realpathSync(t.env.TEMP)), 'TEMP is not under the named folder');
      assert.ok(!('BW_TEMP_DIR' in t.env), 'BW_TEMP_DIR must not pass into the run: TEMP already points inside the named folder');
    } finally {
      t.cleanup();
    }
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('with no BW_TEMP_DIR the run folder is under the OS temp dir, as before (bw-xwpv)', () => {
  const t = createTestEnv({ base: DIRTY });
  try {
    assert.ok(inside(fs.realpathSync(os.tmpdir()), fs.realpathSync(t.runDir)));
  } finally {
    t.cleanup();
  }
});

test('a BW_TEMP_DIR that is missing or not a folder stops the run with a plain message (bw-xwpv)', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-xwpv-folder-'));
  try {
    const missing = path.join(folder, 'nope');
    assert.throws(() => createTestEnv({ base: { ...DIRTY, BW_TEMP_DIR: missing } }), (e) => e.message.includes(missing) && /does not exist/.test(e.message) && /beadweaver\.tempFolder/.test(e.message));
    const file = path.join(folder, 'f.txt');
    fs.writeFileSync(file, 'x');
    assert.throws(() => createTestEnv({ base: { ...DIRTY, BW_TEMP_DIR: file } }), /is not a folder/);
    assert.deepStrictEqual(fs.readdirSync(folder).sort(), ['f.txt']);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
