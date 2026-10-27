# Spike bw-trds.7: which layout and router combination

Two open questions for the Dependencies view's beads level. What gap should flat ELK leave between beads in a
column, 24 or 72? And in the epic-rows layouts (bw-uczr.18 "Rows, own epic", bw-uczr.19 "Rows, shared axis"),
should the dependency router (`src/views/depRouter.ts`, bw-trds.1) replace the layout's own edge points, including
the cross-epic lines? This spike lays out every dep-route fixture (`src/test/fixtures/edges/*.json`, the ones the
dep-route gallery draws) eight ways, runs one set of rule checks on all eight, and draws them side by side:

```bash
node scripts/spike/dep-routes/layouts/run.js     # prints every variant's rule checks; writes pages/, screenshots/ and the table below
node scripts/spike/dep-routes/layouts/run.js --only bw-epic-bw-zywh --no-png --no-readme
```

| key | layout | lines |
|---|---|---|
| `elk24` | flat ELK layered, network simplex, **24px** between beads in a column, 72px between columns (`dep-gallery.js`'s `placeFixture`) | depRouter over every line |
| `elk72` | the same with **72px** between beads in a column | depRouter over every line |
| `own-points` | `layoutBeadRows(..., 'own')` from `src/`, unchanged | the layout's own points: ELK's inside a row, `routeBetweenRows` between rows |
| `own-epic` | the same | **today** (bw-trds.3): `routeEpicEdges` inside each epic, `routeBetweenRows` between rows |
| `own-all` | the same | depRouter over every line, cross-epic ones included |
| `shared-points`, `shared-epic`, `shared-all` | `layoutBeadRows(..., 'shared')` | as for `own-*` |

Output: `pages/index.html` (the totals, then rule failures per fixture), `pages/<fixture>.html` (its table, then
the eight drawings at actual size, one line per layout, each with its rule failures listed under it) and
`screenshots/<fixture>.png` (the eight in one image at half size). Blue lines are the router's, light blue its
shared stems and rails, purple the layout's own points.

**Rules** are bw-trds.1's (`src/views/depRouteChecks.ts`): represented, arrowhead (one per destination), approach
(an 18px straight shaft before the arrowhead), rail-spacing, clearance (10px from every other box). `checkRoutes`
measures what the router drew. A layout's own polyline gets the same rules restated (it starts on its source, ends
on its target, its last run is horizontal into the target's left side and 18px past the arrowhead). Arrowhead and
clearance are measured over the whole drawing, since a cross-epic line can add a second arrowhead to a destination
the router already gave one. **Through another row** counts lines that pass through an epic row that is neither
end's: bw-uczr.20 sends cross-epic lines down the canvas margin precisely so the full path drawn on hover never does.
Crossings count a horizontal run through a vertical run of two lines with no bead in common.

**Scale.** The view draws a bead as a 416 × 132 card; the fixtures and the router's defaults use 126 × 32. `run.js`
bundles `src/views/dependencyLayout.ts` with `dispatchGraphModel.ts`'s card size swapped for 126 × 32, keeping
`GRAPH_SCALE` 2, so the rows layouts run unchanged with every gap the view's own (68px between columns, 96px between
rows) around the boxes the ELK variants and the gallery draw. Every router need (stem, approach, clearance) is in
absolute px and depends on the gaps, not the box size, so the comparison holds at card size.

**Epics.** The fixtures carry no epic, so it is read from the id: `bw-hs8.3` is in `bw-hs8`, a bare id that is
another bead's parent is in its own epic, any other bare id in Other. That gives 4, 1, 2, 1, 2, 3 and 1 rows; the
three one-row fixtures have no cross-epic line, so they only test the in-row routing. Measured 2026-10-27:

