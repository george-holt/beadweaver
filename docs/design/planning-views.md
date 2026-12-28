# Planning views

[Spec index](index.md) · Epic: bw-1wr · Inputs: `docs/design_handoff_bead_dispatch_views/`
("Bead Cards" turns 1–3), [dispatch-views.md](dispatch-views.md)

**Status: partly built.** The Planning panel shell, its Progress tab (bw-1wr.2), its Goal-back
tab (bw-1wr.11), its readiness Board tab (bw-1wr.3), its epic Lanes tab (bw-1wr.4) and the
per-epic burn-up on the Progress tab (bw-1wr.5) and its value Ledger tab (bw-1wr.17) and its Options tab (bw-1wr.18) exist. The
opportunity-cost view bw-1wr's description scopes in does not.

## The panel

**Beadweaver: Open Planning** (and a Planning entry in the Views sidebar tree) opens one
`beadweaver.planning` webview panel per window, reusing it if already open — the same shape as
the Dispatch panel ([dispatchPanel.ts](../../src/views/dispatchPanel.ts)). It is a React/esbuild
page under `webview/planning/`, bundled to `dist/webview/planning.{js,css}` alongside Dispatch's
own bundle (`esbuild.js`).

It reads `DispatchStore.planning` — a `PlanningModel`
([planningModel.ts](../../src/views/planningModel.ts), built in bw-1wr.1), derived in the same
`refresh()` as the dispatch model, from the same snapshot, so the two can never disagree. The
host (`PlanningPanel`) turns that into a `PlanningView`
([planningPanelModel.ts](../../src/views/planningPanelModel.ts)) and posts the whole thing each
time; the page derives nothing, the same discipline as the Dispatch panel
([dispatch-views.md §10](dispatch-views.md)).

## The Progress tab

One row per epic, open or closed — the No-epic bucket is not an epic and never appears here.
Each row shows the epic's title, its done/in-progress/ready/blocked counts and a percent-done
bar. Two controls, held in the panel and kept across reloads in workspaceState (bw-1wr.12;
`PlanningPanel.restore`/`save`, [planningPanel.ts](../../src/views/planningPanel.ts)):

- **Include closed** — off by default; on shows closed epics too.
- **Sort** — by the epic's own bd priority, by percent done, or by last activity (over the epic
  and its work items). Each key has two directions. Choosing a key starts it in its default:
  priority ascending (most urgent first), percent done descending (most complete first), last
  activity descending (most recent first). Choosing the active key again reverses it (bw-tjpj).
  An epic with no activity sorts as the oldest, and one with no priority as the least urgent, so
  reversing brings them to the top. Ties break by id ascending in both directions, so the order
  is deterministic. The active button shows an up (ascending) or down (descending) arrow and
  names the direction to screen readers. The host owns the direction: the page posts only the
  key clicked. It is kept with the key in workspaceState; a save without it is the default.

