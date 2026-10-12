# bw-reme.3: one 7-state bar replaces the ledger chips

Offline-harness screenshots (same technique as [../bw-rssg/README.md](../bw-rssg/README.md), via
[render.js](render.js), a stub `acquireVsCodeApi` and headless Edge), of the Dispatch panel's new ledger row
(`StateBar`, `webview/dispatch/stateBar.tsx`) against a small synthetic store (2 needs-you, 2 system working,
1 queued, 1 blocked, 6 needs planning; yours and ready happen to be empty in this fixture, so those two
segments take no width, as the model intends):

- [wide.png](wide.png) (1400 px window): every visible segment shows its icon, count and word inline — the bar
  has room.
- [narrow.png](narrow.png) (460 px window): the same five segments, same colours, same icons, same left-to-right
  order — only the count and word move to mouseover; nothing is removed or reordered, so the state is still
  readable by icon and position alone.

```
node render.js <worktree> page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=1400,900 --virtual-time-budget=4000 --screenshot=wide.png file:///.../page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=460,700 --virtual-time-budget=4000 --screenshot=narrow.png file:///.../page.html
```

Colours and fonts are approximate (no real VS Code theme); layout is the real stylesheet's.
