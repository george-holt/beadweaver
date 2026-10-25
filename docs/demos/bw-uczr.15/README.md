# bw-uczr.15: the Graph lane header on each Dependencies beads-level group

Captured with `npm run demo:dep-views` against the complex bw-demo seed:

| Graph view lane header | Dependencies view, beads level, group header |
| --- | --- |
| ![Graph, light](screenshots/graph-light.png) | ![Dependencies beads, light](screenshots/dependencies-light.png) |
| ![Graph, dark](screenshots/graph-dark.png) | ![Dependencies beads, dark](screenshots/dependencies-dark.png) |

Both draw the same `LaneHead` (`webview/dispatch/graph.tsx`): bold title, then the muted
`id · P# · N open[ · N done][ · N deferred]` line. In the Dependencies view the header sits inside the
dashed group border, and the box is laid out at least as wide as the header. The Graph view is drawn under
its camera zoom, so the same 13px/12px text shows smaller there.
