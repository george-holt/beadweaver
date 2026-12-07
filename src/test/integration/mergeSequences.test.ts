import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { assertHistory, HistoryWorld, Observed, REGRESSIONS } from '../merge/historyHarness';
import { BASE, fileFor, generate, Op, sharedFor } from '../merge/mergeModel';

/**
 * Model-based test of merge-path HISTORIES over REAL git (bw-jztx.10, thinned by bw-qcrz). bw-jztx.7's grid checks single
 * steps; here a seeded generator builds sequences of operations (commit on the bead branch, push it, main moving cleanly or
 * conflicting, hand-off, release, a pass of the merge queue, a pass that dies before the stamp or before the close, cleanup,
 * dirty worktree), the real MergeQueue runs each against real git in a sealed temp repo, and after EVERY step the repo and
 * the bead are compared with the reference model in merge/mergeModel.ts (the comparison itself is merge/historyHarness.ts).
 *
 * The logic of the histories runs against the in-memory FakeRepo in the unit tier (suite/dispatch/mergeHistories.test.ts: many
 * seeds, cheap shrinking, kept honest by the QueueGit contract). This file is the thin real-git wiring check: two fixed
 * seeds and the named regression histories, plus the postconditions only real git has (no `bw-land-*` scratch checkout left,
 * only the main checkout and the bead's own worktree registered, the sealed temp root removed).
 *
 * Replay a failing history with BW_MERGE_SEQ_REPLAY='commit,mainConflict,queue,merge'. BW_MERGE_SEQ_SEEDS='3,9' sets the seeds;
 * BW_MERGE_SEQ_FAULT=conflictMerges|dirtyCleans|closeKeepsQueued makes the MODEL wrong on purpose, to see the failure report
 * (docs/testing.md "Model-based merge histories").
 */

