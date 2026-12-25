/**
 * `bw validate <bead> <validation>` (bw-tfwx.3, docs/design/validation-loop.md): an agent asks Beadweaver to run one of the
 * project's validations on the bead's latest commit, in a clean copy, and gets the result. The run is Beadweaver's, not the
 * agent's, so it is evidence ([decision](../../docs/decisions.md)); the request only adds to the gate's bar.
 *
 * The request is refused, never run, when the validation is not one the project offers to agents, runs somewhere other than
 * this computer, or the bead's worktree has changes that are not committed (the copy would not hold them). A second request
 * on the same tree returns the kept result (validationResults.ts) without running. Every request, and what came of it, is a
 * `validation` event in the bead's journal. Pure ports in, text out: `gitValidatePorts` is the real git and clean-checkout side.
 */

import { execFile } from 'child_process';
import type { Issue, IssueBackend } from '../backend/types';
import { META_FAILURE_REASON, isDispatchLabel, waitingReasonOf } from './conventions';
import { boundReason, eventsFromComments, EventSink } from './events';
import { markWaiting } from './lifecycle';
import { budgetStop, gateRequires, loopStop, type LoopLimits, type LoopStop } from './validationLoop';
import { pushBeadBranch } from './branchPush';
import { ciUnavailableWords, ghCiHost, type CiRun } from './githubCi';
import { resolveMainRefAsync } from '../backend/mainBranch';
import { checkCause, formatCauses, groupByCause, knownFlaky, type FailureCause, type FailureDetail } from './failureCauses';
import { fileMainBaselineStore, mainBaselineGate, noNewFailures, splitInherited } from './mainBaseline';
import { CI_TARGET, runOnGithubCi, type CancelWhy, type CiValidatePorts } from './validateGithubCi';
import { listValidationResults, lookupValidationResult, recordValidationResult, ValidationResult, type ValidationResultInput } from './validationResults';
import { Validation, whereItRuns } from './validations';
import { computeMainBaseline, GitVerifyOptions, runInCleanCheckout } from './verifyWorkspace';

/** What the bead's worktree holds right now. */
export interface CodeState {
  /** HEAD. */
  commit: string;
  /** HEAD's git tree id: the key a result is kept under. */
  tree: string;
  /** Uncommitted or untracked files: the clean copy would not hold them. */
  dirty: boolean;
}

export interface ValidateRunResult {
  failingTests: readonly string[];
  failedCommands: readonly string[];
  logPath?: string;
  runId?: string;
  stopped?: true;
  /** Each test's outcome and message, when the runner has them: the first error of a failing test (bw-tfwx.7). */
  results?: readonly { id: string; outcome: string; message?: string }[];
}

/** The side effects `requestValidation` needs; `gitValidatePorts` is the real implementation of the first four. */
export interface ValidatePorts {
  /** The effective validations table. */
  table(): readonly Validation[];
  inspect(worktree: string): Promise<CodeState>;
  /** Where results are kept (`<git-common-dir>/beadweaver/validation-results`). */
  resultsDir(worktree: string): Promise<string>;
  /** Runs `v` on `commit` in a clean copy. */
  run(worktree: string, commit: string, v: Validation, beadId: string): Promise<ValidateRunResult>;
  /** The tests failing on the target for `v` (bw-tfwx.6); undefined when there is nothing to compare with. Absent: no comparison is made. */
  baseline?(worktree: string, v: Validation): Promise<readonly string[] | undefined>;
}

export interface ValidateDeps extends ValidatePorts {
  /** `comments` (the journal) and `update`/`relabel`/`setMetadata` (Waiting on the user) are read and written only when `loop` is given. */
  backend: Pick<IssueBackend, 'show'> & Partial<Pick<IssueBackend, 'comments' | 'update' | 'relabel' | 'setMetadata'>>;
  events: EventSink;
  /** The loop's limits for this bead (the merge gate's loop settings, bw-tfwx.8); without it a request is never refused for the loop (bw-tfwx.9). */
  loop?(bead: Issue): LoopLimits;
  /** A validation that runs on GitHub CI (bw-tfwx.4); without it such a request is refused. */
  ci?: CiValidatePorts;
}

