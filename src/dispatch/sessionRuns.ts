/**
 * What an agent ran in its own session (bw-dnek, docs/design/checks.md "The agent's runs"): the run records the kit's
 * wrapper writes (`check: "session"`, `source: "agent"`, `agent: true`, bw-mzwa), read for the screens. Every function here
 * is a reading: **nothing in this file feeds Build and tests or Re-check**. An agent's run says what happened in its
 * worktree, on a tree it chose, at a time it chose; it is shown to the user and never stands in for a check Beadweaver ran
 * (the epic's decision). No `vscode` import, so it is unit-tested without a host.
 */

import type { RunRecord } from './runRecord';
import { STALLED_RUN_MS } from './runRecord';

/** The heading every screen puts over the agent's runs. */
export const SESSION_GROUP_TITLE = 'Run by the agent, not evidence';

/** Whether a record is one the agent's session wrote (the kit wrapper), not one Beadweaver started. */
export const isAgentRun = (r: Pick<RunRecord, 'check' | 'source'> & { agent?: boolean }): boolean => r.agent === true || r.check === 'session' || r.source === 'agent';

/** The local time of day a run is shown at ("14:02"): the user reads times in their own zone. */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export type AgentRunState = 'running' | 'passed' | 'failed' | 'stopped';

export interface AgentRun {
  id: string;
  command: string;
  state: AgentRunState;
  /** Epoch ms the run started. */
  at: number;
  /** The command's own exit code, once it has ended. */
  exitCode?: number;
  durationMs?: number;
  logPath: string;
  /** "failed in 3s at 14:02", "running 12s since 14:02": state and time in words. */
  words: string;
}

/** One command, or the same command run again: a row with a count that expands to each run, newest last. */
export interface AgentRunFold {
  command: string;
  count: number;
  runs: AgentRun[];
  /** The newest run: what the row's own state is. */
  latest: AgentRun;
  /** "3 runs, last failed at 14:20" for a repeat; the run's own words for a single run. */
  words: string;
}

function duration(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** A command as a person compares it: a trailing `2>&1` only merges the streams, so it is the same command (bw-xyyk). */
export const normalizedCommand = (command: string): string => command.trim().replace(/\s+2>&1$/, '').trim();

/** A record still marked running past `STALLED_RUN_MS` is a wrapper that was killed, not live: shown as stopped responding. */
function agentRunOf(r: RunRecord, now: number): AgentRun {
  const at = Date.parse(r.startedAt);
  const dead = r.state === 'running' && now - at >= STALLED_RUN_MS;
  const state: AgentRunState = dead ? 'stopped' : r.state;
  const command = normalizedCommand(r.commands[0]?.command ?? '');
  const end = r.endedAt ? Date.parse(r.endedAt) : undefined;
  const durationMs = end !== undefined ? Math.max(0, end - at) : undefined;
  const exitCode = r.commands[0]?.exitCode;
  const words = dead
    ? `stopped responding (started ${clockTime(at)}, no end recorded)`
    : state === 'running'
      ? `running ${duration(now - at)} since ${clockTime(at)}`
      : `${state}${durationMs !== undefined ? ` in ${duration(durationMs)}` : ''} at ${clockTime(at)}`;
  return { id: r.id, command, state, at, ...(exitCode !== undefined ? { exitCode } : {}), ...(durationMs !== undefined ? { durationMs } : {}), logPath: r.log, words };
}

/** The agent's own runs for `bead`, oldest first. */
export function agentRunsOf(records: readonly RunRecord[], bead: string, now: number): AgentRun[] {
  return records
    .filter((r) => isAgentRun(r) && r.beads.includes(bead))
    .map((r) => agentRunOf(r, now))
    .sort((a, b) => a.at - b.at);
}

/**
 * What a repeated command's runs came to (bw-xyyk): "4 failed, then 10 passed" when every failure came before every pass (the
 * usual story of a fix), else the plain counts "3 passed, 2 failed". Runs still going or stopped are named after.
 */
export function foldCounts(runs: readonly AgentRun[]): string {
  const n = (s: AgentRunState): number => runs.filter((r) => r.state === s).length;
  const lastFailed = runs.map((r) => r.state).lastIndexOf('failed');
  const firstPassed = runs.findIndex((r) => r.state === 'passed');
  const then = n('failed') > 0 && n('passed') > 0 && lastFailed < firstPassed;
  const parts = then ? [`${n('failed')} failed, then ${n('passed')} passed`] : (['passed', 'failed'] as const).filter((s) => n(s) > 0).map((s) => `${n(s)} ${s}`);
  for (const s of ['running', 'stopped'] as const) {
    if (n(s) > 0) {
      parts.push(`${n(s)} ${s === 'stopped' ? 'stopped responding' : s}`);
    }
  }
  return parts.join(', ');
}

/** Runs of one command folded into one row; a command run once stays a plain row. Rows are ordered by their newest run. */
export function foldAgentRuns(runs: readonly AgentRun[]): AgentRunFold[] {
  const byCommand = new Map<string, AgentRun[]>();
  for (const r of runs) {
    byCommand.set(r.command, [...(byCommand.get(r.command) ?? []), r]);
  }
  return [...byCommand.entries()]
    .map(([command, rs]): AgentRunFold => {
      const sorted = [...rs].sort((a, b) => a.at - b.at);
      const latest = sorted[sorted.length - 1];
      const words = sorted.length === 1 ? latest.words : `${sorted.length} runs: ${foldCounts(sorted)}, last ${clockTime(latest.at)}`;
      return { command, count: sorted.length, runs: sorted, latest, words };
    })
    .sort((a, b) => a.latest.at - b.latest.at);
}

/** How many of the agent's runs are going right now, by bead: what the card word says ("2 runs in progress"), background runs included. */
export function agentRunsInProgress(records: readonly RunRecord[], now: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records) {
    if (!isAgentRun(r) || r.state !== 'running' || now - Date.parse(r.startedAt) >= STALLED_RUN_MS) {
      continue;
    }
    for (const bead of r.beads) {
      out.set(bead, (out.get(bead) ?? 0) + 1);
    }
  }
  return out;
}

