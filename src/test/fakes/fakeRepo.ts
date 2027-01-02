import { createHash } from 'crypto';
import { Issue } from '../../backend/types';
import { CleanupTerminalError } from '../../dispatch/conventions';
import { BatchGit, BatchStaging, SquashResult } from '../../dispatch/mergeBatch';
import { ALLOWED_DIRTY_PATHS } from '../../dispatch/mergeGit';
import type { RevertGit } from '../../dispatch/autoRevert';
import { LocalMainGit } from '../../dispatch/localMainBehind';
import type { MergeGit } from '../../dispatch/mergeWatcher';
import { LandResult, OriginBranchState, QueueGit, MergeRefResult, TRANSPORT_ERROR } from '../../dispatch/mergeQueue';
import { ChangedFile, VerifyWorkspace } from '../../dispatch/verify';
import { vscodeTestCacheDir } from '../../dispatch/verifyWorkspace';
import { LocalMainContractWorld } from '../contracts/world';

/**
 * An in-memory repository for the merge queue's unit tests (bw-qhru.5): `main`, an `origin`, bead branches in
 * worktrees. It implements QueueGit and, as a ContractWorld, is held to the same assertions as the real git
 * adapter by contracts/queueGit.contract.ts: anything this class does that real git does not is a failing
 * contract test, not a silent lie in a queue test.
 *
 * Model: each commit is a full snapshot of the files plus its parents; a squash is a per-file three-way merge
 * against the merge base. Only what the queue relies on is modelled.
 */

interface Commit {
  parents: string[];
  files: Map<string, string>;
  message: string;
  /** ISO UTC author time, monotonically increasing with the commit's serial (bw-bnak). */
  authorAt: string;
}

interface Worktree {
  branch: string;
  /** False for an orphan: git forgot the worktree (no `.git` link), the folder and its files remain. */
  linked: boolean;
  untracked: Set<string>;
  /** Non-undefined while a `mergeRefInto` conflict sits unresolved (bw-hvjk): the files it conflicted in. */
  rebasing?: string[];
}

/**
 * Decides a verify command's exit code from the files the check would see (and, for a batch check, the env it
 * runs with). Default: pass, fail, absent:<file>.
 */
export type CommandRunner = (command: string, files: ReadonlyMap<string, string>, env?: Readonly<Record<string, string>>) => number;

/** The kit's installer, as the squashed tree carries it (bw-jbnb.4). */
const KIT_INSTALL_SCRIPT = 'scripts/kit/install.js';

const defaultRunner: CommandRunner = (command, files) => {
  if (command === 'pass') return 0;
  if (command === 'fail') return 1;
  if (command.startsWith('absent:')) return files.has(command.slice('absent:'.length)) ? 1 : 0;
  throw new Error(`FakeRepo: no meaning for check command "${command}"`);
};

export class FakeRepo implements LocalMainContractWorld {
  /** How the fake workspace runs a check command; tests may replace it. */
  runner: CommandRunner = defaultRunner;

  private readonly commits = new Map<string, Commit>();
  private serial = 0;
  private ref: string;
  /** The main checkout's local `main`: no longer moved by a land (bw-mjzh.2). */
  private localMain: string;
  private origin: string;
  private readonly branches = new Map<string, string>();
  /** Every tip each local branch has had (bw-rkyk): its reflog, dropped with the branch as `git branch -D` drops it. */
  private readonly pastTips = new Map<string, Set<string>>();
  private readonly remoteBranches = new Map<string, string>();
  private readonly worktrees = new Map<string, Worktree>();
  private readonly folders = new Set<string>();
  /** Untracked files in the main checkout, with their content (bw-dpkj). */
  private readonly strays = new Map<string, string>();
  /** The branch the main checkout has checked out (bw-axzc.3), and the path the real adapter's message would name. */
  private mainCheckoutBranch = 'main';
  private readonly mainCheckoutPath = '/fake/main-checkout';
  /** Remaining pushes to main that fail before they start succeeding again; `Infinity` is "forever" (bw-hvjk). */
  private pushesRejectedRemaining = 0;
  private pushFailure = 'remote rejected (pre-receive hook declined)';
  private fetchesBlocked = false;
  private readonly verifyLogs = new Set<string>();
  /** Branches `mergeRefInto` resolves cleanly regardless of the threeWay model (bw-hvjk test seam, see `forceRebaseResolves`). */
  private readonly rebaseForced = new Set<string>();
  /** Tracked files modified, uncommitted, in the main checkout (bw-nnwt): a local fast-forward touching one is refused. */
  private readonly dirtyCheckout = new Map<string, string>();

  constructor() {
    this.ref = this.commit([], new Map([['root', 'root']]), 'add root');
    this.origin = this.ref;
    this.localMain = this.ref;
  }

  // --- the adapter under test ---------------------------------------------------------------------------

