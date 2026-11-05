# Demo: after you click, how long until you could act, and which view kept you waiting (bw-pjwd.9)

Reproduce: `npm run demo:latency` (generated 2026-11-05T01:54:40.271Z).

**The problem (epic bw-pjwd):** after clicking Merge... or Sling, the developer could not tell how long it was until they
could take their next step, nor which view was the one still catching up.

**What this run is.** A real VS Code window on a *fixture* store (no real `bd`, so the absolute times say nothing about a
real machine). The real Merge... command opens the real decision form; the real Sling command updates the real Dispatch
panel, strip, Issues list and the two sidebar trees. One view, the **Issues list**, is deliberately slowed by a fixture
delay of 1600 ms so the demo has something to find. Latency samples went to a scratch `BEADWEAVER_HOME`, not the real one.

## 1. Merge...: the decision form

Clicking Merge... opens the decision form; the clock runs from the click to the first frame showing the bead's real content.

![The decision form after Merge...](screenshots/01-merge-decision-form.png)

## 2. Sling: the views update at different times

Before the click, the Dispatch panel (left) and the Issues list (right) both show the bead as ready:

![Before the sling](screenshots/02-sling-before.png)

A moment after the click the fast views already show it started, and the slowed Issues list still shows the old state:

![Fast views updated, Issues list still waiting](screenshots/03-sling-fast-views-updated-issues-list-waiting.png)

Once the Issues list catches up every visible view shows the same state (the time the developer waited is the time of the slowest view):

![All views showing the sling](screenshots/04-sling-all-views-showing-it.png)

A recording of the Sling scene: [sling.gif](sling.gif).

## 3. How long, and who kept you waiting

`npm run metrics -- --latency` on the scratch home prints the latency section
([report/latency.txt](report/latency.txt)):

```
action latency: 8 sample(s), ms p50/p95, 5 proxy (~)
  definition: ms from the command handler being invoked; shown = first frame with the real result (perceived counts optimistic content, actual only confirmed), responsive = webview quiet 300 ms, completed = final outcome of a long-running action
  gap: ~ marks a proxy (a native tree row fetch, not a painted frame); a mark a sample never reached is left out, not counted as 0
  paired: perceived beside actual (a gap between them is optimism); completed has no budget
by class
  local-form n=3: perceived 52/246 actual 52/246 responsive 558/881 completed -/-
  bd-write~ n=5: perceived 1703/1718 actual 1703/1718 responsive -/- completed 61/61
by action
  beadweaver.launchBead~ [bd-write] n=5 (5 proxy): perceived 1703/1718 actual 1703/1718 responsive -/- completed 61/61; 5 ok, 0 failed, 0 timeout, 0 reverted, 0 abandoned; slowest issuesList
  beadweaver.mergeReviewBead [local-form] n=3: perceived 52/246 actual 52/246 responsive 558/881 completed -/-; 3 ok, 0 failed, 0 timeout, 0 reverted, 0 abandoned; slowest decision
outcomes: 8 ok, 0 failed, 0 timeout, 0 reverted, 0 abandoned
slowest view (most often): issuesList (5 of 8)
local form perceived p95 (ms) (latency samples): BREACH 245.51410000000033 (threshold <= 100)
local form actual p95 (ms) (latency samples): BREACH 245.51410000000033 (threshold <= 100)
bd write perceived p95 (ms) (latency samples): BREACH 1717.7703999999976 (threshold <= 1000)
bd write actual p95 (ms) (latency samples): BREACH 1717.7703999999976 (threshold <= 1000)
responsive after shown p95 (ms) (latency samples): BREACH 833.6281999999992 (threshold <= 300)
```

Every sample, perceived time (optimistic content counts) beside actual time (confirmed state painted), ms from the
click ([samples.json](samples.json) has them all):

| # | action | class | perceived shown | actual shown | slowest view |
| --- | --- | --- | --- | --- | --- |
| 1 | mergeReviewBead | local form | 246 | 246 | decision |
| 2 | mergeReviewBead | local form | 52 | 52 | decision |
| 3 | mergeReviewBead | local form | 48 | 48 | decision |
| 4 | launchBead | bd write | 1698 | 1698 | issuesList |
| 5 | launchBead | bd write | 1718 | 1718 | issuesList |
| 6 | launchBead | bd write | 1696 | 1696 | issuesList |
| 7 | launchBead | bd write | 1706 | 1706 | issuesList |
| 8 | launchBead | bd write | 1703 | 1703 | issuesList |

Which view kept the developer waiting, in the first Sling sample (each view's own time; the overall time is the slowest):

| view | perceived | actual |
| --- | --- | --- |
| dispatch | 65 | 65 |
| dispatchStrip | 73 | 73 |
| issuesList | 1698 | 1698 |
| activeBeads (tree row fetch, a proxy) | 73 | 73 |
| epics (tree row fetch, a proxy) | 14 | 73 |

The Merge... numbers are real measurements of the decision form in this window and honestly miss the 100 ms local-form
budget on this machine; they are part of what the breaches below report. The Sling perceived time equals its actual time
here because the slowed Issues list has no optimistic content, so the developer's wait is the slowed view's.

**The slowest view is `issuesList`** — the one the demo slowed. The budgets are fixed targets
(`scripts/metrics/thresholds.json`), so the run also produced these breaches, written to `breaches.json` (as of 2026-11-05T01:54:40.271Z):

- `latency.local_form.perceived_p95_ms`: 245.51410000000033 ms (threshold <= 100)
- `latency.local_form.actual_p95_ms`: 245.51410000000033 ms (threshold <= 100)
- `latency.bd_write.perceived_p95_ms`: 1717.7703999999976 ms (threshold <= 1000)
- `latency.bd_write.actual_p95_ms`: 1717.7703999999976 ms (threshold <= 1000)
- `latency.responsive_after_shown_p95_ms`: 833.6281999999992 ms (threshold <= 300)

## 4. The breach reaches the status bar

VS Code shows the metric alerts item for those breaches, like every other breach:

![Status bar: metric alerts](screenshots/05-status-bar-breach.png)
