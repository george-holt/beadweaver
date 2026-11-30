# Test placement: decision memo (bw-fgxs)

Written 2026-10-20 for the question in `brief.md` section 1 (the brief is untracked;
read it from the main checkout). Bottom line first, then options, estimates, recommendation,
experiments, follow-up beads, and what to revisit.

**Bottom line.** Test runs are a small share of the token budget: about **3-7%** of session tokens
(measured below). Counting the diagnosis of failures outside the test turns adds about 4 points
of price-weighted tokens (Experiment 1). Moving tiers out of sessions (B) saves at most **~1.5-2%** of weekly tokens, and that
number shrinks with every bead the queue sends back. Fixing or quarantining the recurring failures
(A) is cheaper, comes first on any path, and saves about as much as B: **~1.0-1.8%**, measured by
Experiment 1 (bw-apqt), with a diagnosis multiplier of 3.6× for recurring failures. Machine time (C) saves no tokens by itself. It is worth doing as
an off-hours nightly backstop that lets tiers leave sessions safely, not as a gate on merges.

**Recommendation:** first A (quarantine now, then fix), then C as a nightly full run on main with
a one-week shadow measurement, then B, limited to tiers selected by changed paths, and only if
the shadow week shows bounces are rare. Batching (mergeBatch) waits until queue latency needs it.

## Sources used in this memo

Every number below cites one of these sources:

| Tag | Source | Window |
|---|---|---|
| **[T]** | Token script `scripts/testtokens.js` (this folder; run with no arguments). Weaknesses are listed at the end of this section. It finds every test command in Claude transcripts under `~/.claude/projects/[Cc]--Users-Georg-source-beadweaver*`, dedupes usage by message id, and sums tokens per "test episode": the turn that runs the test plus the turns that only rerun it or read its output. | 2026-10-15..20, 6 days, 338 transcripts, 28,458 assistant turns |
| **[R]** | `catch.js` and `testtime.js` from brief section 7, rerun on `test-results/runs.jsonl` (1,306 runs), plus `scripts/p2.js` for runs since 10-19. | 10-15T16:42Z..10-20T21:45Z |
| **[D]** | `scripts/disk.js`: walks `%TEMP%\bw-*`; drive C free space from `Get-PSDrive C`. | snapshot 2026-10-20 |
| **[P]** | `scripts/paths.js` on `git log main --since=2026-10-13 --name-only`: one commit per bead under squash-merge. | 217 commits, ~7.5 days |
| **[B]** | brief.md tables (section numbers given). | |
| **[C]** | Code: `src/dispatch/mergeQueue.ts:3,244-247,348` (serial queue, one bead at a time, runs `verifyCommands`); `.vscode/settings.json:2-5` (verifyCommands = compile + unit); `src/dispatch/mergeBatch.ts:15-19` (not wired; reachable only via `bw land --batch`, `src/cli/bw.ts:17,62`); `src/dispatch/verifyWorkspace.ts:481` (verify checkout `bw-verify-*`), `:74-90` (stale checkouts swept after one day). | |
| **[E1]** | Experiment 1 (bw-apqt): the same script, run as `node scripts/testtokens.js <repo>/test-results/runs.jsonl`. See "Experiment 1 result" below. | 2026-10-15..21, 7 days, 405 transcripts, 32,549 assistant turns; 1,617 runs |
| **[A]** | Assumption, stated where it is used. | |

### Weekly baseline [T]

Weekly figures are the 6-day totals × 7/6:

| | output | uncached input (input + cache creation) | cache read |
|---|---|---|---|
| All assistant turns | 24.8 M | 96.8 M | 6,826 M |
| Test episodes, all tiers | 0.82 M (3.3%) | 3.4 M (3.5%) | 463 M (6.8%) |
| -- unit | 338 k | 1,483 k | 259 M |
| -- script | 149 k | 526 k | 73 M |
| -- kit | 144 k | 420 k | 60 M |
| -- e2e | 114 k | 609 k | 42 M |
| -- integration | 75 k | 367 k | 28 M |
| -- failing episodes only (all tiers) | 217 k | 520 k | 68 M |

On a price-weighted basis, tests are **~6%** of token cost [A: Opus price ratios output ≈ 5×
input, cache creation ≈ 1.25×, cache read ≈ 0.1×. Weighted: tests 54 M of 923 M input-equivalent].

