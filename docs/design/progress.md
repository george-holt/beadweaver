# Bead progress: phases, steps and a timeline

[Spec index](index.md) · Epic: bw-ajwn · Built so far: bw-ajwn.1 (events and the model), bw-ajwn.3
(observed system steps), bw-ajwn.4 (test passes joined from runs.jsonl), bw-ajwn.6 (the current
entry on the card, trees and strip), bw-ajwn.7 (the Queue tree's own step and retry), bw-ajwn.8
(long-term metrics across beads), bw-ajwn.2 (`bw-phase.js` self-reports), bw-ajwn.5 (the bead panel's
Timeline), bw-ajwn.9 (the live end-to-end demo and the three gaps it found)

**Status: built.** Everything below runs live; see "Live, end to end" for the demo. The event kinds and the pure `timelineOf` model
([src/dispatch/events.ts](../../src/dispatch/events.ts),
[src/dispatch/model/timeline.ts](../../src/dispatch/model/timeline.ts)) exist, the system side
emits `step` events of its own: `src/dispatch/mergeQueue.ts` (`re-verify`, `squash`, `push`,
`rebase`, `resolve-conflict`, `close`), `src/dispatch/verify.ts` (`handoff`, `acceptance`,
`rebase`, `rerun`, `test-integrity` — one pair per check that actually runs) and
`src/dispatch/launcher.ts` (the sling phases `onProgress` already reports, now also persisted) --
`CommandRun` (verify.ts) carries its own `durationMs` alongside each configured command's result
-- and the card, tree rows and sidebar strip already show a bead's current phase/step word when
events exist for it (`DispatchItem.currentPhase`, `src/dispatch/model/dispatch.ts`;
`currentPhaseWord`, [docs/design/dispatch-views.md](dispatch-views.md)'s card-word section), with
a retried step (a merge-queue push race) naming its attempt and cap, seconds-precise
(bw-ajwn.7). `/bead` and `bw-dispatch` self-report each phase through `bw-phase.js` (bw-ajwn.2),
and the bead panel draws the full Timeline with the bead's joined test runs (bw-ajwn.5, wired live
by bw-ajwn.9).

## Why

A developer running several beads at once — dispatched or manual — can't tell what a session or
the merge queue is doing right now, how far through the bead's behaviors it is, or where the time
went: the cockpit says only "Working 23m" or "Merging", so today they read raw transcripts or
wait. Across beads they also can't spot regrettable behavior (a Green with no prior failing run,
long thrash in one phase, repeated rebases) to correct it. This page is the spec for closing both
gaps: a per-bead timeline, and the long-term metrics behind it (bw-ajwn.8).

## Two sources, one timeline

Every entry on a bead's timeline carries a `source`:

- **`reported`** — a phase an agent announced about its own work, via `bw-phase.js` (bw-ajwn.2),
  called from `/bead` and `bw-dispatch` at each phase. This is what the agent *says* it is doing.
- **`observed`** — a step the system itself ran and timed: a verify check, a merge-queue step, a
  launch phase, a rebase (bw-ajwn.3), or an in-session test pass joined from the shared test-run
  log (bw-ajwn.4).