  /** The human's-`main` port (bw-ktag), held to the real adapter by contracts/localMainGit.contract.ts. */
  readonly mainGit: LocalMainGit = {
    landedTip: async () => this.ref,
    mainTip: async () => this.localMain,
    commitsBehind: async () => {
      const have = this.ancestors(this.localMain);
      return [...this.ancestors(this.ref)].filter((c) => !have.has(c)).length;
    },
    isAncestor: async (ancestor, of) => this.ancestors(of).has(ancestor),
    checkout: async () =>
      this.mainCheckoutBranch === 'main' ? { path: this.mainCheckoutPath, dirtyPaths: [...this.dirtyCheckout.keys(), ...this.strays.keys()].sort() } : undefined,
    classifyDirty: async (_path, dirtyPaths, to) => {
      const from = this.files(this.localMain);
      const next = this.files(to);
      const blocking: string[] = [];
      const identical: string[] = [];
      for (const f of dirtyPaths) {
        const here = this.dirtyCheckout.get(f) ?? this.strays.get(f);
        const incoming = this.dirtyCheckout.has(f) ? from.get(f) !== next.get(f) : next.has(f);
        if (incoming) {
          (next.has(f) && here === next.get(f) ? identical : blocking).push(f);
        }
      }
      return { blocking, identical };
    },
    discardIdentical: async (_path, paths) => {
      for (const f of paths) {
        this.dirtyCheckout.delete(f);
        this.strays.delete(f);
      }
      return { ok: true };
    },
    fastForwardCheckout: async (_path, to) => {
      if (this.mainCheckoutBranch !== 'main') {
        return { ok: false, reason: 'fast-forward of main failed: main is not checked out' };
      }
      // git refuses to overwrite a changed tracked file, or an untracked file the new commit carries
      const from = this.files(this.localMain);
      const next = this.files(to);
      const clash = [...this.dirtyCheckout.keys()].filter((f) => from.get(f) !== next.get(f)).concat([...this.strays.keys()].filter((f) => next.has(f)));
      if (clash.length > 0) {
        return { ok: false, reason: `fast-forward of main failed: your local changes to ${clash.join(', ')} would be overwritten` };
      }
      this.localMain = to;
      return { ok: true };
    },
    moveMain: async (to, expectedOld) => {
      if (this.localMain !== expectedOld) {
        return { ok: false, reason: `update-ref of main failed: it is at ${this.localMain}, not ${expectedOld}` };
      }
      this.localMain = to;
      return { ok: true };
    },
  };

  /** The merge watcher's read side (bw-ktag), over local `main` as gitMergeGit reads it; held to the real adapter by the same contract. */
  readonly mergeGit: MergeGit = {
    isOnMain: async (commit) => this.ancestors(this.localMain).has(commit),
    branchTips: async () => new Map([...this.branches].filter(([b]) => b.startsWith('bead/'))),
    mergeCommit: async (branch, knownTip) => {
      const tip = knownTip ?? this.branches.get(branch);
      if (tip === undefined || !this.ancestors(this.localMain).has(tip)) {
        return undefined; // missing, or not on main: a squash never makes the tip reachable
      }
      // a merge commit: the earliest first-parent merge on main that pulls the tip in through a non-first parent
      let found: string | undefined;
      for (let c = this.localMain; this.get(c).parents.length > 0; c = this.get(c).parents[0]) {
        const [first, ...others] = this.get(c).parents;
        if (others.length > 0 && !this.ancestors(first).has(tip) && others.some((p) => this.ancestors(p).has(tip))) {
          found = c;
        }
      }
      // a fast-forward: the tip sits on main itself, and the branch carried commits of its own
      return found ?? (this.branches.get(branch) === tip ? tip : undefined);
    },
  };

  /** The revert verb's git side (bw-ktag): a revert of `sha` applies to the integration ref unless a later change touched the same file. */
  readonly revertGit: RevertGit = {
    check: async (sha) => {
      const plan = this.revertPlan(sha);
      return plan.ok ? { ok: true } : plan;
    },
    createBranch: async (branch, dir, sha) => {
      const plan = this.revertPlan(sha);
      if (!plan.ok) {
        return plan;
      }
      const commit = this.commit([this.ref], plan.files, `Revert "${this.get(sha).message.split('\n')[0]}"`);
      this.setBranch(branch, commit);
      this.worktrees.set(dir, { branch, linked: true, untracked: new Set() });
      this.folders.add(dir);
      return { ok: true, commit };
    },
  };