export interface ValidateRequest {
  beadId: string;
  validation: string;
  /** The agent's stated reason, kept in the journal. */
  reason?: string;
  /** What broke last time, in one sentence, and its category: required when the agent asks again after a failure (bw-tfwx.7). */
  cause?: string;
  category?: string;
}

export interface ValidateOutcome {
  /** 0 passed, 1 failed, 2 refused (nothing ran). */
  exitCode: number;
  stdout: string;
}

const short = (commit: string): string => commit.slice(0, 7);

function offeredHere(table: readonly Validation[], withCi = false): Validation[] {
  return table.filter((v) => v.agentMayRequest === true && (withCi || v.runsOn !== 'githubCi'));
}

function offeredList(table: readonly Validation[], withCi = false): string {
  const names = offeredHere(table, withCi).map((v) => `  ${v.name}`);
  return names.length === 0 ? 'no validation is offered to agents on this computer\n' : `validations an agent may ask for here:\n${names.join('\n')}\n`;
}

/** How a failed run was compared with the target's latest finished run (bw-tfwx.6). */
interface Comparison {
  inherited: readonly string[];
  compared: boolean;
  target: string;
}

/** Failures grouped by cause and the tests that passed on the rerun, for the report (bw-tfwx.7). */
interface Causes {
  causes: readonly FailureCause[];
  flaky: readonly string[];
}

function report(head: string, v: Validation, failing: readonly string[], failedCommands: readonly string[], logPath: string | undefined, cmp?: Comparison, why?: Causes): string {
  const lines = [head];
  if (cmp) {
    if (!cmp.compared) {
      lines.push(`no comparison was possible: no finished run on ${cmp.target}; every failure counts as this bead's`);
    }
    if (failing.length > 0) {
      lines.push('failing tests new with this bead:', ...failing.map((t) => `  - ${t}`));
    }
    if (cmp.inherited.length > 0) {
      lines.push(`already failing on ${cmp.target}, not this bead's:`, ...cmp.inherited.map((t) => `  - ${t}`));
    }
  } else if (failing.length > 0) {
    lines.push('failing tests:', ...failing.map((t) => `  - ${t}`));
  } else if (failedCommands.length > 0) {
    lines.push('failed commands:', ...failedCommands.map((c) => `  - ${c}`));
  }
  if (why) {
    lines.push(...formatCauses(why.causes));
    if (why.flaky.length > 0) {
      lines.push('flaky, passed on a rerun and not counted against this bead:', ...why.flaky.map((t) => `  - ${t}`));
    }
  }
  lines.push(logPath ? `log: ${logPath}` : `log: none kept for ${v.name}`);
  return `${lines.join('\n')}\n`;
}

