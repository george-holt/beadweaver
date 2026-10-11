# Attention baseline and experiment protocol, 2026-10

Beads bw-vayz.6 and bw-vayz.7, epic bw-vayz. Aggregates only: no transcript text, bead title, description or
comment text appears here. Definitions of every column are in the header comment of
[scripts/metrics/report.js](../../scripts/metrics/report.js); the transcript windows are defined in
[scripts/metrics/transcripts.js](../../scripts/metrics/transcripts.js).

## Command

Run on 2026-10-11 (re-run for bw-vayz.7) from a beadweaver checkout, against the sibling repos
`beadweaver` and `jastudy` (the machineTranslate project, `~\source\jastudy`):

```
npm run metrics -- ~/source/beadweaver ~/source/jastudy
```

The beadweaver half re-runs deterministically from the bead store and the transcripts under
`~/.claude/projects/`, but both inputs keep growing, so later runs add rows and move the current week
(2026-W41 here is partial: data to 2026-10-11). The report prints three tables per repo: weekly rows by
path, "by path, all weeks", and one row per dispatched bead (id, landed, attempts, retries, releases,
stalls, denials, human turns; the per-bead list is not copied here).

## Table

```
~\source\beadweaver
week      path        landed  touches/bead  unprompted  stuck    releases  attempts/bead  land rate  verify fails  h to ready  h to closed  denials/bead  stalls/bead  zero-turn  cost/bead
2026-W40  manual      39      1.0           no data     no data  4         1.1            no data    no data       no data     0.1          1.9           0.0          68%        1.45~
2026-W41  dispatched  44      no data       no data     no data  40        2.3            83%        no data       no data     6.4          1.9           0.4          45%        7.73~
2026-W41  manual      219     1.5           no data     no data  26        1.3            no data    no data       no data     0.2          2.4           0.0          68%        3.02~

by path, all weeks
path        landed  attempts/bead  stalls/bead  denials/bead  zero-turn  touches/bead  reset causes
manual      258     1.3            0.0          2.3           68%        1.4           no data
dispatched  44      2.3            0.4          1.9           45%        no data       push:2 rebase:2

~\source\jastudy
week      path    landed  touches/bead  unprompted  stuck    releases  attempts/bead  land rate  verify fails  h to ready  h to closed  denials/bead  stalls/bead  zero-turn  cost/bead
2026-W38  manual  105     no data       no data     no data  no data   no data        no data    no data       no data     0.2          no data       no data      no data    no data
2026-W39  manual  251     2.4           no data     no data  75        1.4            no data    no data       no data     0.3          0.7           0.0          25%        8.07~
2026-W40  manual  202     1.6           no data     no data  24        1.3            no data    no data       no data     0.3          3.1           0.0          54%        9.19~
2026-W41  manual  1       no data       no data     no data  no data   no data        no data    no data       no data     0.1          no data       no data      no data    no data

by path, all weeks
path    landed  attempts/bead  stalls/bead  denials/bead  zero-turn  touches/bead  reset causes
manual  559     1.4            0.0          1.6           35%        2.1           no data
```

How to read it: "no data" means nothing to compute from, not zero. `unprompted`, `stuck` and
`verify fails` are `no data` for every row because the cockpit event stamps (bw-vayz.1 to .3) only
began landing on 2026-10-11; no landed dispatched bead has carried them yet. `touches/bead` for the
dispatched row is `no data` for the same reason (it needs verb events). `~` after a cost marks an
approximate transcript split.

### Dispatched beads, by bead (bw-vayz.7)

Path is classified per bead (`dispatch_sling` / `dispatch_session` metadata or a sling event), not per
week: 53 beads, 44 landed. For the 44 landed:

- **Attempts:** mean 2.3 (1 = first try). 34 of 44 needed more than one attempt; 10 landed first
  time. Attempts = 1 + `dispatch_retry_count` + the larger of releases and extra claim sessions.
  `dispatch_retry_count` is present on 34 of the 53 beads.
