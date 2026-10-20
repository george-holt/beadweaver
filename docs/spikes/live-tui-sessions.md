# Spike: live Claude Code sessions in hidden VS Code terminals (bw-eptd.1)

Run 2026-10-19/20 against a real VS Code (`@vscode/test-electron`, version 1.142.0) and a real
interactive `claude` (2.1.304), in scratch workspaces that live under this worktree's own
(gitignored) `out/` -- never `bw-demo`, this repo's bead store, or a write to `~/.claude` beyond
what a real `claude` invocation makes as its own normal operation (reads of `~/.claude/sessions`
and `~/.claude/projects/<cwd>/<session>.jsonl` throughout; see
[docs/testing.md](../testing.md)). Harness: `src/test/spike/liveTui.spike.ts` and
`liveTuiReload.spike.ts`, driven by `node scripts/spike/live-tui/run.js`
(`npm run spike:live-tui`), reusing the two-phase technique `scripts/spike/run-reload-spike.js`
(bw-gjbv) already established for reload survival.

**Scratch dirs moved out of the OS temp directory on 2026-10-20** (see "Root cause of the launch
stall" below) -- they were there through two earlier failed re-runs of this spike; the change is
why this run finally got a real `claude` launch to complete.

**Closed on partial evidence (human decision, 2026-10-20).** The two items in "What this spike
could not establish" below -- the transcript anomaly that leaves (b), (c) and (d)-resume
ambiguous, and the reload shell-survival contradiction with bw-gjbv -- were not resolved here.
The human chose to accept the evidence as it stands rather than run the narrow follow-up. They
are carried forward as open risks owned by C2-C4 (see "Changes this forces in C2-C4"): each of
those beads must settle the item it depends on before building on it.

## Short answer

**(a) hideFromUser mechanics: GO, fully confirmed**, reconfirmed on every one of three separate
runs. A `hideFromUser` terminal behaves exactly as the VS Code API contract documents it: created,
listed, running, and reachable like any other terminal, just not shown. `show()`/`hide()` work;
nothing about running `claude` in it rather than a plain shell changes that.

**The launch stall that blocked this spike twice is root-caused and fixed.** It was never host
concurrency (two independent prior runs blamed 15-25, then 14-15, concurrent sessions -- both
wrong). The real causes, found by probing outside the harness: (1) `CLAUDE_CODE_CHILD_SESSION`,
inherited from the dispatched session that runs this harness, makes a nested `claude` never write
its session file; (2) a scratch dir under the OS temp dir has no trusted ancestor in
`~/.claude.json`, so `claude` stops at its folder-trust dialog instead of launching. Stripping
every `CLAUDE*` env var before spawning `@vscode/test-electron`, and moving every scratch dir
(profile, workspace, and the `cwd` `claude` actually launches into) from `os.tmpdir()` to this
worktree's own gitignored `out/`, made the main suite pass cleanly on its very first launch
attempt (`launchAttempts: 1`) -- no retries, no stall. See "Root cause of the launch stall" below.

**(b)-(d) now have real command+output, but a new anomaly makes the result ambiguous.** With the
launch fixed, this run got all the way through (b1)-(b4), (c), (d)-resume, and a full controlled
(e) -- but `~/.claude/projects/` never gained an entry for the main suite's scratch `cwd`, meaning
no transcript was ever written for that session despite it staying alive and reporting
`status: "idle"` the whole time. That makes it unclear whether these phases' turns were ever
really delivered to `claude` at all. See "New anomaly: no transcript for the long-lived sessions"
below -- this is the one thing this run could not resolve.

**(e) memory/CPU footprint of 5 idle sessions: GO, now a real controlled measurement.** All five
got real transcripts (so their one real turn did land) and real process stats: averaging ~306 MiB
working set each, matching the earlier incidental ~300 MB/session estimate almost exactly. See
"Evidence by question" below.

**(d) reload: contradicts bw-gjbv's plain-shell result, unresolved.** This run's own direct,
OS-level check found neither `claude`'s pid nor its hosting shell's pid alive after
`Developer: Reload Window`, where bw-gjbv's `reload.spike.ts` (no `claude` child, otherwise the
identical technique) found the shell survives. See "(d) reload and resume" below.

