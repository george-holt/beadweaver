# bw-reme.5: epic rows carry a mini 7-state bar

Offline-harness screenshot ([render.js](render.js): the real `deriveDispatch`/`buildDispatchView`, a stub
`acquireVsCodeApi`, the built dispatch bundle, headless Edge at 1400x900) of the epic list: each epic row's second
line is the shared `StateBar` (`mini`) fed that epic's own 7 group counts, replacing the four counts.
[wide.png](wide.png): the first epic (8 open) has no room for words, so icons and colour only (hover names them);
the second (4 open) fits count and word. Colours and fonts approximate; layout is the real stylesheet's.

```
node render.js <worktree> page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=1400,900 --virtual-time-budget=4000 --screenshot=wide.png file:///.../page.html
```
