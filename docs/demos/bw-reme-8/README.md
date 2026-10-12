# bw-reme.8: the epic drag grip sits inside the row's own edge

Offline-harness screenshot ([render.js](render.js), as bw-reme-5: the real `deriveDispatch`/`buildDispatchView`, a stub
`acquireVsCodeApi`, the built dispatch bundle, headless Edge at 1400x900). [wide.png](wide.png): each epic row is now one
card (border, radius, coloured left stripe); the drag handle is a borderless strip against its inside left edge, drawn as
two columns of three dots, with the title, mini state bar and open arrow sharing the same outline. Colours and fonts
approximate (light theme variables stubbed); layout is the real stylesheet's.

```
node render.js <worktree> page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=1400,900 --virtual-time-budget=4000 --screenshot=wide.png file:///.../page.html
```
