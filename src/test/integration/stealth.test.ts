import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { bdAvailable, runBd } from '../fakes/realBd';
import { checkStore, profileFor, withEnv, workspaceEnv } from '../../backend/storageProfile';
import { pinWorktreeStore } from '../../dispatch/beadWorkspaces';
import { projectName } from '../../settings/projectSettings';
import { STEALTH_INIT_ARGS, outsideStoreDir, recordMode, beadsTrackedAsync,commonExcludePath, excludeBeads, globalBdConfigPath, initializeBeadsStealth, initializeBeadStore, isolatedHomeEnv } from '../../backend/stealth';

/**
 * bw-dfsv.1 AC5. Real git and bd in a temp repo, with a temp HOME and a temp GIT_CONFIG_GLOBAL: never the real home,
 * the real global git config or bw-demo (docs/testing.md).
 */
const bdInstalled = bdAvailable;

suite('stealth init (bw-dfsv.1)', function () {
  this.timeout(180000);
  let base = '';
  let repo = '';
  let globalConfig = '';
  let env: NodeJS.ProcessEnv;
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env }).trim();

  suiteSetup(function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so stealth init cannot run');
      this.skip();
    }
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stealth-'));
    const home = path.join(base, 'home');
    fs.mkdirSync(home);
    globalConfig = path.join(base, 'gitconfig');
    fs.writeFileSync(globalConfig, '[user]\n\tname = Test\n\temail = test@example.com\n');
    env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_CONFIG_NOSYSTEM: '1',
      BEADS_DOLT_SHARED_SERVER: 'false',
      BD_DOLT_SHARED_SERVER: 'false',
    };
    delete env.BEADS_DIR;
    repo = path.join(base, 'team-repo');
    fs.mkdirSync(repo);
    git('init', '-q', '.');
    fs.writeFileSync(path.join(repo, 'README.md'), 'team code\n');
    git('add', '.');
    git('commit', '-qm', 'initial');
  });

  suiteTeardown(() => {
    if (base) {
      try {
        fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // a lingering Dolt handle on Windows; the temp dir is the OS's to reap
      }
    }
  });

  test('Initialize Beads in Stealth commits nothing, shows nothing, touches no global config and sets no hooks path', async () => {
    const globalBefore = fs.readFileSync(globalConfig);
    const headBefore = git('rev-parse', 'HEAD');
    // bd finds its user-level config through the OS account, not HOME: init --stealth rewrites the REAL one (bw-dfsv.1), so the guard must put it back.
    const bdGlobal = globalBdConfigPath();
    const bdGlobalBefore = fs.existsSync(bdGlobal) ? fs.readFileSync(bdGlobal) : null;
    initializeBeadsStealth(repo, { prefix: 'zz', env });
    const bdGlobalAfter = fs.existsSync(bdGlobal) ? fs.readFileSync(bdGlobal) : null;
    assert.ok(bdGlobalBefore === null ? bdGlobalAfter === null : bdGlobalAfter !== null && bdGlobalAfter.equals(bdGlobalBefore), "bd's user-level config is as it was");
    assert.ok(fs.existsSync(path.join(repo, '.beads')), 'bd created the store');
    assert.strictEqual(git('status', '--porcelain'), '', 'git status --porcelain is empty');
    assert.strictEqual(git('rev-parse', 'HEAD'), headBefore, 'no commit was added');
    assert.ok(fs.readFileSync(globalConfig).equals(globalBefore), 'the global git config is byte-identical');
    assert.strictEqual(spawnSync('git', ['config', '--get', 'core.hooksPath'], { cwd: repo, env }).status, 1, 'core.hooksPath is unset');
    const home = env.HOME!;
    for (const f of ['.config/git/ignore', '.config/git/attributes', '.gitignore_global', '.gitattributes']) {
      assert.ok(!fs.existsSync(path.join(home, f)), `no global ${f} was written`);
    }
    const exclude = fs.readFileSync(commonExcludePath(repo, env), 'utf8').split(/\r?\n/).map((l) => l.trim());
    assert.ok(exclude.includes('.beads/'), '.beads/ is listed in .git/info/exclude');
    assert.ok(exclude.includes('test-results/'), "test-results/, the merge queue's run log, is listed too (bw-dfsv.8)");
    fs.mkdirSync(path.join(repo, 'test-results'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'test-results', 'runs.jsonl'), '{}\n');
    assert.strictEqual(git('status', '--porcelain'), '', 'a test-results/ run log leaves git status empty');
    fs.rmSync(path.join(repo, 'test-results'), { recursive: true, force: true });
    assert.strictEqual(await beadsTrackedAsync(repo, env), false);
  });

  test('the init environment moves every home variable a Windows program reads', () => {
    const home = path.join(base, 'elsewhere');
    const e = isolatedHomeEnv({ HOME: 'x', USERPROFILE: 'x', HOMEDRIVE: 'Z:', HOMEPATH: '\\real' }, home, base);
    assert.strictEqual(e.HOME, home);
    assert.strictEqual(e.USERPROFILE, home);
    assert.strictEqual(path.resolve(`${e.HOMEDRIVE}${e.HOMEPATH}`), path.resolve(home));
  });

  test('excluding twice adds one line, and the flags are the verified set', () => {
    assert.strictEqual(excludeBeads(repo, env), false, 'already listed: nothing written');
    const lines = fs.readFileSync(commonExcludePath(repo, env), 'utf8').split(/\r?\n/).filter((l) => l.trim() === '.beads/');
    assert.strictEqual(lines.length, 1);
    assert.ok(STEALTH_INIT_ARGS.includes('--skip-hooks') && STEALTH_INIT_ARGS.includes('--stealth'));
  });
});

