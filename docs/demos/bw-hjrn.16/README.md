# bw-hjrn.16: capacity meters in the sidebar

The sidebar's Dispatch strip now shows the same Window and Week meters as the Dispatch panel's ledger row.
The status bar item no longer carries the percentages. Both captures were taken with the Dispatch panel
closed, so everything shown is what a user sees from the sidebar alone.

Regenerate with `npm run demo:strip-capacity` (scripts/demo/run-strip-capacity-demo.js, two isolated
extest runs fed through `BW_DEMO_CAPACITY`).

| | Sidebar | Whole window |
|---|---|---|
| **A reading** (docs/demos/capacity-overrides/dale-ending.json: window 60% with 100 min left, week 41% with 3 days left) | [reading/02-sidebar.png](reading/02-sidebar.png) | [reading/01-sidebar.png](reading/01-sidebar.png) |
| **No reading** ([no-reading.json](no-reading.json): window and week null) | [no-reading/02-sidebar.png](no-reading/02-sidebar.png) | [no-reading/01-sidebar.png](no-reading/01-sidebar.png) |

- **A reading:** the strip shows the label, the time left, "60% used" / "41% used" above the used mark, and
  the projected-by-reset segment with "90% at reset" / "72% at reset".
- **No reading:** each meter says "No reading" over an empty track. No zero bar is drawn.
- **The status bar** (bottom left, [reading/status-bar.txt](reading/status-bar.txt)) reads `0 need you`, with
  no Window or Week. With the reading, its warning background is still on: 90% is projected at reset while 3
  beads are ready, so about 10% of the window would go unused. The tooltip keeps the Window and Week figures.

**For review (AC6):** are the strip's meters noticeable without opening the panel?
