import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chosenStoreDir } from '../../backend/setupReconcile';
import type { DependencyPorts } from '../../views/setupChecks';
import { saveChoice, type SetupDeps } from '../../views/setupSave';

/**
 * bw-pwys: Save in an empty folder creates the git repo. Temp folder, temp home, temp GIT_CONFIG_GLOBAL only
 * (docs/testing.md); the bead store is stubbed (the real `bd init` builds a Dolt database), git is real.
 */

const present: DependencyPorts = {
  git: async () => 'git version 2.51.0',
  bd: async () => 'bd version 1.3.1 (abc)',
  claude: async () => '/usr/bin/claude',
  gh: async () => 'ok',
  commandsInstalled: () => true,
};

interface Fix {
  base: string;
  folder: string;
  home: string;
  globalConfig: string;
  env: NodeJS.ProcessEnv;
}

function makeFolder(): Fix {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pwys-'));
  const globalConfig = path.join(base, 'gitconfig');
  fs.writeFileSync(globalConfig, '[core]\n\tautocrlf = false\n'); // no identity: the page asked for one
  const folder = path.join(base, 'fresh-folder');
  fs.mkdirSync(folder);
  return { base, folder, home: path.join(base, 'home'), globalConfig, env: { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1', HOME: base, USERPROFILE: base } };
}

const git = (f: Fix, ...args: string[]): string => execFileSync('git', args, { cwd: f.folder, encoding: 'utf8', env: f.env }).trim();

function deps(f: Fix): SetupDeps {
  return {
    home: f.home,
    repoRoot: f.folder,
    env: f.env,
    checks: present,
    originUrl: () => undefined,
    folder: () => ({ hasGit: fs.existsSync(path.join(f.folder, '.git')) }),
    initStore: (t) => {
      const dir = chosenStoreDir(t);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'metadata.json'), '{}\n');
    },
  };
}

const choose = { type: 'choose', mode: 'stealthOff', idPrefix: 'fr', initBranch: 'trunk', gitName: 'Ada Lovelace', gitEmail: 'ada@example.invalid' };
const listing = (dir: string): string[] => fs.readdirSync(dir).sort();

suite('folder init git (bw-pwys)', function () {
  this.timeout(60000);

  test('an approved Save in an empty folder yields a repo on the named branch with exactly one empty commit (AC1)', async () => {
    const f = makeFolder();
    const first = await saveChoice(deps(f), choose);
    assert.strictEqual(first.kind, 'plan');
    assert.deepStrictEqual(first.kind === 'plan' ? first.changes.map((c) => c.id) : [], ['noGit']);
    const r = await saveChoice(deps(f), { ...choose, approve: ['noGit', 'noExclude', 'noStore'] });
    assert.strictEqual(r.kind, 'saved', JSON.stringify(r));
    assert.strictEqual(git(f, 'symbolic-ref', '--short', 'HEAD'), 'trunk');
    assert.strictEqual(git(f, 'rev-list', '--count', 'HEAD'), '1');
    assert.strictEqual(git(f, 'ls-tree', '-r', 'HEAD'), '', 'the commit holds no files');
    assert.strictEqual(git(f, 'log', '-1', '--format=%s'), 'Initial commit');
  });

  test('the identity is set in the repo .git/config and the global git config is byte-identical (AC2)', async () => {
    const f = makeFolder();
    const before = fs.readFileSync(f.globalConfig);
    const r = await saveChoice(deps(f), { ...choose, approve: ['noGit', 'noExclude', 'noStore'] });
    assert.strictEqual(r.kind, 'saved', JSON.stringify(r));
    const local = fs.readFileSync(path.join(f.folder, '.git', 'config'), 'utf8');
    assert.match(local, /name = Ada Lovelace/);
    assert.match(local, /email = ada@example\.invalid/);
    assert.ok(before.equals(fs.readFileSync(f.globalConfig)), 'GIT_CONFIG_GLOBAL changed');
  });

  test('a declined approval leaves the folder unchanged (AC3)', async () => {
    const f = makeFolder();
    const before = listing(f.base);
    const r = await saveChoice(deps(f), choose); // nothing approved: the page shows the plan and the user declines
    assert.strictEqual(r.kind, 'plan');
    assert.deepStrictEqual(listing(f.folder), []);
    assert.ok(!fs.existsSync(f.home), 'nothing recorded under the home folder');
    assert.deepStrictEqual(listing(f.base), before);
  });

  test('the page reads the folder once: after git init is approved, the next Save moves on to the bead store (bw-xggx)', async () => {
    const f = makeFolder();
    const stale: SetupDeps = { ...deps(f), folder: () => ({ hasGit: false }) }; // what the open page still holds
    const first = await saveChoice(stale, { ...choose, approve: ['noGit'] });
    assert.strictEqual(first.kind, 'plan', JSON.stringify(first));
    assert.ok(fs.existsSync(path.join(f.folder, '.git')), 'git init ran');
    const ids = first.kind === 'plan' ? first.changes.map((c) => c.id) : [];
    assert.ok(!ids.includes('noGit'), `git init is not offered again: ${ids.join(',')}`);
    const done = await saveChoice(stale, { ...choose, approve: ids });
    assert.strictEqual(done.kind, 'saved', JSON.stringify(done));
  });

  test('an invalid branch name is refused before anything is created', async () => {
    const f = makeFolder();
    const r = await saveChoice(deps(f), { ...choose, initBranch: 'bad name', approve: ['noGit'] });
    assert.strictEqual(r.kind, 'refused');
    assert.deepStrictEqual(listing(f.folder), []);
  });
});
