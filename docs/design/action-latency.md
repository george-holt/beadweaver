# Action latency

*(partly built, epic bw-pjwd; this page: bw-pjwd.1)* How long it takes from clicking an action to a
next step you can take. Recorder: `src/metrics/actionLatency.ts`; paint acks:
`src/metrics/paintTrace.ts`. Definitions agreed with the user 2026-11-03.

## Definitions

- **Clock start.** The `beadweaver.*` command handler is invoked, not the webview input event.
- **Marks.**
  - *shown*: the first frame with the action's **real** content. A spinner, skeleton or empty
    panel does not count: a view arrives only when the content it reports satisfies one of its
    expectations.
  - *responsive*: the webview has had no long task over 50 ms for 300 ms and no data request
    pending for that view (reported by bw-pjwd.2).
  - *completed*: long-running actions only (Merge to Merged, Verify now to its result, Sling to a
    running session): the final outcome shown. Recorded with its duration; no budget yet.
- **Two clocks.** *Perceived*: optimistic content counts. *Actual*: backend-confirmed state painted.
  Each view's expectations are tagged `optimistic` or `confirmed`; a confirmed match closes both
  clocks for that view, an optimistic one only the perceived clock.
- **Several views.** The overall time is the slowest visible view; every view's own time is recorded
  so the slow one is named (`slowestView`).
- **Timeout.** ONE constant, `ACTION_TIMEOUT_MS`, 2 hours: a runaway guard, not a measurement. A
  timed-out sample is recorded with its elapsed time, never dropped.

## Surfaces

- **Webviews** report what they rendered. Every `PaintChannel` stamps a paint id on each message and
  the page acks it after two animation frames; the ack carries a `digest`, a string from the page's
  optional `window.bwPaintDigest()`. `setPaintListener` turns on always-on latency mode: ids are
  stamped and acked whether or not the trace file is on, and no trace file is written.
- **Hidden or virtualized views** count as arrived when the update is in that view's model
  (`arrival: 'model'`, `ActionLatency.onModelUpdate`); nothing is forced to paint.
- **Native trees** (Active Beads, Epics): arrival is VS Code fetching the changed row after our
  refresh, labelled `proxy: true` (bw-pjwd.3).
- **Arrival per view for Sling, Hold and Release hold** (bw-pjwd.5; "State actions" below has the contract). Each view
  reports the state it shows of the bead; the view arrives when that state is the action's result:
  - **Dispatch panel** (`dispatch`): the paint ack of the `model` message built from a model whose bead row has the
    result (`state` no longer ready/waiting for Sling, `held` for Hold, not `held` for Release hold). A
    `slingProgress` message for the bead is the optimistic content ("Starting…"). In a background tab it arrives when
    that model is posted (`arrival: 'model'`).
  - **Dispatch strip** (`dispatchStrip`): the paint ack of the strip message built from such a model. The strip shows
    counts, not rows, so a model update that leaves its message unchanged (nothing is posted) arrives at that update,
    once the strip's last post is painted. Sidebar closed: at the model.
  - **Issues list** (`issuesList`): the paint ack of the table page drawn with the cockpit's state of the bead (the
    row's menu state and Hold overlay). A bead with no row in the table (not among the issues it drew) or a hidden tab
    arrives at the model update; an unchanged page arrives like the strip.
  - **bead panel** (`bead`): only if open on that bead. The paint ack of the page drawn from the bead's issue and the
    cockpit's state; a hidden tab arrives at the model.
  - **Active Beads** (`activeBeads`): the first `getTreeItem` for the bead's row after the change event; a row
    showing the pending mark ("Starting…") is the optimistic content. The tree is a view of Sling always (the row is
    about to appear under Working) and of Hold or Release hold only when it already lists the bead. Sidebar hidden or
    the group collapsed: the tree's model update. `proxy: true`.
  - **Epics** (`epics`): the same for the bead's row under its epic (or No epic); an epic starts collapsed, so a
    collapsed parent arrives at the model update. `proxy: true`.
- **Samples file.** `~/.beadweaver/metrics/latency/YYYY-MM-DD.jsonl`, one JSON line per sample:
  `action`, `beadId`, `marks` per clock, `views[]`, `outcome`, `proxy`, build `commit`, and the writer:
  `session` (the window's `vscode.env.sessionId`) and `version` (the extension's package.json version), since
  every window's extension host appends to the same file (bw-eguh). Appended
  asynchronously and in order, off the UI path; files older than 14 days are pruned; a write
  failure is reported to a log callback and never thrown into the command.

