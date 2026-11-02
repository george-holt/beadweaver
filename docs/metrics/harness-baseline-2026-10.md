# Harness baseline, October 2026 (bw-hnsm)

Step 0 of the execution-order sequence: what the cockpit event log says about running many
sessions at once, so the concurrency dial (bw-hjrn.17), conflict-aware batching and value
ranking are sized by a measurement rather than a guess. One-shot, not the time series of bw-enmt.

- Source: a copy of `.beads/issues.jsonl` taken 2026-11-01 (1,290 beads). Nothing read from the live store.
- Reproduce: `node scripts/metrics/harness-baseline.js <issues.jsonl>` (about 1 s on this export; the
  JSON is `harness-baseline-2026-10.json` beside this page). Definitions are in the script's header and
  pinned by `scripts/metrics/harness-baseline.test.js`.
- Window: sessions 2026-10-21 to 2026-11-01 (607 sessions, 553 launched by the dispatcher, 54 manual `/bead`;
  7 had no recorded end and nothing to close them, so they are left out). Peak 12 running at any session start.
- The `session` event kind only starts on 2026-10-21 (the other kinds go back to 2026-10-11), so earlier
  weeks have merges and no concurrency data.

## Concurrency by band

A session's band is the number of sessions running at its start (itself included). Quiet sessions
(`went-quiet`) still hold their slot and are counted.

| Band | Sessions started | Session-hours | Stall or failure | Median verify (n) | Median ready to merged (n) | Beads merged | Cost per merged bead (n with usage) | Merged per session-hour |
|---|---|---|---|---|---|---|---|---|
| 1-4 | 277 | 301.1 | 25% | 67.6 s (262) | 0.25 h (464) | 156 | $5.49 (64) | 0.52 |
| 5-8 | 306 | 664.6 | 30% | 88.0 s (94) | 0.14 h (95) | 132 | $2.56 (42) | 0.20 |
| 9-12 | 24 | 27.0 | 29% | 70.4 s (3) | 0.04 h (4) | 8 | $2.52 (5) | 0.30 |
| 13+ | 0 | 0 | - | - | - | 0 | - | - |

**Where throughput per session bends.** Merged beads per session-hour falls from 0.52 at 1-4 to 0.20
at 5-8 (a 62% drop) and does not recover at 9-12 (0.30, from 24 sessions and 8 merges, too few to
read). So the bend is visible at the 4-to-5 boundary, but I would not size `maxSessions` from it yet:
the drop is mostly session length, not fewer merges. The mean session is 1.09 h at 1-4, 2.17 h at 5-8
and 1.12 h at 9-12; sessions started at 5-8 stay open twice as long. Stall or failure moves only
25% to 30%, and median verify time 68 s to 88 s, so the machine is not visibly choking at 8. Nothing
was ever run at 13+, so the log has no evidence either way above 12.

## Conflicts per merge, per week

| ISO week | Conflicts | Beads merged | Conflicts per merge |
|---|---|---|---|
| 2026-W40 | 0 | 1 | 0 |
| 2026-W41 | 0 | 24 | 0 |
| 2026-W42 | 0 | 199 | 0 |
| 2026-W43 | 7 | 232 | 0.03 |
| 2026-W44 | 24 | 143 | 0.17 |

Conflict events (kind `conflict`, `src/dispatch/events.ts`) first appear in W43, so W40-W42's zero may
be "not recorded" rather than "none"; the log cannot say which. W44 is partial (to
2026-11-01). The rate rises from 0.03 to 0.17 per merge as the week gets busier.

Files that conflict most (31 events in all): `docs/design/dispatch-views.md` 4, `src/extension.ts` 4,
`src/dispatch/model/dispatch.ts` 3, `src/views/decisionHtml.ts` 3, then `package.json`,
`src/test/suite/views/beadContext.test.ts`, `dependencyLayout.test.ts`, `dispatchTreeModel.test.ts`,
`src/views/actionCatalogue.ts` and `src/views/decisionPanel.ts` at 2 each. Shared spec pages,
the extension entry point and the dispatch model are the hot spots; that is the input for conflict-aware batching.

## Conflicts by bead-pair class (bw-yjdk.6)

Which beads conflicted with each other, so the fix for running several epics at once is chosen by
data. Reproduce: `node scripts/metrics/conflict-classes.js <issues.jsonl>` (run from a checkout that
holds the merged commits; set `BW_VERBOSE=1` for the per-conflict list, `--out f.json` for the rows;
pinned by `scripts/metrics/conflict-classes.test.js`). Source: a fresh `bd export --all` taken
2026-11-02, so it holds 37 conflict events, 2026-10-19 to 2026-11-02, more than the 31 counted above
(that export stopped 2026-11-01).

Method: for each `conflict` event, the partner is the bead that merged most recently before the
event and whose `merged_commit` diff touches one of the conflicting files; the pair is then classed by
parent and `pool:plan-*` label.