export async function requestValidation(req: ValidateRequest, deps: ValidateDeps): Promise<ValidateOutcome> {
  const reason = boundReason(req.reason);
  const { beadId } = req;
  const table = deps.table();
  const record = (e: Parameters<EventSink['record']>[1]): Promise<void> => deps.events.record(beadId, e);
  const said = checkCause(req.cause, req.category);
  const requested = (commit?: string): Promise<void> =>
    record({
      kind: 'validation',
      edge: 'requested',
      validation: req.validation,
      ...(commit ? { commit } : {}),
      ...(reason ? { reason } : {}),
      ...(said.ok ? { cause: said.cause, category: said.category } : {}),
    });
  const refuse = async (detail: string, commit?: string): Promise<ValidateOutcome> => {
    await record({ kind: 'validation', edge: 'result', validation: req.validation, state: 'refused', ...(commit ? { commit } : {}), detail });
    return { exitCode: 2, stdout: `refused: ${detail}\n` };
  };

  const v = table.find((t) => t.name === req.validation);
  if (!v || v.agentMayRequest !== true) {
    await requested();
    const why = !v ? `no validation named ${req.validation}` : `${v.name} is not offered to agents`;
    const out = await refuse(why);
    return { exitCode: 2, stdout: `${out.stdout}${offeredList(table, deps.ci !== undefined)}` };
  }
  if (v.runsOn === 'githubCi' && !deps.ci) {
    await requested();
    const out = await refuse(`${v.name} runs on GitHub CI (${whereItRuns(v)}), which bw validate does not run`);
    return { exitCode: 2, stdout: `${out.stdout}${offeredList(table)}` };
  }

  const issue = await deps.backend.show(beadId);
  const worktree = issue.metadata?.git_worktree_path;
  if (typeof worktree !== 'string' || worktree.trim() === '') {
    await requested();
    return refuse(`${beadId} records no git_worktree_path, so there is no commit to validate`);
  }
  const code = await deps.inspect(worktree);
  await requested(code.commit);
  if (code.dirty) {
    return refuse(`the worktree has uncommitted changes, and the validation runs on a clean copy of the latest commit: commit them first, then ask again`, code.commit);
  }

  const dir = await deps.resultsDir(worktree);
  const earlier = await lookupValidationResult(dir, v.name, code.tree);
  if (earlier) {
    return answerFromEarlier(earlier, v, code, record);
  }

  // The loop's limits (bw-tfwx.9): out of failed rounds or the same cause again stops the loop and asks the user; a spent budget only refuses optional runs.
  const limits = deps.loop?.(issue);
  if (limits) {
    const stopped = await loopStopped(issue, limits, v, table, deps, record, code.commit);
    if (stopped) {
      return refuse(stopped, code.commit);
    }
  }

  // Asking again after a failure: say what the cause was (bw-tfwx.7). The first request, and one after a pass, need no cause.
  if (!said.ok && (await lastResultFailed(dir, v.name, beadId, code.tree))) {
    return refuse(said.why, code.commit);
  }

  if (v.runsOn === 'githubCi' && deps.ci) {
    return viaGithubCi(deps.ci, v, beadId, issue.metadata?.git_branch, worktree, code, dir, record);
  }

  const startedAt = Date.now();
  let run = await deps.run(worktree, code.commit, v, beadId);
  let flaky: string[] = [];
  // A failure of a test known to pass and fail on the same code is rerun once before it is reported (bw-tfwx.7).
  if (!run.stopped && run.failingTests.length > 0 && knownFlaky(await listValidationResults(dir), v.name, run.failingTests).length > 0) {
    await keepFirstFailure(dir, { validation: v.name, tree: code.tree, requestedBy: 'agent', state: 'failed', commit: code.commit, where: 'local', beads: [beadId], failingTests: run.failingTests, ...(run.runId ? { runId: run.runId } : {}), ...(run.logPath ? { logPath: run.logPath } : {}) });
    const again = await deps.run(worktree, code.commit, v, beadId);
    if (!again.stopped) {
      flaky = run.failingTests.filter((t) => !again.failingTests.includes(t));
      run = again;
    }
  }
  let failing = [...run.failingTests];
  const details: FailureDetail[] = failing.map((name) => {
    const message = run.results?.find((r) => r.id === name && r.outcome === 'failed')?.message;
    const error = message?.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
    return { name, ...(error ? { error } : {}) };
  });
  let state: 'passed' | 'failed' | 'stopped' = run.stopped ? 'stopped' : run.failedCommands.length === 0 && failing.length === 0 ? 'passed' : 'failed';
  // A failure already red on the target is not the bead's (bw-tfwx.6): same rule as a GitHub CI run.
  let cmp: Comparison | undefined;
  if (state === 'failed' && failing.length > 0 && deps.baseline) {
    const baseline = await deps.baseline(worktree, v).catch(() => undefined);
    const split = splitInherited(failing, baseline);
    cmp = { inherited: split.inherited, compared: split.compared, target: CI_TARGET };
    failing = split.newlyFailing;
    if (noNewFailures(split)) {
      state = 'passed';
    }
  }
  const causes = groupByCause(details.filter((d) => failing.includes(d.name)));
  try {
    await recordValidationResult(dir, {
      validation: v.name,
      tree: code.tree,
      requestedBy: 'agent',
      state,
      commit: code.commit,
      where: 'local',
      beads: [beadId],
      ...(run.runId ? { runId: run.runId } : {}),
      ...(failing.length > 0 ? { failingTests: failing } : {}),
      ...(cmp && cmp.inherited.length > 0 ? { inheritedFailures: cmp.inherited } : {}),
      ...(flaky.length > 0 ? { flaky } : {}),
      ...(causes.length > 0 ? { causes } : {}),
      ...(run.logPath ? { logPath: run.logPath } : {}),
      ...(state === 'stopped' ? { cancelReason: 'the run was stopped' } : {}),
    });
  } catch {
    // a kept result is a convenience: the agent still gets this one
  }
  await record({ kind: 'validation', edge: 'result', validation: v.name, state, commit: code.commit, ...(failing.length > 0 ? { failing } : {}), ...(state === 'failed' ? causeKeys(causes, run.failedCommands) : {}), ...(flaky.length > 0 ? { flaky } : {}), ...(run.logPath ? { logPath: run.logPath } : {}), durationMs: Date.now() - startedAt });
  if (state === 'stopped') {
    return { exitCode: 1, stdout: report(`stopped: ${v.name} on ${short(code.commit)} did not finish`, v, [], [], run.logPath) };
  }
  const head = `${state}: ${v.name} on ${short(code.commit)}${state === 'passed' && cmp ? ': no new failures' : ''}`;
  return { exitCode: state === 'passed' ? 0 : 1, stdout: report(head, v, failing, state === 'passed' ? [] : run.failedCommands, run.logPath, cmp, { causes, flaky }) };
}