<!-- metrics:start -->
| variant | represented | arrowhead | approach | rail-spacing | clearance | fixtures clean | crossings | through another row | canvas (Mpx²) | router threw | cards moved |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ELK gap 24 · router | 0 | 0 | 0 | 0 | 0 | 7 / 7 | 80 | 0 | 4.61 | 0 | 7 |
| ELK gap 72 · router | 0 | 0 | 0 | 0 | 0 | 7 / 7 | 75 | 0 | 7.24 | 0 | 7 |
| Rows, own epic · layout points | 0 | 37 | 49 | 0 | 0 | 0 / 7 | 107 | 0 | 5.12 | 0 | 0 |
| Rows, own epic · router in each epic (today) | 0 | 28 | 26 | 0 | 0 | 2 / 7 | 124 | 0 | 5.12 | 0 | 0 |
| Rows, own epic · router over every line | 0 | 0 | 0 | 0 | 0 | 7 / 7 | 158 | 12 | 6.17 | 0 | 5 |
| Rows, shared axis · layout points | 0 | 37 | 48 | 0 | 0 | 0 / 7 | 106 | 0 | 5.48 | 0 | 0 |
| Rows, shared axis · router in each epic (today) | 0 | 28 | 26 | 0 | 0 | 2 / 7 | 128 | 0 | 5.48 | 0 | 0 |
| Rows, shared axis · router over every line | 0 | 0 | 0 | 0 | 0 | 7 / 7 | 137 | 9 | 6.22 | 0 | 5 |