## Forms (bw-pjwd.4)

Budget class `local form`. Three commands are timed to the form they open: `beadweaver.mergeReviewBead` to
the decision form (view `decision`), `beadweaver.openBead` to the bead panel (`bead`), `beadweaver.answerAsk`
to the ask form (`askForm`). `src/metrics/formLatency.ts` holds the contract; the command handlers are
`dispatchCommands.ts` (`mergeReviewBead`) and `src/views/formCommands.ts`.

- Each panel sets its page with a digest, `PaintChannel.setHtml(build, {beadId, kind, loaded})`, which the
  injected script exposes as `window.bwPaintDigest()`; the page's paint ack carries it. A sample is satisfied
  only by `loaded: true` and the form's own `kind` for that bead, so a loading placeholder (`loaded: false`)
  never closes the shown mark.
- A page that cannot show the bead (`kind: 'message'`, with the `error` it shows: a missing bead, a bead not
  awaiting a decision) ends the sample `failed` with that text as `reason`. `answerAsk` for an ask no longer
  pending shows its message at once and records `failed` the same way.
- **The decision form's sample closes at its first paint (bw-jgxh).** `DecisionPanel.render` draws at once what the
  bead's own row says (title, state, the agent's summary and handoff) and starts the slower reads (the epic's customer
  value, demo media, the gate's run records, the capacity cost) without waiting. Each part shows a "Reading …" marker
  (`data-read`) in its own place until its read lands, or "Could not read …: <why>" if it fails; each landing read
  draws the page again over the one shown, keeping scroll and typed fields (`pageState`). That first draw already
  carries `loaded: true` and kind `decision`, so the existing sample is satisfied by it: the metric is first paint, with
  no second field. The form being complete is not timed. A change-event redraw (`background`) waits for the reads
  instead, so a page already shown never flickers back to a marker.
- A form already open is only focused: nothing renders, so no sample is started. A palette pick's own wait
  is the user's and is not counted (the clock starts when the bead is chosen).
- `activate` wires one `ActionLatency` to the paint and responsive listeners, always on. Samples go to
  `BEADWEAVER_HOME` in production only; the test host and F5 write nowhere (`api.actionLatency.setSink`).

## State actions (bw-pjwd.5)

Budget class `bd write`. `beadweaver.launchBead` (Sling), `beadweaver.startSessionBead`, `beadweaver.holdBead` and
`beadweaver.releaseHoldBead` are timed until every visible view shows the bead's new state. Contract: `src/metrics/stateLatency.ts`; the views and their
visibility: `src/views/stateViews.ts`; wiring: `activate` in `extension.ts`.

- The clock starts when the handler has its bead (a palette pick's own wait is not counted), before the pending mark is
  set, so a tree's "Starting…" row is this sample's optimistic content.
- Every view reports a digest `{states: {<bead>: {state, held, pending?}}}` of the beads with an open sample (none when no
  action is open, so nothing is computed). Webviews: the host stamps it on the message it posts (`PaintChannel.post(message,
  digest)`) or the page it sets, and the paint ack hands it back. Trees: the digest of the fetched row. Expectations:
  Sling is confirmed once the bead is not ready/waiting, Hold once `held`, Release hold once not `held`; Sling has an
  optimistic one, `pending: 'sling'` (perceived clock only).
- Views are named in the sample (`views[]`, each with its own perceived and actual time); the overall time is the slowest.
  Only views open for the bead are named: a panel that is not open, the bead panel on another bead, Active Beads for a
  Hold of a bead it does not list.
- A view not showing the bead (background tab, row outside the rendered table, collapsed parent, sidebar hidden)
  arrives at its model update only when that model holds the result (`ActionLatency.onModelUpdate(view, content)` is
  content-checked), and costs no render: the panels compute the digest only while a sample is open and never post
  more or less because of it. A view whose content a model update leaves unchanged (`ActionLatency.onUnchanged`)
  arrives once its last send is painted (`PaintChannel.whenSettled`).
- **Start** (`launchBead`) and **Start & show** (`startSessionBead`, bw-zytd) are timed alike; "Sling" above and below
  means both. Each is held open for `completed`: a snapshot shows the session running **and** the launch has returned.
  *Why both:* a pending Start reads as running from the click (the store's overlay), so a sample closed on the snapshot
  alone ended in 0.3 s with none of the launch's steps in its phases. The wait for the launch is therefore not in
  `shownMs`; it is in `elapsedMs`, `completedMs` and `phases`.
- **failed**: the write's error was shown (`run` shows it, then ends the sample). **reverted**: the write came back ok,
  a view had shown the new or pending state, and the next snapshot does not hold the result. A slow read that began
  before the write could land as that snapshot and revert wrongly; none has been seen, and the cost is one sample.
- Not covered here: a webview with no `bwResponsive` report, so these samples carry no responsive mark.

## Every verb (bw-pjwd.8)

Every `ACTION_CATALOGUE` command (src/views/actionCatalogue.ts) is in `LATENCY_DEFINITIONS` or on `LATENCY_EXEMPT`
with a reason (src/metrics/catalogueLatency.ts); the `catalogue latency parity` test fails on a catalogue entry with
neither, so a new verb cannot go unmeasured. A definition carries the budget class (`local form`, `bd write`, or
`external`: opens an editor or terminal, arrival = the editor or terminal opened, no budget until measured), the views
expected to show the result, and whether it has a completed mark. The verbs of bw-pjwd.4 and .5 (`timedBy`) keep their
own recorders and are not sampled twice.

- **Generic timing** for the rest, applied where each command is registered (`timedCommand`): the clock starts when the
  command is invoked with its bead (a palette pick's wait is the user's, so a verb that needs an id and got none is not
  timed), and the `command` view arrives when the handler returns. For `bd write` and `local form` that arrival is a
  `proxy` (the write came back; no view's paint is observed); for `external` it is the real arrival. A failure the handler
  showed (`run`) or a throw ends the sample `failed`.
- **Completed marks**: Merge (Merged) and Verify now (its result) are held open until the bead's pending mark resolves,
  which the model refresh does once it shows the result (`PENDING_FROM_STATES`); a Verify now that refused leaves no pending
  mark and completes at once.
- **Exempt**: Copy bead/session id and Toggle ranking mode (no view changes, no wait), Sync with origin and Update main
  (their duration is git's and the network's, with their own output).
- Not yet: per-view arrival for the generic `bd write` verbs (they would need the state digests of bw-pjwd.5 per verb);
  until then their views are listed in the definition, not waited on.

## Webview buttons (bw-pupa)

The decision screen, the bead form and the ask form call the actions directly, not through a command, so `timedCommand`
never sees them. Their buttons are timed by the message the page posts: each of `DECISION_MESSAGES`,
`BEAD_PANEL_MESSAGES` and `ASK_FORM_MESSAGES` (the panel's own file) is in that screen's `*_LATENCY` table or
`*_LATENCY_EXEMPT` with a reason (src/metrics/catalogueLatency.ts), a test fails on one with neither, and the panel
ignores a message that is not listed. Other webviews (dispatch, planner, planning) are not covered by this check.

- A button that does what a command does records under the command's name (Merge, Set aside, Show session, Delete), so
  one action has one p95 wherever it started. Merge is held open for its completed mark the same way. The rest:
  `beadweaver.decision.*`, `beadweaver.beadForm.*`, `beadweaver.askForm.submit`.
- A refusal or a throw ends the sample `failed`. A submit that did nothing (an ask with no choice, an empty title)
  records nothing.
- Time the user spends answering a prompt is not counted: Set aside's and a confirmed write's clock restarts at the
  answer, and a declined one records nothing. The sidebar's Set aside still counts the answering time.
- The ask form's sample ends when the answer is handed to the session, after any follow-up bead a Scope ask creates.
- Edit gates (bead form) is exempt: it is mostly the user answering prompts.

## Outcomes

`ok | failed | timeout | reverted | abandoned`.

- **failed**: an error was shown; `reason` says why.
- **reverted**: optimistic content was shown and then contradicted; both the perceived shown time
  and the contradiction time are kept.
- **abandoned**: superseded by another action on the same bead, or a view it was waiting on was
  disposed.
- **timeout**: `ACTION_TIMEOUT_MS` elapsed; `elapsedMs` is that cap.

## Observational only

Hard rule: measurement must never cause a render, reveal, scroll, de-virtualization or
materialization the UI would not otherwise do. The recorder reads acks and model updates that
happen anyway; with no listener set the pages receive no ids and send no acks. Tests comparing
render and mutation counts with measurement on and off enforce this as views are wired (bw-pjwd.2
onward).

## Phases (bw-thum)

A slow action names its slow part. Every sample is a root span (`ActionLatency.begin` opens it, `src/metrics/tracing.ts`
`beginRoot`) and records `traceId` and `phases[]`: `name` (`bd update`, `git push`, `store read`, `refresh`),
`startMs` (offset from the sample's start), `durationMs`, `result` (`ok | error`) and, for a refresh, `via`. Longest
first, at most 20.

- **Which calls.** `runBd` (`bd <verb>`), `runGit` and the git runners of `branchPush.ts` and `beadWorkspaces.ts`
  (`git <verb>`), and the store reads in `store.ts` (`store read`, `store read closed`, `store read events`), plus the
  model refresh. They are `traceAsync` spans.
- **Launch steps** (bw-zytd). A Start and a Start & show also record each step of the launch as `launch: <step>`
  (`Launcher.launch`: waiting for its turn, boundary check, store check, config and sign-in check, eligibility,
  worktree, folder trust, dependencies, baseline, boundary, claim; the first-run confirmation in `DispatchActions`).
  *Why:* most of a slow launch is in calls no bd or git span covers. The launches of 2026-12-21 to 24 that took 25 to
  52 s spent 20 to 28 s in `npm ci` (the main checkout's `node_modules` did not match the lockfile), up to 22 s in the
  outside-changes baseline and about 5 s in the once-per-window `claude -p` sign-in probe, and their samples named
  none of it.
- **Attribution by async context.** The command handler runs inside the sample (`ActionSample.run`, called by
  `timedCommand` and the Sling/Hold commands), so a span started under it, across awaits, is its phase.
- **Attribution by time overlap.** The file watcher runs outside any command's context. A refresh (`store.refresh`) that
  *starts* while a sample is open, in another trace, joins that sample's phases (the refresh and the spans under it)
  marked `via: 'refresh'`. This is overlap, not causation: a refresh the action did not provoke is listed too, and
  the mark says so. A watcher event is itself a root span with `trigger: 'watcher'`.
- **Retains nothing at rest.** Spans are only made while a sample is open or the trace file is on (`beadweaver.trace.path`).
  The phase collector keeps a span only for an open sample (trimmed to the 40 longest, then 20, while it is open) and
  drops it otherwise; closing the last sample unregisters the tracer again. `retainedSpanCount()` is 0 at rest.
- **Report.** `scripts/metrics/latency.js` prints `slowest phase <name> <median>ms` per action: the phase most often
  longest across the action's samples, with its median in those samples; `-` for samples written before phases.
- **Observational only still holds.** A span reads the clock and allocates; it never triggers a render, a reveal or a
  read. The measurement on/off render-count tests run unchanged.

## Reason codes (bw-xydt)

A failure says why in one word. `reasonOf(err)` (`src/metrics/reason.ts`) gives: a `BackendError`'s `kind`
(`command-failed`, `bd-missing`, ...); an execFile error's string `code` (`ENOENT`) or `exit-<n>`; the readonly
`reasonCode` of `CityNotConfiguredError` (`city-not-configured`), `BranchCheckedOutError` (`branch-checked-out`) and
`CleanupTerminalError` (`cleanup-terminal`); else `unknown`.

- **Spans** record it as `error.type` (the OpenTelemetry convention) in `endSpan`. A validation span processor
  (`tracing.ts`) throws when a span ends failed with no `error.type` in the test host (`setSpanValidation('strict')`,
  set from `extension.ts` under `ExtensionMode.Test`) and warns once per span name elsewhere.
- **Samples** record `reasonCode` beside the free-text `reason` (which stays local) whenever `outcome` is `failed`:
  `ActionSample.fail(reason, err?)` takes the code from `err`; a failure the code only knows by its shown message
  is `unknown`.
- **Report.** `scripts/metrics/latency.js` prints `failures by reason: <code> <n>, ...`, most frequent first.

## Report and budgets

`npm run metrics` (and `npm run metrics -- --latency` alone, no bd store needed) prints the latency
section from `scripts/metrics/latency.js` (bw-pjwd.6): per budget class and per action, p50/p95 (nearest
rank) of shown perceived, shown actual, responsive and completed (no budget); counts of
ok/failed/timeout/reverted/abandoned; the view most often slowest; proxy samples flagged `~`. At most 30
lines, alerts included; the per-action rows are what get trimmed. A mark a sample never reached is left
out of that mark, never counted as 0.

Budget classes are the sample's `class`, lower-cased with spaces read as hyphens (`local form` is
`local-form`): `local-form`, `bd-write`, `external` (opens an editor or terminal; no budget until
measured) and `long-running` (Verify now: the handler returns when the verification does; no budget, bw-egej.10).
A sample with no class prints as `unclassed` and has no budget.

The report counts the user's real cockpit only (bw-ywjd): samples whose `beadId` starts `demo-` (demo windows) are
dropped, and `verifyNowBead` is always `long-running` even where an older build recorded it as `bd write`. Each breach
line ends `caused by <action> (<ms> ms)`, the action holding the slowest sample of that metric, and `breaches.json`
carries it as `cause`.

Fixed budgets, `scripts/metrics/thresholds.json` `latency.*`, evaluated through `alerts.js` and merged into
`breaches.json` by `report.js`'s `mergeAndWriteBreaches` (so the status bar shows them): `local-form`
perceived p95 and actual p95 at most 100 ms; `bd-write` perceived p95 and actual p95 at most 1000 ms;
responsive-after-shown (responsive mark minus actual shown, every class but `external` and `long-running`) p95 at most
300 ms. A run replaces only these five keys, so a clean run clears only the latency breaches. Proxy
samples count in the numbers and are flagged.

## Findings: the 2026-12-03 breaches (bw-egej.10)

Read from 582 samples in `~/.beadweaver/metrics/latency` on 2026-12-06 (`node scripts/metrics/report.js --latency`).
Verdict per breach: a measuring fault, or real.

- **bd write p95 161,477 ms: partly a measuring fault, fixed.** `beadweaver.verifyNowBead` was classed `bd write`, but its
  handler awaits the whole verification (`src/views/dispatchCommands.ts` `verifyNowBead` -> `actions.verifyNow`), so its
  "shown" mark is the checks finishing: p50 20.6 s, p95 48 min (26 samples, one of 56 min). That is the verification's own
  duration, not a write the user waits on. It is now class `long-running`, outside every budget, like `external`. What
  remains of `bd write` is real: `mergeBead` p50 5.5 s (its slowest phase is `bd update`, 2.1 s), `startSessionBead` 4.3 s,
  `closeIssue` 9.4 s, `launchBead` p95 13 s. A bd call costs about 1-2 s on this store; the every-write auto-push is the
  lead, not yet proven. Not fixed here.
- **local form p95 2,683 ms: real.** `mergeReviewBead` is 177 of the class's 203 samples: perceived p50 446 ms, p95
  1.8 s (decision form, slowest phase `refresh` 243 ms). `startEpic` p50 934 ms. Not a measuring fault; the 100 ms target
  is not met. Not fixed here.
- **responsive-after-shown p95 597 ms: real** for the same forms (`mergeReviewBead` responsive p50 747 ms).

The bead store's size (1,162 MB) and the leaked worktree are not latency and are not covered here.

## Bench (bw-pjwd.7)

`npm run bench:latency` (runner `scripts/bench/latency.js`; host `src/test/bench/`, started by `runBench.js`) runs each
starter action (Merge..., Open details, Answer, Sling, Hold, Release hold) 7 times (`--runs N`) on a fixture store in a
real extension host, takes the **median** of each mark per clock and judges it against the same fixed budgets
(`thresholds.json`, read by `budgetsFrom`): shown perceived and actual per class, responsive-after-shown 300 ms. A
miss prints `MISS <action> <mark> <clock>: median X ms > budget Y ms` and exits 1; a run that did not end `ok` is a miss
too. `--report-only` writes the same report and exits 0. It holds a test slot for the whole run and writes
`out/bench/latency.json` (medians, misses, confirmations).

- The fixture is the Sling/Hold suite's rig (`stateRig.ts`: real panels, strip and trees on a `FakeIssueBackend`) and
  the forms' (`formRig.ts`). A webview page cannot run in an extension host, so form pages are the paint script on a
  fake window: form numbers are the host's work up to the paint ack, not browser rendering, and responsive-after-shown
  is about 0 there. Sling, Hold and Release hold carry no responsive mark (see above).
- **Native trees.** The recorder times the row fetch (a proxy). For Sling the bench also asks the Active Beads provider
  for the rendered row (`getTreeItem` on `find(bead)`, test API, no screenshot) and checks it sits under Working with no
  "Starting..." mark; the result is `confirmations[]` in `latency.json` and an unconfirmed row is a miss.
- **CI** runs it with `--report-only` and uploads the JSON; it never fails on time (noisy hosted runners, a busy machine),
  only if the bench cannot run. Budgets bind on a developer machine.

## Why

Budgets judge slowness; the single timeout only bounds open state, so one constant serves every action.
The budgets are fixed targets, not discovered from a baseline: [decision](../decisions.md#latency-budgets-are-fixed-targets-from-day-one-not-set-from-a-baseline-2026-11-03-bw-pjwd).
