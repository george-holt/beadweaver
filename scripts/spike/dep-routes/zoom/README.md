# Spike bw-trds.9: zoom model

The Dependencies view has two levels, Epics and Beads. Today the only way between them is a switch: the button pair, or
a Ctrl+wheel gesture that adds to a hidden "semantic scale" until it crosses 1.6 (in) or 0.7 (out)
(`src/views/dependencyViewState.ts:28-29`, `:46-57`). Nothing on screen scales in between. The epic's promise is "pan and
zoom never reroute anything". This spike compares three zoom models on the complex bw-demo seed
(`scripts/seed-bw-demo-complex.js`), run through the view's own code: `buildDependencyView`, `foldChains` (a bead that
needs you never folds, as `webview/dispatch/depGraph.tsx:260` does), `layoutEpics` for the epics level, and
`layoutBeadRows` ("Own epic", the default mode) plus `routeEpicEdges` for the beads level.

```bash
node scripts/spike/dep-routes/zoom/run.js              # writes screenshots/, pages/ and the metrics below
node scripts/spike/dep-routes/zoom/run.js --no-png     # (also --no-readme)
```

- **(a) switch**: today's model, unchanged. Each level is laid out on its own, at 1:1 from the top-left, and the page
  scrolls. The only visual zoom is the page-wide CSS zoom (`src/views/zoom.ts`, 50 to 200%).
- **(b) continuous**: the beads level under a camera, with pan and zoom as a viewport transform only. This is the
  Graph view's `fitCamera`/`zoomAt` (`src/views/dispatchGraphModel.ts:196`, `:225`). The Epics/Beads switch stays as
  a toggle. Strokes, arrowheads and junction dots keep their screen size; card text scales.
- **(c) morph**: one canvas, the beads layout. At 35% and below, each epic row is drawn as its epic's summary (title,
  open/done, steps, "needs you"), lettered at a fixed screen size. Each pair of epics gets one counted line in a lane
  right of the rows. At 60% and above, the cards and stubs are drawn as today. Between 35% and 60% the two layers
  crossfade. Both layers share every position.

Output: `screenshots/{a1,a2,a3,b1,b2,b3,c1,c2,c3}-*.png`, nine 1280 × 800 panel frames, three per option.
`pages/index.html` shows them side by side. `pages/a.html`, `b.html` and `c.html` are the options as pages you can use:
the wheel zooms at the pointer (Ctrl+wheel in (a), as in the view) and a drag pans. `screenshots/gallery-overview.png`
fits each dep-route gallery fixture (`src/test/fixtures/edges/*.json`, routed by `depRouter.ts`) into a 420 × 300
panel. On the left its arrowheads scale with the drawing; on the right they are held at 8px.

**Measures.** *Cards in panel* and *epics in panel* count the cards and epic rows (or boxes) at least partly inside
the panel. *Card title on screen* is 13px × scale. Below 9px it is marked illegible. *Relayouts* counts the ELK and
router runs it takes to reach the frame from the frame before it. Measured 2026-10-27:

<!-- metrics:start -->
Scenario: 57 cards (2 folded chains) in 10 epic rows; 40 lines, 10 of them cross-epic (9 epic pairs). Beads canvas 2456 × 4926px; epics canvas 1470 × 417px. Panel 1280 × 800px.

Switching level in (a): each epic moves 2642px on screen on average, at most 4595px; 8 of 10 row headers open below the fold.

| option | frame | scale | cards in panel | epics in panel | card title on screen | arrowhead | cross-epic lines drawn as | relayouts to reach it |
|---|---|---|---|---|---|---|---|---|
| a | Epics level | 100% | 0 | 10 | — (summary text 12px) | — | 9 counted lines | 1 |
| a | Beads level, as it opens | 100% | 8 | 2 | 13px | 8px | 10 stubs, 2 labels each at 12px × scale | 1 |
| a | Beads level, page zoom 50% | 50% | 17 | 3 | 6.5px (illegible) | 4px | 10 stubs, 2 labels each at 12px × scale | 0 |
| b | whole canvas | 15% | 57 | 10 | 2px (illegible) | 8px | 10 stubs, 2 labels each at 12px × scale | 0 |
| b | 50%, at the busiest cross-epic bead | 50% | 19 | 5 | 6.5px (illegible) | 8px | 10 stubs, 2 labels each at 12px × scale | 0 |
| b | 100%, same point | 100% | 5 | 3 | 13px | 8px | 10 stubs, 2 labels each at 12px × scale | 0 |
| c | whole canvas: epic summaries | 15% | 0 | 10 | — (summary text 13px) | 8px | 9 counted lines | 0 |
| c | 45%: crossfade | 45% | 19 | 5 | 5.9px (illegible) | 8px | both, crossfading | 0 |
| c | 100%: cards and stubs | 100% | 5 | 3 | 13px | 8px | 10 stubs, 2 labels each at 12px × scale | 0 |

