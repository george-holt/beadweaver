import { BatchGit } from '../../dispatch/mergeBatch';
import type { RevertGit } from '../../dispatch/autoRevert';
import { LocalMainGit } from '../../dispatch/localMainBehind';
import type { MergeGit } from '../../dispatch/mergeWatcher';
import { QueueGit } from '../../dispatch/mergeQueue';

/**
 * A repository to run the QueueGit contract against (bw-qhru.5): `main` with an `origin`, bead branches each in
 * its own worktree. Two implementations exist, the real one over scratch git (contracts/realWorld.ts) and the
 * in-memory one (fakes/fakeRepo.ts); the contract suite (queueGit.contract.ts) holds both to the same assertions.
 */
export interface ContractWorld {
  /** The adapter under test. */
  readonly git: QueueGit;
  /** A bead branch with one commit adding `file`, pushed to origin, checked out in its own worktree. */
  makeBead(id: string, file: string, content?: string): { branch: string; dir: string };
  /** A bead branch at main's tip with no commit of its own, checked out in its own worktree and not on origin (bw-qcrz). */
  makeUnpushedBead(id: string): { branch: string; dir: string };
  /** The bead branch's current tip pushed to origin (bw-qcrz): origin's copy becomes the local tip. */
  pushBranch(branch: string): void;
  /** An untracked file removed from the worktree again (bw-qcrz). */
  removeUntracked(dir: string, file: string): void;
  /** One more commit on the bead branch, in its worktree, not pushed (origin falls behind it). */
  commitBranch(branch: string, file: string, content?: string): string;
  /** What a local rebase does (bw-rkyk): the branch's tip is replaced by a commit that does not descend from it, not pushed. */
  rewriteBranch(branch: string, file: string): string;
  /** Someone else pushes a commit to origin's copy of the bead branch (bw-rkyk); the local branch never has it. */
  pushToOriginBranch(branch: string, file: string): string;
  /** origin's tip of `branch`, '' when origin has no such branch. */
  originBranchTip(branch: string): string;
  /** A new commit on main, local and origin. */
  commitMain(file: string, content?: string): string;
  /** A new commit on origin's main only, local main left behind (another push reaching origin first). */
  advanceOrigin(file: string, content?: string): string;
  /**
   * main, local and origin, fast-forwarded to `branch`'s own tip (bw-qnwx): the merge shape `land` never produces (it
   * always squashes onto a new commit), and the one `branchMergedTip` exists to recognise.
   */
  fastForwardMain(branch: string): void;
  /** origin's main alone fast-forwarded to `branch`'s tip, local main left behind (bw-qnwx): someone else's merge. */
  fastForwardOrigin(branch: string): void;
  /** From now on, fetching origin fails (e.g. unreachable). */
  breakOrigin(): void;
  mainSha(): string;
  originMainSha(): string;
  /** Number of commits reachable from main. */
  mainCommitCount(): number;
  parentCount(commit: string): number;
  parentOf(commit: string): string;
  commitMessage(commit: string): string;
  branchTip(branch: string): string;
  /** `file` as committed on local main, undefined when absent. */
  mainFile(file: string): string | undefined;
  /** `file` in the main checkout's working tree, undefined when absent. */
  checkoutFile(file: string): string | undefined;
  localBranchExists(branch: string): boolean;
  remoteBranchExists(branch: string): boolean;
  /** The worktree folder exists on disk. */
  folderExists(dir: string): boolean;
  /** An untracked file appears in the worktree. */
  makeUntracked(dir: string, file: string): void;
  /**
   * A plain, uncommitted modification to one of QueueGit's own allow-listed tool-config paths
   * (mergeGit.ts ALLOWED_DIRTY_PATHS, bw-ftbk) appears in the worktree -- `worktreeDirty` must
   * tolerate this alone, unlike `makeUntracked`'s real dirt.
   */
  makeAllowedDirty(dir: string, file: string): void;
  /** The worktree is removed behind the adapter's back (as if `git worktree remove` ran elsewhere). */
  dropWorktree(dir: string): void;
  /** What a locked file leaves on Windows: git forgot the worktree, its files remain on disk (bw-ezvg). */
  orphan(dir: string): void;
  /** The human checks `branch` out in the main checkout (bw-axzc.3); its own worktree, if any, must be gone first. */
  checkOutInMain(branch: string): void;
  /** The human switches the main checkout back to `main`. */
  checkOutMainBranch(): void;
  /** An untracked file in the main checkout (with `content`, bw-dpkj); `strayExists` reads it back. */
  makeStray(file: string, content?: string): void;
  strayExists(file: string): boolean;
  /** From now on origin refuses pushes to main. */
  rejectPushesToMain(): void;
  /**
   * Main (local and origin) gets the kit's tooling (bw-jbnb.4): a `kit/` source dir, `scripts/kit/install.js`, and
   * an install of the one into `.claude/` committed on top, so main's tip passes `install.js --check`.
   */
  installKitTooling(): void;
  /** Whether origin main's tip passes `install.js --check` (its own copy of the script), with what it printed. */
  kitCheck(): { ok: boolean; output: string };
  /** A commit on main replacing `scripts/kit/install.js` with one that prints `error` and fails. */
  breakKitInstall(error: string): void;
  dispose(): void;
}

/**
 * A ContractWorld that also carries the batch queue's git side (bw-nnwt), for the BatchGit contract
 * (batchGit.contract.ts). The commands it hands out mean the same in both worlds: real shell commands in the real
 * one, the fake's runner vocabulary in the in-memory one.
 */
export interface BatchContractWorld extends ContractWorld {
  readonly batchGit: BatchGit;
  /** A check command that exits non-zero exactly when `file` is in the tip it runs against. */
  failsIfPresent(file: string): string;
  /** A check command that records the value of env var `name` it ran with; `seen` reads it back ('' if unset, undefined before it ran). */
  envProbe(name: string): { command: string; seen(): string | undefined };
  /** A tracked `file` modified, uncommitted, in the main checkout. */
  dirtyMainCheckout(file: string, content: string): void;
}

/**
 * A BatchContractWorld that also carries the human's-`main` side (bw-ktag): the semantic port Update main and the
 * status bar read through (localMainGit.contract.ts). Local refs only, so every method is fast in both worlds.
 */
export interface LocalMainContractWorld extends BatchContractWorld {
  readonly mainGit: LocalMainGit;
  /** The merge watcher's read side (mergeWatcher.ts), over local `main`. */
  readonly mergeGit: MergeGit;
  /** The revert verb's git side (autoRevert.ts), over the integration ref. */
  readonly revertGit: RevertGit;
  /** Where a new bead worktree for `id` goes, in this world's own convention. */
  newWorktreeDir(id: string): string;
  /** `branch` merged into main (local, origin and the integration ref) with a merge commit, not a squash; returns that commit. */
  mergeNoFf(branch: string): string;
  /** Where the human's local `main` is now (a land does not move it). */
  localMainSha(): string;
  /** A commit on local `main` alone, which neither origin nor the integration ref has: `main` diverges from what landed. */
  commitLocalMainOnly(file: string): string;
}
