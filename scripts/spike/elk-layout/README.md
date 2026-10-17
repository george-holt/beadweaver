# Spike bw-zahq: elkjs for the Dispatch graph

Lays out each epic of the complex bw-demo scenario (`scripts/seed-bw-demo-complex.js`, in memory, so no bead
store is touched) two ways and writes a side-by-side page:

```bash
node scripts/spike/elk-layout/run.js [outDir]              # default out/elk-spike: index.html, <epic>.html, metrics.json
ELK_WRAP=2 node scripts/spike/elk-layout/run.js out/wrap   # also fold long chains into rows (aspect ratio 2)
```

- **Today**: `layoutLanes` + `routeEdge`, unchanged.
- **elkjs 0.9.3**: `layered`, direction RIGHT, ORTHOGONAL routing with rounded corners, state columns as
  partitions (Ready 0, In flight 1, Next 2, Later 3, Needs planning 4), NETWORK_SIMPLEX node placement.

## Results (2026-10-16)

| Epic | Today: overlapping edge pairs, size | elkjs: overlapping edge pairs, size |
|---|---|---|
| Release ladder (18 cards, 17 edges) | **49**, 1024×1420 | **0**, 4728×98 unwrapped; **1056×542 with `ELK_WRAP=2`** |
| Localisation (7 cards, 8 edges) | **5**, 1024×532 | **0**, 1296×278 |
| Plugin (6 cards, 6 edges) | **1**, 1024×360 | **0**, 1032×199 |
| Others (cli, doc, eng, obs, play, trace) | 0 | 0, and up to 2.7× shorter (play: 952 → 356) |

There were no crossings and no edges through cards in either layout. This fixture's per-epic graphs are too
small to separate the layouts on crossings. What separates them is **overlap**. Today, every chain inside
Later becomes a stack of backward loops hugging one column (screenshots/rel-unwrapped.png, left), and the lines
can't be followed. In elkjs the same chain reads left to right (screenshots/rel-wrapped.png, i18n.png).

Cost: `elk.bundled.js` is 1.6 MB minified, 470 KB gzipped. Layout takes 15–70 ms per epic in Node (async;
the first call is the slowest). Today's layout takes under 1 ms.

Gotcha: `elk.layered.wrapping.strategy: MULTI_EDGE` crashed ELK 0.9.3 (`Cannot read properties of undefined
(reading 'c')`) on this input. `SINGLE_EDGE` works.

## Recommendation: adopt, with changes

1. Wrap long chains (`SINGLE_EDGE`, an aspect ratio near the panel's), otherwise a ladder is one very wide row.
2. Needs planning was a fifth partition here. Today it's a separate band under the lane. Decide which.
3. Not tested here: the whole-store view, where edges cross lanes (needs compound lane nodes with
   `hierarchyHandling: INCLUDE_CHILDREN`), and keeping Ready / In flight in queue order (try
   `considerModelOrder` / `crossingMinimization.forceNodeModelOrder`). Both belong in the adoption bead.
4. Load ELK in the webview only, and lazily or in a worker, given its size. The extension host doesn't need it.

## Sketch data for bw-pwtv (2026-10-17)

`node scripts/spike/elk-layout/run.js --entry export-views.ts out/views-data.json` writes the data behind the
iteration-2 design sketches: every open bead of the complex scenario with its state look and its true step count, the
groups (epics plus Other), and two elkjs layouts without state columns: epics only, and beads inside epic boxes
(`hierarchyHandling: INCLUDE_CHILDREN`).

Two findings:
- **ELK gotcha:** with `INCLUDE_CHILDREN`, an edge's points are relative to the lowest common ancestor of its two ends,
  even when the edge is declared at the root. An edge inside one epic box is relative to that box. Before the export
  corrected for it, 50 of the 60 bead-level edges were drawn in the wrong place.
- **The model's `depth` is capped at 2** (`Math.min(2, d + 1)` in `src/dispatch/model/graph.ts`), although its doc
  comment says "uncapped beyond that". The export counts steps itself (the longest chain of open blockers). Release
  ladder's longest chain is 17 steps.
