# Baseline: Beadweaver's share of spend, and the project's waste share (2026-11-26, bw-stxq.7)

What the two alerts in `scripts/metrics/thresholds.json` (`beadweaver.overhead_share`, `efficiency.waste_share`) were set against.

Reproduce: `npm run metrics -- --efficiency <repo> --all` (read-only on the repo; it also writes the spend-window snapshot under `BEADWEAVER_HOME`).
The run below was made on the Beadweaver repo on 2026-11-26, with `BEADWEAVER_HOME` pointed at an empty directory so every transcript on disk was read afresh.

## Beadweaver's share of spend (`beadweaver.overhead_share`, percent)

Overhead is the session's cost times the first API call's share of the session's tokens (hook output such as `bd prime`, CLAUDE.md, the `/bead` brief). It undercounts: the first call is re-read on every later turn. Close-out agents and `/explain-cost` count only the cost `claude -p` reported; none had been recorded when this was measured (`src/closeout/agentRunner.ts` records them from bw-stxq.7 on), so this baseline is overhead alone.

| ISO week | share of session spend | overhead | sessions | first call, median / p90 (tokens) |
| --- | --- | --- | --- | --- |
| 2026-W45 | 1.2% of $253.14 | $3.06 | 184 | 52,852 / 59,105 |
| 2026-W46 | 1.4% of $22.90 | $0.32 | 16 | 59,653 / 59,701 |
| 2026-W47 | 0.8% of $43.15 | $0.32 | 7 | 60,985 / 61,303 |
| 2026-W48 | 2.8% of $6.85 | $0.19 | 1 | 64,028 / 64,028 |

Weeks before W45 have no first-call data: those transcripts predate the spend-window snapshot. The first call is growing (53k to 64k tokens in four weeks), which is the creep this alert is for.

Threshold: **max 5%**, about twice the highest week (2.8%, n=1) and four times the only week with a real sample (1.2%, n=184).

## Waste share (`efficiency.waste_share`, percent)

Spend on sessions whose work never landed over all work spend, per ISO week (`scripts/metrics/efficiency.js`).

| ISO week | waste share | sessions |
| --- | --- | --- |
| 2026-W42 | 17% of $773.01 | 146 |
| 2026-W43 | 3% of $731.75 | 149 |
| 2026-W44 | 1% of $120.15 | 32 |
| 2026-W45 | 24% of $251.26 | 182 |
| 2026-W46 | 8% of $35.07 | 30 |
| 2026-W47 | 12% of $90.26 | 33 |
| 2026-W48 | 0% of $29.36 | 12 |

Across W42 to W48 that is about 11% of $2,030. W40 and W41 have no spend data.

Threshold: **max 30%**, above the worst week measured (24%, W45, n=182) so ordinary weeks stay quiet, and about three times the all-weeks figure, so a week where more than a quarter of spend is wasted breaches.
