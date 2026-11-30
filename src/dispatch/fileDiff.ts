/**
 * What opening a row of Files changed shows (bw-xjhp.7, docs/design/conventions.md "Decision screen"), decided from the
 * list git produced and never from the page: the page posts only the repo-relative path it shows, and this re-resolves it.
 * Vscode-free, so it runs under plain node; the panel turns a plan into a `vscode.diff` or `vscode.open`.
 *
 * Both sides of a diff are read from git objects (`git show <rev>:<path>`), never from files on disk, so they are the
 * same whatever branch the main checkout has out.
 */

import { FilesChanged } from './filesChanged';
import { GitRunner } from './landedRef';

/** One version of one file: the git object it is read from. */
export interface GitFile {
  rev: string;
  path: string;
}

export type OpenPlan =
  /** Modified: the target on the left, the merge result on the right. A conflicting file: the target against the bead's own version. */
  | { kind: 'diff'; left: GitFile; right: GitFile; title: string }
  /** Deleted: the target's version, read-only. */
  | { kind: 'readonly'; file: GitFile; title: string }
  /** Added, binary, or not in the list: the normal open, as before. */
  | { kind: 'normal' };

/**
 * The plan for opening `rel`. Only a path the list names, with the refs a read produced, gets a diff; anything else
 * (unchanged, added, binary, a list still loading) opens as it always did.
 */
export function planOpen(files: FilesChanged | { kind: 'loading' } | undefined, rel: string): OpenPlan {
  if (files?.kind !== 'files' || files.left === undefined || files.right === undefined) {
    return { kind: 'normal' };
  }
  const row = files.files.find((f) => f.path === rel);
  if (!row || row.binary) {
    return { kind: 'normal' };
  }
  const left: GitFile = { rev: files.left, path: rel };
  if (row.conflict && files.bead !== undefined) {
    return { kind: 'diff', left, right: { rev: files.bead, path: rel }, title: `${rel} (target ↔ bead branch, conflicting)` };
  }
  if (row.status === 'added') {
    return { kind: 'normal' };
  }
  if (row.status === 'deleted') {
    return { kind: 'readonly', file: left, title: `${rel} (target, deleted by the bead)` };
  }
  return { kind: 'diff', left, right: { rev: files.right, path: rel }, title: `${rel} (${files.merged ? 'before ↔ after the merge' : 'target ↔ merge result'})` };
}

/** A revision this provider will pass to git: a hex object id, optionally `^` (a merge commit's parent), or the empty tree. */
const REV = /^[0-9a-f]{7,64}\^?$/i;

/** A repo-relative path with no escape: the provider is addressed by a URI, which anything could build. */
const safePath = (p: string): boolean => p !== '' && !/^[/\\]/.test(p) && !/^[A-Za-z]:/.test(p) && !p.split(/[/\\]/).includes('..') && !p.includes('\0');

/**
 * The text of `path` at `rev`, or '' when it is not there (a file one side lacks reads as empty, so the diff still opens)
 * or the request is not one this will run. One `git show`; touches no ref, index or worktree.
 */
export async function readGitFile(run: GitRunner, repo: string, rev: string, rel: string): Promise<string> {
  if (!REV.test(rev) || !safePath(rel)) {
    return '';
  }
  const r = await run(repo, ['show', `${rev}:${rel.replace(/\\/g, '/')}`]);
  // The runner trims the end; both sides of a diff are read alike, so a restored final newline keeps them comparable.
  return r.code === 0 && r.stdout !== '' ? `${r.stdout}\n` : '';
}
