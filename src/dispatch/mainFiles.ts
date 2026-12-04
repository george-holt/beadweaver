/**
 * Files as they are on `main` (bw-axzc.2): a merged bead's demo media and spec pages live on the main ref, not in
 * whatever branch the main checkout's working tree happens to have checked out. This reads them with `git ls-tree` /
 * `git show` against the ref, so switching the main checkout's branch changes nothing. A path that has to be
 * revealed or copied as a file is written to a temp copy first (`materialize`), removed by `dispose`.
 *
 * Every git call is an async child process (bw-qmry): the extension host is one thread, and a synchronous git under
 * dispatch load froze the window. What a screen asks synchronously while it draws -- is this path a file or a folder,
 * what is in this folder -- is answered from a listing of main's tree that `ready()` reads first, one `git ls-tree`;
 * blobs (`read`, `materialize`) are async. No `vscode` import.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runBuffer } from '../backend/gitAsync';
import { resolveMainRefAsync } from './mainBranch';

export type MainKind = 'file' | 'folder';

export interface MainFiles {
  /** Where temp copies go (created on first use); a webview that shows them needs it among its local resource roots. */
  readonly tempRoot: string;
  /** Reads main's tree listing (one async git call); `kind` and `files` answer from the latest one, so a screen awaits this before it draws. */
  ready(): Promise<void>;
  /** What `rel` (repo-relative) is on main, or undefined when it is not there or not a safe relative path. From the listing `ready()` read. */
  kind(rel: string): MainKind | undefined;
  /** A file's text on main; undefined when it is not a file there. */
  read(rel: string): Promise<string | undefined>;
  /** Every file under the folder `rel` on main, relative to it, forward-slashed and sorted; [] when there is none. From the listing. */
  files(rel: string): string[];
  /** A readable copy of the file or folder on main, under `tempRoot`; undefined when it is not on main. */
  materialize(rel: string): Promise<string | undefined>;
  /** The temp copy `materialize` already made of `rel` at main's current content, or undefined: the answer a synchronous draw can use. */
  materialized(rel: string): string | undefined;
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
  /** The ref to read; default the repo's main branch (mainBranch.ts). */
  ref?: string;
  /** Overrides the temp folder (tests). */
  tempRoot?: string;
  /** Replaces the git call (tests: a slow fake that proves the host keeps answering while it runs). */
  git?: (args: string[]) => Promise<Buffer | undefined>;
}

/** One entry of main's tree: its type, and for a blob its sha (what a temp copy is checked against). */
interface TreeEntry {
  kind: MainKind;
  sha: string;
}

/** `git ls-tree -r -t -z` output: `<mode> <type> <sha>\t<path>\0` per entry; a submodule (`commit`) is neither a file nor a folder here. */
function parseTree(out: Buffer): Map<string, TreeEntry> {
  const tree = new Map<string, TreeEntry>();
  for (const record of out.toString('utf8').split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) {
      continue;
    }
    const [, type, sha] = record.slice(0, tab).split(' ');
    const kind = type === 'blob' ? 'file' : type === 'tree' ? 'folder' : undefined;
    if (kind) {
      tree.set(record.slice(tab + 1), { kind, sha });
    }
  }
  return tree;
}

/** A `MainFiles` over `git` run in `repo`. */
export function gitMainFiles(repo: string, options: GitMainFilesOptions = {}): MainFiles {
  const tempRoot = options.tempRoot ?? path.join(os.tmpdir(), `beadweaver-main-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  const git = options.git ?? ((args: string[]): Promise<Buffer | undefined> => runBuffer('git', args, { cwd: repo }));
  let ref = options.ref;
  const refName = async (): Promise<string> => (ref ??= await resolveMainRefAsync(repo));
  let tree = new Map<string, TreeEntry>();
  let loading: Promise<void> | undefined;
  /** Temp copies made, by path, with the blob sha they hold (a folder: the sha of nothing, always re-checked file by file). */
  const copies = new Map<string, { dest: string; sha: string }>();

  const load = async (): Promise<void> => {
    const out = await git(['ls-tree', '-r', '-t', '-z', await refName()]);
    tree = out ? parseTree(out) : new Map();
  };
  const ready = (): Promise<void> => {
    loading ??= load().finally(() => {
      loading = undefined; // a concurrent caller shares this read; the next one starts a new read
    });
    return loading;
  };
  const kind = (rel: string): MainKind | undefined => {
    const p = safeRel(rel);
    return p === undefined ? undefined : tree.get(p)?.kind;
  };
  const files = (rel: string): string[] => {
    const p = safeRel(rel);
    if (!p || kind(p) !== 'folder') {
      return [];
    }
    const prefix = `${p}/`;
    return [...tree.entries()]
      .filter(([f, e]) => e.kind === 'file' && f.startsWith(prefix))
      .map(([f]) => f.slice(prefix.length))
      .sort();
  };
  const blob = async (rel: string): Promise<Buffer | undefined> => git(['show', `${await refName()}:${rel}`]);
  const copyFile = async (rel: string, dest: string): Promise<boolean> => {
    const entry = tree.get(rel);
    const data = await blob(rel);
    if (!data || !entry) {
      return false;
    }
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, data);
    copies.set(rel, { dest, sha: entry.sha });
    return true;
  };
  return {
    tempRoot,
    ready,
    kind,
    read: async (rel) => {
      const p = safeRel(rel);
      return p && kind(p) === 'file' ? (await blob(p))?.toString('utf8') : undefined;
    },
    files,
    materialize: async (rel) => {
      const p = safeRel(rel);
      const k = p ? kind(p) : undefined;
      if (!p || !k) {
        return undefined;
      }
      const dest = path.join(tempRoot, ...p.split('/'));
      if (k === 'file') {
        return (await copyFile(p, dest)) ? dest : undefined;
      }
      await fs.promises.mkdir(dest, { recursive: true });
      for (const f of files(p)) {
        await copyFile(`${p}/${f}`, path.join(dest, ...f.split('/')));
      }
      copies.set(p, { dest, sha: '' });
      return dest;
    },
    materialized: (rel) => {
      const p = safeRel(rel);
      const copy = p ? copies.get(p) : undefined;
      const entry = p ? tree.get(p) : undefined;
      if (!p || !copy || !entry) {
        return undefined;
      }
      // A file's copy counts while it holds main's current blob; a folder's while each file of it does.
      return entry.kind === 'file' ? (copy.sha === entry.sha ? copy.dest : undefined) : files(p).every((f) => copies.get(`${p}/${f}`)?.sha === tree.get(`${p}/${f}`)?.sha) ? copy.dest : undefined;
    },
    dispose: () => {
      copies.clear();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    },
  };
}
