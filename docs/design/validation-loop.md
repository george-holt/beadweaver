# The validation loop: an agent asks for a validation and gets the result

*(partly built, epic bw-tfwx; this page starts with bw-tfwx.3, `bw validate` for validations that run on this
computer. GitHub CI validations, progress, cancelling, the loop settings and the handoff gap-fill are the epic's later
children.)*

## Why

An agent's own test runs are never evidence ([decision](../decisions.md#a-run-beadweaver-makes-at-an-agents-request-on-a-commit-is-evidence-the-request-only-adds-to-the-gates-bar-2026-12-12-bw-tfwx3-epic-bw-tfwx-d3)),
so everything it ran was run again at handoff, and it had no way to ask for a run that counts. The loop in the epic
(agent codes, asks for a validation, fixes a failure, asks again) needs that one request.

## Built (bw-tfwx.3): `bw validate <bead> <validation> [--reason "..."]`

Run by the agent in its own shell, in the bead's worktree. Beadweaver runs the validation on the bead's **latest commit**
in a clean copy (`runInCleanCheckout`, the same runner Scheduled checks and the main baseline use) and prints the result.
Code: `src/dispatch/validateRequest.ts`; the verb is in `src/cli/bw.ts`.

| Exit | First line | Meaning |
|---|---|---|
| 0 | `passed: <name> on <commit>` | every command exited 0 |
| 1 | `failed: <name> on <commit>` | then `failing tests:` (or `failed commands:` when a command failed without naming a test) |
| 1 | `stopped: ...` | the run did not finish; it is kept for the record and never counts as a pass |
| 0 or 1 | `reused: <name> already passed (or failed) on this code ...; not run again` | the kept result for the same tree answered it |
| 2 | `refused: <why>` | nothing ran |

Every outcome except a refusal ends with `log: <path>`: the run's full log under `<git-common-dir>/beadweaver/runs/`.

**Refused, never run:**

- The validation is not offered to agents (the project did not set `agentMayRequest`), or has no such name: the refusal
  lists the validations an agent may ask for here. Offering a validation is the project's choice, in the validations table
  ([conventions.md](conventions.md) "Validations").
- The validation runs on GitHub CI and the process has no GitHub CI ports (the unit tests' fake deps). The real `bw` always has them; see "Built (bw-tfwx.4)".
- The worktree has changes that are not committed (modified or untracked files). The copy holds the commit, so a result
  would describe code the agent is not looking at: the refusal says to commit first.

**Reuse.** Results are kept per validation and git **tree** ([checks.md](checks.md) "Validation results"), so the same
files in a new commit (an empty commit, a rebuilt commit) reuse the result, and a different tree runs. A reused result
prints the earlier outcome, its failing tests and its log, and says `not run again`. A run that had no conclusion
(`stopped`) is never reused.

**The journal.** Each request writes a `validation` event to the bead's journal (`<beads dir>/bw-events/<id>.jsonl`,
[data-placement.md](data-placement.md)): `edge: requested` with the commit and the agent's `--reason` (bounded to 500
characters), then `edge: result` with `state` (`passed`, `failed`, `stopped` or `refused`), `reused` when the kept result
answered, the failing test names, the log path and, for a refusal, `detail`. A refusal is journaled too: an agent asking
for something it may not have is a fact worth reading back.

## Built (bw-tfwx.13): `bw validate --list <bead>`, what each validation costs before the agent asks

An agent that can ask for any validation asks for all of them unless it can see the cost. The list shows one line per
validation the agent may ask for (and any the gate requires), computed from the run records Beadweaver already keeps
(`runRecord.ts`). Code: `src/dispatch/validationPrices.ts`.

- **Typical duration**: the median of the finished runs (`passed` or `failed`) of that validation. None yet: `no runs recorded`.
- **Wait for a runner**: `none` while fewer runs are going than the merge gate's `runsAtOnce` (a run counts as going until it
  has run an hour, `STALLED_RUN_MS`); otherwise `about <time> (runners busy)`, the median of the last five recorded
  `runnerWaitMs`.
- **How often it failed for changes to the same areas**: among that validation's finished runs, those whose branch changed a
  file in one of the areas the bead is in (the same `areas` and prefix match the gate policy uses), `failed X of N (P%) for
  changes to <areas>`. A bead in no configured area compares against every run. Fewer than five results (`MIN_RESULTS_FOR_RATE`)
  shows `too few results (N of 5 needed)` in place of a rate: a rate from three runs is noise, and an agent would trust it.