**(f) usage data without `claude -p`: GO, confirmed by source inspection, no live run needed.**
`src/dispatch/capacity.ts:1-19` already documents and implements this: spend comes from
`usageFromTranscript` (reading the `cost-state` line in the session's own transcript file,
written by any `claude` invocation, interactive or `-p`) and capacity from `probeCapacity` (the
Agent SDK's own experimental usage endpoint, independent of any dispatched session). Neither
depends on `claude -p`'s stdout. This was already true before this spike -- the comment at the
top of that file records an earlier spike reaching the same conclusion -- so no new evidence was
needed, only confirming the file still says so.

## Evidence by question

### (a) hideFromUser: create, show, hide, dispose, what's left in the terminal list

Real result from `a_hiddenMechanics`, reconfirmed on this run (booleans identical across all three
runs of this spike; only `processId` differs):

```json
{
  "terminalsBeforeCreate": 0,
  "appearsInWindowTerminalsWhileHidden": true,
  "processId": 26520,
  "activeAfterShow": true,
  "inListAfterShow": true,
  "activeAfterHide": true,
  "inListAfterHide": true,
  "inListAfterDispose": false
}
```

- **Appears in `vscode.window.terminals` while hidden**: yes. Matches the VS Code API's own
  documentation of `TerminalOptions.hideFromUser` (`node_modules/@types/vscode/index.d.ts:12508-
  12515`): "the terminal will run the process as normal but not be surfaced to the user... the
  terminals will still be exposed to all extensions as normal."
- **`show()` reveals it**: `vscode.window.activeTerminal` becomes the terminal; it stays in
  `window.terminals` (no surprise there).
- **Can it be hidden again, and how?** Yes -- `Terminal.hide()` exists
  (`node_modules/@types/vscode/index.d.ts:7745-7748`: "Hide the terminal panel if this terminal is
  currently showing"), a method `SessionRegistry`'s `SessionTerminal` interface
  (`src/dispatch/sessions.ts:17-25`) does not expose today (only `show`, `sendText`, `dispose`,
  `processId`) -- new footprint for C2. **Empirically, `hide()` does not clear "active" status**:
  `activeAfterHide` is still `true` after calling it -- `vscode.window.activeTerminal` keeps
  pointing at the hidden terminal, it is just not the one shown in the panel. `inListAfterHide` is
  also `true`: `hide()` never removes a terminal from `window.terminals`, only `dispose()` does
  (`inListAfterDispose: false`).
- **What is left in the terminal list**: everything stays listed until disposed, hidden or not,
  shown or not. The only thing that changes the list membership is `dispose()`.

A separate, cheap control probe (no `claude`, immediate) confirmed a `hideFromUser` terminal gets
real, non-zero pty dimensions without ever being shown: `{"columns":80,"rows":30}` (VS Code's
default size), versus `{"columns":103,"rows":13}` for the same command in a terminal shown first
(the actual panel size at that moment). A hidden terminal is not starved of a usable pty.

### Launch mechanics discovered along the way (not one of the lettered questions, but load-bearing for C2/C4)

**`claude.exe` restarts itself once on Windows at launch.** Sending `claude ...` into a fresh
terminal produces a first OS pid that writes its own session lock file
(`~/.claude/sessions/<pid>.<hash>.key`), and -- when it gets that far -- either writes its own
`<pid>.json` quickly, or hands off to a **second** pid, also a direct child of the same shell,
which becomes the real long-running interactive session and writes the `.json`. Observed directly
(`debug-run3.log`, probe with `--permission-mode manual --setting-sources "project,local"`):

```
c added=["52144...key","52144.json","53976...key"]
c childSightings=[... "claude.exe" at every 1s sample through t=6s]
```

pid `52144` wrote its own `.json` and then exited within seconds (confirmed: a later attempt to
read its content raced a deletion and failed); pid `53976` was the real session. **A watcher that
treats "any `<cwd>`-matching `.json` exists" as "the session is live" can be fooled by the first,
transient pid.** `claudeSessions.ts`'s own production code is already safe from this --
`ClaudeSessionReader.refresh()` filters every session by `this.files.isAlive(s.pid)`
(`src/dispatch/claudeSessions.ts:69-76`) -- but this spike's own harness needed the same guard
added (`waitForClaudeSession`'s `pidAlive` check, `src/test/spike/liveTui.spike.ts:72-75`) before
it stopped reporting false "it's up" results in the standalone debug probes that led to this
finding.

**A Windows PowerShell quoting gotcha that will bite any `sendText`-typed command with a
comma-separated flag.** The first several full-suite attempts timed out with no `claude.exe`
child process at all. Direct repro, outside VS Code, under plain `powershell -NoProfile
-NonInteractive`:

```
> claude --setting-sources project,local
Error processing --setting-sources: Invalid setting source: project local. Valid options are: user, project, local
```

PowerShell parses a bare, unquoted `project,local` token as a comma-list literal (`@('project',
'local')`), then re-serializes that array with **spaces** when building the native command line
for `claude.exe` -- exactly the "project local" the error echoes back, even though both `project`
and `local` are individually valid. Quoting the value fixes it (`--setting-sources
"project,local"`), confirmed working both via `-p` and interactively. The same git-bash invocation
of the *unquoted* form (no PowerShell in the way) worked fine, which is what masked this the first
time it was tried. **Any Beadweaver code that types a comma-separated CLI flag into a
`sendText`-driven terminal on Windows (the default profile is PowerShell,
`terminal.integrated.defaultProfile.windows`) must quote the value.**

## Root cause of the launch stall, found and fixed

Two prior runs of this spike (2026-10-19 and the first re-run on 2026-10-20) both stalled on
every attempt to launch the real interactive `claude` needed for (b)-(e), and both blamed host
concurrency -- "this account was running roughly 15-25 [then 14-15] other genuine interactive
`claude` sessions". **That conclusion was wrong.** Probing outside the harness on 2026-10-20
(launching `claude` with the harness's exact command in a hidden console, watching
`~/.claude/sessions` for a cwd match -- the same technique `waitForClaudeSession` uses) found two
independent, concurrency-unrelated blockers:

1. **`CLAUDE_CODE_CHILD_SESSION=1`** is inherited from the dispatched Claude session that runs
   this harness, through `test-electron -> VS Code -> its terminals`. A nested `claude` that sees
   this variable never writes its own session file. Removing just this one variable made a
   launch inside this repo complete in ~3s; removing `CLAUDECODE` or `ELECTRON_RUN_AS_NODE` alone
   did not help. The committed harness (`scripts/spike/live-tui/run.js`) previously deleted only
   `ELECTRON_RUN_AS_NODE`.
2. **A scratch dir under the OS temp dir has no trusted ancestor in `~/.claude.json`.** `claude`
   stops at its folder-trust dialog (writes a `projects` entry with
   `hasTrustDialogAccepted: false` and does nothing else) instead of launching. A scratch dir
   inside this already-trusted worktree inherits the worktree's own trust and launches normally.

Confirmed decisively by direct probe results (repo subdir vs. OS temp dir, env stripped vs. not,
pre-trusted vs. not):

| cwd | env | result |
|---|---|---|
| repo subdir | full (unstripped) | stall |
| repo subdir | minus `CLAUDE_CODE_CHILD_SESSION` only | 3.2s |
| repo subdir | minus `CLAUDECODE` only | stall |
| repo subdir | minus `ELECTRON_RUN_AS_NODE` only | stall |
| OS temp dir | every `CLAUDE*` var stripped | stall |
| OS temp dir, pre-trusted in `~/.claude.json` | every `CLAUDE*` var stripped | 1.1s |

The fix applied to the harness (`scripts/spike/live-tui/run.js`, `liveTui.spike.ts`,
`liveTuiReload.spike.ts`): strip every env var whose name starts with `CLAUDE` (not just the one
variable that mattered in the probe -- the safest form) before spawning `@vscode/test-electron`,
and create every scratch dir (profile, workspace, and the `cwd` `claude` actually launches into)
under this worktree's own gitignored `out/spike-live-tui-scratch/`, never `os.tmpdir()`.

**Result: the main suite passed cleanly on this run's first launch attempt
(`launchAttempts: 1`), no stall, no retry needed.** The two earlier sessions' "15-25 concurrent
sessions" and "14-15 concurrent sessions" framing was a correlation, not the cause: this
dispatched session's own `CLAUDE_CODE_CHILD_SESSION` and the OS-temp-dir trust dialog were present
in literally every attempt regardless of how many other sessions happened to be running at the
time, so of course every attempt stalled the same way no matter the concurrency level measured
alongside it. The committed harness's prior 90s-wait design (tried 45s-900s; retries never helped)
was correctly built for "claude is genuinely hung", which is what a `CLAUDE_CODE_CHILD_SESSION`-
poisoned launch looks like from the outside -- but the actual fix was removing the poison, not
waiting longer or reducing concurrency.

## New anomaly: no transcript for the long-lived sessions

With the launch fixed, this run reached every phase of the main suite and got real command+output
for (b1)-(b4), (c), and (d)-resume -- but a direct check of `~/.claude/projects/` after the run
found **no project folder at all** for the main suite's scratch `cwd`
(`out/spike-live-tui-scratch/bw-spike-live-tui-U8gCID`), nor for the reload suite's
(`...-reload-asjEWV`). No project folder means no `<session>.jsonl` transcript was ever written,
which means (per `transcriptPath`, `src/views/sessionOutput.ts:20-21`) `claude` never actually
completed a turn in that `cwd` -- despite its `~/.claude/sessions/<pid>.json` staying alive with
`status: "idle"` throughout.

```json
// (b1) plain reply -- single timeline entry, no transition ever observed over 20s
[{ "tMs": 1, "status": "idle" }]

// (c) multi-line sendText
{
  "timeline": [{ "tMs": 1, "status": "idle" }],
  "transcriptBytesBefore": 0,
  "newUserEntryLinesSeen": 0,
  "repliedMulti": false
}

// (d) resume
{
  "resumedSessionId": "09009993-f39a-412c-8bea-d3604d601952",
  "sameSessionId": true,
  "transcriptGrew": false,
  "repliedReady": false
}
```

(b2) and (b3) show the identical single-entry `"idle"` pattern for both the "asked" and
"resolution" timelines.

**This is not the same failure as the launch stall**: `launch` itself succeeded (real pid, real
session file, `initialStatus: "idle"`), and the resumed session in (d) correctly reports the same
`sessionId`, so `claude --resume` did reattach to the right session -- it just found nothing to
resume, consistent with "no turn was ever recorded."

**Contrast: all 5 of the (e) idle-footprint sessions, created later in this same already-running
VS Code instance, each produced a real `~/.claude/projects/` entry** -- confirmed directly
(`ls ~/.claude/projects | grep -i eptd`), so their one real turn each *did* land. The difference
between "the one long-lived terminal used for b1 through d-resume" and "five short-lived
terminals used for e" is the only lead this run has: either (a) something about a terminal that
is never shown and receives several `sendText` calls over more than a minute loses later
keystrokes while a terminal given exactly one `sendText` right after launch does not, or (b) the
very first `claude` terminal created in a freshly-launched VS Code test window has a timing
quirk (e.g. the pty host not fully ready) that later terminals in the same window, created once
things have settled, do not share. **Neither is confirmed** -- this run did not isolate which.

This makes (b), (c), and (d)-resume's results ambiguous rather than answered: the `"idle"` status
observed throughout could mean "status genuinely does not distinguish these states" (a real,
useful answer for C3) or it could mean "nothing was ever delivered to `claude` to produce a status
change in the first place" (a harness/delivery problem, not a product finding). Recommended
narrowest follow-up: repeat (b1) alone, as the *first* terminal in a fresh VS Code launch, with no
preceding (a) phase and no later phases sharing the terminal, and check for a project folder
afterward -- that isolates "terminal order/age" from "number of sends into one terminal" without
needing the full, expensive six-phase run.

### (d) reload and resume

**Shell survival: this run's own direct check found it does NOT survive, contradicting bw-gjbv's
plain-shell result.** `liveTuiReload.spike.ts` records `claude`'s pid and its hosting shell's pid
immediately before triggering `workbench.action.reloadWindow`, then `scripts/spike/live-tui/run.js`
checks both with an OS-level `tasklist` 5s after the test run ends:

```json
{
  "before": {
    "cwd": "...out\\spike-live-tui-scratch\\bw-spike-live-tui-reload-asjEWV",
    "shellPid": 52208,
    "claudePid": 63272,
    "claudeSessionId": "841b126a-e3ce-4b9b-a30c-ebdedf7369fa"
  },
  "claudePidAliveAfterReload": false,
  "shellPidAliveAfterReload": false
}
```

Both pids were gone. `reload.spike.ts` (bw-gjbv, merged, `docs/design/lite-v0.md#session-
persistence-across-reload-bw-bhmc3`) found a `bead <id>` terminal's **shell** survives the
identical `workbench.action.reloadWindow` call using the identical `@vscode/test-electron`
technique, with no `claude` child running in it. This spike's own reload suite also has no
transcript for its session (see above), so it is not possible from this run alone to tell whether
(i) a live `claude` child somehow changes whether the shell itself survives a reload, or (ii) this
particular test run's shell death is the same unresolved anomaly described above (and the whole
VS Code process, not just the window, may have been torn down once this suite's test run ended
non-zero, which would kill the shell regardless of what a reload of a real, non-test VS Code
window would do). This needs isolating, not assuming either way. `claude --resume <id>` into a
**fresh** hidden terminal is a separate, already-answered question -- see (d)-resume above: it
does reattach to the correct `sessionId`, independent of this reload-survival question.

### (e) memory and CPU of 5 idle sessions, vs `maxSessions`' default of 30

**GO -- a real, controlled 5-session measurement**, all five producing real transcripts
(`~/.claude/projects/` entries confirmed for each), so each session's one real turn genuinely
landed:

```json
{
  "pidCount": 5,
  "processes": [
    { "Id": 65792, "WorkingSet64": 325357568, "CPU": 2.640625 },
    { "Id": 79192, "WorkingSet64": 316137472, "CPU": 3.265625 },
    { "Id": 84972, "WorkingSet64": 321085440, "CPU": 3.671875 },
    { "Id": 89384, "WorkingSet64": 316870656, "CPU": 2.0625 },
    { "Id": 100084, "WorkingSet64": 324501504, "CPU": 3.40625 }
  ]
}
```

Average working set: **~306 MiB/session** (range 316-325 MiB, a tight band -- these five sessions
did near-identical work: launch, one short reply, idle). This matches the earlier incidental
mixed-workload estimate (~300 MB/session from real but non-controlled dispatched-bead processes)
almost exactly, which is a second, independent confirmation of that number. At `maxSessions`'
default of 30, that projects to roughly **9 GB of RAM** for the `claude.exe` processes alone,
before VS Code terminal/extension-host overhead -- directly answering C2's own ask to "revisit the
default of 30 with the spike's measurements": 30 concurrent sessions, each kept alive for the
whole lifecycle rather than closed at handoff, is a real, sizeable memory commitment. CPU is
reported as cumulative processor-seconds over each session's ~20-30s lifetime (2.0-3.7s) -- low,
consistent with a session doing one short reply and then sitting idle, not a clean idle-rate
percentage.

### (f) is `dispatch_usage`/capacity tracking still available without `claude -p`

**Yes, already confirmed by the code, no live run needed.** `src/dispatch/capacity.ts:1-19`:

> "Dispatched sessions moved to visible interactive terminals (bw-zfkb), so there is no headless
> `claude -p --output-format stream-json` stdout left to parse `rate_limit_event` from... Two
> independent sources instead: **Spend** (`usageFromTranscript`)... **Capacity**
> (`probeCapacity`/`CapacityStore`)..."

`usageFromTranscript` (`capacity.ts:61-107`) reads the last `cost-state` line of
`<configDir>/projects/<worktree>/<session>.jsonl` -- a file any `claude` invocation writes,
interactive or not, confirmed by this spike's own real session reads during the investigation
(the schema match at `src/views/sessionOutput.ts:20-21`, used directly by this spike's own `d`
and `c` phases to find the right transcript file -- and by the (e) sessions' own real transcripts
this run). `probeCapacity` (`capacity.ts:185-202`) opens an independent Agent SDK `Query` with a
never-yielding prompt purely to reach the experimental `usage_EXPERIMENTAL_...` control request --
it has nothing to do with any dispatched session at all. Neither mechanism was ever built around
`claude -p`; this question's premise (that something might have been lost when sessions moved off
`-p`) was already answered by an earlier spike this file's own header cites, and nothing in this
spike found reason to revisit it.

## What this spike could not establish

- **Why the main and reload suites' long-lived `claude` sessions never wrote a transcript**, while
  the (e) suite's five short-lived sessions all did -- see "New anomaly" above. Until this is
  isolated, (b), (c), and (d)-resume's `"idle"`-throughout results cannot be read as a confident
  answer to what status C3 should treat as "waiting on you", nor to whether multi-line `sendText`
  reaches `claude` as one turn or several.
- **Whether a live `claude` child changes shell-survival across `Developer: Reload Window`**,
  versus this run's shell death being the same unresolved anomaly (or an artifact of how
  `@vscode/test-electron` tears down a test run that ended non-zero) -- see "(d) reload and
  resume" above.