const SEEDS = (process.env.BW_MERGE_SEQ_SEEDS ?? '1,2').split(',').filter(Boolean).map(Number);
const LENGTH = 8;
const FAULT = process.env.BW_MERGE_SEQ_FAULT as import('../merge/mergeModel').Fault | undefined;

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
      if (entry.isDirectory()) clear(full);
      else fs.chmodSync(full, 0o666);
    }
  };
  if (fs.existsSync(dir)) {
    clear(dir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** The queue's own main (bw-mjzh.2): what the model's "main" is read from. */
const REF = 'refs/beadweaver/main';
const filesOf = (repo: string, ref: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const name of git(repo, 'ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean)) out[name] = execFileSync('git', ['show', `${ref}:${name}`], { cwd: repo, encoding: 'utf8' });
  return out;
};

/** A sealed temp repo over real git, and a bare origin, with one bead branch in a worktree. */
function realWorld(tmpRoot: string): HistoryWorld {
  const root = fs.mkdtempSync(path.join(tmpRoot, 'seq-'));
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  for (const [name, content] of Object.entries(BASE)) fs.writeFileSync(path.join(repo, name), content);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'add root');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  const initialCommit = git(repo, 'rev-parse', 'main');
  git(repo, 'update-ref', REF, initialCommit); // the integration ref, bootstrapped (bw-mjzh.1)
  fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
  const wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
  git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');

  return {
    initialCommit,
    git: gitQueueGit(repo),
    workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
    commands: ['node -e "process.exit(0)"'],
    worktreePath: wt,
    async apply(op: Op, i: number) {
      switch (op) {
        case 'commit': {
          const f = fileFor('commit', i);
          fs.writeFileSync(path.join(wt, f.name), f.content);
          git(wt, 'add', f.name);
          git(wt, 'commit', '-q', '-m', `commit ${i}`);
          break;
        }
        case 'commitShared':
          fs.writeFileSync(path.join(wt, 'shared.txt'), sharedFor('commitShared', i));
          git(wt, 'add', 'shared.txt');
          git(wt, 'commit', '-q', '-m', `commit ${i}`);
          break;
        case 'dirty':
          fs.writeFileSync(path.join(wt, 'scratch.txt'), 'uncommitted work');
          break;
        case 'clean':
          fs.rmSync(path.join(wt, 'scratch.txt'), { force: true });
          break;
        case 'push':
          git(wt, 'push', '-q', '-u', 'origin', 'bead/bw-a');
          break;
        case 'mainClean':
        case 'mainConflict': {
          try {
            git(repo, 'merge', '-q', '--ff-only', REF); // a land does not move the main checkout's main (bw-mjzh.2): bring it to the ref before committing on it
          } catch {
            // level already
          }
          if (op === 'mainClean') {
            const f = fileFor('mainClean', i);
            fs.writeFileSync(path.join(repo, f.name), f.content);
            git(repo, 'add', f.name);
          } else {
            fs.writeFileSync(path.join(repo, 'shared.txt'), sharedFor('mainConflict', i));
            git(repo, 'add', 'shared.txt');
          }
          git(repo, 'commit', '-q', '-m', `main moves ${i}`);
          git(repo, 'push', '-q', 'origin', 'main');
          git(repo, 'update-ref', REF, git(repo, 'rev-parse', 'HEAD')); // stands in for the catch-up that moves the ref to origin's main (bw-mjzh.3)
          break;
        }
        default:
          throw new Error(`not a repository step: ${op}`);
      }
    },
    async observe(): Promise<Observed> {
      const branchHere = gitOk(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/bead/bw-a');
      return {
        mainFiles: filesOf(repo, REF),
        mainCommits: git(repo, 'rev-list', '--reverse', `${initialCommit}..${REF}`).split('\n').filter(Boolean),
        refSha: git(repo, 'rev-parse', REF),
        originMainSha: git(origin, 'rev-parse', 'main'),
        isAncestor: (ancestor, of) => gitOk(origin, 'merge-base', '--is-ancestor', ancestor, of),
        branchFiles: branchHere ? filesOf(repo, 'bead/bw-a') : undefined,
        worktree: fs.existsSync(path.join(wt, '.git')),
        scratch: fs.existsSync(path.join(wt, 'scratch.txt')),
        originBranch: gitOk(origin, 'rev-parse', '--verify', '--quiet', 'refs/heads/bead/bw-a'),
        extra: (model) => {
          const leftovers = fs.readdirSync(process.env.TEMP as string).filter((n) => /^bw-land-/.test(n));
          if (leftovers.length > 0) return `the queue leaves no scratch checkout: ${leftovers.join(', ')}`;
          const registered = git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;
          if (registered !== (model.worktree ? 2 : 1)) return `registered worktrees are the main checkout and the bead's own: registered ${registered}`;
          return undefined;
        },
      };
    },
    dispose: () => removeTree(root),
  };
}

suite('Merge path histories (model-based, real git, sealed temp repos)', function () {
  this.timeout(300000);
  const savedTmp = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  const start = Date.now();
  let tmpRoot: string;
  let ran = 0;

  suiteSetup(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-seq-'));
    fs.mkdirSync(path.join(tmpRoot, 'tmp'));
    process.env.TEMP = process.env.TMP = process.env.TMPDIR = path.join(tmpRoot, 'tmp');
  });

  suiteTeardown(() => {
    for (const k of Object.keys(savedTmp) as (keyof typeof savedTmp)[]) {
      if (savedTmp[k] === undefined) delete process.env[k];
      else process.env[k] = savedTmp[k];
    }
    removeTree(tmpRoot);
    assert.ok(!fs.existsSync(tmpRoot), 'a temp root is left after the run');
    console.log(`merge-path histories (real git): ${ran} sequences, ${((Date.now() - start) / 1000).toFixed(1)} s, temp root removed: ${!fs.existsSync(tmpRoot)}`);
  });

  const check = async (label: string, ops: readonly Op[]): Promise<void> => {
    ran += 1;
    await assertHistory(label, ops, async () => realWorld(tmpRoot), FAULT, "npm run test:integration (BW_TEST_GREP='replay')");
  };

  for (const seed of SEEDS) test(`seed ${seed}`, () => check(`seed ${seed}`, generate(seed, LENGTH)));
  for (const r of REGRESSIONS) test(`regression: ${r.name}`, () => check(r.name, r.ops));

  if (process.env.BW_MERGE_SEQ_REPLAY) {
    test('replay', () => check('replay', process.env.BW_MERGE_SEQ_REPLAY!.split(',') as Op[]));
  }
});
