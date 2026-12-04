/**
 * Async process helpers for the cockpit (bw-qmry): the extension host is one thread shared by every extension, so a
 * `spawnSync` / `execFileSync` freezes the whole window for as long as the child runs, and a git call that takes 40 ms
 * idle takes seconds under dispatch load. Cockpit code runs git (and other short commands) through these instead.
 * The guard test `noSyncProcess.test.ts` fails the build on a synchronous process call outside its short allow-list.
 * No `vscode` import.
 */

import { execFile } from 'child_process';

/** The default ceiling for a short command: a hung git must not hold a refresh forever. */
export const DEFAULT_TIMEOUT_MS = 30_000;

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Larger than node's default for `git show` of a big blob. */
  maxBuffer?: number;
}

/** The output of a command that exited 0; rejects on a non-zero exit, a spawn error or the timeout. Trimmed text. */
export function runText(command: string, args: string[], options: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { cwd: options.cwd, env: options.env ?? process.env, encoding: 'utf8', windowsHide: true, timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout.trim())),
    );
  });
}

/** The raw bytes of a command that exited 0, or undefined on any failure (a blob that is not there is an answer, not an error). */
export function runBuffer(command: string, args: string[], options: RunOptions = {}): Promise<Buffer | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd: options.cwd, env: options.env ?? process.env, encoding: 'buffer', windowsHide: true, timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxBuffer: options.maxBuffer ?? 1 << 28 },
      (err, stdout) => resolve(err ? undefined : stdout),
    );
  });
}

/** `git <args>` in `cwd` (as `-C`-less `cwd`), trimmed stdout; rejects on failure. */
export function gitText(cwd: string, args: string[], options: Omit<RunOptions, 'cwd'> = {}): Promise<string> {
  return runText('git', args, { ...options, cwd });
}
