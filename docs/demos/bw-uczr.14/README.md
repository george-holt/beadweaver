# bw-uczr.14: the beads level uses the panel's width

Before/after renders of the Dependencies view's beads-level layout, from the real `layoutBeads` output: group
boxes, bead cards (416x132, the Graph view's card at 2x) and each dependency drawn as a straight line from
blocker to dependent. They show the layout's geometry, not VS Code pixels: card contents and ELK's orthogonal
line routing are left out.

| Data | Before (main) | After (this branch) |
| --- | --- | --- |
| This repo's own store (38 groups, 151 beads, 64 lines after folding; 2026-10-24) | 3,481 x 20,835px, ratio 0.17 -- [dogfood-before.svg](dogfood-before.svg) | 9,912 x 6,128px, ratio 1.62 -- [dogfood-after.svg](dogfood-after.svg) |
| Complex test fixture, folded (10 groups, 57 beads, 40 lines) | 7,236 x 3,774px, ratio 1.92 -- [fixture-before.svg](fixture-before.svg) | 7,236 x 2,748px, ratio 2.63 -- [fixture-after.svg](fixture-after.svg) |

"Before" is main's single ELK pass with its exact options (it reproduces main's measured sizes to the pixel);
"after" is `layoutBeads` from `src/views/dependencyLayout.ts` on this branch. Both use the same inputs:
`deriveDispatch` -> `buildDependencyView` -> `beadLayoutInputs` -> `foldChains`, the path `depGraph.tsx` takes.
