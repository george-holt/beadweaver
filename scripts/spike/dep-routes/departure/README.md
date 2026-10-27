# Spike bw-trds.6: shared departure for fan-out sources — trunk and departure rail

The dependency router (`src/views/depRouter.ts`, bw-trds.1) merges each fan-in into one stem, but a fan-out source
still sends each dependant its own line: they leave the source's side together and then split into a stack of
near-parallel vertical runs, one per dependant (`bw-ctfp` and `bw-rmar` in `bw-epic-bw-zywh` are the clearest case).
This spike routes every dep-route fixture (`src/test/fixtures/edges/*.json`, the ones the dep-route gallery draws)
three ways and stacks them, one above the other, so their widths compare:

```bash
node scripts/spike/dep-routes/departure/run.js              # prints widths and rail gaps, writes pages/, screenshots/ and the table below
node scripts/spike/dep-routes/departure/run.js --trunk 48   # another preferred trunk length (also --only <fixture>, --no-png, --no-readme)
```

- **(c) none**: today's router, unchanged. It is the baseline the width increase is measured against (the human
  chose this reading of "none, with tighter spacing" at the start of the session: no departure rail, and none of the
  extra stretch one needs).
- **(a) mirror the arrival logic, every fan-out (2 or more dependants)** (`router.ts`: a copy of `depRouter.ts` with
  one option, `departure`, every change marked `bw-trds.6`). A departing source draws one *trunk*, a horizontal run
  of `trunk` (32px) from its side, to a *departure rail*: a vertical clipped by the boxes in its column, like a merge
  rail. Each dependant leaves the rail at its target's y (clamped to the rail) and is routed from there exactly as
  today, direct, searched around boxes, or into its target's merge rail. Departure rails are reserved before merge
  rails, so every rail, departure or merge, keeps `laneSpacing` (18px) from any other whose heights overlap; when
  they do not fit, the router widens the graph by 18% and retries, the same way it does for merge rails. A ringed dot
  marks where the branches split off the trunk.
- **(b) the same, only for fan-outs of 3 or more.**

With `departure` 0 the copy gives the same geometry as `src/` on every fixture; `run.js` checks this and fails if it
does not. It also fails (exit 1) if any two rails whose heights overlap are closer than 18px, or any rule check in
`src/views/depRouteChecks.ts` fails, so exit 0 means every variant passed both on every fixture.

