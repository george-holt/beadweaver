import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chosenStoreDir, reconcile, type MismatchId, type ReconcileTarget } from '../../backend/setupReconcile';
import { outsideBeadsDir } from '../../backend/repositoryPath';
import { projectName, projectSettingsPath } from '../../settings/projectSettings';
import { repoMode } from '../../backend/stealth';
import type { DependencyPorts } from '../../views/setupChecks';
import { saveChoice, type SetupDeps } from '../../views/setupSave';

/**
 * bw-mmxu: Save choice reconciles the repo with the chosen mode, with approval, checks dependencies, then closes.
 * Every repo is a temp repo with a temp home and an isolated git config (docs/testing.md); bd init and bd are stubbed
 * (the real `bd init` builds a Dolt database), git is real.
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
  repo: string;
  home: string;
  env: NodeJS.ProcessEnv;
}

const git = (f: Fix, ...args: string[]): string => execFileSync('git', args, { cwd: f.repo, encoding: 'utf8', env: f.env }).trim();

/** A real repo with one commit and, optionally, each thing the reconcile step looks at. */
function makeRepo(opts: { tracked?: boolean; exclude?: boolean; store?: boolean; syncRemote?: string } = {}): Fix {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mmxu-'));
  const gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '[user]\n\tname = Test\n\temail = test@example.invalid\n');
  const f: Fix = { base, repo: path.join(base, 'team-repo'), home: path.join(base, 'home'), env: { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' } };
  fs.mkdirSync(f.repo);
  git(f, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(f.repo, 'README.md'), 'hello\n');
  git(f, 'add', '-A');
  git(f, 'commit', '-q', '-m', 'first');
  if (opts.store || opts.tracked || opts.syncRemote) {
    fs.mkdirSync(path.join(f.repo, '.beads'));
    fs.writeFileSync(path.join(f.repo, '.beads', 'metadata.json'), '{}\n');
    fs.writeFileSync(path.join(f.repo, '.beads', 'config.yaml'), opts.syncRemote ? `sync.remote: ${opts.syncRemote}\n` : 'issue-prefix: x\n');
  }
  if (opts.tracked) {
    git(f, 'add', '-f', '.beads');
    git(f, 'commit', '-q', '-m', 'track beads');
  }
  if (opts.exclude !== false) {
    fs.appendFileSync(path.join(f.repo, '.git', 'info', 'exclude'), '.beads/\ntest-results/\n');
  }
  return f;
}

/** Everything a declined save must leave alone: the working tree, the exclude file, HEAD, the index and the home folder. */
function snapshot(f: Fix): string {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.name === '.git') {
        continue;
      }
      if (e.isDirectory()) {
        walk(p);
      } else {
        files[path.relative(f.base, p)] = fs.readFileSync(p, 'utf8');
      }
    }
  };
  walk(f.base);
  return JSON.stringify({
    files,
    exclude: fs.readFileSync(path.join(f.repo, '.git', 'info', 'exclude'), 'utf8'),
    head: git(f, 'rev-parse', 'HEAD'),
    index: git(f, 'ls-files', '-s'),
    homeExists: fs.existsSync(f.home),
  });
}

const target = (f: Fix, over: Partial<ReconcileTarget> = {}): ReconcileTarget => ({ home: f.home, repoRoot: f.repo, mode: 'stealthOff', storeLocation: 'checkout', idPrefix: 'tr', hasGit: true, env: f.env, ...over });
const ids = async (f: Fix, over: Partial<ReconcileTarget> = {}): Promise<MismatchId[]> => (await reconcile(target(f, over))).map((m) => m.id);

function deps(f: Fix, over: Partial<SetupDeps> = {}): SetupDeps {
  return {
    home: f.home,
    repoRoot: f.repo,
    env: f.env,
    checks: present,
    originUrl: () => undefined,
    // bd init builds a Dolt database; the stub puts the files a store has where the real one would.
    initStore: (t) => {
      const dir = chosenStoreDir(t);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'metadata.json'), '{}\n');
    },
    // `bd config unset sync.remote`: the stub takes the line out of the store's config.yaml.
    runBd: async (_args, _cwd, env) => {
      const file = path.join(env.BEADS_DIR ?? path.join(f.repo, '.beads'), 'config.yaml');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^sync\.remote:.*\n/m, ''));
    },
    ...over,
  };
}

