# bw-reme.11: the Graph fills its box

Offline-harness screenshots ([render.js](render.js), as bw-reme-9: the real `deriveDispatch`/`buildDispatchView`, a stub
`acquireVsCodeApi`, the built dispatch bundle, headless Edge, light theme variables stubbed; four epics, 23 beads).
`before-*` is the dist built from main (`fitCamera` capped at 1x), `after-*` the fix (width-first, cap 2x).

- [before-2600x1500.png](before-2600x1500.png): a 1024 px graph at 1x centred in a ~1630 px box: about 380 px of empty
  region on each side, small card text, the first three lanes taking a third of the height.
- [after-2600x1500.png](after-2600x1500.png): the graph spans the box (a few px of margin a side), scale ~1.55, card title
  ~20 px; text is crisp (CSS transform scale re-rasterises it). The rest is reached by scrolling.
- [before-1000x800.png](before-1000x800.png) / [after-1000x800.png](after-1000x800.png): a narrow single-column pane
  (bw-wnbc): the Graph still draws and fills the width in both; the scale is ~0.93 either way (width-bound, so no change
  beyond a few px).

Not measured here: the numeric margins/text size in a real window (the walkthrough's new check does that; re-record is
bw-reme.7's). Dark theme not rendered.