Output: `pages/index.html` (the table, then every fixture's three variants as one image) and `pages/<fixture>.html`
(the three drawings at actual size, with the rule-check failures, if any). `screenshots/<fixture>.png` holds the same
three in one PNG. Each fixture's two biggest fan-outs (3 or more) are drawn in orange and violet in every variant.

**Measures.** *Width* is the routed drawing's bounds, so it includes the router's `stretch` (the factor it widens
ELK's placement by so every stem and rail fits). *Min rail separation* is the least x distance between two rails
(merge or departure) whose drawn heights overlap, measured on the drawn geometry. Measured 2026-10-27, trunk 32px:

<!-- metrics:start -->
| variant | total width | increase over (c) | worst fixture | trunks | min rail separation | crossings | rule failures |
|---|---|---|---|---|---|---|---|
| (c) none: today's router | 7364px | 0px (0.0%) | 0.0% | 0 | 18.0px | 99 | 0 |
| (a) trunk + departure rail, every fan-out (2+) | 6948px | -416px (-5.7%) | 15.3% | 44 | 18.0px | 92 | 0 |
| (b) trunk + departure rail, fan-outs of 3+ | 6693px | -671px (-9.1%) | 15.3% | 23 | 18.0px | 82 | 0 |

| fixture | variant | width | increase over (c) | stretch | trunks | min rail separation | crossings | rule failures |
|---|---|---|---|---|---|---|---|---|
| bw-biggest-cluster | c | 2098px | — | 1.392 | 0 | 18.0px | 36 | 0 |
| bw-biggest-cluster | a | 1797px | -301px (-14.3%) | 1.180 | 14 | 18.0px | 26 | 0 |
| bw-biggest-cluster | b | 1542px | -556px (-26.5%) | 1.000 | 8 | 25.0px | 30 | 0 |
| bw-epic-bw-1wr | c | 834px | — | 1.000 | 0 | 18.0px | 17 | 0 |
| bw-epic-bw-1wr | a | 961px | +127px (+15.3%) | 1.180 | 5 | 18.0px | 28 | 0 |
| bw-epic-bw-1wr | b | 961px | +127px (+15.3%) | 1.180 | 4 | 18.0px | 25 | 0 |
| bw-epic-bw-hs8 | c | 834px | — | 1.000 | 0 | 18.0px | 9 | 0 |
| bw-epic-bw-hs8 | a | 961px | +127px (+15.3%) | 1.180 | 5 | 18.0px | 7 | 0 |
| bw-epic-bw-hs8 | b | 961px | +127px (+15.3%) | 1.180 | 3 | 18.0px | 7 | 0 |
| bw-epic-bw-jegk | c | 598px | — | 1.000 | 0 | no overlapping rails | 13 | 0 |
| bw-epic-bw-jegk | a | 598px | +0px (+0.0%) | 1.000 | 2 | 230.5px | 1 | 0 |
| bw-epic-bw-jegk | b | 598px | +0px (+0.0%) | 1.000 | 1 | 230.5px | 1 | 0 |
| bw-epic-bw-rdcs | c | 834px | — | 1.000 | 0 | 236.0px | 6 | 0 |
| bw-epic-bw-rdcs | a | 834px | +0px (+0.0%) | 1.000 | 5 | 25.0px | 5 | 0 |
| bw-epic-bw-rdcs | b | 834px | +0px (+0.0%) | 1.000 | 2 | 228.0px | 4 | 0 |
| bw-epic-bw-zywh | c | 1440px | — | 1.392 | 0 | 18.0px | 13 | 0 |
| bw-epic-bw-zywh | a | 1070px | -370px (-25.7%) | 1.000 | 7 | 25.0px | 12 | 0 |
| bw-epic-bw-zywh | b | 1070px | -370px (-25.7%) | 1.000 | 4 | 25.0px | 9 | 0 |
| synthetic-high-fan-in | c | 726px | — | 1.000 | 0 | 18.0px | 5 | 0 |
| synthetic-high-fan-in | a | 726px | +0px (+0.0%) | 1.000 | 6 | 18.0px | 13 | 0 |
| synthetic-high-fan-in | b | 726px | +0px (+0.0%) | 1.000 | 1 | 58.5px | 6 | 0 |
<!-- metrics:end -->

## Verdict: (b), departure rails for fan-outs of 3 or more. The width cost is not what the bead expected.

**ctfp and rmar read as one trunk each.** In `bw-epic-bw-zywh` (and the same two in `bw-biggest-cluster`), (a) and
(b) turn ctfp's seven lines and rmar's five into one trunk, one rail and short branches. The four dependants they
share (dzsp, jdrv, mqgg, mxyh) are reached by two horizontal lines each that meet at the merge dot. Today they are a
fan of overlapping curves through the gap between the second and third columns.

**Width goes down where fan-outs feed fan-ins.** The bead expected the rails sharing one gap to add stretch. On the two
large fixtures it does the opposite: zywh is 25.7% narrower in both (a) and (b), and the biggest cluster is 14.3% (a)
and 26.5% (b) narrower. The reason is that today the vertical travel from ctfp and rmar to their four shared dependants
happens on those dependants' *merge rails*. Each spans from the source's height to the target's, so five rails overlap
in height and need five lanes 18px apart, which forces two 18% widenings (stretch 1.392). With a departure rail the
vertical travel happens once, on the source's rail. Each branch arrives level with its target, so the merge rails
shrink to stubs that no longer overlap, and stretch falls to 1.0.

**Where two fan-outs share a narrow gap, it costs one widening, +15.3%.** `bw-epic-bw-1wr` (1wr.2 and 1wr.14) and
`bw-epic-bw-hs8` (hs8.3 and dtsm) each need one 18% widening, from 834px to 961px, in both (a) and (b). In 1wr the
two departure rails sit 18px apart and interleave with merge rails around 1wr.17 and 1wr.18. That area is the one
real tangle the variant introduces: 1wr goes from 17 crossings to 28 in (a), 25 in (b).

**Why (b) over (a).** A fan-out of two gains little from a trunk (two lines already read as a pair), and (a)'s extra
trunks cost crossings: 92 over every fixture against 82 for (b) and 99 today, and `synthetic-high-fan-in` goes from 5
to 13 in (a) but 6 in (b). (b) is never wider than (a) and is narrower on the biggest cluster (1542px against 1797px).
Every rule passes in every variant, and every rail is at least 18px from any rail it overlaps.

**What it does not fix.** A branch leaves the rail at its target's y, so when a box sits on that y between the rail
and the target, the branch steps around it with a small jog. `bw-ctfp -> bw-jdrv` stepping over `bw-rmar` is an
example. Choosing the exit y by searching back from the target to the rail, instead of clamping to the target's y,
should remove those steps. This spike did not test that.

**Recommendation.** Add `departure` (default 3) to `RouterOptions` in `src/views/depRouter.ts`. Reserve departure
rails before merge rails (`placeDepartures` in `router.ts`, about 70 lines). Route each departing edge from its exit
off the rail, and skip crossing gaps between siblings of one source. Keep each drawn branch starting at its source, so
`depRouteChecks.ts` needs no change. Consider the searched exit y above when building it. Per the bead, no follow-up
bead is filed. The human weighs this alongside the other bw-trds spikes.