**Self-reported phases are never verification evidence**
([decision](../decisions.md#self-reported-phases-are-never-verification-evidence-2026-10-18-bw-ajwn)):
only `observed` entries may count as proof that an acceptance criterion passed. A capable agent
could plausibly cite its own "Green 3.2" as proof that AC 3 passes; the agent is not the trust
base. `verify.ts` ignores `reported` entries entirely. Display only, never enforcement — nothing
here blocks a phase, retries a step, or gates a merge; it is read, not acted on.

## Phases

A `phase` event ([src/dispatch/events.ts](../../src/dispatch/events.ts)) is one of:

`scope`, `read-source`, `seams`, `interfaces`, `red`, `green`, `refactor`, `rebase`, `handoff`

in the order a bead normally moves through them; `rebase` and `handoff` can recur. A phase event
carries an optional `ac` and `behavior` (see numbering below) and an optional free-text `name`
(e.g. `red` on AC 3 behavior 2 might carry `name: "parses negative durations"`).

Phase events are bead comments, not a local file
([decision](../decisions.md#phase-events-are-bead-comments-not-a-local-file-2026-10-18-bw-ajwn)):
they sync with the bead through Dolt and read the same on every backend, where a local JSONL (like
`test-results/runs.jsonl`) would be invisible to Gas City and other machines.

## Red/Green numbering: `<AC>.<behavior>`

A bead's acceptance criteria are numbered 1-based, same as `ac_evidence`'s `criterion`
(`docs/design/conventions.md`). Within one criterion, each red/green cycle is one **behavior**:
the first failing-then-passing test written against that criterion is behavior 1, the next is
behavior 2, and so on. A phase event for a red or green names both: `ac: 3, behavior: 2` is "the
second behavior under acceptance criterion 3." This is how a timeline, a card or a strip shows
"3.2" instead of a bare phase name.

## Steps

A `step` event is `{step, edge: started|ended, outcome?, detail?}`: a name (`verify`, `merge`,
`rebase`, a launch phase, …), which edge of the step this is, and — on `ended` — an outcome and a
detail string. Steps pair FIFO by name: the earliest unmatched `started` closes on the next
`ended` of the same name, so repeated steps (retried verify, several rebases) each get their own
timeline entry with their own duration.

## The timeline

`timelineOf(events, testRuns)`
([src/dispatch/model/timeline.ts](../../src/dispatch/model/timeline.ts)) is a pure function from a
bead's `phase`/`step` events (already parsed, `StoredEvent[]`) and its joined test runs (shared
log, `scripts/test-log.js`'s `runs.jsonl`, scoped to this bead — bw-ajwn.4 does the join itself) to
an ordered list of entries plus the one still open:

- Every entry carries `kind` (`phase`|`step`|`test-run`), a `label`, optional `ac`/`behavior`,
  `startedAt`, `source`, and an optional `outcome`.
- **`durationMs`** is computed two ways depending on the entry's source: a `reported` (phase)
  entry's duration runs to whatever starts next on the merged timeline — a later phase, a step, or
  a test run that happened to fall inside it — because a bare phase announcement has no end of its
  own. An `observed` entry (a step, a test run) uses its own self-contained end instead: the
  step's matching `ended` event, or the test run's own recorded duration.
- An entry with no `durationMs` yet is **open**. A phase with nothing after it is open (the agent
  is presumably still in it); a step with a `started` but no matching `ended` is open regardless
  of what else happens later. A test run is never open — its duration is already known when it is
  logged.
- **`current`** is whichever open entry started most recently — the thing most plausibly
  happening right now. With no open entries, there is no current entry.

## The journey *(built: bw-aftb.3)*

`journeyOf(events)` (`src/dispatch/model/journey.ts`, beside `timelineOf`) turns the `state` events into the
ordered lifecycle states a bead went through: each with a duration (to the next state), its `cause`, its
`source` (an event with none reads `unknown`, never `observed`) and the verb / verify / reconcile / session
events that fell inside it. It flags `loops` (Verifying back to Running, counted), `skipped: 'verifying'`
(reached needs-merge or merged with no Verifying before), `incomplete` (no state events: an older bead) and a
`reported` state whose later observed event contradicts it (a failed verify, an observed `failed`):
`contradicted`. The store loads events for active beads only, so a closed bead has no journey.

## Three surfaces *(built: bw-ajwn.5, .6, .7)*

The same timeline model feeds three places, so they can never disagree about what happened:

1. **The bead timeline view** (bw-ajwn.5) — every phase, test pass and step, with durations, for
   one bead. Durations are seconds-precise, and under a second they show tenths ("0.3s", at least
   "0.1s"; bw-ntmj), here and in the decision screen's Checks table, which uses the same
   `formatTimelineDuration`. Why: a real check can finish in a quarter of a second, and "0s" beside
   its passing count read as nothing having run. Only a duration of exactly 0 reads "0s".
2. **Current phase on card, trees and strip** (bw-ajwn.6, built) — the `current` entry's label
   (and `<ac>.<behavior>` where it has one), shown wherever a bead's card appears today: the graph
   card (`cardLook`), the tree rows (`dispatchTreeModel.ts`'s row descriptions) and the sidebar
   strip (`dispatchStripModel.ts`'s `current` list) all read it through one shared
   `currentPhaseWord` (`src/views/dispatchGraphModel.ts`), so they cannot disagree. `derive()`
   reads `snapshot.events` (loaded by `store.ts` for any live-labelled bead) and runs it through
   `timelineOf` itself, onto `DispatchItem.currentPhase`/`currentPhaseAgeMs` — see
   [dispatch-views.md](dispatch-views.md)'s card-word section for the exact wording rules. No
   events for a bead (the case until bw-ajwn.2/.3 land) leaves every word exactly as it was before
   this bead.
3. **Merge-queue step** (bw-ajwn.7, built) — the Active Beads pane's own Queued and Merging groups
   (the "Queue tree"): a queued bead's own word gets its wait so far appended ("Queued · 3m", from
   `queuedAgeMs`, since a queued bead carries no step events of its own -- the launcher's sling
   phases always close out before a bead ever becomes `dispatch-queued`); a merging bead's step
   word goes through `currentPhaseWord` like every other surface, but seconds-precise under a
   minute (`stepDurationStamp`, `dispatchGraphModel.ts`) since a retried step is usually seconds
   old, and names the attempt when it is one: "Merging: push (retry 2/3) · 20s". The retry itself
   is `timelineOf`'s own job (`TimelineEntry.retry`, `CurrentPhase.retry`): the open step's most
   recent same-named predecessor's `detail` -- the merge queue's push-race "attempt N of M" wording,
   the only step that emits it today -- names the next attempt and the same cap.

## Long-term metrics (bw-ajwn.8)

Across beads, not one: phase durations and regrettable patterns, read from the same `phase`/`step`
events (bead comments) plus the shared test-run log, by `scripts/metrics/phases.js`:

```
node scripts/metrics/phases.js [repoDir] [--json] [--threshold-ms <n>]
```

With no flags it prints a plain-text report against the live store at `repoDir` (default: the
current directory); `--json` prints the same result as one JSON object instead, one key per
pattern below (`node scripts/metrics/phases.js --json` exits 0 against the live store). It reads
`bd list --all --json` plus `bd comments <id> --json` for every bead that has any, and the shared
`runs.jsonl` (`scripts/test-log.js`) — both read-only, no writes. Like the per-bead timeline, this
is display only: a pattern found here is something to go fix by hand, not something the system
enforces (`verify.ts` still never looks at `phase`/`step` events either way).

The six patterns, each one key of the JSON report:

- **`phaseDurations`** — median and p90 duration per phase name, across every bead's closed
  (non-open) phase entries. A phase entry's duration runs to whatever starts next on that bead's
  own merged timeline (a later phase, a step, or a test run), the same rule as `timelineOf`
  (`src/dispatch/model/timeline.ts`). A phase with no closed samples yet reports `n: 0` and `null`
  medians rather than being left out — no data is not zero.
- **`greensWithoutFailingRun`** — a `green` phase report with no failing test run (from
  `runs.jsonl`) anywhere in the window before it (the previous phase report on that bead, up to
  this green; the start of the bead's history if there is no previous one): declared green without
  ever demonstrating the failure it is supposed to follow.
- **`redsWithoutFailingRun`** — a `red` phase report with no failing test run anywhere in its own
  window (this red, up to the next phase report, or still open if there is none): declared red
  with no actual failing run ever recorded to back it.
- **`phasesOverThreshold`** — every closed phase entry whose duration exceeds `--threshold-ms`
  (default 2 hours) — "long thrash in one phase."
- **`rebaseRetryCounts`** — per bead (only beads with at least one of either, to keep the list to
  the beads actually showing the pattern): how many rebases (a self-reported `rebase` phase, or an
  observed `rebase` step starting) and how many merge retries (re-verify steps beyond the first —
  the first verify attempt is not itself a retry).
- **`beadsWithNoReportedPhases`** — beads the system observed stepping through work (at least one
  observed `step` event) whose agent never self-reported a single phase: not calling
  `bw-phase.js` once it exists (bw-ajwn.2), the "agents not reporting" gap.

Reimplemented in plain JS rather than requiring `src/dispatch/events.ts` or `model/timeline.ts`, so
the script runs standalone with no compile step first — the same convention as every other module
in `scripts/metrics/`.

## The merge queue's inner steps (bw-qxcq)

The queue's `re-verify` step (`MergeQueue.reverify`) passes `events` into `checkBead`, so each check it runs
(`handoff`, `acceptance`, `rebase`, `rerun`, `test-integrity`) records its own started/ended pair *inside* the
open `re-verify` pair, exactly as `runVerify` does. `timelineOf` takes the latest-started open entry as current,
so while `rerun` is open inside `re-verify` the card and the Queue tree read "Merging: rerun · 30s", not an
opaque "Merging: re-verify" for the whole multi-minute run; `re-verify` names the card again between checks.
A `rebase` step inside `re-verify` is the check's own; the queue's separate land-recovery `rebase` step stays a
sibling after it.

## Test-run progress (bw-awcj)

A test run is the longest single step verify and the merge queue have, so while one is open the word carries
how far it is: **"Merging: rerun · tests 212/480 · 1m 40s"**, **"Verifying · running npm test · tests 212/480,
1 failed"**. `tests <done>/<total>`; where the runner cannot know the total (mocha `--parallel`, the
integration tier) it reads `tests 212 run`; `, N failed` is appended the moment the first failure lands, so a
red run shows before it ends. Card, queue tree and strip all read it through `currentPhaseWord`
(`src/views/dispatchGraphModel.ts`); it is shown only for a `verifying` or `merging` bead.

**Source: a progress file the runner writes, polled, not a streamed reporter.** Any mocha runner that goes
through `trackMochaRun` (`scripts/test-log.js`: the extension-host suite behind `npm test`, and the integration
reporter) writes `test-results/progress/<bead>.json` (`scripts/test-progress.js`) beside `runs.jsonl` in the
main checkout, so one place serves every worktree. The bead is `BW_RUN_BEADS` (set by verify's and the
queue's `runLogEnv`; a batch lists several, each gets the file), else the branch's `bead/<id>`; a run with
neither (a user's `npm test` on main) writes nothing. The file holds `{pid, tier, startedAt, at, done, failed,
total?, file?}`, written at most every 500 ms, at once on a failure, and removed when the run ends.
`DispatchStore` reads the directory on every refresh (`liveTestProgress`, `src/dispatch/testRuns.ts`) and keeps
the 5 s refresh timer going while any file exists. A file whose pid is gone or that has not been rewritten for
two minutes is a crashed run's: ignored and removed, so it never reads as running.

*Why a file, not the reporter stream.* The tests run in a child (`npm test` -> a downloaded VS Code), whose
output the host only collects at the end (`runCommand`); parsing it would couple the word to one reporter's
text. A file needs nothing from the process boundary, touches neither the bead store nor the repo under test,
and the same file serves any future runner that can write JSON. The ETA-from-`runs.jsonl` alternative was left
out: the count already moves, and a past duration says nothing about a run on a loaded machine.

## Live, end to end (bw-ajwn.9)

The epic's closing demo, `npm run demo:progress` ([docs/demos/bw-ajwn.9/](../demos/bw-ajwn.9/walkthrough.md)),
starts one bead in an isolated workspace and watches it through to merged with nothing seeded. Running it
found three gaps between the pieces, fixed in that bead:

- **The card's phase did not move while a session worked.** A phase report is a bead comment, which changes
  nothing the snapshot watches, so the store re-derived only on some unrelated change: the card sat on
  "Scope · 0m" while the session reached its handoff. `DispatchStore` (`src/dispatch/store.ts`) now
  re-derives every `EVENT_REFRESH_MS` (5 s) while any bead carries an `EVENT_LABELS` label, and stops when
  none does.
- **Verify's checks recorded no steps at a session's end.** `runVerify` (`src/dispatch/verifyWorkspace.ts`)
  called `verifyBead` without the event sink, so `runCheck` recorded nothing and the Timeline showed one long
  `handoff` phase where verify's work was. It now passes `events` through.
- **The live bead panel never joined test runs.** `BeadPanelActionsDeps.testRuns` (`src/views/beadPanel.ts`)
  supplies them; `extension.ts` wires it to `testRunsFor` against the open folder's repo.
