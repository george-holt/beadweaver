import * as assert from 'assert';
import { Issue } from '../../backend/types';
import { META_MERGED_COMMIT, META_REVIEW_APPROVAL } from '../../dispatch/conventions';
import { MergeQueue, QueueGit, QueueOutcome } from '../../dispatch/mergeQueue';
import { VerifyWorkspace } from '../../dispatch/verify';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';

/**
 * The invariant grid for the merge path (bw-jztx.7, split by bw-qcrz): the real MergeQueue driven through every combination
 * of main moved (no / non-conflicting / conflicting) x branch already pushed x dirty worktree x [review] criteria
 * (none / approved / unapproved) -- 36 rows -- and the same postconditions asserted on every row, each citing the doc line it
 * comes from:
 *
 *   - merged: main (local and origin) holds exactly one new squash commit, the bead is closed with merged_commit set to
 *     it, its branch is gone locally and on origin, and its worktree is gone
 *     (docs/design/conventions.md "Merge queue" steps 2-4, lines 1679-1722);
 *   - not merged: main is exactly where it was, locally and on origin, the bead is open with no merged_commit, and its
 *     branch and worktree are intact (steps 0-2: "leaves main, local and remote, exactly as it was");
 *   - either way: origin's main only ever fast-forwards (never forced, line 1686), origin's copy of the bead branch is
 *     never rewritten, and the queue leaves no scratch checkout behind (line 1688-1691).
 *
 * The postconditions are one function over a `GridWorld`, so the grid runs twice: against the in-memory FakeRepo in the unit
 * tier (suite/dispatch/mergePathInvariants.test.ts, all 36 rows) and against real git in sealed temp repos in the integration
 * tier (integration/mergePathInvariants.test.ts, a sampled subset that also asserts what only real git has: no `bw-land-*`
 * temp folder left, only the main checkout and the bead's own worktree registered, the sealed temp root removed).
 * A rule the queue does not keep is a finding: it is listed in KNOWN_GAPS with the bead filed for it, and the row still
 * runs every other postcondition.
 */

export const MOVED = ['none', 'clean', 'conflict'] as const;
export const PUSHED = [false, true] as const;
export const DIRTY = [false, true] as const;
export const REVIEW = ['none', 'approved', 'unapproved'] as const;

export type Row = { moved: (typeof MOVED)[number]; pushed: boolean; dirty: boolean; review: (typeof REVIEW)[number] };

/** Postconditions the queue does not keep yet: [predicate on the row, bead filed, what]. Removed when fixed (the row then fails if it passes). */
const KNOWN_GAPS: { bead: string; what: string; applies: (r: Row, merged: boolean) => boolean }[] = [];

export const rowName = (r: Row): string => `moved=${r.moved} pushed=${r.pushed} dirty=${r.dirty} review=${r.review}`;

export const ROWS: Row[] = [];
for (const moved of MOVED) for (const pushed of PUSHED) for (const dirty of DIRTY) for (const review of REVIEW) ROWS.push({ moved, pushed, dirty, review });

/**
 * One row's repository: main with `shared.txt` ('base\n') and a root file, a bead branch `bead/bw-a` in a worktree with one
 * change (`a.txt` = 'a', `shared.txt` = 'branch\n'), pushed or not, main moved or not, the worktree dirty or not. Built by the
 * factory; the grid reads it back through these methods.
 */
export interface GridWorld {
  readonly git: QueueGit;
  readonly workspaceFor: (issue: Issue) => VerifyWorkspace | undefined;
  readonly commands: string[];
  readonly worktreePath: string;
  /** The main checkout's own `main`. */
  localMain(): string;
  originMain(): string;
  /** The integration ref (bw-mjzh.2); undefined before the queue has ever read it. */
  ref(): string | undefined;
  /** origin's tip of the bead branch, '' when origin has none. */
  originBranch(): string;
  /** The local bead branch's tip, '' when it is gone. */
  localBranch(): string;
  isAncestorLocal(ancestor: string, of: string): boolean;
  isAncestorOrigin(ancestor: string, of: string): boolean;
  commitsBetween(from: string, to: string): number;
  fileAtRef(name: string): string | undefined;
  /** The bead's worktree still holds its committed work. */
  worktreeIntact(): boolean;
  worktreeGone(): boolean;
  scratchKept(): boolean;
  /** A merge/rebase left paused in the bead's worktree. */
  pausedInWorktree(): Promise<boolean>;
  /** Postconditions only this world has: a failure message each. `mergedAndClean` is true when the bead's own worktree must be gone. */
  extra(mergedAndClean: boolean): string[];
  dispose(): void;
}