Everything else this spike set out to answer now has real command+output: (a), the launch-stall
root cause and its fix, (e), (f), and (d)-resume's `sessionId` match.

Both open items were accepted as open by the human on 2026-10-20 rather than chased further in
this spike. Ownership: the transcript anomaly goes to C2 (`bw-eptd.2`) first, because C2 is the
first bead to drive a hidden session through more than one `sendText`, and C3/C4 inherit its
answer; the reload shell-survival contradiction goes to whichever of C2-C4 first relies on
`adopt()` across a reload.

## Go/no-go per behaviour

| Behaviour | Verdict | Why |
|---|---|---|
| (a) hidden terminal mechanics | **GO** | Fully confirmed live on three separate runs; matches the documented VS Code API contract exactly |
| Launch via `sendText` into a hidden terminal | **GO** | Root-caused and fixed (CLAUDE* env stripping + in-repo scratch dirs); launched cleanly on the first attempt, no retry |
| (b) status as the "waiting on you" signal | **Inconclusive, not NO-GO** | Real data now exists (`"idle"` throughout every phase) but is confounded by the transcript anomaly -- see "New anomaly" |
| (c) multi-line `sendText` for C4's failure message | **Inconclusive, not NO-GO** | Same confound; `repliedMulti: false` cannot be trusted as a real negative result yet |
| (d) reload (shell) | **Contradicts bw-gjbv -- unresolved** | This run found the shell does not survive, where a no-`claude`-child run found it does; needs isolating, not assuming either way |
| (d) reload (claude) / resume | **Resume: GO. Reload-survival: unresolved** (see above) | `--resume` reattaches to the correct `sessionId`; whether `claude` survives a reload itself is tangled up with the shell-survival contradiction |
| (e) idle footprint vs maxSessions=30 | **GO, now a controlled measurement** | ~306 MiB/session average, 5/5 real transcripts; confirms the earlier ~300 MB/session incidental estimate |
| (f) usage data without `claude -p` | **GO** | Already true, confirmed by source; no new work needed |
| Launch reliability | **Resolved** | Was never a host-concurrency problem; root-caused to `CLAUDE_CODE_CHILD_SESSION` inheritance and OS-temp-dir folder-trust, both fixed in the harness |