const projectFile = (f: Fix): string => projectSettingsPath(f.home, projectName(f.repo));
const choose = { type: 'choose', mode: 'stealthOff', idPrefix: 'tr' };

suite('Save choice reconciles the repo with the chosen mode (bw-mmxu AC1)', function () {
  this.timeout(60000);

  test('a repo that matches reports nothing', async () => {
    assert.deepStrictEqual(await ids(makeRepo({ store: true })), []);
  });

  test('Stealth with .beads/ tracked is a mismatch, and untracking it is a change teammates see', async () => {
    const f = makeRepo({ tracked: true });
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOn' }), ['trackedBeads']);
    const m = (await reconcile(target(f, { mode: 'stealthOn' })))[0];
    assert.strictEqual(m.teammatesSee, true);
    assert.match(m.touches, /index|commit/i);
  });

  test('a repo whose .git/info/exclude lacks .beads/ is a mismatch', async () => {
    const f = makeRepo({ store: true, exclude: false });
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOn' }), ['noExclude']);
    assert.strictEqual((await reconcile(target(f)))[0].teammatesSee, false);
  });

  test('a store with sync.remote set is a mismatch, unless the user chose to keep syncing to it', async () => {
    const f = makeRepo({ store: true, syncRemote: 'git+https://example.invalid/team.git' });
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOn' }), ['syncRemote']);
    assert.deepStrictEqual(await ids(f, { syncKept: () => true }), []);
  });

  test('no initialised store is a mismatch', async () => {
    const f = makeRepo();
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOn' }), ['noStore']);
    assert.match((await reconcile(target(f)))[0].change, /prefix "tr"/);
  });

  test('a home-folder store choice while the store is still in the checkout is a mismatch of its own', async () => {
    const f = makeRepo({ store: true });
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOn', storeLocation: 'home' }), ['storeInCheckout']);
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOff', storeLocation: 'home' }), [], 'Stealth off keeps the store in the checkout whatever the page says');
  });

  test('a folder with no git repository reconciles to the one step that creates it (bw-pwys)', async () => {
    const f = makeRepo();
    assert.deepStrictEqual(await ids(f, { hasGit: false }), ['noGit']);
  });
});

suite('Save choice asks before it changes anything (bw-mmxu AC2)', function () {
  this.timeout(60000);

  test('the page gets each proposed change with what it touches and whether teammates see it, and the repo and project file stay byte-identical', async () => {
    const f = makeRepo({ tracked: true, exclude: false, syncRemote: 'git+https://example.invalid/team.git' });
    const before = snapshot(f);
    const r = await saveChoice(deps(f), { ...choose, mode: 'stealthOn', storeLocation: 'checkout' });
    assert.strictEqual(r.kind, 'plan');
    if (r.kind !== 'plan') {
      return;
    }
    assert.deepStrictEqual(r.changes.map((c) => c.id), ['trackedBeads', 'noExclude', 'syncRemote']);
    for (const c of r.changes) {
      assert.ok(c.change && c.touches && c.teammates, `${c.id} says what it does, touches and who sees it`);
      assert.strictEqual(typeof c.teammatesSee, 'boolean');
    }
    assert.strictEqual(snapshot(f), before, 'nothing in the repo or the home folder changed');
    assert.strictEqual(fs.existsSync(projectFile(f)), false, 'no mode recorded');
  });

  test('approving only some of the changes applies none of them', async () => {
    const f = makeRepo({ tracked: true, exclude: false });
    const before = snapshot(f);
    const r = await saveChoice(deps(f), { ...choose, approve: ['noExclude'] });
    assert.strictEqual(r.kind, 'plan');
    assert.strictEqual(snapshot(f), before);
    assert.strictEqual(fs.existsSync(projectFile(f)), false);
  });
});

