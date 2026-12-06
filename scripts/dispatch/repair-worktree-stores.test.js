'use strict';
// Run: node --test scripts/dispatch/repair-worktree-stores.test.js
// Scratch repos only (docs/testing.md). The first tests drive repair() with a fake process table; the last one is the
// bw-nakg AC3 end-to-end: real bd starts a per-worktree server (git hidden from it), the real script stops it, and
// `bd list` in that worktree then succeeds without starting another.

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repair, configOf, listDoltProcesses } = require('./repair-worktree-stores.js');

const fwd = (p) => p.split(path.sep).join('/');

function fakeRepo() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-repair-'));
  fs.mkdirSync(path.join(root, '.beads'));
  fs.writeFileSync(path.join(root, '.beads', 'metadata.json'), '{}');
  fs.writeFileSync(path.join(root, '.beads', 'dolt-server-config.yaml'), 'main');
  const wt = (id, runtime) => {
    const b = path.join(root, '.beads', 'worktrees', id, '.beads');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, 'metadata.json'), '{}');
    fs.writeFileSync(path.join(b, 'config.yaml'), 'x');
    for (const f of runtime) {
      fs.mkdirSync(path.dirname(path.join(b, f)), { recursive: true });
      fs.writeFileSync(path.join(b, f), 'r');
    }
    return b;
  };
  return { root, wt };
}

const dolt = (pid, cfg) => ({ pid, commandLine: `"C:\\Program Files\\Dolt\\bin\\dolt.exe" sql-server --config ${cfg.includes(' ') ? `"${cfg}"` : cfg}` });

test('configOf reads a quoted or bare --config path', () => {
  assert.strictEqual(configOf('dolt sql-server --config C:\\a\\b.yaml'), 'C:\\a\\b.yaml');
  assert.strictEqual(configOf('dolt sql-server --config "C:\\a b\\c.yaml" --x'), 'C:\\a b\\c.yaml');
  assert.strictEqual(configOf('dolt sql-server'), undefined);
});

test('repair stops only the server started from a worktree\'s own config, removes its runtime files, writes the redirect', () => {
  const { root, wt } = fakeRepo();
  const a = wt('bw-a', ['dolt/x/data', 'dolt-server-config.yaml', 'dolt-server.pid', '.local_version', 'dolt.gate.lock']);
  const b = wt('bw-b', []); // healthy
  const killed = [];
  const procs = [dolt(1, path.join(root, '.beads', 'dolt-server-config.yaml')), dolt(2, path.join(a, 'dolt-server-config.yaml')), dolt(3, 'C:/elsewhere/dolt-server-config.yaml')];
  const res = repair({ repo: root, list: () => procs, kill: (pid) => killed.push(pid), alive: () => false });
  assert.deepStrictEqual(killed, [2], 'the main store\'s server and an unrelated one are left running');
  for (const f of ['dolt', 'dolt-server-config.yaml', 'dolt-server.pid', '.local_version', 'dolt.gate.lock']) assert.ok(!fs.existsSync(path.join(a, f)), f);
  for (const d of [a, b]) {
    assert.strictEqual(fs.readFileSync(path.join(d, 'redirect'), 'utf8'), `${fwd(path.join(root, '.beads'))}\n`);
    assert.ok(fs.existsSync(path.join(d, 'metadata.json')) && fs.existsSync(path.join(d, 'config.yaml')), 'tracked files stay');
  }
  assert.ok(fs.existsSync(path.join(root, '.beads', 'dolt-server-config.yaml')), 'the main store is untouched');
  assert.deepStrictEqual(res.map((r) => [path.basename(r.worktree), r.stopped.length, r.redirect]).sort(), [['bw-a', 1, true], ['bw-b', 0, true]]);
});

