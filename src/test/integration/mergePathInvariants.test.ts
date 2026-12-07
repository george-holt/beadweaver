import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { GridWorld, ROWS, Row, rowName, assertRow } from '../merge/invariantGrid';

/**
 * The merge-path invariant grid (bw-jztx.7) over REAL git in sealed temp repos: a sampled subset of the 36 rows (bw-qcrz).
 * All 36 rows, with the same postconditions, run against the in-memory FakeRepo in the unit tier
 * (suite/dispatch/mergePathInvariants.test.ts); the postconditions themselves are merge/invariantGrid.ts. What this file adds
 * is what only real git has: the queue's own `bw-land-*` scratch checkouts are counted (TEMP/TMP/TMPDIR point inside the sealed
 * root), only the main checkout and the bead's own worktree stay registered, a conflicting merge is not left paused on disk,
 * and the sealed temp root is gone afterwards (docs/testing.md "Invariant tests").
 *
 * The sample covers each outcome: a plain land, a land after main moved cleanly, a land that leaves a dirty worktree
 * (cleanup-pending), a conflict, and a bead held back by an unapproved [review] criterion.
 */

const SAMPLE: Row[] = [
  { moved: 'none', pushed: true, dirty: false, review: 'none' },
  { moved: 'clean', pushed: false, dirty: false, review: 'approved' },
  { moved: 'clean', pushed: true, dirty: true, review: 'none' },
  { moved: 'conflict', pushed: true, dirty: false, review: 'none' },
  { moved: 'none', pushed: false, dirty: true, review: 'unapproved' },
];
const rows = SAMPLE;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}
function gitOk(cwd: string, ...args: string[]): boolean {
  try {
    execFileSync('git', args, { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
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
  if (fs.existsSync(dir)) {
    clear(dir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const REF = 'refs/beadweaver/main';

/** One row's sealed repo over real git: a bare origin, the main checkout, and the bead's worktree. */
function realGrid(tmpRoot: string, row: Row): GridWorld {
  const root = fs.mkdtempSync(path.join(tmpRoot, 'row-'));
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\n');
  fs.writeFileSync(path.join(repo, 'root'), 'root');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'add root');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });

  const wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
  git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
  fs.writeFileSync(path.join(wt, 'shared.txt'), 'branch\n');
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', 'add a.txt');
  if (row.pushed) git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-a');

  if (row.moved !== 'none') {
    fs.writeFileSync(path.join(repo, row.moved === 'conflict' ? 'shared.txt' : 'other.txt'), 'main moved\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'main moves');
    git(repo, 'push', '-q', 'origin', 'main');
  }
  if (row.dirty) fs.writeFileSync(path.join(wt, 'scratch.txt'), 'uncommitted work');

  const branchTip = (cwd: string, ref: string): string => (gitOk(cwd, 'rev-parse', '--verify', '--quiet', ref) ? git(cwd, 'rev-parse', ref) : '');
  return {
    git: gitQueueGit(repo),
    workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
    commands: ['node -e "process.exit(0)"'],
    worktreePath: wt,
    localMain: () => git(repo, 'rev-parse', 'main'),
    originMain: () => git(origin, 'rev-parse', 'main'),
    ref: () => (gitOk(repo, 'rev-parse', '--verify', '--quiet', REF) ? git(repo, 'rev-parse', REF) : undefined),
    originBranch: () => branchTip(origin, 'refs/heads/bead/bw-a'),
    localBranch: () => branchTip(repo, 'refs/heads/bead/bw-a'),
    isAncestorLocal: (ancestor, of) => gitOk(repo, 'merge-base', '--is-ancestor', ancestor, of),
    isAncestorOrigin: (ancestor, of) => gitOk(origin, 'merge-base', '--is-ancestor', ancestor, of),
    commitsBetween: (from, to) => Number(git(repo, 'rev-list', '--count', `${from}..${to}`)),
    fileAtRef(name) {
      try {
        return execFileSync('git', ['show', `${REF}:${name}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        return undefined;
      }
    },
    worktreeIntact: () => fs.existsSync(path.join(wt, 'a.txt')),
    worktreeGone: () => !fs.existsSync(wt),
    scratchKept: () => fs.existsSync(path.join(wt, 'scratch.txt')),
    async pausedInWorktree() {
      return fs.existsSync(path.join(git(wt, 'rev-parse', '--git-path', 'rebase-merge').replace(/^(?!\/|[A-Za-z]:)/, wt + path.sep)));
    },
    extra(mergedAndClean) {
      const failures: string[] = [];
      // no scratch left behind by the queue (conventions.md 1688-1691): its bw-land-* temporary checkout
      const leftovers = fs.readdirSync(process.env.TEMP as string).filter((n) => /^bw-land-/.test(n));
      if (leftovers.length > 0) failures.push(`the queue leaves no scratch checkout in the temp dir (step 2): ${leftovers.join(', ')}`);
      const registered = git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;
      if (registered !== (mergedAndClean ? 1 : 2)) failures.push(`no worktree is left registered beyond the main checkout and the bead's own (until cleanup removes it): registered ${registered}`);
      return failures;
    },
    dispose: () => undefined, // the sealed root goes in suiteTeardown, which asserts it is gone
  };
}

suite('Merge path invariants (real git, sealed temp repos, sampled rows)', function () {
  this.timeout(180000);
  const savedTmp = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  const suiteStart = Date.now();
  let tmpRoot: string;

  suiteSetup(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-inv-'));
    fs.mkdirSync(path.join(tmpRoot, 'tmp'));
    process.env.TEMP = process.env.TMP = process.env.TMPDIR = path.join(tmpRoot, 'tmp');
  });

  suiteTeardown(() => {
    for (const k of Object.keys(savedTmp) as (keyof typeof savedTmp)[]) {
      if (savedTmp[k] === undefined) delete process.env[k];
      else process.env[k] = savedTmp[k];
    }
    removeTree(tmpRoot);
    // The sealed root is the only thing this suite created in the real temp; it is gone.
    assert.ok(!fs.existsSync(tmpRoot), 'a temp root is left after the run');
    console.log(`merge-path invariant grid (real git): ${rows.length} of ${ROWS.length} rows, ${((Date.now() - suiteStart) / 1000).toFixed(1)} s, temp root removed: ${!fs.existsSync(tmpRoot)}`);
  });

  for (const row of rows) {
    test(`row ${rowName(row)}`, () => assertRow(row, (r) => realGrid(tmpRoot, r)));
  }
});
