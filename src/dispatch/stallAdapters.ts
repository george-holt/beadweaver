/** Real filesystem and bd adapters for StallMonitor (stall.ts). */

import * as fs from 'fs/promises';
import * as path from 'path';
import { Issue, IssueBackend } from '../backend/types';
import { LABEL_RUNNING } from './conventions';

/** Directories whose churn is not the agent's work (git bookkeeping, installed packages). */
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);
/** Bounds the walk of a huge worktree; the newest file is rarely deeper in the listing than this. */
const MAX_ENTRIES = 20_000;

export interface NewestMtimeOptions {
  /** Count directories' own mtimes too (a created or deleted file bumps its directory). Default true. */
  includeDirs?: boolean;
}

/** Newest modification time (ms) under `dir`, skipping `.git` and `node_modules`; undefined if `dir` is unreadable. */
export async function newestMtimeMs(dir: string, options: NewestMtimeOptions = {}): Promise<number | undefined> {
  const includeDirs = options.includeDirs ?? true;
  let newest: number | undefined;
  let seen = 0;
  const note = (ms: number) => {
    newest = newest === undefined ? ms : Math.max(newest, ms);
  };
  const walk = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) {
        return;
      }
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) {
          if (includeDirs) {
            await stat(full);
          }
          await walk(full);
        }
      } else {
        await stat(full);
      }
    }
  };
  const stat = async (p: string) => {
    try {
      note((await fs.stat(p)).mtimeMs);
    } catch {
      // vanished mid-walk
    }
  };
  try {
    await fs.access(dir);
  } catch {
    return undefined;
  }
  await walk(dir);
  return newest;
}

/** Newest change in the bead's `git_worktree_path`, or undefined when it has none or it is gone. */
export async function worktreeActivityMs(issue: Issue): Promise<number | undefined> {
  const p = issue.metadata?.git_worktree_path;
  return typeof p === 'string' && p.trim() !== '' ? newestMtimeMs(p) : undefined;
}

/** Open beads labelled `dispatch-running`, from the backend. */
export async function listRunning(backend: Pick<IssueBackend, 'list'>): Promise<Issue[]> {
  return (await backend.list()).filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_RUNNING));
}
