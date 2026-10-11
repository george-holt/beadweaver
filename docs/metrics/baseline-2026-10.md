# Attention baseline and experiment protocol, 2026-10

Bead bw-vayz.6, epic bw-vayz. Aggregates only: no transcript text, bead title, description or
comment text appears here. Definitions of every column are in the header comment of
[scripts/metrics/report.js](../../scripts/metrics/report.js); the transcript windows are defined in
[scripts/metrics/transcripts.js](../../scripts/metrics/transcripts.js).

## Command

Run on 2026-10-11 from a beadweaver checkout, against the sibling repos `beadweaver` and `jastudy`
(the machineTranslate project, `~\source\jastudy`):

```
npm run metrics -- ~/source/beadweaver ~/source/jastudy
```

The beadweaver half re-runs deterministically from the bead store and the transcripts under
`~/.claude/projects/`, but both inputs keep growing, so later runs add rows and move the current week
(2026-W41 here is partial: data to 2026-10-11).

## Table

```
~\source\beadweaver
week      path        landed  touches/bead  unprompted  stuck    releases  land rate  verify fails  h to ready  h to closed  denials/bead  cost/bead
2026-W40  manual      39      0.0           no data     no data  4         no data    no data       no data     0.1          1.9           1.45~
2026-W41  dispatched  44      no data       no data     no data  40        83%        no data       no data     6.4          1.9           7.73~
2026-W41  manual      219     0.2           no data     no data  26        no data    no data       no data     0.2          2.4           2.98~

~\source\jastudy
week      path    landed  touches/bead  unprompted  stuck    releases  land rate  verify fails  h to ready  h to closed  denials/bead  cost/bead
2026-W38  manual  105     no data       no data     no data  no data   no data    no data       no data     0.2          no data       no data
2026-W39  manual  251     0.5           no data     no data  75        no data    no data       no data     0.3          0.7           8.07~
2026-W40  manual  202     0.2           no data     no data  24        no data    no data       no data     0.3          3.1           9.19~
2026-W41  manual  1       no data       no data     no data  no data   no data    no data       no data     0.1          no data       no data
```

How to read it: "no data" means nothing to compute from, not zero. `unprompted`, `stuck` and
`verify fails` are `no data` for every row because the cockpit event stamps (bw-vayz.1 to .3) only
began landing on 2026-10-11; no landed dispatched bead has carried them yet. `touches/bead` for the
dispatched row is `no data` for the same reason (it needs verb events). `~` after a cost marks an
approximate transcript split.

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

Manual touches per landed bead, from the table: 0.0 (beadweaver 2026-W40), 0.2 (beadweaver 2026-W41),
0.5 (jastudy 2026-W39), 0.2 (jastudy 2026-W40). The figure to beat is **0.2 touches per bead**
(the two most recent weeks on both repos); the spread is 0.0 to 0.5. Read the dispatched touches
beside stuck events, cost and phase times, not alone.

## Caveats and suspicion (honest, not resolved)

The 0.0 and 0.2 were flagged unchecked by the earlier agent. Spot-check performed 2026-10-11 against
the 186 beadweaver transcripts that contain windows (269 windows):

- **Observed:** 252 of 269 windows (94%) count zero human turns; the windows hold 47 human turns in
  total. The same 186 sessions hold roughly 410 typed-text human messages plus about 260 more
  human-origin messages (slash commands, pasted content, browser instructions). Most human input in
  these sessions therefore falls outside the per-bead window.
- **Why (read from the window rules in `transcripts.js`, not measured separately):** a window opens
  at the bd-claim / `/bead` event and closes at the first release, merge, abandon or `bd close`. The
  conversation that picks and shapes the work precedes the claim, and review or follow-up after the
  merge follows the close, so neither is counted. The opening `/bead` is deliberately not a touch.
- **Judgment:** `touches/bead` is a lower bound on manual attention per bead, measuring
  interruptions during the bead rather than total human involvement. The 0.0 and 0.2 are not
  transcription errors but they flatter the manual path, and comparing them with a dispatched figure
  that counts every verb event (which includes the human merging) is not like for like in the
  manual path's favour. Treat 0.2 as the floor to beat, not a fair estimate.
- **Not checked:** per-window human counts against a hand read of individual transcripts; the jastudy
  transcripts (only the beadweaver side was opened); whether many windows are subagent or
  orchestrated sessions whose prompts come from another agent rather than the user (the 18
  `/bw-dispatch` windows are, by design).
- **Landed counts** (219 beadweaver W41 manual, 251 jastudy W39) are far above the transcript-window
  count, so per-bead columns average only the landed beads that have windows; `landed` and
  `touches/bead` rest on different populations. jastudy W38 and W41 have no window data at all.
- Dispatched W41: 44 landed, 83% land rate, 40 releases; touches are `no data`, so the cost of
  7.73~ and 6.4 hours to ready cannot yet be set against the manual path's attention.
- Acceptance criterion 3 of bw-vayz.6 (a human judges whether these numbers match their experience
  of the month) is outstanding.
