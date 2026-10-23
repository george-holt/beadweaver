# bw-gkqm.9: bundled edges in the lanes graph

Edge-gallery renders (`npm run edges:gallery`), before and after this bead. "Before" is bw-gkqm.3's committed
render (`docs/demos/bw-gkqm.3/`), "after" this branch's. The fixtures draw every edge in full; in the product a
cross-epic edge is a short labelled stub until you hover an end or select a bead on its path (bw-gkqm.4).

| | |
| --- | --- |
| `cross-epic-fanout-compare.png` | The stress case: 12 edges fanning across four epics. Before: stacks of lines 1-4px apart in both gutters. After: edges sharing a source or target ride one trunk and split off on rounded corners. Unrelated trunks stay 10px apart, and every square crossing has an arc. |
| `today-scenario-compare.png` | Today's demo graph. Little changes, which is the point: it has no bundles to form, and its 5 crossings are S-curves crossing at an angle. |
| `deep-chain-after.png` | Backward loops through the Needs-planning band, nested 10px apart with no crossings. The gallery canvas now fits routes too; the loops used to run off the picture. |
| `scores.json` | The after scores. Columns explained in `docs/design/dispatch-views.md`, "Bundled edges". |

What to judge: whether the after images look clean and are easy to follow. Still visible and not this bead's: an
edge leaving or entering its own card along that card's border (top-left corners of each lane in
`cross-epic-fanout`, two loop ends in `deep-chain`). That belongs to bw-gkqm.8, which governs how an edge approaches
its own card.