What happened after a failing run [T]: 155 failures led to 89 fixes (an Edit/Write before the next
run), 29 pure retries (19%; integration 12 of 19), and 37 with no later run of that tier in the
session.

**Weakness of [T].** An episode ends at the first turn that is not test-related, so diagnosis
that reads source code after a failure falls outside it. The cost of a *false* failure is
therefore undercounted. Experiment 1 [E1] measures it: counting diagnosis multiplies a failing
episode's cost by 3.6× for recurring failures and 4.2× overall. In the other direction,
reads of test files that were really code reading are counted inside episodes.

Per bead [A: all session tokens ÷ ~220 beads closed in the window, from [B] 4.6 throughput]:
~100 k output, ~380 k uncached input, ~27 M cache read. This average includes planning and
research sessions, so it overstates a typical small bead.

## Options

- **A. Test quality.** Quarantine, then fix, the failures that are red for reasons unrelated to
  the bead under test. The current list [R, bd show]:
  - kit: test-bd-merge.js fails in all 23 kit runs since 10-19 (bw-majd open; bw-gduy deferred).
  - integration: verifyFinishedSession chain, 6 of 7 runs since 10-19 (bw-ggse open; bw-fzbt is
    closed, but the test still fails); "Uncaught error outside test suite" (bw-afmf).
  - e2e: "extest setup-and-run exited 1" in demo:working-card, demo:pending-actions and
    demo:capture, 10 of 19 runs (no bead found); demo:verify-graph (bw-mbhu, bw-cpbw).
  - unit: pickBead (bw-kqwm); panelLifecycle Dispatch panel, 7 failures; "bw cli verify AC1" and
    beadFieldDocs (bw-afmf).
  - script: webview CSS lint, 9 of 16 runs (bw-ypkh.4).
  - Plus bw-jbnb.6: a failure that also occurs on main does not block a bead.
- **B. Placement.** Move kit, integration and e2e from sessions to the merge queue. There are
  three steps, in increasing cost: (B1) add the tiers to `verifyCommands`, a configuration change
  [C]; (B2) run a tier only when the bead's changed paths touch its area; (B3) wire mergeBatch.
  Sessions keep unit and script tests, and keep narrowed runs (`BW_TEST_GREP`, single kit file)
  of whatever tier they are actively editing.
- **C. Machine time.** Run heavy work off-hours and outside quiet windows. Either (C1) a nightly
  full run on main that files a bead when it finds a new failure, or (C2) holding the queue's
  heavy tiers for an off-hours batch.

## Estimates

All ranges are per week unless stated. "Tokens" uses the [T] categories. "Late-discovery risk" is
the chance that a bead-caused break is found after the session has ended.

### A. Fix or quarantine recurring failures

| | Estimate | Source / assumption |
|---|---|---|
| **Cost: tokens** | Quarantine mechanism: about 1 bead (~0.1 M output, ~0.4 M uncached). Fixes: 6-8 beads, ~0.6-1.6 M output and ~2-6 M uncached in total. | Bead count from the list above; per-bead cost [A] (0.5-2× the average bead, since test fixes are usually small but can need diagnosis). |
| **Cost: calendar** | Quarantine: 1 day. Fixes: 2-5 days with dispatched beads in parallel. | [A] |
| **Value: tokens saved** | **Measured: ~1.0-1.8%** of weekly price-weighted tokens [E1]. Recurring-failure episodes cost 0.27% of weighted tokens, or **0.96%** once their diagnosis is counted; recurring plus flaky-or-TDD cost 0.55%, or **1.82%**. The diagnosis multiplier is **3.6×** for recurring failures (ratio of sums; median 2.6×) and 4.2× over all failing episodes. This replaces the earlier 0.4-4% range, which was built on an assumed 1-5× multiplier. | Failing episodes, extended to the next commit, non-test edit or next test command, and joined to runs.jsonl with catch.js's classes [E1]. 1.0% is a lower bound: 105 of 286 failing episodes have no matching failing run in runs.jsonl, among them 34 kit episodes (see "Experiment 1 result"). |
| **Value: machine time** | Removes most of the 628 repeat runs (252 bead + tier + commit groups run more than once) [R] that are retries of false failures. That is roughly 1-4 h of wall time per week. CPU is not measured. | Retries are 19% of failures [T]; repeat-run hours scaled from [R] testtime totals [A]. |
| **Merge latency** | Unchanged today. It is a precondition for B: a recurring failure in the queue would block every merge. | brief section 2 |
| **Late-discovery risk** | Goes down. A red run starts to mean something, so the 37 failures per week that ended without a rerun are less likely to hide a real break. | [T] |
| **Payback** | Fixes: **~1.5-6.5 weeks** across the measured 1.0-1.8% (their cost is ~2.5-6.5% of a week's output). Quarantine alone (~0.4% of a week's output) pays back in under a week. | Cost ÷ value above [E1]. Earlier: 2-16 weeks on the assumed range. |

