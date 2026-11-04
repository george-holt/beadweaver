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
- **Samples file.** `~/.beadweaver/metrics/latency/YYYY-MM-DD.jsonl`, one JSON line per sample:
  `action`, `beadId`, `marks` per clock, `views[]`, `outcome`, `proxy`, build `commit`. Appended
  asynchronously and in order, off the UI path; files older than 14 days are pruned; a write
  failure is reported to a log callback and never thrown into the command.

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

## Report and budgets

`npm run metrics` (and `npm run metrics -- --latency` alone, no bd store needed) prints the latency
section from `scripts/metrics/latency.js` (bw-pjwd.6): per budget class and per action, p50/p95 (nearest
rank) of shown perceived, shown actual, responsive and completed (no budget); counts of
ok/failed/timeout/reverted/abandoned; the view most often slowest; proxy samples flagged `~`. At most 30
lines, alerts included; the per-action rows are what get trimmed. A mark a sample never reached is left
out of that mark, never counted as 0.

Budget classes are the sample's `class`, lower-cased with spaces read as hyphens (`local form` is
`local-form`): `local-form`, `bd-write`, `external` (opens an editor or terminal; no budget until
measured). A sample with no class prints as `unclassed` and has no budget.

Fixed budgets, `scripts/metrics/thresholds.json` `latency.*`, evaluated through `alerts.js` and merged into
`breaches.json` by `report.js`'s `mergeAndWriteBreaches` (so the status bar shows them): `local-form`
perceived p95 and actual p95 at most 100 ms; `bd-write` perceived p95 and actual p95 at most 1000 ms;
responsive-after-shown (responsive mark minus actual shown, every class but `external`) p95 at most
300 ms. A run replaces only these five keys, so a clean run clears only the latency breaches. Proxy
samples count in the numbers and are flagged.

## Why

Budgets judge slowness; the single timeout only bounds open state, so one constant serves every action.
The budgets are fixed targets, not discovered from a baseline: [decision](../decisions.md#latency-budgets-are-fixed-targets-from-day-one-not-set-from-a-baseline-2026-11-03-bw-pjwd).