export interface CancelRequest {
  beadId: string;
  /** One run to cancel; absent means every run still going on the bead's own branch. */
  run?: number;
  /** Why the agent no longer needs the run, kept in the journal. */
  reason?: string;
}

/**
 * `bw validate --cancel <bead> [--run <id>] [--reason "..."]` (bw-tfwx.5): the agent cancels the rest of a GitHub CI run it no
 * longer needs. Only a run on the bead's own branch may be cancelled; any other is refused (exit 2) and the refusal is journaled.
 * Each cancel is a `validation` event on the `cancel` edge saying who (`agent`) and why.
 */
export async function cancelValidation(req: CancelRequest, deps: ValidateDeps): Promise<ValidateOutcome> {
  const { beadId } = req;
  const reason = boundReason(req.reason) ?? 'no reason given';
  const record = (e: Parameters<EventSink['record']>[1]): Promise<void> => deps.events.record(beadId, e);
  const refuse = async (detail: string, validation = 'github-ci'): Promise<ValidateOutcome> => {
    await record({ kind: 'validation', edge: 'cancel', validation, by: 'agent', refused: true, ...(req.run !== undefined ? { run: req.run } : {}), detail, reason });
    return { exitCode: 2, stdout: `refused: ${detail}\n` };
  };
  const host = deps.ci?.host;
  if (!host?.cancel) {
    return refuse('GitHub CI runs cannot be cancelled here: there is no GitHub CI host');
  }
  const branch = (await deps.backend.show(beadId)).metadata?.git_branch;
  if (typeof branch !== 'string' || branch.trim() === '') {
    return refuse(`${beadId} records no git_branch, so it has no run of its own to cancel`);
  }
  const reading = await host.runs();
  if (!reading.ok) {
    return refuse(ciUnavailableWords(reading));
  }
  const going = (r: CiRun): boolean => r.state === 'running' || r.state === 'waiting';
  let targets: CiRun[];
  if (req.run !== undefined) {
    const one = reading.runs.find((r) => r.id === req.run);
    if (!one) {
      return refuse(`run ${req.run} is not among GitHub's recent runs`);
    }
    if (one.branch !== branch) {
      return refuse(`run ${one.id} is on ${one.branch || 'another branch'}, not on ${beadId}'s own branch ${branch}: a bead may cancel only its own runs`, one.name);
    }
    if (!going(one)) {
      return { exitCode: 0, stdout: `nothing to cancel: run ${one.id} has already ${one.state === 'stopped' ? 'been cancelled' : `finished (${one.state})`}\n` };
    }
    targets = [one];
  } else {
    targets = reading.runs.filter((r) => r.branch === branch && going(r));
    if (targets.length === 0) {
      return { exitCode: 0, stdout: `nothing to cancel: no run is going on ${branch}\n` };
    }
  }
  const lines: string[] = [];
  let failed = false;
  for (const r of targets) {
    if (await host.cancel(r.id)) {
      await record({ kind: 'validation', edge: 'cancel', validation: r.name, commit: r.sha, run: r.id, by: 'agent', why: 'cancelled', detail: reason });
      lines.push(`cancelled run ${r.id} (${r.name} on ${short(r.sha)}) on ${branch}: ${reason}`);
    } else {
      failed = true;
      lines.push(`GitHub refused to cancel run ${r.id}`);
    }
  }
  return { exitCode: failed ? 2 : 0, stdout: `${lines.join('\n')}\n` };
}

