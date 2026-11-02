/**
 * Local main behind origin (bw-dkue): the merge queue's post-push fast-forward of the main checkout is best
 * effort (`mergeGit.ts`, bw-upxw), so a dirty file the landed commit touches leaves local main stuck, and every
 * later fast-forward fails the same way. That used to show only as one merge's toast warning; this is the state
 * itself, read from git, so the status bar can show it for as long as it is true. Plain git reads, independent of
 * the bead store; no `vscode` import.
 */

import { execFileSync } from 'child_process';

export interface LocalMainBehind {
  /** Commits on `origin/main` that local `main` does not have; always > 0 (otherwise the state is `undefined`). */
  behind: number;
  /** Dirty paths in the main checkout that the missing commits also touch: what blocks the fast-forward. May be empty. */
  blockingFiles: string[];
}

function gitRaw(repoRoot: string, args: string[]): string {
  return execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
}

const git = (repoRoot: string, args: string[]): string => gitRaw(repoRoot, args).trim();

const lines = (s: string): string[] => s.split('\n').filter((l) => l !== '');

/**
 * Whether local `main` lags `origin/main` in `repoRoot`, and which dirty files block the fast-forward. Undefined
 * when it is level or ahead, or on any git failure (no origin, no main, not a repo) -- never throws.
 */
export function readLocalMainBehind(repoRoot: string): LocalMainBehind | undefined {
  try {
    const behind = parseInt(git(repoRoot, ['rev-list', '--count', 'main..origin/main']), 10);
    if (!(behind > 0)) {
      return undefined;
    }
    let blockingFiles: string[] = [];
    if (git(repoRoot, ['symbolic-ref', '-q', 'HEAD']) === 'refs/heads/main') {
      const incoming = new Set(lines(git(repoRoot, ['diff', '--name-only', 'main', 'origin/main'])));
      // Porcelain lines are `XY path`; read untrimmed, since a trim would eat the first line's leading space.
      const dirty = lines(gitRaw(repoRoot, ['status', '--porcelain', '--untracked-files=all'])).map((l) => l.slice(3).replace(/^"|"$/g, ''));
      blockingFiles = dirty.filter((p) => incoming.has(p));
    }
    return { behind, blockingFiles };
  } catch {
    return undefined;
  }
}

/** The status bar's words: empty when there is nothing to say. */
export function localMainBehindText(s: LocalMainBehind | undefined): string {
  if (!s) {
    return '';
  }
  const by = s.blockingFiles.length > 0 ? `, blocked by ${s.blockingFiles.join(', ')}` : '';
  return `$(warning) main ${s.behind} behind origin${by}`;
}

/** The tooltip line: the same facts, and the one-step fix. */
export function localMainBehindTooltip(s: LocalMainBehind | undefined): string {
  if (!s) {
    return '';
  }
  const commits = `${s.behind} commit${s.behind === 1 ? '' : 's'}`;
  const why =
    s.blockingFiles.length > 0
      ? `The merge queue could not fast-forward it because of uncommitted changes to ${s.blockingFiles.join(', ')}.`
      : 'The merge queue could not fast-forward it.';
  return `Local main is ${commits} behind origin/main, so new bead branches are cut from stale code. ${why} Fix: commit or stash those changes, then run git merge --ff-only origin/main.`;
}
