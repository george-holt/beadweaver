# Planning views

[Spec index](index.md) · Epic: bw-1wr · Inputs: `docs/design_handoff_bead_dispatch_views/`
("Bead Cards" turns 1–3), [dispatch-views.md](dispatch-views.md)

**Status: partly built.** The Planning panel shell, its Progress tab (bw-1wr.2) and its Goal-back
tab (bw-1wr.11) exist. The readiness board, swimlanes, burn-up and opportunity-cost views bw-1wr's
description scopes in are not.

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
bar. Two controls, held in the panel (not persisted across reloads — bw-1wr.12 is the bead for
that):

- **Include closed** — off by default; on shows closed epics too.
- **Sort** — by the epic's own bd priority (most urgent first), by percent done (most complete
  first), or by last activity (most recent first, over the epic and its work items). Ties break
  by id, so the order is deterministic.

Clicking a row focuses that epic (`DispatchStore.focusEpic`, the same shared focus the Epics tree
and the Dispatch panel's epic picker use) and opens the Dispatch panel already on its bead graph.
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
(`PlanningPanel.goalBackTarget`, not persisted across reloads — bw-1wr.12).

## Not built yet

- Readiness board, epic swimlanes, burn-up, value ledger, option cards — bw-1wr's other children.
- Persisting the panel's tab, Include-closed, sort and Goal-back target across a reload
  (bw-1wr.12).
