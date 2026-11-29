/**
 * The removal judge (bw-xrxu): a test removed from a file that stays, which no tests_touched entry matches by name or path,
 * is handed to an independent, read-only model rather than failed on a naming technicality. It passes only when the model
 * finds the removal legitimate -- the rule the test encoded is contradicted by an acceptance criterion, or a replacement test
 * covers it -- and says so with a citation. A judge that is absent, errors, times out or answers unreadably fails the removal
 * exactly as before: a missing judge is never a pass. Skip/.only markers and deleted test files are never sent here.
 *
 * The runner starts `claude -p` in the bead's worktree with the same read-only tools as the AI review (aiReviewRun.ts); the
 * prompt goes on stdin and `exec` is the test seam. Node-only: the webview bundle reaches `RemovalVerdict`'s shape through
 * verify.ts's types, not this file.
 */

import { REVIEW_TOOLS, spawnExec, type ReviewExec } from './aiReviewRun';

/** What the judge is shown for one removed test. */
export interface RemovalRequest {
  beadId: string;
  /** The bead's worktree (`git_worktree_path`), where a runner reads the branch; absent when the bead records none. */
  cwd?: string;
  /** The test file the test was removed from, and the removed test's name. */
  path: string;
  name: string;
  /** The lines removed from that file (the removed test's code is among them). */
  removedLines: string[];
  /** The lines added to that file (a replacement test would be among them). */
  addedLines: string[];
  /** The bead's acceptance criteria, as written. */
  criteria: string;
  /** The handoff's summary, and its tests_touched reasons (which did not match this test). */
  summary: string;
  touched: { test: string; reason: string }[];
}

/** The judge's answer. `legitimate: true` needs a non-empty `citation`; the parser enforces it. */
export interface RemovalVerdict {
  legitimate: boolean;
  /** One line: why. */
  reason: string;
  /** What the verdict rests on: a criterion number and its words, or the replacement test's file and name. */
  citation: string;
}

export type RemovalJudge = (req: RemovalRequest) => Promise<RemovalVerdict>;

const MAX_LINES = 400;

const clip = (lines: string[]): string => {
  const shown = lines.slice(0, MAX_LINES).join('\n');
  return lines.length > MAX_LINES ? `${shown}\n... (${lines.length - MAX_LINES} more lines)` : shown;
};

export function removalPrompt(r: RemovalRequest): string {
  return [
    'bw-removal-judge',
    `Bead ${r.beadId} removed the test "${r.name}" from ${r.path}. No tests_touched entry in its handoff names that test or file, so verification cannot tell whether the removal was intended.`,
    'Decide, as an independent read-only reviewer, whether the removal is legitimate. It is legitimate only when (a) an acceptance criterion of the bead requires or contradicts the rule the test encoded, or (b) a replacement test in the diff still covers the rule. A test that merely got in the way, or a rule nothing replaces or contradicts, is not legitimate.',
    'Use read-only tools only (git diff main...HEAD, Read, Grep); change nothing. Your answer must cite what you relied on.',
    '',
    'Acceptance criteria:',
    r.criteria,
    '',
    `Handoff summary: ${r.summary}`,
    `Handoff tests_touched (none matched this test): ${JSON.stringify(r.touched)}`,
    '',
    `Lines removed from ${r.path}:`,
    clip(r.removedLines),
    '',
    `Lines added to ${r.path}:`,
    clip(r.addedLines),
    '',
    'Reply with only a JSON object: {"legitimate":true|false,"reason":"one line","citation":"criterion N: its words, or the replacement test (file: name)"}.',
    'When unsure, answer legitimate:false.',
  ].join('\n');
}

/** The verdict in a judge's text (`claude -p --output-format json` wraps it in `result`), or undefined when unreadable. */
export function parseVerdict(stdout: string): RemovalVerdict | undefined {
  let text = stdout;
  try {
    const outer = JSON.parse(stdout) as { result?: unknown };
    if (typeof outer.result === 'string') {
      text = outer.result;
    }
  } catch {
    // plain text: the verdict itself
  }
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    for (let end = text.lastIndexOf('}'); end > start; end = text.lastIndexOf('}', end - 1)) {
      let v: { legitimate?: unknown; reason?: unknown; citation?: unknown };
      try {
        v = JSON.parse(text.slice(start, end + 1));
      } catch {
        continue;
      }
      if (typeof v.legitimate !== 'boolean') {
        break;
      }
      const reason = typeof v.reason === 'string' ? v.reason.trim().split(/\r?\n/)[0] : '';
      const citation = typeof v.citation === 'string' ? v.citation.trim() : '';
      // A pass with no reason or no citation is not a verdict anyone can check: it fails.
      if (v.legitimate && (reason === '' || citation === '')) {
        return { legitimate: false, reason: 'the judge called the removal legitimate without a reason and citation', citation: '' };
      }
      return { legitimate: v.legitimate, reason, citation };
    }
  }
  return undefined;
}

export interface RemovalJudgeRun {
  /** Executable to start; default `claude`. */
  command?: string;
  args?: string[];
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  exec?: ReviewExec;
}

const DEFAULT_TIMEOUT_MS = 300_000;

/** The judge for a bead in its own worktree (`git_worktree_path`). Rejects when it cannot run: the caller fails the removal. */
export function worktreeRemovalJudge(opts: RemovalJudgeRun = {}): RemovalJudge {
  return async (req) => {
    const cwd = req.cwd;
    if (!cwd) {
      throw new Error('no worktree to judge in');
    }
    const command = opts.command ?? 'claude';
    const args = [...(opts.args ?? []), '-p', '--output-format', 'json', '--allowedTools', ...REVIEW_TOOLS, '--disallowedTools', 'Edit', 'Write', 'NotebookEdit'];
    const shell = opts.command === undefined && process.platform === 'win32';
    const done = await (opts.exec ?? spawnExec)(command, args, { cwd, input: removalPrompt(req), env: opts.env, timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, shell });
    if (done.code !== 0) {
      throw new Error(`${command} exited ${done.code}: ${done.stderr.trim().split(/\r?\n/)[0] ?? ''}`);
    }
    const verdict = parseVerdict(done.stdout);
    if (!verdict) {
      throw new Error('the judge did not answer with a JSON verdict');
    }
    return verdict;
  };
}
