/**
 * A required GitHub CI validation at handoff verify (bw-tfwx.11, docs/design/gates.md "Required GitHub CI"): a validation with
 * `runsOn: githubCi` that the gate requires (`trigger: event`, `on: bead.merge-gate`) is a check of verify itself. Verify pushes
 * the bead's own branch (Beadweaver's push, not the session's), waits for the run on that commit while the bead stays Verifying,
 * and ends on its result: green passes, red with new failures fails the check (verify sends it back to the session with the failing
 * tests and the log's path), and a pass already kept for the branch tip (one the agent asked for) is reused with no push at all.
 * `verify.ts` is bundled into webviews, so it only knows the `RequiredCi` interface; this file, which reads GitHub and the disk,
 * is the implementation the extension host hands it.
 */

import type { Issue } from '../backend/types';
import { runOnGithubCi, type CiOutcome, type CiValidatePorts } from './validateGithubCi';
import type { Validation } from './validations';
import type { ValidationResult, ValidationResultInput } from './validationResults';
import { describeReuse, type ReusedValidation } from './validationReuse';
import type { CheckResult, RequiredCi } from './verify';
import { groupByCause } from './failureCauses';

export interface RequiredCiDeps {
  /** The effective validations table, read fresh at each check. */
  table(): readonly Validation[];
  /** The newest conclusive kept result of `validation` on exactly `tree` (`lookupValidationResult`). */
  lookup(validation: string, tree: string): Promise<ValidationResult | undefined>;
  /** Keeps a result for the commit's tree, as `bw validate` does, so the next verify and the merge queue reuse it. */
  record(input: ValidationResultInput): Promise<void>;
  /** The real GitHub side (`gitCiPorts`): gh, the plain push of the bead's branch, and where a failed job's log is written. */
  ports(progress: (line: string) => void): CiValidatePorts;
  /** The commit at the worktree's head and its tree; undefined when git cannot say. */
  head(worktree: string): Promise<{ commit: string; tree: string } | undefined>;
  /** Which of these failing tests are known flaky (bw-tfwx.7). Absent: no rerun is asked for. */
  flakyOf?(validation: string, failing: readonly string[]): Promise<readonly string[]>;
}

/** `EVENT_MERGE_GATE` from validations.ts, repeated for the same reason as in validationReuse.ts. */
const isRequiredCi = (v: Validation): boolean => v.runsOn === 'githubCi' && v.trigger === 'event' && v.on === 'bead.merge-gate';

const short = (sha: string): string => sha.slice(0, 7);

export function requiredCi(deps: RequiredCiDeps): RequiredCi {
  return { applies: () => deps.table().some(isRequiredCi), check: (issue, leaving, progress) => checkRequiredCi(deps, issue, leaving, progress) };
}

/** The `ci` check for `issue`, or undefined when the gate requires no GitHub CI validation. */
export async function checkRequiredCi(deps: RequiredCiDeps, issue: Issue, leaving: () => Promise<boolean>, progress: (line: string) => void = () => undefined): Promise<CheckResult | undefined> {
  const required = deps.table().filter(isRequiredCi);
  if (required.length === 0) {
    return undefined;
  }
  const worktree = String(issue.metadata?.git_worktree_path ?? '');
  const branch = String(issue.metadata?.git_branch ?? '').trim();
  const fail = (detail: string, extra: Partial<CheckResult> = {}): CheckResult => ({ name: 'ci', ok: false, detail, ...extra });
  const head = worktree === '' ? undefined : await deps.head(worktree).catch(() => undefined);
  if (!head || branch === '') {
    return fail(`GitHub CI: ${issue.id} records no ${worktree === '' ? 'git_worktree_path' : branch === '' ? 'git_branch' : 'readable head'}, so there is no commit to push`, { ciUnavailable: true });
  }
  const ports: CiValidatePorts = { ...deps.ports(progress), leaving };
  const reused: ReusedValidation[] = [];
  const ran: string[] = [];
  for (const v of required) {
    let hit: ValidationResult | undefined;
    try {
      hit = await deps.lookup(v.name, head.tree);
    } catch {
      hit = undefined; // an unreadable store is a miss, never a pass
    }
    if (hit?.state === 'passed' && hit.where === 'github-ci') {
      reused.push({ name: v.name, on: `the branch tip, ${head.tree.slice(0, 12)} (GitHub CI)`, by: hit.requestedBy, ...(hit.commit ? { commit: hit.commit } : {}), ...(hit.logPath ? { logPath: hit.logPath } : {}) });
      continue;
    }
    const out: CiOutcome = await runOnGithubCi(ports, v, worktree, branch, head.commit, deps.flakyOf ? (failing) => deps.flakyOf!(v.name, failing) : undefined);
    if (out.kind === 'left') {
      return fail(`GitHub CI: ${v.name} was abandoned, the bead is no longer being verified${out.cancelled.length > 0 ? `; ${out.cancelled.length} run${out.cancelled.length === 1 ? '' : 's'} cancelled` : ''}`, { left: true });
    }
    if (out.kind === 'unavailable') {
      return fail(`${v.name}: ${out.detail}`, { ciUnavailable: true });
    }
    const flaky = out.rerun?.flaky ?? [];
    const causes = groupByCause(out.failures ?? []);
    try {
      await deps.record({
        validation: v.name,
        tree: head.tree,
        requestedBy: 'verify',
        state: out.state === 'stopped' ? 'cancelled' : out.state,
        commit: head.commit,
        where: 'github-ci',
        beads: [issue.id],
        ...(out.failingTests.length > 0 ? { failingTests: out.failingTests } : {}),
        ...(out.inheritedFailures && out.inheritedFailures.length > 0 ? { inheritedFailures: out.inheritedFailures } : {}),
        ...(flaky.length > 0 ? { flaky } : {}),
        ...(causes.length > 0 ? { causes } : {}),
        ...(out.logPath ? { logPath: out.logPath } : {}),
        ...(out.state === 'stopped' ? { cancelReason: 'the GitHub CI run was cancelled' } : {}),
      });
    } catch {
      // a kept result is a convenience: this verify still has its answer
    }
    if (out.state === 'stopped') {
      return fail(`${v.name}: the GitHub CI run for ${short(head.commit)} was cancelled before it finished${out.runUrl ? ` (${out.runUrl})` : ''}`, { ciUnavailable: true });
    }
    if (out.state === 'failed') {
      const tests = out.failingTests;
      const new_ = tests.length > 0 ? `; new failures: ${tests.join(', ')}` : '; the failed job names no test (see the log)';
      return fail(`${v.name} failed on GitHub CI for ${short(head.commit)}${new_}${out.logPath ? `; log: ${out.logPath}` : ''}${out.runUrl ? `; run: ${out.runUrl}` : ''}`, {
        failingTests: tests,
        ...(out.logPath ? { logPath: out.logPath } : {}),
      });
    }
    ran.push(out.inheritedFailures && out.inheritedFailures.length > 0 ? `${v.name}: no new failures (already red on ${out.comparison?.target ?? 'main'}: ${out.inheritedFailures.join(', ')})` : v.name);
  }
  const parts = [
    ...(ran.length > 0 ? [`passed on GitHub CI for ${short(head.commit)}: ${ran.join(', ')}`] : []),
    ...(reused.length > 0 ? [`reused, already passed on this code: ${describeReuse(reused)}`] : []),
  ];
  return { name: 'ci', ok: true, detail: parts.join('; '), ...(reused.length > 0 ? { reusedValidations: reused.map((r) => r.name), reusedResults: reused } : {}) };
}
