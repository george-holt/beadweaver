/**
 * The files a bead changes (bw-xjhp.6, docs/design/conventions.md "Decision screen"), built from git and never from the
 * agent's text. For a bead that has not landed: a trial merge of its branch with the integration ref
 * (`git merge-tree --write-tree`, which writes objects only and touches no branch, index or worktree), then the files
 * that differ between the target tip and that trial result. For a landed bead: its merged commit against its parent.
 *
 * Every git call goes through a `GitRunner`, so a test can prove which commands ran. Lives in dispatch, not views:
 * a view never spawns a process (bw-whek).
 */

import { GitRunner, landedRefName, readLandedRef } from './landedRef';

export type FileStatus = 'added' | 'modified' | 'deleted';

export interface ChangedFile {
  path: string;
  status: FileStatus;
  /** Lines added and removed; undefined for a file git reports as binary. */
  added?: number;
  removed?: number;
  binary: boolean;
  /** The trial merge conflicts in this file. */
  conflict: boolean;
}

export interface FilesChangedTotal {
  files: number;
  added: number;
  removed: number;
}

export type FilesChanged =
  /** No branch and no merged commit: nothing to list. */
  | { kind: 'none' }
  /** git older than 2.38 has no `merge-tree --write-tree`. */
  | { kind: 'old-git'; version: string }
  /** The files could not be read (a missing ref, git failing); `reason` is shown. */
  | { kind: 'unavailable'; reason: string }
  | {
      kind: 'files';
      files: ChangedFile[];
      total: FilesChangedTotal;
      /** The trial merge conflicts; the files that do (also marked on `files`, and listed here when git lists no diff for them). */
      conflicts: string[];
      /** The tree the trial merge produced (unmerged bead only): what verify's recorded tree is compared with. */
      tree?: string;
      /** This list is a landed bead's merge commit against its parent. */
      merged?: string;
      /**
       * The git objects a row's diff reads (bw-xjhp.7): `left` is the target tip (a landed bead: the merge commit's parent),
       * `right` the trial merge's tree (a landed bead: the merge commit), `bead` the bead branch's own tip, which a
       * conflicting file is compared with because there is no merged result.
       */
      left?: string;
      right?: string;
      bead?: string;
    };

/** The least git that has `merge-tree --write-tree`. */
export const MIN_GIT: readonly [number, number] = [2, 38];

/** `git version 2.51.0.windows.1` -> [2, 51]; undefined when the text is not a version. */
export function parseGitVersion(text: string): [number, number] | undefined {
  const m = /(\d+)\.(\d+)/.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

export function gitIsNewEnough(text: string): boolean {
  const v = parseGitVersion(text);
  return v !== undefined && (v[0] > MIN_GIT[0] || (v[0] === MIN_GIT[0] && v[1] >= MIN_GIT[1]));
}

const STATUS: Record<string, FileStatus> = { A: 'added', D: 'deleted', M: 'modified' };

/** `git diff --name-status -z --no-renames`: `X\0path\0` pairs. */
export function parseNameStatus(out: string): Array<{ status: FileStatus; path: string }> {
  const parts = out.split('\0');
  const rows: Array<{ status: FileStatus; path: string }> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const path = parts[i + 1];
    if (path !== '') {
      rows.push({ status: STATUS[parts[i][0]] ?? 'modified', path });
    }
  }
  return rows;
}

/** `git diff --numstat -z --no-renames`: `added\tremoved\tpath\0`; a binary file has `-` for both counts. */
export function parseNumstat(out: string): Map<string, { added?: number; removed?: number; binary: boolean }> {
  const map = new Map<string, { added?: number; removed?: number; binary: boolean }>();
  for (const entry of out.split('\0')) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(entry.replace(/^\n/, ''));
    if (m) {
      map.set(m[3], m[1] === '-' ? { binary: true } : { added: Number(m[1]), removed: Number(m[2]), binary: false });
    }
  }
  return map;
}

/** `git merge-tree --write-tree --name-only -z`: the tree, then the conflicted paths up to an empty entry (then messages). */
export function parseMergeTree(out: string): { tree: string; conflicts: string[] } {
  const parts = out.split('\0');
  const tree = parts[0].trim();
  const conflicts: string[] = [];
  for (let i = 1; i < parts.length && parts[i] !== ''; i++) {
    if (!conflicts.includes(parts[i])) {
      conflicts.push(parts[i]);
    }
  }
  return { tree, conflicts };
}

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