/** The one line the Merge screen shows over the collapsed list: "5 runs: 3 passed, 2 failed". */
export function agentRunsSummary(runs: readonly AgentRun[]): string {
  if (runs.length === 0) {
    return 'The agent ran no checks in its session';
  }
  const n = (s: AgentRunState): number => runs.filter((r) => r.state === s).length;
  const parts = (['passed', 'failed', 'running', 'stopped'] as const).filter((s) => n(s) > 0).map((s) => `${n(s)} ${s}`);
  return `${runs.length} run${runs.length === 1 ? '' : 's'}: ${parts.join(', ')}`;
}

export type SessionSaw = { kind: 'passed'; at: number; words: string } | { kind: 'failed'; at: number; words: string } | { kind: 'never'; words: string };

const PASS_LINE = /^\s*(?:✔|✓|√|ok\b)|\bPASSED\b/;
const FAIL_LINE = /^\s*(?:✖|✕|×|not ok\b|\d+\) )|\bFAILED\b/;

/** What a log says about one test: the last line that names it with a pass or fail mark; undefined when it names it with neither. */
export function testOutcomeInLog(log: string, test: string): 'passed' | 'failed' | undefined {
  const names = [test, ...[' > ', ' › ', '::'].map((sep) => test.split(sep).pop() ?? test)].filter((n, i, all) => n.trim() !== '' && all.indexOf(n) === i);
  let outcome: 'passed' | 'failed' | undefined;
  for (const line of log.split('\n')) {
    if (!names.some((n) => line.includes(n))) {
      continue;
    }
    if (FAIL_LINE.test(line)) {
      outcome = 'failed';
    } else if (PASS_LINE.test(line)) {
      outcome = 'passed';
    }
  }
  return outcome;
}

/**
 * What the agent's session saw of a test that failed in one of Beadweaver's runs, for `bead`: the newest of the agent's
 * runs whose log names the test with a pass or fail mark decides ("passed in the session at 14:02", "failed in the
 * session too"); a test none of them names was never run in the session. `readLog` returns a run's log text (undefined: unreadable).
 */
export function whatSessionSaw(test: string, runs: readonly AgentRun[], readLog: (logPath: string) => string | undefined): SessionSaw {
  for (const run of [...runs].sort((a, b) => b.at - a.at)) {
    const log = readLog(run.logPath);
    const outcome = log === undefined ? undefined : testOutcomeInLog(log, test);
    if (outcome === 'passed') {
      return { kind: 'passed', at: run.at, words: `passed in the session at ${clockTime(run.at)}` };
    }
    if (outcome === 'failed') {
      return { kind: 'failed', at: run.at, words: 'failed in the session too' };
    }
  }
  return { kind: 'never', words: 'never run in the session' };
}