| fixture | variant | failures | crossings | through another row | canvas | stretch |
|---|---|---|---|---|---|---|
| bw-biggest-cluster | elk24 | 0 | 27 | 0 | 2124 × 784 | 1.64 |
| bw-biggest-cluster | elk72 | 0 | 27 | 0 | 2124 × 1212 | 1.64 |
| bw-biggest-cluster | own-points | 31 | 35 | 0 | 1164 × 1458 | 1.00 |
| bw-biggest-cluster | own-epic | 22 | 40 | 0 | 1164 × 1458 | 1.00 |
| bw-biggest-cluster | own-all | 0 | 60 | 7 | 1593 × 1458 | 1.38 |
| bw-biggest-cluster | shared-points | 30 | 32 | 0 | 1228 × 1554 | 1.00 |
| bw-biggest-cluster | shared-epic | 22 | 37 | 0 | 1228 × 1554 | 1.00 |
| bw-biggest-cluster | shared-all | 0 | 57 | 4 | 1416 × 1554 | 1.18 |
| bw-epic-bw-1wr | elk24 | 0 | 14 | 0 | 872 × 690 | 1.18 |
| bw-epic-bw-1wr | elk72 | 0 | 10 | 0 | 872 × 1077 | 1.18 |
| bw-epic-bw-1wr | own-points | 7 | 7 | 0 | 848 × 729 | 1.00 |
| bw-epic-bw-1wr | own-epic | 0 | 15 | 0 | 848 × 729 | 1.00 |
| bw-epic-bw-1wr | own-all | 0 | 15 | 0 | 848 × 729 | 1.00 |
| bw-epic-bw-1wr | shared-points | 7 | 7 | 0 | 848 × 729 | 1.00 |
| bw-epic-bw-1wr | shared-epic | 0 | 15 | 0 | 848 × 729 | 1.00 |
| bw-epic-bw-1wr | shared-all | 0 | 15 | 0 | 848 × 729 | 1.00 |
| bw-epic-bw-hs8 | elk24 | 0 | 9 | 0 | 837 × 530 | 1.18 |
| bw-epic-bw-hs8 | elk72 | 0 | 8 | 0 | 837 × 805 | 1.18 |
| bw-epic-bw-hs8 | own-points | 10 | 19 | 0 | 780 × 757 | 1.00 |
| bw-epic-bw-hs8 | own-epic | 8 | 14 | 0 | 780 × 757 | 1.00 |
| bw-epic-bw-hs8 | own-all | 0 | 33 | 0 | 921 × 757 | 1.18 |
| bw-epic-bw-hs8 | shared-points | 10 | 21 | 0 | 780 × 827 | 1.00 |
| bw-epic-bw-hs8 | shared-epic | 8 | 21 | 0 | 780 × 827 | 1.00 |
| bw-epic-bw-hs8 | shared-all | 0 | 17 | 0 | 921 × 827 | 1.18 |
| bw-epic-bw-jegk | elk24 | 0 | 3 | 0 | 603 × 735 | 1.18 |
| bw-epic-bw-jegk | elk72 | 0 | 5 | 0 | 603 × 1250 | 1.18 |
| bw-epic-bw-jegk | own-points | 4 | 0 | 0 | 610 × 746 | 1.00 |
| bw-epic-bw-jegk | own-epic | 3 | 0 | 0 | 610 × 746 | 1.00 |
| bw-epic-bw-jegk | own-all | 0 | 1 | 0 | 720 × 746 | 1.18 |
| bw-epic-bw-jegk | shared-points | 4 | 0 | 0 | 610 × 746 | 1.00 |
| bw-epic-bw-jegk | shared-epic | 3 | 0 | 0 | 610 × 746 | 1.00 |
| bw-epic-bw-jegk | shared-all | 0 | 1 | 0 | 720 × 746 | 1.18 |
| bw-epic-bw-rdcs | elk24 | 0 | 3 | 0 | 827 × 434 | 1.18 |
| bw-epic-bw-rdcs | elk72 | 0 | 2 | 0 | 827 × 709 | 1.18 |
| bw-epic-bw-rdcs | own-points | 9 | 10 | 0 | 764 × 722 | 1.00 |
| bw-epic-bw-rdcs | own-epic | 6 | 16 | 0 | 764 × 722 | 1.00 |
| bw-epic-bw-rdcs | own-all | 0 | 10 | 0 | 903 × 722 | 1.18 |
| bw-epic-bw-rdcs | shared-points | 9 | 10 | 0 | 764 × 722 | 1.00 |
| bw-epic-bw-rdcs | shared-epic | 6 | 16 | 0 | 764 × 722 | 1.00 |
| bw-epic-bw-rdcs | shared-all | 0 | 7 | 0 | 902 × 722 | 1.18 |
| bw-epic-bw-zywh | elk24 | 0 | 18 | 0 | 1441 × 544 | 1.64 |
| bw-epic-bw-zywh | elk72 | 0 | 17 | 0 | 1441 × 792 | 1.64 |
| bw-epic-bw-zywh | own-points | 19 | 31 | 0 | 1010 × 877 | 1.00 |
| bw-epic-bw-zywh | own-epic | 15 | 35 | 0 | 1010 × 877 | 1.00 |
| bw-epic-bw-zywh | own-all | 0 | 35 | 5 | 1171 × 877 | 1.18 |
| bw-epic-bw-zywh | shared-points | 19 | 31 | 0 | 1010 × 973 | 1.00 |
| bw-epic-bw-zywh | shared-epic | 15 | 35 | 0 | 1010 × 973 | 1.00 |
| bw-epic-bw-zywh | shared-all | 0 | 36 | 5 | 1164 × 973 | 1.18 |
| synthetic-high-fan-in | elk24 | 0 | 6 | 0 | 594 × 536 | 1.18 |
| synthetic-high-fan-in | elk72 | 0 | 6 | 0 | 594 × 968 | 1.18 |
| synthetic-high-fan-in | own-points | 6 | 5 | 0 | 574 × 552 | 1.00 |
| synthetic-high-fan-in | own-epic | 0 | 4 | 0 | 574 × 552 | 1.00 |
| synthetic-high-fan-in | own-all | 0 | 4 | 0 | 574 × 552 | 1.00 |
| synthetic-high-fan-in | shared-points | 6 | 5 | 0 | 574 × 552 | 1.00 |
| synthetic-high-fan-in | shared-epic | 0 | 4 | 0 | 574 × 552 | 1.00 |
| synthetic-high-fan-in | shared-all | 0 | 4 | 0 | 574 × 552 | 1.00 |
<!-- metrics:end -->