Under the bar, each row draws the epic's **burn-up** as inline SVG (`webview/planning/burnup.tsx`):
cumulative created (dashed) and closed (the bar's fill colour) per UTC day, from the epic's first
work item's creation to today, on one scale, so the gap between the lines is the open work. The
points are `EpicProgress.burnup`, built by `buildBurnup` in the same `derivePlanning` pass as the
counts and over the same work items, so the last point always equals the row's total and done.

The dates are `Issue.createdAt` and `Issue.closedAt` (`src/backend/types.ts`), which both readers
fill: `bd list --all --json`'s `created_at`/`closed_at` (`bdBackend.ts`) and the export
snapshot's (`snapshotFile.ts`). No new bd read was added.

**Where the done count comes from** (bw-gpfr). The done count, the percent, the closed line and the
list of closed epics are all derived from the closed beads in `DispatchSnapshot.issues` and
`DispatchSnapshot.closed` together, each id once. With the export snapshot on,
`SnapshotFileReader.listAndClosed()` hands the closed beads over in `closed` only; a `bd` spawn
keeps them in `issues`. `derivePlanning` joins the two (the `issues` copy wins), so the numbers do
not depend on how the store was read, and an open bead under a closed parent still counts toward
its epic.

The series is drawn from each bead's **current** state, not a history, so the rules are:

- **Reopened beads.** A bead counts as closed only while its status is `closed`, on its
  `closedAt` day (else its `updatedAt` day). `bd reopen` clears `closed_at`, so a reopened bead
  counts as created only and its earlier close is not drawn; a re-closed bead counts once, on its
  latest `closedAt`. *Why:* the snapshot has no close history to draw the dip from, and this keeps
  both lines monotonic and the last point equal to today's done.
- A close dated before its own creation counts on the creation day, so closed never exceeds
  created.
- A bead with no usable date counts on the last day, so it is never dropped from the totals.

Clicking a row opens the Dispatch panel already on its bead graph, which always shows every epic: epic focus
(`DispatchStore.focusEpic`, a graph filtered to one epic) was removed in bw-dmsk, because a window could be left
stuck on one epic with nothing to undo it. The row selects and reveals nothing else (bw-dmsk's decision: the click
is navigation to the graph, and the epic is found there, or spotlighted from its lane head).
That second part — not just opening Dispatch, but landing on the graph tab — needed a small
one-shot message the Dispatch panel did not have before this bead: `HostMessage`'s `showGraph`
variant (`dispatchPanelModel.ts`), sent by `DispatchPanel.requestGraph()` (immediately if the page
is already `ready`, queued otherwise) and wired to `vscode.commands.registerCommand` as
`beadweaver.showDispatchGraph` — an internal command, excluded from the command palette and from
the Views tree's "every open command needs an entry point" check the same way `openBead` and
`slingBatch` are.

## The Goal-back tab

Pick a target bead from a dropdown of every open work item and get back exactly the beads that
still block it — its transitive unfinished blockers (`Issue 1`), computed by
[`computeGoalBack`](../../src/dispatch/model/goalback.ts) over the same `unmet` edges graph.ts
already resolves to open `blocks` targets (`DispatchItem.unmet`), so the route can never disagree
with the Progress tab's buckets or the Dispatch panel's graph.

The route is partitioned into **waves**: wave *n*'s beads have every route blocker in an earlier
wave, and no wave holds more beads than the slot cap (the dispatch cap, `ledger.cap`) — so a wave
is a plausible batch to dispatch together. A dependency cycle among route beads (should not occur
in practice, since `unmet` only ever names a real open `blocks` target) is placed by id rather than
hung forever, the same cycle-safety discipline as `computeGraph`/`computeFixPreview`.

Stats shown: beads on the route, number of waves, the widest wave, and **untouched** — open work
items that are neither the target nor on its route, i.e. what picking this goal leaves alone.
`buildGoalBackView` ([planningPanelModel.ts](../../src/views/planningPanelModel.ts)) adapts
`DispatchModel.items` into `computeGoalBack`'s input and is the only new piece of host state
(`PlanningPanel.goalBackTarget`, restored across reloads unless the bead is gone, bw-1wr.12).

## The Board tab

Bead Cards 2b's readiness board (bw-1wr.3): five columns — **In flight**, **Ready now**,
**Ready-gated**, **One step**, **Further out** — holding every open work item as a card, in the
column of the bucket `derivePlanning` already gave it (`PlanningModel.buckets`, from
`bucketOf`). [`buildBoard`](../../src/views/planningModel.ts) only groups by that map, never
re-derives a bucket, so the board cannot disagree with the Progress tab's counts. Within a column,
cards go most urgent first (`effectivePriority`), ties by id.

A card shows id, type, priority and title. A Ready-gated card says which gate fails — the first
failing gate of `DispatchItem.gates` with its detail (`criteria: …`, `label: …`), or
`label: carries the "draft" label` for a leftover retired draft label (gated like any label gate; the Draft state is gone, bw-qktp). One step and
Further out cards show how many open blockers they wait on.

Two filters, **Epic** (an epic with open work, or No epic) and **Type** (an issue type among open
work), each offering only values that currently have cards; a value no longer offered (the epic
finished since) falls back to all rather than showing an empty board. The host validates a filter
from the page against the options it last posted. Clicking a card runs `beadweaver.openBead`
(the bead panel); right-clicking gives the shared bead menu, since each card carries
`contextProps` and the `webview/context` entries match any `beadweaver.*` webview. The filters
persist with the rest of the panel's state (`boardEpic`/`boardType`, bw-1wr.12's mechanism).

