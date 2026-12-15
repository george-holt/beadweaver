/**
 * The repo's main (default) branch name, for every place that used to default a `mainRef` to the literal `main`
 * (bw-ktag): a repo whose default branch is `master` failed landed-ref bootstrap, cleanup facts and the merge queue
 * on `couldn't find remote ref main`. One resolver -- origin/HEAD's target first, then local `main`, then
 * `master` -- shared with the kit's hooks and the dispatch scripts (kit/hooks/lib/main-branch.js, the only
 * implementation; this file adds the `main` fallback for a repo with none, and a short memo).
 *
 * Local git only, never the network. The user's branch is read, never renamed.
 */

const kit = require('../../kit/hooks/lib/main-branch.js') as {
  resolveMainBranch(repoRoot: string): string | null;
  resolveMainBranchAsync(repoRoot: string): Promise<string | null>;
  recordedTargetBranch(repoRoot: string): string | null;
  defaultBranch(repoRoot: string): string | null;
  targetBranchProblem(repoRoot: string): string | null;
  pickMainBranch(originHead: string | null, hasRef: (ref: string) => boolean): string | null;
};

/** The pure choice of default branch (origin/HEAD's target, then `main`, then `master`) from refs already read: runs no git (bw-whwv). */
export function pickMainBranch(originHead: string | null, hasRef: (ref: string) => boolean): string | undefined {
  return kit.pickMainBranch(originHead, hasRef) ?? undefined;
}

/** The recorded target branch (bw-rjqy, `targetBranch` in the project's settings file), or undefined when beads land on the default branch. */
export function recordedTarget(repo: string): string | undefined {
  return kit.recordedTargetBranch(repo) ?? undefined;
}

/** The repo's default branch name (origin/HEAD, then main, then master), ignoring any recorded target; undefined when there is none. */
export function defaultBranchOf(repo: string): string | undefined {
  return kit.defaultBranch(repo) ?? undefined;
}

/** Why a recorded target cannot be launched from or merged into (it names the branch), or undefined when none is recorded or it exists. */
export function targetProblem(repo: string): string | undefined {
  return kit.targetBranchProblem(repo) ?? undefined;
}

/** The name used when a repo has no identifiable main branch yet (a fresh `git init` with no commits). */
export const FALLBACK_MAIN = 'main';

/**
 * How long a resolved name is reused. A stale answer needs the repo's default branch to change within it, which
 * nothing in a session does; the memo exists because the resolver is called per bead on a 900-bead store.
 */
const MEMO_MS = 30_000;
const memo = new Map<string, { at: number; name: string }>();

/** The repo's main branch name (`main`, `master`, or whatever origin/HEAD names); `main` when it has none. */
export function resolveMainRef(repo: string, now: () => number = Date.now): string {
  const hit = memo.get(repo);
  if (hit && now() - hit.at < MEMO_MS) {
    return hit.name;
  }
  const found = kit.resolveMainBranch(repo);
  if (found === null) {
    return FALLBACK_MAIN; // not memoised: the repo may be about to get its first branch
  }
  memo.set(repo, { at: now(), name: found });
  return found;
}

/** `resolveMainRef` without blocking the thread: same memo, async git (bw-btnm, the extension host's launch-rows path). */
export async function resolveMainRefAsync(repo: string, now: () => number = Date.now): Promise<string> {
  const hit = memo.get(repo);
  if (hit && now() - hit.at < MEMO_MS) {
    return hit.name;
  }
  const found = await kit.resolveMainBranchAsync(repo);
  if (found === null) {
    return FALLBACK_MAIN;
  }
  memo.set(repo, { at: now(), name: found });
  return found;
}

/** The repo's main branch name, or undefined when it has none (for a caller that must not guess; most use `resolveMainRef`). */
export function findMainRef(repo: string): string | undefined {
  return kit.resolveMainBranch(repo) ?? undefined;
}

/** `findMainRef` without blocking the thread (bw-qmry). */
export async function findMainRefAsync(repo: string): Promise<string | undefined> {
  return (await kit.resolveMainBranchAsync(repo)) ?? undefined;
}

/** Forgets every memoised name (tests, and a repo whose default branch was just changed). */
export function forgetMainRefs(): void {
  memo.clear();
}
