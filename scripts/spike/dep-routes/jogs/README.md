# Spike bw-trds.5: wobbles and sharp 90-degree turns — snap, minimum jog, or both

The dependency router (`src/views/depRouter.ts`, bw-trds.1) draws small steps where two beads are almost, but not
quite, level: a line from `bw-hs8.8` to `bw-hs8.11` steps 5px halfway along, with two corners of 2.5px radius that
read as hard 90-degree turns. This spike routes every dep-route fixture (`src/test/fixtures/edges/*.json`, the ones
the dep-route gallery draws) four ways and puts them side by side:

```bash
node scripts/spike/dep-routes/jogs/run.js                 # prints the counts, writes pages/, screenshots/ and the table below
node scripts/spike/dep-routes/jogs/run.js --tolerance 16  # another snap tolerance (also --only <fixture>, --no-png, --no-readme)
```

- **today's router**: `routeDependencies` from `src/`, on the fixture's committed placement.
- **(a) snap** (`snap.ts`): before routing, beads joined by an edge whose ends are within 24px in y are moved onto one
  y. Edges are taken from the most nearly level up. Each bead starts in a row of its own, and a snap merges two rows,
  the smaller onto the larger's y. A snap is skipped if a moved box would come within 20px (vertically) of a box
  that shares its x range. The router is unchanged.
- **(b) minimum jog** (`router.ts`: a copy of `depRouter.ts` with one option, `minJog`, every change marked
  `bw-trds.5`). It is set to 96px, twice the 48px corner radius. A jog (an S-step) shorter than that is first
  *merged away*: one of its neighbouring horizontal runs moves onto the other's height, if that run is not a fixed
  end and the route stays clear of every box. A jog the ends or an obstacle force is kept, but drawn as *one gentle
  S*: each corner keeps a full horizontal leg and takes half the jog as its vertical leg, so there are no tight
  corners. With `minJog` 0 the copy gives the same geometry as `src/` on every fixture; `run.js` checks this and fails if
  it does not.
- **(c) both**: snap, then the minimum-jog router.

