import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { STEALTH_INIT_ARGS, beadsTracked, commonExcludePath, excludeBeads, globalBdConfigPath, initializeBeadsStealth, isolatedHomeEnv } from '../../backend/stealth';

/**
 * bw-dfsv.1 AC5. Real git and bd in a temp repo, with a temp HOME and a temp GIT_CONFIG_GLOBAL: never the real home,
 * the real global git config or bw-demo (docs/testing.md).
 */
function bdInstalled(): boolean {
  return spawnSync('bd', ['--version'], { shell: process.platform === 'win32' }).status === 0;
}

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

  test('Initialize Beads in Stealth commits nothing, shows nothing, touches no global config and sets no hooks path', () => {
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
    assert.strictEqual(beadsTracked(repo, env), false);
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
