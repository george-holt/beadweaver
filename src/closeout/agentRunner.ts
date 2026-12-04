/**
 * The close-out headless agent runner (bw-msxj.6): one non-interactive `claude -p` call per request, on the model the
 * caller names, read-only, and kept off the user's own Claude config the way a dispatched session is
 * (isolation.ts: `--setting-sources project,local --settings <file>`). The executable is the user's installed
 * `claude` (claudeExecutable.ts), spawned with an argv array and no shell. Gatherers (gatherAgents.ts) and, later,
 * the reasoners (bw-msxj.7) depend only on `AgentRunner`, so tests stub it and never spawn. No `vscode` import.
 */

import { execFile } from 'child_process';
import { resolveClaudeExecutableAsync } from '../dispatch/claudeExecutable';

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
  /** What the run is for, in the Beadweaver-share-of-spend measure (scripts/metrics/efficiency.js); default `closeout`. */
  kind?: AgentKind;
}

export type AgentKind = 'closeout' | 'explain-cost';

/** The token counts `claude -p` reports for a run. */
export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/** What `claude -p` reported about the spend of a run: absent when it reported none. */
export interface AgentSpend {
  costUsd?: number;
  usage?: AgentUsage;
}

export type AgentResult = ({ ok: true; text: string } | { ok: false; error: string }) & AgentSpend;

/** One recorded run (bw-stxq.7): a JSON line of these is what the Beadweaver-share measure reads. */
export interface AgentRun extends AgentSpend {
  at: string;
  kind: AgentKind;
  label: string;
  model: string;
  ok: boolean;
}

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
  const r = out as { is_error?: unknown; result?: unknown; subtype?: unknown; total_cost_usd?: unknown; usage?: unknown };
  if (!r || typeof r !== 'object' || typeof r.result !== 'string') {
    return { ok: false, error: 'agent output had no result text' };
  }
  const spend = spendOf(r);
  if (r.is_error === true) {
    return { ok: false, error: `agent reported an error (${String(r.subtype ?? 'unknown')}): ${r.result}`, ...spend };
  }
  return { ok: true, text: r.result, ...spend };
}

/** The cost and token usage `claude -p --output-format json` reports (`total_cost_usd`, `usage`), each only when well-formed. */
function spendOf(r: { total_cost_usd?: unknown; usage?: unknown }): AgentSpend {
  const spend: AgentSpend = {};
  if (typeof r.total_cost_usd === 'number' && Number.isFinite(r.total_cost_usd) && r.total_cost_usd >= 0) {
    spend.costUsd = r.total_cost_usd;
  }
  if (r.usage && typeof r.usage === 'object') {
    const u = r.usage as Record<string, unknown>;
    const n = (k: string): number => (typeof u[k] === 'number' && Number.isFinite(u[k]) ? (u[k] as number) : 0);
    spend.usage = {
      inputTokens: n('input_tokens'),
      outputTokens: n('output_tokens'),
      cacheReadTokens: n('cache_read_input_tokens'),
      cacheCreationTokens: n('cache_creation_input_tokens'),
    };
  }
  return spend;
}

/** The run to record for a request and its result. */
export function recordOf(request: AgentRequest, result: AgentResult, at: string): AgentRun {
  return {
    at,
    kind: request.kind ?? 'closeout',
    label: request.label,
    model: request.model,
    ok: result.ok,
    ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
    ...(result.usage !== undefined ? { usage: result.usage } : {}),
  };
}

export interface CliRunnerOptions {
  /** Defaults to `resolveClaudeExecutableAsync()`. */
  executable?: string;
  isolationSettings?: string;
  timeoutMs?: number;
  /** Called once per run that spawned, with its cost and usage when claude reported them (bw-stxq.7). */
  record?: (run: AgentRun) => void;
  /** Replaces `execFile` and the clock; tests only. */
  exec?: (exe: string, args: string[], opts: object, cb: (err: Error | null, stdout: string) => void) => void;
  now?: () => string;
}

/** The real runner: spawns `claude -p` per request. */
export function cliAgentRunner(options: CliRunnerOptions = {}): AgentRunner {
  const exec = options.exec ?? ((exe, args, opts, cb) => void execFile(exe, args, { ...opts, windowsHide: true }, (err, stdout) => cb(err, stdout ?? '')));
  return {
    run: async (request) => {
      const exe = options.executable ?? (await resolveClaudeExecutableAsync()); // the PATH search is an async child (bw-qmry)
      return new Promise<AgentResult>((resolve) => {
        if (!exe) {
          resolve({ ok: false, error: `${request.label}: claude is not on PATH` });
          return;
        }
        exec(
          exe,
          agentArgs(request, options.isolationSettings),
          { cwd: request.cwd, timeout: options.timeoutMs ?? 10 * 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
          (err, stdout) => {
            const parsed = parseAgentOutput(stdout ?? '');
            const result: AgentResult =
              parsed.ok || !err ? (parsed.ok ? parsed : { ...parsed, error: `${request.label}: ${parsed.error}` }) : { ok: false, error: `${request.label}: ${err.message}` };
            try {
              options.record?.(recordOf(request, result, (options.now ?? (() => new Date().toISOString()))()));
            } catch {
              /* recording must never fail a run */
            }
            resolve(result);
          },
        );
      });
    },
  };
}
