import * as assert from 'assert';
import { LABEL_CLEANUP_PENDING, LABEL_MERGING, LABEL_WAITING, META_MERGED_COMMIT } from '../../dispatch/conventions';
import { MergeQueue, QueueGit, QueueOutcome } from '../../dispatch/mergeQueue';
import { VerifyWorkspace } from '../../dispatch/verify';
import { Issue } from '../../backend/types';
import { MemoryBackend, queuedBead } from '../fakes/memoryBackend';
import { applicable, applied, Fault, initial, Kind, ModelState, Op, shrink, STAMPED_AT_BASE, step } from './mergeModel';

/**
 * The runner for merge-path histories (bw-jztx.10, split by bw-qcrz): one sequence of operations driven against a
 * `HistoryWorld` and the real MergeQueue, compared after EVERY step with the reference model in mergeModel.ts. The world is
 * the only thing that differs between tiers: `fakes/fakeRepo.ts` in the unit tier (`suite/dispatch/mergeHistories.test.ts`:
 * many seeds, cheap shrinking) and a sealed temp repo over real git in the integration tier
 * (`integration/mergeSequences.test.ts`: a few fixed seeds, plus the postconditions only real git has).
 */

/** What the model compares after each step, read from whichever repository the world is. */
export interface Observed {
  /** The integration ref's files, name -> content. */
  mainFiles: Record<string, string>;
  /** Commits the ref holds beyond the initial one, oldest first. */
  mainCommits: string[];
  /** The integration ref's tip and origin main's tip. */
  refSha: string;
  originMainSha: string;
  /** Whether `ancestor` is reachable from `of`. */
  isAncestor(ancestor: string, of: string): boolean;
  /** The bead branch's files, or undefined once the local branch is gone. */
  branchFiles: Record<string, string> | undefined;
  worktree: boolean;
  /** `scratch.txt` (uncommitted work) exists in the worktree. */
  scratch: boolean;
  originBranch: boolean;
  /** A rule only this world has (leftover scratch checkouts, registered worktrees): a message when broken. */
  extra(model: ModelState): string | undefined;
}

export interface HistoryWorld {
  /** The base commit every history starts from. */
  readonly initialCommit: string;
  readonly git: QueueGit;
  readonly workspaceFor: (issue: Issue) => VerifyWorkspace | undefined;
  /** The verify command the queue runs (it passes). */
  readonly commands: string[];
  readonly worktreePath: string;
  /** Applies a repository-side step (commit, commitShared, dirty, clean, push, mainClean, mainConflict). */
  apply(op: Op, i: number): Promise<void>;
  observe(): Promise<Observed>;
  dispose(): void;
}

/** A backend whose next merged_commit write, or next close, fails: the queue dying between its steps. */
export class CrashyBackend extends MemoryBackend {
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

const sorted = (o: Record<string, string> | Readonly<Record<string, string>>): string => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

/** Runs `ops` against the world and the model; returns the first mismatch, or undefined when every step agreed. */
export async function runSequence(makeWorld: () => Promise<HistoryWorld>, ops: readonly Op[], fault?: Fault): Promise<string | undefined> {
  const world = await makeWorld();
  try {
    const backend = new CrashyBackend([queuedBead('bw-a', world.worktreePath, { labels: [] })]);
    let model: ModelState = initial();
    let prevOriginMain = world.initialCommit;
    const trace: string[] = [];

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (!applicable(model, op)) continue;
      trace.push(op);
      const expected = step(model, op, i, fault);
      let kind: Kind | undefined;
      switch (op) {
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
          const queue = new MergeQueue({ backend, git: world.git, workspaceFor: world.workspaceFor, commands: world.commands });
          const out: QueueOutcome[] = await queue.process([...backend.all.values()]);
          backend.failClose = backend.failStamp = false;
          kind = out[0]?.kind as Kind | undefined;
          break;
        }
        case 'cleanup':
          await new MergeQueue({ backend, git: world.git, workspaceFor: () => undefined, commands: [] }).retryCleanup('bw-a').catch(() => undefined);
          break;
        default:
          await world.apply(op, i);
      }
      model = expected.next;

      const where = `after step ${i} (${op}); history so far: ${trace.join(', ')}`;
      const fail = (rule: string, detail: string) => `RULE "${rule}" broken ${where}: ${detail}`;
      if (expected.kind !== undefined && kind !== expected.kind) return fail('a pass ends as the model says', `expected ${expected.kind}, got ${kind}`);

      const seen = await world.observe();
      // main: files, commit count, origin agrees and only ever fast-forwards
      if (sorted(seen.mainFiles) !== sorted(model.main)) return fail("main holds exactly the model's files", `real ${sorted(seen.mainFiles)} model ${sorted(model.main)}`);
      if (seen.mainCommits.length !== model.mainCommits) return fail('main has exactly the commits the model expects (a bead lands once)', `real ${seen.mainCommits.length} model ${model.mainCommits}`);
      if (seen.originMainSha !== seen.refSha) return fail('the ref and origin main agree', `ref ${seen.refSha} origin ${seen.originMainSha}`);
      if (!seen.isAncestor(prevOriginMain, seen.originMainSha)) return fail('origin main only fast-forwards', `${prevOriginMain} -> ${seen.originMainSha}`);
      prevOriginMain = seen.originMainSha;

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
        if (stamped !== world.initialCommit) return fail('merged_commit names the branch tip (the initial commit) when the branch added nothing', `real ${stamped} initial ${world.initialCommit}`);
      } else if (stamped !== seen.mainCommits[model.stamped - 1]) {
        return fail('merged_commit names the squash commit on main', `real ${stamped} model commit #${model.stamped} = ${seen.mainCommits[model.stamped - 1]}`);
      }

