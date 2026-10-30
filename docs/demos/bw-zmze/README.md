# bw-zmze: epic boxes stack top to bottom

The Graph view on the `bw-demo` complex seed, All epics, at Fit, same window size.

- `before-graph-packed.png` -- main as of bw-pter (c6076505, `npm run demo:verify-graph`'s
  `graph-v4-01-all-epics-canvas.png`): epic boxes packed two per row toward a 16:10 canvas, so Fit shrinks every
  card until its text is unreadable.
- `after-graph-stacked.png` -- this branch, same script: one column, top to bottom in epic order, each box as wide
  as its own content; the canvas is only as wide as the widest box, so Fit keeps the cards readable and the rest of
  the epics are a vertical scroll away.

The run's geometry test asserts it: no epic box's left edge is right of another's, each box is below the one before,
the boxes differ in width, and the canvas is no wider than its widest box plus its margin each side.