### B. Move kit, integration and e2e to the queue

Inputs: about 200 beads per week reach the queue (217 main commits in ~7.5 days [P]). The share
of beads whose changes touch each area [P]: kit/ 9%; src/ outside webview and unit tests
(integration) 66%; webview/views/demo (e2e) 44% [A: rough area-to-tier mapping]. Full-run wall
times per run: kit 243-380 s after bw-zary [R]; full integration 417-658 s [B 4.4]; e2e 3-8 min
for the 7 logged demos [A: 83 s median per script [R] × a few scripts]. The queue is serial and
runs one bead at a time [C].

| | B1: every bead | B2: by changed paths | B2 + B3: batches of ~4 |
|---|---|---|---|
| **Cost: tokens** | ~0 (settings change) | 1-2 beads (~0.1-0.3 M output) | +1-2 beads |
| **Cost: calendar** | minutes | 1-2 days | +2-3 days |
| **Value: tokens saved** | Upper bound **~1.3-1.9%**: all kit, integration and e2e episodes, i.e. 333 k output, 1.4 M uncached and 130 M cache read per week [T]. Realistically ~0.7-1.5%, because narrowed runs while editing a tier stay in the session [A]. | same | same |
| **Minus bounces** | Each bounce (the queue sends a bead back and a session resumes it) costs ~0.2-0.5 M uncached and 5-15 M cache read [A: ~30 turns at the [T] median context]. **At 3 or more bounces per week, B saves about nothing.** Observed bead-caused catches in these tiers in sessions: 0 of 146 runs [R], but undercounted ([B] caveat 6.1). | same | Bisection adds ~2·log2(n)+1 runs on a red batch [B 3] |
| **Machine time shifted (wall)** | Queue +50-80 h per week (200 × kit + integration + e2e), against ~5-8 h per week of these tiers in sessions today [R scaled to a week]. **This adds machine time; it does not shift it.** | +21-38 h per week (kit 18 runs × 5 min, integration 132 × 7-11 min, e2e 88 × 3-8 min) | ~6-12 h per week |
| **CPU time** | Not measured (bw-eawb). The integration slowdown under load [B 4.4] suggests these tiers are CPU-bound, so daytime queue runs would compete with sessions. | | |
| **Merge latency** | +13-25 min per bead, serially. At ~29 beads per day, the queue is busy 6-12 h per day, and during bursts the wait reaches hours. **Not acceptable.** | +7-19 min per affected bead | +2-5 min per bead on green batches |
| **Late-discovery risk** | Goes up: a break is found after the session ends. The size of that increase is unknown until the shadow week (Experiment 2). | | |
| **Disk** | The verify checkout is 0.116 GB per bead and is reused across tiers; it is swept after a day [D, C], so steady state is about 3-4 GB. Each tier run adds sealed temps of about 0.008 GB [D]. Integration tests that leak `bw-*` folders depend on bw-qtsp. | same, scaled by path share | ~¼ of the checkouts |

### C. Machine-time scheduling

