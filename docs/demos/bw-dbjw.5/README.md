# Dale cut, sections 0 and 2: the take (bw-dbjw.5)

`npm run demo:dale -- --section 0,2 --record --out docs/demos/bw-dbjw.5`, one take in the seeded Dale workspace
(`scripts/demo/dale/seed.js`), judged against the Screen directions of
[the script](../flagship-dale/script.md) sections 0 (0:00–0:20) and 2 (1:15–2:10).

- `recording.mp4`: the take, 3840×2088, ~75s: section 0's 20s, then section 2's four beats held for
  their windows (13s, 10s, 14s, 18s), so it lines up with the narration before editing.
- `clicks.json`: the 10 scripted clicks (`scripts/demo/shared/cursor/clicks.js` format), for the pointer overlay.
- `sections02.json`: what the scenario asserted on screen: the Customer value line, the warning, "Drafts (3)"
  and its rows, the `[review]` criterion, the epic's state bar before and after, and `bd ready`.
- `events.json`, `recording-meta.json`, `window-placement.json`: the promo rig's usual by-products.

Frames (1920 wide, from the take):

| Frame | At | Shows |
|---|---|---|
| `frame-01.png` | 0:10 | Section 0: the sidebar (Views, the Dispatch strip "3 Needs planning", Active Beads, All Issues), nothing running |
| `frame-02.png` | 0:30 | 1:15: the epic opened, its description opening "Customer value:" |
| `frame-03.png` | 0:39 | 1:28: "Not slung: No eligible bead to sling", bottom right |
| `frame-04.png` | 0:51 | 1:38: the `[review]` draft opened on its criteria (the Drafts tab beside it) |
| `frame-05.png` | 1:13 | 2:10: the Dispatch panel, the epic's bar and the panel's bar both "2 Ready · 1 Blocked" |

Deviations from the script, each the human's call or forced by the product:

- The epic is approved off camera before the take: it is a draft too, and the Drafts page would read "Drafts (4)".
- After Approve the bar shows 2 Ready and 1 Blocked, not all Ready: `demo-farewell.2` waits on `.1`, so the section 3
  Sling twice launches two beads, one of them the `[review]` bead its decision screen merges (seed.js changed).
- Open Bead is on a bead's right-click menu, not the palette; the epic's row and the draft's row are logged as clicked
  and `beadweaver.openBead` is run for them.
- The status bar's "2 metric alerts (1d old)" is left over from the capture machine, not part of the Dale setup.