/**
 * Why the loop's limits refuse this request, or undefined (bw-tfwx.9). A stop that asks the user is journaled (`edge: 'stop'`) and
 * moves the bead to Waiting on the user (`loop-stopped`, the reason in `failure_reason`); a request made while the bead still
 * waits is refused again, so the user's answer is what gives the agent another go. A spent budget is journaled and refuses the
 * optional request only: the bead is not sent to the user, and a validation the gate requires still runs.
 */
async function loopStopped(
  issue: Issue,
  limits: LoopLimits,
  v: Validation,
  table: readonly Validation[],
  deps: ValidateDeps,
  record: (e: Parameters<EventSink['record']>[1]) => Promise<void>,
  commit: string,
): Promise<string | undefined> {
  if (waitingReasonOf(issue) === 'loop-stopped') {
    return `the validation loop is stopped and the bead waits for the user (${issue.metadata?.[META_FAILURE_REASON] ?? 'no reason recorded'}): do not ask again until the user has answered`;
  }
  const events = deps.backend.comments ? eventsFromComments(await deps.backend.comments(issue.id)) : [];
  const stop = loopStop(events, limits);
  const kept = (s: LoopStop): Promise<void> => record({ kind: 'validation', edge: 'stop', validation: v.name, stop: s.stop, commit, detail: s.reason });
  if (stop) {
    await kept(stop);
    try {
      await markWaiting(deps.backend as Parameters<typeof markWaiting>[0], issue.id, 'loop-stopped', (issue.labels ?? []).filter(isDispatchLabel), { [META_FAILURE_REASON]: stop.reason });
    } catch {
      // the stop is journaled and the request refused; the bead's label is a convenience the user's view reads
    }
    return `${stop.reason}: stop and ask the user what to do; Beadweaver has marked the bead as waiting on the user`;
  }
  const budget = budgetStop(events, limits, v.name, new Set(table.filter(gateRequires).map((t) => t.name)));
  if (budget) {
    await kept(budget);
    return budget.reason;
  }
  return undefined;
}

/** The result event's `causes` field: the signatures of the grouped causes (bounded), so a later failure can be compared with this one (bw-tfwx.9). */
const causeKeys = (causes: readonly FailureCause[], failedCommands: readonly string[] = []): { causes?: string[] } => {
  // A failure that names no test and shows no error is told apart by the command that failed: the best cause there is.
  const keys = causes.length > 0 ? causes.map((c) => c.signature) : failedCommands.map((c) => `command: ${c}`);
  return keys.length === 0 ? {} : { causes: keys.slice(0, 10).map((k) => k.slice(0, 300)) };
};

/** True when the bead's latest conclusive result of `validation` on other code was a failure: asking again then needs a cause (bw-tfwx.7). */
async function lastResultFailed(dir: string, validation: string, beadId: string, tree: string): Promise<boolean> {
  const mine = (await listValidationResults(dir)).filter((r) => r.validation === validation && r.beads.includes(beadId) && r.tree !== tree && (r.state === 'passed' || r.state === 'failed'));
  return mine.length > 0 && mine[mine.length - 1].state === 'failed';
}

/** Keeps the result of a run that is about to be rerun, dated just before, so the rerun's own result is the newer one a lookup finds. */
async function keepFirstFailure(dir: string, input: ValidationResultInput): Promise<void> {
  try {
    await recordValidationResult(dir, { ...input, now: new Date(Date.now() - 1000) });
  } catch {
    // history is a convenience
  }
}

const cancelWords = (why: CancelWhy | undefined, detail: string | undefined): string =>
  why === 'stalled' ? `stalled: ${detail}` : why === 'superseded' ? `superseded: ${detail}` : 'the GitHub CI run was cancelled';