## Changes this forces in C2-C4

**C2 (`bw-eptd.2`, every session runs in a hidden terminal):**

1. `SessionRegistry`'s `SessionTerminal` interface (`src/dispatch/sessions.ts:17-25`) needs a
   `hide()` method added alongside `show`/`sendText`/`dispose`/`processId` -- there is no way to
   implement the "Hide session" verb without it, and the real VS Code `Terminal` already has one.
2. Any CLI flag Beadweaver ever types into a session via `sendText` that contains a comma (none
   today, but worth a one-line note in the Session control section) must be quoted, or PowerShell
   silently mangles it.
3. No change needed to `claudeSessions.ts`'s own pid-liveness filtering -- it already guards
   against the transient-first-pid case this spike found, confirmed by re-reading
   `ClaudeSessionReader.refresh()` (`src/dispatch/claudeSessions.ts:69-76`).
4. At `maxSessions`' default of 30, keeping every session alive for the whole lifecycle (C2's own
   design) projects to roughly 9 GB of RAM in `claude.exe` processes alone (~306 MiB/session,
   now a controlled measurement) -- revisit whether 30 is the right default once C2 is built.
5. **New, higher-priority than the old "launch might hang" risk**: before C2 relies on `sendText`
   to drive a hidden, already-launched session through multiple turns, the anomaly above needs
   isolating. If it turns out that a `hideFromUser` terminal that is never shown can silently
   drop `sendText` input after its first command, that is a correctness problem for the entire
   hidden-session design, not a performance or latency one.

