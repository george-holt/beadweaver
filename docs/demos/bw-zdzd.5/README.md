# Explainer film, sections 4, 5 and 7: the take (bw-zdzd.5)

`npm run demo:explainer -- --section 4,5,7 --record --out docs/demos/bw-zdzd.5` (scripts/demo/explainer/run.js →
sections457.js → src/test/demo/explainerSections457.demo.ts), recorded 2026-10-27 on the 4K screen at 3840x2088, 30 fps.
Judge it against [docs/demos/explainer/script.md](../explainer/script.md), sections 4 (3:25–4:30), 5 (4:30–5:25) and
7 (6:15–6:45).

| File | What it is |
|---|---|
| recording.mp4 | the take, about 150 s: section 4 from 0 s, section 5 from 65 s, section 7 from 120 s |
| beats.json | where each beat starts in the take: `sling` 0 s, `pilot` 20 s, `ask` 40 s, `verify` 65 s, `decide` 85 s, `close` 120 s |
| clicks.json | the eight scripted clicks for the film's pointer (Sling twice, Talk, the answer typed, the README bead's row for its log, Merge…, Merge, Open Dispatch) |
| sections457.json | what the scenario read off the screen and from bd: the bar at each beat, the question, the verify metadata, the decision screen, `merged_commit` |
| events.json, session.log | the cockpit's events and the stand-in sessions' log, for checking a beat |
| frame-01..06.png | stills at 15, 52, 75, 95, 110 and 135 s (half size) |

## Frames against the Screen directions

1. **frame-01 (15 s), 3:25:** after two Slings from the palette, no terminal open; the bar reads 2 System working,
   1 Blocked, and Active Beads › Working (2) holds both beads.
2. **frame-02 (52 s), 4:05:** the farewell bead under Waiting on you › Answer as a question, "1 need you" on the
   status bar; Talk has brought its session forward and the question waits for a number.
3. **frame-03 (75 s), 4:30:** after the answer the farewell bead is back under Working; the README bead is Ready to
   merge and its verify log is open (`[exit 0, …]`).
4. **frame-04 (95 s), 4:50:** Merge… opens the decision screen: Customer value, the `[review]` demo line, Checks
   "Verified: handoff, evidence, rebase, rerun, integrity (5 of 5)", the Bill (Cost $1.37, 459,570 tokens) and the
   `[review]` criterion first under Acceptance criteria.
5. **frame-05 (110 s), 5:10:** after Merge, "queued for merge", the README bead lands under Active Beads › Done (4h);
   0 need you, Tidy up (0).
6. **frame-06 (135 s), 6:15:** back on the Dispatch panel: 1 System working, 1 Blocked, "1 done" on the epic's row in
   the graph, the merged bead under Done.

## Deviations from the script

- **Talk, not the Ask form (4:05).** Since bw-eptd.7 a Lite session asks in its own terminal; the Ask form and
  Answer via form are Gas City only. The human chose to film today's path (2026-10-27): the stand-in asks with its
  Claude Code session file saying `waiting` (scripts/demo/terminal-ask.js), Talk brings it forward, a number is typed.
- **The verify log is opened through its command (4:30).** View Verify Log is offered only on a failed bead today, so
  the take opens the passing bead's recorded log with `beadweaver.viewVerifyLog` as a stand-in for a row pick
  (bw-ruag offers it on Ready to merge).
- **"The bar moves it to Merged" is Active Beads › Done.** The state bar has no Done segment (the human's call,
  2026-10-27: Done stays off the bar, bw-trkk dropped).
- **Section 7 shows one Done, one Working, one Blocked**, not Ready: .2 waits on .1, which is still Working.
- **Section 4's PILOT slide** is one 20 s hold on the Dispatch panel (frame-01 holds until 40 s).
- **Done's row is clipped** in frames 05–06: the Active Beads pane is short at this window size, so "Done (4h)" shows
  but its child row sits under All Issues; the edit can crop or the next take can collapse All Issues.
- The status bar's **"metric alerts"**, when present, come from the capture machine, not from the workspace.
