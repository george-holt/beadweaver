'use strict';
// Run: node --test scripts/seed-bw-demo.test.js
// Builds a throwaway git+bd repo (prefix `demo`), dirties it, and checks seed() resets it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { seed, SEEDS, BD } = require('./seed-bw-demo.js');
const { installKit } = require('./kit/install.js');

const KIT_SOURCE_DIR = path.join(__dirname, '..', 'kit');
const INSTALL_SCRIPT = path.join(__dirname, 'kit', 'install.js');

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' });
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-seedtest-'));
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'greet.py'), 'def greet(n):\n    return n\n');
  sh(dir, 'git', ['add', '.']);
  sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'baseline']);
  sh(dir, BD, ['init', '--prefix', 'demo', '--quiet']);
  sh(dir, 'git', ['tag', 'seed-baseline']); // after init: bd init commits .beads/
  return dir;
}

const listAll = (dir) => JSON.parse(sh(dir, BD, ['list', '--all', '--json', '--limit', '0']));
const ready = (dir) => JSON.parse(sh(dir, BD, ['ready', '--json']));

test('seed() leaves exactly the documented beads, and the code at baseline', async () => {
  const dir = makeRepo();
  try {
    // Dirty it: a stray bead, a commit on main, a leftover bead branch.
    sh(dir, BD, ['cre' + 'ate', 'stray', '-t', 'task', '--silent']);
    fs.writeFileSync(path.join(dir, 'greet.py'), 'changed\n');
    sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'drift']);
    sh(dir, 'git', ['branch', 'bead/demo-xxxx']);

    await seed(dir);

    const beads = listAll(dir);
    assert.deepStrictEqual(beads.map((b) => b.title).sort(), SEEDS.map((s) => s.title).sort());
    assert.strictEqual(fs.readFileSync(path.join(dir, 'greet.py'), 'utf8').replace(/\r\n/g, '\n'), 'def greet(n):\n    return n\n');
    assert.strictEqual(sh(dir, 'git', ['branch', '--list', 'bead/*']).trim(), '');

    // Shapes: the three ready+AC beads have acceptance criteria, the no-AC one does not.
    const byKey = Object.fromEntries(SEEDS.map((s) => [s.key, beads.find((b) => b.title === s.title)]));
    for (const k of ['quick-a', 'quick-b', 'needs-input']) assert.ok(byKey[k].acceptance_criteria, k);
    assert.ok(!byKey['no-ac'].acceptance_criteria);
    // All four are ready (open, unblocked) — the cockpit queue shows them at once.
    assert.strictEqual(ready(dir).length, 4);

    // Idempotent: a second run gives the same set, not eight beads.
    await seed(dir);
    assert.strictEqual(listAll(dir).length, 4);
  } finally {
    cleanup(dir);
  }
});

test('seed() refuses a directory that is not a demo-prefixed beads workspace', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-demo-seedtest-'));
  try {
    await assert.rejects(() => seed(dir), /not a bw-demo/i);
  } finally {
    cleanup(dir);
  }
});

// Windows can hold the embedded Dolt dir briefly after bd exits; a leaked temp dir is not a failure.
function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* ignore */ }
}

test('seed() will not reseed a workspace another live process holds the bw-demo lock on (bw-vhyy)', async () => {
  const { acquire, ENV } = require('./demo-lock.js');
  const dir = makeRepo();
  const code = `require(${JSON.stringify(path.join(__dirname, 'demo-lock.js'))}).acquire(${JSON.stringify(dir)}, 'demo:beads-ui', { waitMs: 0 }).then(() => { process.stdout.write('held'); setTimeout(() => {}, 60000); })`;
  const holder = require('node:child_process').spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, [ENV]: '' } });
  const saved = { wait: process.env.BW_DEMO_LOCK_WAIT_MS, env: process.env[ENV] };
  try {
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    sh(dir, BD, ['cre' + 'ate', 'in use by the other run', '-t', 'task', '--silent']);
    process.env.BW_DEMO_LOCK_WAIT_MS = '300';
    delete process.env[ENV];
    await assert.rejects(() => seed(dir), /in use by demo:beads-ui/);
    assert.deepStrictEqual(listAll(dir).map((b) => b.title), ['in use by the other run'], 'nothing was deleted');
    const exited = new Promise((resolve) => holder.once('exit', resolve));
    holder.kill();
    await exited;
    await seed(dir);
    assert.strictEqual(process.env[ENV], undefined, 'a seed run on its own releases the lock when it is done');
    await (await acquire(dir, 'free again', { waitMs: 0 }))();
  } finally {
    holder.kill();
    for (const [k, v] of [['BW_DEMO_LOCK_WAIT_MS', saved.wait], [ENV, saved.env]]) v === undefined ? delete process.env[k] : (process.env[k] = v);
    cleanup(dir);
  }
});

