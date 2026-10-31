/**
 * Files as they are on `main` (bw-axzc.2): a merged bead's demo media and spec pages live on the main ref, not in
 * whatever branch the main checkout's working tree happens to have checked out. This reads them with `git show` /
 * `git ls-tree` against the ref, so switching the main checkout's branch changes nothing. A path that has to be
 * revealed or copied as a file is written to a temp copy first (`materialize`), removed by `dispose`.
 * No `vscode` import.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export type MainKind = 'file' | 'folder';

export interface MainFiles {
  /** Where temp copies go (created on first use); a webview that shows them needs it among its local resource roots. */
  readonly tempRoot: string;
  /** What `rel` (repo-relative) is on main, or undefined when it is not there or not a safe relative path. */
  kind(rel: string): MainKind | undefined;
  /** A file's text on main; undefined when it is not a file there. */
  read(rel: string): string | undefined;
  /** Every file under the folder `rel` on main, relative to it, forward-slashed and sorted; [] when there is none. */
  files(rel: string): string[];
  /** A readable copy of the file or folder on main, under `tempRoot`; undefined when it is not on main. */
  materialize(rel: string): string | undefined;
  /** Removes the temp copies. */
  dispose(): void;
}

/** `rel` as a normalised, forward-slashed repo-relative path, or undefined for an empty, absolute or escaping one. */
export function safeRel(rel: string): string | undefined {
  const p = rel.replace(/\\/g, '/').replace(/\/+$/, '');
  if (p === '' || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').some((s) => s === '..' || s === '.' || s === '')) {
    return undefined;
  }
  return p;
}

export interface GitMainFilesOptions {
  /** The ref to read; default `main`, else `master` when only that exists. */
  ref?: string;
  /** Overrides the temp folder (tests). */
  tempRoot?: string;
}

/** A `MainFiles` over `git` run in `repo`. */
export function gitMainFiles(repo: string, options: GitMainFilesOptions = {}): MainFiles {
  const tempRoot = options.tempRoot ?? path.join(os.tmpdir(), `beadweaver-main-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  const git = (args: string[]): Buffer | undefined => {
    const r = spawnSync('git', args, { cwd: repo, maxBuffer: 1 << 28, windowsHide: true });
    return r.status === 0 && !r.error ? r.stdout : undefined;
  };
  let ref = options.ref;
  const refName = (): string => {
    ref ??= git(['rev-parse', '--verify', '--quiet', 'refs/heads/main']) ? 'main' : git(['rev-parse', '--verify', '--quiet', 'refs/heads/master']) ? 'master' : 'main';
    return ref;
  };
  const kind = (rel: string): MainKind | undefined => {
    const p = safeRel(rel);
    const type = p && git(['cat-file', '-t', `${refName()}:${p}`])?.toString('utf8').trim();
    return type === 'blob' ? 'file' : type === 'tree' ? 'folder' : undefined;
  };
  const files = (rel: string): string[] => {
    const p = safeRel(rel);
    if (!p || kind(p) !== 'folder') {
      return [];
    }
    const out = git(['ls-tree', '-r', '-z', '--name-only', `${refName()}:${p}`]);
    return (out ?? Buffer.alloc(0))
      .toString('utf8')
      .split('\0')
      .filter((s) => s !== '')
      .sort();
  };
  const copyFile = (rel: string, dest: string): boolean => {
    const blob = git(['show', `${refName()}:${rel}`]);
    if (!blob) {
      return false;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, blob);
    return true;
  };
  return {
    tempRoot,
    kind,
    read: (rel) => {
      const p = safeRel(rel);
      return p && kind(p) === 'file' ? git(['show', `${refName()}:${p}`])?.toString('utf8') : undefined;
    },
    files,
    materialize: (rel) => {
      const p = safeRel(rel);
      const k = p ? kind(p) : undefined;
      if (!p || !k) {
        return undefined;
      }
      const dest = path.join(tempRoot, ...p.split('/'));
      if (k === 'file') {
        return copyFile(p, dest) ? dest : undefined;
      }
      fs.mkdirSync(dest, { recursive: true });
      for (const f of files(p)) {
        copyFile(`${p}/${f}`, path.join(dest, ...f.split('/')));
      }
      return dest;
    },
    dispose: () => fs.rmSync(tempRoot, { recursive: true, force: true }),
  };
}
