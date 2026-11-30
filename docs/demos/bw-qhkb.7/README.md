# bw-qhkb.7: what a film revision handoff costs, before and after

The user running several beads at once could not keep the machine free while agents iterate: every
handoff opened a VS Code test window and re-ran tests the change cannot affect (bw-qhkb.5 changed that).

## The capture

`npm run demo:capture-bw-qhkb-7` ([walkthrough.md](walkthrough.md)): a film-only handoff.

- The real selector and plan are run over a film note and a docs page: no integration command is planned, so no VS Code
  test window can open. The step asserts it.
- [01-before.png](screenshots/01-before.png): the shape of a handoff check before (unit, `integration (host)`, `integration (tooling)`),
  reconstructed from a real 2026-11-29 check in the run log.
- [02-after.png](screenshots/02-after.png): one `Verify` row, labelled `unit`, finished in 49s.

The Verify run-log lines in the capture are written by the demo (the file the real runners write); the row durations are
taken from that real 2026-11-29 check, not measured live.

## The table

Generated from the run log by `node scripts/demo/handoff-cost-table.js test-results/runs-2026-11-22.jsonl test-results/runs.jsonl --write docs/demos/bw-qhkb.7/README.md`.
"After" starts at the commit that landed bw-qhkb.5 (2026-11-30 04:23 UTC); the log held under a day of runs after it when this was generated, so the
column shows only what was seen and gains per-week figures when the script is rerun on a later log.

<!-- table:start -->
| Measure | Before: 2026-11-22 to 2026-11-29 | After: 2026-11-30 04:23 UTC to the newest line |
| --- | --- | --- |
| Handoff checks | 122 | 2 in 0.01 d, too short to scale to a week |
| Handoff check time, total | 104.0 min | 1.0 min |
| Handoff check time, per check | 0.9 min | 0.5 min |
| Background run time (shadow, interval, post-merge and the rest) | 17.4 h in 132 runs | 0.0 h in 0 runs |
<!-- table:end -->
