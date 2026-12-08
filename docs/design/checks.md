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

## Not built

The Checks view and Open Log (bw-ubrt), steps on the screen (bw-gtzc), the card words, the main row, bead panel list,
Merge screen table, agent-run capture, failed-test rows, Test Results import and GitHub CI rows are later children of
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
