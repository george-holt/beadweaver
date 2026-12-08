# Checks: what ran, how far, and why it failed

Epic bw-xtbk. This page holds only the section below until bw-tbws (child 1) writes the rest.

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