/** A validation that runs on GitHub CI (bw-tfwx.4): the result is recorded for the pushed commit; an unavailable GitHub records none. */
async function viaGithubCi(
  ci: CiValidatePorts,
  v: Validation,
  beadId: string,
  branch: unknown,
  worktree: string,
  code: CodeState,
  dir: string,
  record: (e: Parameters<EventSink['record']>[1]) => Promise<void>,
): Promise<ValidateOutcome> {
  if (typeof branch !== 'string' || branch.trim() === '') {
    await record({ kind: 'validation', edge: 'result', validation: v.name, state: 'refused', commit: code.commit, detail: `${beadId} records no git_branch, so there is no branch to push` });
    return { exitCode: 2, stdout: `refused: ${beadId} records no git_branch, so there is no branch to push\n` };
  }
  const startedAt = Date.now();
  const out = await runOnGithubCi(
    ci,
    v,
    worktree,
    branch,
    code.commit,
    async (failing) => knownFlaky(await listValidationResults(dir), v.name, failing),
    (c) => record({ kind: 'validation', edge: 'cancel', validation: v.name, commit: code.commit, run: c.run, by: 'beadweaver', why: c.why, detail: c.detail }),
  );
  if (out.kind !== 'finished') {
    // `left` needs a `leaving` port, which a request from the agent's own process never has (bw-tfwx.11).
    const detail = out.kind === 'unavailable' ? out.detail : 'the request was abandoned';
    await record({ kind: 'validation', edge: 'result', validation: v.name, state: 'unavailable', commit: code.commit, detail });
    return { exitCode: 2, stdout: `unavailable: ${detail}\nno result was recorded\n` };
  }
  const flaky = out.rerun?.flaky ?? [];
  const causes = groupByCause(out.failures ?? []);
  if (out.rerun && flaky.length > 0) {
    await keepFirstFailure(dir, { validation: v.name, tree: code.tree, requestedBy: 'agent', state: 'failed', commit: code.commit, where: 'github-ci', beads: [beadId], failingTests: out.rerun.firstFailing });
  }
  try {
    await recordValidationResult(dir, {
      validation: v.name,
      tree: code.tree,
      requestedBy: 'agent',
      state: out.state === 'stopped' ? 'cancelled' : out.state,
      commit: code.commit,
      where: 'github-ci',
      beads: [beadId],
      ...(out.failingTests.length > 0 ? { failingTests: out.failingTests } : {}),
      ...(out.inheritedFailures && out.inheritedFailures.length > 0 ? { inheritedFailures: out.inheritedFailures } : {}),
      ...(flaky.length > 0 ? { flaky } : {}),
      ...(causes.length > 0 ? { causes } : {}),
      ...(out.logPath ? { logPath: out.logPath } : {}),
      ...(out.state === 'stopped' ? { cancelReason: cancelWords(out.why, out.detail) } : {}),
    });
  } catch {
    // a kept result is a convenience: the agent still gets this one
  }
  await record({ kind: 'validation', edge: 'result', validation: v.name, state: out.state, commit: code.commit, ...(out.state === 'stopped' && out.why ? { why: out.why, ...(out.detail ? { detail: out.detail } : {}) } : {}), ...(out.failingTests.length > 0 ? { failing: out.failingTests } : {}), ...causeKeys(causes), ...(flaky.length > 0 ? { flaky } : {}), ...(out.logPath ? { logPath: out.logPath } : {}), durationMs: Date.now() - startedAt });
  const cmp: Comparison | undefined = out.comparison ? { inherited: out.inheritedFailures ?? [], compared: out.comparison.compared, target: out.comparison.target } : undefined;
  const head =
    out.state === 'stopped'
      ? out.why === 'stalled'
        ? `stalled: ${v.name} on ${short(code.commit)}: ${out.detail}; the run was cancelled`
        : out.why === 'superseded'
          ? `superseded: ${out.detail}; ${v.name} on ${short(code.commit)} was cancelled and is not a result`
          : `stopped: ${v.name} on ${short(code.commit)} did not finish on GitHub CI (the run was cancelled)`
      :`${out.state}: ${v.name} on ${short(code.commit)} (GitHub CI)${out.state === 'passed' && cmp ? ': no new failures' : ''}`;
  return { exitCode: out.state === 'passed' ? 0 : 1, stdout: report(head, v, out.failingTests, [], out.logPath, cmp, { causes, flaky }) };
}

