# Showing what blocks what: options for the Dispatch graph

*(options page, not built; bw-pwtv.)* **Decided 2026-10-17:** the user picked the iteration-2 set from the
[design canvas](https://claude.ai/artifact/3ah5ACHvw4wACm9DD299Rm): A.1 (this page's option B without a separate plan
level: a dependency graph with no state columns, at an epics and a beads level of detail, with chain folding), the
focus view (D) with the trace (B's third level) and a mini-map, and the matrix (E), built **beside** today's lanes
graph. C was dropped; F and G were not taken forward. Planned as epic **bw-uczr**; decisions in
[decisions.md](../decisions.md#dependency-views-position-shows-structure-state-rides-on-the-card-2026-10-17-bw-pwtv).
The rest of this page is the options as they were reviewed. As built, both the beads level and the Graph view
**stack epic boxes top to bottom, one column, left-aligned, each as wide as its own content** -- not packed into rows
toward a 16:10 canvas, which ran a row of epics off the panel's right edge (bw-zmze, 2026-10-30;
[dispatch-views.md](dispatch-views.md#the-graph-canvas-rev-4-bw-vczt4)).

The Dispatch graph uses position for **state**: four fixed columns (Ready, In flight, Next, Later) inside one lane
per epic ([dispatch-views.md, "The graph canvas"](dispatch-views.md#the-graph-canvas-rev-4-bw-vczt4)). It barely
answers *what to do next*. It doesn't answer *why is this stuck* or *what is the shape of the plan*. This page sets
out **seven different ways** to fix that, each with a sketch, what it is good and bad at, and what it would cost, so
the user can choose a direction, or a combination, before anything is prototyped.

## 1. The problem

- **Why a bead is blocked takes many clicks** to find, and today the sidebar is the only place to work it out (user,
  2026-10-17).
- **"2+ steps" is one column, so long chains collapse into it.** The model's `depth` is capped at 2
  (`Math.min(2, d + 1)` in [graph.ts](../../src/dispatch/model/graph.ts), although its doc comment says "uncapped"),
  so nothing past "2+" is even computed. The true step count is `wait`, or the longest chain of open blockers
  (Release ladder: 17 steps). On
  `bw-demo`, Release ladder puts all 18 beads in Later. Every line between them joins two cards in the same column,
  so the router loops each one out and back through the same two gutters
  (`dispatchEdges.ts`'s `backward()`, removed by bw-pter when the Graph view moved to this view's layout and
  router: [dispatch-views.md](dispatch-views.md#the-graph-canvas-rev-4-bw-vczt4)). The loops merge into what looks like a box
  around the column: 49 overlapping line pairs in spike bw-zahq
  ([findings](../../scripts/spike/elk-layout/README.md)).
- **Position repeats what the card already says.** Every card leads with a state icon and word, and the ledger bar and
  Beads list show state again. Position is the strongest visual channel, and it's spent on the repetition.

## 2. What a good answer must do

Each option below is scored against these:

| | Criterion | Why |
|---|---|---|
| Q1 | **What to do next**: which move frees the most work | the graph's job today, done barely |
| Q2 | **Why is X stuck**: from a blocked bead to the move that frees it, in one step | the user's biggest friction |
| Q3 | **Shape of the plan**: chains, bottlenecks, links between epics, progress | not answered at all today |
| F | **Few clicks, act in place** from the cause | user's direction, 2026-10-17 |
| Z | **Zoom with agility** between all three | user's direction |
| S | **Stable**: a state change doesn't move things | a live cockpit reshuffling under you loses your place |
| N | **Scale**: largest epic 18 open, No epic 101, about 300 open overall ([§13](dispatch-views.md#13-scale-measurements-and-design-rules)) | |
| C | **Cost** to build, and what it replaces | |

## 3. Parts every option shares

These don't depend on the option chosen. Any option can use them.

### 3.1 The blocker trace: what counts as a reason

Walk a bead's unmet blockers (`unmet`) transitively. A **root cause** is an upstream open bead with no unmet blockers of
its own: the place where the chain can move. Group roots by **whose move it is**, from states and attention levels the
model already has:

| Group | States (model) | Says | Verb (first in the [verb contract](../decisions/archive/product.md#dispatch-graph-v4-design-handoff-rev-4-is-the-input-and-its-open-questions-are-settled-2026-10-07-bw-vczt1)) |
|---|---|---|---|
| **Waiting on you** | needs input, failed, awaiting merge, session lost, running+stalled, yours+stale | "rel06 has a question for you (2h)" | Input needed…, Merge…, Relaunch, Connect… |
| **Not ready to start** | gated (no criteria, needs-design, needs-decision), deferred | "rel03 needs acceptance criteria" | Plan, Open bead |
| **Nobody has started it** | ready | "rel02 is ready and not started" | Start |
| **The system has it** | running, retrying, verifying, merging, queued, waiting for capacity | "rel05 is being worked on (23m)" | none; it clears on its own |
| **Yours, in progress** | yours | "You're working on rel04" | Open terminal |

A headline names the fastest way forward ("rel14 is 8 steps from starting; fastest unblock: answer rel06's question").
A **cycle** is its own reason ("rel08 and rel09 wait on each other"; today the depth guard quietly files it under Later).
Intermediate "Blocked by 1" beads are links, never causes.

### 3.2 Leverage: *unlocks N*

`unblockCount`, the number of open beads waiting on a bead directly or through others, is already in the model
([graph.ts](../../src/dispatch/model/graph.ts)). Shown as "unlocks 7", it turns *what to do next* into reading a
number.

### 3.3 Acting in place

Wherever a root cause is listed, its verb is a button. **This amends a decision:** Peek was chosen *without* verb
buttons because the context menu had them
([bw-vczt.7](../decisions/archive/product.md#peek-replaces-the-graph-popover-the-bead-menu-in-four-groups-s-space-enter-and-esc-on-the-hovered-card-2026-10-09-bw-vczt7);
[bw-pqcq](../decisions/archive/product.md#the-inspector-column-is-gone-the-list-expands-the-selected-row-the-graph-shows-a-popover-without-buttons-2026-10-09-bw-pqcq)
said to revisit "if users want verbs in the popover after all"). A root cause is several steps upstream and often off
screen, so reaching its context menu *is* the click-hunt.

## 4. The options

### A. Fix the columns (the smallest change)

Keep today's layout and fix what breaks: one column per step instead of stopping at "2+", lines on their own tracks
(elkjs, as in the spike), and a **trace panel** (§3.1) beside the graph when a blocked bead is selected.

```
 Ready    In flight   Next      2 steps   3 steps   4 steps …        ┌ Trace: rel14 ─────────────────┐
 [○ r02]  [⟳ r05]    [⊘ r07]──▶[⊘ r08]──▶[⊘ r09]──▶ …                │ 8 steps from starting          │
          [? r06]──▶ ┘                                               │ You: rel06 Question [Input…]   │
```

- **Q1** as today, plus "unlocks N". **Q2** good, via the panel. **Q3** weak: lanes per epic, no plan view. **Z**
  zoom is only scale. **S** poor: slinging still moves a card from Ready to In flight.
- **Cost:** low. Replaces the router and the "2+" cap; keeps lanes, the band and the rev-4 geometry.
- **Risk:** an 18-step chain is 18 columns wide; the spike showed wrapping it reads as boxes.

### B. Dependency canvas with semantic zoom

*(Status, bw-zcgp: the built Dependencies view has no plan / epics level and no semantic zoom; Ctrl+wheel only scales. The
overview is collapsible epics (§8.3). This section is the option as scored, not a description of what is built.)*

Position means *steps until it can start* (column = `depth`; done fades at the left). The card alone carries state.
One canvas, three levels: **plan** (epics as nodes, with counted lines between them), **epic** (beads; epics open in
place), **trace** (select a bead and its upstream lights up, with the panel and its buttons).

```
 PLAN                          EPIC                                       TRACE
 [Greeting engine ▓▓░]──3──┐   done│ 0 now     1 step    2 steps        ░░│[? rel06]──▶[⊘ rel07]──▶ … ▶[rel14]
                           ▼   ░░░─┼▶[○ Ready]─▶[⊘ by 1]─▶ …             ░░│ rel14 is 8 steps from starting
 [CLI polish]────▶[Release ladder] │ [⟳ Work.]─▶[chain · 13 steps]          │ You: rel06 Question [Input needed…]
                    needs you 1    │  unlocks 7
```

- **Q1** good (column 0 plus "unlocks N"). **Q2** good. **Q3** good (the plan level). **Z** strong. **S** strong:
  only structure moves cards. **N** good: epics collapse, long chains collapse into "chain · 13 steps".
- **Cost:** high. A new layout engine (elkjs, 470 KB gzipped, lazy-loaded), zoom levels, animation, and the trace.
  Replaces lanes, columns, the band and the router.
- **Risk:** Ready and In flight share column 0, told apart by the card alone. A canvas you zoom through takes some
  learning.

### C. Unblock list: causes first, graph second

Not a picture: a **ranked list of moves**. Every blocked bead is filed under the root cause(s) holding it (§3.1), and
causes are ranked by how much they unlock. The graph becomes a secondary view.

```
 WAITING ON YOU
 ▸ ? rel06  Question (2h)        unlocks 12   [Input needed…]   ▾ rel07, rel08 … rel22 (Release ladder), cli4
 ▸ ⇄ eng4   Ready to merge       unlocks 5    [Merge…]
 NOBODY HAS STARTED IT
 ▸ ○ doc2   Ready                unlocks 4    [Start]
 NOT READY TO START
 ▸ ✎ rel03  Gated                unlocks 3    [Open bead]
 THE SYSTEM HAS IT
 ▸ ⟳ rel05  Working 23m          unlocks 2
```

- **Q1** excellent: the top row *is* the answer. **Q2** good in reverse: find a bead under its cause (a search or
  click jumps to it). **Q3** none. **F** excellent: one click per move. **S** good: rows move only when the ranking does.
  **N** excellent.
- **Cost:** low to medium. A list webview or native tree; the model has every number already.
- **Risk:** it answers "what do I do" so well that nobody sees the plan; it needs a partner for Q3.

### D. Focus view: one bead at a time

Like a family tree or a "related items" view. The selected bead sits in the middle, **what it waits on to the left,
what it unlocks to the right**, N hops each way (default 2). Click any neighbour to recentre on it. No full graph is
ever drawn.

```
   waits on                          this                         unlocks
 [? rel06 Question]──▶[⊘ rel07]──▶ ┏━━━━━━━━━━━━━━━┓ ──▶[⊘ rel15]──▶ [⊘ rel16] …(+6)
 [⟳ rel05 Working]──▶────────────▶ ┃ ⊘ rel14       ┃ ──▶[⊘ cli7 · CLI polish]
                                   ┃ 8 steps away   ┃
                                   ┗━━━━━━━━━━━━━━━┛
```

- **Q2** excellent: a bead's whole context in one view, roots marked with their buttons. **Q1** fair (with "unlocks
  N"). **Q3** poor. **N** excellent: it never draws more than a neighbourhood. **S** fine.
- **Cost:** medium. A small layered layout per selection, which is cheap even without elkjs.
- **Risk:** you can't see what you don't select; it's for investigating, not overseeing.

### E. Dependency matrix (DSM)

Engineers use this for large systems. Beads (or epics) are both rows and columns; a mark at (row, column) means the
row waits on the column. Sorted by dependency, everything sits on one side of the diagonal. Clusters show as
blocks, links between epics as marks outside them, and cycles as marks on the wrong side.

```
           e1 e2 e3 r1 r2 r3 c1
 eng1      ·
 eng2      ■  ·
 eng3         ■  ·
 rel1         ■     ·            ← Release ladder waits on Greeting engine
 rel2                ■  ·
 cli1                      ·
```

- **Q3** excellent at scale: hundreds of beads on one screen, links between epics and bottlenecks (a full column) at a
  glance. **Q1** and **Q2** fair. **F** poor. **S** excellent: order changes only with structure.
- **Cost:** low to draw, high to learn. Matrices are unfamiliar to most users.
- **Risk:** most people won't read it without teaching. Best as an expert or plan-level view, never the default.

### F. Projected timeline

Like a Gantt chart, but drawn from the dispatcher's own model. x is **projected time**: when each bead can start
and finish, given the dependencies, the session cap and capacity. Rows are epics. The critical path is the chain that
sets the finish date.

```
            now        +2h        +4h        +6h       +8h
 Greeting   [eng3 ████]──[eng4 ██]
 Release              ? rel06 waits on you ··········▶[rel07 ███]──[rel08 ███]── … ── finish ~+9h
 CLI        [cli2 ███]  [cli3 ██]
```

- **Q3** excellent, and it adds *when*: "the release finishes around +9h, and rel06's question costs 2h of that".
  **Q1** good: moving the critical path moves the date. **Q2** fair. **S** poor: projections shift as work moves.
- **Cost:** high. Needs duration estimates per bead (the Start preview has an estimate basis,
  bw-jmqz.1 in [dispatch-views.md](dispatch-views.md); how many beads have a usable estimate is unknown) and a scheduler.
- **Risk:** estimates for agent work are rough. A precise-looking chart built on rough numbers misleads.

### G. Outline trees: why and what-next in the sidebar

Two native VS Code tree views, no canvas. **Why blocked:** each blocked bead expands into what it waits on, down to
its roots. **Unlocks:** each startable bead expands into what it frees.

```
 WHY BLOCKED                              UNLOCKS
 ▾ ⊘ rel14  8 steps                      ▾ ? rel06 Question     unlocks 12
   ▾ ⊘ rel13                               ▾ ⊘ rel07
     ▸ … 5 more                              ▾ ⊘ rel08 …
       ? rel06 Question  [Input needed…]   ▸ ○ doc2 Ready        unlocks 4
```

- **Q2** good. **Q1** good. **Q3** none. **F** good: inline actions on rows. **N** good. **S** excellent.
- **Cost:** low. Native trees already exist in the extension; this is two more.
- **Risk:** deep chains mean deep indentation; it lives in the sidebar the user wants to rely on *less*.

## 5. Side by side

| | A Fix columns | B Canvas + zoom | C Unblock list | D Focus | E Matrix | F Timeline | G Trees |
|---|---|---|---|---|---|---|---|
| Q1 what next | fair | good | **best** | fair | fair | good | good |
| Q2 why stuck | good | good | good | **best** | fair | fair | good |
| Q3 plan shape | weak | good | none | poor | **best** | **best** | none |
| Few clicks | good | good | **best** | good | poor | fair | good |
| Zoom | scale only | **best** | — | by hops | dense | by time | by expanding |
| Stable | poor | good | good | good | **best** | poor | **best** |
| Scale | fair | good | **best** | **best** | **best** | fair | good |
| Cost | **low** | high | low–med | medium | low (+teaching) | high | **low** |

No single option is best at all three questions. **B** comes closest; **C** and **D** are each best at one question
for far less.

## 6. Combinations worth considering

1. **C + D, then B later.** The unblock list answers *what to do next*, and selecting any bead opens it in the focus
   view to answer *why stuck*. Both are small, ship soon and remove most of the clicks. The canvas (B) follows for
   plan shape, informed by how the first two are used.
2. **B with C as its side panel.** The canvas is the main view; the unblock list sits beside it as the ranked list of
   moves; selecting a row zooms to that cause's trace. Most complete, most expensive.
3. **A + C.** The cheapest real improvement: fix today's columns and add the unblock list. Leaves plan shape for later.
4. **E or F as a fourth tab** next to Graph / Beads, for plan-level questions, whatever the main view becomes.

**Recommendation: combination 1.** The user's sharpest pain is the click-hunt for *why* (Q2) and *what next* (Q1).
C and D remove it at low to medium cost, need no new layout engine, and share §3.1 and §3.2, which B would need anyway.
Plan shape (Q3) is real but the least urgent, and B is the best answer to it. Building C and D first means B is
designed from observed use instead of guesswork.

## 7. Questions for the user

1. Which options, or which combination, should go to a clickable prototype?
2. Is any option ruled out on sight (the matrix's learning curve, the timeline's estimates)?
3. Should the answer live in the Dispatch panel's centre, in the sidebar, or both?
4. Acting in place: buttons only where a root cause is listed (§3.3), or in Peek too?

## 8. Zoom model options (spike bw-trds.9)

*(options, not built; the user decides across the bw-trds spikes.)* Captures, measures and the full verdict are in
[scripts/spike/dep-routes/zoom/README.md](../../scripts/spike/dep-routes/zoom/README.md). They come from the complex
bw-demo seed run through the view's own layout code.

| | (a) Epics/Beads switch (today) | (b) continuous pan and zoom, switch kept as a toggle | (c) continuous zoom that morphs between levels |
|---|---|---|---|
| How it works | Two layouts; Ctrl+wheel accumulates a hidden scale and swaps level at 1.6 / 0.7 | The beads level under the Graph view's camera (`fitCamera`/`zoomAt`), a viewport transform only | One canvas (the beads layout): epic summaries and counted lines when zoomed out, cards and stubs when zoomed in, crossfading between |
| Keeps your place | No: switching moves each epic 2642px on average, and 8 of 10 row headers open off screen | Yes within the beads level; the toggle jumps as in (a) | Yes: a summary sits where its row of cards is |
| Relayouts on zoom | 1 ELK run per switch | 0 | 0 |
| Whole plan legible | Epics level only | No: whole canvas at 15%, card text 2px | Yes: summaries at 13 to 16px at 15% |
| Chain folding | A layout-time click (unchanged) | Unchanged; not tied to zoom, since unfolding would relayout mid-gesture | Unchanged; summaries count folded beads |
| Cross-epic stubs | As today; labels illegible under the 50% page zoom | As today; labels illegible below 75% | Counted epic-pair lines below 35%, stubs as today from 60% |
| Loses | Continuity | Overview legibility | The epics level's dependency-placed ELK graph (epics become rows in plan order) |

**Verdict: (c), built on (b)'s camera.** Folding stays a click, stubs give way to counted lines when zoomed out, and
strokes, arrowheads and junction dots keep their screen size. Scaled arrowheads shrink to 1.6 to 4.2px on the
gallery fixtures' overviews. If the dependency-placed epics graph matters more than continuity, (b) is the cheaper
step. Spike finding, read from the code and not run: Ctrl+wheel in the Dependencies view probably also triggers the
page-wide CSS zoom (`depGraph.tsx` prevents default but does not stop propagation; `graph.tsx` does).

## 8.1 A refresh keeps your place (bw-mysd.3)

Why the built Dependencies view (`webview/dispatch/depGraph.tsx`) lays out on content, not on the model post.
Every bd refresh deserializes a new `dependencies` object, and both layout effects used to depend on it. Each post
reset the layout to `'loading'`, the graph was replaced by the "Laying out…" placeholder, the page shrank, the
scroll clamped to the top, and elk ran again. So:

- **Keyed on content.** The epics layout re-runs when `JSON.stringify([groups, groupLines])` changes, the beads
  layout when `JSON.stringify(beadLayoutInputs(dependencies))` (groups with their head facts, bead id and epic, the
  lines between them), the selection or an expanded chain changes. A card's state, title or age moves nothing, so a
  post that changes only those lays nothing out.
- **No placeholder after the first layout.** The layout already drawn stays until the new one resolves. The chains
  a layout was folded for live inside it, so the kept layout never meets another layout's chain ids; a group or bead
  the new data no longer has simply draws nothing until then. Leaving the beads level still drops its layout, so a
  later visit never shows the old one.
- **The anchor holds still.** The selected bead if it is drawn, else the topmost bead visible in `.page-scroll`
  (`depAnchor.ts`): its on-screen offset is read from the old layout just before the new one is set, and the pane is
  scrolled by the difference in a layout effect, before paint.
- **Browser scroll anchoring is off here** (`.page-scroll:has(.dep-graph)`). Left on, it moved the pane for other
  nodes that changed (a new epic row in the picker beside the graph) before the anchor was read, and the anchor was
  then corrected a second time: the probe showed the bead 73px off.

Measured through `probeView` (`depGraphRefresh.test.ts`): layout counters, the placeholder count after a first
layout, and the anchor's offset.

## 8.2 Implied lines are hidden until an end is selected (bw-ubdh)

Rule. In the Graph view a line A->C is *implied* when some other path A->...->C exists in the same edge set
(`splitImplied`, `src/views/transitiveReduction.ts`). With nothing selected it is not drawn. Selecting A or C draws
each implied line that has that bead as an end, lit like a direct line and dotted (round dots, unlike the dashes of the
Other box and folded runs, so the shape says "implied", not only the colour); clearing the selection hides it.

Why. On bw-mysd, mysd.2->mysd.7 is implied by mysd.2->mysd.4->mysd.7 and was the only line skipping a column; hiding
implied lines tidies every epic. The reader loses nothing: C waiting on A is already visible through the path.

- **Nothing moves.** Columns and routes are computed once from the reduced set (`layoutGraphView`); each implied line
  is routed on its own over the finished cards, so revealing one moves no card and reroutes no other line.
- **The Dependencies view does the same (bw-pqwb).** `depGraph.tsx` lays out through `layoutBeadsView`
  (`dependencyLayout.ts`): `splitImplied`, `layoutBeads` over the kept set, each implied line routed alone, drawn dotted
  by a second `DepBeadEdges implied` layer only while the selection is one of its ends. Before, it passed every edge to
  `layoutBeads`, so on bw-qazu it drew one more line than the Graph view, one that detoured over the cards.
- **Counts are untouched.** A card's "Blocked by N" and the bead panel's blocker list still count every blocker; only
  the drawing is reduced.
- **Never hides a direct line.** An edge with no other path is always kept. Edges are judged in order of their ends,
  each against the edges still kept, so the result does not depend on input order and a cycle (x<->y) keeps one of its
  two lines, never cutting a bead off from what it reaches. Cross-epic edges are judged like any other: the set is the
  whole graph's, and an implied cross-epic line is drawn whole, not as stubs, while revealed.

## 8.3 Collapsing an epic at the beads level (bw-tujc) *(built)*

Rule. Every epic group in the Dependencies view's beads level (and in the Graph view, dispatch-views.md "Collapsing an
epic") has a fold button in its header, a native `<button class="epic-fold">` with `aria-expanded` (Tab reaches it,
Enter / Space press it). An epic whose beads are all unlinked has no header box; the first of its cards' epic-name strips
carries the button instead. Collapsed, the epic is one box -- the epic header box's look, drawn at card size -- showing its
title and open / done counts; none of its beads render.

- **Lines.** `collapseEpics` (`src/views/epicCollapse.ts`, pure) re-points every line with an end in a collapsed epic
  at that box and sums them per (from box, to box) pair: A->x for three beads of A is one line labelled 3. Lines wholly
  inside a collapsed epic are dropped, so no line ends at a hidden bead. A line with a collapsed end is always drawn
  whole (never as stubs), with its count at the middle (`DepBeadEdges`' `countOf`).
- **Layout.** The box is a pseudo-bead (`collapsed:<epic>`) in the epic's own group, so `layoutBeads` / `layoutGraphView`
  are unchanged; the group's frame is drawn empty. A bead next to a collapsed box never folds into a chain, so a chain
  cannot swallow an end of a counted line.
- **State.** `collapsedEpics` (epic ids) lives in the page state beside `epicColCollapsed` and is shared by both views;
  it survives a panel reload. Expanding removes the id and the layout is the one a never-collapsed epic gets.
- **Not shared:** the Graph's no-epic lane (`none`) and the Dependencies view's Other group (`other`) have different ids.

## 8.4 An epic's description under its header (bw-wwfh) *(built)*

Rule. An epic with a description has a **Description row** under its header strip in the Dependencies view (not the
Graph view's lanes): a chevron and the word Description. (The code calls it the story: `epicStory.ts`, `.epic-story`.)
Closed (the default) shows nothing else, so the header is the title and the
row. The chevron opens a **preview** of the first four lines of the description; **Show more** (shown only when the text
is longer) opens it in full, up to 20 lines, then it scrolls inside its box; Show less goes back. The text is rendered
as markdown (headings, lists, `**bold**`, `*italic*`, `` `code` ``), by `parseStory` into preact nodes, never as HTML.
It is the epic's `description` field; there is no separate story field.

- **Gap.** The first card sits `GROUP_PAD_TOP` (96px) below the box top, twice the 48px it was, which holds the header
  strip, the Description row and the gap. An opened description adds its box's height on top (`LayoutGroup.padExtra`), so it pushes
  that epic's beads, and the epics below, down; nothing is drawn over a card.
- **Height is computed, not measured.** `epicStory.ts` (pure) turns the text into lines (100 characters a line, a blank
  line is half a line) and the lines into px (20px a line, 8px padding), so the layout knows the height before anything
  is drawn and the box is drawn at exactly that height. The layout is redone when a story opens or closes (the
  story heights are in the layout's key, like the collapsed list).
- **State.** `storyModes` (epic id to `preview` or `full`; closed is absent) lives in the page state beside
  `collapsedEpics` and survives a panel reload.
- **Why a second chevron.** The twistie on the title row already collapses the epic's beads; the Description row's chevron is
  its own so the two do not mean one thing.

## 9. What it would replace, and next steps

Options A and B replace parts of [dispatch-views.md, "The graph canvas"](dispatch-views.md#the-graph-canvas-rev-4-bw-vczt4):
the columns and lanes, the Needs planning band, the edge router
([bw-vczt.4](../decisions/archive/product.md#graph-v4-canvas-lanes-and-columns-from-the-model-ledger-chips-capstone-box-retired-2026-10-09-bw-vczt4),
[bw-vczt.5](../decisions/archive/product.md#edge-routing-a-pure-router-in-srcviews-a-steep-s-for-the-14-px-gutter-2026-10-09-bw-vczt5)).
B also amends rev 4's channel for position
([rev-4 §1](source/dispatch-views-rev4/README.md#1-the-visual-system-applies-everywhere)): position still means *when*,
but as an exact number of steps. C, D, E, F and G add views and replace nothing. Any option with buttons amends
bw-vczt.7 (§3.3).

Once the user picks:
1. A **clickable browser prototype** of the chosen options on the `bw-demo` complex scenario (the spike's harness,
   extended), so the interaction is judged by using it.
2. Re-scope bw-kntj into an epic with `/plan-epic`; its last child is the user-point-of-view demo.
3. Fold the chosen design into [dispatch-views.md](dispatch-views.md) and log the decisions above.
