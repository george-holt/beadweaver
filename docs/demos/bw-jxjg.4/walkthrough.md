# Scheduled check: three beads land, one check covers them all (bw-jxjg.4)

A seeded walkthrough on a throwaway git repo (never bw-demo, a real repo or the live bead store). It drives the same
`FullPass` the extension runs (`src/dispatch/fullPass.ts`). **No run here starts on a timer**: each is started or
restarted by a bead landing on `main`.

## What happened

1. Last green check: 6892fdc (before any of the three beads).
2. bw-one LANDS on main (ca7e664).
3. Run 1 STARTS on bw-one (ca7e664), covering 1 bead(s) since the last green check (6892fdc).
4. bw-two LANDS on main (dda0c73).
5. Run 1 STOPPED: another bead landed while it covered fewer than 5 beads. Its processes are killed, nothing is filed, the run log shows it as stopped.
6. Tick after bw-two landed: stopping.
7. Run 2 STARTS on bw-two (dda0c73), covering 2 bead(s) since the last green check (6892fdc).
8. bw-three LANDS on main (ae2332a).
9. Run 2 STOPPED: another bead landed while it covered fewer than 5 beads. Its processes are killed, nothing is filed, the run log shows it as stopped.
10. Tick after bw-three landed: stopping.
11. Run 3 STARTS on bw-three (ae2332a), covering 3 bead(s) since the last green check (6892fdc).
12. Run 3 FINISHES on bw-three: FAILED "the feature file must be sound".
13. ONE report for the whole group: "the feature file must be sound" is failing, covering bw-one, bw-two, bw-three (6892fdc..ae2332a). The bisect over those merges names **bw-two** (commit dda0c73) as the bead that broke it.

## Result

| | |
|---|---|
| Beads that landed | bw-one, bw-two, bw-three |
| Runs started | 3 (2 stopped for a landing bead, 1 finished) |
| Runs started by a timer | 0 |
| Reports | 1, covering all 3 beads |
| Bead that broke the test | bw-two |

## Run log

`runs.jsonl` beside this file has 3 lines: stopped, stopped, failed. A stopped line has zero passed and zero failed.

Regenerate with `npm run demo:scheduled-check`.
