import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LABEL_CLEANUP_PENDING, LABEL_MERGING, LABEL_WAITING, META_MERGED_COMMIT } from '../../dispatch/conventions';
import { gitQueueGit } from '../../dispatch/mergeGit';
import { MergeQueue, QueueOutcome } from '../../dispatch/mergeQueue';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';
import { MemoryBackend, queuedBead } from '../fakes/memoryBackend';
import { applicable, applied, BASE, fileFor, Fault, generate, initial, Kind, ModelState, Op, sharedFor, shrink, STAMPED_AT_BASE, step } from './mergeModel';

/**
 * Model-based test of merge-path HISTORIES (bw-jztx.10). bw-jztx.7's grid checks single steps; here a seeded generator
 * builds sequences of operations (commit on the bead branch, push it, main moving cleanly or conflicting, hand-off,
 * release, a pass of the merge queue, a pass that dies before the stamp or before the close, cleanup, dirty worktree), the
 * real MergeQueue runs each against real git in a sealed temp repo, and after EVERY step the repo and the bead are compared
 * with the reference model in mergeModel.ts: main's files, commit count and origin, bead status and labels, merged_commit,
 * and which of worktree / local branch / origin branch exist.
 *
 * A failing sequence is shrunk to the shortest that still fails and printed with its seed and operation list; replay it with
 * BW_MERGE_SEQ_REPLAY='commit,mainConflict,queue,merge'. BW_MERGE_SEQ_SEEDS='3,9' and BW_MERGE_SEQ_N set the seeds and the
 * number of generated sequences; BW_MERGE_SEQ_FAULT=conflictMerges|dirtyCleans|closeKeepsQueued makes the MODEL wrong on
 * purpose, to see the failure report (docs/testing.md "Model-based merge histories").
 */

const SEEDS = (process.env.BW_MERGE_SEQ_SEEDS ?? '1,2').split(',').filter(Boolean).map(Number);
const GENERATED = Number(process.env.BW_MERGE_SEQ_N ?? 4);
const LENGTH = 8;
const FAULT = process.env.BW_MERGE_SEQ_FAULT as Fault | undefined;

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

/** A backend whose next merged_commit write, or next close, fails: the queue dying between its steps. */
class CrashyBackend extends MemoryBackend {
  failStamp = false;
  failClose = false;
  async setMetadata(id: string, key: string, value: string): Promise<void> {
    if (this.failStamp && key === META_MERGED_COMMIT) {
      this.failStamp = false;
      throw new Error('simulated crash before the merged_commit stamp');
    }
    await super.setMetadata(id, key, value);
  }
  async close(id: string, reason: string): Promise<void> {
    if (this.failClose) {
      this.failClose = false;
      throw new Error('simulated crash before bd close');
    }
    await super.close(id, reason);
  }
}