## Verdict: gap 24; Rows, shared axis; the router draws every line, cross-epic ones included

**Node gap: 24.** Both ELK gaps pass every rule on every fixture. 72 buys 5 fewer crossings over all seven (75
against 80) for 57% more canvas (7.24 against 4.61 Mpx²): every fixture is 46–81% taller (hs8 530 → 805px, jegk 735
→ 1,250px) and no narrower. The width is set by the router, not the gap. It widened every ELK layout by 1.18–1.64
because ELK's 72px between columns leaves too little room for the shared stems and merge rails at first try. So if
the gap that matters for traceable lines is any gap, it is the one between columns, not between beads in a column.

**Router: it should replace the layout's edge points in the rows layouts, cross-epic lines included.** Routing every
line through depRouter passes every rule on all seven fixtures in both rows layouts. Today's split (bw-trds.3:
depRouter inside each epic, the rows' own router between rows) passes on only the two fixtures with one epic and a
fan-in it could bundle, 54 failures in all, and both kinds come from the split itself:

- *Arrowhead* (28): a destination with dependencies from two epics gets one arrowhead per router, or one per line
  from `routeBetweenRows` (`bw-rfyv` in bw-biggest-cluster gets 16). And `routeEpicEdges` routes an epic without
  shared stems rather than move a card, which it did for the jegk, rdcs and Other rows (it left none to ELK's
  points on these fixtures). Shared
  arrival, which is the bw-trds epic's point, cannot happen while two routers each draw part of a bead's lines.
- *Approach* (26): every one is a cross-epic line. `routeBetweenRows` turns 12px before the target, so the shaft
  is 4px, not 18.

What routing everything costs, measured:

- *Crossings*: 137 against 128 (shared axis); 158 against 124 (own epic).
- *Cards move*: the router widened 5 of 7 fixtures by 1.18–1.38 (one or two of its 18% retries). That is a uniform
  scale of x, so columns stay aligned across rows, but the view would have to draw the cards where the router put
  them rather than where the layout did.
- *Through another row*: 9 lines (shared axis) and 12 (own epic) cut straight across an epic row that is neither
  end's (bw-biggest-cluster, bw-zywh). This breaks the rule bw-uczr.20 built the margin channels for. The router
  knows only the cards as obstacles; it does not know the rows.

**Layout: Rows, shared axis**, as against own epic, once the router draws everything. It has fewer crossings (137
against 158) and fewer lines through other rows (9 against 12) for about the same canvas (6.22 against 6.17 Mpx²).
On the shared axis a blocker is always left of what waits on it, so the router never draws a line that loops back
round a card's left side, which own epic does for `bw-hs8.8`, `bw-hs8.10` and `bw-1vx.4`. Flat ELK columns have
fewer crossings still (80) and the smallest canvas, but they lose the epic rows the beads level was decided to show
(bw-uczr, 2026-10-25). They are a reference here, not a candidate.

**Recommendation.** Keep the node gap at 24. In the rows layouts, give every line to depRouter, cross-epic ones
included, on Rows, shared axis. That removes `routeBetweenRows` and today's per-epic split in `routeEpicEdges`. Two
things must come with it, or it trades one broken rule for another:

1. The router has to treat each epic row that is neither end's as an obstacle, so that a cross-epic line goes round
   it, by the gap between rows and the margin, as bw-uczr.20 requires. That is a new option for `routeDependencies`
   (obstacle boxes beyond the cards); this spike did not build or test it, so whether all seven fixtures still pass
   with it is **still open**.
2. Either the view draws the cards at the router's stretched x, or the rows layout's column gap grows until the
   router needs no retry. This spike did not measure which gap would do that.

No follow-up bead is filed, as the bead asks; the human weighs this with the other bw-trds spikes.
