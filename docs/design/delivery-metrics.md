# Delivery metrics

Epic bw-zttx: the developer running Beadweaver cannot tell where delivery is slow or breaking,
and nothing warns when the process regresses. Dogfood first; a product view for other users is a
later epic. This page gathers the epic's agreed definitions and their Why, per child bead, as
each one lands.

*(partly built)* Sections below are filled in by the child bead named in their heading as it
merges; an unfilled section means that bead has not landed yet.

## Honesty layer (bw-mjrs)

Every delivery metric prints through a shared frame
([scripts/metrics/frame.js](../../scripts/metrics/frame.js)) so a number is never read without the
context that makes it trustworthy:

- **A row carries its value, sample size (`n`), window, a one-line definition and its data
  gaps.** The definition and gaps sit directly beside the value because a developer deciding
  whether to trust a number should not have to go find out what it means or what it misses.
- **A metric with a speed/quality counterpart renders directly beside it** (a row's `pairKey`
  names the other row). Speed numbers read differently next to the quality they cost, and vice
  versa — lead time beside change failure rate, for example, once bw-ypgw wires DORA through the
  frame.
- **n < 5 renders a raw count, not a percentage.** "50%" from one bead out of two reads as a rate;
  "1/2" reads as what it is. Below five samples the frame prints the count form instead of
  computing a rate at all.
