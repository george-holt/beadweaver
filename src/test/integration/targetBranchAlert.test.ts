import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { ghChecksHost, type ChecksHost, type ChecksState } from '../../dispatch/landChecks';
import { forgetMainRefs, resolveMainRefAsync } from '../../dispatch/mainBranch';
import { gitLocalMainGit } from '../../dispatch/localMainBehind';
import { landedRefName, type GitRunner } from '../../dispatch/landedRef';
import { parseProjectSettings, projectName, projectSettingsPath } from '../../settings/projectSettings';
import { PersistentAlerts, type AlertPorts } from '../../views/persistentAlerts';
import { CHECKS_REREAD_MS, OPEN_CHECK_BUTTON, OPEN_RED_MAIN_BUTTON, TargetBranchChecks, TargetBranchWatch } from '../../views/targetBranchAlert';

/**
 * The merge queue's target branch failing (bw-ycay), through a real repository: the head is the integration ref's commit read
 * with git (`gitLocalMainGit`), the target is the recorded one (`resolveMainRefAsync`), the checks a scripted `ChecksHost` standing for
 * `gh`, and the alert the real `PersistentAlerts` onto a scripted window. The extest scenario for how VS Code then shows it is
 * the persistent-alert one (bw-cbxp).
 */
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const runGit: GitRunner = async (cwd, args) => {
  try {
    return { code: 0, stdout: git(cwd, ...args), stderr: '' };
  } catch (e) {
    return { code: 1, stdout: '', stderr: String(e) };
  }
};