## The Lanes tab

Bead Cards 2a's epic swimlanes (bw-1wr.4): one lane per open epic that has open work, in **epic
order** — `DispatchModel.epics`, i.e. the epics' bd priority, then created_at, then id (Q11 in
[dispatch-views.md](dispatch-views.md)), the same order the Epics tree and the Dispatch graph's
lanes use, and the one the Dispatch panel's epic reordering writes — then **No epic**. A bead whose
epic is closed rides in No epic, as on the Dispatch graph. An open epic with no open work gets no
lane: it would be an empty row.

Four columns by **steps to ready**: **In flight** (0), **Ready** (1), **2 steps**, **3+ steps**.
The column is the bead's `DispatchItem.tier` (0 held, else min(3, 1 + wait)), never re-derived,
so a gated bead with no unmet blocker sits under Ready (it is one step away; the gate is the Board
tab's concern) and the lanes always agree with the dispatch ranking.
[`buildSwimlanes`](../../src/views/planningModel.ts) builds the lanes, compact cards (id and
title) most urgent first, and the **edges**: every unmet `blocks` edge (`DispatchItem.unmet`)
whose two ends are cards in different lanes, blocker to waiter. An edge inside one lane is not
drawn — the column already says how far a bead is from ready. The page draws the host's edges
dashed in an SVG over the grid, measuring the cards after layout (and again on resize); an edge
touching the selected card is highlighted.

Clicking a card makes it the **shared selection** (`DispatchStore.select`, the selection the trees
and the Dispatch panel's views read) and reveals it in the Active beads tree, the same as a
selection in the Dispatch panel; a selection made elsewhere is marked on the lanes, since the panel
reposts on every store change. Right-click gives the shared bead menu (`contextProps`).

## The Ledger tab

Bead Cards 3d's value ledger and idle-value gauge (bw-1wr.17): every bead holding a slot
(`usesSlot`, the cap's own count) and every eligible bead not started (the Ready-now bucket) as a
block. A block's **area is its share of the total value**, where value is the WSJF score's value
term (`Score.value`, bw-1wr.14): `rank_value`, else 3 when unjudged. A bead with no value or
flywheel judgment is flagged `unjudged` in the model and the tab **hatches** it, so a default never
reads as a judgment. Above the blocks an **idle-slot strip** draws one cell per slot, filled for
in-session beads and dashed for idle ones, and a line reads `N slots idle, X value waiting`:
idle is the cap minus in-session (never below 0), and value waiting is the sum of value over
eligible beads not started. [`buildLedger`](../../src/views/planningModel.ts) builds all of it, so
the page derives nothing. `ledger` is a `PlanningTab`, kept across a reload with the other tabs
(bw-1wr.12). Clicking a block opens the bead.

## The Options tab

Bead Cards 3b, "Choose your next unlock" (bw-1wr.18): the top 5 eligible beads (the Ready-now
bucket) as **option cards**, in stack-rank order: each card's position is `DispatchItem.rank.epic`,
the queue's own stack-rank position, so the cards never disagree with the Dispatch queue. A card
shows a **value bar** (the WSJF value term, `Score.value`, hatched when unjudged, as on the Ledger),
the **OPENS** count (direct waiters freed when it closes) and the **value forgone** by not choosing
it over the best alternative: the best *other shown card's* value minus its own, floored at 0, so the
best card reads "Best value of these" and a lone card has nothing forgone.
[`buildOptions`](../../src/views/planningModel.ts) builds all of it; the page derives nothing.
**Sling** on a card posts the Dispatch panel's own `beadweaver.launchBead` (`{ id, beadState:
'ready' }`), no new sling path, and only for a card the page was shown; clicking the title opens the
bead. `options` is a `PlanningTab`, kept across a reload with the other tabs (bw-1wr.12).

## Not built yet

- The opportunity-cost view — one of bw-1wr's other children. (The
  burn-up, bw-1wr.5, and persisting the tab, Include-closed, sort, Goal-back target and board
  filters across a reload, bw-1wr.12, are built; see above.)