test('repair is idempotent and --dry-run changes nothing', () => {
  const { root, wt } = fakeRepo();
  const a = wt('bw-a', ['dolt-server-config.yaml']);
  const dry = repair({ repo: root, dryRun: true, list: () => [dolt(2, path.join(a, 'dolt-server-config.yaml'))], kill: () => assert.fail('dry run must not kill') });
  assert.ok(fs.existsSync(path.join(a, 'dolt-server-config.yaml')) && !fs.existsSync(path.join(a, 'redirect')));
  assert.strictEqual(dry[0].stopped.length, 1);
  repair({ repo: root, list: () => [], kill: () => {} });
  const again = repair({ repo: root, list: () => [], kill: () => {} });
  assert.deepStrictEqual([again[0].removed, again[0].redirect, again[0].stopped], [[], false, []]);
});

test('a server that cannot be stopped leaves its data dir alone and fails the worktree', () => {
  const { root, wt } = fakeRepo();
  const a = wt('bw-a', ['dolt/x/data', 'dolt-server-config.yaml']);
  const res = repair({ repo: root, list: () => [dolt(2, path.join(a, 'dolt-server-config.yaml'))], kill: () => { throw new Error('EPERM'); } });
  assert.strictEqual(res[0].failed.length, 1);
  assert.ok(fs.existsSync(path.join(a, 'dolt')), 'not deleted under a running server');
});

test('a repo with no bd store is refused', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-repair-none-'));
  assert.throws(() => repair({ repo: dir, list: () => [] }), /no \.beads\/metadata\.json/);
});

const { bdSpawn } = require('../real-bd.js');
const have = (c) => (c === 'bd' ? bdSpawn(['version'], { stdio: 'ignore' }) : spawnSync(c, ['version'], { stdio: 'ignore' })).status === 0;

test('end to end with real bd: a per-worktree server is stopped and bd list there then reads the main store (bw-nakg AC3)', { skip: !(have('bd') && have('dolt')), timeout: 240000 }, () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-nakg-e2e-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const main = path.join(root, 'main');
  fs.mkdirSync(main);
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path');
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';
  const nogit = process.env[pathKey].split(path.delimiter).filter((d) => !fs.existsSync(path.join(d, exe))).join(path.delimiter);
  const env = { ...process.env, BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', BD_NO_METRICS: '1', HOME: home, USERPROFILE: home };
  delete env.BEADS_DIR;
  const bd = (args, cwd, e = {}) => bdSpawn(args, { cwd, env: { ...env, ...e } });
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env }).trim();
  const own = (wt) => listDoltProcesses().filter((p) => fwd(configOf(p.commandLine) ?? '').toLowerCase().startsWith(fwd(wt).toLowerCase()));
  try {
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 't@example.com');
    git(main, 'config', 'user.name', 't');
    assert.strictEqual(bd(['init', '--server', '--prefix', 'nkgr', '--quiet', '--skip-hooks'], main).status, 0);
    assert.strictEqual(bd(['create', 'hello', '--silent'], main).status, 0);
    git(main, 'add', '-A');
    if (git(main, 'status', '--porcelain')) git(main, 'commit', '-qm', 'init');
    const wt = path.join(main, '.beads', 'worktrees', 'w1');
    git(main, 'worktree', 'add', '-q', '-b', 'b1', wt);

    const broken = bd(['list', '--json'], wt, { [pathKey]: nogit });
    assert.notStrictEqual(broken.status, 0, 'precondition: without git and without a redirect, bd in the worktree fails');
    assert.strictEqual(own(wt).length, 1, 'precondition: it started its own server');

    const r = spawnSync(process.execPath, [path.join(__dirname, 'repair-worktree-stores.js'), `--repo=${main}`], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.strictEqual(own(wt).length, 0, 'its server is stopped');
    assert.ok(!fs.existsSync(path.join(wt, '.beads', 'dolt-server-config.yaml')), 'runtime files removed');

    const fixed = bd(['list', '--json'], wt, { [pathKey]: nogit });
    assert.strictEqual(fixed.status, 0, fixed.stderr);
    assert.ok(JSON.parse(fixed.stdout).some((i) => i.title === 'hello'));
    assert.strictEqual(own(wt).length, 0, 'and it does not start another');
  } finally {
    for (const p of listDoltProcesses()) {
      if (fwd(configOf(p.commandLine) ?? '').toLowerCase().startsWith(fwd(root).toLowerCase())) { try { process.kill(p.pid); } catch { /* gone */ } }
    }
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Windows file lock */ }
  }
});
