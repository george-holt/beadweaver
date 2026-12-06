import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { bdSpawn } from '../fakes/realBd';

/**
 * bw-nakg: a bead worktree carries its own tracked `.beads/metadata.json` + `config.yaml`. When `bd` there cannot ask
 * git for the main checkout, it falls back to that copy and auto-starts a Dolt server from the worktree's own
 * `dolt-server-config.yaml`, which has no database (observed on bd 1.3.1: probes 2026-10-30). The dispatcher pins every
 * bead worktree it makes to the main store with an absolute `.beads/redirect`, which bd honours without git.
 *
 * Real bd, scratch repo, sealed HOME; the main store's server is stopped in teardown. Skipped when bd or dolt is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', BD_NO_METRICS: '1' };

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function available(cmd: string): boolean {
  return (cmd === 'bd' ? bdSpawn(['version'], { stdio: 'ignore' }) : spawnSync(cmd, ['version'], { stdio: 'ignore' })).status === 0;
}

/** PATH with every directory that holds git removed, so bd's `git rev-parse` cannot run. */
function pathWithoutGit(): { key: string; value: string } {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';
  const value = (process.env[key] ?? '')
    .split(path.delimiter)
    .filter((dir) => !fs.existsSync(path.join(dir, exe)))
    .join(path.delimiter);
  return { key, value };
}

suite('bead worktrees are pinned to the main store (bw-nakg)', function () {
  this.timeout(180000);
  let root = '';
  let main = '';
  let home = '';

  const bd = (args: string[], cwd: string, extra: Record<string, string> = {}) =>
    bdSpawn(args, { cwd, env: { ...process.env, ...ENV, HOME: home, USERPROFILE: home, ...extra } });

  suiteSetup(function () {
    if (!available('bd') || !available('dolt')) {
      console.log('SKIPPED: bd or dolt is not installed');
      this.skip();
    }
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-nakg-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
    main = path.join(root, 'main');
    fs.mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 't@example.com');
    git(main, 'config', 'user.name', 't');
    assert.strictEqual(bd(['init', '--server', '--prefix', 'nkg', '--quiet', '--skip-hooks'], main).status, 0, 'bd init');
    assert.strictEqual(bd(['create', 'hello', '--silent'], main).status, 0, 'bd create');
    git(main, 'add', '-A');
    if (git(main, 'status', '--porcelain')) {
      git(main, 'commit', '-qm', 'init'); // bd init may already have committed its files
    }
  });

  suiteTeardown(() => {
    if (!root) {
      return;
    }
    bd(['dolt', 'stop'], main);
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // a Windows file lock on the scratch repo is not a test failure
    }
  });

  test('ensure writes an absolute .beads/redirect to the main store', async () => {
    const w = await gitBeadWorkspaces(main).ensure('nkg-a');
    const redirect = fs.readFileSync(path.join(w.path, '.beads', 'redirect'), 'utf8').trim();
    assert.strictEqual(path.resolve(redirect).toLowerCase(), path.join(main, '.beads').toLowerCase());
    assert.ok(path.isAbsolute(redirect), 'absolute: a relative target is ignored by bd when it does not resolve');
  });

  test('bd in the worktree reads the main store and starts no server of its own, even with git unavailable', async () => {
    const w = await gitBeadWorkspaces(main).ensure('nkg-b');
    const nogit = pathWithoutGit();
    const r = bd(['list', '--json'], w.path, { [nogit.key]: nogit.value });
    assert.strictEqual(r.status, 0, `bd list failed: ${r.stderr}`);
    assert.ok(JSON.parse(r.stdout).some((i: { title: string }) => i.title === 'hello'), 'it saw the main store\'s bead');
    const own = ['dolt', 'dolt-server-config.yaml', 'dolt-server.pid', 'dolt-server.port'].filter((f) => fs.existsSync(path.join(w.path, '.beads', f)));
    assert.deepStrictEqual(own, [], 'no runtime files of a per-worktree server');
  });

  test('ensure on a reused worktree repairs a missing redirect', async () => {
    const ws = gitBeadWorkspaces(main);
    const w = await ws.ensure('nkg-c');
    fs.rmSync(path.join(w.path, '.beads', 'redirect'));
    await ws.ensure('nkg-c');
    assert.ok(fs.existsSync(path.join(w.path, '.beads', 'redirect')));
  });

  test('a repo with no .beads gets no redirect written', async () => {
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain);
    git(plain, 'init', '-q', '-b', 'main');
    git(plain, 'config', 'user.email', 't@example.com');
    git(plain, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(plain, 'a.txt'), 'a');
    git(plain, 'add', '.');
    git(plain, 'commit', '-qm', 'init');
    const w = await gitBeadWorkspaces(plain).ensure('nkg-d');
    assert.ok(!fs.existsSync(path.join(w.path, '.beads', 'redirect')));
  });
});
