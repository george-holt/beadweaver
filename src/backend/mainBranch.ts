/**
 * The repo's main (default) branch name, for every place that used to default a `mainRef` to the literal `main`
 * (bw-ktag): a repo whose default branch is `master` failed landed-ref bootstrap, cleanup facts and the merge queue
 * on `couldn't find remote ref main`. One resolver -- origin/HEAD's target first, then local `main`, then
 * `master` -- shared with the kit's hooks and the dispatch scripts (kit/hooks/lib/main-branch.js, the only
 * implementation; this file adds the `main` fallback for a repo with none, and a short memo).
 *
 * Every lookup the extension makes is async (bw-ntkg): the extension host is one thread and must not wait on git.
 * The one exception is {@link findMainRef}, for the synchronous settings read.
 *
 * Local git only, never the network. The user's branch is read, never renamed.
 */

const kit = require('../../kit/hooks/lib/main-branch.js') as {
  resolveMainBranch(repoRoot: string): string | null;
  resolveMainBranchAsync(repoRoot: string): Promise<string | null>;
  recordedTargetBranch(repoRoot: string): string | null;
  defaultBranchAsync(repoRoot: string): Promise<string | null>;
  targetBranchProblemAsync(repoRoot: string): Promise<string | null>;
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
export async function defaultBranchOfAsync(repo: string): Promise<string | undefined> {
  return (await kit.defaultBranchAsync(repo)) ?? undefined;
}

/** Why a recorded target cannot be launched from or merged into (it names the branch), or undefined when none is recorded or it exists. */
export async function targetProblemAsync(repo: string): Promise<string | undefined> {
  return (await kit.targetBranchProblemAsync(repo)) ?? undefined;
}

/** The name used when a repo has no identifiable main branch yet (a fresh `git init` with no commits). */
export const FALLBACK_MAIN = 'main';

/**
 * How long a resolved name is reused. A stale answer needs the repo's default branch to change within it, which
 * nothing in a session does; the memo exists because the resolver is called per bead on a 900-bead store.
 * A repo with no branch is not memoised: it may be about to get its first one.
 */
const MEMO_MS = 30_000;
const memo = new Map<string, { at: number; name: string }>();

function memoised(repo: string, now: () => number): string | undefined {
  const hit = memo.get(repo);
  return hit && now() - hit.at < MEMO_MS ? hit.name : undefined;
}

function remember(repo: string, name: string | null, now: () => number): string | undefined {
  if (name === null) {
    return undefined;
  }
  memo.set(repo, { at: now(), name });
  return name;
}

/** The repo's main branch name (`main`, `master`, or whatever origin/HEAD names); `main` when it has none. */
export async function resolveMainRefAsync(repo: string, now: () => number = Date.now): Promise<string> {
  return memoised(repo, now) ?? remember(repo, await kit.resolveMainBranchAsync(repo), now) ?? FALLBACK_MAIN;
}

/** The repo's main branch name, or undefined when it has none (for a caller that must not guess; most use `resolveMainRefAsync`). */
export async function findMainRefAsync(repo: string): Promise<string | undefined> {
  return (await kit.resolveMainBranchAsync(repo)) ?? undefined;
}

/**
 * The name for a synchronous caller: the memo at any age (a stale one is refreshed in the background), and a lookup on
 * the calling thread only for a repo never resolved in this process. Only for the synchronous settings read
 * (`showRepoSettings`), which already waits on a `git show`; nothing else may call it (noSyncProcess.test.ts).
 */
export function findMainRef(repo: string, now: () => number = Date.now): string | undefined {
  const known = memo.get(repo);
  if (!known) {
    return remember(repo, kit.resolveMainBranch(repo), now);
  }
  if (now() - known.at >= MEMO_MS) {
    void kit.resolveMainBranchAsync(repo).then((name) => remember(repo, name, now));
  }
  return known.name;
}

/** Forgets every memoised name (tests, and a repo whose default branch was just changed). */
export function forgetMainRefs(): void {
  memo.clear();
}