- **Optional runs left**: the merge gate's `optionalRuns` minus the runs the bead's journal shows the agent has spent: a
  `validation` result that really ran (not `refused`, not `reused`) of a validation the gate does not require. A validation the
  gate requires anyway is marked `the gate requires it anyway`: asking for it spends nothing.

Reading it is free: no run starts, and nothing is journaled. The budget is shown here and enforced by `bw validate` (bw-tfwx.9, below).

## Built (bw-tfwx.4): a validation that runs on GitHub CI

`bw validate <bead> <name>` for a validation whose `runsOn` is `githubCi` pushes the bead's own branch, watches the run for
that commit and prints a line per job as it finishes. Code: `src/dispatch/validateGithubCi.ts` (the loop), `githubCi.ts`
(`gh`), `branchPush.ts` (the push); the verb's ports are `gitCiPorts` in `validateRequest.ts`.

1. Uncommitted changes are refused first, as for a local validation; so is a result already kept for the same tree (`reused`).
2. `gh` is read once before the push. Missing or signed out: `unavailable: ...`, nothing pushed, no result.
3. The branch (`git_branch`) is pushed with the plain fast-forward push; only that ref. If the pushed tip is not the
   worktree's HEAD, or origin refuses, nothing more happens: `unavailable`.
4. The run for that commit (and the validation's `workflow`, by file name or name) is read every 10 seconds. Each job prints
   once when it finishes: `job <name>: passed|failed|stopped`, and for a failed job its `failing tests:` (read from the
   failed log) and `log: <path>` (under `<git-common-dir>/beadweaver/ci-logs/`). A validation that names a `job` is judged by
   that job alone.
5. When every run for the commit has finished the request ends with `passed:` (exit 0) or `failed:` / `stopped:` (exit 1) and
   the result is kept for the commit's tree (`where: github-ci`). A cancelled run is kept as `cancelled`, never as a pass.

`unavailable` (exit 2, `no result was recorded`) covers: gh missing, gh signed out, gh unreadable, the push refused, and no run
starting within two minutes. It is journaled as a `validation` result with `state: unavailable` and is not a kept result and
not a spent optional run. The push is Beadweaver's, not the session's: a session still cannot run `git push`
([decision](../decisions.md#at-an-agents-request-for-a-github-ci-validation-beadweaver-pushes-the-beads-own-branch-a-session-still-cannot-push-2026-12-12-bw-tfwx4-epic-bw-tfwx-d1)).

Cancelling a run nobody needs is built (bw-tfwx.5, below).

## Built (bw-tfwx.5): a run nobody needs is cancelled

CI runs nobody needs keep using runners (two macOS jobs stalled 252 and 141 minutes on bw-fuyk until the user cancelled
them). Three ways a run ends early, each kept as `cancelled` (never a pass, never `failed`) with the reason in
`cancelReason`, and journaled as a `validation` event on the `cancel` edge (`by`, `why`, `run`, `detail`):

- **The agent cancels**: `bw validate --cancel <bead> [--run <id>] [--reason "..."]` cancels every run still going on the
  bead's own branch (or the one `--run`), `gh run cancel`. A run on **any other branch** (another bead's, `main`), or one
  GitHub does not list, is refused (exit 2) and the refusal is journaled (`refused: true`). `by: agent`, `why: cancelled`.
- **A newer commit supersedes**: a `bw validate` that pushes a new commit cancels the unfinished runs of the validation's
  workflow on the same branch at other commits (`why: superseded`, `by: beadweaver`). A request still waiting on the older
  commit sees its run stopped with a newer run listed ahead of it and ends `superseded:` (exit 1).
- **A job stalls**: a job not finished, with no progress (its start, or a step's start or end, `CiJob.progressAt`; a job that
  reports none counts from when it was first seen) for the validation's `stallMinutes` (default 60, `CI_STALL_MINUTES`),
  cancels the run and ends `stalled:` (exit 1), `why: stalled`. A stalled run is not a failure and is not compared with the
  target.

Code: `cancelValidation` (validateRequest.ts), `supersededRuns`, `stalledJobs` and `runOnGithubCi` (validateGithubCi.ts),
`CiHost.cancel` (githubCi.ts). Tests: "bw validate: cancel", "cancel other branch", "superseded" and "stalled"
(validateGithubCi.test.ts).

## Built (bw-tfwx.6): a failure already red on the target is not the bead's

Most red runs on bead branches fail only on tests already red on `main`. When a validation fails on **named tests**, the report
splits them against the target's latest finished run (`splitInherited`, `mainBaseline.ts`):

```
failed: ci on c0ffee1 (GitHub CI)
failing tests new with this bead:
  - <test>
already failing on main, not this bead's:
  - <test>
```

- **No new failures counts as passed.** Every failing test is already failing on the target: the head reads
  `passed: ... : no new failures`, the exit code is 0 and the kept result is `passed`, with the target's failures in its
  `inheritedFailures`. A reused result prints the same split.
- **No finished run to compare with.** Every failure is the bead's and the report says `no comparison was possible: no finished
  run on <target>`. The target's latest finished run is the newest `passed` or `failed` run of the validation's workflow on the
  target branch (default `main`, `CiValidatePorts.target`); a cancelled or still-running run says nothing. A passed one
  compares as an empty list.
- **GitHub CI** reads the target run's failed jobs' logs the way the bead's own are read (`targetFailures`,
  `validateGithubCi.ts`); the runs come from the reading the wait loop already made, so no extra `gh` list call.
- **On this computer** the target's tip runs once in a clean checkout with the validation's own commands
  (`targetBaselinePort`, `validateRequest.ts`, reusing `computeMainBaseline`), kept per tip and validation under
  `<git-common-dir>/beadweaver/validation-baselines`. A validation with no commands, or a request with no `baseline` port,
  makes no comparison.
- **Never inherited:** a run that failed without naming a test (a build error, a job whose log names none) is the bead's, however
  red the target is.

## Built (bw-tfwx.7): failures grouped by cause, a known-flaky failure rerun once, a fix says what the cause was

Code: `src/dispatch/failureCauses.ts` (pure), used by `validateRequest.ts` and `validateGithubCi.ts`.

- **Grouped by cause.** Each failing test keeps the first error its log (or local result message) shows. Tests whose first error
  is the same after masking paths, hashes and numbers (`causeSignature`) are one cause: the report ends with
  `failure causes:` and `- 40 tests: <error>` once, not forty times. A test whose log shows no error is in no group. The
  groups are kept on the result (`causes`), so a reused result prints them too.
- **A known-flaky failure is rerun once.** A test is *known flaky* when the kept results (`validation-results`) show it failing
  in one and passing in another on the same tree (`knownFlaky`). When a run fails on such a test it is run again once before
  it is reported: a local validation runs its commands again; on GitHub CI Beadweaver reruns the failed jobs
  (`gh run rerun --failed`, `CiHost.rerun`) and waits for them again. A host that cannot rerun, or a rerun GitHub never shows
  within the start timeout, reports the run as it stood. Never more than one rerun.
- **Flaky is recorded, and does not count.** A test that failed and then passed on the rerun is `flaky`: printed under
  `flaky, passed on a rerun and not counted against this bead:`, kept on the result (`flaky`) and in the journal's `result`
  event, and the first attempt is kept as a `failed` result on the same tree, so the pass-and-fail history builds. A test that
  fails again on the rerun still counts, and the rerun's result is the one reuse finds.
- **Asking again after a failure says why.** When the bead's latest conclusive result of that validation, on other code, was a
  failure, `bw validate` refuses (exit 2, journaled `refused`) unless it carries `--cause "<one sentence>"` and
  `--category code|test|environment|config|flaky|other`. The sentence is one line of at most 300 characters; both are written on
  the journal's `requested` event (`cause`, `category`). The first request, one after a pass, and one on code already answered
  need neither.

## Built (bw-tfwx.9): the loop stops and asks the user

An agent that cannot fix a failure stops and asks instead of spending more runs. `bw validate` reads the bead's journal against
the Merge gate's loop settings ([gates.md](gates.md) "Loop settings", resolved for the bead) before it runs anything. Code:
`src/dispatch/validationLoop.ts` (pure), used by `requestValidation` (`loopStopped`, `validateRequest.ts`).

| Limit | Refused when | Bead |
|---|---|---|
| rounds spent | the bead's failed rounds since the last stop reach `failedRounds` (`failedRounds: 0` stops at the first failure) | Waiting on the user |
| same cause | `stopOn` lists `repeated-cause` and the latest two failed rounds of one validation, on different commits, share a cause | Waiting on the user |
| budget | the validation is optional (the gate does not require it) and `optionalRuns` real optional runs are spent | stays Running |

- **A failed round** is a request that really ran and failed: not `reused`, not `refused`, not `unavailable`. A failure that is
  all inherited from the target is a pass (bw-tfwx.6) and a failure that passes on its rerun is flaky (bw-tfwx.7); neither counts.
- **Same cause** compares what a failed result's journal event records as `causes`: the signatures of its grouped causes
  (bw-tfwx.7), else, when a run names no test and shows no error, the failed command (`command: <cmd>`), else the failing test
  names. Any key in common is the same cause.
- **Rounds and budget are always enforced**; `stopOn` switches only `repeated-cause` (its default). `rounds-spent` and
  `budget-used` are accepted in `stopOn` and change nothing.
- **A stop that asks the user** writes a `validation` event with `edge: stop`, `stop` (`rounds-spent`, `repeated-cause`) and `detail`
  (the reason), then moves the bead to Waiting on the user with `waiting_reason: loop-stopped` and the reason in `failure_reason`,
  which Needs You shows as "Validation loop stopped". The request prints `refused: <reason>: stop and ask the user ...`
  (exit 2) and nothing runs.
- **Still stopped.** A request made while the bead waits with `loop-stopped` is refused again (journaled `refused`, no second `stop`).
  Once the user has answered and the bead is Running again, rounds are counted from after the stop: the user's answer is what
  gives the agent another go.
- **A budget stop** is journaled (`edge: stop`, `stop: budget-used`, the budget in `detail`) and prints `refused: the optional-run
  budget is used: N of N optional runs; a validation the gate requires still runs`. A validation the gate requires is never
  refused for the budget and spends none. The budget is never reset by a stop.
- **Order.** The check comes after the answer from a kept result (`reused` costs and counts nothing) and before the cause
  requirement of bw-tfwx.7, the push and the run.
- **No loop port, no limits.** `ValidateDeps.loop` is the real `bw`'s merge-gate settings (`DEFAULT_LOOP` when none resolve); a
  caller without it (the older unit suites) is never refused for the loop.

## Built (bw-tfwx.15): the report and the bead's own summary

`report.js --validation` ([delivery-metrics.md](delivery-metrics.md) "Validation report") reads the journal events above;
a `result` that ran now carries `durationMs`. When verify lands a bead at Ready to merge, `verifyBead` reads the bead's journal and
writes `validation_summary` (`src/dispatch/validationSummary.ts`): `rounds` (requests that ran), `failedRounds`, `reused`, the
last `stop`, and `met` / `notMet` (validations whose latest conclusive result passed / failed). It is left out when the agent asked
for nothing, and an unreadable journal never fails the verify. Tests: "validation summary" (verify.test.ts).

## Why it is built this way

- **A run Beadweaver makes at the agent's request is evidence; the request adds, never lowers.** What the gate requires at
  handoff does not change because the agent asked for a run: a request can only add a passing result the gate would
  otherwise have to produce itself, and a failing one is the agent's to fix.
- **A clean copy of the commit, never the worktree.** The same reason Build and tests runs in one: nothing uncommitted or
  untracked can make a run pass or fail. That is why uncommitted changes are refused rather than included.
- **The tree, not the commit, keys the result** ([decision](../decisions.md#a-validation-result-counts-only-for-the-exact-tree-it-ran-on-a-github-ci-result-counts-on-the-beads-own-tip-2026-12-12-bw-tfwx2-epic-bw-tfwx-d2)).
- **The kept result carries the failing tests and the log path** (`validationResults.ts`: `failingTests`, `logPath`), so a
  reused failure is as useful as a fresh one.

## Not built

The handoff gap-fill (bw-tfwx.10).

## Built (bw-tfwx.14): the session is told it can ask, and may

The dispatched and manual session instructions say how to list and ask, to give a reason, to pick the cheapest
validation that addresses the risk and to cancel a run no longer needed; a dispatched session runs `bw validate` without a
permission question (`Bash(bw validate:*)`, `src/dispatch/permissions.ts`). Text and test: [testing.md](../testing.md)
"Asking for a validation in a session".

## Demo (bw-tfwx.17): `npm run demo:capture -- validation-loop`

Three scripted beads against a stand-in for GitHub, the user pressing Start and nothing else: one breaks only on Windows
and fixes itself (the agent asks, sees the red Windows job, fixes, asks again, and verify reuses the green run), one fails
only on a test already red on `main` (verify reads "no new failures" and the session is never resumed), one fails with the
same cause twice (the loop stops; Needs You shows "Validation loop stopped" with the reason). `gh` is
`scripts/demo/fake-gh.js` (a run starts when a bead-branch commit reaches a scratch bare origin; jobs finish on the clock),
sessions are `fake-claude.js` calling the real `bw validate`; scenario data in `validation-loop-scenario.js`, runner
`run-validation-loop-demo.js`, driver `src/test/demo/validationLoop.demo.ts`, checks `validation-loop.test.js`. Output goes to
`.beads/bw-media/bw-tfwx.17/` (never committed). The Ready to merge check detail now says `no new failures (already red on
main: ...)` (`verifyCi.ts`).