suite('The merge target failing raises a persistent alert (bw-ycay)', function () {
  this.timeout(60000);
  let root: string;
  let repo: string;
  let home: string;
  let savedHome: string | undefined;
  const heads: Record<string, string> = {};

  const record = (settings: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(projectSettingsPath(home, projectName(repo))), { recursive: true });
    fs.writeFileSync(projectSettingsPath(home, projectName(repo)), JSON.stringify(settings));
    forgetMainRefs();
  };
  const commit = (branch: string): string => {
    fs.writeFileSync(path.join(repo, 'f.txt'), `${branch} ${Math.random()}`);
    git(repo, 'add', 'f.txt');
    git(repo, 'commit', '-q', '-m', `on ${branch}`);
    return git(repo, 'rev-parse', 'HEAD');
  };

  setup(() => {
    savedHome = process.env.BEADWEAVER_HOME;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-target-alert-'));
    home = path.join(root, 'home');
    process.env.BEADWEAVER_HOME = home;
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '-b', 'main', repo);
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) {
      git(repo, 'config', k, v);
    }
    heads.main = commit('main');
    git(repo, 'update-ref', landedRefName('main'), heads.main);
    git(repo, 'checkout', '-q', '-b', 'feature/report');
    heads['feature/report'] = commit('feature/report');
    git(repo, 'update-ref', landedRefName('feature/report'), heads['feature/report']);
    git(repo, 'checkout', '-q', 'main');
    forgetMainRefs();
  });

  teardown(() => {
    if (savedHome === undefined) {
      delete process.env.BEADWEAVER_HOME;
    } else {
      process.env.BEADWEAVER_HOME = savedHome;
    }
    forgetMainRefs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const redMainBead = (commitSha: string): Issue =>
    ({ id: 'bw-redx', title: 'Red main: suite x', status: 'open', metadata: { red_main_test: 'suite x', red_main_commit: commitSha } }) as unknown as Issue;

  function rig(opts: { checks?: ChecksHost | undefined; issues?: Issue[]; now?: () => number }) {
    const errors: { message: string; buttons: string[]; press: (b: string | undefined) => void }[] = [];
    const ports: AlertPorts = {
      showError: (message, ...buttons) => new Promise((resolve) => void errors.push({ message, buttons, press: resolve })),
      showInfo: () => undefined,
    };
    const acted: string[] = [];
    const watch = new TargetBranchWatch(
      {
        branch: () => resolveMainRefAsync(repo),
        head: (branch) => gitLocalMainGit(runGit, repo, branch).landedTip(),
        issues: async () => opts.issues ?? [],
      },
      new TargetBranchChecks(opts.checks, opts.now),
      new PersistentAlerts(ports),
      { openChecks: (h) => void acted.push(`checks ${h}`), openBead: (id) => void acted.push(`bead ${id}`) },
    );
    return { watch, errors, acted };
  }
  const hostOf = (state: () => ChecksState | Error): ChecksHost & { reads: string[] } => {
    const h = {
      reads: [] as string[],
      read: async (sha: string) => {
        h.reads.push(sha);
        const s = state();
        if (s instanceof Error) {
          throw s;
        }
        return s;
      },
    };
    return h;
  };
  const failing: ChecksState = { state: 'failed', failing: ['build'], cancelled: [], pending: [] };
  const flush = () => new Promise((r) => setImmediate(r));

  test('a failing check run on the head: a persistent error naming the branch and the check, whose button opens that commit', async () => {
    const host = hostOf(() => failing);
    const { watch, errors, acted } = rig({ checks: host });
    await watch.sync();
    assert.deepStrictEqual(host.reads, [heads.main], 'asked about the landed head');
    assert.strictEqual(errors.length, 1);
    assert.match(errors[0].message, /^GitHub's checks failed on main, the branch Beadweaver merges into\. Failed on commit [0-9a-f]{12}: build\.$/);
    assert.deepStrictEqual(errors[0].buttons, [OPEN_CHECK_BUTTON]);
    errors[0].press(OPEN_CHECK_BUTTON);
    await flush();
    assert.deepStrictEqual(acted, [`checks ${heads.main}`]);
  });

  test('the alert follows Set Target Branch: with feature/report recorded it reads and names that branch, not main', async () => {
    record({ targetBranch: 'feature/report' });
    assert.ok(parseProjectSettings(fs.readFileSync(projectSettingsPath(home, projectName(repo)), 'utf8')));
    const host = hostOf(() => failing);
    const { watch, errors } = rig({ checks: host });
    await watch.sync();
    assert.deepStrictEqual(host.reads, [heads['feature/report']]);
    assert.match(errors[0].message, /^GitHub's checks failed on feature\/report, the branch Beadweaver merges into\./);
  });

  test('bw-nqnp: a cancelled check run on the head, with nothing failed, raises no alert; a rerun that fails then raises it', async () => {
    // What gh prints for the head the user saw: one check cancelled, the rest green.
    let conclusion = 'cancelled';
    const gh = ghChecksHost(
      () => repo,
      async (_command, args) =>
        args.some((a) => a.endsWith('/check-runs'))
          ? { code: 0, stdout: `{"name":"unit-linux","status":"completed","conclusion":"success"}\n{"name":"latency-bench (macos-latest)","status":"completed","conclusion":"${conclusion}"}\n`, stderr: '' }
          : { code: 0, stdout: '', stderr: '' },
    );
    let now = 0;
    const { watch, errors } = rig({ checks: gh, now: () => now });
    await watch.sync();
    assert.strictEqual(errors.length, 0, 'cancelled is not failing');
    conclusion = 'failure';
    now += CHECKS_REREAD_MS;
    await watch.sync();
    assert.strictEqual(errors.length, 1, 'the rerun failed');
    assert.match(errors[0].message, /Failed on commit [0-9a-f]{12}: latency-bench \(macos-latest\)\.$/);
  });

  test('switching the target from a red branch to another red one raises the new branch\'s alert', async () => {
    const { watch, errors } = rig({ checks: hostOf(() => failing) });
    await watch.sync();
    record({ targetBranch: 'feature/report' });
    await watch.sync();
    assert.deepStrictEqual(errors.map((e) => /failed on (\S+),/.exec(e.message)?.[1]), ['main', 'feature/report']);
  });

  test('an open Red main bead at the head raises the same alert, without any CI, and its button opens the bead', async () => {
    const { watch, errors, acted } = rig({ checks: undefined, issues: [redMainBead(heads.main)] });
    await watch.sync();
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].message, "Beadweaver's own check failed on main, the branch Beadweaver merges into: Red main: suite x (bw-redx).");
    assert.deepStrictEqual(errors[0].buttons, [OPEN_RED_MAIN_BUTTON]);
    errors[0].press(OPEN_RED_MAIN_BUTTON);
    await flush();
    assert.deepStrictEqual(acted, ['bead bw-redx']);
  });

  test('a Red main bead filed at an older commit is not the head failing', async () => {
    const { watch, errors } = rig({ checks: undefined, issues: [redMainBead('0'.repeat(40))] });
    await watch.sync();
    assert.strictEqual(errors.length, 0);
  });

  test('gh unavailable: only the red-main check speaks, and no error about CI appears', async () => {
    const host = hostOf(() => new Error('gh auth status: not signed in'));
    const { watch, errors } = rig({ checks: host, issues: [redMainBead(heads.main)] });
    await watch.sync();
    await watch.sync();
    assert.strictEqual(errors.length, 1);
    assert.doesNotMatch(errors[0].message, /GitHub|gh |signed in|CI/i);
    assert.strictEqual(host.reads.length, 1, 'asked once for this head, not on every poll');
    const quiet = rig({ checks: hostOf(() => new Error('no gh')) });
    await quiet.watch.sync();
    assert.strictEqual(quiet.errors.length, 0, 'nothing red, gh unavailable: no alert at all');
  });
});
