# bw-pdhb: the Graph starts at 1x, left-aligned

Offline-harness screenshots ([render.js](render.js): the bw-reme-11 harness, opened on Dispatch -> Graph; the real
`deriveDispatch`/`buildDispatchView`, the built dispatch bundle, headless Edge, light theme variables stubbed; four
epics, 23 beads). `before-*` is the dist built from main (Fit width-first, cap 2x, centred), `after-*` this branch (cap
1x, left-aligned).

- [before-2600x1500.png](before-2600x1500.png): the Graph enlarged to fill a ~1630 px box (~1.55x): card titles ~20 px,
  much larger than the Dependencies/Focus views' 13 px; three lanes fill the screen.
- [after-2600x1500.png](after-2600x1500.png): 1x, the canvas at the box's left margin, the space to its right empty.
  Measured in the page (`render.js`'s probe, read with `msedge --headless --dump-dom`, window 2600x1500):
  `{"scale":1,"titleCssPx":13,"titleOnScreenPx":13,"canvasLeftInBox":8}`.
- [before-1000x800.png](before-1000x800.png) / [after-1000x800.png](after-1000x800.png): a narrow single-column pane
  (bw-wnbc): width-bound below 1x in both, so identical. Probe at 1000x800:
  `{"scale":0.8837890625,"titleOnScreenPx":11.49,"canvasLeftInBox":8}`.

Ctrl+wheel and drag-pan (AC3), the same probe at 2600x1500: 40 Ctrl+wheel-up events reach `"zoomMax":2.5`, 60
wheel-down events `"zoomMin":0.3`; zoomed back in, a 300 px background drag to the right scrolls the box
`488 -> 188` (`scrollMax` 488).

Not checked here: a real VS Code window, dark theme.
