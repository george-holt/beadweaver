/**
 * The AI review runner (bw-uvke.10): starts `claude -p` in the bead's worktree with read-only tools. Split from
 * aiReview.ts, which the webview bundle reaches and which therefore cannot import node modules.
 *
 * `exec` is the seam: the default starts the process; a unit test (which may not start processes) hands in one that
 * answers from `scripts/demo/fake-claude.js`.
 */

import { spawn } from 'node:child_process';
import { parseReviewOutput, reviewPrompt, type AiReviewRecord, type Severity } from './aiReview';

export const REVIEW_TOOLS = ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)'];

/**
 * The argv of a read-only `claude -p` with its prompt on stdin. Each tool list is one comma-separated value: claude exits 1
 * when several values follow --allowedTools and it was given no prompt argument (bw-tfde). A shell (cmd.exe) gets the
 * value quoted, or it splits `Bash(git diff:*)` at the space.
 */
export function readOnlyClaudeArgs(before: string[], shell: boolean): string[] {
  const list = (tools: string[]): string => (shell ? `"${tools.join(',')}"` : tools.join(','));
  return [...before, '-p', '--output-format', 'json', '--allowedTools', list(REVIEW_TOOLS), '--disallowedTools', list(['Edit', 'Write', 'NotebookEdit'])];
}

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type ReviewExec = (command: string, args: string[], opts: { cwd: string; input: string; env?: NodeJS.ProcessEnv; timeoutMs: number; shell: boolean }) => Promise<ExecResult>;

const DEFAULT_TIMEOUT_MS = 600_000;

export const spawnExec: ReviewExec = (command, args, opts) =>
  new Promise<ExecResult>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(command, args, { cwd: opts.cwd, windowsHide: true, shell: opts.shell, ...(opts.env ? { env: opts.env } : {}) });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the review timed out after ${opts.timeoutMs} ms`));
    }, opts.timeoutMs);
    child.stdout?.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    // The prompt goes on stdin so nothing needs quoting.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(opts.input);
  });

export interface AiReviewRun {
  /** Executable to start; default `claude`. */
  command?: string;
  /** Arguments before the review's own. */
  args?: string[];
  cwd: string;
  effort: string;
  holdAt: Severity;
  timeoutMs?: number;
  /** Environment for the child; default is this process's. */
  env?: NodeJS.ProcessEnv;
  exec?: ReviewExec;
  now?: () => Date;
}

/** Runs the review and returns its record; never throws. */
export async function runAiReview(run: AiReviewRun): Promise<AiReviewRecord> {
  const base = { effort: run.effort, holdAt: run.holdAt };
  const at = (): string => (run.now?.() ?? new Date()).toISOString();
  const fail = (error: string): AiReviewRecord => ({ ...base, findings: [], cost: 0, at: at(), error });
  const command = run.command ?? 'claude';
  try {
    // `claude` is a .cmd shim on Windows, which only a shell starts.
    const shell = run.command === undefined && process.platform === 'win32';
    const args = readOnlyClaudeArgs(run.args ?? [], shell);
    const done = await (run.exec ?? spawnExec)(command, args, { cwd: run.cwd, input: reviewPrompt(run.effort), env: run.env, timeoutMs: run.timeoutMs ?? DEFAULT_TIMEOUT_MS, shell });
    if (done.code !== 0) {
      return fail(`${command} exited ${done.code}: ${done.stderr.trim().split(/\r?\n/)[0] ?? ''}`);
    }
    const parsed = parseReviewOutput(done.stdout);
    return 'error' in parsed ? fail(parsed.error) : { ...base, ...parsed, at: at() };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** The reviewer the gate uses: reviews a bead in its own worktree (`git_worktree_path`); `command` defaults to `claude`. */
export function worktreeReviewer(opts: Pick<AiReviewRun, 'command' | 'args' | 'timeoutMs' | 'env' | 'exec'> = {}) {
  return (bead: { metadata?: Record<string, unknown> }, plan: { effort: string; holdAt: Severity }): Promise<AiReviewRecord> => {
    const cwd = bead.metadata?.git_worktree_path;
    if (typeof cwd !== 'string' || cwd === '') {
      return Promise.resolve({ ...plan, findings: [], cost: 0, at: new Date().toISOString(), error: 'the bead records no git_worktree_path to review in' });
    }
    return runAiReview({ ...opts, cwd, effort: plan.effort, holdAt: plan.holdAt });
  };
}
