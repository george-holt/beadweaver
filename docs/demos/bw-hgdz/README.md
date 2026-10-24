# bw-hgdz: graph cards at 2x (an experiment)

Before/after screenshots of the Dispatch Graph view on the `complex` bw-demo seed, both captured by
`npm run demo:verify-graph` (a real VS Code instance driven by extest; 18 of 18 checks passed on each side):

- **before/**: `main` at 9b3d9d40, from a temporary worktree of `main`.
- **after/**: this branch, rebased onto that same `main`.

| Frame | What to compare |
|---|---|
| `graph-v4-motion-02-ticker-rolled.png` | The working card (`demo-play1`, Greeting toys lane). Before: 208x66, state word cut to "Wor…", one activity line. After: 416x132, full title, a description excerpt, and the last three tool calls -- the newest on the ticker (rolled in), the two older ones static below it. |
| `graph-v4-01-all-epics-canvas.png` | The whole canvas. Every card shows its title in full plus a muted excerpt of its description. Column x, row step and lane spacing are all doubled, so the layout reads as rev-4's at twice the size. |
| `graph-v4-05-critical-path.png` | Edges at the new geometry: routing keeps the same shapes, at twice the clearance. |
| `graph-v4-pqcq-01-graph-popover.png` | Peek opens beside the 2x card, not over it (the e2e check caught this; fixed in this branch). |
| `graph-v4-freshness-01-busy-vs-quiet.png` | A busy card next to a quiet one: the activity lines and age stamps on the larger card. |
| `graph-v4-03-single-epic-view.png`, `graph-v4-10-light-modern.png` | The single-epic view, and the light theme. |

**To judge:** the canvas is now 2048 px wide, and Fit never enlarges past 1x but does shrink to fit the pane width,
so in a typical pane (about 1350 px of graph) the cards render at about 0.65x. On screen they are about 1.3x their
old size, and the 13 px title draws at about 8.5 px. The extra content is there; whether it reads well at that
scale is the question this experiment exists to answer.
