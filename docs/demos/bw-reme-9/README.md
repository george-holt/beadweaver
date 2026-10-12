# bw-reme.9: the epic-column splitter is visible at rest

Offline-harness screenshots ([render.js](render.js), as bw-reme-5: the real `deriveDispatch`/`buildDispatchView`, a stub
`acquireVsCodeApi`, the built dispatch bundle, headless Edge at 1400x500, light theme variables stubbed).

- [before.png](before.png): main before this bead. No line, no mark between the epic column and the Graph. Cause:
  bw-reme.2 gave `.col-splitter` `width: 1px` plus 8px side padding and `background-clip: content-box`; with the page's
  global `box-sizing: border-box` the content box is 0px, so nothing was painted until hover.
- [rest.png](rest.png): at rest, a 1px line (foreground colour at 45%) with a bordered grip pill of three dots centred on it.
- [hover.png](hover.png): the hover/focus/drag rule's declarations injected statically (headless Edge has no hover): a 3px
  line in the focus colour and a focus-coloured pill outline. Simulated, not a real hover.

Computed at rest in Edge (a probe on the same page): splitter box 1 x 549 px, background
`color(srgb 0.231 0.231 0.231 / 0.45)`, `::after` 10 px wide with a 1px border of the same colour.
Dark and high-contrast themes were not rendered here: the line is derived from `--vscode-foreground`, which every theme defines.