async function diffFiles(run: GitRunner, repo: string, from: string, to: string, conflicts: readonly string[]): Promise<FilesChanged> {
  const names = await run(repo, ['diff', '--name-status', '-z', '--no-renames', from, to, '--']);
  const counts = await run(repo, ['diff', '--numstat', '-z', '--no-renames', from, to, '--']);
  if (names.code !== 0 || counts.code !== 0) {
    return { kind: 'unavailable', reason: (names.code !== 0 ? names.stderr : counts.stderr) || 'git diff failed' };
  }
  const stat = parseNumstat(counts.stdout);
  const files: ChangedFile[] = parseNameStatus(names.stdout).map((r) => {
    const c = stat.get(r.path);
    return { path: r.path, status: r.status, binary: c?.binary ?? false, ...(c && !c.binary ? { added: c.added, removed: c.removed } : {}), conflict: conflicts.includes(r.path) };
  });
  const total = files.reduce((t, f) => ({ files: t.files + 1, added: t.added + (f.added ?? 0), removed: t.removed + (f.removed ?? 0) }), { files: 0, added: 0, removed: 0 });
  return { kind: 'files', files, total, conflicts: [...conflicts] };
}

export interface FilesChangedInput {
  /** The bead's branch (`git_branch` metadata); undefined with none. */
  branch?: string;
  /** The commit the merge queue recorded (`merged_commit`); wins over `branch`. */
  mergedCommit?: string;
  /** The integration ref's target branch name (`main`, `master`, the recorded target). */
  mainRef: string;
}

/**
 * The list for the Files changed section. One `git --version`, one `merge-tree`, two `diff`s; none moves a ref or touches
 * an index or worktree, so reading it starts no session and runs no checks.
 */
export async function filesChanged(run: GitRunner, repo: string, input: FilesChangedInput): Promise<FilesChanged> {
  try {
    if (input.mergedCommit) {
      const c = input.mergedCommit;
      if (!/^[0-9a-f]{7,64}$/i.test(c)) {
        return { kind: 'unavailable', reason: `the merged commit ${c} is not a commit id` };
      }
      const hasParent = (await run(repo, ['rev-parse', '--verify', '--quiet', `${c}^`])).code === 0;
      const r = await diffFiles(run, repo, hasParent ? `${c}^` : EMPTY_TREE, c, []);
      return r.kind === 'files' ? { ...r, merged: c, left: hasParent ? `${c}^` : EMPTY_TREE, right: c } : r;
    }
    if (!input.branch) {
      return { kind: 'none' };
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(input.branch)) {
      return { kind: 'unavailable', reason: `the branch name ${input.branch} is not one this page will pass to git` };
    }
    const version = (await run(repo, ['--version'])).stdout;
    if (!gitIsNewEnough(version)) {
      return { kind: 'old-git', version: version.replace(/^git version\s*/, '') || 'unknown' };
    }
    // The integration ref when the merge queue has made it; the local branch before that (a repo never merged into).
    const target = (await readLandedRef(run, repo, input.mainRef)) ?? (await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${input.mainRef}^{commit}`])).stdout;
    if (!target) {
      return { kind: 'unavailable', reason: `neither ${landedRefName(input.mainRef)} nor ${input.mainRef} exists here` };
    }
    const tip = await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${input.branch}^{commit}`]);
    if (tip.code !== 0 || tip.stdout === '') {
      return { kind: 'unavailable', reason: `the branch ${input.branch} does not exist here` };
    }
    const merge = await run(repo, ['merge-tree', '--write-tree', '--name-only', '-z', target, tip.stdout]);
    if (merge.code > 1 || merge.stdout === '') {
      return { kind: 'unavailable', reason: merge.stderr || `git merge-tree exited ${merge.code}` };
    }
    const { tree, conflicts } = parseMergeTree(merge.stdout);
    const r = await diffFiles(run, repo, target, tree, merge.code === 1 ? conflicts : []);
    return r.kind === 'files' ? { ...r, tree, left: target, right: tree, bead: tip.stdout } : r;
  } catch (err) {
    return { kind: 'unavailable', reason: err instanceof Error ? err.message : String(err) };
  }
}