- **A completed ISO week is frozen once and never recomputed.** `frame.freezeWeek()` writes
  completed weeks to `~/.beadweaver/metrics/delivery-weekly.jsonl` (or `BEADWEAVER_HOME`'s) under a
  `definition_version`; a later call for the same week+metric — even with a changed definition or a
  different value — is a no-op. A past week's number cannot drift silently because a formula
  changed; a definition change shows up going forward, not retroactively.
- **Storage is local working files plus a git checkpoint** (human decision, 2026-10-18, epic
  bw-zttx): the frozen snapshot lives under `~/.beadweaver` like the rest of this epic's local
  state, and `npm run metrics -- --checkpoint` copies whatever is frozen there into
  `docs/metrics/delivery-weeks.jsonl`, appending only what that file is missing and never rewriting
  a line already committed — so if a frozen number is ever found wrong and the snapshot is edited
  by hand, the fix shows up as an ordinary git diff against history, not an invisible rewrite.

The existing AI-agent rows (`npm run metrics`, epic bw-vayz) and the guard-friction rows (epic
bw-vzgs) are the frame's first consumers: `land rate` (quality) and `h to closed` (speed) carry
through `scripts/metrics/report.js`'s `aiFrameRows()` unchanged from what the report already
prints — the frame's n < 5 rule is new infrastructure for metrics built on it going forward, not a
retroactive change to a report that predates it.

## Deploy log (bw-rnja)

**A deploy is a new installed build of the extension starting to run**: activation, in production
mode, whose build commit differs from the deploy log's last entry. `npm run promote` and
`--rollback` are deploys too — installing a build and starting VS Code on it has the same effect
either way.

**Why the commit hash, not the version:** `package.json`'s `version` has stayed `0.0.1` since the
scaffold (`a2b21da`) — nothing bumps it per release. The commit a build was made from is the only
identity that actually changes build to build, so `esbuild.js` bakes the commit hash and a dirty
flag into `dist/extension.js` at build time (`define: { __BW_BUILD__: ... }`), and
[src/metrics/deployLog.ts](../../src/metrics/deployLog.ts)'s `buildIdentity()` reads it back at
activation.

**The log:** `<home>/deploys.jsonl` (`BEADWEAVER_HOME`, else `~/.beadweaver`), append-only, one
JSON object per line:

- **Activation** (`deployLog.ts`'s `recordActivation`): `{at, commit, dirty, source:
  "activation"}`, written only in production mode, and only when `commit` differs from the log's
  last line — a reload or a second window on the same build logs nothing. `dirty` is the build's
  own working-tree state at build time, carried through so a deploy made from an uncommitted
  change is visible as such later, never silently counted the same as a clean one.
- **Promote / rollback** ([scripts/promote/lib.js](../../scripts/promote/lib.js)'s `promoteTo`):
  `{at, commit, replaces, source: "promote" | "rollback"}`. `replaces` is the commit this deploy
  supersedes (`tool.json`'s own `previousCommit`, the same value); there is no `dirty` here
  because `promoteTo` always builds from a clean temporary checkout of a commit on `origin/main`,
  never the working tree.

**Why a local file, not a bead:** a deploy is a fact about one developer's machine, not about any
bead — unlike [progress.md](progress.md)'s phase/step events, which exist to sync through Dolt so
every backend and machine sees the same bead timeline. Delivery metrics read from this machine's
own `~/.beadweaver`, same as `tool.json` and the project settings beside it.

## Flow metrics (bw-knbh)

Measures of how work moves through the queue, independent of deploys
([scripts/metrics/flow.js](../../scripts/metrics/flow.js), `npm run metrics`). Every row renders
through the honesty-layer frame, above. Five metrics group landed (closed) beads into the ISO
week of their close:

- **Cycle time** — median hours from claim (`started_at`) to close, per week.
- **Claim to first commit** — median hours from claim to the bead branch's first commit
  (`first_commit_at` metadata, bw-bnak); absent on beads that landed before that bead, which is
  tracked as a gap rather than a zero.
- **Throughput** — count of beads closed (merged) that week; pairs with **rework**.
- **Rework** — verify retries (failed `verify` events) over beads closed that week. The agreed
  definition also counts reopens, but `bd` exposes no reopen event or status history, so every
  rework row carries that as a standing gap — this count is verify retries only, never presented
  as a complete rework total. The total is kept for continuity and split by cause into four
  rows that sum to it (bw-sdkc; `reworkBucketOf` in `scripts/metrics/flow.js`), because a bare
  total reads as "a third of beads fail verification" when most failures are not defects. Each
  failed verify event lands in exactly one bucket:
  - **defect retries** — the work's fault: a failed `rerun` (build/test), `test-integrity` or
    `acceptance` check, or a malformed, stale or missing handoff.
  - **escalations** — a handoff that stopped for the user by design (`/bead`'s "stop rather than
    implement around a contradicted premise"): outcome blocked, a session question, needs-input.
    Not defects.
  - **integration** — the rebase onto main conflicted because main moved. Not a defect in the bead.
  - **no reason recorded** — the event carries no `reason` (verify events gained one 2026-10-19),
    so it cannot be classified; this takes precedence over every other bucket.
- **Wait at Ready to merge** — median hours from handoff (`handoff_at` metadata) to close; the
  queue's own latency, separate from how long the agent took.

Two metrics are point-in-time rather than per-close-week:

- **WIP** — beads claimed (`started_at`) on or before a week's end and not yet closed by then, any
  non-terminal dispatch state, over both paths. An open bead with no `started_at` cannot be placed
  in a past week, so it is a gap at every week rather than silently excluded.
- **Merged, not deployed** — closed beads whose `merged_commit` is not yet reachable (`git
  merge-base --is-ancestor`) from any deploy-log commit (see "Deploy log", above); the backlog of
  value that has landed but not shipped. Reported against the current, never-completed ISO week so
  `frame.freezeWeek` never freezes it as a finished week's fact. A bead that reached the queue
  (`handoff_at` set) and closed but carries no `merged_commit` is a gap, not a non-failure — unlike
  a bead that closed without ever reaching the queue (abandoned work), which this metric ignores.

Two more come from `session` events (bw-sheg, [conventions.md "Event log"](conventions.md#event-log-bw-vayz1)),
dispatched and manual sessions alike, grouped into the ISO week each session started in:

- **Flow efficiency** — active session hours over elapsed session hours (`started`/`resumed` to
  `ended`), active being elapsed minus parked.
- **Parked time by reason** — hours from a `went-quiet` (its `since`, the last output) to the next
  `active-again` or `ended`, in five rows: **waiting on user**, **throttled**, **blocked**,
  **deprioritized**, **unobserved**. The `went-quiet` event's own `waits`, `throttled` and `blockers` decide it,
  first match in that order; none of them is deprioritized/idle. **Unobserved** (bw-zttx.2): when
  the agent wrote a `phase` event (bw-ajwn.2) after the span's `since`, the span from `since` to the
  last such phase is unobserved. The agent was working there; its output just never reached the
  dispatcher's activity tail. The rest of the span keeps the went-quiet's own reason. A phase only
  shows that `since` came too early, not that the agent was still working after it, so a real
  needs-input wait after a phase stays waiting on user. Unobserved time stays in parked time (the
  dispatcher saw it as quiet) but no longer passes as deprioritized. A session with no `ended` (still
  running, or it outlived the VS Code window that was tracking it) is a gap, not a sample. A manual
  session writes only `started`/`ended` (the kit sees no transcript), so its time all counts as active.

**What "deprioritized" turned out to be (bw-zttx.2, all 35 of 2026-W43's windows, 73.4 h, read
against their transcripts):** almost never deprioritized. 8 windows (32.2 h) were a pending
AskUserQuestion from before R8's `session-waiting` flip shipped (2026-10-22 22:02; `needs-input`
quiets appear from then on). 10 (26.7 h) were an agent that ended its turn with a question or a
"blocked" report in prose, which Claude Code reports as `idle`, not `waiting`, so neither R8 nor
`went-quiet` sees a user wait. 7 (5.5 h) were an agent waiting on its own background run (`npm
test`, a capture), 4 (2.9 h) a finished session left open until the user typed `/exit`, 1 (0.8 h) a
plan rate limit the capacity reading missed. In 5 (5.5 h) the agent was reporting phases the whole
time, and those are the only ones the event log alone can tell apart, hence the fifth row. The
idle-at-prompt and background-run cases need the dispatcher to record what an idle session is waiting
for, so they are filed as defects rather than guessed at here: bw-tmyy (idle at prompt) and bw-nqep
(background run).

**Reset causes** (the weekly report's "reset causes" column): `failure_reason` metadata of landed
dispatched beads, bucketed `empty` (the queue found the bead branch adds nothing to main; bw-zttx.2,
12 of the 14 that were `other`), `rebase`, `push`, `rerun`, else `other`. The text is never printed.

**Why session events rather than transcripts:** the 2026-10-15..18 measurement (about 95 h active
against about 160 h silent for more than 10 minutes, over 148 beads) had to be reconstructed from
Claude transcripts with heuristics, and Claude Code deletes transcripts after 30 days. The event log
is append-only and kept with the bead, so the split is recorded when it happens.

**Why flow is separate from DORA:** the DORA four (below) describe whether changes reaching
production are frequent, fast and safe; flow describes whether the queue itself is moving work
through at all. A project can be fast and safe on every deploy while beads sit for days at Ready
to merge — flow is what catches that.

## DORA four (bw-ypgw)

Google's _Accelerate_ research ties four measures to delivery performance; this project narrows
each to what the deploy log and the merge queue can actually derive, rather than adopting them
unexamined. Computed by [scripts/metrics/dora.js](../../scripts/metrics/dora.js) (`report()`) over
a deploy log, the bead store and the git repo the commits live in; read-only, no writes.
`npm run metrics -- --dora <repo> [deploy-log.jsonl]` prints it (`renderReport()`); the deploy log
defaults to `<home>/deploys.jsonl`. `frameRows()` builds the paired frame rows below for a caller to
feed through [scripts/metrics/frame.js](../../scripts/metrics/frame.js) — not yet wired into the
weekly freeze (`report.js`'s `--checkpoint` path) the way the AI-agent rows are (bw-mjrs); that
wiring is future work, once there is a weekly-scoped DORA window to freeze rather than a
whole-history one.

- **Deploy frequency** — a count of deploy-log entries (any `source`) per week.
- **Lead time for changes** — from a bead branch's first commit (`first_commit_at`, not yet
  recorded — bw-bnak — by the merge queue before it squashes) to the first deploy whose commit is
  reachable from that bead's `merged_commit`. Reported beside merge-to-main time (first commit to
  the squash landing on `main`) so a slow number can be told apart as "slow to land" versus
  "landed fast, deployed slowly." A bead older than bw-bnak has no `first_commit_at`; it falls
  back to claim time instead, and that substitution is itself tracked as a data gap (see the
  Honesty layer, above) rather than silently blended in.
- **Change failure rate** — of all deploys in a period, the share that are a change failure
  (defined next).
- **Time to restore** — from a failing deploy to its restore (defined next).

**Why these four and not more:** they are the published, externally-validated set, so a number
here means the same thing it would in any other write-up about delivery performance — the
alternative, inventing project-specific variants, would make every comparison a re-derivation
exercise.

### `caused_by`

A bug bead may carry `caused_by:<bead>` metadata, naming the bead whose change introduced it. This
is how a change failure (below) is told apart from a bug that was always there, or one some other
change caused: without an explicit link, every bug would have to be assumed either attributable or
not by guesswork, which would make the change-failure rate a story about how carefully bugs happen
to get filed rather than about delivery. A bug with no `caused_by` is **unattributed** — it counts
as a data gap, not as a non-failure; a report that silently dropped it would read as healthier than
the project actually is.

### Change failure, and restore

A deploy is a **change failure** when either:

- it is superseded by a `rollback` deploy, or
- a bug with `caused_by:<bead>` exists whose named bead's work first shipped in that deploy — the
  bug's **found-in deploy** is derived from its `created_at` (the first deploy at or before that
  time).

**Restore** is the deploy that ends a change failure: the next `rollback` deploy, or the next
deploy whose commit is reachable from a fix bead closed against the `caused_by` bug. **Time to
restore** is the gap between the failing deploy and that restore. A change failure with no restore
yet (still open) has no time-to-restore value — it is in progress, not zero and not missing.

## Stuck (bw-jbnb.14)

The weekly attention table's `stuck` column ([scripts/metrics/report.js](../../scripts/metrics/report.js)
`summarise`) is **unprompted verb events plus the reconcile events that rescue a stuck bead**, over the
landed dispatched beads of the week (bucketed by `closed_at`, not by when the event happened). A
reconcile event names its rule (`src/dispatch/reconcile.ts` `ReconcileKind`). Rules in
`ROUTINE_RECONCILE` are left out: `session-waiting` and `session-busy` (R8 tracking a live session
as it asks a question and takes its next turn), `retry-cleanup` and `mark-cleanup-pending` (cleanup
after the bead has landed), and the one-time label migrations `migrate-waiting`, `migrate-retrying`
and `migrate-manual`. Every other rule counts, including a retired or unknown one, so a new rule is
counted as stuck until someone decides it is routine.

**Why.** Up to bw-jbnb.14, `stuck` counted every reconcile event. That was true when every rule was a
repair. bw-eptd.3 (2026-10-21) then moved Waiting on you into the reconciler, and post-merge cleanup
had been reconciling about one bead in three all along. Between them they made `stuck` follow merges
and questions instead of beads that got stuck: W42 → W43 read 162 → 261 while unprompted touches fell
87 → 32. Counted from the event log, reconcile events on W43's landed beads were 246, and 137 of them
were routine (55 session flips, 78 cleanups, 4 migrations). Of the 109 rescues left, 79 were
`status-matches-label`, one for each bead the overnight steward run of 2026-10-20/21 queued by hand
(its prompt's sling line adds `dispatch-queued` and `dispatch_sling` but not `status=in_progress`).
It recurs only if the steward runs again from that prompt; the extension's own sling
(`src/dispatch/launcher.ts` `enqueue`) sets the status itself. Under the new definition W42 has 34 rescues and W43
has 109.

## Experience rating (bw-gmcr)

A 1-5 rating and a free-text note, asked on the decision screen's *Merge* button
([src/views/decisionHtml.ts](../../src/views/decisionHtml.ts),
[src/views/decisionPanel.ts](../../src/views/decisionPanel.ts)) — the same screen for a manual
`/bead` session (reached via Submit) and a dispatched one, so the signal is not biased toward
either path. The row reads **Engineering experience rating:**, in text slightly smaller than the
card's body; when it has to wrap, the five scores move to the new line together (bw-kzdz).
Picking a rating is one click (a row of five radio buttons, not a dropdown) and is
never required: leaving it blank merges exactly as before. `DispatchActions.merge`
([src/dispatch/actions.ts](../../src/dispatch/actions.ts)) writes metadata `dx_rating` (the
chosen 1-5 integer, as a string) and `dx_note` (the note, trimmed) only when a rating was given,
and reads `dx_rating` back before queuing the merge; skipping the rating writes neither key. A
bead merged before this existed, or whose user skipped the rating, carries neither.

`npm run metrics` ([scripts/metrics/report.js](../../scripts/metrics/report.js) `ratingReport`)
prints an "experience rating" section: per ISO week of `closed_at`, every bead that actually
landed through the merge queue (carries `merged_commit` — a close by any other path never asked
for a rating, so it is excluded rather than silently counted as unrated) groups into a 1-5
distribution with its average, and each bead's own `dx_note` is listed underneath, by id, as-is —
unlike the rest of this report, the note is written by the user for this report to show, not
transcript or bead-description text. A merge with no `dx_rating` counts as **unrated**, printed as
a gap line rather than being dropped from the sample (the same Honesty-layer principle as the
"Honesty layer" section above, though this section does not yet render through
[frame.js](../../scripts/metrics/frame.js): a distribution, not a single value with a
speed/quality counterpart, doesn't fit that row shape).

## Thresholds and breaches (bw-bfgh)

[scripts/metrics/thresholds.json](../../scripts/metrics/thresholds.json) is checked in and starts
empty (`{}`) — **alerts stay off until a user adds a threshold**, which makes a threshold change a
reviewable diff rather than a hidden config write. A threshold is keyed by a metric's frame key (the
`key` field of a `scripts/metrics/frame.js` row, e.g. `"ai.land_rate"`) and carries `min` and/or
`max`, plus an optional `reason` for the diff's reader:

```json
{ "ai.land_rate": { "min": 70, "reason": "..." }, "ai.h_to_closed": { "max": 48, "reason": "..." } }
```

[scripts/metrics/alerts.js](../../scripts/metrics/alerts.js) evaluates only the metrics a threshold
names, against the most recent window `npm run metrics` computed (`report.js`'s
`latestAlertMetrics()`), not every historical week — alerts watch the current state of delivery.
Each evaluated metric gets one of three verdicts:

- **breach** — outside its `min`/`max`.
- **gap** — the metric has no value for this window (too little data, or a path with no activity
  this week). A gap is never silently counted as a pass: printing "checked, nothing to measure" is
  the whole point of the honesty layer this bead builds on ([bw-mjrs](#honesty-layer-bw-mjrs)).
- **ok** — within bounds.

**Breaches print first, then gaps, then passes**, so a regression is the first line read. With no
threshold configured the report instead heads with `alerts off: baseline (N weeks collected)` (N
from the local frozen-week snapshot) and **writes no breaches file at all** — "never checked" must
stay visibly different from "checked, found nothing."

**Why a local file, not a bead (same reasoning as the [deploy log](#deploy-log-bw-rnja)):** a breach
is a fact about this machine's current delivery state, not about any bead. Once at least one
threshold is configured, every run writes `<home>/metrics/breaches.json` (`BEADWEAVER_HOME`, else
`~/.beadweaver`) — even an empty breach list — as `{"as_of": "<iso>", "breaches": [{"metric",
"value", "threshold"}, ...]}`. `as_of` is the file's own timestamp, not a per-breach one, so a
consumer (the status bar, bw-mqwq; the session-start hook, bw-bgxc) can show the file's own age in
words without recomputing anything.

## Baseline (bw-urbg)

[docs/metrics/baseline-delivery-2026-10.md](../metrics/baseline-delivery-2026-10.md) is the
epic's first baseline page (`npm run metrics -- --baseline <repo>`, `scripts/metrics/report.js`):
every honesty-layer metric above (the AI-agent land-rate/h-to-closed pair, flow, the DORA four),
computed once per **regime** instead of once per ISO week or averaged across the whole ~2.5-week
history.

**Regimes, not an average:** the window this backfill covers mixes three different processes —
beads worked by hand with no dispatcher, beads dispatched but still merged by hand, and beads
going through the merge queue — and averaging across them would describe a process nobody ever
actually ran. `regimeDates()` derives the two switch points from the store itself (the first
`dispatch_sling`/`dispatch_session`, and the first bead to carry a `merged_commit`, by its own
`closed_at`) rather than from memory, and `regimeOf()` classifies every bead, deploy and bug the
same way.

**Backfilled values are marked, never presented as live:** `baselineSections()` reads bw-fukq's
reconstructed deploys and reviewed bug attributions straight off disk
(`docs/metrics/backfill/`) and joins them in, without writing anything to the live store — the
one write that touches the store, `check-attribution.js --apply`, stays a separate, user-gated
step of bw-fukq. A bug already carrying its own `caused_by` metadata always keeps that live value;
only a bug with none is filled in from the backfill. Any DORA row whose regime drew on a
reconstructed deploy, or on a reconstructed bug attribution, carries a gap line saying so, so a
baseline number is never mistaken for live telemetry it is not.

**A pre-existing defect found and fixed in the same bead:** `scripts/metrics/dora.js`'s
`causedFailures()` checked a bug bead's `type` field, but `bd`'s own `--json` output names it
`issue_type` — so change failure rate had never recognised a single real bug bead since bw-ypgw,
silently reporting 0% regardless of real attributed bugs or rollbacks. Fixed to check both field
names; `scripts/metrics/report.js`'s own bug-attribution join had the same mistake, fixed the same
way.

**Thresholds set from this baseline:** [scripts/metrics/thresholds.json](../../scripts/metrics/thresholds.json)
now carries a `min` on `ai.land_rate` and a `max` on `ai.h_to_closed` — the baseline page's own
numbers, with the reasoning in `thresholds.json`'s own `reason` fields rather than duplicated here.

## Status bar (bw-mqwq)

[src/views/metricsStatus.ts](../../src/views/metricsStatus.ts) is a status bar item, independent
of any bead's session: hidden with no `breaches.json` at all, or a file whose `breaches` list is
empty ("checked, found nothing" — the same distinction [thresholds and breaches](#thresholds-and-breaches-bw-bfgh)
writes the file to preserve); otherwise `$(warning) N metric alerts`. Past a staleness threshold
(24h by default) the item also adds the file's own age in words (`formatDuration`, reused from
`dispatchGraphModel.ts`) — the word carries the "this count might be out of date" signal. Selecting the item
offers *Run metrics report*, which opens a terminal in the
workspace's repo and runs `npm run metrics -- "<repo>"`, the same command a user would type — the
repo argument is required: bare `npm run metrics` only prints `report.js`'s usage line and exits 2
(bw-jqem found the click did exactly that).

**Click and snooze (bw-gzbe).** The click now opens a quick pick: *Run metrics report* (what the click
did before) or *Snooze metric alerts for Nh*. Snooze hides the item for `beadweaver.metrics.snoozeHours`
(default 24) and the item shows again at the end of that period even when `breaches.json` is unchanged;
`breaches.json` is never modified. The snooze-until time is kept in the extension's `globalState`, so a
window reload keeps it. The same action is the palette command *Beadweaver: Snooze metric alerts*
(`beadweaver.metrics.snooze`).

**One item since bw-gtxu.** The metrics readout is a segment of Beadweaver's one status bar item, which is off by
default behind `beadweaver.statusBar.show` ([status-bar.md](status-bar.md)); `showMetricsItem` is gone. The stale
file no longer takes `statusBarItem.warningBackground` (the item never has a colour): its age in words is the whole
signal. Selecting the item offers *Run metrics report* and *Snooze*; the snooze timer and both commands keep working
while the item is off.

`extension.ts` polls `readBreaches()` (off `BEADWEAVER_HOME`, same convention as
`scripts/metrics/alerts.js`) every 5 minutes, the same cadence and pattern the tool-version gap
uses — this module never schedules its own poll or file watch, so a test drives it by calling its
`onDidChange` callback directly instead of waiting on a timer.

## Bead store (bw-wdyn, epic bw-kxaq)

`node scripts/metrics/report.js` (bare, or `--store [repo]`; `npm run metrics -- <repo>` prints it too)
reports three figures of the Dolt bead store (`scripts/metrics/store.js`): `store.commits`,
`store.size_mb` (bytes under the database directory) and `store.fsck_seconds` (wall-clock of
`dolt fsck`). Each has a limit in `thresholds.json`; a breach is merged into `breaches.json` and so
reaches the session-start breach lines like every other metric.

**Why.** bw-vctn showed size and fsck time follow commit count, not data: the same beads were
8 MB / 0.3 s fresh, 336 MB / 5 s after `bd compact --days 7` (7,798 commits) and 1,561 MB / ~75 s at
69,280 commits. The backup push's pre-push integrity check times out on the last, so the drift is
reported before that, not discovered by it.

**Read-only and bounded.** Only `dolt log --oneline` and `dolt fsck` run, never `dolt sql` (even a
read-only `dolt sql` refreshes statistics files). Every call has a timeout (`BW_STORE_TIMEOUT_S`,
default 120 s). A timed-out `log` or an unreadable size is a gap; a timed-out `fsck` reports the
timeout as its value (a lower bound), so a store too slow to check still breaches. On a store with
tens of thousands of commits `dolt log` itself can approach the timeout: that is the signal, not a bug.

## Disk (bw-ezas)

Measured 2026-10-20 (`npm run metrics -- --disk`, the day this bead's customer value showed up —
the developer found the project using ~107 GB on a drive with nothing warning before it filled):
`%TEMP%\bw-*` 58.2 GB (5,428 folders — bw-qtsp fixed the leak going forward, but did not clean up
what had already piled up); bead worktrees 38.4 GB (46; 12 closed, 11 of those a leak more than
24h old); `~/.beadweaver/tts-venv` 4.8 GB; `~/.claude/projects` 3.1 GB (440 project folders,
including clean-install harness runs); main `.vscode-test` 2.0 GB; `%TEMP%\claude` 1.4 GB;
`~/.beadweaver/vscode-test-cache` 987 MB; main `node_modules` 538 MB; `.git` 290 MB; `bw-demo` 156
MB; `docs/demos` 113 MB. Drive C: 103 GB free of 1.8 TB (5.6%) — comfortably below the 10% a user
would want warned about well before this bead ever existed.

[scripts/metrics/disk.js](../../scripts/metrics/disk.js) (`npm run metrics -- --disk`) measures
every location above plus free space on the project's drive, read-only except for the shared
`breaches.json` (below). Each location is one of two shapes:

- **single** — a fixed directory (`node_modules`, `.git`, `tts-venv`, …), sized as one unit.
- **glob** — an enumerated parent (`%TEMP%\bw-*`, `.beads/worktrees`, `~/.claude/projects`), each
  immediate subdirectory measured and summed, with its own count.

A location that does not exist, or cannot be read, is a **gap**, printed with why, never a silent
zero — the same honesty-layer principle as the rest of this epic
([Honesty layer](#honesty-layer-bw-mjrs)), even though this report does not render through
`frame.js`: a one-off snapshot, not a weekly series, does not fit that row shape.

**Sizing, and why it meets AC4's 3-minute budget:** `sizeOf()` shells out to `robocopy <dir>
<unused> /L /S /E /NJH /NFL /NDL /BYTES /XJ` on Windows — list-only (nothing is ever copied or
deleted), and fast enough to walk this project's whole ~100GB footprint well inside budget,
measured twice against the real checkout this bead was worked in (97s cold, 80s warm). `walkBytes()`
(a plain recursive `fs.readdirSync`/`fs.statSync` walk) is the fallback everywhere else, and
whenever robocopy itself fails to run — the only path `npm run test:scripts` exercises, since CI is
Linux; a fixture tree with a directory junction, measured both ways, confirmed the two agree
(`disk.test.js`). Neither path follows a symlink or junction, so a worktree's own `.vscode-test`
junction into the main checkout (bw-ncrj) is never added a second time on top of the main
`.vscode-test` location this report already counts separately.

**Worktrees split by bead status (AC2):** a worktree's directory name is the bead id, by
convention ([src/dispatch/beadWorkspaces.ts](../../src/dispatch/beadWorkspaces.ts)) — no git or
`bd` call is needed to make the link, only the bead store's own `status` field (one of
`open`/`in_progress`/`blocked`/`deferred`/`pinned`/`hooked`/`closed`,
[src/views/beadForm.ts](../../src/views/beadForm.ts)'s `STATUSES`). A worktree whose name matches
no bead in the store groups under `no bead`.

**Leak age is the bead's own `closed_at`, not the folder's mtime:** a folder's mtime moves for
reasons that have nothing to do with being a leak (`npm ci` re-running inside it, a user poking
around after merge) — `closed_at` is the one timestamp that actually answers "how long has this
bead been done while its worktree still sits here." 24h matches the margin the kit's own
claim-time sweep (`bd-retire-workspaces.js`) already assumes elsewhere.

**Breaches merge, they don't overwrite (AC3):** `breaches.json` is a flat snapshot shared by every
metric family that can alert (the AI-agent land-rate/h-to-closed pair, now disk too);
`report.js`'s `mergeAndWriteBreaches()` replaces only the metric keys the run just evaluated and
leaves every other family's last-known breach untouched — running `npm run metrics -- --disk`
cannot erase an AI-agent breach the default `npm run metrics -- <repo>` found earlier, or vice
versa, which is what lets both reach the session-start alert and the status bar
([Status bar](#status-bar-bw-mqwq)) the same way.

**Thresholds set from this bead's own measurement:**
[scripts/metrics/thresholds.json](../../scripts/metrics/thresholds.json) gained `disk.free_pct`
(`min: 10`) and `disk.leaked_worktrees` (`max: 0`) — both bind immediately against the real numbers
above, which is the point: the customer value here is a warning that should already be firing.
`disk.temp_bw_bytes` (the `%TEMP%\bw-*` total) ships with **no** default bound: how large a
leftover-temp pile is tolerable is this developer's own call, not something a baseline run can set
for them — the same "alerts stay off until a user adds a threshold" principle as the rest of this
epic ([Thresholds and breaches](#thresholds-and-breaches-bw-bfgh)), applied per metric key instead
of to the whole file, since the other two keys already have a bound a user would set the same way
given the same numbers.

## Event-loop delay (bw-cztr)

Webview long tasks are detected ([paintTrace](../../src/metrics/paintTrace.ts)); this is the
extension host's own event loop. [src/metrics/eventLoop.ts](../../src/metrics/eventLoop.ts) runs
`perf_hooks.monitorEventLoopDelay` from `activate`, and every 5 minutes and on `deactivate`
appends `{p50, p99, max, count, commit, dirty, session, version}` (milliseconds, for the window just
ended; the histogram is reset after each) to `<home>/metrics/event-loop/YYYY-MM-DD.jsonl`. A window with no
observations writes nothing: a line of zeros would read as a perfectly responsive host. Every VS Code
window runs its own extension host and all append to the same file, so `session` (that window's
`vscode.env.sessionId`, new on each reload) and `version` (the extension's package.json version, per build
when installed by `npm run promote`) say which one wrote a line (bw-eguh).

- **Production only**, like the latency samples: the test host and F5 neither start the monitor
  nor touch the home.
- Files older than 14 days are pruned; a write failure goes to the output channel and is never
  thrown.
- [scripts/metrics/eventLoop.js](../../scripts/metrics/eventLoop.js) prints one line in
  `npm run metrics` (and alone with `--event-loop`): windows in the last 24 h, median p50, worst
  p99 and max. No samples prints "no samples", not a zero.
- **Report-only.** There is no entry in `thresholds.json`: a bound needs about a week of data
  first, and setting it is a separate bead.

## Command stalls (bw-gsgx)

When slow bd and git commands stall together, the cause is something they share. When a bd and a git
command have both been in flight for over 10 s, with no bd or git command finishing in under 2 s in
the last 10 s, [src/metrics/commandStalls.ts](../../src/metrics/commandStalls.ts) writes one line to
`<home>/metrics/command-stalls/YYYY-MM-DD.jsonl`: the waiting commands (verb and subcommand only,
never their arguments' text), and what each could have been waiting on:

- **Dolt**: how long connect, login and `SELECT 1` took, spoken directly to the server
  ([stallProbes.ts](../../src/metrics/stallProbes.ts)). An embedded store has no server and is
  skipped. A server that wants a password or TLS answers with a refusal, which is still timed.
- **disk**: how long a 4 KiB write, sync and delete took in the repository's `.git/beadweaver`.
- **main loop**: how much of the stall the extension host's loop was blocked, from the lateness of
  the monitor's one-second tick.

A stall that returns within 30 s of the last one is the same stall. `git fetch`/`push`/`pull` and
`bd dolt push`/`pull` never count: they wait on a remote by design. Production only; files older
than 14 days are pruned.

`npm run metrics` (and `-- --command-stalls` alone) lists each stall with its likeliest cause, judged
by [scripts/metrics/commandStalls.js](../../scripts/metrics/commandStalls.js): **main loop** when
blocked for half the stall or more; else **disk** when the write took 500 ms or timed out; else
**Dolt** when the query took 1 s or got no answer; else **unknown**.

**Why.** The probes spawn no process, so a slow process spawn cannot pass for a slow server or disk.
The record keeps measurements and the report judges them, so the limits can change without losing
history. Main loop comes first because a blocked loop inflates the probes' own times; disk comes
before Dolt because the server's data sits on the disk.

**Not covered.** git calls the extension runs outside `gitAsync`, `mergeGit`, `beadWorkspaces`,
`branchPush` and verify are not watched, and neither are commands run by hooks or sessions in other
processes.

## Freeze profiles (bw-fyuk, bw-axfv)

The event-loop line above says *that* the host stalled, not *what* ran. The 2026-11-28 to 11-30 main cockpit had
51 five-minute windows with a 24 to 42 s stall and nothing, neither VS Code's own auto-profiler (it cancels when the
host stays blocked) nor `Beadweaver.log`, named the cause.
[src/metrics/freezeProfiler.ts](../../src/metrics/freezeProfiler.ts) keeps a CPU profile for every stall of **3 s or
more**.

- **How.** From `activate` an in-process `inspector.Session` samples the host's CPU every 1 ms in rolling 10 s
  segments, and a 250 ms heartbeat timer runs beside it. A stall blocks the heartbeat: the first beat after it sees a
  gap of 3 s or more, closes the segment at once and keeps it. A segment with no stall is dropped unwritten.
- **Its own time is not a freeze** (bw-dcgzy). An in-process session answers `Profiler.stop` before `post` returns, so
  closing a segment blocks the loop for as long as V8 takes to build the profile: seconds on GitHub CI under coverage,
  not measured in a production host. The heartbeat is counted again from the end of that close. Before this, a slow
  close was saved as a second freeze, and its own close as a third. The event-loop record above still counts that time.
- **Why it samples all the time.** The sampler has its own thread, so a stall inside one synchronous call
  (`spawnSync`, `readFileSync`) is sampled from its first second. A profiler started only once a stall is seen
  (bw-fyuk's first design, a watching worker) is answered when the call returns, and misses exactly those freezes.
- **Where.** `<home>/metrics/freeze-profiles/<time>-<session>.cpuprofile` (open it in VS Code or Chrome DevTools, map
  it with the build's source maps) with a `.json` beside it: `{detectedAt, stalledMs, culprit, topSelf, profile,
  commit, dirty, session, version, workspace}`. `topSelf` is the function that held the CPU longest, often a Node
  builtin (`spawnSync`); `culprit` is the **Beadweaver function responsible**: for each sample of the stall the stack is
  walked from the leaf outward to the first frame that is not a Node builtin, a dependency or VS Code's own bundle
  (`isOwnFrame`), and the function with the most time wins. Only the stall's own samples count, not the quiet seconds
  earlier in the segment.
- **Bounded.** At most 50 freezes and 20 MB in the directory, oldest dropped first; a profile over 4 MB is not written
  and its `.json` is kept (the report only needs that).
- **Off.** Production only, like the recorder above: the test host and F5 never open a session and never touch the home.
  `BEADWEAVER_FREEZE_PROFILE=0` turns it off in a production window.
- **Report.** `npm run metrics -- --event-loop` (and the `npm run metrics` section) prints one line per freeze of the
  last 7 days under the event-loop line, newest first: `freeze <time>: <seconds> s, <function> (<file>:<line>), in <topSelf>`.
- **Cost** (`node scripts/metrics/freezeProfileCost.js 3 10`, Windows 11, a synthetic workload of about 1 ms of JSON work per
  turn on `setImmediate`, three alternating 10 s rounds each, `monitorEventLoopDelay` at 10 ms resolution so a loop that
  is never late reads 10 ms): event-loop delay **p99 10.11 ms with recording off, 10.10 ms on**, p50 10.00 ms both; max
  10.3 ms off, 20.1 ms on (the 10 s segment restart); throughput 12,750 turns/s off, 12,808 on. A run on
  2026-12-04 read -2.6 % throughput, so read the throughput cost as 0 to 3 %. Not measured: the segment
  restart inside a real VS Code host, which has far more compiled code than this workload. A first
  version of the workload used `setTimeout`, and read faster with recording on: the active profiler raises the Windows
  timer resolution, so the workload is on `setImmediate` to keep that out of the comparison. Real hosts also pay that
  timer-resolution change; it is a platform effect of any V8 profiler, not of the segment logic.
- **Tests.** [freezeProfiler.test.ts](../../src/test/suite/metrics/freezeProfiler.test.ts) blocks the real host, in a
  busy loop and in a synchronous child process, and finds the blocking function in the saved record; it also covers the
  caps and both off switches;
  [eventLoop.test.js](../../scripts/metrics/eventLoop.test.js) covers the report lines.

## Host (bw-jbnb.11)

The bw-eptd.1 spike could not say what was scarce when `claude` launches hung: it recorded no
memory or per-process numbers at those moments, and whole-machine CPU% cannot show one saturated
thread on a 28-thread machine. Three scripts now keep that record continuously, outside any
transcript:

- [scripts/metrics/host-sample.js](../../scripts/metrics/host-sample.js) — one sample: available
  memory, committed memory and its limit, the **busiest single core** beside total CPU, disk queue
  length, and count and summed working set for `claude`, `Code` and `node`, grouped by process name
  (never a command line or path), plus the machine-wide test slots held at that moment
  ([scripts/test-slot.js](../../scripts/test-slot.js), bw-jbnb.7: pid, when taken, and the holder's
  worktree name), and (bw-ykfx) the processor time and I/O bytes each *kind of work* used since the
  last sample, from the process table (names and parentage only; see resources.md). Read through Windows PowerShell's `Win32_PerfFormattedData_*` CIM classes: no
  admin rights, and not localized the way `Get-Counter` paths are. A counter that could not be read
  is `null` and named in the sample's `gaps`, never a zero.
- [scripts/metrics/host-collector.js](../../scripts/metrics/host-collector.js) — a sample every 15 s
  into `~/.beadweaver/metrics/host/YYYY-MM-DD.jsonl` (UTC day; `BEADWEAVER_HOME` or `--home`
  override), deleting day files older than 14 days. The extension runs it inside its own host
  ([src/metrics/hostCollector.ts](../../src/metrics/hostCollector.ts), bw-erfe): on Windows, in a
  production build, in a window whose open folder has `scripts/metrics/host.js`. Run by hand,
  `node scripts/metrics/host-collector.js --duration <s>` collects once.
- [scripts/metrics/host.js](../../scripts/metrics/host.js) (`npm run metrics:host`) — launch
  latency and a summary of 30 lines or fewer; feeds `host.available_memory_min_mb` (lowest available
  memory over the last 24h of samples) and `host.launch_p95_s` (p95 launch latency over 14 days)
  through [Thresholds and breaches](#thresholds-and-breaches-bw-bfgh), merging into `breaches.json`
  the same way `--disk` does.
- [scripts/metrics/load.js](../../scripts/metrics/load.js) (`npm run metrics:load`, bw-ykfx) — the
  load by kind of work; see [resources.md, "What is measured today"](resources.md#321-what-is-measured-today-and-what-is-missing-bw-ykfx).

**One PowerShell, not one per sample.** A PowerShell start costs about 1.5 s on this machine; the
collector runs one long-lived PowerShell that prints a line per interval, and restarts it if it
dies. The loop checks its parent collector's pid each pass, so killing the collector outright
(uninstall does) never leaves the loop running alone.

**Why inside the extension, and no Scheduled Task (bw-erfe).** Beadweaver's background work stays
inside Beadweaver's own runtime: nothing is added to the user's machine to keep it going. The first
design installed a per-user Scheduled Task with a manual command (`metrics:host:install`); nothing
ran that command or noticed it had not been run, so two months later this machine had no sample at
all. One collector runs per machine, held by an OS-owned lock (`scripts/os-lock.js`); every other
window asks again each minute and takes over when the holder closes. The cost: no samples while no
window on such a folder is open, which is when no launch of its beads can happen from the cockpit.

**Silence is reported.** The session-start hook
([session-alert.js](../../scripts/metrics/session-alert.js)) prints `NO HOST SAMPLES` on Windows
when no sample is younger than 24 hours. A gap never reaches `breaches.json`, so without this line
nothing said the collector was absent.

**Launch latency** runs from the moment a session was started for a bead to the first timestamped
line of a transcript in that bead's worktree project folder (`~/.claude/projects/<repo
slug>--beads-worktrees-<bead slug>`). The start is the bead's `sling` event, or a later `Starting
session` launch step: a queued bead's sling is written when it is queued
([src/dispatch/launcher.ts](../../src/dispatch/launcher.ts) `enqueue`), so its sling time is queue
wait, not launch time. A transcript with no start in the 30 minutes before it (a manual `/bead`
session, a resume) is not a launch, and using a start retires every earlier one, so a direct
launch's `Starting session` step never pairs with a later resume. Concurrency is how many other
transcripts of this repo were open (first line ≤ start ≤ last line) at the start; each launch is
joined to the machine sample nearest its start, within a minute. Events come from
`.beads/issues.jsonl`, which carries every comment — one file read, not a `bd comments` call per
bead — at the cost of the export's lag.

Deferred: triggered xperf/WPR capture, if these counters show launches still hanging while memory
is fine.

## Validation report (bw-tfwx.15, epic bw-tfwx)

How to keep validation balanced against delivery speed: what the loop costs and what it catches.
`node scripts/metrics/report.js --validation [repo] [--since <iso>]`
([validation.js](../../scripts/metrics/validation.js)), read-only, beside `--failures` and `--efficiency`.

- **Per validation**: requests by who asked (`agent`, or a gate run's `requestedBy`: `verify`, `queue`...), the share an
  earlier kept result answered (reuse), minutes run, failures caught before merge, and optional requests that found nothing.
- **Whole period**: time from handoff to merged (median hours, `handoff_at` to `closed_at` of landed beads), validation
  minutes per landed bead, failures that reached the target after merge (red-main beads whose `culprit_bead` landed),
  failure causes by how many beads they hit, and the loop's stop reasons (`rounds-spent`, `repeated-cause`, `budget-used`).
- **An empty period** prints `no validation requests`, never a table of zeros.

**Sources.** The bead journal's `validation` events ([validation-loop.md](validation-loop.md)) for an agent's requests, and
the run records (`<git-common-dir>/beadweaver/runs/`) for a gate's runs; an agent's own runs are in the journal only, so none is
counted twice. A journal `result` carries `durationMs` for minutes.

**Definitions.** A request is a served `result` (`passed`, `failed`, `stopped`); a refused or unavailable one is not. *Caught* is a
failed run that really ran. An *optional* request is an agent's request for a validation no gate run covered on the same bead;
it *found nothing* when it passed.

**Gaps, stated.** A gate run that reused a kept result writes no record, so reuse counts only the agent's requests; run records
are pruned (checks.md "Keeping and pruning"), so an old period's gate minutes are partial; a result from before `durationMs`
counts no minutes.

**A bead keeps a summary of its own loop**: `validation_summary` (bead metadata, one JSON line: `rounds`, `failedRounds`,
`reused`, `stop`, `met`, `notMet`), written when verify lands the bead at Ready to merge; none when the agent asked for nothing.

## Failure cost and efficiency (bw-jbnb.10)

The input to each round of the reliability loop (epic bw-jbnb), and the answer to "did the
efficiency work help?". Two reports, run as `report.js` flags (no `package.json` script):

- `node scripts/metrics/report.js --failures [repo]`
  ([failures.js](../../scripts/metrics/failures.js)): each failure class, its episodes, the beads
  it hit, and the spend it cost.
- `node scripts/metrics/report.js --efficiency [repo] [--all]`
  ([efficiency.js](../../scripts/metrics/efficiency.js)): per ISO week and per bead type, waste
  share, unit cost per landed bead, value-weighted output and user attention per landed bead, with
  the interventions in [interventions.json](../../scripts/metrics/interventions.json) marked on the
  week they fall in. The last 8 weeks by default (40 lines or fewer); `--all` prints every week and type.

**Why transcripts, not `dispatch_usage`.** `dispatch_usage` is written only when a session ends
normally and holds only the bead's last session, so killed sessions, runaways and every session
before a bead's last are invisible to it: recorded spend showed 11% of the week 2026-10-15..21 on
work that didn't land, while the 2026-10-20 audit found about 65%. It also starts only around
2026-10-14 (bw-hjrn.1). Session transcripts cover every session and reach further back, so spend is
transcript windows ([transcripts.js](../../scripts/metrics/transcripts.js)) summed over every
session of a bead when any exists, else `dispatch_usage`; each row counts its beads by the source it
used (`t`/`u`/`-`), and a bead with neither is a gap, never $0.

**Episodes and classes.** Each failure of a bead is one episode with one class, read from bead data
only: a failed `verify` event classed by its failed check (`test-integrity`, `rebase-conflict`,
`rerun-red`) or, for `handoff`, its reason (`session-lost` for "no handoff", `handoff-blocked`,
`needs-input-malformed`); `state` to `parked` is `rerun-red-on-main`; a `state` to `failed` that
does not directly follow a failed verify (a merge-queue failure) is classed by its reason; a
`relaunch` verb is `session-lost`. A needs-input handoff that asked a question is not a failure. A
bead with no verify or state event falls back to its `failure_reason` and handoff `outcome`.
Anything else is `unclassified` and still counted. Events written before bw-vwgq.2 carry no reason
text, so a reasonless one is printed as "recorded no reason" rather than guessed into a class: on
2026-10-20 that was 113 of 231 episodes.

**Charging an episode.** An episode costs the spend between the bead's previous episode and it --
the attempt that failed. A retry often resumes the same Claude session, so one transcript can span
several episodes; a window is cut at each episode along its session's cost curve (`cost-state`
lines, timed by the entry before them). Charging whole sessions by their end time instead put most
episodes at $0 on the real data.

**Waste.** A session slice is wasted when it was charged to an episode, or its bead closed without
landing (close reason: abandoned, won't do, duplicate, superseded, obsolete); an open bead's
uncharged spend is pending, in the total but not waste. Spikes and epics are
reported apart: spend that buys an answer is not waste, and an epic has no sessions of its own.

**Why medians and bootstrap intervals, never means.** Spend per bead is heavy-tailed: one bead was
53% of the 2026-10-20 audit. A mean moves with whichever runaway happened to land that week, so a
week-over-week change in it says more about one outlier than about the process. The median and p90
are each printed with a 1000-sample percentile bootstrap 95% interval (seeded, so a rerun prints the
same numbers): an intervention "helped" only when the new week's interval clears the old one, which
the point values alone cannot tell. Below 5 samples there is no interval, only the values, following
the frame's n < 5 rule ([Honesty layer](#honesty-layer-bw-mjrs)).

**Value and attention.** Value-weighted output weighs landed beads P0 5 .. P4 1 by priority as set
at creation, so a bead bumped up after the fact can't inflate a week. bd keeps no creation-time
priority, so the report reads `priority_at_creation` metadata when present and otherwise the current
priority, printing how many beads used it (`value 725*232`: 232 used current priority). Human
attention counts the take-over, answer, merge and set-aside verb events per landed bead.

**Backfill.** Claude Code prunes old transcripts, so each run merges the windows it reads, with their
cost curves, into `~/.beadweaver/metrics/spend-windows.jsonl` (or `BEADWEAVER_HOME`'s) and reads that
back: a window seen once is kept after its transcript is gone. The first run on a machine is the
one-time backfill (2026-10-20: 701 windows, back to ISO week 2026-W40).