Output: `pages/index.html` (the table, then every fixture's four variants as one image) and `pages/<fixture>.html`
(the four drawings at actual size, 2×2, with the rule-check failures, if any). `screenshots/<fixture>.png` holds the
same four in one PNG. Orange rings mark each wobble. Dashed boxes mark where snap moved a bead from.

**Measures.** A *wobble* is an S-step under 16px: the eye reads it as a misalignment, not as a route. A *short jog*
is an S-step under 96px, where the two corners cannot both be full size. Most row-to-row bends count, because the
fixtures' rows are only about 56px apart. A *sharp corner* is a corner with neither leg 8px or longer. *Rule
failures* come from `checkRoutes` (`src/views/depRouteChecks.ts`): represented, arrowhead, approach, rail-spacing,
clearance. Measured 2026-10-27, snap tolerance 24px:

<!-- metrics:start -->
| variant | wobbles | short jogs | sharp / corners | detours | crossings | beads moved | rule failures |
|---|---|---|---|---|---|---|---|
| today's router | 16 | 60 | 104 / 376 | 49 | 99 | 0 | 0 |
| (a) snap near-aligned beads | 6 | 54 | 80 / 351 | 51 | 97 | 24 | 0 |
| (b) minimum jog 96px | 16 | 60 | 69 / 376 | 49 | 101 | 0 | 0 |
| (c) snap + minimum jog | 6 | 54 | 63 / 351 | 51 | 98 | 24 | 0 |

| fixture | variant | wobbles | short jogs | sharp / corners | detours | crossings | line px | beads moved | rule failures |
|---|---|---|---|---|---|---|---|---|---|
| bw-biggest-cluster | base | 7 | 21 | 32 / 111 | 17 | 36 | 23912 | 0 | 0 |
| bw-biggest-cluster | a | 2 | 20 | 22 / 103 | 19 | 35 | 23708 | 8 (max 23px) | 0 |
| bw-biggest-cluster | b | 7 | 21 | 18 / 111 | 17 | 36 | 23912 | 0 | 0 |
| bw-biggest-cluster | c | 2 | 20 | 16 / 103 | 19 | 35 | 23708 | 8 (max 23px) | 0 |
| bw-epic-bw-1wr | base | 1 | 8 | 17 / 61 | 6 | 17 | 7420 | 0 | 0 |
| bw-epic-bw-1wr | a | 1 | 8 | 17 / 61 | 6 | 17 | 7416 | 1 (max 7px) | 0 |
| bw-epic-bw-1wr | b | 1 | 8 | 15 / 61 | 6 | 18 | 7420 | 0 | 0 |
| bw-epic-bw-1wr | c | 1 | 8 | 15 / 61 | 6 | 18 | 7416 | 1 (max 7px) | 0 |
| bw-epic-bw-hs8 | base | 4 | 7 | 14 / 43 | 5 | 9 | 4665 | 0 | 0 |
| bw-epic-bw-hs8 | a | 0 | 5 | 6 / 36 | 5 | 7 | 4585 | 5 (max 24px) | 0 |
| bw-epic-bw-hs8 | b | 4 | 7 | 6 / 43 | 5 | 9 | 4665 | 0 | 0 |
| bw-epic-bw-hs8 | c | 0 | 5 | 6 / 36 | 5 | 7 | 4585 | 5 (max 24px) | 0 |
| bw-epic-bw-jegk | base | 1 | 3 | 9 / 41 | 2 | 13 | 5983 | 0 | 0 |
| bw-epic-bw-jegk | a | 0 | 2 | 7 / 38 | 2 | 13 | 6001 | 3 (max 21px) | 0 |
| bw-epic-bw-jegk | b | 1 | 3 | 7 / 41 | 2 | 13 | 5983 | 0 | 0 |
| bw-epic-bw-jegk | c | 0 | 2 | 7 / 38 | 2 | 13 | 6001 | 3 (max 21px) | 0 |
| bw-epic-bw-rdcs | base | 0 | 11 | 15 / 42 | 3 | 6 | 3915 | 0 | 0 |
| bw-epic-bw-rdcs | a | 0 | 10 | 14 / 40 | 3 | 8 | 3921 | 2 (max 23px) | 0 |
| bw-epic-bw-rdcs | b | 0 | 11 | 12 / 42 | 3 | 7 | 3915 | 0 | 0 |
| bw-epic-bw-rdcs | c | 0 | 10 | 11 / 40 | 3 | 8 | 3921 | 2 (max 23px) | 0 |
| bw-epic-bw-zywh | base | 3 | 9 | 15 / 58 | 12 | 13 | 12566 | 0 | 0 |
| bw-epic-bw-zywh | a | 3 | 8 | 14 / 55 | 12 | 12 | 12554 | 3 (max 14px) | 0 |
| bw-epic-bw-zywh | b | 3 | 9 | 9 / 58 | 12 | 13 | 12566 | 0 | 0 |
| bw-epic-bw-zywh | c | 3 | 8 | 8 / 55 | 12 | 12 | 12554 | 3 (max 14px) | 0 |
| synthetic-high-fan-in | base | 0 | 1 | 2 / 20 | 4 | 5 | 4723 | 0 | 0 |
| synthetic-high-fan-in | a | 0 | 1 | 0 / 18 | 4 | 5 | 4728 | 2 (max 6px) | 0 |
| synthetic-high-fan-in | b | 0 | 1 | 2 / 20 | 4 | 5 | 4723 | 0 | 0 |
| synthetic-high-fan-in | c | 0 | 1 | 0 / 18 | 4 | 5 | 4728 | 2 (max 6px) | 0 |
<!-- metrics:end -->

## Verdict: (c), snap plus the gentle S. Drop minimum jog's merge rule; it never fires.

**Snap does the real work on wobbles.** It takes them from 16 to 6, and the hs8 and jegk fixtures go to 0. It moves
24 beads, none by more than 24px, and every rule still passes on every fixture. The cost of a better line is a
slightly less faithful ELK placement. Crossings go from 99 to 97, and detours rise by 2, both in bw-biggest-cluster.
At a 16px tolerance it removes only 7 wobbles, not 10, and adds crossings (101). That is why 24px is the default.

**Minimum jog, as the bead words it, changes nothing on these fixtures.** Its merge rule removed no jog anywhere:
the short-jog count is 60 with and without it. Every short jog in the fixtures is forced. Either its ends force it,
on a direct route between two beads a few px apart in y, which only moving a bead can fix. Or an obstacle forces
it: a run that would stay on its source's y passes inside the router's 13px planning guard around a neighbouring box,
so it steps off by a few px. Examples are `bw-1wr.1 -> bw-1wr.20` over the top of the 1wr.6 column and
`bw-hs8.14 -> bw-hs8.7` past bw-hs8.15. "Unless an obstacle forces them" exempts exactly these.

**The gentle S is the half of (b) worth keeping.** It does not remove a wobble; the step is still there, as the
rings in (b) show. But it removes the hard turns: sharp corners go from 104 to 69 (from 80 to 63 with snap). It
changes no detour, and crossings move by at most 1 per fixture. Obstacle detours look the same, because the gentle S
only applies to jogs under 96px, and in the fixtures those are steps, not detours.

**Recommendation.** Snap near-aligned beads (24px, keeping a 20px gap) after placement and before routing. It sits
between the layout's placement and `routeDependencies`, not inside the router. Draw any jog under twice the corner
radius as one gentle S, the `safeSmooth` change in `router.ts`, about 15 lines. Leave out `mergeJogs`. **Still open:**
the 6 wobbles left after (c) are guard-forced steps. Fixing them would mean letting a line keep its source's y when
it only grazes a neighbour's 13px guard but still clears the 10px clearance rule. This spike did not test that. Per the
bead, no follow-up bead is filed. The human weighs this alongside the other bw-trds spikes.