suite('Save choice applies the approved changes and reads them back (bw-mmxu AC3)', function () {
  this.timeout(60000);

  test('each approved change is made, the repo then matches, and only then is the mode recorded', async () => {
    const f = makeRepo({ tracked: true, exclude: false, syncRemote: 'git+https://example.invalid/team.git' });
    const commits = Number(git(f, 'rev-list', '--count', 'HEAD'));
    const r = await saveChoice(deps(f), { ...choose, mode: 'stealthOn', storeLocation: 'checkout', approve: ['trackedBeads', 'noExclude', 'syncRemote'] });
    assert.strictEqual(r.kind, 'saved', JSON.stringify(r));
    assert.strictEqual(git(f, 'ls-files', '--', '.beads'), '', '.beads/ is no longer tracked');
    assert.ok(fs.existsSync(path.join(f.repo, '.beads', 'metadata.json')), 'the files stay on disk');
    assert.strictEqual(Number(git(f, 'rev-list', '--count', 'HEAD')), commits + 1, 'one commit removes it');
    assert.strictEqual(git(f, 'log', '-1', '--format=%s'), 'Stop tracking .beads/');
    assert.strictEqual(git(f, 'status', '--porcelain'), '', 'a clean tree');
    assert.deepStrictEqual(await ids(f, { mode: 'stealthOn' }), []);
    assert.deepStrictEqual(repoMode(f.home, f.repo), { mode: 'stealthOn', recorded: true, storeLocation: 'checkout' });
  });

  test('a missing store is created with the chosen prefix, in the home folder when that was chosen', async () => {
    const f = makeRepo();
    const made: string[] = [];
    const d = deps(f);
    const stub = d.initStore!;
    d.initStore = (t) => (made.push(`${t.idPrefix}@${chosenStoreDir(t)}`), stub(t));
    const r = await saveChoice(d, { ...choose, mode: 'stealthOn', storeLocation: 'home', approve: ['noStore'] });
    assert.strictEqual(r.kind, 'saved', JSON.stringify(r));
    assert.deepStrictEqual(made, [`tr@${outsideBeadsDir(f.home, f.repo)}`]);
  });

  test('a store still in the checkout moves to the home folder when that was chosen', async () => {
    const f = makeRepo({ store: true });
    const r = await saveChoice(deps(f), { ...choose, mode: 'stealthOn', storeLocation: 'home', approve: ['storeInCheckout'] });
    assert.strictEqual(r.kind, 'saved', JSON.stringify(r));
    assert.ok(fs.existsSync(path.join(outsideBeadsDir(f.home, f.repo), 'metadata.json')));
    assert.strictEqual(fs.existsSync(path.join(f.repo, '.beads')), false);
  });

  test('a change that fails keeps the page open with the error and records nothing; the failed change leaves the index as it was', async () => {
    const f = makeRepo({ tracked: true });
    fs.writeFileSync(path.join(f.repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho blocked by hook >&2\nexit 1\n', { mode: 0o755 });
    const index = git(f, 'ls-files', '-s');
    const r = await saveChoice(deps(f), { ...choose, approve: ['trackedBeads'] });
    assert.strictEqual(r.kind, 'refused');
    assert.match(r.message, /Not saved, no mode recorded/);
    assert.match(r.message, /Stop tracking \.beads\//);
    assert.strictEqual(git(f, 'ls-files', '-s'), index, 'the staged removal was taken back');
    assert.strictEqual(fs.existsSync(projectFile(f)), false);
  });

  test('untracking refuses when the user already has other changes staged, so the commit holds only the removal', async () => {
    const f = makeRepo({ tracked: true });
    fs.writeFileSync(path.join(f.repo, 'notes.txt'), 'staged by the user\n');
    git(f, 'add', 'notes.txt');
    const r = await saveChoice(deps(f), { ...choose, approve: ['trackedBeads'] });
    assert.strictEqual(r.kind, 'refused');
    assert.match(r.message, /already staged/);
    assert.strictEqual(git(f, 'diff', '--cached', '--name-only'), 'notes.txt', 'the user\'s staging is untouched');
    assert.strictEqual(fs.existsSync(projectFile(f)), false);
  });

  test('a bd failure on a later change records nothing even though an earlier one was applied', async () => {
    const f = makeRepo({ exclude: false, syncRemote: 'git+https://example.invalid/team.git' });
    const r = await saveChoice(
      deps(f, {
        runBd: async () => {
          throw new Error('bd is busy');
        },
      }),
      { ...choose, approve: ['noExclude', 'syncRemote'] },
    );
    assert.strictEqual(r.kind, 'refused');
    assert.match(r.message, /bd is busy/);
    assert.strictEqual(fs.existsSync(projectFile(f)), false);
  });

  test('a change that does not take effect is caught by the read-back', async () => {
    const f = makeRepo({ store: true, syncRemote: 'git+https://example.invalid/team.git' });
    const r = await saveChoice(deps(f, { runBd: async () => undefined }), { ...choose, approve: ['syncRemote'] });
    assert.strictEqual(r.kind, 'refused');
    assert.match(r.message, /still does not match/);
    assert.strictEqual(fs.existsSync(projectFile(f)), false);
  });
});

suite('Save choice checks what the mode needs (bw-mmxu AC4)', function () {
  this.timeout(60000);

  test('a missing bd blocks the save, comes back with its fix, and changes and records nothing, even with every change approved', async () => {
    const f = makeRepo({ store: true, exclude: false });
    const before = snapshot(f);
    const r = await saveChoice(deps(f, { checks: { ...present, bd: async () => undefined } }), { ...choose, approve: ['noExclude'] });
    assert.strictEqual(r.kind, 'plan');
    if (r.kind !== 'plan') {
      return;
    }
    assert.deepStrictEqual(r.missing.map((m) => m.id), ['bd']);
    assert.ok(r.missing[0].fix.text.length > 0);
    assert.deepStrictEqual(r.changes.map((c) => c.id), ['noExclude'], 'the change is still listed, not applied');
    assert.strictEqual(snapshot(f), before);
    assert.strictEqual(fs.existsSync(projectFile(f)), false);
  });

  test('git, claude, an old bd and a landing by pull request without gh each block the save', async () => {
    const f = makeRepo({ store: true });
    const missing = async (checks: DependencyPorts, message: object = choose): Promise<string[]> => {
      const r = await saveChoice(deps(f, { checks }), message);
      return r.kind === 'plan' ? r.missing.map((m) => m.id) : [`not blocked: ${r.kind}`];
    };
    assert.deepStrictEqual(await missing({ ...present, git: async () => undefined }), ['git']);
    assert.deepStrictEqual(await missing({ ...present, claude: async () => undefined }), ['claude']);
    assert.deepStrictEqual(await missing({ ...present, bd: async () => 'bd version 1.2.9' }), ['bd']);
    const pr = { ...choose, mode: 'stealthOn', storeLocation: 'checkout', landing: 'pullRequest' };
    assert.deepStrictEqual(await missing({ ...present, gh: async () => 'notInstalled' }, pr), ['gh']);
    assert.deepStrictEqual(await missing({ ...present, gh: async () => 'notSignedIn' }, pr), ['gh']);
    assert.deepStrictEqual(await missing({ ...present, gh: async () => 'notInstalled' }, { ...pr, landing: 'local' }), [`not blocked: saved`], 'gh is not needed for a local landing');
  });

  test('when the repo matches and every dependency is present the save succeeds; a kept sync remote is a residual warning', async () => {
    const f = makeRepo({ store: true });
    const ok = await saveChoice(deps(f), choose);
    assert.deepStrictEqual(ok, { kind: 'saved', message: 'Saved: Stealth off.' });
    const g = makeRepo({ store: true, syncRemote: 'git+https://example.invalid/team.git' });
    const kept = await saveChoice(deps(g, { syncKept: () => true }), choose);
    assert.strictEqual(kept.kind, 'saved');
    assert.match((kept as { warning?: string }).warning ?? '', /still syncs to git\+https:\/\/example\.invalid\/team\.git/);
  });
});