| gallery fixture | overview scale in a 420 × 300 panel | arrowhead if it scales |
|---|---|---|
| bw-biggest-cluster | 20% | 1.6px |
| bw-epic-bw-1wr | 40% | 3.2px |
| bw-epic-bw-hs8 | 47% | 3.8px |
| bw-epic-bw-jegk | 38% | 3px |
| bw-epic-bw-rdcs | 49% | 3.9px |
| bw-epic-bw-zywh | 29% | 2.3px |
| synthetic-high-fan-in | 53% | 4.2px |
<!-- metrics:end -->

## Verdict: (c), the morph, built on (b)'s camera. Chain folding stays a click, and stubs give way to counted lines when zoomed out.

**(a) loses your place, and its zoom does nothing visible.** The beads canvas is 2456 × 4926px against an epics
canvas of 1470 × 417px. Switching level therefore moves each epic 2642px on screen on average, and 8 of the 10 row
headers open below the fold (frames a1 and a2). Each switch also re-runs ELK on the beads level
(`depGraph.tsx:251-284`: the effect re-runs whenever `state.level` becomes `beads`). Between the thresholds, Ctrl+wheel
changes only the hidden accumulator. One more thing, read from the code but not run: `depGraph.tsx:288-294` calls
`preventDefault()` without `stopPropagation()`, and the page-wide `installZoom` listens on `window`
(`zoom.ts:30-40`, installed at `webview/dispatch/index.tsx:39`) without checking `defaultPrevented`. So the same
gesture probably also changes the CSS zoom of the whole page. `graph.tsx:523` stops propagation for exactly this
reason.

**(b) never reroutes, but seeing the whole means seeing nothing.** All 57 cards fit in the panel only at 15%, where a
card title is 2px (frame b1). A stub's far-end label (12px × scale) stays illegible below 75%. The Graph view's own
`fitCamera` would stop at 51% (fit width, 1264 / 2456px, floor `MIN_SCALE` 0.3), so it would not reach the whole canvas either. The
overview still needs the Epics level, and the toggle to it moves things just as (a) does. The arrowheads must be held at
screen size under any camera: the gallery shows that scaled ones shrink to 1.6px on the biggest cluster's overview and
2.3 to 4.2px on the rest (`gallery-overview.png`, left halves).

**(c) is readable at every scale, and nothing moves or reroutes.** At 15% every epic is named with its open, done and
steps counts at 13 to 16px, its "needs you" flag in red, and its 9 counted cross-epic lines (frame c1). Each
summary sits exactly where its row of cards is, so zooming in lands on the cards you were looking at (c3). Zoom costs
0 relayouts, against 1 per switch in (a).

**What (c) costs:**

- The epics level's own ELK graph goes. It places epics by their dependencies, with lines in between (a1). (c) shows
  rows in plan order, and the cross-epic structure moves into 9 lanes right of the rows. For tracing a line that is
  fine, but the shape of the plan is less evident than in a1.
- In the crossfade band (35 to 60%, frame c2) both layers are half visible and the result is muddy. A build should
  either make the band narrow or snap at one threshold with a short fade.

**Chain folding, in every option, stays a click and is not tied to zoom.** A folded chain is a layout input
(`chainFold.ts`, before ELK). Unfolding at some zoom level would re-run ELK and the router mid-gesture, and that
breaks the epic's "pan and zoom never reroute". In (a) and (b) folding is unchanged. In (c) the summaries count
folded beads (Release ladder: 18 open, 19 steps) and the rows still draw the chain node once cards appear.

**Cross-epic stubs.** In (a) and (b) stubs are drawn as today at every scale, and their labels are illegible below
75%. In (c), below 35%, the 10 stubs are replaced by the 9 counted epic-pair lines they add up to. From 60% up they
are the same stubs as today, and hovering still reveals the full path.

**Recommendation.** Replace the Epics/Beads switch and the semantic-scale reducer (`dependencyViewState.ts`) with the
Graph view's camera (`fitCamera`/`zoomAt`, with a Fit button that fits the whole canvas). Draw the summary layer
(`summaryLayer` in `zoom.ts`, about 60 lines) over the beads layout below a threshold. Keep strokes, arrowheads and
junction dots at screen size (`vector-effect` plus counter-scaled markers, as bw-trds.4 did for jumps). Stop the
Ctrl+wheel event from reaching the page zoom. Keep `foldChains` and its click-to-expand as they are. Keep the
cross-epic stubs at the near layer, and their counted lines at the far one. If the human values the epics level's
dependency-placed graph more than continuity, (b) is the cheaper step, but it keeps (a)'s jump at the toggle. Per the
bead, no follow-up bead is filed. The human weighs this alongside the other bw-trds spikes.