**C3 (`bw-eptd.3`, Waiting on you):** the central premise -- that a live session's own
`~/.claude/sessions` `status` reliably signals "waiting on you" -- is **still not verified**, now
for a sharper reason than before: this run's data shows `status: "idle"` throughout a permission
prompt, an `AskUserQuestion` prompt, and a plain-English question alike, which would be a
strong, concrete NO-GO for status-only detection *if* the turns were genuinely delivered and
processed -- but the transcript anomaly means this run cannot yet tell whether they were. Do not
build `waiting_reason` on this run's status readings until "New anomaly" is isolated; the
recommended follow-up there (one isolated (b1)-style turn, first terminal in a fresh launch) is
the cheapest way to get a trustworthy answer.

**C4 (`bw-eptd.4`, failed check goes back into the live session):** the mechanism's core
assumption -- that typing a (likely multi-line) failure message via `sendText` reaches `claude` as
one coherent prompt -- is **still not verified**, for the same reason: `repliedMulti: false` this
run is not trustworthy evidence either way given no transcript was ever written for that session.
Re-run the same narrow follow-up recommended for C3 before C4's implementation locks in the
message-construction approach.

Both C2 and C4 now additionally need the shell/claude reload-survival contradiction (see "(d)
reload and resume") resolved before relying on `adopt()` reattaching a session across a window
reload with confidence.
