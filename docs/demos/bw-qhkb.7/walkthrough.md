# bw-qhkb.7: a film revision handoff

Captured by `npm run demo:capture-bw-qhkb-7` in a downloaded VS Code against a fresh bw-demo.

## 1. What the check plans for a film-only change

Selector over `video/film-revision-notes.md` and a docs page: **no integration tests selected: no changed file reaches them (skipped host 59, integration 63, tooling 87, kit 61)**. Nothing but the unit tests (`npm test`, which runs under plain node) is left to run, so no VS Code test window opens.

## 2. Before: three Verify rows, one of them a VS Code test run

Reconstructed from the shape of a real 2026-11-29 handoff check in the run log (durations from it): unit, then `integration (host)` (a downloaded VS Code starts for it), then `integration (tooling)`.

![Before: three Verify rows, one of them a VS Code test run](screenshots/01-before.png)

## 3. After: a single unit Verify row

The film-only handoff leaves one row, `Verify · demo-film`, labelled `unit` and finished in 49s. No `integration (host)` row, so no VS Code test window opened.

![After: a single unit Verify row](screenshots/02-after.png)
