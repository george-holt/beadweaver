/**
 * Re-running only what failed after a failed verify (bw-xbtm, docs/design/conventions.md "Re-running only what failed"):
 * which gate commands of the last verify passed and may be reused, which failed, and, when the code has moved since,
 * what an agent suggests running again. The user decides; verify.ts runs the choice. Pure but for the workspace and the
 * advisor passed in (verify.ts imports the types, so no Node import here).
 */

import type { CheckResult, VerifyWorkspace } from './verify';

/** A command that passed in an earlier verify: where and on what code, and its log. */
export interface EarlierPass {
  command: string;
  at: string;
  /** The merged tree it really ran on; absent when that verify could not name one. */
  tree?: string;
  logPath?: string;
}

export interface PriorFailure {
  passes: EarlierPass[];
  /** The commands that failed, each with the failing test names its runner logged (empty when it logged none). */
  failed: { command: string; failingTests: string[] }[];
  /** The merged tree the failed verify ran on. */
  tree?: string;
}

export interface RerunAdviceRequest {
  beadId: string;
  /** The bead's worktree, where the advisor reads the code. */
  cwd: string;
  passed: string[];
  failed: string[];
  /** Files that differ between the code the passes ran on and the code about to be checked. */
  changed: string[];
}

/** Which of the passed commands to run again, and why. */
export type RerunAdvisor = (req: RerunAdviceRequest) => Promise<{ rerun: string[]; reason: string }>;

/** What the user is shown before the re-run starts. */
export interface RerunPlan {
  passes: (EarlierPass & { runAgain: boolean })[];
  failed: string[];
  /** The failing tests a runner that accepts a test list can be narrowed to. */
  failingTests: string[];
  /** The code (branch or target) is not the code the earlier passes ran on, or that could not be established. */
  moved: boolean;
  reason: string;
}

/** What the user decided: the earlier passes to run again, and whether a failed command runs only its failed tests. */
export interface RerunChoice {
  runAgain: readonly string[];
  onlyFailedTests: boolean;
}

/** The choice as verify runs it (`VerifyOptions.rerun`): a command in neither map runs in full. */
export interface RerunSpec {
  reuse: Record<string, EarlierPass>;
  onlyTests: Record<string, string[]>;
}

/** The last verify's commands, from the `verify` metadata value; undefined unless it failed and ran at least one command. */
export function priorFailureOf(raw: unknown): PriorFailure | undefined {
  let v: { passed?: unknown; at?: unknown; testedTree?: unknown; logPath?: unknown; checks?: unknown } | null | undefined;
  try {
    v = typeof raw === 'string' ? JSON.parse(raw) : (raw as typeof v);
  } catch {
    return undefined;
  }
  if (!v || v.passed !== false || !Array.isArray(v.checks)) {
    return undefined;
  }
  const rerun = (v.checks as CheckResult[]).find((c) => c.name === 'rerun');
  if (!rerun?.runs || rerun.runs.length === 0) {
    return undefined;
  }
  const tree = typeof v.testedTree === 'string' ? v.testedTree : undefined;
  const at = typeof v.at === 'string' ? v.at : '';
  const logPath = rerun.logPath ?? (typeof v.logPath === 'string' ? v.logPath : undefined);
  const passes: EarlierPass[] = rerun.runs
    .filter((r) => r.exitCode === 0 && !r.narrowed)
    .map((r) => r.reusedFrom ?? { command: r.command, at, ...(tree ? { tree } : {}), ...(logPath ? { logPath } : {}) });
  const failed = rerun.runs.filter((r) => r.exitCode !== 0).map((r) => ({ command: r.command, failingTests: r.failingTests ?? [] }));
  if (passes.length === 0 && failed.every((f) => f.failingTests.length === 0)) {
    return undefined;
  }
  return { passes, failed, ...(tree ? { tree } : {}) };
}

/**
 * The suggestion: nothing moved, every earlier pass stands. Otherwise the advisor picks what to run again, and every pass
 * when it cannot be asked or does not answer.
 */
export async function planRerun(prior: PriorFailure, ws: VerifyWorkspace, advisor: RerunAdvisor, who: { beadId: string; cwd: string }): Promise<RerunPlan> {
  const trees = [...new Set([prior.tree, ...prior.passes.map((p) => p.tree)].filter((t): t is string => t !== undefined))];
  let changed: string[] | undefined;
  try {
    changed = trees.length > 0 ? await ws.changedSince?.(trees) : undefined;
  } catch {
    changed = undefined;
  }
  const failed = prior.failed.map((f) => f.command);
  const failingTests = [...new Set(prior.failed.flatMap((f) => f.failingTests))];
  const plan = (moved: boolean, again: (command: string) => boolean, reason: string): RerunPlan => ({ passes: prior.passes.map((p) => ({ ...p, runAgain: again(p.command) })), failed, failingTests, moved, reason });
  if (changed === undefined) {
    return plan(true, () => true, 'what changed since the failed run could not be read, so every earlier pass is suggested');
  }
  if (changed.length === 0) {
    return plan(false, () => false, 'neither the branch nor the target has moved since the failed run');
  }
  if (prior.passes.length === 0) {
    return plan(true, () => false, `${changed.length} file${changed.length === 1 ? '' : 's'} changed since the failed run`);
  }
  try {
    const advice = await advisor({ ...who, passed: prior.passes.map((p) => p.command), failed, changed });
    return plan(true, (c) => advice.rerun.includes(c), advice.reason);
  } catch (e) {
    return plan(true, () => true, `the agent could not be asked (${e instanceof Error ? e.message : String(e)}), so every earlier pass is suggested`);
  }
}

/** The plan and the user's choice, as verify runs them. */
export function rerunSpec(plan: RerunPlan, prior: PriorFailure, choice: RerunChoice): RerunSpec {
  const reuse: Record<string, EarlierPass> = {};
  for (const { runAgain: _suggested, ...pass } of plan.passes) {
    if (!choice.runAgain.includes(pass.command)) {
      reuse[pass.command] = pass;
    }
  }
  const onlyTests: Record<string, string[]> = {};
  if (choice.onlyFailedTests) {
    for (const f of prior.failed) {
      if (f.failingTests.length > 0) {
        onlyTests[f.command] = f.failingTests;
      }
    }
  }
  return { reuse, onlyTests };
}
