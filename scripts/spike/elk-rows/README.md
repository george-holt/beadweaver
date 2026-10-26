# Spike bw-uczr.17: the beads level as epic rows

This spike lays out the complex bw-demo scenario (`scripts/seed-bw-demo-complex.js`, in memory, so no bead store is
touched) one row per epic. It runs the fixture through `buildDependencyView`, `beadLayoutInputs` and `foldChains`,
the same path as the beads level. It tries two approaches, each in both row modes, and writes `screenshots/` plus the
metrics table below:

```bash
node scripts/spike/elk-rows/run.js
```

- **(a) one ELK run.** The root is `DOWN` with `hierarchyHandling: INCLUDE_CHILDREN`, and partitioning is on with
  partition = row index, so rows keep epic order. Each epic is a container with `direction: RIGHT`, and each bead
  is pinned to its column with a partition (`a`) or with `layering.layerChoiceConstraint` (`a-choice`). ELK routes
  every line, cross-epic ones included. Edge points are corrected for the INCLUDE_CHILDREN trap
  (../elk-layout/README.md).
- **(b) one ELK run per epic.** Each row is laid out `RIGHT` with partition = column (`b`), or with
  `layerChoiceConstraint` (`b-choice`). This script stacks the rows in `view.groups` order, `ROW_GAP` apart, and
  routes the lines between rows with its own orthogonal router: a line leaves the blocker's right side into the
  column gap, runs along the gap between rows, goes down or up a channel clear of the cards in the rows it passes,
  and enters the waiting bead's left side.
- **Modes.** In `own`, columns are dependency layers inside the epic only. In `shared`, columns are dependency
  layers over every line, so column N is the same depth in every row. For (b), each row's x is then stretched by a
  monotone piecewise-linear map, so column N's left edge sits at the same x in every row. Orthogonal lines stay
  orthogonal under that map.
- **Common to both.** Beads with no blocker and no dependent inside their own epic go into a grid 4 wide, after
  the row's last column. Each empty column gets an invisible 1px filler node, so ELK keeps a column for it. Every
  row is stretched to the widest. Cross-epic lines are drawn as clipped stubs at rest, using `clipToBox` from
  `depGraphEdges.ts`, with the far end's id in the gap (`*-own.png`, `*-shared.png`), and in full in `*-full.png`.
- **`current`** is today's `layoutBeads` on the same folded input. It is included for size only.

Columns in the table: `misplaced` counts lines with an end off its own bead's box. `rowsOutOfOrder` counts rows that
don't start below the previous row (side by side, overlapping or reversed). `offColumn` counts beads not at their
column's x, or a column not to the right of the one before it. `misalignedAxis` (shared mode only) counts columns
that sit at different x in different rows. `throughCards` counts lines that pass through a card other than their own
two. All sizes are in layout px at `GRAPH_SCALE` 2. Measured 2026-10-26 with elkjs 0.9.3:

<!-- metrics:start -->
| approach | mode | width | height | lines | misplaced | rowsOutOfOrder | beadsOutsideRow | offColumn | misalignedAxis | throughCards | ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| current | - | 7236 | 3774 | 40 | 0 | 7 | 0 | 0 | 0 | 0 | 169 |
| a | own | 8150 | 5993 | 40 | 0 | 0 | 0 | 44 | 0 | 0 | 68 |
| a-choice | own | 8150 | 5993 | 40 | 0 | 0 | 0 | 44 | 0 | 0 | 51 |
| b | own | 2392 | 4782 | 40 | 0 | 0 | 0 | 0 | 0 | 0 | 47 |
| b-choice | own | 2392 | 7258 | 40 | 0 | 0 | 0 | 15 | 0 | 0 | 34 |
| a | shared | 8150 | 5993 | 40 | 0 | 0 | 0 | 44 | 5 | 0 | 62 |
| a-choice | shared | 8150 | 5993 | 40 | 0 | 0 | 0 | 44 | 5 | 0 | 54 |
| b | shared | 3328 | 4512 | 40 | 0 | 0 | 0 | 0 | 0 | 0 | 46 |
| b-choice | shared | 3796 | 7292 | 40 | 0 | 0 | 0 | 20 | 4 | 0 | 30 |
<!-- metrics:end -->

## Verdict: (b), one ELK run per epic, stacked by our own code, with our own router between rows

**Why not (a).** With `INCLUDE_CHILDREN`, ELK lays out the whole hierarchy in the root's direction. Each
container's `elk.direction: RIGHT` is ignored, so every row's beads are layered top to bottom
(`screenshots/a-own.png`). That breaks the spec's core rule, columns left to right. 44 nodes are off their
column in both modes, and neither partitions nor `layerChoiceConstraint` changes that (`a` and `a-choice` come out
identical). The partition on the containers does keep the rows in epic order (0 out of order), and ELK's routes land
correctly once the coordinate trap is corrected (0 misplaced). The only thing (a) gives us is routing, and that is
not enough to save it. Rows also come out 8,150px wide, because each row's chain is stacked vertically and the rows
are then stretched to the widest.

**Why (b).** (b) is clean on every measure in both modes: 0 misplaced lines, 0 rows out of order, 0 beads off their
column, 0 misaligned shared-axis columns, 0 lines through cards. It is 2,392px wide in own-epic mode (a third of
`current`'s 7,236px) and 3,328px in shared-axis mode. The shared-axis mode is wider because some rows start several
columns in. Each ELK graph is flat, so the INCLUDE_CHILDREN coordinate trap cannot happen at all. Total time is
30–60 ms for all ten rows. The cost is our own router for the lines between rows (`routeCross` in `rows.ts`, a
function of about 50 lines), and those lines are only drawn in full on hover or on the selection path anyway.

**ELK options for (b)**, per row: `algorithm: layered`, `direction: RIGHT`, `edgeRouting: ORTHOGONAL`,
`layered.nodePlacement.strategy: NETWORK_SIMPLEX`, `layered.considerModelOrder.strategy: NODES_AND_EDGES`,
`partitioning.activate: true` with `partitioning.partition` = column on every node (filler nodes for empty
columns), and **`separateConnectedComponents: false`**. Spacing is layoutBeads' inner group values: padding top 34,
sides and bottom 10, `spacing.nodeNode` 8, `layered.spacing.nodeNodeBetweenLayers` 26, and the edge spacings, all
×`GRAPH_SCALE`.

## Findings

- **`separateConnectedComponents: false` is required.** Without it, ELK lays out each connected component on its
  own and packs the results, so partitions only hold inside a component. The grid beads, each a component of one,
  piled up two wide instead of four. The first run gave 9–15 off-column beads for `b`; this option took it to 0.
- **Use partitions, not `layerChoiceConstraint`.** In elkjs 0.9.3, `layerChoiceConstraint` only partly holds
  without interactive layering (15–20 off-column beads).
- **The shared axis has to be enforced outside ELK.** Fillers keep every column present, but ELK widens each
  layer gap by how many line slots it needs, so column x still drifts from row to row. The piecewise x map in
  `approachB` fixes that, with 0 misaligned columns afterwards.
- **Open for bw-uczr.18: stub labels collide** when several cross-epic lines leave or enter one row at the same
  spot. The Release ladder's chain takes three, and their labels overprint (`screenshots/b-shared.png`). The gap
  needs label placement, either stacking labels or one label per bead with a count.
- **Open for bw-uczr.18: where the grid sits.** The spike puts it after the row's last column. Putting it first
  would shift a shared axis.