      // the workspace
      if (seen.worktree !== model.worktree) return fail('worktree presence', `real ${seen.worktree} model ${model.worktree}`);
      if ((seen.branchFiles !== undefined) !== (model.branch !== undefined)) return fail('local branch presence', `real ${seen.branchFiles !== undefined} model ${model.branch !== undefined}`);
      if (model.branch !== undefined && seen.branchFiles !== undefined && sorted(seen.branchFiles) !== sorted(model.branch)) return fail('the bead branch holds exactly its commits', `real ${sorted(seen.branchFiles)} model ${sorted(model.branch)}`);
      if (seen.originBranch !== model.originBranch) return fail('origin branch presence', `real ${seen.originBranch} model ${model.originBranch}`);
      if (model.worktree && seen.scratch !== model.dirty) return fail('uncommitted work is kept, and only until it is removed', `real ${seen.scratch} model ${model.dirty}`);
      const extra = seen.extra(model);
      if (extra !== undefined) return fail(extra.split(':')[0], extra.slice(extra.indexOf(':') + 1).trim());
    }
    return undefined;
  } finally {
    world.dispose();
  }
}

/** Runs one sequence; a failure is shrunk, then reported with the shortest history that still fails. */
export async function assertHistory(label: string, ops: readonly Op[], makeWorld: () => Promise<HistoryWorld>, fault: Fault | undefined, replayTier: string): Promise<void> {
  const first = await runSequence(makeWorld, ops, fault);
  if (first === undefined) return;
  const shortest = await shrink(applied(ops), async (candidate) => (await runSequence(makeWorld, candidate, fault)) !== undefined);
  const why = await runSequence(makeWorld, shortest, fault);
  assert.fail(`${label} fails.\n  ${why ?? first}\n  shortest failing history (${shortest.length} of ${applied(ops).length} steps): ${shortest.join(', ')}\n  replay: BW_MERGE_SEQ_REPLAY='${shortest.join(',')}' ${replayTier}`);
}

/** The named regression histories (a failing sequence, once fixed, is kept here by name); both tiers run all of them. */
export const REGRESSIONS: { name: string; ops: Op[] }[] = [
  { name: 'a conflicting main move is never squashed, and the retry after the session fixes it lands once', ops: ['commitShared', 'mainConflict', 'queue', 'merge', 'queue', 'merge'] },
  { name: 'a pass dying before the close is finished by the next pass, landing once', ops: ['commit', 'queue', 'crashClose', 'queue', 'merge'] },
  { name: 'a pass dying before the stamp is healed by the next pass from main, landing once', ops: ['commit', 'queue', 'crashStamp', 'merge'] },
  { name: 'a dirty worktree keeps the merged branch until it is cleaned, then cleanup removes it', ops: ['commit', 'push', 'dirty', 'queue', 'merge', 'cleanup', 'clean', 'cleanup'] },
  { name: 'a branch with no commit of its own is closed as merged with nothing landed (bw-wsfx)', ops: ['queue', 'merge'] },
];
