/**
 * Creates the git repository for an empty folder (bw-pwys), the "no git repo" step of the setup page's reconcile list
 * (bw-mmxu). The merge queue and worktrees need a main branch with a commit (mainBranch.ts names the unborn case), so
 * the repo is not left unborn: `git init -b <branch>`, the identity if the user was asked for it, one empty commit.
 *
 * No `vscode` import: the unit tier drives it against temp folders with an isolated `GIT_CONFIG_GLOBAL`.
 */

import { gitText } from './gitAsync';

export interface FolderInitOptions {
  /** The branch `git init` creates. */
  branch: string;
  /** `user.name` / `user.email` to set for this repository only; given when git has none to commit with. */
  name?: string;
  email?: string;
  env?: NodeJS.ProcessEnv;
}

export const INITIAL_COMMIT_MESSAGE = 'Initial commit';

/** Why `branch` cannot be the first branch, or undefined when it can. Checked with git's own rules, nothing is written. */
export async function branchProblem(repoRoot: string, branch: string, env?: NodeJS.ProcessEnv): Promise<string | undefined> {
  if (branch.trim() === '') {
    return 'Name the first branch.';
  }
  if (branch.startsWith('-')) {
    return `"${branch}" is not a valid git branch name.`;
  }
  try {
    // The full ref form: `--branch` itself needs an existing repository, and there is none yet.
    await gitText(repoRoot, ['check-ref-format', `refs/heads/${branch}`], { env });
    return undefined;
  } catch (err) {
    return `"${branch}" is not a valid git branch name (${err instanceof Error ? err.message.split('\n')[0] : String(err)}).`;
  }
}

/**
 * `git init -b <branch>`, repo-local identity when asked for, then an empty "Initial commit". Throws on the first failure,
 * leaving whatever git made (the caller reads the repo back and reports it).
 *
 * The identity goes through `git config` with no `--global`/`--system`: this never touches the user's own git config
 * (pinned by the "folder init git" test, which compares a temp GIT_CONFIG_GLOBAL byte for byte).
 */
export async function initGitRepo(repoRoot: string, opts: FolderInitOptions): Promise<void> {
  const git = (args: string[]): Promise<string> => gitText(repoRoot, args, { env: opts.env });
  const problem = await branchProblem(repoRoot, opts.branch, opts.env);
  if (problem) {
    throw new Error(problem);
  }
  await git(['init', '--quiet', '-b', opts.branch]);
  if (opts.name?.trim()) {
    await git(['config', '--local', 'user.name', opts.name.trim()]);
  }
  if (opts.email?.trim()) {
    await git(['config', '--local', 'user.email', opts.email.trim()]);
  }
  await git(['commit', '--quiet', '--allow-empty', '-m', INITIAL_COMMIT_MESSAGE]);
}
