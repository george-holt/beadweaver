# bw-reme.4: the sidebar strip shows the same 7-state bar

Offline-harness screenshots (same technique as [../bw-reme-5/README.md](../bw-reme-5/README.md), via
[render.js](render.js): the extension's own `deriveDispatch`/`buildStripView`, a stub `acquireVsCodeApi`, the
built `strip.js`/`strip.css`, headless Edge) of the sidebar strip against a small synthetic store (3 needs-you,
2 system working, 1 queued, 7 ready, 2 blocked, 1 needs planning; yours happens to be empty in this fixture, so
that segment takes no width):

- [narrow.png](narrow.png) (380 px window, a typical sidebar width): the same shared `StateBar` the panel's
  ledger row uses, drawn at full (non-mini) size — icon, colour and position only; no room for the count and
  word, same `stateBarLabelsFit` rule as the panel.
- [wide.png](wide.png) (1000 px window): the identical six segments, same colours, same icons, same
  left-to-right order (Needs you, System working, Queued, Ready, Blocked, Needs planning) — now with room for
  the count and word inline.

Both show the text line below the bar reading `"2/3 sessions · 3 need you · 7 ready"`: the sessions count plus
the bar's own `you` and `ready` group counts, replacing the old "n held · n eligible" wording. Sling #1 and Open
are unchanged.

```
node render.js <worktree> page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=380,700 --virtual-time-budget=4000 --screenshot=narrow.png file:///.../page.html
msedge --headless=new --allow-file-access-from-files --hide-scrollbars --window-size=1000,500 --virtual-time-budget=4000 --screenshot=wide.png file:///.../page.html
```

Colours and fonts are approximate (no real VS Code theme); layout is the real stylesheet's.