| | C1: nightly full run on main | C2: hold queue heavy tiers for off-hours |
|---|---|---|
| **Cost: tokens** | 1-2 beads to build (scheduler, logging with `scope: nightly`, file or update a bead on a new failure). After that, tokens are spent only when a failure needs triage: ~0.1-0.5 M uncached per new failure [A]. | 1-2 beads, on top of B2 |
| **Cost: calendar** | 1-2 days | 2-3 days |
| **Value: tokens saved** | **0 directly.** Indirectly it caps late discovery at ≤1 day, which is what makes it safe to drop full runs from sessions. With C1 in place, sessions can skip full kit, integration and e2e runs without B's queue cost. | 0 directly |
| **Machine time (wall)** | +25-35 min per night, about 3-4 h per week [A: kit 5 min + integration 7-11 min + e2e 10-15 min + script ~2.5 min], at an hour outside the quiet windows [A: 01:00-05:00 local, to be confirmed by the human]. | Same total as B2, but at night |
| **CPU** | Not measured. It runs while sessions are idle, so it does not compete with the human. | same |
| **Merge latency** | 0 (does not gate merges) | **+0-24 h per bead, unacceptable**: WIP is already rising at flat throughput [B 4.6] |
| **Late-discovery risk** | A break lands on main and is found within a day. Attributing it to a bead takes a `git bisect` over at most a day's ~29 merges, about 5 runs [A]. | |
| **Disk** | One verify-sized checkout per night, about 0.12 GB plus temps, possibly 0.5 GB [A]; it relies on the bw-qtsp cleanup and the one-day sweep. Drive C has 151 GB free (92% used) [D], and the `%TEMP%\bw-*` total is now 11.7 GB after a manual cleanup. | |

### Combination (recommended): A → C1 + shadow → B2, with B3 only if needed

| | Estimate |
|---|---|
| **Cost** | ~10-13 beads in total, ~1.0-2.2 M output and ~4-9 M uncached [A, per-bead average]. That is about 4-9% of one week's output tokens, spent once. Calendar: 1-2 weeks, including a 1-week shadow measurement. |
| **Value: tokens saved** | Week 1 (A): ~1.0-1.8% [E1]. After the sessions' instructions drop full kit, integration and e2e runs (with C1 as backstop): a further 0.7-1.5%. **Total ~1.7-3.3% of weekly tokens.** |
| **Machine time** | +3-4 h per week at night (C1), plus +21-38 h per week in the queue if B2 gates. Daytime CPU is unknown. |
| **Merge latency** | 0 until B2. With B2, +7-19 min for affected beads (B3 reduces it). |
| **Late-discovery risk** | Bounded to ≤1 day by C1. B2 then moves the most likely breaks back in front of the merge. |

## Recommendation

