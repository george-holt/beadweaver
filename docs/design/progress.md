# Bead progress: phases, steps and a timeline

[Spec index](index.md) · Epic: bw-ajwn · Built so far: bw-ajwn.1 (events and the model), bw-ajwn.3
(observed system steps), bw-ajwn.6 (the current entry on the card, trees and strip)

**Status: mostly not built.** The event kinds and the pure `timelineOf` model
([src/dispatch/events.ts](../../src/dispatch/events.ts),
[src/dispatch/model/timeline.ts](../../src/dispatch/model/timeline.ts)) exist, the system side
emits `step` events of its own: `src/dispatch/mergeQueue.ts` (`re-verify`, `squash`, `push`,
`rebase`, `resolve-conflict`, `close`), `src/dispatch/verify.ts` (`handoff`, `acceptance`,
`rebase`, `rerun`, `test-integrity` — one pair per check that actually runs) and
`src/dispatch/launcher.ts` (the sling phases `onProgress` already reports, now also persisted) --
`CommandRun` (verify.ts) carries its own `durationMs` alongside each configured command's result
-- and the card, tree rows and sidebar strip already show a bead's current phase/step word when
events exist for it (`DispatchItem.currentPhase`, `src/dispatch/model/dispatch.ts`;
`currentPhaseWord`, [docs/design/dispatch-views.md](dispatch-views.md)'s card-word section).
Nothing yet calls `bw-phase.js` to self-report a phase, joins real test runs, or renders a full
timeline view — see "Still to build" below.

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

## Three surfaces *(bw-ajwn.6 built; .5 and .7 not yet)*

The same timeline model feeds three places, so they can never disagree about what happened:

1. **The bead timeline view** (bw-ajwn.5) — every phase, test pass and step, with durations, for
   one bead.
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
3. **Merge-queue step** (bw-ajwn.7) — the current step and its elapsed time, for each bead the
   queue is working.

## Long-term metrics *(not built — bw-ajwn.8)*

Across beads: phase durations and regrettable patterns (a Green with no prior failing run, long
thrash in one phase, repeated rebases), read from the same `phase`/`step` events via
`kit/scripts/bw-phase.js` and `scripts/metrics/phases.js`. Display only, the same as the per-bead
timeline — a pattern found here is something to go fix by hand, not something the system enforces.

## Still to build

- `kit/scripts/bw-phase.js`, called from `/bead` and `bw-dispatch` at each phase (bw-ajwn.2).
- The `runs.jsonl` → timeline join, with suite names, scopes and counts (bw-ajwn.4, including the
  new `scope` field on `runs.jsonl` entries that bead adds).
- The timeline view and merge-queue step surfaces (bw-ajwn.5, .7) and long-term metrics (bw-ajwn.8).
- The epic's closing demo (bw-ajwn.9): watching a bead go from scope to Red/Green to merged, and
  where the time went.
