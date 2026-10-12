# bw-rssg: the Dispatch epic list, before and after

- [epic-list-before.png](epic-list-before.png): main before bw-rssg. The `.sr-only` labels ("need you", "system working
  or queued", "yours") show, because `.sr-only` lived only in `planner.css`, which the Dispatch bundle does not import;
  each row wraps to three lines and runs under the open-epic button, in a 232 px column. About 9 of 14 epics fit.
- [epic-list-after.png](epic-list-after.png): the labels hidden again (`.sr-only` in `dispatch.css`) and the column
  at 300 px. One line of counts per row; all 14 epics fit, with about twice as much of each title.
- [epic-list-narrow.png](epic-list-narrow.png): at 1000 px wide the list is still replaced by the epic dropdown.

How they were made (not a VS Code window): [render.js](render.js) runs the extension's own `deriveDispatch` and
`buildDispatchView` (from `out/`, after `npm run pretest`) over `bd list --all --json --limit 0` of this repo on
2026-10-12, and writes a page that loads the built `dist/webview/dispatch.js` with a stub `acquireVsCodeApi` and a
light-theme set of `--vscode-*` variables. "Before" links main's `webview/dispatch/dispatch.css`, "after" the built
`dist/webview/dispatch.css`. Each page was screenshotted with headless Edge:

```
node render.js <worktree> issues.json <css> page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=1280,1100 --virtual-time-budget=4000 --screenshot=out.png file:///.../page.html
```

Colours and fonts are approximate (no VS Code theme); layout is the real stylesheet's.