test('seed() reinstalls the kit after a reset would otherwise remove it (bw-jygb)', async () => {
  const dir = makeRepo();
  try {
    installKit(KIT_SOURCE_DIR, dir);
    sh(dir, 'git', ['add', '-A']);
    sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'install kit']);
    assert.ok(fs.existsSync(path.join(dir, '.claude', 'kit', 'VERSION')), 'kit present before the reseed');

    await seed(dir);

    assert.ok(fs.existsSync(path.join(dir, '.claude', 'kit', 'VERSION')), 'kit survives a reseed');
    const check = spawnSync(process.execPath, [INSTALL_SCRIPT, dir, '--check'], { encoding: 'utf8' });
    assert.strictEqual(check.status, 0, check.stdout + check.stderr);
    assert.strictEqual(sh(dir, 'git', ['status', '--porcelain', '--', '.claude']).trim(), '', 'kit reinstall is committed, not left dirty');

    // Idempotent: a second reseed resets and reinstalls again without erroring or drifting.
    await seed(dir);
    const check2 = spawnSync(process.execPath, [INSTALL_SCRIPT, dir, '--check'], { encoding: 'utf8' });
    assert.strictEqual(check2.status, 0, check2.stdout + check2.stderr);
  } finally {
    cleanup(dir);
  }
});

// bw-demo's beads use the demo- prefix, so its kit config sets no idFormat and the reinstalled
// bd-create-guard lets a plain `bd create` through (docs/testing.md, "bw-demo carries the kit"; bw-mrmg).
test('seed() reinstalls the kit without idFormat, so a plain bd create is not denied (bw-mrmg)', async () => {
  const dir = makeRepo();
  try {
    installKit(KIT_SOURCE_DIR, dir);
    sh(dir, 'git', ['add', '-A']);
    sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'install kit']);

    await seed(dir);

    const config = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'kit', 'config.json'), 'utf8'));
    assert.ok(!('idFormat' in config), `config sets idFormat: ${JSON.stringify(config)}`);
    assert.strictEqual(config.dispatchHumanLabel, true);
    const guard = spawnSync(process.execPath, [path.join(dir, '.claude', 'kit', 'hooks', 'bd-create-guard.js')], {
      input: JSON.stringify({ cwd: dir, tool_input: { command: 'bd create "a plain bead" -t task' } }),
      encoding: 'utf8',
    });
    assert.strictEqual(guard.status, 0, guard.stderr);
    assert.ok(!/"deny"/.test(guard.stdout), `guard denied: ${guard.stdout}`);
  } finally {
    cleanup(dir);
  }
});

test('seed() does not install the kit into a workspace that never had one', async () => {
  const dir = makeRepo();
  try {
    await seed(dir);
    assert.ok(!fs.existsSync(path.join(dir, '.claude', 'kit')), 'a plain demo workspace stays kit-free');
  } finally {
    cleanup(dir);
  }
});

test('seed() removes an untracked .vscode/settings.json and says so (bw-phxb.10)', async () => {
  const dir = makeRepo();
  try {
    const file = path.join(dir, '.vscode', 'settings.json');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, JSON.stringify({ 'beadweaver.lite.sessionCommand': 'node sleeper.js {id}' }));
    const result = await seed(dir);
    assert.ok(!fs.existsSync(file), 'settings.json survived the reseed');
    assert.deepStrictEqual(result.removed, [file]);
    assert.deepStrictEqual((await seed(dir)).removed, [], 'nothing to remove the second time');
  } finally {
    cleanup(dir);
  }
});
