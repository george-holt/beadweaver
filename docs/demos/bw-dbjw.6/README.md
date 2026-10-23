# Dale cut, section 3: the take (bw-dbjw.6)

`npm run demo:dale -- --section 3 --record --out docs/demos/bw-dbjw.6`, one take in the Dale workspace with its three
children approved off camera (`scripts/demo/dale/sections.js` `seedSection3`), judged against the Screen directions of
[the script](../flagship-dale/script.md) section 3 (2:10–3:25).

- `recording.mp4`: the take, 3840×2088, ~2:12. Longer than the script's 1:15: the beats run over their windows
  (sessions starting, verify, the merge queue), so it needs cutting to the narration in the edit.
- `clicks.json`: the 8 scripted clicks (`scripts/demo/shared/cursor/clicks.js` format), for the pointer overlay.
- `events.json`: two dispatched, the farewell bead's verify-fail, the README bead's verify-pass and merge.
- `section3.json`: what the scenario asserted: the epic's bar before and after the Slings, the Active Beads pane, the
  Ask form and the answer the session received, the verify log, the decision screen and its three buttons, Merge
  presses, `git log --oneline -1 main`, and the notices raised.
- `session.log`: the stand-in sessions' own log (the question raised, the answer, the commit and handoff).
- `recording-meta.json`, `window-placement.json`: the promo rig's usual by-products.

Frames (1920 wide, from the take):

| Frame | At | Shows |
|---|---|---|
| `frame-01.png` | 0:12 | 2:10: the first Sling: one running, one Ready, one Blocked on the bar and the graph; no terminal |
| `frame-02.png` | 0:41 | 2:25: the palette with "Beadweaver: Show Session" typed, not run |
| `frame-03.png` | 0:47 | 2:25: the farewell bead's question under Needs you › Answer, open in the Ask form |
| `frame-04.png` | 1:24 | 2:45: the farewell bead under Needs you › Check on it, its verify log: `farewell("Ada") returned "Bye, Ada!", expected "Goodbye, Ada!"` |
| `frame-05.png` | 1:34 | 3:05: the README bead's decision screen: Ready to merge, Customer value, "Verified … (5 of 5)", the `[review]` criterion first, Merge / Reject with reason... / Accept and defer |
| `frame-06.png` | 2:10 | 3:20: `git log --oneline -1 main`: `Show goodbye in the README (demo-farewell.3)` |

Deviations from the script, each the human's call (2026-10-23) or forced by the product:

- **2:45 shows a bead the gate catches, not one that passes.** View Verify Log is offered only on a failed bead, and a
  gate that catches something says more than one that waves everything through. The farewell bead's session commits
  a `farewell()` that says "Bye"; the gate check (`scripts/demo/dale/section3.js`, a stand-in for `pytest`) fails it.
  The README bead passes and is the one merged at 3:05. The 2:45 narration still describes a passing bead: see the
  handoff for proposed lines.
- **The failed bead waits for Dale rather than retrying** (`beadweaver.lite.verifyRetries` 0), so it can show its log.
  Section 4's bar will show one bead needing Dale, not "one Working".
- **The answered question is proved from the session log and the Ask form, not events.json**: a live ask records no
  needs-input event (only a needs-input handoff does).
- The Ask form, View Verify Log and Merge… are opened from their Active Beads rows; each row is logged as clicked and
  its command run, as section 2 does for Open Bead.
- The Bill shows zeros and "No per-call cost data available": scripted sessions record no cost (script.md's own caveat).
