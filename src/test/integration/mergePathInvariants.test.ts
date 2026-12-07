import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT, META_REVIEW_APPROVAL } from '../../dispatch/conventions';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue, QueueOutcome } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * Invariant grid for the merge path (bw-jztx.7): the real MergeQueue over real git in sealed temp repos, driven through
 * every combination of main moved (no / non-conflicting / conflicting) x branch already pushed x dirty worktree x
 * [review] criteria (none / approved / unapproved) -- 36 rows -- and the same postconditions asserted on every row, each
 * citing the doc line it comes from:
 *
 *   - merged: main (local and origin) holds exactly one new squash commit, the bead is closed with merged_commit set to
 *     it, its branch is gone locally and on origin, and its worktree is gone
 *     (docs/design/conventions.md "Merge queue" steps 2-4, lines 1679-1722);
 *   - not merged: main is exactly where it was, locally and on origin, the bead is open with no merged_commit, and its
 *     branch and worktree are intact (steps 0-2: "leaves main, local and remote, exactly as it was");
 *   - either way: origin's main only ever fast-forwards (never forced, line 1686), origin's copy of the bead branch is
 *     never rewritten, the queue leaves no scratch checkout behind (line 1688-1691), and the repo and its worktrees,
 *     once the test's temp root is removed, are gone.
 *
 * Sealed: every repo, origin and scratch checkout lives under one mkdtemp root, with TEMP/TMP/TMPDIR pointed inside it
 * so the queue's own `bw-land-*` checkouts are counted, not just the test's (docs/testing.md "Invariant tests").
 * A rule the queue does not keep is a finding: it is listed in KNOWN_GAPS with the bead filed for it, and the row still
 * runs every other postcondition.
 */

const MOVED = ['none', 'clean', 'conflict'] as const;
const PUSHED = [false, true] as const;
const DIRTY = [false, true] as const;
const REVIEW = ['none', 'approved', 'unapproved'] as const;

type Row = { moved: (typeof MOVED)[number]; pushed: boolean; dirty: boolean; review: (typeof REVIEW)[number] };

/** Postconditions the queue does not keep yet: [predicate on the row, bead filed, what]. Removed when fixed (the row then fails if it passes). */
const KNOWN_GAPS: { bead: string; what: string; applies: (r: Row, merged: boolean) => boolean }[] = [];

const rowName = (r: Row) => `moved=${r.moved} pushed=${r.pushed} dirty=${r.dirty} review=${r.review}`;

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

const rows: Row[] = [];
for (const moved of MOVED) for (const pushed of PUSHED) for (const dirty of DIRTY) for (const review of REVIEW) rows.push({ moved, pushed, dirty, review });