1. **A first: quarantine now, then fix in order of tokens burned.** Order: test-bd-merge.js
   (fails in every kit run), the verifyFinishedSession chain (integration's retries are 12 of 19),
   extest setup in e2e, panelLifecycle and pickBead (unit), then CSS lint. A quarantine list
   (each entry names its bead, runs and reports separately, and does not fail the run) gives most
   of A's value in about a day, and it is a precondition for anything gating in the queue.
2. **C1: a nightly full run on main, in off-hours, outside the quiet windows.** It costs no tokens
   unless it finds something, uses the machine when it is otherwise idle, and caps late discovery
   at a day. With it in place, the session instructions can say "run unit and script tests; run
   kit, integration and e2e only narrowed to what you changed". That captures most of B's token
   saving (0.7-1.5%) without adding anything to the queue.
3. **B2 only if the shadow week justifies it.** If C1 and the shadow run (Experiment 2) show
   bead-caused breaks in the heavy tiers at ≥1 per week, add those tiers to the queue as
   path-conditional gates (B2). If they are rarer, leave them nightly. **Do not do B1**: it adds
   50-80 h of serial queue time per week and 13-25 min to every merge for a ~1-2% token saving.
4. **C2: no.** Holding merges for off-hours trades up to a day of latency for nothing that C1
   doesn't already give.

How this respects the constraints: tokens stay scarce (no option is worth more than ~5%, and the
cheapest comes first); machine time is used at night, where it is cheap; quiet windows are avoided
by scheduling and need the human to name them; unit and script tests stay in sessions unchanged.

**What this means for the human's suspicion** (brief section 2) that testing is the biggest
slowdown: by tokens it is not. Test episodes are ~6% of price-weighted tokens [T]. The token
budget goes mostly to cache reads of long contexts on every turn: 6,826 M cache read per week
against 24.8 M output [T]. Context size per turn, not tests, is the bigger lever. That is outside
this spike; see the last follow-up bead.

## Experiments

**Experiment 1 (cheapest, most decision-relevant): what a false failure really costs in tokens.**
Extend `testtokens.js` so that a failing episode runs on until the next commit or the next Edit
of a non-test file, and tag each failure as recurring or bead-caused using catch.js's
classification (join on time and bead).
- *Answers:* the 1-5× diagnosis multiplier, which is the single
  biggest uncertainty in the ranking (A spans 0.4-4%). *Done (bw-apqt): see the result below.*
- *Cost:* one sub-agent pass, ~70-150 k tokens. No machine time, no disk, a few hours of calendar
  time.
- *Decision rule:* if the multiplier is ≥3, A's fixes (not only quarantine) pay back within
  2 weeks and go first, unconditionally. If it is ≤1.5, quarantine alone is enough for now.

### Experiment 1 result (bw-apqt, 2026-10-21) [E1]

**The multiplier is 3.6× for recurring failures, so the ≥3 branch of the rule applies: A's fixes go
first, not only quarantine.** One part of the rule does not hold. The measured value of the fixes
is 1.0-1.8% of weighted tokens, so they pay back in ~1.5-6.5 weeks, not "within 2 weeks". The
order is unchanged: quarantine pays back in under a week, and the fixes still cost less than B's
bounce risk.

Method. `scripts/testtokens.js` now runs a failing episode's *diagnosis* on from the end of the
episode up to (not including) the first of these: a `git commit`, an Edit/Write of a non-test
file, or the next test command. Each failing episode is joined to `test-results/runs.jsonl` on
bead (the transcript's `bead/<id>` branch or worktree path), tier and run start time (within
15 min), and classed with catch.js's rules: *recurring* (every failing test also fails on ≥3
beads or on main), *flaky-or-TDD* (the same bead + commit also has a passing run), *bead-caused*
(catch.js's "likely catch" plus "unresolved"). Tokens are price-weighted as input-equivalents
(output ×5, uncached ×1.25, cache read ×0.1). **mult** = (episode + diagnosis) ÷ episode, as a
ratio of sums. **med** is the median of the per-episode ratios.

The 286 failing episodes ended their diagnosis at: next test command 142, non-test edit 96,
commit 29, session end 19.

| Tier | Class | Episodes | Episode wt per ep. | Diagnosis wt per ep. | mult | med |
|---|---|---|---|---|---|---|
| unit | recurring | 7 | 65.8 k | 160.6 k | 3.44 | 1.97 |
| unit | flaky-or-TDD | 56 | 39.7 k | 81.0 k | 3.04 | 2.30 |
| unit | bead-caused | 2 | 19.6 k | 84.8 k | 5.32 | 5.79 |
| integration | recurring | 19 | 48.4 k | 91.4 k | 2.89 | 2.93 |
| integration | flaky-or-TDD | 4 | 31.7 k | 36.4 k | 2.15 | 2.11 |
| integration | bead-caused | 5 | 22.3 k | 42.9 k | 2.92 | 2.86 |
| e2e | recurring | 4 | 44.3 k | 380.1 k | 9.58 | 14.36 |
| e2e | flaky-or-TDD | 2 | 49.8 k | 185.0 k | 4.72 | 4.72 |
| e2e | bead-caused | 2 | 23.6 k | 181.9 k | 8.70 | 8.56 |
| kit | recurring | 21 | 28.9 k | 71.6 k | 3.48 | 2.36 |
| kit | flaky-or-TDD | 3 | 22.4 k | 51.7 k | 3.31 | 3.44 |
| kit | bead-caused | 0 | | | | |
| script | recurring | 8 | 28.4 k | 37.6 k | 2.32 | 1.33 |
| script | bead-caused | 3 | 19.0 k | 60.1 k | 4.16 | 2.92 |
| **all** | **recurring** | 59 | 40.6 k | 104.9 k | **3.59** | 2.61 |
| **all** | flaky-or-TDD | 65 | 38.7 k | 80.1 k | 3.07 | 2.30 |
| **all** | **bead-caused** | 12 | 21.3 k | 77.3 k | **4.64** | 3.11 |
| all | logged run passed | 38 | 41.8 k | 92.5 k | 3.21 | 2.74 |
| all | no failing run in runs.jsonl | 105 | 38.0 k | 157.4 k | 5.14 | 2.03 |
| all | no bead (main checkout) | 7 | 47.7 k | 422.9 k | 9.86 | 7.77 |
| **all** | **every failing episode** | 286 | 38.8 k | 123.5 k | **4.19** | 2.38 |

Share of all price-weighted tokens in the window, episode only and then including diagnosis:
recurring 0.27% → 0.96%; recurring plus flaky-or-TDD 0.55% → 1.82%; every failing episode
1.24% → 5.19%.

Limits.
- **The recurring share is a lower bound.** 105 failing episodes have no failing run in
  runs.jsonl, 34 of them kit. These are probably single-file kit runs (`node kit/test/...`), compile
  failures and e2e scripts that don't log ([B] caveat 6.4). test-bd-merge.js, which fails in every
  kit run, is likely among them.
- **Small cells.** Tiers × classes with fewer than ~5 episodes (e2e recurring, every bead-caused
  row) are anecdotes; read the "all" rows.
- **The diagnosis window over- and undercounts.** It ends at the next test command, so a rerun
  that is itself part of the diagnosis starts a new episode. That episode's tokens are already in
  [T], and the diagnosis multiplier undercounts the cost of the whole chain. In the other
  direction, a window that ends at session end (19) can include work unrelated to the failure.
  Edits to test files continue the window, so fixing a broken test counts as diagnosis.
- flaky-or-TDD mixes real flakes with red-then-green runs, as in [R].

**Experiment 2: shadow week for the queue's heavy tiers.** For each bead the queue merges, run the
heavy tiers selected by changed paths on the verify checkout *after* the merge, non-blocking.
Log each run tagged with the bead and, once bw-eawb lands, with CPU and load.
- *Answers:* the bounce rate (bead-caused failures not seen on main the night before), queue wall
  time and CPU per bead, and disk per run. These numbers decide B2.
- *Cost:* 1 bead (~0.1-0.3 M output tokens); +21-38 h of machine wall time in the week; about
  +0.01 GB of temps per run on top of the existing checkout.
- *Dependency:* the quarantine from A must be in first, or every run is red.

### Experiment 2 result (bw-atnb, bw-jwax) -- the B2 rule is met: 13.0 bead-caused failures per week

Built in bw-atnb: the queue runs the selected heavy tiers after each merge, non-blocking, and logs them with
`scope: "shadow"` and the bead id (docs/testing.md "Shadow runs after merge"). **Shadow week: 2026-10-31 to
2026-11-07** (bw-ujmq set `shadowTiers` in `~/.beadweaver/projects/beadweaver.json` on 2026-10-31: kit, integration
and e2e). Shadow runs were turned off on 2026-11-29 on the user's instruction.

Output of `node scripts/shadow-report.js --runs test-results/runs-2026-11-22.jsonl --since 2026-10-31 --until 2026-11-07`
(the week's lines are in the archived `runs-2026-11-22.jsonl`; `runs.jsonl` itself starts 2026-11-22):

| Tier | Shadow runs | Beads | Bead-caused failures | Recurring | Setup failed | Wall time | CPU time |
|---|---|---|---|---|---|---|---|
| integration | 58 | 58 | 11 (bw-kfsb, bw-stxq.1, bw-xmcn, bw-yjdk.2, bw-unfy.4, bw-tugu, bw-eqwu, bw-pjwd.1, bw-mjzh.8, bw-pjwd.3, bw-nave) | 18 | 0 | 861.6 min | 7963.1 min (58 of 58 runs) |
| e2e | 57 | 57 | 1 (bw-unfy.9) | 56 | 0 | 514.0 min | not recorded |
| kit | 13 | 13 | 1 (bw-jztx.9) | 12 | 0 | 205.2 min | 1983.0 min (13 of 13 runs) |

Queue wall time these tiers would add per merged bead that touched them: median 13.6 min, max 34.3 min (101 beads).
Bead-caused failures per week: **13.0**. Disk per run: not recorded by the shadow runs; [D]'s ~0.008 GB of temps per
tier run, on top of the checkout, stands until measured.

**Decision rule: met.** 13 bead-caused failures in the week is far over the threshold of 1 per week, so B2 (bw-zgdn)
applies. The later windows agree, so the week was not a fluke: 2026-11-07 to 2026-11-22 gave 8 bead-caused failures
(3.7 per week; e2e 2, integration 4, kit 2; median 13.1 min, max 41.8 min), and the last 7 days to 2026-11-30
gave 5 (5.0 per week; integration 3, e2e 2, kit 0; median 12.3 min, max 32.2 min).

**bw-zgdn status.** B2 is already built and merged: bw-zgdn (closed, merged `dc0e513b`) added `gatePaths` to the
project settings file, so a gate command runs in the queue only when the bead's diff touches its paths. It ships with
no default paths, so nothing is gated until `gatePaths` is set in `~/.beadweaver/projects/beadweaver.json`
(docs/testing.md "Path-conditional gate commands"). The rule says turn it on: the follow-through is bw-qhkb.5 and
bw-qhkb.6. bw-zgdn was not reopened or edited from this bead (a bead works only itself); this section is the note.

**Caveat.** Recurring failures (18 integration, 56 e2e, 12 kit runs in the week) are the baseline's problem, not B2's;
the 13.0 per week counts only bead-caused ones.

**Experiment 3 (needs bw-eawb's concurrency A/B check):** CPU per kit run at concurrency 1 vs 8.
If 8-way kit costs much more CPU than serial, nightly and queue kit runs should use lower
concurrency, since wall time doesn't matter there. Cost: two kit runs, ~10-30 min of machine
time, near zero tokens.

## Follow-up beads

Listed in order. **None created** (awaiting the human's yes). Existing beads that belong in this
order: bw-majd, bw-ggse, bw-kqwm, bw-afmf, bw-mbhu/bw-cpbw (A fixes); bw-jbnb.6 (failures that
also occur on main do not block); bw-eawb (data); bw-qtsp (disk cleanup, precondition for C1 and
B2).

1. **Quarantine list for recurring test failures, every tier.**
   A checked-in list (e.g. `test/quarantine.json`) of known failing tests. Each entry names a
   test, its tier and the bead that owns its fix. Every runner (unit, integration, script, kit,
   e2e) still runs quarantined tests, but reports them in a separate "quarantined" count that
   does not fail the run, and `runs.jsonl` records them separately. An entry whose bead is
   closed fails the run, so the list cannot rot. Seed it with the recurring failures listed
   under Options A.
   *AC:* (1) A run with only quarantined tests failing exits 0, and its summary prints the
   quarantined failures with their bead ids. (2) An entry whose bead is closed fails the run with
   a message naming the entry. (3) runs.jsonl lines carry `quarantined: [..]`. (4) The list is
   seeded with at least the 6 recurring failures in bw-fgxs's decision.md, each with a bead.

2. **E2e "extest setup-and-run exited 1" in demo:working-card, demo:pending-actions and
   demo:capture.**
   10 of 19 e2e runs since 10-19 failed at setup, not at an assertion, and no bead covers it.
   Find out why extest setup fails (load, a stale VS Code download, port contention) and fix it
   or make it report as setup failure.
   *AC:* (1) The cause is named, with a log excerpt. (2) 5 consecutive runs of each of the three
   scripts pass on main, or setup failures are reported distinctly from test failures.

3. **Measure tokens per false failure, including diagnosis outside the test turns (Experiment
   1).**
   Extend the bw-fgxs token script (or fold into bw-eawb) as described in decision.md
   Experiment 1, and update decision.md's A estimates.
   *AC:* (1) A table of tokens per failing episode, extended to the next fix, split recurring
   vs bead-caused, by tier. (2) decision.md's A row restated with the measured multiplier.

4. **Nightly full test run on main, off-hours, outside quiet windows (C1).**
   A scheduled run (Windows Task Scheduler or the extension host) of unit, script, kit,
   integration and e2e on a fresh checkout of main, in a configurable window (default
   01:00-05:00 local, skipped inside configured quiet windows). It logs to runs.jsonl with
   `scope: "nightly"` and cleans its temps. On a new failure that is not quarantined, it files
   or updates one bead naming the failing test and the merges since the last green run.
   *AC:* (1) The window and quiet windows are settings; a run never starts inside a quiet
   window (test with a fake clock). (2) runs.jsonl gains one `scope: nightly` line per tier per
   night. (3) After a run, no `bw-*` temp it created remains. (4) A new failure produces exactly
   one bead, and a repeat on the next night updates it rather than creating another.

5. **Session instructions: heavy tiers narrowed, not full, in sessions.**
   Change the dispatch skill and `/bead` verification text so that sessions run unit and script
   tests in full, and run kit, integration and e2e only narrowed to the files they changed
   (`BW_TEST_GREP`, a single kit file, the one demo script). Full runs are left to the nightly
   run (and later the queue). Depends on 1 and 4.
   *AC:* (1) The dispatch skill and docs/testing.md state the rule. (2) Over the following week,
   full kit, integration and e2e runs in sessions (runs.jsonl, `scope`) drop by ≥70% against
   this memo's baseline.

6. **Shadow heavy-tier runs after merge, selected by changed paths (Experiment 2).**
   After the queue merges a bead, run on its verify checkout, non-blocking, the heavy tiers
   whose area the bead's changes touch. Log each run with the bead id. Run it for one week, then
   report the bounce rate, wall and CPU time per bead, and disk per run. Depends on 1 (and
   bw-eawb for CPU).
   *AC:* (1) Each shadow run's runs.jsonl line carries the bead id and `scope: "shadow"`. (2) A
   shadow failure never blocks or delays a merge. (3) After 7 days, a table in decision.md:
   bead-caused failures per tier, queue wall time per bead, and CPU if available.

7. **Path-conditional gating tiers in the merge queue (B2), only if bead 6 shows ≥1 bead-caused
   heavy-tier break per week.**
   Extend `verifyCommands` entries with an optional path filter, so a tier runs in the queue only
   when the bead's diff touches it.
   *AC:* (1) A bead touching only docs runs compile and unit only. (2) A bead touching `kit/`
   also runs the kit tier. (3) Integration test with two fake beads covering both cases.

8. **Wire mergeBatch into the live queue (B3), only if queue wait for bead 7's tiers exceeds
   30 min at the median.**
   *AC:* (1) The queue groups ready beads into batches up to a configured size. (2) A red batch
   bisects to the bad bead and merges the rest. (3) Median queue wait is measured before and
   after.

   *Built (bw-vvke), off by default, though the 30-minute condition was not met.* Setting
   `beadweaver.lite.mergeBatchSize` (default 1 = off). **Before** (`npm run metrics -- <repo>`,
   "wait at Ready to merge", handoff to close): median 0.30 h in 2026-W42 (n=211), 0.23 h in W43
   (n=233), 0.21 h in W44 so far (n=126), i.e. about 13 min, under the 30 min trigger. It includes
   human wait before Merge, so it overstates the queue's own latency. B2 (bw-zgdn) merged on
   2026-10-31, so no week has measured the queue with path-conditional tiers. **After:** set the
   size above 1 and compare the same metric for the following week; batch merges are closed with
   "by the batch merge queue" rather than "by the merge queue".

9. **(Outside test placement) Investigate context size per turn as the dominant token cost.**
   Cache read is ~275× output by volume [T]. Measure context size per turn by session kind and
   find the largest avoidable contributors (hook output, prime text, long tool results).
   *AC:* (1) A table of median and p90 context per turn by session kind. (2) The top 3
   contributors, with the estimated saving from each.

## Revisit when

- **Experiment 1 landed (bw-apqt, 2026-10-21):** the multiplier is 3.6× for recurring failures,
  and A is restated at ~1.0-1.8%. Rerun it once the quarantine logs kit and e2e failures to
  runs.jsonl. More of the 105 unmatched episodes would then be classed, which can only raise the
  recurring share.
- **bw-eawb records CPU and load.** If a nightly full run's CPU is large relative to the night
  window, or kit at concurrency 8 burns far more CPU than serial, change C1's concurrency and
  timing. If heavy tiers turn out cheap in CPU, daytime queue runs (B2) become less of a
  contention risk.
- **bw-eawb tags queue runs by bead / bead 6's shadow week finishes.** Decide B2 from the
  measured bounce rate: ≥1 per week means gate, below that keep nightly.
- **bw-eawb records a working-tree fingerprint.** Rerun catch.js. The "likely catches" column is
  undercounted ([B] 6.1), and a real catch rate above ~1 per week for a tier argues for keeping
  that tier's narrowed runs in sessions.
- **The human names the quiet windows.** Set C1's schedule; until then 01:00-05:00 is an
  assumption.
- **Throughput or queue volume changes by more than 2×.** B's machine-time and latency rows
  scale linearly with beads per week.
- **Disk.** If free space on C falls below 10% again (it was 5.4% at the last metrics alarm;
  151 GB free on 10-20 [D]), pause C1 and the shadow runs until bw-qtsp's cleanup is verified.