/** Runs one row against the world `make` builds, asserting every postcondition. */
export async function assertRow(row: Row, make: (row: Row) => GridWorld): Promise<void> {
  const world = make(row);
  try {
    const mainBefore = world.localMain();
    const originMainBefore = world.originMain();
    const originBranchBefore = row.pushed ? world.originBranch() : '';
    const localBranchBefore = world.localBranch();

    const over: Partial<Issue> = {};
    if (row.review !== 'none') {
      over.acceptanceCriteria = '1. [review] a human judges the result';
      over.metadata = {
        ...queuedBead('bw-a', world.worktreePath).metadata,
        ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it', review: 'look at it' }]),
        ...(row.review === 'approved' ? { [META_REVIEW_APPROVAL]: JSON.stringify({ criteria: [1], at: 'x' }) } : {}),
      };
    }
    const backend = memoryBackend([queuedBead('bw-a', world.worktreePath, over)]);
    const queue = new MergeQueue({ backend, git: world.git, workspaceFor: world.workspaceFor, commands: world.commands });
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
    const mainAfter = world.localMain();
    const originMainAfter = world.originMain();
    // The queue's own main (bw-mjzh.2): the integration ref. It exists once the queue has read it; before that, origin's main is what it would be seeded with.
    const refAfter = world.ref() ?? originMainBefore;
    // the queue never moves the main checkout's own main, whatever it does (R1)
    check('local main is exactly where it was: a land never touches the main checkout', mainAfter === mainBefore, `before ${mainBefore} after ${mainAfter}`);
    check('the ref never goes backwards or sideways: it only fast-forwards from what origin had', world.isAncestorLocal(originMainBefore, refAfter));
    // no force push, ever: origin's main only moves forward (conventions.md 1686 "never forced")
    check('origin main only fast-forwards (no force push)', world.isAncestorOrigin(originMainBefore, originMainAfter));
    if (row.pushed) {
      const tip = world.originBranch();
      check("origin's bead branch is never rewritten: it is its old tip, or deleted by cleanup", tip === '' || tip === originBranchBefore, `before ${originBranchBefore} after ${tip}`);
    }

    if (merged) {
      const squash = String(done.metadata?.[META_MERGED_COMMIT]);
      check('merged: merged_commit is the new tip of the ref and of origin main (steps 2-3)', squash === refAfter && refAfter === originMainAfter, `merged_commit ${squash} ref ${refAfter} origin ${originMainAfter}`);
      check('merged: exactly one commit was added on top of the prior main (a squash, step 2)', world.commitsBetween(originMainBefore, refAfter) === 1);
      check('merged: the bead is closed (step 3)', done.status === 'closed');
      if (row.dirty) check('merged with a dirty worktree: the outcome is cleanup-pending and the bead is labeled so', outcome.kind === 'cleanup-pending' && (done.labels ?? []).includes('dispatch-cleanup-pending'));
      check('merged: the branch work is on main', world.fileAtRef('a.txt') === 'a');
      if (row.moved === 'clean') check('merged: work that landed on main meanwhile is kept', world.fileAtRef('other.txt') === 'main moved');
      if (row.dirty && !gaps.length) check("a merge never discards uncommitted work in the bead's worktree (conventions.md R3 skip row: 'removeWorktree is --force, so it would discard the files')", world.scratchKept());
      if (!row.dirty) {
        check('merged: the worktree is removed (step 4)', world.worktreeGone());
        check('merged: the local branch is deleted (step 4)', world.localBranch() === '');
        if (row.pushed) check("merged: origin's branch is deleted (step 4)", world.originBranch() === '');
      }
    } else {
      check('not merged: local main is exactly where it was', mainAfter === mainBefore);
      check('not merged: origin main is exactly where it was', originMainAfter === originMainBefore);
      check('not merged: the bead is not closed', done.status !== 'closed');
      check('not merged: no merged_commit is recorded', !done.metadata?.[META_MERGED_COMMIT]);
      check("not merged: the bead's worktree is intact", world.worktreeIntact());
      const branchNow = world.localBranch();
      check("not merged: the bead's branch is intact", branchNow === localBranchBefore || (branchNow !== '' && world.isAncestorLocal(localBranchBefore, branchNow)));
      if (row.dirty) check('not merged: uncommitted work is kept', world.scratchKept());
      // a conflicting rebase is aborted, not left paused in the session's worktree (conventions.md: "a paused rebase is aborted")
      check('not merged: no rebase is left paused in the worktree', !(await world.pausedInWorktree()));
    }

    for (const message of world.extra(merged && !row.dirty)) check(message.split(':')[0], false, message.slice(message.indexOf(':') + 1).trim());

    if (gaps.length) {
      // A known gap must still be a gap: if every postcondition now passes, the entry is stale.
      const unexplained = failures.filter((f) => !/uncommitted work|no worktree is left registered/.test(f));
      assert.deepStrictEqual(unexplained, [], `a row with a known gap broke another rule: ${unexplained.join(' | ')}`);
      assert.ok(failures.length > 0, `known gap(s) ${gaps.map((g) => g.bead).join(', ')} now pass for ${label}: remove them from KNOWN_GAPS`);
      console.log(`known gap (${gaps.map((g) => `${g.bead}: ${g.what}`).join('; ')}) ${label}`);
      return;
    }
    assert.deepStrictEqual(failures, [], failures.join('\n'));
  } finally {
    world.dispose();
  }
}