suite('Merge path invariants (real git, sealed temp repos)', function () {
  this.timeout(180000);
  const savedTmp = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  const suiteStart = Date.now();
  const roots: string[] = [];
  let tmpRoot: string;

  suiteSetup(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-inv-'));
    roots.push(tmpRoot);
    fs.mkdirSync(path.join(tmpRoot, 'tmp'));
    process.env.TEMP = process.env.TMP = process.env.TMPDIR = path.join(tmpRoot, 'tmp');
  });

  suiteTeardown(() => {
    for (const k of Object.keys(savedTmp) as (keyof typeof savedTmp)[]) {
      if (savedTmp[k] === undefined) delete process.env[k];
      else process.env[k] = savedTmp[k];
    }
    for (const r of roots) removeTree(r);
    // The sealed root is the only thing this suite created in the real temp; it is gone.
    assert.ok(roots.every((r) => !fs.existsSync(r)), 'a temp root is left after the run');
    console.log(`merge-path invariant grid: ${rows.length} rows, ${((Date.now() - suiteStart) / 1000).toFixed(1)} s, temp root removed: ${roots.every((r) => !fs.existsSync(r))}`);
  });

  for (const row of rows) {
    test(`row ${rowName(row)}`, async () => {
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

      const mainBefore = git(repo, 'rev-parse', 'main');
      const originMainBefore = git(origin, 'rev-parse', 'main');
      const originBranchBefore = row.pushed ? git(origin, 'rev-parse', 'bead/bw-a') : '';
      const localBranchBefore = git(repo, 'rev-parse', 'bead/bw-a');

      const over: Partial<Issue> = {};
      if (row.review !== 'none') {
        over.acceptanceCriteria = '1. [review] a human judges the result';
        over.metadata = {
          ...queuedBead('bw-a', wt).metadata,
          ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it', review: 'look at it' }]),
          ...(row.review === 'approved' ? { [META_REVIEW_APPROVAL]: JSON.stringify({ criteria: [1], at: 'x' }) } : {}),
        };
      }
      const backend = memoryBackend([queuedBead('bw-a', wt, over)]);
      const queue = new MergeQueue({
        backend,
        git: gitQueueGit(repo),
        workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
        commands: ['node -e "process.exit(0)"'],
      });
      const out: QueueOutcome[] = await queue.process([...backend.all.values()]);
      const outcome = out[0];
      const merged = outcome.kind === 'merged' || outcome.kind === 'cleanup-pending';
      const label = `[${rowName(row)}] outcome=${outcome.kind}`;
      const failures: string[] = [];
      const check = (rule: string, ok: boolean, detail = '') => {
        if (!ok) failures.push(`RULE "${rule}" broken ${label}${detail ? `: ${detail}` : ''}`);
      };
      const gaps = KNOWN_GAPS.filter((g) => g.applies(row, merged));

      // What the rules say the outcome must be (conventions.md 1662-1663 step 0; 1671-1678 step 1: a conflict goes to the
      // session or Stuck, never to main).
      const shouldMerge = row.review !== 'unapproved' && row.moved !== 'conflict';
      check('a bead merges exactly when its [review] criteria are approved and it does not conflict with main', merged === shouldMerge, `expected merged=${shouldMerge}`);

      const done = backend.all.get('bw-a') as Issue;
      const mainAfter = git(repo, 'rev-parse', 'main');
      const originMainAfter = git(origin, 'rev-parse', 'main');
      // The queue's own main (bw-mjzh.2): the integration ref. It exists once the queue has read it; before that, origin's main is what it would be seeded with.
      const refAfter = gitOk(repo, 'rev-parse', '--verify', '--quiet', 'refs/beadweaver/main') ? git(repo, 'rev-parse', 'refs/beadweaver/main') : originMainBefore;
      // the queue never moves the main checkout's own main, whatever it does (R1)
      check('local main is exactly where it was: a land never touches the main checkout', mainAfter === mainBefore, `before ${mainBefore} after ${mainAfter}`);
      check('the ref never goes backwards or sideways: it only fast-forwards from what origin had', gitOk(repo, 'merge-base', '--is-ancestor', originMainBefore, refAfter));
      // no force push, ever: origin's main only moves forward (conventions.md 1686 "never forced")
      check('origin main only fast-forwards (no force push)', gitOk(origin, 'merge-base', '--is-ancestor', originMainBefore, originMainAfter));
      if (row.pushed) {
        const tip = gitOk(origin, 'rev-parse', '--verify', '--quiet', 'refs/heads/bead/bw-a') ? git(origin, 'rev-parse', 'bead/bw-a') : '';
        check("origin's bead branch is never rewritten: it is its old tip, or deleted by cleanup", tip === '' || tip === originBranchBefore, `before ${originBranchBefore} after ${tip}`);
      }

      if (merged) {
        const squash = String(done.metadata?.[META_MERGED_COMMIT]);
        check('merged: merged_commit is the new tip of the ref and of origin main (steps 2-3)', squash === refAfter && refAfter === originMainAfter, `merged_commit ${squash} ref ${refAfter} origin ${originMainAfter}`);
        check('merged: exactly one commit was added on top of the prior main (a squash, step 2)', git(repo, 'rev-list', '--count', `${originMainBefore}..${refAfter}`) === '1');
        check('merged: the bead is closed (step 3)', done.status === 'closed');
      if (row.dirty) check('merged with a dirty worktree: the outcome is cleanup-pending and the bead is labeled so', outcome.kind === 'cleanup-pending' && (done.labels ?? []).includes('dispatch-cleanup-pending'));
        check('merged: the branch work is on main', git(repo, 'show', `${refAfter}:a.txt`) === 'a');
        if (row.moved === 'clean') check('merged: work that landed on main meanwhile is kept', git(repo, 'show', `${refAfter}:other.txt`) === 'main moved');
        const uncommittedKept = fs.existsSync(path.join(wt, 'scratch.txt'));
        if (row.dirty && !gaps.length) check("a merge never discards uncommitted work in the bead's worktree (conventions.md R3 skip row: 'removeWorktree is --force, so it would discard the files')", uncommittedKept);
        if (!row.dirty) {
          check('merged: the worktree is removed (step 4)', !fs.existsSync(wt));
          check('merged: the local branch is deleted (step 4)', git(repo, 'branch', '--list', 'bead/bw-a') === '');
          if (row.pushed) check('merged: origin\'s branch is deleted (step 4)', !gitOk(origin, 'rev-parse', '--verify', '--quiet', 'refs/heads/bead/bw-a'));
        }
      } else {
        check('not merged: local main is exactly where it was', mainAfter === mainBefore);
        check('not merged: origin main is exactly where it was', originMainAfter === originMainBefore);
        check('not merged: the bead is not closed', done.status !== 'closed');
        check('not merged: no merged_commit is recorded', !done.metadata?.[META_MERGED_COMMIT]);
        check('not merged: the bead\'s worktree is intact', fs.existsSync(path.join(wt, 'a.txt')));
        check('not merged: the bead\'s branch is intact', git(repo, 'rev-parse', 'bead/bw-a') === localBranchBefore || gitOk(repo, 'merge-base', '--is-ancestor', localBranchBefore, 'bead/bw-a'));
        if (row.dirty) check('not merged: uncommitted work is kept', fs.existsSync(path.join(wt, 'scratch.txt')));
        // a conflicting rebase is aborted, not left paused in the session's worktree (conventions.md: "a paused rebase is aborted")
        const inRebase = fs.existsSync(path.join(git(wt, 'rev-parse', '--git-path', 'rebase-merge').replace(/^(?!\/|[A-Za-z]:)/, wt + path.sep)));
        check('not merged: no rebase is left paused in the worktree', !inRebase);
      }

      // no scratch left behind by the queue (conventions.md 1688-1691): its bw-land-* temporary checkout
      const leftovers = fs.readdirSync(process.env.TEMP as string).filter((n) => /^bw-land-/.test(n));
      check('the queue leaves no scratch checkout in the temp dir (step 2)', leftovers.length === 0, leftovers.join(', '));
      const registered = git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;
      check('no worktree is left registered beyond the main checkout and the bead\'s own (until cleanup removes it)', registered === (merged && !row.dirty ? 1 : 2), `registered ${registered}`);

      if (gaps.length) {
        // A known gap must still be a gap: if every postcondition now passes, the entry is stale.
        const unexplained = failures.filter((f) => !/uncommitted work|no worktree is left registered/.test(f));
        assert.deepStrictEqual(unexplained, [], `a row with a known gap broke another rule: ${unexplained.join(' | ')}`);
        assert.ok(failures.length > 0, `known gap(s) ${gaps.map((g) => g.bead).join(', ')} now pass for ${label}: remove them from KNOWN_GAPS`);
        console.log(`known gap (${gaps.map((g) => `${g.bead}: ${g.what}`).join('; ')}) ${label}`);
        return;
      }
      assert.deepStrictEqual(failures, [], failures.join('\n'));
    });
  }
});