  private revertPlan(sha: string): { ok: true; files: Map<string, string> } | { ok: false; reason: string } {
    if (!this.ancestors(this.ref).has(sha)) {
      return { ok: false, reason: `${sha} is not on main` };
    }
    const before = this.files(this.get(sha).parents[0]);
    const after = this.files(sha);
    const now = this.files(this.ref);
    const files = new Map(now);
    const conflicts: string[] = [];
    for (const f of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(f) === after.get(f)) continue;
      if (now.get(f) !== after.get(f)) {
        conflicts.push(f);
      } else if (before.has(f)) {
        files.set(f, before.get(f) as string);
      } else {
        files.delete(f);
      }
    }
    return conflicts.length > 0 ? { ok: false, reason: `git revert ${sha} failed: CONFLICT (content): Merge conflict in ${conflicts.join(', ')}` } : { ok: true, files };
  }

  /** Every local `bead/*` branch name (a test seam, not part of a contract). */
  beadBranches = (): string[] => [...this.branches.keys()].filter((b) => b.startsWith('bead/'));
  newWorktreeDir = (id: string): string => `/fake/repo/.beads/worktrees/${id}`;
  mergeNoFf = (branch: string): string => {
    const tip = this.tipOf(branch, 'mergeNoFf');
    this.ref = this.commit([this.ref, tip], this.threeWay(tip, this.ref).files, `Merge ${branch}`);
    this.origin = this.ref;
    this.localMain = this.ref;
    return this.ref;
  };

  localMainSha = (): string => this.localMain;
  commitLocalMainOnly = (file: string): string => {
    this.localMain = this.commit([this.localMain], new Map(this.files(this.localMain)).set(file, file), `add ${file}`);
    return this.localMain;
  };

  readonly git: QueueGit = {
    land: async (branch, message): Promise<LandResult> => {
      const tip = this.branches.get(branch);
      if (tip === undefined) {
        return { ok: false, reason: `squash of ${branch} onto main failed: unknown branch` };
      }
      const base = this.ref; // the squash builds on the integration ref (bw-mjzh.2), a local read: origin being down does not matter
      const merged = this.threeWay(tip, base);
      if (merged.conflicts.length > 0) {
        return { ok: false, reason: `squash of ${branch} onto main failed: merge conflict in ${merged.conflicts.join(', ')}` };
      }
      const baseFiles = this.files(base);
      if (sameFiles(merged.files, baseFiles)) {
        return { ok: false, reason: `${branch} adds nothing to main` };
      }
      // bw-jbnb.4: a squash touching kit/ reinstalls the kit with the squashed tree's own installer, before any push.
      const installer = merged.files.get(KIT_INSTALL_SCRIPT);
      const touchesKit = [...new Set([...baseFiles.keys(), ...merged.files.keys()])].some((f) => f.startsWith('kit/') && baseFiles.get(f) !== merged.files.get(f));
      const reinstall = touchesKit && installer !== undefined;
      if (reinstall && installer.startsWith('FAIL:')) {
        return { ok: false, kitInstall: true, reason: `node ${KIT_INSTALL_SCRIPT} exited 1:${installer.slice('FAIL:'.length)}` };
      }
      const transportDown = this.fetchesBlocked || (this.pushesRejectedRemaining > 0 && TRANSPORT_ERROR.test(this.pushFailure));
      if (!transportDown && this.pushesRejectedRemaining > 0) {
        this.pushesRejectedRemaining -= 1;
        return { ok: false, reason: `push of main failed: ${this.pushFailure}` };
      }
      const commit = this.commit([base], merged.files, message);
      const kitCommit = reinstall ? this.commit([commit], this.installKit(merged.files, commit), `Reinstall the kit after ${message.split('\n')[0]}`) : undefined;
      this.ref = kitCommit ?? commit;
      if (transportDown) {
        // origin unreachable: the land stands on the ref and is pushed later (bw-mjzh.2)
        return { ok: true, commit, ...(kitCommit === undefined ? {} : { kitCommit }), pushPending: true, warning: 'origin could not be reached; the land stands locally and is pushed by the next land' };
      }
      this.origin = this.ref; // the push carries the whole ref, earlier pending lands included
      return { ok: true, commit, ...(kitCommit === undefined ? {} : { kitCommit }), pushed: true };
    },

    // Origin's main, as the adapter reads it after a fetch (bw-qnwx): local main may lag behind it.
    isOnMain: async (commit) => this.ancestors(this.ref).has(commit),

    worktreeDirty: async (dir) => {
      const w = this.worktrees.get(dir);
      if (!this.folders.has(dir) || w === undefined || !w.linked) return false;
      for (const f of w.untracked) {
        if (!ALLOWED_DIRTY_PATHS.has(f)) return true;
      }
      return false;
    },

    worktreeExists: async (dir) => {
      const w = this.worktrees.get(dir);
      return this.folders.has(dir) && w !== undefined && w.linked;
    },

    branchExists: async (branch) => this.branches.has(branch),

    localBeadBranches: async () => new Set([...this.branches.keys()].filter((b) => b.startsWith('bead/'))),

    branchMergedTip: async (branch) => {
      const tip = this.branches.get(branch);
      if (tip === undefined) {
        return undefined;
      }
      return this.ancestors(this.ref).has(tip) ? tip : undefined;
    },

    removeWorktree: async (dir) => {
      this.folders.delete(dir);
      this.worktrees.delete(dir);
    },

    removeBranch: async (branch, opts) => {
      if (this.mainCheckoutBranch === branch) {
        throw new Error(`${branch} is checked out in ${this.mainCheckoutPath}; switch it to another branch, or use Open bead worktree`);
      }
      const origin = await this.git.originBranch(branch);
      if (origin.kind === 'diverged' && opts?.anyway !== true && !(origin.localTip === '' && this.ancestors(this.ref).has(origin.originTip))) {
        const local = origin.localTip === '' ? 'no local branch is left to compare it with, and it is not on main' : `the local branch (${origin.localTip.slice(0, 12)}) never held it`;
        throw new CleanupTerminalError(`origin's ${branch} is at ${origin.originTip.slice(0, 12)}, and ${local}; neither copy was deleted`);
      }
      this.remoteBranches.delete(branch);
      this.branches.delete(branch);
      this.pastTips.delete(branch);
    },

    originBranch: async (branch): Promise<OriginBranchState> => {
      const remote = this.remoteBranches.get(branch);
      if (remote === undefined) {
        return { kind: 'absent' };
      }
      const local = this.branches.get(branch);
      if (local !== undefined && (this.ancestors(local).has(remote) || this.pastTips.get(branch)?.has(remote))) {
        return { kind: 'contained', originTip: remote };
      }
      return { kind: 'diverged', originTip: remote, localTip: local ?? '' };
    },

    removeVerifyLogs: async (id) => {
      this.verifyLogs.delete(id);
    },

    // bw-hvjk: land recovery. Simplified relative to real git -- see `forceRebaseResolves`'s own comment for why
    // this does not try to model the real merge/squash conflict asymmetry, only the orchestration around it.
    mergeRefInto: async (branch, dir): Promise<MergeRefResult> => {
      const w = this.worktrees.get(dir);
      if (!w || w.branch !== branch) {
        return { ok: false, reason: `mergeRefInto: no worktree for ${branch} at ${dir}`, conflicts: [] };
      }
      if (w.untracked.size > 0) {
        return { ok: false, reason: `${dir} is not clean: cannot merge the ref into it there`, conflicts: [] };
      }
      const tip = this.branches.get(branch);
      if (tip === undefined) {
        return { ok: false, reason: `mergeRefInto: unknown branch ${branch}`, conflicts: [] };
      }
      let files: Map<string, string>;
      let conflicts: string[];
      if (this.rebaseForced.has(branch)) {
        // Models a merge succeeding where a single whole-diff squash conflicted: the branch's
        // own content for any path it touched wins outright, no conflict check.
        files = new Map(this.files(this.ref));
        for (const [f, v] of this.files(tip)) files.set(f, v);
        conflicts = [];
      } else {
        ({ files, conflicts } = this.threeWay(tip, this.ref));
      }
      if (conflicts.length > 0) {
        w.rebasing = conflicts;
        return { ok: false, reason: `merge conflicts in: ${conflicts.join(', ')}`, conflicts };
      }
      const newTip = this.commit([tip, this.ref], files, `Merge ${this.ref} into ${branch}`);
      this.setBranch(branch, newTip);
      return { ok: true };
    },

    mergeInProgress: async (dir) => this.worktrees.get(dir)?.rebasing !== undefined,

    abortMerge: async (dir) => {
      const w = this.worktrees.get(dir);
      if (w) {
        w.rebasing = undefined;
      }
    },

    findCommitsByMessage: async (subject) =>
      [...this.ancestors(this.ref)] // origin's main, as the adapter reads it after a fetch (bw-qnwx)
        .filter((sha) => this.get(sha).message.split('\n')[0] === subject)
        .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)), // shas are serial, zero-padded: lexicographic descending is newest first

    branchStats: async (branch) => {
      const tip = this.branches.get(branch);
      if (tip === undefined) {
        return undefined;
      }
      const onOrigin = this.ancestors(this.ref);
      const ahead = [...this.ancestors(tip)].filter((sha) => !onOrigin.has(sha));
      if (ahead.length === 0) {
        return undefined;
      }
      const oldest = ahead.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0]; // shas are serial, zero-padded: lexicographic ascending is oldest first
      return { firstCommitAt: this.get(oldest).authorAt, commitCount: ahead.length };
    },

    mainSha: async () => this.ref, // a local read of the integration ref (bw-mjzh.1)

    // bw-dfsv.6: Stealth's land. Mirrors mergeGit.ts: a squash on origin's tip pushed as `prBranch`, main never moved.
    originUrl: async () => this.originUrlValue,

    pickPrBranch: async (title) => {
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'update';
      for (let n = 1; ; n++) {
        const candidate = n === 1 ? slug : `${slug}-${n}`;
        if (!this.remoteBranches.has(candidate) && !this.branches.has(candidate)) {
          return candidate;
        }
      }
    },

    pushPrBranch: async (branch, prBranch, message) => {
      if (this.fetchesBlocked) {
        return { ok: false, reason: 'fetch of origin failed: could not reach origin' };
      }
      if (this.remoteBranches.has(prBranch)) {
        return { ok: true, reused: true };
      }
      const tip = this.branches.get(branch);
      if (tip === undefined) {
        return { ok: false, reason: `squash of ${branch} onto main failed: unknown branch` };
      }
      const merged = this.threeWay(tip, this.origin);
      if (merged.conflicts.length > 0) {
        return { ok: false, reason: `squash of ${branch} onto main failed: merge conflict in ${merged.conflicts.join(', ')}` };
      }
      if (sameFiles(merged.files, this.files(this.origin))) {
        return { ok: false, reason: `${branch} adds nothing to main` };
      }
      this.remoteBranches.set(prBranch, this.commit([this.origin], merged.files, message));
      return { ok: true, reused: false };
    },
  };

  /** The `origin` URL the fake reports (bw-dfsv.6); a GitHub one by default. */
  originUrlValue: string | undefined = 'https://github.com/example/repo.git';

  /** Every branch origin holds, main excluded (bw-dfsv.6). */
  remoteBranchNames = (): string[] => [...this.remoteBranches.keys()];

  // --- the batch queue's git side (bw-nnwt): a staging chain is a run of squash commits on top of a base ----------

  /** The time limit (ms) the batch check gave each command it ran (bw-nfrt). */
  readonly batchLimits: Record<string, number> = {};

  readonly batchGit: BatchGit = {
    isOnMain: (commit) => this.git.isOnMain(commit),
    removeWorktree: (dir) => this.git.removeWorktree(dir),
    removeBranch: (branch) => this.git.removeBranch(branch),
    originBranch: (branch) => this.git.originBranch(branch),

    mainBase: async () => ({ ok: true, sha: this.ref }),

    stage: async (base): Promise<BatchStaging> => {
      this.get(base); // an unknown base throws, as `git worktree add` would fail
      let tip = base;
      return {
        squash: async (branch, message): Promise<SquashResult> => {
          const branchTip = this.branches.get(branch);
          if (branchTip === undefined) {
            return { ok: false, reason: `squash of ${branch} onto the batch conflicts: unknown branch` };
          }
          const merged = this.threeWay(branchTip, tip);
          if (merged.conflicts.length > 0) {
            return { ok: false, reason: `squash of ${branch} onto the batch conflicts: merge conflict in ${merged.conflicts.join(', ')}` };
          }
          if (sameFiles(merged.files, this.files(tip))) {
            return { ok: false, reason: `${branch} adds nothing on top of the current batch` };
          }
          const baseFiles = this.files(tip);
          const installer = merged.files.get(KIT_INSTALL_SCRIPT);
          const touchesKit = [...new Set([...baseFiles.keys(), ...merged.files.keys()])].some((f) => f.startsWith('kit/') && baseFiles.get(f) !== merged.files.get(f));
          if (touchesKit && installer !== undefined && installer.startsWith('FAIL:')) {
            return { ok: false, reason: `node ${KIT_INSTALL_SCRIPT} exited 1:${installer.slice('FAIL:'.length)}` };
          }
          const commit = this.commit([tip], merged.files, message);
          // bw-wnaz: a kit/ change is reinstalled in a commit on top of its own squash, as the real staging does.
          const kitCommit = touchesKit && installer !== undefined ? this.commit([commit], this.installKit(merged.files, commit), `Reinstall the kit after ${message.split('\n')[0]}`) : undefined;
          tip = kitCommit ?? commit;
          return { ok: true, commit, ...(kitCommit === undefined ? {} : { kitCommit }) };
        },
        // Same env the real adapter's runCommand gives every check command: the persistent test cache, then the caller's.
        run: async (commands, env, limit) => {
          for (const command of commands) {
            this.batchLimits[command] = typeof limit === 'number' ? limit : limit(command).ms;
          }
          const full = { BW_VSCODE_TEST_CACHE: process.env.BW_VSCODE_TEST_CACHE ?? vscodeTestCacheDir(), ...env };
          return commands.map((command) => ({ command, exitCode: this.runner(command, this.files(tip), full) }));
        },
        dispose: async () => undefined,
      };
    },

    landChain: async (tip) => {
      if (this.pushesRejectedRemaining > 0 && !this.fetchesBlocked) {
        this.pushesRejectedRemaining -= 1;
        return { ok: false, reason: 'push of main failed: remote rejected (pre-receive hook declined)' };
      }
      this.ref = tip;
      if (this.fetchesBlocked) {
        return { ok: true, pushPending: true, warning: 'origin could not be reached; the land stands locally and is pushed by the next land' };
      }
      this.origin = tip;
      return { ok: true, pushed: true };
    },

    treeOf: async (commit) => this.treeIdOf(this.files(commit)),

    landedTree: async () => this.landedTreeSkew ?? this.treeIdOf(this.files(this.ref)),
  };

  /** Makes `batchGit.landedTree` report this tree instead of origin's real one: main moved under the batch (bw-unfy.3). */
  landedTreeSkew: string | undefined;

  // --- the merge queue's view of a bead's checkout ----------------------------------------------------------

  /** The VerifyWorkspace for a bead (what `workspaceFor` returns): the checks see main with the branch's work on top. */
  workspaceFor = (issue: Issue): VerifyWorkspace | undefined => {
    const w = this.worktrees.get(String(issue.metadata?.git_worktree_path));
    const tip = w ? this.branches.get(w.branch) : undefined;
    if (!w || tip === undefined) return undefined;
    const base = this.mergeBase(tip, this.ref);
    const changed = (): { path: string; status: ChangedFile['status'] }[] => {
      const baseFiles = this.files(base);
      const tipFiles = this.files(tip);
      return [...new Set([...baseFiles.keys(), ...tipFiles.keys()])]
        .filter((f) => baseFiles.get(f) !== tipFiles.get(f))
        .map((f) => ({ path: f, status: !tipFiles.has(f) ? 'deleted' : !baseFiles.has(f) ? 'added' : 'modified' }));
    };
    return {
      changedFiles: async () => changed(),
      addedLines: async () =>
        changed()
          .filter((c) => c.status !== 'deleted')
          .flatMap((c) => (this.files(tip).get(c.path) ?? '').split('\n').map((text) => ({ path: c.path, text }))),
      run: async (command) => ({ exitCode: this.runner(command, this.threeWay(tip, this.ref).files), output: '' }),
      mergedTree: async () => this.treeIdOf(this.threeWay(tip, this.ref).files),
      branchTree: async () => this.treeIdOf(this.files(tip)),
    };
  };

  /** The tree id the fake workspace reports for `branch`'s own tip (bw-tfwx.12): what a GitHub CI run of the branch ran on. */
  tipTreeOf(branch: string): string {
    const tip = this.branches.get(branch);
    if (tip === undefined) {
      throw new Error(`FakeRepo: unknown branch ${branch}`);
    }
    return this.treeIdOf(this.files(tip));
  }

  /** The tree id the fake workspace reports for `branch` rebased on main now (bw-unfy.1): what a verify run would have recorded as `verifiedTree`. */
  rebasedTreeOf(branch: string): string {
    const tip = this.branches.get(branch);
    if (tip === undefined) {
      throw new Error(`FakeRepo: unknown branch ${branch}`);
    }
    return this.treeIdOf(this.threeWay(tip, this.ref).files);
  }

  private treeIdOf(files: Map<string, string>): string {
    return createHash('sha1').update(JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))).digest('hex');
  }

  // --- ContractWorld: building and reading the repository ------------------------------------------------------

  makeBead(id: string, file: string, content = file): { branch: string; dir: string } {
    const branch = `bead/${id}`;
    const dir = `/fake/repo/.beads/worktrees/${id}`;
    const files = new Map(this.files(this.ref)).set(file, content);
    const tip = this.commit([this.ref], files, `add ${file}`);
    this.setBranch(branch, tip);
    this.remoteBranches.set(branch, tip);
    this.worktrees.set(dir, { branch, linked: true, untracked: new Set() });
    this.folders.add(dir);
    return { branch, dir };
  }

  makeUnpushedBead(id: string): { branch: string; dir: string } {
    const branch = `bead/${id}`;
    const dir = `/fake/repo/.beads/worktrees/${id}`;
    this.setBranch(branch, this.ref);
    this.worktrees.set(dir, { branch, linked: true, untracked: new Set() });
    this.folders.add(dir);
    return { branch, dir };
  }

  pushBranch(branch: string): void {
    this.remoteBranches.set(branch, this.tipOf(branch, 'pushBranch'));
  }

  removeUntracked = (dir: string, file: string): void => void this.worktrees.get(dir)?.untracked.delete(file);

  // --- read-only views the history tests compare against their model (bw-qcrz) ------------------------------------

  /** The files of the integration ref, as a plain object. */
  mainFiles = (): Record<string, string> => Object.fromEntries(this.files(this.ref));
  /** The files of `branch`'s tip, undefined when the local branch is gone. */
  branchFiles = (branch: string): Record<string, string> | undefined => {
    const tip = this.branches.get(branch);
    return tip === undefined ? undefined : Object.fromEntries(this.files(tip));
  };
  /** The commits on the ref that `base` does not reach, oldest first. */
  commitsSince = (base: string): string[] => {
    const have = this.ancestors(base);
    return [...this.ancestors(this.ref)].filter((c) => !have.has(c)).sort();
  };
  isAncestor = (ancestor: string, of: string): boolean => this.ancestors(of).has(ancestor);
  hasUntracked = (dir: string, file: string): boolean => this.worktrees.get(dir)?.untracked.has(file) ?? false;

  commitMain(file: string, content = file): string {
    this.ref = this.commit([this.ref], new Map(this.files(this.ref)).set(file, content), `add ${file}`);
    this.origin = this.ref;
    this.localMain = this.ref;
    return this.ref;
  }

  /** Adds one more commit to `branch`'s own tip (bw-bnak): lets a test build a branch with more than `makeBead`'s one commit. */
  commitBranch(branch: string, file: string, content = file): string {
    const tip = this.branches.get(branch);
    if (tip === undefined) {
      throw new Error(`FakeRepo: unknown branch ${branch}`);
    }
    const newTip = this.commit([tip], new Map(this.files(tip)).set(file, content), `add ${file}`);
    this.setBranch(branch, newTip);
    return newTip;
  }

  rewriteBranch(branch: string, file: string): string {
    const tip = this.branches.get(branch);
    if (tip === undefined) {
      throw new Error(`FakeRepo: unknown branch ${branch}`);
    }
    const [parent] = this.get(tip).parents;
    const newTip = this.commit([parent], new Map(this.files(tip)).set(file, file), `add ${file}`);
    this.setBranch(branch, newTip);
    return newTip;
  }

  pushToOriginBranch(branch: string, file: string): string {
    const remote = this.remoteBranches.get(branch);
    if (remote === undefined) {
      throw new Error(`FakeRepo: origin has no ${branch}`);
    }
    const sha = this.commit([remote], new Map(this.files(remote)).set(file, file), `add ${file}`);
    this.remoteBranches.set(branch, sha);
    return sha;
  }

  originBranchTip = (branch: string): string => this.remoteBranches.get(branch) ?? '';

  /** The author time `git.branchStats` would report for `commit` (bw-bnak), for a test to assert against directly. */
  commitAuthorTime(commit: string): string {
    return this.get(commit).authorAt;
  }

  advanceOrigin(file: string, content = file): string {
    this.origin = this.commit([this.origin], new Map(this.files(this.origin)).set(file, content), `add ${file}`);
    this.ref = this.origin; // the catch-up that moves the ref to origin (bw-mjzh.3); the contract world does the same
    return this.origin;
  }

  breakOrigin(): void {
    this.fetchesBlocked = true;
  }

  mainSha = (): string => this.ref;
  originMainSha = (): string => this.origin;
  mainCommitCount = (): number => this.ancestors(this.ref).size;
  parentCount = (commit: string): number => this.get(commit).parents.length;
  parentOf = (commit: string): string => this.get(commit).parents[0];
  commitMessage = (commit: string): string => this.get(commit).message;
  branchTip = (branch: string): string => this.branches.get(branch) ?? '';
  mainFile = (file: string): string | undefined => this.files(this.ref).get(file);
  checkoutFile = (file: string): string | undefined =>
    this.dirtyCheckout.get(file) ?? this.files(this.localMain).get(file) ?? this.strays.get(file);
  localBranchExists = (branch: string): boolean => this.branches.has(branch);
  remoteBranchExists = (branch: string): boolean => this.remoteBranches.has(branch);
  folderExists = (dir: string): boolean => this.folders.has(dir);
  makeUntracked = (dir: string, file: string): void => void this.worktrees.get(dir)?.untracked.add(file);
  /** Modelled the same as `makeUntracked` (this fake does not distinguish a modified tracked file from an
   * untracked one): `worktreeDirty` tells the two apart by path, filtering `ALLOWED_DIRTY_PATHS` out. */
  makeAllowedDirty = (dir: string, file: string): void => void this.worktrees.get(dir)?.untracked.add(file);
  dropWorktree = (dir: string): void => {
    this.folders.delete(dir);
    this.worktrees.delete(dir);
  };
  orphan = (dir: string): void => {
    const w = this.worktrees.get(dir);
    if (w) w.linked = false;
  };
  checkOutInMain = (branch: string): void => void (this.mainCheckoutBranch = branch);
  checkOutMainBranch = (): void => void (this.mainCheckoutBranch = 'main');
  makeStray = (file: string, content = 'untracked in the main checkout'): void => void this.strays.set(file, content);
  strayExists = (file: string): boolean => this.strays.has(file);
  /** Pretends a verify run already left logs for `id` (bw-fgum), so a test can assert `removeVerifyLogs` clears them. */
  makeVerifyLog = (id: string): void => void this.verifyLogs.add(id);
  verifyLogExists = (id: string): boolean => this.verifyLogs.has(id);
  /**
   * Fast-forwards main AND origin straight to `branch`'s own tip commit (bw-ftbk; in ContractWorld since bw-qnwx) --
   * the one merge shape `land()` cannot produce (it always squashes onto a NEW commit, so a squashed branch's tip is
   * never literally main's). Puts the fake in the one state `branchMergedTip` exists to recognise: a bead with no
   * commits of its own, or one fast-forward-merged outside the queue, whose branch tip IS main.
   */
  fastForwardMain = (branch: string): void => {
    this.ref = this.tipOf(branch, 'fastForwardMain');
    this.origin = this.ref;
    this.localMain = this.ref;
  };
  fastForwardOrigin = (branch: string): void => {
    this.origin = this.tipOf(branch, 'fastForwardOrigin');
    this.ref = this.origin; // the catch-up (bw-mjzh.3)
  };
  private tipOf(branch: string, caller: string): string {
    const tip = this.branches.get(branch);
    if (tip === undefined) {
      throw new Error(`${caller}: unknown branch ${branch}`);
    }
    return tip;
  }
  failsIfPresent = (file: string): string => `absent:${file}`;
  /** Wraps the current runner: the probe's own command records the env it ran with and passes; anything else goes through. */
  envProbe = (name: string): { command: string; seen(): string | undefined } => {
    const command = `env:${name}`;
    let seen: string | undefined;
    const inner = this.runner;
    this.runner = (c, files, env) => {
      if (c !== command) return inner(c, files, env);
      seen = env?.[name] ?? '';
      return 0;
    };
    return { command, seen: () => seen };
  };
  dirtyMainCheckout = (file: string, content: string): void => void this.dirtyCheckout.set(file, content);
  installKitTooling = (): void => {
    const source = new Map(this.files(this.ref)).set(KIT_INSTALL_SCRIPT, 'installs kit/ into .claude/kit/').set('kit/README.md', 'kit v1');
    const tooled = this.commit([this.ref], source, 'add the kit and its installer');
    this.ref = this.commit([tooled], this.installKit(source, tooled), 'install the kit');
    this.origin = this.ref;
    this.localMain = this.ref;
  };
  /**
   * What `install.js --check` says of origin main's tip, modelled on what it compares: every `kit/<f>` has an
   * identical `.claude/kit/<f>`, and `.claude/kit/VERSION` names the last commit that touched `kit/`.
   */
  kitCheck = (): { ok: boolean; output: string } => {
    const files = this.files(this.origin);
    const drift = [...files.keys()].filter((f) => f.startsWith('kit/') && files.get(`.claude/${f}`) !== files.get(f)).map((f) => `.claude/${f}`);
    if (files.get('.claude/kit/VERSION') !== `${this.lastKitCommit(this.origin)}\n`) {
      drift.push('.claude/kit/VERSION');
    }
    return { ok: drift.length === 0, output: drift.length === 0 ? 'kit install is up to date' : drift.map((d) => `drift: ${d}`).join('\n') };
  };
  /** The fake's installer reads its own script: one starting `FAIL:` fails with the rest as its error. */
  breakKitInstall = (error: string): void => void this.commitMain(KIT_INSTALL_SCRIPT, `FAIL:${error}`);
  /** From now on, the next `times` pushes to main fail before they start succeeding again; no argument means forever (bw-hvjk). */
  rejectPushesToMain = (times: number = Infinity, stderr = 'remote rejected (pre-receive hook declined)'): void => {
    this.pushesRejectedRemaining = times;
    this.pushFailure = stderr;
  };

  /**
   * Test seam (bw-hvjk): marks `branch` so `git.mergeRefInto` succeeds cleanly even where `git.land`'s squash
   * would conflict for it. Real git's merge of the ref into the branch and a single whole-diff `git merge --squash` onto a moved base can
   * genuinely disagree about a conflict for the same branch; the simplified `threeWay` model here applies one
   * algorithm to both, so it cannot reproduce that difference on its own. This lets a test construct the case the
   * real asymmetry produces (squash conflicts, merge does not) without trying to model the asymmetry itself.
   */
  forceRebaseResolves(branch: string): void {
    this.rebaseForced.add(branch);
  }

  /**
   * Test seam (bw-hvjk): simulates a resolution session finishing the merge `git.mergeRefInto` left paused in
   * `dir` -- resolving in favour of the branch's own content for each conflicting path, `git add`ing it and
   * running `git merge --continue` to a clean finish. A no-op if nothing is paused there.
   */
  finishPausedRebase(dir: string): void {
    const w = this.worktrees.get(dir);
    if (!w || w.rebasing === undefined) {
      return;
    }
    const tip = this.branches.get(w.branch);
    if (tip === undefined) {
      return;
    }
    const files = new Map(this.files(this.ref));
    for (const [f, v] of this.files(tip)) files.set(f, v);
    const newTip = this.commit([tip, this.ref], files, `Merge ${this.ref} into ${w.branch} (conflicts resolved)`);
    this.setBranch(w.branch, newTip);
    w.rebasing = undefined;
  }

  dispose(): void {
    // nothing to release: all state is in memory
  }

  // --- the model ------------------------------------------------------------------------------------------------

  private commit(parents: string[], files: Map<string, string>, message: string): string {
    const sha = String(++this.serial).padStart(40, '0');
    const authorAt = new Date(Date.UTC(2026, 0, 1) + this.serial * 1000).toISOString();
    this.commits.set(sha, { parents, files, message, authorAt });
    return sha;
  }

  private setBranch(branch: string, sha: string): void {
    this.branches.set(branch, sha);
    const seen = this.pastTips.get(branch) ?? new Set<string>();
    this.pastTips.set(branch, seen.add(sha));
  }

  private get(sha: string): Commit {
    const c = this.commits.get(sha);
    if (!c) throw new Error(`FakeRepo: unknown commit ${sha}`);
    return c;
  }

  private files(sha: string): Map<string, string> {
    return this.get(sha).files;
  }

  /** `files` with the kit installed as of `version` (the commit `.claude/kit/VERSION` names): each `kit/<f>` copied to `.claude/kit/<f>`. */
  private installKit(files: ReadonlyMap<string, string>, version: string): Map<string, string> {
    const installed = new Map(files);
    for (const [f, v] of files) {
      if (f.startsWith('kit/')) installed.set(`.claude/${f}`, v);
    }
    return installed.set('.claude/kit/VERSION', `${version}\n`);
  }

  /** The newest first-parent ancestor of `sha` (itself included) whose `kit/` files differ from its parent's. */
  private lastKitCommit(sha: string): string | undefined {
    const kitOf = (files: ReadonlyMap<string, string>) => JSON.stringify([...files].filter(([f]) => f.startsWith('kit/')).sort());
    for (let at: string | undefined = sha; at !== undefined; at = this.get(at).parents[0]) {
      const parent = this.get(at).parents[0];
      if (kitOf(this.files(at)) !== (parent === undefined ? '[]' : kitOf(this.files(parent)))) return at;
    }
    return undefined;
  }

  /** `sha` and everything it reaches. */
  private ancestors(sha: string): Set<string> {
    const seen = new Set<string>();
    const stack = [sha];
    while (stack.length > 0) {
      const next = stack.pop() as string;
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(...this.get(next).parents);
      }
    }
    return seen;
  }

  /** The nearest commit reachable from both: a breadth-first walk from `a` over every parent, so a merge commit's second parent counts. */
  private mergeBase(a: string, b: string): string {
    const reachable = this.ancestors(b);
    const seen = new Set<string>();
    for (let queue = [a]; queue.length > 0; ) {
      const sha = queue.shift() as string;
      if (seen.has(sha)) continue;
      seen.add(sha);
      if (reachable.has(sha)) return sha;
      queue.push(...this.get(sha).parents);
    }
    throw new Error(`FakeRepo: ${a} and ${b} share no history`);
  }

  /** What squashing `tip` onto `onto` yields, per file against their merge base; a file both sides changed differently conflicts. */
  private threeWay(tip: string, onto: string): { files: Map<string, string>; conflicts: string[] } {
    const base = this.files(this.mergeBase(tip, onto));
    const theirs = this.files(tip);
    const ours = this.files(onto);
    const files = new Map(ours);
    const conflicts: string[] = [];
    for (const f of new Set([...base.keys(), ...theirs.keys()])) {
      if (base.get(f) === theirs.get(f)) continue; // the branch did not touch it
      if (ours.get(f) !== base.get(f) && ours.get(f) !== theirs.get(f)) {
        conflicts.push(f);
      } else if (theirs.has(f)) {
        files.set(f, theirs.get(f) as string);
      } else {
        files.delete(f);
      }
    }
    return { files, conflicts };
  }
}

function sameFiles(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}
