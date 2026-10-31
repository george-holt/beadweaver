# Inefficiency review, 2026-10-28 to 2026-10-31 (bw-xysq)

This page records where effort, machine time, money and the developer's attention were wasted
between 2026-10-28 and 2026-10-31. It was written on 2026-10-31 from data gathered that day, so that
the findings outlive the session that found them and can drive planning. It has 26 findings in four
categories, each with its evidence, its cost and the bead that covers it, if one does. Its sister
document is [resources.md](../design/resources.md), whose
[Why section](../design/resources.md#why-the-evidence) draws its evidence from this page.

The review was not all bad news. The share of spend that went to failed or abandoned work fell from
45% in week 42 to 32% in week 43 and 21% in week 44, and the median cost of a landed bead fell from
$4.91 to $3.34 to $2.70 (`efficiency.txt`). The window was improving. The findings below are what
still stands between that trend and a flat floor.

## How the review was done, and what the numbers can and cannot say

### Sources

Every figure on this page comes from one of three places, and each finding says which.

1. **The review folder**, `~/.beadweaver/metrics/review-2026-10-31/`, written on 2026-10-31. It
   holds the extracted data and the node scripts that produced it. The files used here are:
   `scan.json` and `scan.txt` (one row per Claude Code session transcript: turns, tool calls, errors,
   hook denials, permission stops, compactions, cost), `humans.json` and `humans-main.txt` (the
   human's own turns per session), `recent-beads.json` (the 186 beads updated since 2026-10-28, each
   with its comments), `efficiency.txt`, `failures.txt`, `guards.txt`, `verify-causes.txt`,
   `disk-now.txt` and `tempdu.txt`. The scripts are in `scripts/` there and can be rerun against
   `.beads/issues.jsonl` and `~/.claude/projects`.
2. **The bead store**, for bead statuses and close times. Statuses are as of the evening of
   2026-10-31 and are named beside each bead. A bead can have moved since.
3. **Events derived from the bead comments.** Beadweaver writes an event log onto each bead as
   comments beginning `bw-event` ([conventions.md, "Event log"](../design/conventions.md#event-log-bw-vayz1)).
   Counts of kinds such as `verify`, `conflict` and `verb` come from reading those comments in
   `recent-beads.json` (or, equivalently, from `bd show` on each bead): take every comment whose
   text begins `bw-event`, parse the JSON after it, keep events dated on or after
   2026-10-28T00:00Z, and count by `kind`, `name` or `step`. `scripts/events2.js` in the review
   folder does the same walk. Waits are differences between two such timestamps on one bead.
   Where a figure instead comes from the description of the bead that asked for this page, or from
   [resources.md](../design/resources.md), the text says so and marks it as not re-derived.

One further file sits outside the review folder: `~/.beadweaver/metrics/last-run.json`, which
records the last guard-friction run (finding 14).

### Definitions

A **dispatched session** is a Claude Code session the Beadweaver dispatcher starts inside a bead's
worktree. A **main session** is one the developer starts in the main checkout. A **window** is one
bead's stretch of one session's transcript. A **verify** is the check the dispatcher runs when a
session hands off: rebase onto `main`, run the tests, check the acceptance evidence. **Ready to
merge** is the state a bead is in after a passing verify, until the human presses Merge. A
**hook denial** is a project hook refusing a tool call. A **permission stop** is a tool call that
asked the human and waited. **Waste**, in the efficiency figures, is spend on sessions charged to a
failure episode or on beads closed without landing, as a share of that week's work spend
(`efficiency.txt`, final lines).

### Limits

- **Cost is transcript-based and covers sessions that have a transcript.** In the window, 87
  session windows carry a cost, summing to $268.88 (`scan.json`, `windows[].cost`; median $1.11 per
  window, $1.22 per session file). The description of this review said $1.16; the page uses the
  figures it can reproduce. Main-session cost is mostly absent, so the money figures describe
  dispatched work, not the whole bill. Where a figure is a spend, it is a lower bound.
- **Wall time includes idle waits.** A session's `mins` column is first to last timestamp. A session
  that waited overnight for a person looks like a long session. Where this page says a bead took
  hours, it says whether the bead was working.
- **The window spans two nights.** The events run from 2026-10-28T00:00Z to the evening of
  2026-10-31, in UTC. Waits of eight hours or more are overnight waits for a human who was asleep,
  which is not the same as a human who was slow. They are still waste, because a bead that has
  finished and cannot land is capital sitting idle, and the findings treat them that way, but the
  remedy is not "review faster".
- **The scan counts what its patterns see.** `scan.json` classifies a tool error as a hook denial
  or a permission stop by matching the error text. Its permission-stop column is conservative.
- **Human attention is counted, not quoted.** `humans.json` is private. This page cites counts of
  the human's turns and bead ids, and never their words.

### Size of the window

The scan covers 146 transcript files, 125 of them started on or after 2026-10-28: 79 in dispatched
worktrees and 46 in the main checkout. Those 125 sessions hold 358 human turns (207 in dispatched
sessions, 151 in main sessions), 7,695 tool calls, 252 tool errors and 3 context compactions
(`scan.json`). The bead events number 3,794 across 186 beads: 73 slings, 104 dispatcher session
starts, 121 verify events, 84 `merge-review` verbs and 11 relaunches.

Across weeks 42 to 44, 339 failure episodes on 202 beads cost $1,512 in sessions that did not
land, split as follows (`failures.txt`): unclassified 116 episodes and $730; rebase conflict 94 and
$328; session lost 44 and $186; rerun red 45 and $144; handoff blocked 24 and $66; malformed
needs-input 12 and $53; test integrity 4 and $6. The unclassified class is large because events
before bw-vwgq.2 recorded no reason (114 of the 116), so their cause cannot be read back.

## 1. Task execution

These findings concern how individual beads were planned, built and checked.

### 1. Siblings dispatched together conflict at rebase

**What happened.** The bead store holds 27 failed verify events in the window, on 24 beads. Nineteen
are rebase conflicts, two are test-integrity refusals, two are stale-handoff failures, four are
test-slot waits (finding 7). Eleven of the 19 conflicts fell between 2026-10-30T20:28 and
2026-10-31T00:39, while the epics bw-tzap (3 failed verifies), bw-uczr (2) and bw-mysd (2) were
being built side by side. A separate record, the `conflict` event the dispatcher writes when it
sends a conflict to the session, also numbers 19 in the window, with a slightly different set of
beads (it includes bw-tzap.1, a fourth bw-tzap bead). Counting files across those events, the
ones that conflicted most were `docs/design/dispatch-views.md` (3),
`webview/dispatch/index.tsx` (2), `src/test/suite/views/dependencyLayout.test.ts` (2) and
`webview/dispatch/depGraph.tsx` (2). Each of these is a file that every bead in a view epic
touches: a design page, a webview entry point and a shared test. The mechanism is plain. Beads are
cut from the same `main`, finish within minutes of each other, and the second to land finds the
first one's edits in the same lines.

**What it cost.** Rebase conflict is the second largest failure class for the three weeks: 94
episodes on 79 beads and $328 (`failures.txt`). Each conflict sends the bead back to its session,
which resumes and resolves it. For the 19 conflicts in this window, that is 19 resumed sessions
plus a second verify each.

**Coverage.** bw-ejuh (open) records that the plan pool did not serialise two beads that touch
the same files. bw-mdcf (open, due 2026-11-06) re-measures verify retries after two fixes land and
then decides whether to add rebase-conflict handling. bw-hjrn.17 (open) will let the dispatcher
see how many sessions were running at launch. bw-mafk, the idea of footprint and contention
checks, is deferred.

**What remains.** Nothing yet turns a bead's declared file footprint into a rule that two beads
with overlapping footprints do not run at once. `/plan-epic` asks for a footprint, but nothing at
dispatch time reads it. A bead that would be the second to touch a hot file should wait for the
first to merge.

### 2. A bead was built against the wrong view, and a rebase dropped a test

**What happened.** bw-tzap.5 ("epic boxes twice as wide and one line shorter") was built against
a different view than the one intended. The human rejected it at 2026-10-30T23:19 and, after two
more handoffs, pressed Merge at 23:40. It merged at 23:42 and was closed at 23:59 (bead events;
`reject` verbs also appear three times on bw-tzap.4 and twice on bw-jqem). bw-enun was filed to
revert the merge and was closed at 23:55, before it did the work the human wanted (the human's
revert verb, bw-jktu, did not yet exist), and bw-tzap.6 did the intended work and closed at
2026-10-31T00:28. The account of which view was meant comes from the bead's description, not from
the events. Separately, bw-tzap.4 dropped a test that belonged to another bead
during a rebase, and the rule that test protected then broke.

**What it cost.** Two extra sessions on bw-tzap.5, a revert bead that did nothing, a replacement
bead, and one broken rule on `main`. The costs of bw-tzap.5 and bw-tzap.6 were $1.70 and $1.22
(`scan.txt`); the larger cost is the human's reading of the work three times.

**Coverage.** bw-veex (open) would make dropping a test of another bead's invariant require a
question. bw-zrhy (open) would require UI-changing beads to carry before-and-after screenshots,
which is the check that would have shown the wrong view. bw-jktu (closed 2026-10-31) now lets the
human revert a merged bead and send it back in one action, which makes this kind of mistake
cheaper to undo.

**What remains.** bw-veex and bw-zrhy are both open, so a rebase can still drop another bead's
test without a question, and a UI bead can still reach Ready to merge without a screenshot of
the surface it changed.

### 3. Human-led film beads ran as dispatched beads

**What happened.** The explainer-film beads bw-zdzd.7 and bw-zdzd.9 were dispatched like any
other bead, but the human iterated on them the whole way through. The three sessions between them
hold 66 human turns (20 on bw-zdzd.7, 10 and 34 on bw-zdzd.9; the description said 65), took
897, 1,173 and 1,381 minutes of wall time, and cost $53.04, $8.90 and $34.62, together $96.56
(`scan.txt`). Verify fired on every session end. For bw-zdzd.9 it failed twice on 2026-10-29,
at 23:04 and 23:42, both times because the session had written no handoff (`verify-causes.txt`,
"stale handoff (earlier attempt)": 2 events on 1 bead). The film script was also edited in the main
checkout while the worktree was in use. This last point comes from the description and I did not
re-derive it from the transcripts.

**What it cost.** About $97 and 66 human turns for two beads, against a $1.11 median window. Two
verify failures that said nothing about the work.

**Coverage.** None. No field marks a bead as human-collaborative, so the dispatcher treats every
session end as a handoff attempt.

**What remains.** A bead label or field such as `mode: collaborative` that tells the dispatcher
not to verify on session end, and not to count the human's turns as intervention.

### 4. Demo beads are the costliest ordinary beads

**What happened.** The three demo beads bw-jbnb.12, bw-ajwn.9 and bw-jqem cost $16.91, $17.46 and
$5.71, $40.08 together (`scan.txt`). The median window cost $1.11. Their wall time (5,037, 4,362
and 5,450 minutes) includes idle waits and says little about effort. bw-jbnb.12 and bw-ajwn.9 each hit a rebase conflict on 2026-10-30.

**What it cost.** $40 across three beads, roughly 36 median windows. A demo is a deliverable that
the epic rules require, so the cost is justified in principle. The waste is in rebuilding demos
that a recorded-data mode or a generic capture command would have produced cheaply.

**Coverage.** bw-zrhy.1 (open) would give a generic `npm run shot -- <bead-id> <surface>` capture
command. bw-apry (open) is a recorded-data mode for the read-only live UI checks, to be built if
they become a bottleneck.

**What remains.** Nothing beyond those two, but neither is scheduled. Demo cost should be
measured per demo, which it is not.

### 5. Mutation testing was costly before a cheaper approach was chosen

**What happened.** bw-jztx.4 (a mutation-testing sample, $15.05) and bw-jztx.5 (killing the
survivors in the dispatch core, $33.27) together cost $48.32 (`scan.txt`). bw-jztx.5 hit a
test-integrity refusal on 2026-10-29 because it added a `.only` marker. The conclusion was to use
cheaper invariant tests instead, which bw-jztx.7 delivered (closed 2026-10-31T17:03).

**What it cost.** $48 for a technique that was then set aside for the dispatch core in favour of
invariant tests. The bead order is the evidence: bw-jztx.4 closed at 2026-10-29T00:52, bw-jztx.5
ran from 00:02 and closed at 17:35, and the cheaper approach, bw-jztx.7, came afterwards. I did
not read the sessions to learn whether the cost was weighed in between.

**Coverage.** bw-jztx.7 (closed) is the cheaper approach. bw-jztx.6 (mutation over the merge path)
and bw-ckzb (mutation over the kit guards) are open and may repeat the cost.

**What remains.** A cost cap on a mutation bead, or a check against the finding of bw-jztx.4 before
either of the two open beads is dispatched.

### 6. The human asked repeatedly whether follow-ups were captured

**What happened.** In the human's main-session turns, five messages in `humans.json` match a loose
search for follow-ups or captured beads (one matches "follow-up" literally). The description
counted six; I could not reproduce that figure and report five as a floor. The cause is structural:
no handoff field lists the follow-up beads a session filed, so the human has to ask.

**What it cost.** Five or six human turns, plus the risk that a follow-up was not filed at all.

**Coverage.** None.

**What remains.** A `follow_ups` field in the handoff, listing the beads filed or deferred, with
the same requirement as `ac_evidence` that it be present (an empty list is allowed).

## 2. Engineering system

These findings concern the machinery around the beads: verification, tests, disk, guards and cost
records.

### 7. Four verifies failed on test-slot waits, not on code

**What happened.** The merge queue's rerun step runs `npm test` after taking one of two machine-wide
test slots ([scripts/test-slot.js](../../scripts/test-slot.js)). Four reruns failed with exit -1
and "waiting for a test slot" in their detail: bw-msxj.4 at 2026-10-31T06:45, bw-mxvu at 07:03,
bw-zwmx.4 at 08:08 and bw-vftd at 08:09. The code was green each time. The 64 timed reruns in the
window sum to 137 minutes with a median of 1.4 minutes, so the issue is collision, not volume.

**What it cost.** Each failure was recorded against the bead, so each bead was sent back to a
session, relaunched and needed the human (the description's account; the events record the
failed verify and later session activity on all four). The rework metric counted each as a defect.

**Coverage.** bw-vwgq.5 (deferred) would retry such failures once and call them `infra`.
bw-cbqz (open) bounds test runs so they do not hang. bw-dajd (closed 2026-10-31) investigated
failures the session could not reproduce.

**What remains.** The deferred bead is the fix and it is deferred. [resources.md](../design/resources.md#53-an-infrastructure-failure-is-never-the-beads-failure)
proposes un-deferring it with a ledger-backed rule.

### 8. The sealed-run leak check fails `npm test` for an unrelated reason

**What happened.** The sealed-run check that the test suite does not touch the real store fails
when a concurrent `bd` command updates `~/.beads/last-touched`. A session running `npm test` while
another session uses `bd` can fail through no fault of its own.

**What it cost.** One failed test run per collision, and a session spent working out that the
failure was not its change. I did not count occurrences.

**Coverage.** bw-vafg (open).

**What remains.** Nothing beyond that bead.

### 9. The integration tier never runs at verify, so beads land it red

**What happened.** A bead's verify runs the unit and extension-host tiers. The integration tier
is not part of it, so a bead can merge while an integration test is red. bw-qkus (closed
2026-10-31T16:50) exists because the tier was red on `main` with 12 failures. The interval checker
that runs the heavy tiers after the fact then filed nine "Red main" bugs on 2026-10-31 for causes
bw-kfsb was already fixing (the description's figure; the bugs themselves are in the bead store).

**What it cost.** Nine bugs, each needing triage, and a night where `main` was red without anyone
being told early.

**Coverage.** bw-zgdn (closed 2026-10-31T18:32) added path-conditional gating tiers to the merge
queue. bw-kfsb (closed 20:20) turned on post-merge validation. bw-ujmq (in progress) turns on
shadow heavy-tier runs. The epic bw-zwmx (open) makes a red post-merge test find and revert its
culprit.

**What remains.** Nothing dedupes an auto-filed bug against an in-flight fix. A filer that checks
for an open bead covering the same test name would have prevented the nine.

### 10. Every change to the kit costs two merges

**What happened.** The kit under `kit/` is installed into `.claude/kit/`, and a change to `kit/`
is not live until it is reinstalled. Nine commits on `main` since 2026-10-28 are titled "Reinstall
the kit after ..." (git log, `main`, 87 commits since that date; the description said 9 of 81,
when `main` was shorter). The human also had to confirm prompts for kit edits.

**What it cost.** Nine extra merges, each with its own verify, and confirm prompts. The scan counts
106 shell writes denied by the kit-protection guard that were classified as false denials
(`guards.txt`, `claim-guard-kit-protection/shell-kit-write`), against two true catches.

**Coverage.** None.

**What remains.** A single step that installs the kit as part of the bead's own merge, or a
reinstall that the merge queue performs after merging a bead that touched `kit/`.

### 11. Local `main` fell behind origin for a day

**What happened.** Local `main` fell 41 commits behind `origin/main` for a day because dirty files
under `docs/demos` blocked the queue's fast-forward, and the agent is denied the fix (the
description's figure; bw-vftd's title records the cause: new bead branches are cut from a local
`main` that silently lags). Beads cut during the lag started from stale code, which feeds
finding 1.

**What it cost.** A day of beads cut from old code, with rebase conflicts as the visible cost.

**Coverage.** bw-vftd (closed 2026-10-31T08:28) fixed the branching. bw-dkue (open) would show a
persistent warning when local `main` is behind.

**What remains.** No verb lets the extension update local `main`. [resources.md](../design/resources.md#56-what-admission-replaces)
folds the toast into a store-health refusal.

### 12. Leaks of checkouts, temporary folders and servers

**What happened.** `tempdu.txt` counts 41 `bw-verify-*` checkouts using 7,149 MB. `disk-now.txt`
counts 1,241 `bw-*` temporary folders at 7.6 GB (the earlier reading was 1,245), 28 bead worktrees
at 15.6 GB, a `%TEMP%\claude` scratchpad folder at 12.3 GB, and one closed bead (bw-rdcs.12) whose
worktree was still on disk more than 24 hours after close. Of the temporary folders, 789 were
created between 2026-10-20 and 10-22 and never swept, because the only sweeper was a one-off script
(figure from resources.md, not re-derived here). Three Dolt servers ran for one live store (also
from resources.md).

**What it cost.** About 35 GB across verify checkouts (7.1 GB), bead worktrees (15.6 GB) and
scratchpads (12.3 GB), with the other temporary folders on top; disk free stood at 11.5% (214.2 GB
of 1.8 TB), and the developer cleaned by hand.

**Coverage.** bw-dzgy (in progress) cleans verify checkouts. bw-tzrz (closed 2026-10-30),
bw-nakg (closed 10-30) and bw-cbqz.2 (closed 10-31) fixed the process and server leaks. bw-uhxq
(open) is an end-to-end test for the per-worktree server.

**What remains.** A scheduled cleanup that records what it removed. [resources.md](../design/resources.md#44-the-rules)
designs it.

### 13. Dependency repair ran in every new worktree

**What happened.** 82 `dependency-repair` events in the window: 78 ran `npm ci` and 4 linked the
main checkout's `node_modules` instead. They began on 2026-10-29 (5 that day, 40 on 10-30, 33 on
10-31). The 49 timed repair steps have a median of 19.6 seconds and 16 minutes in all. The cause
is that the main checkout's `node_modules` was emptied on 2026-10-29, so there was nothing to link.

**What it cost.** About 26 minutes of machine time across the 78 installs, which is small. The
description called it 20 seconds each, and that holds. The larger cost is network use and the
chance of a failed install blocking a launch.

**Coverage.** Noted in bw-dzgy (in progress).

**What remains.** Restoring the main checkout's `node_modules` so the link path works again.

### 14. The guard-friction check fails silently

**What happened.** `~/.beadweaver/metrics/last-run.json` records the last run of the guard-friction
check at 2026-10-30T22:57Z with `"error": "spawn ENAMETOOLONG"` and an empty class list, and
`guard-friction-report.txt` says only "could not run". Both files were last written on 2026-10-30
and nothing on 10-31 replaced them, and nothing reported the failure. That the check has failed on
every run since then is the description's claim; the files show only the latest run.

**What it cost.** The weekly guard-friction report did not exist for the period, which is the same
data finding 15 needs.

**Coverage.** None for the failure. bw-vzgs (open) is the home: its goal is every guard denial
measured and misfires filed automatically.

**What remains.** A failed metrics job should be a breach itself.

### 15. Hook denials and permission stops

**What happened.** The scan counts 58 hook denials and 9 permission stops across the 125 sessions
(`scan.json`, `denials` and `stalls`; the description said 23 stops, which the scan does not
reproduce, and 58 denials, which it does). The guard report for the same window
(`guards-recent.js`) shows `claim-guard` with 6 catches, 31 friction and 21 unclassified at the
time of writing, against 30 and 19 earlier in the day. Over all transcripts (`guards.txt`),
`claim-guard-ownership` has 352 catches and 165 friction, and the class "other" 240 friction.

**What it cost.** Each denial is a wasted call and usually a rewrite; each stop waits for a person.

**Coverage.** bw-vzgs (open), bw-rbzh (open: confinement keyed to the command's cwd), bw-eytq
(open: `node -e` writing a relative path), bw-knxq (open: a wildcard refspec push not recognised).

**What remains.** The unclassified denials, 21 in claim-guard alone, which cannot be sorted into
catch or friction.

### 16. Recorded spend undercounts relaunched beads

**What happened.** A bead's `dispatch_usage` keeps only the last session's figure, so a bead
relaunched three times looks a third as expensive as it was. The window has 11 relaunch verbs and
44 session-lost episodes over the three weeks. `failures.txt` already sums transcripts when they
exist, which is why this page's figures are the larger ones.

**What it cost.** Every cost figure drawn from the bead rather than its transcripts is too low.

**Coverage.** bw-zasd (open).

**What remains.** Nothing beyond that bead.

## 3. Beadweaver workflow

These findings concern how the human moves beads through the product's states.

### 17. The human is the merge step

**What happened.** The window holds 84 `merge-review` verbs, 61 `show-session` verbs and 8
`reject` verbs. Of 76 beads where both timestamps exist, the median wait at Ready to merge was
five minutes. Five beads waited more than eight hours: bw-fpmn (8.5 h from 2026-10-31T08:24),
bw-qekw (8.5 h, from 08:23), bw-jztx.7 (8.4 h), bw-hfze.3 (8.3 h) and bw-qkus (8.0 h). The
description listed bw-zwmx.4 as a sixth; by the events it had been merged-reviewed at 08:19 and
then sat idle in a session for ten hours, which is finding 18's pattern, not this one.

**What it cost.** Five beads ready and unable to land for a night, and the attention of 84 merge
reviews in three days.

**Coverage.** None. No bead raises merge trust by tier or path. bw-zgdn (closed) added
path-conditional gating but still asks the human to merge.

**What remains.** A policy that lets a bead of a low-risk tier, such as docs-only, merge without
the human, with the human's attention reserved for kit, guard and merge-path changes. This is a
product decision, not an engineering one, and belongs with the human.

### 18. Idle sessions are shown wrongly, so beads stall

**What happened.** bw-zwmx.4 started a session at 2026-10-31T08:25 and the next human verb on it
came at 17:13; the session ended at 18:33, about ten hours after it began. (The description
said 16 hours; the transcript's total, from 07:46 to the end, is 650 minutes.) The description also
reports that bw-pctd and bw-jztx.7 were shown as Needs You when nothing was needed of the human,
and that the reconciler was blind for ten minutes behind a long queue pass; I did not re-derive
those two. The `reconcile` events number 130 in the window (50 `session-waiting`, 47
`session-busy`, 15 `retry-cleanup`, 14 `verify-handoff`).

**What it cost.** Ten hours of one bead's time, and the human's trust in the Needs You count.

**Coverage.** bw-dxyw (in progress), bw-ktkn (open), bw-jhah (open), bw-tmyy (open).

**What remains.** Nothing beyond those four, which jointly cover the three mechanisms.

### 19. Hold does not stop a merge already running

**What happened.** For bw-tzap.5, the human pressed Merge at 23:40:32 on 2026-10-30 and Hold at
23:40:41, nine seconds later. The re-verify started at 23:40:35, the squash ran at 23:41:40
and the bead was merged at 23:42:07, 86 seconds after Hold (bead events). The description said the
merge came 9 seconds after Hold; the nine seconds is the gap between the two clicks. The mechanism
is the one it named: [mergeQueue.ts:434-437](../../src/dispatch/mergeQueue.ts) removes held beads
when it builds the list for a pass, and a bead already in the pass is not checked again.

**What it cost.** The bead that the human wanted to stop was merged, then reverted and rebuilt
(finding 2).

**Coverage.** bw-jktu (closed) covers the aftermath only.

**What remains.** A held check immediately before the squash step.

### 20. Beads born without acceptance criteria

**What happened.** Beads were created with no acceptance criteria, and the human had to ask for
them four times (the description's figure).

**What it cost.** Four human asks.

**Coverage.** bw-jqjb (closed 2026-10-31T06:50) makes `bd create` without `--acceptance` denied.

**What remains.** Nothing. This finding is closed.

### 21. Stale in-progress beads inflate work in progress

**What happened.** Three beads are in progress with the wait reason `blocked`: bw-djaj (created
2026-10-14), bw-cpfr (10-20) and bw-vvke (10-20). The store shows their ages from creation, which
is 11 to 17 days; the description said 10 or more days in progress, and the store does not record
when each entered the state, so creation age is the most I can show. Thirteen beads are in
progress in the review data, so three is nearly a quarter.

**What it cost.** A work-in-progress count that is nearly a quarter too high, and three beads
nobody is working.

**Coverage.** None.

**What remains.** A rule that a bead in progress and blocked for more than a stated number of days is
returned to open, with its blocker named.

### 22. The session cap and the session model

**What happened.** The launcher read the session cap from the wrong setting: the VS Code setting
`maxSessions`, while the project settings' `sessionCap` was parsed and ignored, and the two
defaults disagreed (8 and 30, per resources.md). bw-zeev
fixed it and closed at 2026-10-31T20:28, after the description was written. On the model, the
description said that all dispatched sessions ran on Opus. Before bw-avma merged at 2026-10-30T20:53
that was nearly true: 23 of 26 dispatched sessions in the window ran on Opus. After it, 52 of 53 ran
on Sonnet (`scan.json`, `model`, split at that time). The claim is true of the first half of the
window and false of the second.

**What it cost.** Before the fix, the per-session cost of Opus on 23 sessions; the exact
difference is not measured. A cap that could not be set.

**Coverage.** bw-zeev (closed), bw-avma (closed). bw-nbvy (open) is the idea of a chosen effort
and model per role.

**What remains.** Choosing a model by role, which bw-nbvy covers.

## 4. Other

### 23. About 50 KB of instructions at every session start

**What happened.** Every session reads project and global instructions before the first user
message: the project `CLAUDE.md` is 12,549 bytes, the global `CLAUDE.md` is 9,460 bytes, and
`.claude/commands/bead.md` is 15,091 bytes (`bw-dispatch.md`, the dispatched equivalent, is 15,293). The
`bd prime` output is about 14 KB (the session-start hook's own note recorded 14.2 KB). The total
is close to 50 KB. The generic `bd prime` text also tells the agent to push, which the project git
profile forbids.

**What it cost.** At about four bytes a token, roughly 12,000 tokens at every session start, which
over 125 sessions is about 1.5 million tokens before any work. That is an estimate from byte sizes;
I did not measure tokens, and cached reads cost less than fresh ones.

**Coverage.** None.

**What remains.** Trim `bd prime` to the lines the project agrees with, and split the `/bead`
command so the verification checklist is loaded on demand.

### 24. The Windows greater-than quirk

**What happened.** In the Bash tool on Windows, a greater-than sign inside an inline `node -e`
script is taken as a shell redirect, and writes a stray file into the working directory. It left
stray files in the checkout during the review (the description's account). It recurred while this
page was written: an inline `node -e` script containing an arrow function printed nothing, which is
the same fault. No stray file was left in this worktree (`git status` showed only this page).

**What it cost.** Stray files, and rework when a script's output disappears.

**Coverage.** A `bd` memory records the quirk but does not prevent it.

**What remains.** A guard that denies `node -e` containing an unquoted greater-than sign, or a
rule that all scripts are written to files first. bw-eytq (open) is adjacent.

### 25. Metrics are slow, unfrozen and mislabelled

**What happened.** The metrics run took about five minutes because it spawned `bd comments` once per
bead (bw-pctd, closed 2026-10-31T18:45). Completed weeks are frozen only when someone runs the
report, so W43 has two rows and W44 none (bw-ftwk, open). The rework metric counts retries from
conflicts and slot waits as defects (bw-sdkc, open). The report is five minutes of standard output
(bw-xrya, open).

**What it cost.** The developer's time at the terminal and the trust in the numbers.

**Coverage.** bw-pctd (closed), bw-ftwk, bw-sdkc, bw-xrya (all open).

**What remains.** Nothing beyond those beads.

### 26. The disk breach reported at every session start was one stale reading

**What happened.** Every session start since 2026-10-20 printed `BREACH disk.free_pct`, with an age
that looked fresh. The reading was taken once, on 10-20. The breach file keeps one `as_of` for the
whole file and refreshes it whenever another report family runs
([report.js](../../scripts/metrics/report.js), `mergeAndWriteBreaches`), so the old row looked
new. The real breach lasted between one and six days; free space was 214.2 GB (11.5%) on
2026-10-31 (`disk-now.txt`). The timeline is in the
[Why section of resources.md](../design/resources.md#why-the-evidence).

**What it cost.** 157 session starts printed a false alarm, and several beads repeated it as fact.
The analysis session that preceded this page did too (see Corrections).

**Coverage.** Only the proposal in resources.md (a `measured_at` on each row, a decision this page
supports). No bead exists for scheduled measurement.

**What remains.** A bead for per-metric `measured_at`, and a scheduled measurement.

## Priorities

Of the 26 findings, these eight are worth planning first, in order.

1. **Un-defer bw-vwgq.5 (finding 7).** An infrastructure failure should never fail a bead. It is
   deferred, and it cost four relaunches in a morning.
2. **Footprint-aware dispatch (finding 1).** Nineteen conflicts and about $330 in three weeks, and
   the planning information already exists.
3. **Per-metric measured-at and a scheduled cleanup (findings 12 and 26).** One design, in
   resources.md, covers both and the leaks.
4. **Merge trust by tier (finding 17).** Five beads waited a night. This is the largest
   remaining lever on throughput and needs the human's decision.
5. **Make Hold effective (finding 19).** A small change at one line of `mergeQueue.ts`.
6. **A collaborative-bead mode (finding 3).** About $97 and two false verify failures.
7. **A follow-up list in the handoff (finding 6).** One field removes a repeated question.
8. **Dedupe auto-filed bugs and report failed metric jobs (findings 9 and 14).** Both are cheap and
   both let a failure go unnoticed for a day.

## Corrections

These are the places where the description of this review, or an earlier document, said something
the data does not support.

- **The disk breach was stale.** The claim, repeated at 157 session starts and by bw-ehyg, the
  framing of bw-dzgy and the analysis session that preceded this page, that the disk had been in breach since
  2026-10-20 was one reading from that day. Samples taken on 10-20, 10-21, 10-26 and 10-31 show 146
  to 215 GB free, and 11.5% free now. The real breach lasted between one and six days.
- **Concentration of conflicts.** Of the 19 conflict failures, 7 (not a majority) were on bw-tzap,
  bw-uczr and bw-mysd; the evening of 2026-10-30 holds 11 of the 19.
- **Hold and the merge.** The merge landed 86 seconds after Hold, not nine. Nine seconds separated the
  Merge click from the Hold click.
- **The model.** Dispatched sessions did not all run on Opus. After bw-avma merged, 52 of 53 ran on
  Sonnet.
- **Permission stops.** The scan finds 9, not 23. The 58 hook denials reproduce.
- **Human turns on the film beads.** The sessions hold 66, not 65.
- **Beads at Ready to merge for eight hours or more.** Five, not six. The sixth, bw-zwmx.4, sat
  idle in a session, not at Ready to merge. The idle time is ten hours, not sixteen.
- **Median session cost.** $1.11 per window, not $1.16.
- **Commits on `main`.** 87 since 2026-10-28 now, nine of them kit reinstalls; the description's 81
  was the count earlier in the day.
- **`npm ci` runs.** 78 `npm ci` and 4 links, 82 repair events in all.
- **Follow-up questions.** Five messages match, not six.
- **Statuses.** bw-zeev, bw-kfsb, bw-dajd and bw-jktu are closed; the description listed some as in
  progress.
- **resources.md quotes the human.** The last paragraph of its Why section quotes four of the
  human's turns. This page's rule is that no transcript is quoted. That paragraph should be
  reduced to counts.