- **Reset causes** (`failure_reason` metadata, bucketed, text not printed): push 2, rebase 2 among
  the landed. The store holds 9 failure reasons in total; the rest sit on beads that did not land or
  whose metadata was stripped at close (bw-wcph), so this under-counts. Going forward the verify and
  reconcile events (bw-vayz.3) carry this and do not get stripped.
- **Permission stalls** (prompt or rejection results in the bead's transcript windows, not hook
  denials): 0.4 per landed bead, 19 stalls over 44 beads, concentrated in 5 beads (4, 5, 8, 1 and 1).
  Hook denials, counted apart, run higher at 1.9 per bead.
- **Zero-turn windows:** 45% of dispatched windows have no human turn in them.

## Experiment

### Start date

2026-10-12. Beads dispatched from this date carry event stamps, so the dispatched columns start
filling in; nothing before it is counted toward the target.

### Bead class

Small, well specified, tests exist, no UI. Dispatched two at a time.

### Target

Ten consecutive dispatched beads with zero unprompted touches and zero stuck events (the `unprompted`
and `stuck` columns, per week, over landed dispatched beads). One bead with either breaks the run and
the count restarts from zero.

### Manual number to beat

Manual touches per landed bead, now counting the human turns before the claim as well as inside the
window: 1.0 (beadweaver 2026-W40), 1.5 (beadweaver 2026-W41), 2.4 (jastudy 2026-W39), 1.6 (jastudy
2026-W40). The figure to beat is **about 1.5 touches per bead** (the two most recent weeks on both
repos); the spread is 1.0 to 2.4. The earlier figure of 0.2 counted only turns inside the window and
is superseded. Read the dispatched touches beside stuck events, stalls, cost and phase times, not alone.

## Caveats and suspicion (honest, not resolved)

- **The old 94% zero-turn figure was an artefact of the window, and is now 68% (beadweaver manual),
  35% (jastudy manual).** Observed in the first baseline: 252 of 269 windows counted zero human
  turns. The window opens at the claim, but the conversation that picks and shapes the work precedes
  it. Windows now also count the human turns since the previous window closed (or since session
  start) and before the claim, excluding the opening `/bead`. Zero-turn share is the share of
  windows with no human turn in or before them.
- **Why 68% is still high for beadweaver, not resolved:** a window with no human turn in or before it
  is a claim in a session where the human typed nothing since the last close, which is what a
  claim by a subagent or orchestrated session looks like (including `/bw-dispatch` windows, by
  design), and what a chain of `/bead` runs in one session looks like. Planning in other
  conversations (Opus sessions that never claim a bead) is not attributed to any bead at all. So
  `touches/bead` remains a lower bound on manual attention; it is no longer limited to
  interruptions during the bead, but it still excludes review and follow-up after the close.
- **Not checked:** per-window counts against a hand read of individual transcripts; whether the
  zero-turn windows are mostly subagent sessions (unverified); the stall patterns
  (`requested permissions`, `haven't granted it yet`, `user doesn't want to take this action`,
  `Permission to use`, or `toolDenialKind: "user"`) are matched from text seen in transcripts and
  may miss wordings, so stalls are a lower bound. Hook denials are excluded from stalls even when
  their reason mentions permission.
- **Landed counts** (219 beadweaver W41 manual, 251 jastudy W39) are far above the transcript-window
  count, so per-bead columns average only the landed beads that have windows (manual attempts, stalls,
  denials, touches) while dispatched attempts average all landed beads; `landed` and the per-bead
  columns rest on different populations. jastudy W38 and W41 have no window data at all, and jastudy
  has no dispatched beads.
- Dispatched W41: 44 landed, 83% land rate, 40 releases; touches are `no data` (needs verb events),
  so the cost of 7.73~ and 6.4 hours to ready cannot yet be set against the manual path's attention.
  The permission/reset problems the user reports are not seen with `/bead`: manual stalls average
  0.0 per bead against 0.4 dispatched.
- Acceptance criterion 3 of bw-vayz.6 (a human judges whether these numbers match their experience
  of the month) is outstanding.
