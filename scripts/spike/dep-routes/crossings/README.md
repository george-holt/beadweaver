# Spike bw-trds.8: crossings — arc jumps, mask gaps or no marker, beside arrowheads and junction dots

The dependency router (`src/views/depRouter.ts`, bw-trds.1) finds where unrelated lines cross and returns a gap for
each (`crossings.gaps`, ported from the prototype's `crossingGaps`). The Dependencies view does not use them: lines the
router draws (`webview/dispatch/depBeadEdges.tsx`, bw-trds.3) cross with no marker. Arc jumps
(`src/views/depGraphJumps.ts`, the style chosen on 2026-10-20) apply only to lines still drawn from layout points.
This spike draws every dep-route fixture (`src/test/fixtures/edges/*.json`, the ones the dep-route gallery draws)
through the router once, then marks its crossings three ways:

```bash
node scripts/spike/dep-routes/crossings/run.js          # prints the counts, writes pages/, screenshots/ and the table below
node scripts/spike/dep-routes/crossings/run.js --only bw-epic-bw-zywh --no-png --no-readme
```

- **(a) arc jumps, today's design on the router's geometry.** Same rule as `depGraphJumps.ts`: the crossing bumps the
  horizontal line with a semicircle of radius `JUMP_R` (5px), only on horizontal runs. The run is the router's
  straight piece, which ends where a rounded corner begins. The arc is left out within `JUMP_R` of either end of that
  piece. Crossings closer than `2*JUMP_R` merge into one wider arc. Nothing suppresses arcs near arrowheads or
  junction dots, because the view has no such rule for routed lines.
- **(b) mask gaps, the prototype's.** The router's own choice: a 4px-radius disc is masked out of the steeper line,
  unless the point is protected on that line (its ends, its arrowhead shaft, its junction). Then the other line gets
  the gap, or neither does.
- **(c) no marker.** What the view draws today for routed lines.

The geometry is the same in all three, so the crossings are too. `run.js` finds them the way `crossingGaps` does,
but without its protected places. It exits 1 if the router cuts a gap that is not one of them.

Output: `pages/index.html` has the table and close-ups of the crossings nearest an arrowhead or junction dot, at 4×,
all three variants side by side. `pages/<fixture>.html` has the same for one fixture, plus the whole graph in all
three side by side, with a 1×/2×/3× zoom. In `screenshots/`, `<fixture>.png` is the three whole graphs,
`closeups-<fixture>.png` is that fixture's close-ups, and `closeups.png` is every close-up.

**Measures** (per crossing; a merged arc counts every crossing it covers). *Marked on a stem or rail*: the marker
bumps or cuts a shared stem or merge rail. *Plain on a stem or rail*: an unmarked crossing where one of the two lines
is shared. *Near*: within `JUMP_R` of an arrowhead or a junction dot. For a marker, near means its footprint (the
arc's box, or the gap's disc) is that close. For a plain crossing, it means the point is. An arrowhead is its
straight shaft plus the head's triangle. Measured 2026-10-27:

<!-- metrics:start -->
| variant | crossings | marked | plain | marked on a stem or rail | plain on a stem or rail | marker within 5px of an arrowhead or junction dot | plain crossing within 5px of one |
|---|---|---|---|---|---|---|---|
| (a) arc jumps, today's design on the router's geometry | 113 | 90 | 23 | 16 | 16 | 66 | 2 |
| (b) mask gaps, the prototype's | 113 | 97 | 16 | 21 | 15 | 67 | 2 |
| (c) no marker | 113 | 0 | 113 | 0 | 53 | 0 | 66 |

| fixture | variant | crossings | marked | plain | marked on shared | plain on shared | marker near | plain near |
|---|---|---|---|---|---|---|---|---|
| bw-biggest-cluster | a | 43 | 36 | 7 | 5 | 5 | 23 | 0 |
| bw-biggest-cluster | b | 43 | 36 | 7 | 6 | 7 | 23 | 0 |
| bw-biggest-cluster | c | 43 | 0 | 43 | 0 | 18 | 0 | 23 |
| bw-epic-bw-1wr | a | 18 | 14 | 4 | 2 | 4 | 13 | 0 |
| bw-epic-bw-1wr | b | 18 | 17 | 1 | 5 | 1 | 13 | 0 |
| bw-epic-bw-1wr | c | 18 | 0 | 18 | 0 | 7 | 0 | 13 |
| bw-epic-bw-hs8 | a | 10 | 8 | 2 | 6 | 1 | 8 | 0 |
| bw-epic-bw-hs8 | b | 10 | 9 | 1 | 1 | 0 | 7 | 0 |
| bw-epic-bw-hs8 | c | 10 | 0 | 10 | 0 | 7 | 0 | 7 |
| bw-epic-bw-jegk | a | 11 | 9 | 2 | 0 | 0 | 8 | 0 |
| bw-epic-bw-jegk | b | 11 | 11 | 0 | 0 | 0 | 8 | 0 |
| bw-epic-bw-jegk | c | 11 | 0 | 11 | 0 | 1 | 0 | 8 |
| bw-epic-bw-rdcs | a | 6 | 4 | 2 | 1 | 1 | 4 | 0 |
| bw-epic-bw-rdcs | b | 6 | 6 | 0 | 0 | 0 | 5 | 0 |
| bw-epic-bw-rdcs | c | 6 | 0 | 6 | 0 | 3 | 0 | 3 |
| bw-epic-bw-zywh | a | 19 | 15 | 4 | 2 | 4 | 8 | 2 |
| bw-epic-bw-zywh | b | 19 | 13 | 6 | 6 | 6 | 9 | 1 |
| bw-epic-bw-zywh | c | 19 | 0 | 19 | 0 | 13 | 0 | 10 |
| synthetic-high-fan-in | a | 6 | 4 | 2 | 0 | 1 | 2 | 0 |
| synthetic-high-fan-in | b | 6 | 5 | 1 | 3 | 1 | 2 | 1 |
| synthetic-high-fan-in | c | 6 | 0 | 6 | 0 | 4 | 0 | 2 |
<!-- metrics:end -->

## Verdict: (b), mask gaps, with gaps kept off curves and away from junction dots

**Most crossings are at the arrowhead.** 66 of the 113 crossings are within 5px of an arrowhead or a junction dot. The
common case is a vertical, a merge rail or another line's turn, that runs through the last ~26px before a box and
crosses that box's arrowhead shaft (rows 1, 3 and 4 of `closeups-bw-epic-bw-hs8.png`, rows 1 to 3 of
`closeups-bw-epic-bw-zywh.png`). So the marker's real job is to say which line goes into the arrowhead.

