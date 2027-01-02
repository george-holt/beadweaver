# Checks, runs and their results

*(partly built, epic bw-xtbk; this page starts with bw-tbws, the run record. Everything below "Not built" is
the epic's later children.)* Plan: the epic's `epic-plan.md` and `plan.md` (untracked drafts in the main checkout).

## Words

The user sees five terms and no others: **check** (a named thing Beadweaver runs: Build and tests, Re-check, a
Scheduled check, a Post-merge check, the main baseline), **run** (one execution of a check), **step** (one command of
a run), **test** (one test inside a command) and **log** (a run's full output). Screens that use other words
(shadow run, interval check, full pass, verify) are renamed by later children; this page's code names
(`verify`, `queue`, `interval`, `pass`, `shadow`, `baseline`, `culprit`, `batch`) are the record's `check` field.

## Built (bw-tbws): every run keeps a record and a log

Every run Beadweaver starts has an id, a record and a log, kept in one place and written as the run goes:

- **Where:** `<git-common-dir>/beadweaver/runs/<id>.json` (the record) and `<id>.log` (the log), outside any checkout, so
  they outlive the temporary checkout the commands ran in. Code: `src/dispatch/runRecord.ts`; the directory comes from
  `runsDir` in `src/dispatch/verifyWorkspace.ts`. The id is `<UTC time>-<check>-<4 random>`.
- **What starts a run:** the session-end verify and the merge queue's Re-check (`gitVerifyWorkspace.run`, one run per
  verify however many commands), the queue's once-per-batch check (`gitBatchGit.run`), and every clean-checkout run
  (`runInCleanCheckout`: Scheduled checks, full passes, Post-merge (shadow) runs, the main baseline and each culprit
  search step). One change, at the points that call `runCommand`.
- **The record holds:** id, `check`, `source` (what started it), the beads under test, the commit, `state`
  (`running`, `passed`, `failed`, `stopped`), start and end times, and each command with its exit code and times.
- **The log holds:** for each command, `$ <command>`, its full output as it arrives, then `[exit N, T ms]`. It is appended
  as output arrives (`runCommand`'s `onOutput`), so it can be read while the run is still going; the record is
  rewritten at the start, after each command and at the end, so a run that fails before any test starts (a compile
  error, a command that cannot start) still leaves both. The output is the command's own, never a summary.
- **Writes are best-effort.** A failed write to the record or log never fails the check it describes.
- **The older verify log** (`verify-logs/<bead>/`, bw-fgum) is unchanged and still written for Build and tests and
  Re-check; the run's log is the same output, kept under the run's id and not deleted at the bead's cleanup.

### A Red main bead names its run, and a culprit names its steps

A bead filed from a red run carries `red_main_run` (the run id) and `red_main_log` (the log's path); the filing run is
the one that last saw the failure when the bead already existed. A bisect records, per found culprit,
`culprit_runs` and `culprit_logs` (comma-joined): the step at the culprit commit and the step at the last good commit
before it, the two runs that decided it. A step the bisect did not run (the range's end is known bad and never
run) is not named. A run that could not keep a record names nothing.

### Keeping and pruning

Old runs are removed by this rule, after every run (`pruneRuns`, `runRecord.ts`):

- **Kept:** the latest 20 runs of each check; every failed run of the last 14 days; any run still running (a run
  marked running for over 24 hours is a dead host's and is treated as old); any run an open Red main bead names in
  `red_main_run` or `culprit_runs` (`runProtection.ts`, registered by the extension host).
- **Size:** if what is kept is over 1 GB, the oldest runs go first, never a running or a named one.
- A removed run's record and log go together.

**Why one `check` per source.** `runInCleanCheckout` is told only its source (`interval`, `pass`, `baseline`, ...), not
which validation it runs, so "the latest 20 of each check" groups all runs of one source together for now; a later
child that names checks for the Checks view can pass the validation's name and the rule then applies per name.

## Open Log (bw-ubrt)

The sidebar view is **Checks** (id `beadweaver.backgroundRuns`, unchanged); its rows are named by the run's source:
`verify` Build and tests, `queue`/`batch` Re-check, `interval`/`cron`/`condition`/`manual`/`pass` Scheduled check,
`shadow`/`post-merge` Post-merge check, `baseline` Main baseline, `culprit` Culprit search
(`src/views/backgroundRunsModel.ts` `KINDS`).

- **Rows come from the run records** (`listRuns`) as well as the slot files and `runs.jsonl`. **One run is one row**
  (bw-vdam). A run writes one result line per test command, and every line with the record's source and bead, written
  between its start and 15 s after its end, belongs to that run: the row's result, duration, steps and log are the
  record's, its tiers (`unit, integration (host)`) and failing tests are the lines'. A line of a run still going is not a
  row yet. Why: one row per line gave the first tier the whole run's steps (`passed in 14s · failed at step 8 of 8`).
  A record no result line matches (a run that failed before any test
  ran, a compile error) is a row of its own, state from the record (`running`, `passed`, `failed`, `stopped`). A running
  slot takes the log of the live record of the same source and bead that started after it.
- **Open Log** is the row's click and its context-menu item, on any row that has a log. The log opens in a read-only tab
  (`beadweaver-run-log:` virtual document, `src/views/runLogDocument.ts`): there is no file to save an edit to. While the
  run goes the provider re-reads the file every second and tells VS Code it changed, so the tab grows. Only the last 8 MB
  is shown.
- **Links:** `path:line[:column]` in the log, where the path names a file in the repo (relative to the repo root, or
  absolute), opens that file at the line (`findLogLinks`, `src/views/runLogLinks.ts`). A timestamp or a name that is not a
  file is not linked.
- A row with no record (a result line older than run records, a run waiting for a slot) has no log and no Open Log.
- **Without a row** (bw-tcqa): **Beadweaver: Open Check Log…** is also in every Beadweaver view's overflow menu, on the
  Dispatch view's icon row (**Check Log**, `VIEW_ENTRIES`) and in the command palette, like the panel-opening commands.
  Run that way it lists the rows the Checks view has that keep a log, newest first, labelled as the view labels them
  (`runLogPicks`, `src/views/backgroundRunsModel.ts`), and opens the one the user picks; with none it says so. It is
  registered through the action log (`registerTimed`), is an `ACTION_CATALOGUE` entry (sidebar-only, allow-listed: a run
  is not a bead and has no panel row), and is timed as `external` (`src/metrics/catalogueLatency.ts`).

## Steps (bw-gtzc)

A **step** is one command of a run. The record gains `planned` (the commands the run means to run, written before the
first starts: `RunHandle.plan`), `commands[].logLine` (the 1-based log line of the step's `$ <command>`) and `couldNotRun`
(a reason). `runSteps` (`src/dispatch/runSteps.ts`) lists the steps in order, matching planned names to the commands that
ran in order: `done`, `failed`, `running`, `waiting` (planned, run live) or `not run` (run ended first).

- **Where plans are made:** `runInCleanCheckout` (Scheduled, Post-merge, Main baseline, culprit, with `npm ci` first when it
  runs), the Re-check batch (`mergeGit`), and Build and tests through `VerifyWorkspace.plan` (gate commands, then the
  selected integration tests once known). A run with no plan lists the commands that ran.
- **Row words:** running, `step 3 of 5: npm test`; failed, `failed at step 3 of 5: npm test`. Expanding a row lists its
  steps with state and duration; clicking one opens the log with the cursor on its `logLine` (`beadweaver.openRunLog`
  takes `{ logPath, line }`).
- **Could not run:** a command that threw (could not spawn) or a checkout that failed sets `couldNotRun`; the row reads
  `could not run: <reason>`, not `failed in …`. A command that ran and exited non-zero is `failed`.
- A step skipped because its result was reused from an interrupted verify has no entry and shows as `not run`.
- **Card word (bw-wrwc):** while a bead's Build and tests (`verify`) or Re-check (`queue`) run is live, the card, the tree
  row and the sidebar strip read `Verifying · step 3 of 5: npm test · tests 212/480`, in place of the verify-phase phrase.
  `liveRunStepWords` (`runSteps.ts`) builds the words from the run records once, and `currentPhaseWord` is the one place
  the three screens compose them, so they cannot disagree. Scheduled and other background runs do not reach a card.

## The main row (bw-dtux)

The first row of the Checks view is `main`, and says in words whether main is green and, when it is not, what is being done
(`src/views/mainCondition.ts`, pure; the tree is `backgroundRunsTree.ts`).

| Words | When |
|---|---|
| `green since a1b2c3d · 3h 00m` | The last finished run of a check on main passed and covered main's head. The commit and age are of the first pass in the streak since the last failure. |
| `checking · Scheduled check step 2 of 4` | A run of a check on main is going and main is not red. |
| `red · 2 tests · finding the culprit (step 3 of 6)` | An open Red main bead exists, or the last run on main failed. The count is the open Red main beads' tests; with none filed yet the row names the failed check. |
| `red · 2 tests · bw-xxxx is fixing it` | No culprit search is going and a Red main bead is `in_progress`; otherwise `no bead is fixing it yet`. |
| `not checked since a1b2c3d` / `not checked yet` | The last check covered an older commit than main's head, or nothing has run. |
| `no runner · GitHub CI did not check a1b2c3d` | GitHub had no runner for jobs on main's head ("No runner" under GitHub CI below), and no check on this machine covered it. |

"A check on main" is a run whose source is `shadow`, `post-merge`, an interval/cron/condition/manual trigger, `pass` or
`baseline` (`MAIN_SOURCES`). Main's head is the merge queue's last landed tip. Red expands to each failing test with
`Red main bead <id> · culprit <bead>` (`culprit commit <sha>` when no bead landed it, `culprit not found yet` before the bisect).

**GitHub CI on main counts too** (bw-mdbx), from the same reading the view's CI rows come from, so a machine that checks
main only on GitHub does not read `not checked` forever. A commit's workflow runs are taken together: any failed reads
`red · GitHub CI failed`, else any unfinished reads `checking · GitHub CI`, else any with no runner reads `no runner`, else
any passed is green; cancelled runs alone say nothing. A commit with no runner neither ends nor starts a `green since` streak. Only main's head decides red or checking. A failed or running check on this machine still wins. When a
passing check on this machine covers the head, the row reads from the local runs; when only CI covers it, the `green
since` streak is CI's own commits, stopping at a failed one or a failed local check. The row follows the CI reading, so
it is as fresh as that: a hidden Checks view reads nothing ("GitHub CI" above).

- **A culprit search is one run** (`src/dispatch/culpritSearch.ts`, `check: culprit`): one step per commit tested, named
  `test <sha7>`, one log holding every step's output. The run is made at the first commit tested, so a search with nothing to
  bisect leaves no record. A step whose tests fail is a bad commit, not a failed search: the run ends `passed`. The search's
  steps all share one run id, so a Red main bead's `culprit_runs` and `culprit_logs` name it once. The result lines the tested
  commits write to `runs.jsonl` are not rows (`backgroundRunRows`): the search is the row.
- **The Failed group** (`splitFailed`) holds a failed run while it is still wrong. It leaves when a later run of the same
  check (same kind and tiers or command; a pass that ran more tiers counts) on the same target (the bead, or main with none) passes, or when its bead is merged
  or closed (`settledBeadsOf` reads closed beads too). Rows that leave stay in the list below it.
- **Status bar:** `main red` is a segment of the one status bar item (`mainStatus.ts`, first in the order), present only while
  main is red. With no other segment offering an action, selecting the item opens the Checks view at once; with others it
  joins the quick pick as `Show Checks`. The item is still off by default (`beadweaver.statusBar.show`).

**Why red is read from beads first.** Run records say a check failed but not which tests; the Red main beads are the one
place the failing tests, their culprits and who is fixing them already meet, so the row reads them. A failed run whose
bead is not filed yet still reads red, so the row never says green over a failed check.

**A row red only from beads says how old the failure is** (bw-ghwn): `red · 2 tests · no bead is fixing it yet · newest
failure 30h 00m ago`, from each bead's `red_main_seen_at` (stamped at each filing; a bead without one counts from its
creation). A failed run or a failed CI run on main's head is current, so no age is added to those.

**A Red main bead closes as soon as main is shown to pass its test** (bw-ghwn). It is read after every run on main
(scheduled, full pass, shadow, main baseline) and after every merge, from the checks the landed bead passed (its
`verify` and queue lines in `runs.jsonl`, newest commit, whole-suite commands that passed). A bead closes when any of
these holds and its test is not among the failures (a quarantined failure counts as one):

- the run is of the bead's own tier (`red_main_tier`);
- a command that passed is the one that last failed the test in the run log (rotated logs included), so a bead with no
  tier closes too;
- the run's runner names the test passing and the bead has no tier. When the runner names passing tests at all, a test
  it does not name is not shown fixed;
- the test is gone from main: a title ending `(<file>)` whose file was deleted or no longer holds the name. A file with
  computed test names, and a title naming no file, are never judged gone.

A `github-ci` bead is closed only by CI's own run or by its test being gone: a local pass says nothing of CI's machines.

**Why.** On 2026-12-10 the row read red over a green main for weeks: eight beads had no tier and no scheduled check ran,
though merge checks had passed their tests. A wrong close costs little, since the next failing run files the test again;
a false red costs the user an investigation.

## Failed tests under a step (bw-nabw)

A failed step expands to the tests that failed in it (`stepTestsFor`, `src/views/backgroundRunsModel.ts`), each marked
**new with this bead** or **already red on main** (named by an open Red main bead, the same rule as a run's own failures).

- **Two sources** (`src/dispatch/stepTests.ts`): JUnit XML the step's runner wrote (`parseJunit`: node --test, mocha and
  pytest dialects; a `<failure>` or `<error>` counts, a skip does not), read by `runInCleanCheckout` from the temporary checkout
  right after a failed command and kept on the record as `commands[].failedTests`; and, for this repo, the run log's own
  `runs.jsonl` lines (`logFailuresForStep`: same run source, the step's command, ended while the step ran), so no JUnit file is
  needed. JUnit wins when both exist.
- **Cap:** the first 20 are listed, then `and N more failed tests`.
- **No results:** a failed step with neither source reads `Beadweaver has no test-level results for `<command>``.
- **Where a command writes its results:** the project setting `testResultsPaths` (`{ "<command>": "<path in the checkout>" }`,
  local and global layers only). A command not named is looked up at `junit.xml`, `test-results/junit.xml`,
  `reports/junit.xml`, `test-report.xml`. A path leaving the checkout is ignored.
- Only runs started through `runInCleanCheckout` (Scheduled, Post-merge, Main baseline, culprit) keep JUnit results; Build and
  tests and Re-check show failures from the run log.
- **Passing tests too (bw-nstj).** `runInCleanCheckout` now reads the JUnit file after every command, not only a failed one, and
  returns `results` (`TestResult`, `src/dispatch/testResults.ts`: `id`, `outcome` passed/failed/skipped, `file` when the runner
  writes it, `message`: the shape VS Code's Testing API takes) and `passingTests` (a name that also failed in another command is
  left out). The record keeps them as `commands[].testResults`. A shadow run keeps its `results` per bead (`ShadowRuns.resultSets`,
  `passingTests`); `closeFixedRedMain` closes a red-main bead only for a test named in `passingTests` when the run has any
  (a renamed or unrun test is not shown fixed), and otherwise falls back to "not among the failures" (bw-xbqv).

## Runs on the bead panel (bw-vezu)

The bead panel has one **Runs** list: every run Beadweaver started for the bead, oldest first, in two groups, **Merge gate**
(Build and tests, Re-check, the AI review) and **After merge** (each run on main that covered the bead's commit). It replaces the
panel's separate Verify and AI review sections. Model `src/views/beadRunsModel.ts` (pure), page `src/views/beadRunsHtml.ts`,
reads `src/views/beadRunsSource.ts`.

- **Which runs:** a run record whose `beads` names the bead and whose check is a gate check (`verify`, `queue`, `batch`) is
  Merge gate. After the bead has merged (`merged_commit` recorded) a run on main is After merge when its `beads` names the
  bead, or when its `commit` contains the bead's `merged_commit` (`git merge-base --is-ancestor`, asked for the newest 40
  distinct commits only). A run covering several beads reads `covers N beads` from its record's `beads`.
- **Each row** says its state in words (`passed in 4m`, `failed in 1m`, `running 3m`, `could not run: <reason>`) and, for a run
  with steps, the step words of the Checks view (`failed at step 3 of 5: npm test`), so a failed run shows its failed step with
  no click. A failed, live or could-not-run run starts open, listing its steps as the Checks view does.
- **Folded in:** the log opens from the run's row (and a step opens it at its line); the AI review is a row in the gate group
  with its findings beneath it; a bead whose `verify` metadata has no run record (older than run records) keeps one Build and
  tests row from that metadata, and one with a record gets the verify verdict and checks line under the record's row.
- **Keyboard:** the list is a `role="tree"`; arrow keys move, Right/Left open and close then step in and out, Enter opens the
  log (or opens/closes a group). The rules are one function (`TREE_MOVE_SOURCE`) that the page's script embeds and the unit
  tests run, so what is tested is what the page runs.
- **Show All Runs for This Bead** (`beadweaver.showBeadRuns`) is on a Checks row that names a bead; it opens that bead's panel
  scrolled to the list with the first row focused.
- **The page is not trusted with a path:** a row's `openRunLog` message is honoured only for a log the host read for this bead.

### Why

The list reads the run directory, not `runs.jsonl` or the verify metadata alone: the record is the one place that holds the
steps, the log and the commit a run covered. A separate list for After merge was not needed: the same records, told apart by
their check, answer "did main stay green after my commit".

## GitHub CI (bw-uwjy)

GitHub's workflow runs appear in the Checks view as **GitHub CI** rows beside Beadweaver's own. `landChecks.ts` still reads only
the names and conclusions of the checks on one commit while a land waits; `src/dispatch/githubCi.ts` reads the runs themselves
through `gh` behind the `CiHost` seam.

- **Reading:** `gh run list --limit 20 --json ...` for the runs, then `gh run view <id> --json jobs` for each of the newest 8. That list is for display only: the Merge gate and a validation waiting on a commit's run read by commit
  (`gh run list --commit <sha>`, bw-gnmj), so a tip whose run is older than the newest 20 is still found.
  GitHub's `status` and `conclusion` become one state (`running`, `waiting`, `passed`, `failed`, `stopped`; `skipped` and
  `neutral` count as passed, as `landChecks` does).
- **Cancelled jobs (bw-xqev):** a job cancelled after it started reads `cancelled · 25m`. One cancelled while still queued reads
  `not run`, with no duration: `gh` gives it a `startedAt` (when it was queued) but no steps, which is how it is told apart.
- **No runner (bw-fkms):** a run GitHub concluded `failure` in which every job passed or was cancelled with no steps reads
  `CI · no runner`, not `failed` (`redForNoRunner`), and is not in the Failed group. The user's remedy is to rerun it on
  GitHub. One job that ran and failed, or was cancelled after it started, keeps the run `failed`. A run a person or a newer
  push cancelled concludes `cancelled` and reads `stopped`, though its queued jobs look the same. To know which it is, the
  jobs of every failed run listed are read, also past the newest 8 (kept until the run's `updatedAt` moves). The Merge gate
  and a requested validation still treat such a run as not passed.
- **Rows** (`src/views/githubCiModel.ts`): the latest 3 runs on the main branch and the latest run of each workflow on each
  `bead/<id>` branch; a run on any other branch is not listed. A row is named by its workflow, a bead branch's run names its
  bead, and its jobs are its steps (`step 2 of 3: test`, `failed at step 2 of 3: test`). `ciRunsForBead` and `ciChecksForMerge`
  (only where `requireChecks` is on) are the bead's GitHub runs for the bead panel's Runs list and the Merge screen's checks
  table. A row from before today, in the user's time zone, also says its date (`failed in 25m · Dec 17`, with the year once
  it is another year's; bw-drtw): these rows stay however old the run is, unlike Beadweaver's own, which leave after 6 hours.
  **Not wired yet:** the Runs list (bw-vezu) and the Merge screen table (bw-uerb) landed without it; each reads these
  functions when GitHub runs are added to it.
- **Open on GitHub** (a row's click, and a job's when it passed) opens the run's or job's page in the browser, https only.
  **Open Log** on a failed job runs `gh run view <run> --job <job> --log-failed`, writes the text to a file under the
  temp folder and opens it in the same read-only tab as any run log. A fetch that fails is written into that file as one line, so
  the tab says why.
- **gh missing or signed out:** one row at the end of the view says so (`GitHub CI: gh is not installed`, `... gh is signed out
  (gh auth login)`, or what the failure was). It is a row, never a message that pops up.
- **When CI is read (`CiWatcher`, bw-txze):** GitHub is read when the user opens the Checks view (at most once in five
  minutes) or presses Refresh GitHub CI. While the view is **visible**, a 20 s timer then re-reads when (1) the last reading
  held a run that has not finished, (2) the local main head moved (a queue merge pushed it: read at once, and again each
  tick, up to nine, until a run for the new head is listed, as GitHub lists a push's run a few seconds late), or (3) five
  minutes passed since the last read, which catches runs from pushes made elsewhere and scheduled workflows. A **hidden**
  view reads nothing, and gh unavailable still costs one read per trigger. Why not poll constantly: GitHub is not asked
  whether anything started more often than that; the main-head check is a local git call.

## Merge screen checks (bw-uerb, bw-xyyk)

The **Checks section** of the Merge form (`checksSection`, `src/views/decisionHtml.ts`) is the **Checks row** of the For review group, under Acceptance criteria and Handoff
(bw-dckx, [layout](conventions.md#decision-screen-bw-jmqz5)); it is not criterion #0. Folded, it is one line: a pass / fail bar
with the test counts of verify's command runs, the steps not run, "out of date" when the branch moved, and the number of
earlier attempts. It is already unfolded when the latest check failed, is out of date or recorded nothing, and the decision
block names that under Before merging. Unfolded, it is everything below. It lists every attempt of the Merge gate's checks that ran for the bead, oldest first
(`src/views/mergeChecksModel.ts` `mergeChecksOf`): each Build and tests run (`verify`) and each Re-check run (`queue`/`batch`), from the run
records (`listRuns`, filtered to the bead by `DecisionPanel`).

- **One verdict line leads** (`verdictOf`): the check that counts is the newest non-skipped attempt of either check, so a Re-check that
  failed after Build and tests passed is the verdict. It names the state, when it ran (date and time, in the user's zone), the
  commit and, when the branch has moved, that. A failed verdict is never followed by the gate's "Verified: ... (6 of 6)" summary
  (`checkSummary`, stored on the bead at the last verify): that line shows only under a verdict that did not fail. Why: the stored summary
  is from an earlier verify, and the form once read "6 of 6" over a red Re-check.
- **One card per attempt**, not a table row. The header line is a fixed set: name, state, when (`startedAt`), commit, duration,
  `counts` or `earlier attempt`, `stale`, Open Log. The body is the state in words, the failing tests, and the steps in a fold. The
  card has the anchor `run-<id>`, which a criterion's evidence links to.
- **Commit and stale.** A run's record carries `head` (the bead branch's tip it tested, bw-xyyk) beside `commit` (the temporary merged
  checkout's HEAD, on no branch). The card shows `head` (else `commit`); it is `stale` when `head` differs from the branch tip
  the panel reads at render (`DecisionPanelDeps.branchTip`). A record with no `head` is never marked stale: unknown is not stale.
- **A failed check names its failing test** and the first line of its assertion message (the step's `failedTests`, from the runner's
  JUnit file), and its step command is collapsed (`collapseCommand`): `run-selected.js host (22 files)`, the full command in the
  tooltip; the log has all of it.
- **A run past `STALLED_RUN_MS` (one hour) still marked running reads "stopped responding"**, not "running 3h 29m": a command is
  killed after ten minutes, so an hour with no end is a host that died.
- **Counts are the runner's own summary** (`runnerCounts`, `src/dispatch/verify.ts`): node:test's `ℹ pass N` / `ℹ fail N` lines plus
  mocha's `N passing` / `N failing` lines stamped with our reporter's elapsed time (`[  N.Ns]`), each summed, so a command with both
  halves reports both (bw-ubpg). With neither, mocha's last `N passing` and the `N failing` line after it. A test of the extest
  reporter prints a fake failing spec into the log of the run that tests it; those lines are fixture output and are not counted (the
  form once read "2 failing" and "8810 failing" under an exit 0). A run that exits 0 yet counts failures is flagged "exit 0, inconsistent: the output counts N failing" in the command runs
  table and on a criterion's rerun line, never shown as a plain exit 0.
- **Evidence links to its run.** A criterion's `check.command` links to the newest gate run whose commands include it (`runLink`), else
  to an agent run of it, labelled "agent run, not evidence". A command that no record names links nowhere. A trailing `2>&1` is not
  part of the command (`normalizedCommand`).
- **Each card** has Open Log in its header; its steps open the log at their first line as the Checks view shows them (`runSteps`). Open Log posts
  `openRunLog`; the panel opens only a log path its last render listed for the bead.
- **A check that did not run says why.** A Re-check skipped because the merged tree is the one Build and tests passed has no run
  record; its row comes from the recorded `rerun` result (`skipped`, `skipReason`) and reads "skipped: same tree as Build and
  tests" (the recorded text says "verify", a word the user does not see, so `skippedWords` rewrites it). It has no steps and
  no Open Log.
- Every attempt is listed, so a failed one that sent the bead back is not lost behind the pass that followed; the whole of the bead's runs, including after-merge ones, is the bead panel's Runs list ("Runs on the bead panel" above).
- GitHub CI runs are not in this table yet: `ciChecksForMerge` (GitHub CI, above) is ready for it; wiring it is open.

## Validation results (bw-tfwx.2)

`src/dispatch/validationResults.ts` keeps what a validation said about one exact tree of files, so the same code is not
validated twice. One file per result under `<git-common-dir>/beadweaver/validation-results/`: the validation's name, the
git tree id it ran on, who asked (`requestedBy`), the state (`passed`, `failed`, `cancelled`, `stopped`), the commit, the
beads, the run id and a cancel reason.

- **Lookup** (`lookupValidationResult(dir, name, tree)`) returns the newest `passed` or `failed` result on exactly that
  tree; another tree, another name, or only a cancelled or stopped run returns nothing. A cancelled or stopped run is kept
  but never answers a lookup, and a `passed` result carrying a cancel reason is kept as `cancelled`: it is never a pass.
- **Pruning** (`pruneValidationResults`) removes results older than 30 days, except the newest result naming each open bead.
- **A GitHub CI result counts on the bead's own tip**, not merged with the target; every other result counts only for the tree
  it ran on. ([decision](../decisions.md#a-validation-result-counts-only-for-the-exact-tree-it-ran-on-a-github-ci-result-counts-on-the-beads-own-tip-2026-12-12-bw-tfwx2-epic-bw-tfwx-d2).)
- **The run record gains four fields** (`runRecord.ts`): `validation`, `requestedBy`, `cancelReason` (on a run that ends
  `stopped` through `RunHandle.cancel`) and `runnerWaitMs` (`RunHandle.setRunnerWait`). No caller sets them yet; later
  children of bw-tfwx do.

## Not built

Failed-test rows and the Test Results import are later children of
bw-xtbk; none changes the record's file layout above except by adding fields.

## Session capture

*Finding, bw-yqdj, 2026-12-08. Measured, not built.*

**Question.** The session study found 56% of an agent's validation output is filtered before the tool
returns and 17% runs in the background, so the log and the true exit code must be taken at the process.
Can a kit hook do that with the agent doing nothing different?

**Answer: yes, in all four cases** (Bash and PowerShell, foreground and background). A `PreToolUse`
hook (matcher `Bash|PowerShell`) answers with `updatedInput.command` rewritten so the recognised
command runs through a wrapper. The kit already uses the same mechanism (`kit/hooks/bd-claim-guard.js`,
`allow()`, bw-tbxz), so it is a known path, not a new one. The wrapper runs the command, writes the
full log and a record with the command's own exit code, prints a short summary and exits with the
command's code.

| Case | Real session | Wrapped | Agent saw | Record |
|---|---|---|---|---|
| Bash, foreground | [case 1](../demos/bw-yqdj/case1-bash-foreground.md) | yes (`input_changed=true`) | the summary, through the agent's own `tail -n 3` | exit 3, 42 lines |
| Bash, background | [case 2](../demos/bw-yqdj/case2-bash-background.md) | yes, `run_in_background` kept | the summary in the task's output file | exit 3, 42 lines |
| PowerShell, foreground | [case 3](../demos/bw-yqdj/case3-powershell-foreground.md) | yes | the summary, and "Exit code 3" | exit 3, 42 lines |
| PowerShell, background | [case 4](../demos/bw-yqdj/case4-powershell-background.md) | yes, `run_in_background` kept | the summary, `[exited with code 3]` | exit 3, 42 lines |

Each was a real `claude -p` session (haiku) in a scratch directory whose project hooks were the spike
in [docs/demos/bw-yqdj/spike/](../demos/bw-yqdj/spike/hook.js), against a stand-in test command that
prints 41 lines, fails one, and exits 3. In every case the agent's own `| tail -n 3` or
`| Select-Object -Last 3` was left in place, and the record still held all 42 lines of the unfiltered
output and exit 3.

### What the agent sees

- The command it typed is not what ran: the tool call shows `input_changed`, but the agent's transcript
  still holds its original command. It never needs to know about the wrapper.
- It sees the wrapper's summary where the command's output would be: counts, each failing line, the
  path of the full log. A filter the agent added afterwards (`tail`, `Select-Object`) applies to that
  summary, not to the log, so a three-line tail still shows the verdict and the log path.
- **The tool's exit code is still the agent's own pipeline's.** In Bash the pipeline's code is `tail`'s:
  the agent reported "exit code 0" for a run that exited 3 (cases 1 and 2), and said so, reading the
  true code from the summary. In PowerShell the tool reports the wrapper's code (3), because the
  wrapper is the last native command run (cases 3 and 4). The record, not the tool result, is where the
  true code lives; keeping the tool's code unchanged (child 9, criterion 3) needs `set -o pipefail` or
  the hook to rewrite the pipeline's tail, and was not tried here.

### What the spike found that the build must handle

1. **Recognising the command by text is the fragile part.** The first attempt split at `&` and ran
   `node t.js 2>` (`1: command not found`, see case 1). The product hook needs a real shell-word
   parse, not a regex, and must fail open: a command it cannot parse runs unchanged and unrecorded.
2. **Only the recognised stage is wrapped.** In `node t.js 2>&1 | tail -n 3` the wrapper replaces
   `node t.js 2>&1`, so the log is the unfiltered output and the agent's filter stays its own. Wrapping
   the whole pipeline would record only the filtered output and the filter's exit code, which is the
   problem being solved. A command run through a script or `npm test` (which spawns the runner) is
   recognised by the configured pattern, not by parsing inside it.
3. **PowerShell needs `; exit $LASTEXITCODE`.** `pwsh -Command "node t.js 2>&1"` exited 1 with a failing
   native command's stderr merged; the record said exit 1 until the wrapper ended with
   `exit $LASTEXITCODE`.
4. **Not measured here:** a command the agent sends with its own `&` or inside `bash -c`, a wrapper
   killed mid-run (a timeout or a stop), long runs (the background cases ran 3 s), and subagent
   sessions (they carry `agent_id` in the hook input). The 56% and 17% figures came from the study,
   not from this spike.

### What to build

Nothing needs a replacement design: child 9 (bw-mzwa) proceeds with a hook-rewritten wrapper for all
four cases. Its open point is the tool's exit code under a Bash pipeline (above): the wrapper cannot
change what `tail` returns, so the criterion "the command's exit code is unchanged" holds for the
unpiped command, and for a piped one the true code is in the record and the summary.

## Built (bw-mzwa): an agent's checks keep their log and true result

*(Built; the hook is registered by `kit/settings.fragment.json`, so a repo gets it on its next kit install.)*

- **Hook:** `kit/hooks/session-run-capture.js` (`PreToolUse`, `Bash|PowerShell`). In a bead worktree (branch
  `bead/<id>`) it answers a recognised command with `updatedInput.command` rewritten; otherwise it says nothing.
  `BW_SESSION_RUNS=off` turns it off.
- **Recognised** (`kit/hooks/lib/session-run.js`): a configured check command (`gateCommands` in the project's local
  settings, or a command starting with one), a command that starts a recognised runner (`npm test`, `npm run test*`,
  `check:*`, `lint*`, `compile`, `node --test`, `node <file>.test.js`, mocha, jest, vitest, tsc, eslint, c8, pytest,
  `go|cargo|dotnet test`), or a pattern the project declares in `.claude/kit/config.json` `checkPatterns` (`*` matches
  any run of non-space characters, so `node kit/test/test-*.js` covers every kit test file). **Demo commands and every
  other command (git, bd, file listing) leave no record** unless the project declares them.
- **Only the recognised stage is wrapped**, read with the kit's shell parser for Bash and the quote-aware split for
  PowerShell. In `npm test 2>&1 | tail -n 3` the wrapper replaces `npm test 2>&1`, so the log is unfiltered and the
  agent's own `tail` filters the summary; a trailing `&` and `run_in_background` are untouched.
- **Fails open.** The hook rewrites nothing, and the command runs as typed, when it cannot read the command, when it holds
  a substitution, a nested shell or an inline script, when a recognised stage writes standard output to a file, or when
  any stage is neither a check nor a read-only companion (`tail`, `head`, `grep`, `cd`, `git status|diff|log|show`,
  `bd show|list|ready`, `Select-Object`, ...). That last rule is a security one: the rewrite is answered `allow`, which
  skips the user's permission prompt for the whole command, so it may only be given for a command that cannot do
  anything else.
- **Wrapper:** `kit/scripts/session-run.js` runs the command in the tool's own shell (`${BASH:-bash}`, or `pwsh` then
  `powershell` with `; exit $LASTEXITCODE`), merges stderr into stdout at the file descriptor in Bash so the log keeps the
  order the command wrote, appends the full output to the log as it arrives, and exits with the command's code. If it
  cannot write a record it still runs the command and says "not kept".
- **Record and log:** `<git-common-dir>/beadweaver/runs/<id>.json` and `<id>.log`, the same shape and folder as a run
  Beadweaver starts (above), with `check: "session"`, `source: "agent"`, `agent: true`, the bead, the commit, the session
  id, and `recognisedAs` (`configured`, `runner` or `declared`). It is outside every working tree, so a Stealth repo's
  team tree gets nothing (`scripts/kit/stealth-contract.test.js`). The record's `commands[0].exitCode` is the command's
  own, whatever the agent piped it through; `state` is `passed`, `failed`, or `stopped` when the wrapper was signalled.
- **What the agent sees** (`kit/hooks/lib/run-summary.js`): `[beadweaver] <command>: exit N after S s; P passed, F failed`,
  one `FAILED <name>: <message>` line per failed test (the first 20, then "and K more failed"), and last
  `[beadweaver] full log: <path> (<n> lines)`. The counts and failures are read from node:test (TAP and spec), mocha,
  jest, pytest and tsc output; an unknown runner shows the lines that look like failures, or says none could be read.
- **The tool's exit code.** Unpiped, it is the command's own (the wrapper exits with it). Piped in Bash it stays the
  agent's own pipeline's (`tail`'s), exactly as without the wrapper: the hook does not add `set -o pipefail`, which
  would change what every piped command returns. The record and the summary carry the true code.
- **Never evidence.** These runs are shown to the user as the agent's and never stand in for Build and tests or Re-check
  (the epic's decision). Showing them is "The agent's runs" below (bw-dnek).

**Why only a bead worktree.** The record names the bead it belongs to by the branch, which needs no `bd` call in a hook that
runs on every shell command; a session in the main checkout has no bead to attribute a run to.

**Not measured:** the agent's own `bash -c`, a wrapper killed by a timeout on Windows (a hard kill gives no signal to catch:
the record then stays `running` until pruning treats a run over 24 hours old as abandoned), subagent sessions, and the
share of piping after this lands: `node scripts/metrics/session-runs.js --since <date>` reports it beside the 56%.

## The agent's runs (bw-dnek)

What the agent ran in its own session (the records of "Built (bw-mzwa)": `check: "session"`, `source: "agent"`, `agent: true`) is
shown in four places, always as the agent's and never as a check. Reading: `src/dispatch/sessionRuns.ts` (pure).

- **Bead panel, Runs list.** A third group headed **Run by the agent, not evidence**, after Merge gate and After merge, only when the
  agent ran something. One row per command: the command as code, its state and time in words (`passed in 4s at 14:02`,
  `running 12s since 14:02`). A command run more than once is one row with its counts and last time (`14 runs: 4 failed, then 10
  passed, last 21:09`; a trailing `2>&1` is the same command) that starts closed and expands to each run, each opening its own log. The group never mixes with the gate's runs: `beadRuns` drops agent
  records before it picks Merge gate and After merge (an agent record names the bead, so After merge would otherwise take it).
- **Card word.** An `in-session` or `retrying` bead whose agent has runs going reads `Working · 2 runs in progress` on the card,
  the tree row and the strip (all three go through `currentPhaseWord`), background runs included. It replaces the agent's own
  phase word, as the verify step does, and stays below "fixing" and "waiting". The count comes from `liveAgentRuns`
  (`src/dispatch/liveAgentRuns.ts`), which opens only the wrapper's records (`*-session-*.json`) touched in the last day on each
  store refresh, and turns the store's short poll on while one runs.
- **What the session saw.** A failed test in a Checks row of Beadweaver's own run carries one more phrase after "new with this
  bead" / "already red on main": `passed in the session at 14:02`, `failed in the session too`, or `never run in the session`.
  It is read from the agent's logs for the same bead (the last megabyte of each), by the newest agent run whose log names the test
  with a pass or fail mark (`testOutcomeInLog`: node:test/mocha `✔ ✖`, TAP `ok`/`not ok`, jest `✓ ✕`, pytest `PASSED`/`FAILED`);
  none names it, so it was never run. A log that cannot be read says nothing was seen, which reads as "never run". It changes no
  verdict and no notification.
- **A run past its timeout.** A record still `running` after `STALLED_RUN_MS` reads `stopped responding (started 19:01, no end recorded)`
  and is not counted as in progress (bw-xyyk).
- **Merge screen.** Below the check cards, one collapsed `<details class="agent-runs">` summarised in one line
  (`Run by the agent, not evidence: 5 runs: 3 passed, 2 failed`), listing the folded commands and each run's log.

**Not evidence, enforced by shape.** `mergeChecksOf` takes the gate's own checks by name (`verify`, `queue`, `batch`) and never an
agent record; the unit test "the code that decides a verdict never reads the agent's records" fails if `verify*`, `mergeQueue*`,
`mergeGit*`, `landChecks*` or `mainBaseline*` import `sessionRuns`. A session run that passed on the same tree does not skip or shorten
Build and tests or Re-check.

**Why.** The agent chooses what to run, when and on which state of its worktree. A recorded pass is a true fact about the session
and so the one most tempting to reuse as a verdict; the heading and the separate group keep it from being read as one.

**Limits.** A bead that has no wrapper installed (a repo that has not taken the kit's hook) has no agent runs, so every failed test
reads "never run in the session" there. The card count is only as fresh as the store's poll.

## Test Results

*Finding, bw-krkw, 2026-12-08. Measured, not built; the bridge is bw-hxaa.*

**Finding (bw-krkw, 2026-12-08): yes.** A finished run's failed tests can be shown in VS Code's Test Results
panel, with message, expected and actual values and a jump to source, and without becoming runnable from
Test Explorer. Nothing needs an engine bump past the current `engines.vscode ^1.90.0`; one refinement (the
structured stack) needs 1.93.

A *finished run* is one Beadweaver did not start from VS Code: its results are read from a file afterwards
(the run log, `test-results/runs.jsonl`, or later a JUnit file).

### What was confirmed

| Point (run-detail draft R3) | Result | Evidence |
|---|---|---|
| One controller, no run profile: the items have no Run button and `testing.runAll` starts nothing | Confirmed. `createRunProfile` is never called, and `testing.runAll` resolves without a run on the controller. | `src/test/suite/importFinishedRun.test.ts`, "the items cannot be run from Test Explorer" |
| Import finished results: `createTestRun(new TestRunRequest([root]), name, true)`, then `appendOutput`, `started`, `failed(item, message, ms)`, `end()` | Confirmed: every call returns without error in a real extension host (VS Code 1.149.1). The API's own doc for `createTestRun` says it "may also be called if a test run is detected externally", and `persist` is for results "coming from a file already saved externally". | same file, "a failed test is shown with message, expected and actual values and a source location" |
| Message, expected and actual: `TestMessage.diff(message, expected, actual)` | Confirmed: `expectedOutput` / `actualOutput` carry through. A failure with no values is a plain `TestMessage`. | same test |
| Jump to source: `TestMessage.location`, `TestItem.uri` and `range` | Confirmed on the message and item objects. | same test |
| `TestMessage.contextValue` and `testing/message/context` (draft's "to confirm") | Declared in `@types/vscode` from 1.86 (the earliest release probed), so inside 1.90. The menu itself is not exercised by this spike. | probe of `@types/vscode` 1.86-1.95 (below) |
| `TestMessage.stackTrace` | **Needs VS Code 1.93.** Absent in 1.90 to 1.92. Before 1.93 the stack goes in the message text and `location` is the first frame. | same probe: `stackTrace` and `TestMessageStackFrame` first appear in 1.93.0 |
| The command that reveals a run in Test Results | `testing.showMostRecentOutput` is registered and runs without error (1.149.1). A command to reveal a *specific older* run was not looked for; the bridge's "already imported" reveal (draft R3) is still open. | "the commands the bridge would use exist in this VS Code" |

Probe of the declarations (`npm pack @types/vscode@<v>`, then a search of `TestMessage`): `expectedOutput`,
`actualOutput`, `location`, `contextValue` and `createTestRun(request, name?, persist?)` are declared in every
release from 1.86 to 1.95; `stackTrace` and `TestMessageStackFrame` only from 1.93.

### What this does not establish

- **How it looks.** No stable API reads back what Test Results rendered, so the host test proves the calls
  are accepted and the objects carry the fields, not the pixels. The first child that builds the bridge
  (bw-hxaa) must show a screenshot of a failed test in Test Results.
- **VS Code 1.90 itself.** The suite runs in the newest stable VS Code the test downloader resolves (1.149.1).
  The 1.90 claim rests on its type declarations, not a run in 1.90.
- **The record has no expected and actual values today.** `failureDetail` in `scripts/test-log.js:261-266`
  keeps `{ test, message, stack? }` only. The import can show a diff only when the runner's error carried
  `expected` and `actual` (node's `AssertionError` does, and so does mocha's); `failureDetail` has to record
  them (clipped, like the message) before the bridge has anything to diff. Until then Test Results shows the
  message and the stack frames.
- **The stack is text.** The record keeps stack lines as `at fn (path:line:col)`. The bridge parses the first
  frame inside the repo for `location`, and for 1.93+ may build `TestMessageStackFrame`s from the same lines.
- **Replacing runs.** Results are shown per run, newest first, and persist across reloads (`persist: true`).
  Nothing here tested the reload, or how many persisted runs VS Code keeps.

### Built (bw-hxaa): failed tests in Test Results

*(Built.)* A failed test row under a step (`backgroundFailure`) opens in Test Results when clicked, and has two menu verbs.

- **Click: Show in Test Results** (`beadweaver.showFailedTest`, `src/views/failedTestResults.ts`). One controller
  (`beadweaver.failedTests`), **no run profile** (the host test "no run profile" pins that `createRunProfile` is never called and
  `testing.runAll` starts nothing of Beadweaver's). Imported only on the click, never on a poll: a root named like the run, the
  test under it with the file and line of its first stack frame in the repo, a persisted run, `failed(item, message)`, then
  `testing.showMostRecentOutput`. A second click on the failure last shown reveals it instead of importing again. The message is
  `TestMessage.diff` (expected and actual) when the run log recorded both, else a plain message; `stackTrace` is set where the host
  has `TestMessageStackFrame` (1.93+), and `location` is the first repo frame everywhere.
- **Go to Test** (`beadweaver.goToFailedTest`; the row's `contextValue` is `backgroundFailure.source` when the record kept a stack):
  opens the first stack frame inside the repo (`firstRepoFrame`, `src/dispatch/failureDetail.ts`; node internals and `node_modules`
  are skipped) at its line. A stack that names no file in the repo shows one message and opens nothing.
- **Copy Failure** (`beadweaver.copyFailure`): the test's title, its message and its first three stack frames
  (`copyFailureText`) on the clipboard.
- **Where the detail comes from.** `failureDetail` (`scripts/test-log.js`) now also records `expected` and `actual` (from
  node's `AssertionError` and mocha's, text, clipped to a quarter of `FAILURE_DETAIL_MAX` each); `FinishedRun.failures` reads them
  with the message and stack, and `logFailuresForStep` hands them to the row. **A JUnit step's failures carry only the name and
  message** (the dialects do not agree on a stack), so those rows open in Test Results with a message and no location, and offer
  Copy Failure but not Go to Test.
- **Limits.** The stack's paths are those of the checkout the run used: a shadow or baseline run's deleted clean checkout leaves a
  path Go to Test cannot open (it says so); a run on a bead's worktree or on the repo opens. No screenshot of the rendered panel: no
  stable API reads it back (above).

### If it could not be done

It can, so no fallback is built. The fallback the run-detail draft names (D1) stays the fallback if the
bridge's footprint in Test Explorer proves unacceptable once it is built: Beadweaver's own run page, a webview
with the same header, failures and files. Nothing in the finding above changes the run records or the log.

### Why

The draft proposed the Testing API because a custom page would be a weaker copy of Test Results (diff view,
peek, output, persistence, theming and accessibility are VS Code's). The spike's question was only whether a
controller with *no run profile* is still allowed to show results. It is: the API treats a profile as the way a
user starts a run, and results as something an extension may report whenever it learns of them.
