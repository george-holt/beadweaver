/**
 * The agent that suggests what to run again after the code moved since a failed verify (bw-xbtm): `claude -p` in the
 * bead's worktree with the AI review's read-only tools, as the removal judge does. It only suggests: the user decides,
 * and an agent that errors, times out or answers unreadably leaves every earlier pass suggested (`planRerun`).
 */

import { REVIEW_TOOLS, spawnExec, type ReviewExec } from './aiReviewRun';
import type { RerunAdviceRequest, RerunAdvisor } from './rerunFailed';

const MAX_FILES = 300;

export function rerunPrompt(r: RerunAdviceRequest): string {
  const files = r.changed.slice(0, MAX_FILES);
  return [
    'bw-rerun-advisor',
    `Verification of bead ${r.beadId} failed, and the code has changed since. The failed commands run again anyway: ${r.failed.join('; ') || 'none'}.`,
    'These commands passed before the change. Decide which of them the change could now make fail, so they should run again.',
    'Use read-only tools only (git log, git diff, Read, Grep); change nothing.',
    '',
    'Passed commands:',
    ...r.passed,
    '',
    `Files changed since they passed (${r.changed.length}):`,
    ...files,
    ...(r.changed.length > files.length ? [`... (${r.changed.length - files.length} more)`] : []),
    '',
    'Reply with only a JSON object: {"rerun":["exact command", ...],"reason":"one or two plain sentences"}. When unsure about a command, include it.',
  ].join('\n');
}

/** The advice in the agent's text (`claude -p --output-format json` wraps it in `result`), or undefined when unreadable. */
export function parseAdvice(stdout: string): { rerun: string[]; reason: string } | undefined {
  let text = stdout;
  try {
    const outer = JSON.parse(stdout) as { result?: unknown };
    if (typeof outer.result === 'string') {
      text = outer.result;
    }
  } catch {
    // plain text: the answer itself
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  try {
    const v = JSON.parse(text.slice(start, end + 1)) as { rerun?: unknown; reason?: unknown };
    const reason = typeof v.reason === 'string' ? v.reason.trim() : '';
    return Array.isArray(v.rerun) && reason !== '' ? { rerun: v.rerun.filter((c): c is string => typeof c === 'string'), reason } : undefined;
  } catch {
    return undefined;
  }
}

export interface RerunAdvisorRun {
  /** Executable to start; default `claude`. */
  command?: string;
  args?: string[];
  timeoutMs?: number;
  exec?: ReviewExec;
}

export function worktreeRerunAdvisor(opts: RerunAdvisorRun = {}): RerunAdvisor {
  return async (req) => {
    const command = opts.command ?? 'claude';
    const args = [...(opts.args ?? []), '-p', '--output-format', 'json', '--allowedTools', ...REVIEW_TOOLS, '--disallowedTools', 'Edit', 'Write', 'NotebookEdit'];
    const shell = opts.command === undefined && process.platform === 'win32';
    const done = await (opts.exec ?? spawnExec)(command, args, { cwd: req.cwd, input: rerunPrompt(req), timeoutMs: opts.timeoutMs ?? 120_000, shell });
    if (done.code !== 0) {
      throw new Error(`${command} exited ${done.code}: ${done.stderr.trim().split(/\r?\n/)[0] ?? ''}`);
    }
    const advice = parseAdvice(done.stdout);
    if (!advice) {
      throw new Error('the agent did not answer with a JSON suggestion');
    }
    return advice;
  };
}
