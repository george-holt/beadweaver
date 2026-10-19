# bw-ajwn.5: the bead panel's Timeline section

[timeline.png](timeline.png): the Timeline section of the bead panel (`renderBeadPanel`,
src/views/beadPanelHtml.ts), fed a fixture bead with a realistic phase/step run (scope,
read-source, seams, interfaces, a failing-then-passing AC1 behaviour with its two verify steps, a
second behaviour under AC2, then an open `refactor`). Each row shows its kind (word + icon),
`<AC>.<behavior>` and name, duration (or "in progress" while open), source (`reported`/`observed`,
text, not colour) and outcome (`failed` shown in red, but also as the word itself).

How it was made (not a VS Code window, the same approach as `docs/demos/bw-rssg/`): bw-ajwn.2
(self-reporting `bw-phase.js`) and bw-ajwn.4 (the real `runs.jsonl` join) are not built yet, so
there is no bead with real phase/step events to point a screenshot at. [render.js](render.js)
calls the real `renderBeadPanel` (from `out/`, after `npm run compile`) with a fixture bead and a
run of `formatEvent`-encoded `bw-event` comments — the same encoding `/bead`'s and
`bw-dispatch`'s self-reports will use once bw-ajwn.2 lands — and writes a standalone page (a
fallback set of `--vscode-*` variables stands in for the real webview host's theme). Screenshotted
headless:

```
node render.js <worktree> page.html
chrome --headless=new --screenshot=timeline.png --window-size=900,1500 --allow-file-access-from-files file:///.../page.html
```

`npm run demo:capture` (the command AC2 names) is the generic dispatch-cockpit walkthrough; its
bw-demo workspace has no self-reported phase/step events either, so its own bead-detail screenshot
(step `06-awaiting-merge`) would only ever show the Timeline section's empty state, not a
populated one to judge legibility against. A run from this dispatched session also failed before
reaching that step (`03-needs-you-answer` timed out waiting for an element; every step after it
needs the same VS Code window, which errors `.monaco-workbench` not found) — this session has no
visible desktop for a real VS Code/Selenium window to render into, unrelated to this bead's code
(steps 1-2, which don't need the bead detail view, passed). Colours and fonts above are
approximate (no real VS Code theme); the content and layout are the real renderer's.