async function answerFromEarlier(
  earlier: ValidationResult,
  v: Validation,
  code: CodeState,
  record: (e: Parameters<EventSink['record']>[1]) => Promise<void>,
): Promise<ValidateOutcome> {
  const state = earlier.state === 'passed' ? 'passed' : 'failed';
  const failing = earlier.failingTests ?? [];
  await record({ kind: 'validation', edge: 'result', validation: v.name, state, commit: code.commit, reused: true, ...(failing.length > 0 ? { failing } : {}), ...(earlier.logPath ? { logPath: earlier.logPath } : {}) });
  const head = `reused: ${v.name} already ${state} on this code (commit ${short(earlier.commit ?? code.commit)}, ${earlier.recordedAt}); not run again`;
  const inherited = earlier.inheritedFailures ?? [];
  return {
    exitCode: state === 'passed' ? 0 : 1,
    stdout: report(head, v, failing, [], earlier.logPath, inherited.length > 0 ? { inherited, compared: true, target: CI_TARGET } : undefined, { causes: earlier.causes ?? [], flaky: earlier.flaky ?? [] }),
  };
}

function gitText(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', [...args], { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(`git ${args.join(' ')}: ${stderr || err.message}`)) : resolve(stdout)));
  });
}

/** The real GitHub CI side (bw-tfwx.4): `gh` run from `repo`, the plain push of the bead's own branch, and progress lines on stdout as they happen. */
export function gitCiPorts(repo: string, write: (line: string) => void): CiValidatePorts {
  return {
    host: ghCiHost(() => repo),
    push: pushBeadBranch,
    async logsDir(worktree) {
      const common = (await gitText(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
      return `${common}/beadweaver/ci-logs`;
    },
    progress: write,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  };
}

/**
 * The real `baseline` port (bw-tfwx.6): the target's tip run once in a clean checkout with the validation's own commands, kept
 * per tip and validation under `<git-common-dir>/beadweaver/validation-baselines`, so the next request on the same tip reads
 * it. Undefined (no comparison) when the validation has no commands or the target's tip cannot be read.
 */
export function targetBaselinePort(repo: string, options: GitVerifyOptions = {}): NonNullable<ValidatePorts['baseline']> {
  return async (_worktree, v) => {
    if (v.commands.length === 0) {
      return undefined;
    }
    let sha: string;
    let dir: string;
    try {
      sha = (await gitText(repo, ['rev-parse', await resolveMainRefAsync(repo)])).trim();
      dir = `${(await gitText(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()}/beadweaver/validation-baselines`;
    } catch {
      return undefined;
    }
    const key = `${sha}-${v.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
    return mainBaselineGate(fileMainBaselineStore(dir), () => computeMainBaseline(repo, sha, v.commands, options)).failingTestsOnMain(key);
  };
}

/** The real ports: git for HEAD, its tree and what is uncommitted, and `runInCleanCheckout` for the run (Beadweaver's own, so its log is the evidence). */
export function gitValidatePorts(table: () => readonly Validation[], options: GitVerifyOptions = {}): ValidatePorts {
  return {
    table,
    async inspect(worktree) {
      const commit = (await gitText(worktree, ['rev-parse', 'HEAD'])).trim();
      const tree = (await gitText(worktree, ['rev-parse', 'HEAD^{tree}'])).trim();
      const dirty = (await gitText(worktree, ['status', '--porcelain'])).trim() !== '';
      return { commit, tree, dirty };
    },
    async resultsDir(worktree) {
      const common = (await gitText(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
      return `${common}/beadweaver/validation-results`;
    },
    run(worktree, commit, v, beadId) {
      return runInCleanCheckout(worktree, commit, v.commands, options, { source: 'validate', beads: [beadId], scope: v.name }, { BW_NO_CACHE: '1' });
    },
  };
}
