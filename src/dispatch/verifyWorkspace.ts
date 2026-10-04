/**
 * Real git/process adapter for verify's `VerifyWorkspace` port, and the trigger that runs verify
 * when a dispatched session ends (docs/design/conventions.md#verify). No `vscode` import.
 *
 * "Against the base" is the merge-base of the worktree's HEAD and `main`, compared with the
 * working tree, so committed work, uncommitted edits and untracked files all count and `main`
 * moving on does not show up as the session's change.
 */

import { execFile, spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Issue } from '../backend/types';
import { LABEL_RUNNING } from './conventions';
import { ChangedFile, VerifyBackend, verifyBead, VerifyResult, VerifyWorkspace } from './verify';

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BUFFER = 64 * 1024 * 1024;

export interface GitVerifyOptions {
  /** The branch the bead branch was cut from. Default `main`. */
  mainRef?: string;
  /** Per-command limit for `run`; a command over it is killed and fails. Default 10 minutes. */
  timeoutMs?: number;
}

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

function exec(file: string, args: string[], cwd: string, opts: { shell?: boolean } = {}): Promise<Exec> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, shell: opts.shell, maxBuffer: MAX_BUFFER, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout, stderr });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout, stderr });
      } else {
        reject(err); // not spawnable: a real failure, not a failing command
      }
    });
  });
}

async function git(cwd: string, args: string[]): Promise<string> {
  const r = await exec('git', args, cwd);
  if (r.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return r.stdout;
}

const STATUS: Record<string, ChangedFile['status']> = { A: 'added', M: 'modified', D: 'deleted', T: 'modified' };

/** Kills `pid` and everything it started: a shell's timeout must not leave `npm test` running in the worktree. */
function killTree(pid: number | undefined): void {
  if (pid === undefined) {
    return;
  }
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => {});
  } else {
    try {
      process.kill(-pid, 'SIGKILL'); // the command leads its own process group (detached)
    } catch {
      // already gone
    }
  }
}

function runCommand(command: string, cwd: string, timeoutMs: number): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32' });
    let output = '';
    let timedOut = false;
    const collect = (d: Buffer) => {
      if (output.length < MAX_BUFFER) {
        output += d.toString();
      }
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(
        timedOut
          ? { exitCode: -1, output: `${output}
command timed out after ${timeoutMs} ms and was killed` }
          : { exitCode: code ?? -1, output },
      );
    });
  });
}

/** @param worktree the bead's worktree (any directory of the repo works for the git side) */
export function gitVerifyWorkspace(worktree: string, options: GitVerifyOptions = {}): VerifyWorkspace {
  const mainRef = options.mainRef ?? 'main';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = async () => (await git(worktree, ['merge-base', 'HEAD', mainRef])).trim();
  const untracked = async () => (await git(worktree, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);

  return {
    async changedFiles() {
      const out = await git(worktree, ['diff', '--name-status', '--no-renames', '-z', await base()]);
      const parts = out.split('\0').filter(Boolean);
      const files: ChangedFile[] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) {
        files.push({ path: parts[i + 1], status: STATUS[parts[i][0]] ?? 'modified' });
      }
      for (const p of await untracked()) {
        files.push({ path: p, status: 'added' });
      }
      return files;
    },

    async addedLines() {
      const out = await git(worktree, ['-c', 'core.quotepath=off', 'diff', '-U0', '--no-renames', '--no-color', await base()]);
      const lines: { path: string; text: string }[] = [];
      let file: string | undefined;
      for (const l of out.split(/\r?\n/)) {
        if (l.startsWith('+++ ')) {
          file = l === '+++ /dev/null' ? undefined : l.slice(6); // "+++ b/<path>"
        } else if (l.startsWith('+') && file !== undefined) {
          lines.push({ path: file, text: l.slice(1) });
        }
      }
      for (const p of await untracked()) {
        let content: string;
        try {
          content = await fs.readFile(path.join(worktree, p), 'utf8');
        } catch {
          continue; // unreadable or vanished: nothing to scan
        }
        for (const text of content.split(/\r?\n/)) {
          if (text !== '') {
            lines.push({ path: p, text });
          }
        }
      }
      return lines;
    },

    run: (command) => runCommand(command, worktree, timeoutMs),
  };
}

/**
 * Run verify for a bead whose session just ended — but only while it is still `dispatch-running`:
 * a takeover (`dispatch-human`) or an already-verified bead is not the dispatcher's to relabel.
 * Returns undefined when it did nothing. Throws, leaving the labels untouched, when the bead
 * records no worktree (`git_worktree_path`) to verify in.
 */
export async function verifyFinishedSession(
  id: string,
  backend: VerifyBackend,
  workspaceFor: (issue: Issue) => VerifyWorkspace | undefined,
  commands: readonly string[],
): Promise<VerifyResult | undefined> {
  const issue = await backend.show(id);
  if (!(issue.labels ?? []).includes(LABEL_RUNNING)) {
    return undefined;
  }
  const ws = workspaceFor(issue);
  if (!ws) {
    throw new Error(`${id} records no git_worktree_path, so there is no worktree to verify in`);
  }
  return verifyBead(id, backend, ws, { commands });
}