/**
 * bw-egej.7 AC1. Setup in an empty folder (no code, no remote) makes a store for one person, whatever the Stealth choice:
 * git tracks nothing of it and the store has no Dolt remote. Real git and bd, temp HOME, never the real one.
 */
suite('setup makes one local store (bw-egej.7)', function () {
  this.timeout(180000);
  let base = '';
  let env: NodeJS.ProcessEnv;

  suiteSetup(function () {
    if (!bdInstalled()) {
      this.skip();
    }
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-onestore-'));
    const home = path.join(base, 'home');
    fs.mkdirSync(home);
    const gitconfig = path.join(base, 'gitconfig');
    fs.writeFileSync(gitconfig, '[user]\n\tname = Test\n\temail = test@example.com\n');
    env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };
    delete env.BEADS_DIR;
  });

  suiteTeardown(() => {
    try {
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // a lingering Dolt handle on Windows; the OS reaps the temp folder
    }
  });

  {
    test('git ls-files shows nothing of the store and the store has no remote', () => {
      const repo = path.join(base, 'empty');
      fs.mkdirSync(repo);
      const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env }).trim();
      git('init', '-q', '.');
      initializeBeadStore(repo, { prefix: 'zz', env });
      assert.ok(fs.existsSync(path.join(repo, '.beads')), 'the store exists on this machine');
      assert.strictEqual(git('ls-files'), '', 'git tracks nothing');
      assert.strictEqual(git('status', '--porcelain'), '', 'git status shows nothing');
      const remotes = runBd(['dolt', 'remote', 'list'], { cwd: repo, env });
      assert.ok(!/https?:|git@|file:|ssh:|\borigin\b/i.test(remotes), `the store has no remote, bd said: ${remotes.trim()}`);
      assert.strictEqual(spawnSync('git', ['config', '--get', 'core.hooksPath'], { cwd: repo, env }).status, 1, 'no bd git hooks path');
      assert.ok(!fs.existsSync(path.join(repo, '.git', 'hooks', 'pre-commit')), 'bd installed no pre-commit hook');
    });
  }
});

/**
 * bw-dfsv.2 AC1. The store under a temp home (never ~/.beadweaver): the backend, a bead worktree and a launched session's
 * env all reach it, and the checkout shows nothing. Real git and bd.
 */
