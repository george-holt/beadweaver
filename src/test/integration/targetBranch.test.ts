import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue, IssueBackend } from '../../backend/types';
import { META_MERGED_COMMIT } from '../../dispatch/conventions';
import { findMainRef, forgetMainRefs, recordedTarget,resolveMainRefAsync } from '../../dispatch/mainBranch';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { landingBranches, localBranches, setTargetBranch } from '../../dispatch/targetBranch';
import { gitMergeGit, gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { type CommandRun, ghPrHost } from '../../dispatch/prLanding';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { parseProjectSettings, projectName, projectSettingsPath } from '../../settings/projectSettings';
import { diffIfAwaitingMerge } from '../../views/beadMenuActions';
import { renderDecisionPanel } from '../../views/decisionHtml';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * bw-rjqy: a repo records a target branch other than its default (`targetBranch` in ~/.beadweaver/projects/<name>.json) and
 * every landing path follows it. The fixture is a clone whose origin/HEAD is `main`, with a feature branch `feature/report`
 * on origin that has one commit main lacks, and main has one commit the feature branch lacks: so "cut from the target" and
 * "landed on the target" cannot be mistaken for the default branch.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

function removeTree(dir: string): void {
  const clear = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        clear(full);
      } else {
        fs.chmodSync(full, 0o666);
      }
    }
  };
  clear(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}

const TARGET = 'feature/report';

