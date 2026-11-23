# Demo: sling 300 beads and keep working (bw-szyr.6)

Customer value: a user who slings a whole plan, 10 or 500 beads, keeps using VS Code. Today slinging 11 beads (bw-jmuy, 2026-11-21) froze the cockpit for 264 s, 101 s and 112 s in a row, and each launch took about a minute, so nobody can queue more than a handful of beads without losing the editor.

Reproduce: `npm run demo:enqueue-large` (generated 2026-11-22).

## Before and after

| | Before (11 beads slung, bw-jmuy) | After (300 beads slung, this run) |
|---|---|---|
| Cockpit freezes | 264 s, 101 s and 112 s in a row | longest stall: 123278.98 ms (largest event-loop delay in the run) |
| Time for the sling to return | not measured; the cockpit was frozen for minutes | 92611 ms |
| Time per session launch | 66 s per launch | 15 s between starts on average; 3 sessions at the busiest |

The largest event-loop delay passed 1 s: this run does not meet the bar.

## What this run measured

- **Seed:** 15 epics, 300 task beads, each epic a short ladder (a task waits on the one five before it), in an isolated copy of bw-demo.
- **Sling:** Sling epic on each of the 15 epics, each confirmed in its preview. The slowest sling returned in **92611 ms** (6074, 10769, 9437, 10934, 15312, 30445, 10956, 10252, 10536, 15909, 12567, 17737, 15784, 92611, 14741 ms per epic; 428342 ms from the first Sling epic to the last return, including opening each preview). 285 beads showed as queued at the first sample.
- **Event-loop delay** (the extension host's own, sampled every 5 s over 240 s after the sling, 17 samples): p50 198.31 ms, p99 685.77 ms, **max 123278.98 ms**. The harness captures a frame twice a second over DevTools inside the same host, so this is an upper bound on what an idle window would see.
- **Sessions:** 15 started within 240 s, at most 3 at once, the rest waiting for headroom (session cap 6, then the admission budget, bw-szyr.2). Each scripted session lasts 25 s.

## Evidence in this folder

- `recording.mp4` (+ `recording.srt`): the sidebar, the Dispatch panel and the sling, from the click to the end of the watch.
- `screenshots/`: 01-before-the-sling.png, 02-first-epic-sling-returned.png, 02-sling-returned.png, 03-working-fold-rows-and-next-starters.png, 04-dispatch-panel-queue.png, 05-sessions-starting-midway.png, 06-end-of-the-watch.png.
- `metrics.json`: the figures above and the 5-second timeline (event-loop delay, beads queued, running and done).

## What to judge ([review], criterion 1)

Can the user sling 300 beads and keep using the cockpit? Yes if the recording shows the sling returning within 2 s, the sidebar updating while sessions start one at a time, and the largest event-loop delay during the run under 300 ms. No if any screen stays blank for seconds, or the delay passes 1 s.
