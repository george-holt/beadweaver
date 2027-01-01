import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { Launcher, LauncherBackend, SessionTerminals } from '../../dispatch/launcher';
import { InstallDependencies, sharedDependenciesDir } from '../../dispatch/sharedDependencies';
import { ensureWorktreeDependencies, provideDependencies, unlinkCheckoutLinks } from '../../dispatch/verifyWorkspace';
import { ActionLatency, LatencySample } from '../../metrics/actionLatency';
import { FakeIssueBackend } from '../fakes/fakeBackend';

/** As many packages as a real project has, so linking them is timed at a realistic size. */
const PACKAGES = 600;

suite('shared dependencies (bw-weaj, real git)', () => {
  let root: string;
  let repo: string;
  let home: string;
  let installs: number;
  const before = process.env.BEADWEAVER_HOME;

  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
  const write = (p: string, text: string) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  const names = [...Array.from({ length: PACKAGES }, (_, i) => `dep${i}`), '@scope/one'];
  const entries = (version: string) => Object.fromEntries(names.map((n) => [`node_modules/${n}`, { version, resolved: `https://example.invalid/${n}.tgz` }]));
  const lockfile = (version: string) => JSON.stringify({ name: 'x', lockfileVersion: 3, packages: { '': { name: 'x' }, ...entries(version) } });

  /** Stands in for `npm ci`: installs what the directory's own lockfile lists, and is counted. */
  const install: InstallDependencies = async (dir) => {
    installs++;
    const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version: string }> };
    const installed = Object.fromEntries(Object.entries(lock.packages).filter(([k]) => k !== ''));
    for (const [key, entry] of Object.entries(installed)) {
      write(path.join(dir, key, 'index.js'), `module.exports = '${entry.version}';\n`);
    }
    write(path.join(dir, 'node_modules', '.package-lock.json'), JSON.stringify({ packages: installed }));
    return { exitCode: 0, output: '' };
  };

  const repair = (wt: string) => ensureWorktreeDependencies(wt, 60_000, { home, install });

  function worktree(id: string): string {
    const wt = path.join(root, id);
    git('worktree', 'add', '-q', '-b', `bead/${id}`, wt);
    return wt;
  }

  /** The one shared copy's `node_modules`. */
  function sharedModules(): string {
    const dir = sharedDependenciesDir(home);
    const copies = fs.readdirSync(dir);
    assert.strictEqual(copies.length, 1, copies.join(', '));
    return path.join(dir, copies[0], 'node_modules');
  }

  const read = (nm: string, name: string) => fs.readFileSync(path.join(nm, name, 'index.js'), 'utf8');

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-shared-'));
    repo = path.join(root, 'repo');
    home = path.join(root, 'home');
    installs = 0;
    fs.mkdirSync(repo);
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    write(path.join(repo, '.gitignore'), 'node_modules\n');
    write(path.join(repo, 'package.json'), JSON.stringify({ name: 'x' }));
    write(path.join(repo, 'package-lock.json'), lockfile('2.0.0'));
    git('add', '-A');
    git('commit', '-q', '-m', 'files');
    // the main checkout's install is out of date: it was made from the previous lockfile
    write(path.join(repo, 'node_modules', '.package-lock.json'), JSON.stringify({ packages: entries('1.0.0') }));
    write(path.join(repo, 'node_modules', 'dep0', 'index.js'), "module.exports = '1.0.0';\n");
  });

  teardown(async () => {
    for (const name of fs.readdirSync(root)) {
      await unlinkCheckoutLinks(path.join(root, name));
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('AC1 AC2: two launches against a stale main install install once, and the second takes under 3 seconds', async () => {
    const bead = (id: string): Issue => ({ id, title: id, status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [] });
    const backend = new FakeIssueBackend();
    backend.seed(bead('bw-a'));
    backend.seed(bead('bw-b'));
    const terminals: SessionTerminals = { open: () => undefined, focus: () => false, show: () => false, hide: () => false, isLive: () => false, close: () => undefined } as unknown as SessionTerminals;
    const workspaces = {
      ensure: async (id: string) => ({ branch: `bead/${id}`, path: worktree(id), created: { branch: true, worktree: true } }),
      discard: async () => undefined,
      push: async () => undefined,
    };
    const launcher = new Launcher(backend as unknown as LauncherBackend, terminals, () => 5, () => [], () => undefined, workspaces as never, () => 'sid', undefined, undefined, undefined, undefined, repair);
    const samples: LatencySample[] = [];
    const recorder = new ActionLatency({ sink: { append: (s) => void samples.push(s), flush: async () => undefined } });
    const launch = async (id: string): Promise<number> => {
      const sample = recorder.begin({ action: 'beadweaver.startSessionBead', beadId: id, views: [] });
      const result = await sample.run(() => launcher.launch(id));
      assert.strictEqual(result.launched, true, JSON.stringify(result));
      sample.abandon('read');
      return samples[samples.length - 1].phases?.find((p) => p.name === 'launch: dependencies')?.durationMs ?? NaN;
    };

    await launch('bw-a');
    const second = await launch('bw-b');

    assert.strictEqual(installs, 1);
    assert.ok(second < 3000, `second launch's dependency step took ${second} ms`);
    for (const id of ['bw-a', 'bw-b']) {
      const nm = path.join(root, id, 'node_modules');
      assert.strictEqual(read(nm, 'dep7'), "module.exports = '2.0.0';\n");
      assert.strictEqual(read(nm, '@scope/one'), "module.exports = '2.0.0';\n");
      assert.strictEqual(fs.realpathSync(path.join(nm, 'dep7')), fs.realpathSync(path.join(sharedModules(), 'dep7')));
    }
    assert.strictEqual(read(path.join(repo, 'node_modules'), 'dep0'), "module.exports = '1.0.0';\n", "the user's checkout is not touched");
    assert.deepStrictEqual(await repair(path.join(root, 'bw-a')), { repaired: false, ok: true });
  });

  function assertSharedIntact(): void {
    const nm = sharedModules();
    for (const name of names) {
      assert.strictEqual(read(nm, name), "module.exports = '2.0.0';\n");
    }
  }

  test('AC3: removing a linked worktree leaves the shared copy as it was', async () => {
    const wt = worktree('bw-a');
    await repair(wt);
    await unlinkCheckoutLinks(wt);
    git('worktree', 'remove', '--force', wt);
    assert.ok(!fs.existsSync(wt));
    assertSharedIntact();
  });

  test('AC3: a recursive remove that does not unlink first leaves the shared copy as it was', async () => {
    const wt = worktree('bw-a');
    await repair(wt);
    // The asynchronous remove, as every remover in src/ uses on a checkout: it unlinks a junction. `fs.rmSync` is not
    // that: in VS Code's runtime (Node 24.22.3, Electron 43.8.13) it deletes the files behind each link (bw-veipw).
    await fs.promises.rm(wt, { recursive: true, force: true });
    git('worktree', 'prune');
    assertSharedIntact();
  });

  test("AC3: the session's own npm ci in a linked worktree leaves the shared copy as it was", async () => {
    const wt = worktree('bw-a');
    await repair(wt);
    // the bead drops every dependency and installs for itself: npm ci empties the worktree's node_modules
    write(path.join(wt, 'package-lock.json'), JSON.stringify({ name: 'x', lockfileVersion: 3, requires: true, packages: { '': { name: 'x' } } }));
    execFileSync('npm ci --offline --no-audit --no-fund', { cwd: wt, shell: true as unknown as string, windowsHide: true });
    assert.ok(!fs.existsSync(path.join(wt, 'node_modules', 'dep7')));
    assertSharedIntact();
  });

  test("a worktree whose lockfile changes gets another copy; a copy no worktree links any more is removed", async () => {
    const wt = worktree('bw-a');
    await repair(wt);
    const first = sharedModules();
    write(path.join(wt, 'package-lock.json'), lockfile('3.0.0'));
    await repair(wt);
    assert.strictEqual(read(path.join(wt, 'node_modules'), 'dep7'), "module.exports = '3.0.0';\n");
    assert.strictEqual(installs, 2);
    assert.ok(!fs.existsSync(first), 'the unused copy is removed');
  });

  test('a shared copy that was emptied is built again', async () => {
    const wt = worktree('bw-a');
    await repair(wt);
    fs.rmSync(path.join(sharedModules(), '.package-lock.json'));
    const result = await repair(wt);
    assert.strictEqual(result.repaired, true);
    assert.strictEqual(installs, 2);
    assertSharedIntact();
  });

  test("a check's checkout links the shared copy, not the main checkout's stale install", async () => {
    process.env.BEADWEAVER_HOME = home;
    try {
      const first = worktree('bw-a');
      const second = worktree('bw-b');
      assert.match((await provideDependencies(first, repo, 60_000, install))?.detail ?? '', /installed and linked the shared install/);
      assert.match((await provideDependencies(second, repo, 60_000, install))?.detail ?? '', /; linked the shared install/);
      assert.strictEqual(installs, 1);
      assert.strictEqual(read(path.join(second, 'node_modules'), 'dep7'), "module.exports = '2.0.0';\n");
    } finally {
      if (before === undefined) {
        delete process.env.BEADWEAVER_HOME;
      } else {
        process.env.BEADWEAVER_HOME = before;
      }
    }
  });

  test('a repo with a root install script installs in the worktree, as before', async () => {
    write(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', scripts: { postinstall: 'node patch.js' } }));
    git('commit', '-q', '-am', 'postinstall');
    const wt = worktree('bw-a');
    const result = await repair(wt);
    assert.match(result.detail ?? '', /ran npm ci/);
    assert.ok(!fs.existsSync(sharedDependenciesDir(home)));
  });
});