suite('a repo with a recorded target branch (bw-rjqy)', function () {
  this.timeout(180000);
  let root: string;
  let origin: string;
  let repo: string;
  let home: string;
  let savedHome: string | undefined;

  const record = (settings: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(projectSettingsPath(home, projectName(repo))), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, projectName(repo)), JSON.stringify(settings));
    forgetMainRefs();
  };

  const commit = (cwd: string, file: string, message: string): string => {
    fs.writeFileSync(path.join(cwd, file), message);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-q', '-m', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };

  const makeBead = (id: string, file: string): string => {
    const wt = path.join(repo, '.beads', 'worktrees', id);
    git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, TARGET);
    commit(wt, file, `add ${file}`);
    git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
    return wt;
  };

  let featureTip: string;
  let mainOnly: string;

  setup(() => {
    savedHome = process.env.BEADWEAVER_HOME;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-target-'));
    home = path.join(root, 'home');
    process.env.BEADWEAVER_HOME = home;
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    const seed = path.join(root, 'seed');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', seed);
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) {
      git(seed, 'config', k, v);
    }
    git(seed, 'remote', 'add', 'origin', origin);
    commit(seed, 'root', 'root');
    git(seed, 'push', '-q', 'origin', 'main');
    git(seed, 'checkout', '-q', '-b', TARGET);
    featureTip = commit(seed, 'feature.txt', 'feature work');
    git(seed, 'push', '-q', 'origin', TARGET);
    git(seed, 'checkout', '-q', 'main');
    mainOnly = commit(seed, 'main-only.txt', 'main only');
    git(seed, 'push', '-q', 'origin', 'main');
    git(root, 'clone', '-q', origin, repo); // origin/HEAD -> origin/main
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) {
      git(repo, 'config', k, v);
    }
    git(repo, 'branch', TARGET, `origin/${TARGET}`);
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
    forgetMainRefs();
  });

  teardown(() => {
    if (savedHome === undefined) {
      delete process.env.BEADWEAVER_HOME;
    } else {
      process.env.BEADWEAVER_HOME = savedHome;
    }
    forgetMainRefs();
    removeTree(root);
  });

  test('AC1: with none recorded the default branch is used; recorded, the target wins, from the main checkout and a worktree', async () => {
    assert.strictEqual(await resolveMainRefAsync(repo), 'main');
    assert.strictEqual(recordedTarget(repo), undefined);
    record({ mode: 'shared' }); // a settings file that names no target changes nothing
    assert.strictEqual(await resolveMainRefAsync(repo), 'main');
    record({ targetBranch: TARGET });
    assert.strictEqual(recordedTarget(repo), TARGET);
    forgetMainRefs();
    assert.strictEqual(await resolveMainRefAsync(repo), TARGET);
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-x');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-x', wt, 'main');
    assert.strictEqual(await resolveMainRefAsync(wt), TARGET,'a bead worktree resolves to its project\'s target, not its own directory name');
    assert.strictEqual(parseProjectSettings({ targetBranch: ` ${TARGET} ` }).targetBranch, TARGET);
    assert.strictEqual(parseProjectSettings({ targetBranch: 7 }).targetBranch, undefined);
    assert.strictEqual(fs.existsSync(path.join(repo, '.beadweaver')), false, 'nothing is written into the repo');
  });

  test('bw-ntkg: the synchronous lookup answers from an old memo and refreshes it in the background', async () => {
    record({}); // creates the settings folder; `record` also forgets the memo, so the target is written by hand below
    assert.strictEqual(await resolveMainRefAsync(repo), 'main');
    fs.writeFileSync(projectSettingsPath(home, projectName(repo)), JSON.stringify({ targetBranch: TARGET }));
    const later = () => Date.now() + 60_000;
    assert.strictEqual(findMainRef(repo, later), 'main', 'the old name, without looking again on this thread');
    await new Promise((resolve) => setImmediate(resolve)); // a recorded target needs no git, so the refresh is done by now
    assert.strictEqual(findMainRef(repo), TARGET);
  });

  test('AC2: a new bead branch is cut from the target, verify merges the target, and the handoff counts commits beyond it', async () => {
    record({ targetBranch: TARGET });
    const ws = await gitBeadWorkspaces(repo).ensure('bw-t');
    const wt = ws.path;
    const isAncestor = (a: string, b: string): boolean => {
      try {
        git(wt, 'merge-base', '--is-ancestor', a, b);
        return true;
      } catch {
        return false;
      }
    };
    assert.ok(isAncestor(featureTip, 'HEAD'), 'the bead branch contains the target\'s work');
    assert.ok(!isAncestor(mainOnly, 'HEAD'), 'and not the default branch\'s own commit');

    commit(wt, 'a.txt', 'add a.txt');
    // handoff.js's commits-beyond check: against the target, one commit; against main it would count the feature commit too.
    const { inspectBranch } = require('../../../kit/hooks/lib/handoff.js') as { inspectBranch(cwd: string, base: string): { ahead: number } };
    const { resolveMainBranch, comparableRef } = require('../../../kit/hooks/lib/main-branch.js') as { resolveMainBranch(r: string): string; comparableRef(r: string, b: string): string };
    assert.strictEqual(inspectBranch(wt, comparableRef(wt, resolveMainBranch(wt))).ahead, 1);
    assert.strictEqual(inspectBranch(wt, 'main').ahead, 2, 'control: counting against main would be wrong');

    // The target moves on origin and in the local branch; verify merges the target (via the integration ref) into a checkout.
    const ver = gitVerifyWorkspace(wt);
    try {
      assert.deepStrictEqual(await ver.prepare!(), { ok: true });
      const log = (await ver.run('git log --format=%s')).output;
      assert.match(log, /feature work/, 'the target is in the verified checkout');
      assert.match(log, /add a\.txt/, 'and so is the bead');
      assert.doesNotMatch(log, /main only/, 'the default branch is not');
    } finally {
      await ver.dispose!();
    }
  });

  test('AC2: a target that exists only on origin still starts a bead from it', async () => {
    record({ targetBranch: TARGET });
    git(repo, 'branch', '-D', TARGET);
    const ws = await gitBeadWorkspaces(repo).ensure('bw-o');
    assert.strictEqual(git(ws.path, 'merge-base', 'HEAD', `origin/${TARGET}`), featureTip);
    const { comparableRef } = require('../../../kit/hooks/lib/main-branch.js') as { comparableRef(r: string, b: string): string };
    assert.strictEqual(comparableRef(ws.path, TARGET), `origin/${TARGET}`);
  });

  test('AC3 and AC5: shared landing squash-merges into and pushes the target, never moves main; the watcher counts the target as merged', async () => {
    record({ targetBranch: TARGET });
    const wt = makeBead('bw-s', 'a.txt');
    const mainBefore = git(origin, 'rev-parse', 'main');
    const localMainBefore = git(repo, 'rev-parse', 'main');
    const backend = memoryBackend([queuedBead('bw-s', wt)]);
    const reported: string[] = [];
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(require(\'fs\').existsSync(\'a.txt\')&&require(\'fs\').existsSync(\'feature.txt\')?0:1)"'],
      landsOn: () => recordedTarget(repo),
      report: (m) => reported.push(m),
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    // AC7: the words name the target, not main.
    assert.ok(reported.some((m) => m.includes(`merged to ${TARGET} in`)), reported.join('\n'));
    const squash = git(repo, 'rev-parse', `refs/beadweaver/${TARGET}`);
    assert.strictEqual(git(origin, 'rev-parse', TARGET), squash, 'the target was pushed');
    assert.strictEqual(git(origin, 'rev-parse', `${TARGET}~1`), featureTip, 'one squash commit on top of the target');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore, "origin's main never moved");
    assert.strictEqual(git(repo, 'rev-parse', 'main'), localMainBefore, 'local main never moved');
    assert.strictEqual(git(repo, 'for-each-ref', 'refs/beadweaver/main'), '', 'no main-named integration ref');
    const done = backend.all.get('bw-s') as Issue;
    assert.strictEqual(done.metadata?.[META_MERGED_COMMIT], squash);
    assert.strictEqual(done.status, 'closed');

    // AC5, the merge watcher's git: reaching the target is merged, reaching only main is not.
    const queueGit = gitQueueGit(repo); // what the watcher is handed (extension.ts): reads the integration ref
    assert.strictEqual(await queueGit.isOnMain(squash), true);
    assert.strictEqual(await queueGit.isOnMain(mainOnly), false, 'a commit only on the default branch has not reached the target');
    const humanMerged = gitMergeGit(repo); // the plain-merge path reads the local target branch
    assert.strictEqual(await humanMerged.isOnMain!(featureTip), true);
    assert.strictEqual(await humanMerged.isOnMain!(mainOnly), false);
  });

  test('AC4: Stealth squashes onto the freshly fetched origin target and opens the pull request against it', async () => {
    record({ targetBranch: TARGET });
    const wt = makeBead('bw-p', 'a.txt');
    const calls: string[][] = [];
    const run: CommandRun = async (_c, args) => {
      calls.push(args);
      return args[0] === 'pr' && args[1] === 'create' ? { code: 0, stdout: 'https://github.com/example/repo/pull/7', stderr: '' } : { code: 0, stdout: '', stderr: '' };
    };
    const host = { ...ghPrHost(() => repo, run), preflight: async () => ({ ok: true as const }) };
    // Origin's target moves after the bead was cut: the landing must build on the fresh tip, not the stale local one.
    const seed = path.join(root, 'seed');
    git(seed, 'checkout', '-q', TARGET);
    const freshTip = commit(seed, 'later.txt', 'later target work');
    git(seed, 'push', '-q', 'origin', TARGET);

    const backend = memoryBackend([queuedBead('bw-p', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      pullRequests: { stealth: () => true, host, get base() { return resolveMainRefAsync(repo); } },
    });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'pr-opened', JSON.stringify(out[0]));
    const create = calls.find((a) => a[0] === 'pr' && a[1] === 'create') as string[];
    assert.strictEqual(create[create.indexOf('--base') + 1], TARGET, 'gh pr create --base names the target');
    const prBranch = create[create.indexOf('--head') + 1];
    assert.strictEqual(git(origin, 'rev-parse', `${prBranch}~1`), freshTip, 'the PR branch is one commit on the freshly fetched origin target');
    assert.deepStrictEqual(git(origin, 'diff', '--name-only', `${TARGET}..${prBranch}`).split('\n'), ['a.txt'], 'and holds only the bead\'s change');
    assert.strictEqual(git(origin, 'rev-parse', TARGET), freshTip, 'the target itself is not pushed');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainOnly, 'nor is main');
  });

  test('AC7: the decision screen and the diff message name the target only when it is not the default branch', async () => {
    const issue = queuedBead('bw-d', path.join(repo, '.beads', 'worktrees', 'bw-d'), { labels: ['dispatch-needs-merge'] });
    const data = { kind: 'ready' as const, issue, demoMedia: [] };
    const plain = renderDecisionPanel(data, undefined);
    assert.doesNotMatch(plain, /Lands on/, 'no target recorded: the screen is unchanged');
    record({ targetBranch: TARGET });
    const named = renderDecisionPanel({ ...data, landsOn: recordedTarget(repo) }, undefined);
    assert.match(named, new RegExp(`Lands on ${TARGET}`));
    assert.doesNotMatch(renderDecisionPanel({ kind: 'failed' as const, issue, demoMedia: [], landsOn: TARGET }, undefined), /Lands on/, 'a stuck bead is not about to land');

    const backend = memoryBackend([issue]) as unknown as IssueBackend; // diffIfAwaitingMerge only reads (`show`)
    const noDiff = async (): Promise<undefined> => undefined;
    const miss = await diffIfAwaitingMerge(backend, 'bw-d', noDiff, recordedTarget(repo));
    assert.strictEqual(miss.ok, false);
    assert.match((miss as { message: string }).message, new RegExp(`against ${TARGET}$`));
    const dflt = await diffIfAwaitingMerge(backend, 'bw-d', noDiff);
    assert.match((dflt as { message: string }).message, /against main$/);
  });

  test('AC6: a recorded target that exists nowhere refuses the launch and the merge, naming the branch', async () => {
    record({ targetBranch: 'gone/branch' });
    await assert.rejects(gitBeadWorkspaces(repo).ensure('bw-g'), /"gone\/branch" does not exist locally or on origin/);
    assert.strictEqual(fs.existsSync(path.join(repo, '.beads', 'worktrees', 'bw-g')), false, 'no worktree was made');

    const mainBefore = git(origin, 'rev-parse', 'main');
    const wt = path.join(repo, '.beads', 'worktrees', 'bw-h');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-h', wt, 'main');
    commit(wt, 'a.txt', 'add a.txt');
    git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-h');
    const backend = memoryBackend([queuedBead('bw-h', wt)]);
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
    });
    const out = await queue.process([...backend.all.values()]);
    assert.notStrictEqual(out[0].kind, 'merged', JSON.stringify(out[0]));
    assert.match(JSON.stringify(out[0]), /gone\/branch/, 'the refusal names the branch');
    assert.strictEqual(git(origin, 'rev-parse', 'main'), mainBefore, 'nothing landed on the default branch instead');
    assert.strictEqual(git(origin, 'branch', '--list', 'gone/branch'), '');
  });

  test('AC9: setting the target from the UI records an existing branch, keeps the other settings, and clears back to the default', async () => {
    const file = projectSettingsPath(home, projectName(repo));
    record({ mode: 'stealth', storeLocation: 'home', gateCommands: ['npm test'] });
    assert.deepStrictEqual((await landingBranches(repo)).sort(), [TARGET, 'main'], 'local and origin branches, each once, no HEAD');
    assert.deepStrictEqual((await localBranches(repo)).sort(), [TARGET, 'main'], 'the setup page list: local branches only');
    git(repo, 'branch', '-D', TARGET);
    assert.deepStrictEqual(await localBranches(repo), ['main'], 'a branch only on origin is not in the local list');
    git(repo, 'branch', TARGET, `origin/${TARGET}`);
    const set = await setTargetBranch(home, repo, ` ${TARGET} `);
    assert.strictEqual(set.ok, true, set.message);
    assert.match(set.message, /feature\/report instead of the default branch \(main\)/);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { mode: 'stealth', storeLocation: 'home', gateCommands: ['npm test'], targetBranch: TARGET });
    assert.strictEqual(await resolveMainRefAsync(repo), TARGET, 'the resolver every landing path uses now follows it (memo forgotten)');
    const cleared = await setTargetBranch(home, repo, '  ');
    assert.strictEqual(cleared.ok, true);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { mode: 'stealth', storeLocation: 'home', gateCommands: ['npm test'] });
    assert.strictEqual(await resolveMainRefAsync(repo), 'main');
  });

  test('AC9: a branch that exists nowhere, or is not a valid name, is refused and nothing is written', async () => {
    const file = projectSettingsPath(home, projectName(repo));
    const missing = await setTargetBranch(home, repo, 'gone/branch');
    assert.strictEqual(missing.ok, false);
    assert.match(missing.message, /"gone\/branch" does not exist locally or on origin/);
    assert.strictEqual((await setTargetBranch(home, repo, 'bad..name')).ok, false);
    assert.strictEqual(fs.existsSync(file), false, 'no settings file was created by a refused save');
    record({ targetBranch: TARGET });
    assert.strictEqual((await setTargetBranch(home, repo, 'gone/branch')).ok, false);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).targetBranch, TARGET, 'the recorded target survives a refused change');
  });

  test('AC9: a branch only on origin can be chosen', async () => {
    git(repo, 'branch', '-D', TARGET);
    assert.ok((await landingBranches(repo)).includes(TARGET));
    assert.strictEqual((await setTargetBranch(home, repo, TARGET)).ok, true);
  });
});