- **(c) no marker** fails here. A vertical through a shaft 3–10px from the head reads as a T, the vertical feeding the
  arrowhead. That is what the view draws today for routed lines: 66 such crossings, plus 53 more on stems and rails.
- **(a) arc jumps** marks the wrong line here. The shaft is the horizontal line, so today's rule puts the arc on the
  shaft. Its only room rule is `JUMP_R` from the piece's ends, and the last piece ends at the tip. So a 10px bump can sit
anywhere on the 18px approach, up to the head itself; in the close-ups it ends at the head's base. The line that enters the box is the one
  that wobbles, and the arrowhead loses its straight lead-in. Where crossings bunch, merged arcs grow wide and ride
  over curves (row 4 of the zywh close-ups). Its rule also leaves 23 crossings plain, every crossing on a curve or
  near a corner, against 16 for (b).
- **(b) mask gaps** reads best next to arrowheads. The router protects the shaft, so the gap goes on the vertical
  line. The shaft stays whole into the head, and the vertical reads as passing behind it. At 1× (`<fixture>.png`)
  the 8px gaps are visible. The arcs are too, but they look like noise on the lines that matter most.

**What (b) gets wrong.** The router computes a gap on the flattened curve as well, and cuts it out of the curve. A
curve cut near a junction or a corner leaves a short fragment that looks like a line ending (row 2 of the hs8
close-ups, row 4 of zywh). (b) also cuts more shared lines than (a): 21 crossings on a stem or rail against 16. Each
of those breaks a line that carries several edges.

**Recommendation.** Draw the router's crossings with its own mask gaps (`routes.crossings.gaps`) in
`depBeadEdges.tsx`, one `<mask>` per path that has gaps. That is what the prototype's `crossingMask` does. Before
that, tighten `crossingGaps` in `depRouter.ts` in two places:

1. Never put a gap on a curve piece (`Q`/`A`). Give it to the other line, or leave the crossing plain.
2. Extend the junction protection from the line's own junction to any junction dot within `JUMP_R`.

Leave arc jumps on the lines still drawn from layout points until those are routed too. Then both kinds of line
have one marker, the gap. Separately, the bunching at the door is a geometry problem. Verticals that run inside a
box's approach zone would better be kept out of it by the router (bw-trds.5/.6 territory). No marker fixes that.

Per the bead, this session files no follow-up bead. The human weighs this alongside the other bw-trds spikes.
