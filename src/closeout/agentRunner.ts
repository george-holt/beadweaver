/**
 * The close-out headless agent runner (bw-msxj.6): one non-interactive `claude -p` call per request, on the model the
 * caller names, read-only, and kept off the user's own Claude config the way a dispatched session is
 * (isolation.ts: `--setting-sources project,local --settings <file>`). The executable is the user's installed
 * `claude` (claudeExecutable.ts), spawned with an argv array and no shell. Gatherers (gatherAgents.ts) and, later,
 * the reasoners (bw-msxj.7) depend only on `AgentRunner`, so tests stub it and never spawn. No `vscode` import.
 */

import { execFile } from 'child_process';
import { resolveClaudeExecutable } from '../dispatch/claudeExecutable';

/** The model ids the close-out agents run on (docs/design/closeout.md: Sonnet gathers, Opus reasons). */
export const GATHER_MODEL = 'claude-sonnet-5-5';
export const REASON_MODEL = 'claude-opus-5-5';

export interface AgentRequest {
  model: string;
  prompt: string;
  /** The checkout the agent reads (main, for merged children). */
  cwd: string;
  /** Short label for logs and errors, e.g. `gather AC2`. */
  label: string;
}

export type AgentResult = { ok: true; text: string } | { ok: false; error: string };

/** Runs one agent to completion. Never rejects: a failure is an `{ ok: false }` result. */
export interface AgentRunner {
  run(request: AgentRequest): Promise<AgentResult>;
}

/** Read-only: the agent may look at the checkout and the bead store, never change either. */
export const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(bd show:*)', 'Bash(bd list:*)'];

/** The argv after the executable for one request; `isolationSettings` is the generated settings file (isolation.ts). */
export function agentArgs(request: AgentRequest, isolationSettings?: string): string[] {
  return [
    '-p',
    request.prompt,
    '--model',
    request.model,
    '--output-format',
    'json',
    '--permission-mode',
    'default',
    '--allowedTools',
    ...READ_ONLY_TOOLS,
    // Non-variadic, so it also ends the variadic --allowedTools list.
    '--setting-sources',
    'project,local',
    ...(isolationSettings !== undefined ? ['--settings', isolationSettings] : []),
  ];
}

/** The final text of `--output-format json` stdout (`{type:'result', is_error, result}`), or why there is none. */
export function parseAgentOutput(stdout: string): AgentResult {
  let out: unknown;
  try {
    out = JSON.parse(stdout);
  } catch {
    return { ok: false, error: 'agent output was not JSON' };
  }
  const r = out as { is_error?: unknown; result?: unknown; subtype?: unknown };
  if (!r || typeof r !== 'object' || typeof r.result !== 'string') {
    return { ok: false, error: 'agent output had no result text' };
  }
  if (r.is_error === true) {
    return { ok: false, error: `agent reported an error (${String(r.subtype ?? 'unknown')}): ${r.result}` };
  }
  return { ok: true, text: r.result };
}

export interface CliRunnerOptions {
  /** Defaults to `resolveClaudeExecutable()`. */
  executable?: string;
  isolationSettings?: string;
  timeoutMs?: number;
}

/** The real runner: spawns `claude -p` per request. */
export function cliAgentRunner(options: CliRunnerOptions = {}): AgentRunner {
  return {
    run: (request) =>
      new Promise<AgentResult>((resolve) => {
        const exe = options.executable ?? resolveClaudeExecutable();
        if (!exe) {
          resolve({ ok: false, error: `${request.label}: claude is not on PATH` });
          return;
        }
        execFile(
          exe,
          agentArgs(request, options.isolationSettings),
          { cwd: request.cwd, timeout: options.timeoutMs ?? 10 * 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
          (err, stdout) => {
            const parsed = parseAgentOutput(stdout ?? '');
            if (parsed.ok || !err) {
              resolve(parsed.ok ? parsed : { ok: false, error: `${request.label}: ${parsed.error}` });
            } else {
              resolve({ ok: false, error: `${request.label}: ${err.message}` });
            }
          },
        );
      }),
  };
}