/** The queue's own main (bw-mjzh.2): what the model's "main" is read from. */
const REF = 'refs/beadweaver/main';
const filesOf = (repo: string, ref: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const name of git(repo, 'ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean)) out[name] = execFileSync('git', ['show', `${ref}:${name}`], { cwd: repo, encoding: 'utf8' });
  return out;
};
const sorted = (o: Record<string, string> | Readonly<Record<string, string>>): string => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

/** Runs `ops` against real git and the model; returns the first mismatch, or undefined when every step agreed. */
async function runSequence(ops: readonly Op[], tmpRoot: string, fault?: Fault): Promise<string | undefined> {
  const root = fs.mkdtempSync(path.join(tmpRoot, 'seq-'));
  try {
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

    const backend = new CrashyBackend([queuedBead('bw-a', wt, { labels: [] })]);
    const run = (cwd: string, ...a: string[]) => git(cwd, ...a);
    let model: ModelState = initial();
    let prevOriginMain = initialCommit;
    const trace: string[] = [];

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (!applicable(model, op)) continue;
      trace.push(op);
      const expected = step(model, op, i, fault);
      let kind: Kind | undefined;
      switch (op) {
        case 'commit': {
          const f = fileFor('commit', i);
          fs.writeFileSync(path.join(wt, f.name), f.content);
          run(wt, 'add', f.name);
          run(wt, 'commit', '-q', '-m', `commit ${i}`);
          break;
        }
        case 'commitShared':
          fs.writeFileSync(path.join(wt, 'shared.txt'), sharedFor('commitShared', i));
          run(wt, 'add', 'shared.txt');
          run(wt, 'commit', '-q', '-m', `commit ${i}`);
          break;
        case 'dirty':
          fs.writeFileSync(path.join(wt, 'scratch.txt'), 'uncommitted work');
          break;
        case 'clean':
          fs.rmSync(path.join(wt, 'scratch.txt'), { force: true });
          break;
        case 'push':
          run(wt, 'push', '-q', '-u', 'origin', 'bead/bw-a');
          break;
        case 'mainClean':
        case 'mainConflict': {
          try {
            run(repo, 'merge', '-q', '--ff-only', REF); // a land does not move the main checkout's main (bw-mjzh.2): bring it to the ref before committing on it
          } catch {
            // level already
          }
          if (op === 'mainClean') {
            const f = fileFor('mainClean', i);
            fs.writeFileSync(path.join(repo, f.name), f.content);
            run(repo, 'add', f.name);
          } else {
            fs.writeFileSync(path.join(repo, 'shared.txt'), sharedFor('mainConflict', i));
            run(repo, 'add', 'shared.txt');
          }
          run(repo, 'commit', '-q', '-m', `main moves ${i}`);
          run(repo, 'push', '-q', 'origin', 'main');
          run(repo, 'update-ref', REF, git(repo, 'rev-parse', 'HEAD')); // stands in for the catch-up that moves the ref to origin's main (bw-mjzh.3)
          break;
        }
        case 'queue':
          await backend.relabel('bw-a', LABEL_MERGING, [LABEL_WAITING]);
          break;
        case 'unqueue':
          await backend.removeLabel('bw-a', LABEL_MERGING);
          break;
        case 'merge':
        case 'crashClose':
        case 'crashStamp': {
          backend.failClose = op === 'crashClose';
          backend.failStamp = op === 'crashStamp';
          const queue = new MergeQueue({
            backend,
            git: gitQueueGit(repo),
            workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
            commands: ['node -e "process.exit(0)"'],
          });
          const out: QueueOutcome[] = await queue.process([...backend.all.values()]);
          backend.failClose = backend.failStamp = false;
          kind = out[0]?.kind as Kind | undefined;
          break;
        }
        case 'cleanup':
          await new MergeQueue({ backend, git: gitQueueGit(repo), workspaceFor: () => undefined, commands: [] }).retryCleanup('bw-a').catch(() => undefined);
          break;
      }
      model = expected.next;

      const where = `after step ${i} (${op}); history so far: ${trace.join(', ')}`;
      const fail = (rule: string, detail: string) => `RULE "${rule}" broken ${where}: ${detail}`;
      if (expected.kind !== undefined && kind !== expected.kind) return fail('a pass ends as the model says', `expected ${expected.kind}, got ${kind}`);

      // main: files, commit count, origin agrees and only ever fast-forwards
      const mainFiles = filesOf(repo, REF);
      if (sorted(mainFiles) !== sorted(model.main)) return fail('main holds exactly the model\'s files', `real ${sorted(mainFiles)} model ${sorted(model.main)}`);
      const count = Number(git(repo, 'rev-list', '--count', `${initialCommit}..${REF}`));
      if (count !== model.mainCommits) return fail('main has exactly the commits the model expects (a bead lands once)', `real ${count} model ${model.mainCommits}`);
      const originMain = git(origin, 'rev-parse', 'main');
      if (originMain !== git(repo, 'rev-parse', REF)) return fail('the ref and origin main agree', `ref ${git(repo, 'rev-parse', REF)} origin ${originMain}`);
      if (!gitOk(origin, 'merge-base', '--is-ancestor', prevOriginMain, originMain)) return fail('origin main only fast-forwards', `${prevOriginMain} -> ${originMain}`);
      prevOriginMain = originMain;

      // the bead
      const bead = backend.all.get('bw-a');
      if (!bead) return fail('the bead exists', 'missing');
      const labels = bead.labels ?? [];
      if ((bead.status === 'closed') !== (model.status === 'closed')) return fail('bead closed only when merged', `real ${bead.status} model ${model.status}`);
      if (labels.includes(LABEL_MERGING) !== model.queued) return fail('dispatch-merging label', `real ${labels.includes(LABEL_MERGING)} model ${model.queued}`);
      if (labels.includes(LABEL_WAITING) !== model.waiting) return fail('dispatch-waiting label', `real ${labels.includes(LABEL_WAITING)} model ${model.waiting}`);
      if (labels.includes(LABEL_CLEANUP_PENDING) !== model.cleanupPending) return fail('dispatch-cleanup-pending label', `real ${labels.includes(LABEL_CLEANUP_PENDING)} model ${model.cleanupPending}`);
      const stamped = String(bead.metadata?.[META_MERGED_COMMIT] ?? '');
      if (model.stamped === 0) {
        if (stamped !== '') return fail('merged_commit is unset until a land', `real ${stamped}`);
      } else if (model.stamped === STAMPED_AT_BASE) {
        if (stamped !== initialCommit) return fail('merged_commit names the branch tip (the initial commit) when the branch added nothing', `real ${stamped} initial ${initialCommit}`);
      } else {
        const commits = git(repo, 'rev-list', '--reverse', `${initialCommit}..${REF}`).split('\n').filter(Boolean);
        if (stamped !== commits[model.stamped - 1]) return fail('merged_commit names the squash commit on main', `real ${stamped} model commit #${model.stamped} = ${commits[model.stamped - 1]}`);
      }

      // the workspace
      if (fs.existsSync(path.join(wt, '.git')) !== model.worktree) return fail('worktree presence', `real ${fs.existsSync(path.join(wt, '.git'))} model ${model.worktree}`);
      const branchHere = gitOk(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/bead/bw-a');
      if (branchHere !== (model.branch !== undefined)) return fail('local branch presence', `real ${branchHere} model ${model.branch !== undefined}`);
      if (model.branch !== undefined && sorted(filesOf(repo, 'bead/bw-a')) !== sorted(model.branch)) return fail('the bead branch holds exactly its commits', `real ${sorted(filesOf(repo, 'bead/bw-a'))} model ${sorted(model.branch)}`);
      const onOrigin = gitOk(origin, 'rev-parse', '--verify', '--quiet', 'refs/heads/bead/bw-a');
      if (onOrigin !== model.originBranch) return fail('origin branch presence', `real ${onOrigin} model ${model.originBranch}`);
      if (model.worktree && fs.existsSync(path.join(wt, 'scratch.txt')) !== model.dirty) return fail('uncommitted work is kept, and only until it is removed', `real ${fs.existsSync(path.join(wt, 'scratch.txt'))} model ${model.dirty}`);
      const leftovers = fs.readdirSync(process.env.TEMP as string).filter((n) => /^bw-land-/.test(n));
      if (leftovers.length > 0) return fail('the queue leaves no scratch checkout', leftovers.join(', '));
      const registered = git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;
      if (registered !== (model.worktree ? 2 : 1)) return fail('registered worktrees are the main checkout and the bead\'s own', `registered ${registered}`);
    }
    return undefined;
  } finally {
    removeTree(root);
  }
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
    console.log(`merge-path histories: ${ran} sequences, ${((Date.now() - start) / 1000).toFixed(1)} s, temp root removed: ${!fs.existsSync(tmpRoot)}`);
  });

  /** Runs one sequence; a failure is shrunk, then reported with the seed and the shortest history that still fails. */
  async function check(label: string, ops: readonly Op[]): Promise<void> {
    ran += 1;
    const first = await runSequence(ops, tmpRoot, FAULT);
    if (first === undefined) return;
    const shortest = await shrink(applied(ops), async (candidate) => (await runSequence(candidate, tmpRoot, FAULT)) !== undefined);
    const why = await runSequence(shortest, tmpRoot, FAULT);
    assert.fail(`${label} fails.\n  ${why ?? first}\n  shortest failing history (${shortest.length} of ${applied(ops).length} steps): ${shortest.join(', ')}\n  replay: BW_MERGE_SEQ_REPLAY='${shortest.join(',')}' npm run test:integration (BW_TEST_GREP='replay')`);
  }

  for (const seed of SEEDS) test(`seed ${seed}`, () => check(`seed ${seed}`, generate(seed, LENGTH)));
  for (let k = 0; k < GENERATED; k++) {
    const seed = 1000 + k;
    test(`generated ${k} (seed ${seed})`, () => check(`generated sequence, seed ${seed}`, generate(seed, LENGTH)));
  }

  // Named regression histories (a failing sequence, once fixed, is kept here by name).
  const REGRESSIONS: { name: string; ops: Op[] }[] = [
    { name: 'a conflicting main move is never squashed, and the retry after the session fixes it lands once', ops: ['commitShared', 'mainConflict', 'queue', 'merge', 'queue', 'merge'] },
    { name: 'a pass dying before the close is finished by the next pass, landing once', ops: ['commit', 'queue', 'crashClose', 'queue', 'merge'] },
    { name: 'a pass dying before the stamp is healed by the next pass from main, landing once', ops: ['commit', 'queue', 'crashStamp', 'merge'] },
    { name: 'a dirty worktree keeps the merged branch until it is cleaned, then cleanup removes it', ops: ['commit', 'push', 'dirty', 'queue', 'merge', 'cleanup', 'clean', 'cleanup'] },
    { name: 'a branch with no commit of its own is closed as merged with nothing landed (bw-wsfx)', ops: ['queue', 'merge'] },
  ];
  for (const r of REGRESSIONS) test(`regression: ${r.name}`, () => check(r.name, r.ops));

  if (process.env.BW_MERGE_SEQ_REPLAY) {
    test('replay', () => check('replay', process.env.BW_MERGE_SEQ_REPLAY!.split(',') as Op[]));
  }

  test('the shrinker reduces a failing history to the shortest that still fails', async () => {
    // Pretend a bug: a history fails exactly when a conflicting main move precedes a pass.
    const fails = async (c: readonly Op[]) => {
      const a = c.indexOf('mainConflict');
      return a >= 0 && c.slice(a).includes('merge');
    };
    const long: Op[] = ['commit', 'push', 'dirty', 'mainConflict', 'mainClean', 'queue', 'clean', 'merge', 'commit', 'cleanup'];
    const short = await shrink(long, fails);
    assert.deepStrictEqual(short, ['mainConflict', 'merge']);
  });

  test('the model knows what the generator cannot do: every generated step is applicable', () => {
    for (let seed = 0; seed < 50; seed++) {
      const ops = generate(seed, LENGTH);
      assert.deepStrictEqual(applied(ops), ops, `seed ${seed}`);
    }
  });
});
