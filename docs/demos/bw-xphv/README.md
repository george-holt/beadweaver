# A red background run now means a new break (bw-xphv)

Closing demo for the epic bw-jxjg, "Background runs you can trust: green on main, and a red one means something new broke".

The problem it answers: a user who delegates a bead and sees a red background run could not tell whether that bead broke something, because every shadow and interval run had been red for days.

Times are local (Pacific, UTC-8). The run log stores UTC, and "days" in the Before table are UTC days, because that is how the log and `scripts/shadow-report.js` cut them.

## Before: 2026-11-22 to 2026-11-26

Counted from `test-results/runs-2026-11-22.jsonl` and `test-results/runs.jsonl` (the shared run log, rotated on 2026-11-22).

| Run | Runs | Red | Method |
|---|---|---|---|
| Shadow integration | 29 | 29 | `node scripts/shadow-report.js` below: 26 in `runs.jsonl` (5 bead-caused, 21 recurring) and 3 in `runs-2026-11-22.jsonl` (0 bead-caused, 3 recurring); every counted run failed |
| Interval integration | 6 | 6 | `source: "interval"`, `tier: "integration"`, `failed` of 1 or more |
| Interval script | 22 | 22 | `source: "interval"`, `tier: "script"`, `failed` of 1 or more; none with `failed: 0` |

The bead text gave 22 of 22, 6 of 6 and 14 of 14. Only the interval integration count (6 of 6) matches. The log has grown since the bead was written, and the shadow and script counts above are the recount.

Report for `runs.jsonl`, 2026-11-22 to 2026-11-27 (UTC), from `node scripts/shadow-report.js --runs test-results/runs.jsonl --since 2026-11-22T00:00:00Z --until 2026-11-27T00:00:00Z`:

| Tier | Shadow runs | Beads | Bead-caused failures | Recurring | Setup failed |
|---|---|---|---|---|---|
| integration | 26 | 26 | 5 (bw-szyr.4, bw-hqzk, bw-stxq.2, bw-frkj, bw-qvsa) | 21 | 0 |
| e2e | 35 | 35 | 2 (bw-kjyw, bw-abkd) | 0 | 0 |

Same command on `runs-2026-11-22.jsonl`:

| Tier | Shadow runs | Beads | Bead-caused failures | Recurring | Setup failed |
|---|---|---|---|---|---|
| integration | 3 | 3 | 0 | 3 | 0 |
| e2e | 11 | 11 | 1 (bw-gnaj) | 0 | 0 |

"Recurring" means every failing test also failed on main, so the bead did not cause it. Most of those red runs were red on main already.

## After: the latest runs, on main at b0da0ad0

b0da0ad0 is on `origin/main`, after the fixes for the open red-main beads (bw-fphq, bw-cmhz, bw-qjsx, bw-anee, bw-bjrp).

| Run | Result | Commit | Time |
|---|---|---|---|
| Interval script | 1013 passed, 0 failed, 22 skipped | `b0da0ad0` | 2026-11-30 1:24 am |
| Interval integration | 630 passed, 0 failed | `b0da0ad0` | 2026-11-30 1:32 am |
Both runs have `source: "interval"` and an empty `failingTests` list in `test-results/runs.jsonl`.

Shadow runs are not part of the "after": they were cancelled, so the shadow counts above are only the "before" figure from the epic's problem statement.

## What a user can now tell

- Both interval tiers were red on every run before; the latest of each has no failing test.
- A red interval run now points at something that broke after b0da0ad0, not at failures main already had.
- bw-bjrp (a Windows file-lock flake in `demo-workspace.test.js`) was fixed by a longer retry. One green run does not prove a flake is gone, so a later red there would be a recurrence, not a new break.