suite('stealth outside store (bw-dfsv.2)', function () {
  this.timeout(240000);
  let base = '';
  let repo = '';
  let home = '';
  let wt = '';
  let env: NodeJS.ProcessEnv;
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim();
  const noSecrets = { get: async () => undefined };
  const storeEnv = async (): Promise<Record<string, string>> => ({ BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', ...(await workspaceEnv(repo, noSecrets, home)()) });

  suiteSetup(function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the outside store cannot be exercised');
      this.skip();
    }
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-outside-'));
    home = path.join(base, 'bwhome');
    const userHome = path.join(base, 'userhome');
    fs.mkdirSync(userHome);
    const gitConfig = path.join(base, 'gitconfig');
    fs.writeFileSync(gitConfig, '[user]\n\tname = Test\n\temail = test@example.com\n');
    env = { ...process.env, HOME: userHome, USERPROFILE: userHome, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1', BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };
    delete env.BEADS_DIR;
    repo = path.join(base, 'team-repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '.');
    fs.writeFileSync(path.join(repo, 'README.md'), 'team code\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'initial');
    recordMode(home, repo, 'stealthOn', 'home');
  });

  suiteTeardown(() => {
    if (base) {
      try {
        fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // a lingering Dolt handle on Windows
      }
    }
  });

  test('create, list and update through the backend hit the outside store; the checkout shows nothing', async () => {
    const dir = outsideStoreDir(home, repo)!;
    assert.strictEqual(dir, path.join(home, 'stores', projectName(repo), '.beads'));
    initializeBeadsStealth(repo, { prefix: 'zz', env, storeDir: dir });
    assert.ok(fs.existsSync(path.join(dir, 'metadata.json')), 'the store is under the temp home');
    assert.ok(!fs.existsSync(path.join(repo, '.beads', 'metadata.json')), 'no store in the checkout');
    const backend = new BdBackend(repo, execBd, storeEnv);
    const created = await backend.create({ title: 'outside', issueType: 'task', priority: 2 });
    assert.ok((await backend.list()).some((i) => i.id === created.id));
    await backend.update(created.id, { status: 'in_progress' });
    assert.strictEqual((await backend.show(created.id)).status, 'in_progress');
    assert.ok(fs.readdirSync(dir).some((n) => n !== 'metadata.json'), 'the writes landed in the outside store');
    assert.strictEqual(git(repo, 'status', '--porcelain'), '', 'git status --porcelain is empty');
    const cleanable = git(repo, 'clean', '-ndx');
    assert.ok(!cleanable.includes('.beads') && !cleanable.includes('bwhome'), `git clean -ndx lists no store file: ${cleanable}`);
    assert.strictEqual(profileFor(repo, home).beadsDir, dir);
    assert.strictEqual(await checkStore(profileFor(repo, home), withEnv(execBd, storeEnv)), undefined, 'the preflight accepts the outside store');
  });

  test("a bead worktree's bd sees the same beads, by redirect and by the session env", async () => {
    const dir = outsideStoreDir(home, repo)!;
    wt = path.join(base, 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/zz-1', wt);
    const ids = async (e: Record<string, string>): Promise<string[]> =>
      (JSON.parse((await execBd(['list', '--all', '--json'], wt, undefined, e)).stdout) as { id: string }[]).map((i) => i.id);
    const want = (await new BdBackend(repo, execBd, storeEnv).list()).map((i) => i.id);
    assert.ok(want.length > 0);
    assert.deepStrictEqual(await ids(await storeEnv()), want, 'with the session env');
    await pinWorktreeStore(repo, wt, dir);
    assert.deepStrictEqual(await ids({ BEADS_DOLT_SHARED_SERVER: 'false' }), want, 'by the worktree redirect alone');
    assert.strictEqual(git(wt, 'status', '--porcelain'), '', 'the worktree shows nothing');
    assert.strictEqual(git(repo, 'status', '--porcelain'), '');
  });
});