| Class | Conflict events | Share |
|---|---|---|
| Same epic, pooled | 3 | 8% |
| Same epic, unpooled | 9 | 24% |
| Across epics | 14 | 38% |
| No epic (either bead has no parent) | 11 | 30% |
| Unattributable | 0 | 0% |

**Across epics dominates, and with no-epic it is 25 of 37 (68%): two beads with no planned relationship
collided on a file.** That points to raising bw-mafk (queued beads that share hot files with running
work wait their turn) from P4, with bw-yjdk.7/.5 as its first pieces. Same-epic unpooled is the next
class at 9 (24%), so `/plan-epic`'s overlap step still misses about a quarter; it is worth fixing but
second. The 3 pooled conflicts are all inside bw-tzap (bw-tzap.2 vs .1, .4 vs .3, .5 vs .4, all 2026-10-30),
too few to call a pool enforcement bug but worth one look at why pooled children still ran concurrently.

What the method cannot see:

- **Attribution is a guess.** The most recent toucher of the file is not necessarily the bead the rebase
  actually collided with (two earlier merges can both touch it). Zero events were unattributable and zero
  merged commits were unreadable, which says only that every conflicting file had some earlier toucher, not
  that every partner is right. Hot files (`src/extension.ts`, shared spec pages) make wrong partners likely.
- **"No epic" mixes two things:** a standalone bead on either side, and a bead whose parent link is not a
  direct `parent-child` dependency. Neither is split further here.
- **Merge time** is the `state merged` event, else `closed_at`; a bead merged without either is left out of the
  candidates.

## Cost per merged bead, per week

`dispatch_usage.total_cost_usd`, averaged over merged beads that carry it. `*` marks the week of the
2026-10-20 `maxSessions` change (30 to 8; W43 runs Monday 10-19 to Sunday 10-25, so the change falls inside it
and the week mixes both settings).

| ISO week | Beads merged | With usage | Cost per merged bead |
|---|---|---|---|
| 2026-W40 | 1 | 0 | - |
| 2026-W41 | 24 | 0 | - |
| 2026-W42 | 199 | 137 | $5.35 |
| 2026-W43 * | 232 | 152 | $4.94 |
| 2026-W44 | 143 | 29 | $3.89 |

The mean falls about 27% from W42 to W44, but W44 has usage on only 29 of 143 merged beads, so
treat W44 as provisional. There is no clean before/after at the change: no week is wholly on one setting.

## Human touches per landed bead, per week

Every `verb` event plus every `decision-pick`, over beads merged that week.

| ISO week | Touches | Beads landed | Touches per landed bead |
|---|---|---|---|
| 2026-W40 | 0 | 1 | 0 |
| 2026-W41 | 7 | 24 | 0.29 |
| 2026-W42 | 551 | 199 | 2.77 |
| 2026-W43 | 309 | 232 | 1.33 |
| 2026-W44 | 328 | 143 | 2.29 |

By kind (all weeks): `merge-review` 512, `take-over` 145, `hand-back` 118, `show-session` 87, `answer` 76,
`merge` 75, `talk` 46, `connect` 38, `relaunch` 32, `set-aside` 30, `reject` 12, then 7 or fewer each,
`decision-pick` 3. `merge-review` is more than half of all touches, so the per-week figure is driven by that one verb
(which I take to be a reviewer looking, not the human having to intervene; the log does not say).

## What the log cannot tell

- **Machine CPU, RAM and disk.** Not recorded in the event log, so a bend caused by the machine
  cannot be told from one caused by the work. (`scripts/metrics/host.js` samples the host separately; nothing joins
  it to these bands.)
- **Sessions not launched by the cockpit.** A `/bead` run in a plain terminal, or any other Claude Code session, leaves no
  `session` event. 54 manual sessions are visible because the kit writes their edges; others are not, so the running
  count is a floor.
- **Who acted.** Events carry no actor. Every `verb` is counted as a human touch, which is true of cockpit verbs
  but cannot separate one human from several, nor reviewing from intervening.
- **Reopens and rework after merge.** `bd` exposes no reopen history; conflicts and stalls are the only rework signal here.
- **Cost for 45% of merged beads.** 318 of the 574 beads merged in W42-W44 (137 + 152 + 29) carry usage; none
  before W42 do. Why the rest lack it is not in the log; this report does not assume.

## Three caveats that limit it most

1. **Confounded by time.** Concurrency, `maxSessions` (30 to 8 on 2026-10-20), the bead mix and the
   tooling all changed together over 12 days. A band is a stand-in for "which days", so a per-band difference is not
   a causal effect of concurrency.
2. **Session-hours include idle time.** A session blocked on a human, a verify or a rate limit holds a slot and
   counts as running, so the throughput-per-session figure reflects waiting as much as work. The 5-8 band's doubled
   session length is the sign; splitting active from parked time (`scripts/metrics/flow.js`, bw-sheg) is the
   obvious follow-up.
3. **Thin tails.** 9-12 rests on 24 sessions and 8 merges, 13+ on none, and the first week of
   conflict and usage data is partial. The band most worth knowing (above 8) is the one with the least data,
   so the first dial experiment has to run there to produce any.
