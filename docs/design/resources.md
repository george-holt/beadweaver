# Resource measurement and management

*(design, not built)*

This page describes how Beadweaver should keep track of what its own activities consume, how it
should decide whether a new activity may start, and how it should clean up after activities that
have finished or died. It was written on 2026-10-31 after a review of every session and bead from
the preceding three days. The evidence that review produced is collected in the
[Why](#why-the-evidence) section at the end, so that the design can be checked against it.

In product terms, this page belongs to the second of the two levers described in
[product.md](product.md#goals): guardrails against wasteful use of resources. The same page also
says that Beadweaver has to work in two very different settings, a single developer's machine and
a company's metered cloud. Whatever is designed here has to serve both.

## 1. The problem

### 1.1 What "resources" means here

Beadweaver starts work on the developer's behalf and that work consumes things that run out. The
ones that matter today are:

- **Claude quota.** The developer's claude.ai plan allows a certain amount of use per five-hour
  window and per week. Every dispatched session draws on it.
- **Concurrent sessions.** Each session is a Claude Code process with a VS Code terminal. Too
  many at once and the machine slows down, the quota drains faster, and the user loses track.
- **Memory.** A full test run launches its own VS Code instance. Several at once caused the
  memory spike of 2026-10-20 that first made this a problem.
- **Disk.** Every bead gets a worktree, every merge gets a temporary checkout to test in, every
  test run gets temporary folders, and every recording session leaves files behind.
- **Shared, single-owner things.** The main checkout, the `main` branch, and the bead store can
  each be used by one activity at a time without risk.

### 1.2 What exists today

Beadweaver already limits four of these resources, but each limit was built on its own, at the
moment that resource became a problem, with its own settings and its own code. The table lists
each one and the bug it had in the three days under review.

| resource | how it is limited today | what went wrong in the review window |
|---|---|---|
| Claude quota | capacity meters with a reserve, and a wait queue for beads that would exceed it (epic bw-hjrn; [capacity.ts](../../src/dispatch/capacity.ts), [waitQueue.ts](../../src/dispatch/waitQueue.ts)) | after the developer switched accounts, the meters kept showing the previous account's reading (bw-ygab) |
| concurrent sessions | the `beadweaver.lite.maxSessions` setting ([preferences.ts](../../src/dispatch/preferences.ts)) | a second cap, `sessionCap` in the project settings file, once overrode it unseen (Start preview showed 30 while Settings showed 8); removed, the setting is read at user scope only (bw-yava) |
| memory | a machine-wide limit of two test "slots": a test run must hold one before it starts, first come first served ([scripts/test-slot.js](../../scripts/test-slot.js)) | four merge-queue verifications waited for a slot longer than the ten-minute verify timeout. Each was recorded as if the bead's code had failed, so each bead was sent back to a session, relaunched, and needed the user's attention |
| disk | thresholds that are evaluated when someone runs `npm run metrics -- --disk` ([scripts/metrics/disk.js](../../scripts/metrics/disk.js)) | the disk was measured once, on 2026-10-20. Each of the next 157 session starts reported that reading as if it were current, and three beads repeated it as fact |

Beyond these four, there is a group of activities that Beadweaver starts but does not track at
all. Nobody records that they began, what they created, or whether they finished. They are:

- the temporary checkout the merge queue creates for each bead it tests;
- the shadow and interval test runs that execute heavy test tiers after a merge;
- `npm run promote`, which builds and installs the extension;
- demo and screenshot captures;
- the close-out agents that gather evidence for an epic;
- the capacity probe that runs `claude` every two minutes;
- the guard-friction check and the host collector, which are background metrics jobs;
- the steward's cleanup script, which lives outside the repository.

This untracked group is where the leaks come from. On 2026-10-31 there were 41 leftover verify
checkouts using 7 GB, and 1,245 leftover temporary folders. Of those folders, 789 were created
between 2026-10-20 and 10-22 and were never removed, because the only thing that ever swept them
was a one-off script that stopped running after 10-21. Three Dolt database servers were running
when only one store was live. The developer had to kill frozen hook processes and orphaned
servers by hand.

### 1.3 The pattern behind the bugs

The four limits and the leaks share one cause. Each resource limit was added in isolation, in
response to one incident, and three things were left out every time:

1. **There is no record of what is currently running.** Nothing can list the activities
   Beadweaver has started, so nothing can tell which of them is holding a slot, which has died
   and left files behind, or how many were running when a bead was launched.
2. **There is no shared idea of a stale measurement.** A number is read and displayed without
   any indication of when it was measured. That is how an eleven-day-old disk reading was
   reported as hours old.
3. **There is no scheduled follow-up.** Cleanup happens when a user notices a problem, or when
   the next bead is claimed, not on a timer. Measurements happen when a user runs a command.

The result is that Beadweaver is good at starting work quickly and poor at keeping the machine in
a state where that work can continue. The fix is not another limit. It is the three missing
pieces above, built once and shared by every limit.

## 2. Scope and non-goals

### 2.1 What this design covers

Every activity that Beadweaver itself starts is in scope. That includes a bead session in all
its forms (launch, relaunch, resume and retry), a verification after a handoff, a "Verify now"
requested by the user, a merge-queue pass and the temporary checkout it tests in, a post-merge
test on `main`, a shadow or interval test tier, a bisect to find a culprit commit, a promote, a
capacity probe, a close-out agent, a demo or screenshot capture, the guard-friction check, the
host collector, and the cleanup job itself.

For each of these the design requires three things: that it is recorded when it starts, that it
declares what it needs before it starts, and that it is cleaned up if it dies.

### 2.2 What this design deliberately leaves out

- **Measuring CPU time per activity.** Per *kind* of work it is measured (bw-ykfx, section 3.2.1);
  per individual activity it is not, because a process that starts and ends between two samples
  is never seen and Windows gives no per-activity accounting. Test slots and the by-kind figures
  serve as the proxy until a measurement shows the proxy is wrong (bw-eawb).
- **Preempting running work, or scheduling by cost.** The demand does not justify it. All of
  the dispatcher's test runs in the review window added up to about 137 minutes over three days,
  with a median of 1.4 minutes per run. The problem is that runs collide and then fail silently,
  not that there are too many of them.
- **Controlling what happens inside a session.** A session's own test runs continue to go
  through the slot lock, behind the merge queue's runs by default (section 5.2), and that is all. The
  agent owns its session.
- **A second scheduler next to the merge queue.** Admission, described in section 5, is a
  function that the launcher and the queue call before they start something. It is not a
  process that runs them.

## 3. Resources and budgets

### 3.1 The vocabulary

Two words carry most of this page and are worth defining.

A **measurement** is a number about a resource, taken at a known time by a known component. Free
disk space is a measurement. So is the count of live sessions.

A **budget** is a limit that an admission decision can compare a measurement against. "No new
test run below 10% free disk" is a budget. A measurement without a budget is still useful, but
only for display; it cannot stop anything.

### 3.2 One table for every resource

The table gives, for each resource, how it is measured, who measures it and how often, when the
measurement is considered stale, and what budget applies.

| resource | how it is measured | by whom, how often | stale after | budget |
|---|---|---|---|---|
| Claude quota (five-hour window and week) | `rate_limit_event` lines from sessions, and a probe through the SDK | the capacity poll, every 2 minutes ([extension.ts](../../src/extension.ts), `CAPACITY_POLL_MS`) | three missed polls | the reserve settings that already exist (bw-hjrn.7); nothing changes here |
| session seats | the number of live session activities in the ledger (section 4) | the ledger, on every change | never, because it is derived rather than sampled | one cap, `beadweaver.lite.maxSessions` read at user scope (bw-yava) |
| test slots | the slot lock files in the git common directory | test-slot.js, when a slot is taken or released | a holder whose process no longer exists | the slot count, with one slot reserved for the dispatcher's own runs (section 5) |
| memory | free physical memory and committed memory | the host sample, every 15 seconds ([host-sample.js](../../scripts/metrics/host-sample.js)) | 2 minutes | a floor below which no new test run or session starts. The default should express the same intent as the two slots: at most two VS Code test hosts at once |
| disk | free space on the project's drive, and the size of each known location listed in [delivery-metrics.md](delivery-metrics.md#disk-bw-ezas) | free space from the host sample every 5 minutes; location sizes once a day, after the cleanup job runs | free space after 15 minutes; sizes after 2 days | a floor: no new verify checkout, bead worktree or capture below 10% free, and the cleanup job runs before the refusal is final |
| the main checkout and the `main` branch | a lock held by the running merge-queue pass | the merge queue | a holder whose process no longer exists | one holder at a time, which is already the case |
| the bead store | whether the Dolt server is alive, and which store a given worktree resolves to | the reconciler's check from bw-nakg, once per pass | one pass | this is a health gate rather than a budget: an activity that needs `bd` does not start while the store it would reach is the wrong one |

### 3.2.1 What is measured today, and what is missing (bw-ykfx)

*(built: the by-kind load; the gaps below are not)*

Written 2026-12-09, after the user asked what Beadweaver costs the computer. The evidence that
day: bead store writes at a p95 of 141,566 ms against a limit of 1,000 ms, a local form at
2,123 ms against 100 ms, and 5 leaked worktrees. That points at contention between concurrent
sessions and test runs; until the by-kind load existed nothing could say which.

**Measured today**

| what | by | where it is read |
|---|---|---|
| machine memory: available, committed, commit limit | host sample every 15 s | `npm run metrics:host` ([host.js](../../scripts/metrics/host.js)) |
| machine processor: total, and the busiest single core | host sample | `npm run metrics:host` |
| disk queue length (whole machine) | host sample | `npm run metrics:host` |
| processes named claude, Code and node: count and working set | host sample | `npm run metrics:host` |
| test slots held now, and by which bead worktree | host sample, from [test-slot.js](../../scripts/test-slot.js) | `npm run metrics:host` |
| **processor time, I/O bytes, memory and process count by kind of work** (test runs, agent sessions, bead store, cockpit, everything else) | host sample, from the process table (bw-ykfx) | `npm run metrics:load` ([load.js](../../scripts/metrics/load.js)) |
| **busiest and overloaded 5-minute periods, and what was running** | `npm run metrics:load` | same |
| **the sampler's own cost** | host sample (PowerShell and collector cpu) | same |
| free disk and the size of known locations, leaked worktrees | `npm run metrics -- --disk` | [disk.js](../../scripts/metrics/disk.js); a one-off run, not a series |
| bead store write latency, local form latency | [bdWrites.js](../../scripts/metrics/bdWrites.js), [latency.js](../../scripts/metrics/latency.js) | `npm run metrics -- --bd-writes`, `--latency` |
| extension-host event-loop delay | [eventLoop.js](../../scripts/metrics/eventLoop.js) | `npm run metrics -- --event-loop` |
| test-slot waits and holds | [slots.js](../../scripts/metrics/slots.js) | `npm run metrics` |
| launch latency by number of sessions open | host.js | `npm run metrics:host` |

**How the by-kind load is made.** Each sample also reads the process table (Windows
`Win32_Process`: process id, parent, name, cumulative processor time, I/O bytes, working set; never
the command line). A process is a *test* if it, or an ancestor, holds a test slot (every test run
does); otherwise the nearest of itself and its ancestors decides: `claude` is a *session*, `dolt` and
`bd` the *bead store*, VS Code the *cockpit*; anything else is *everything else*. The sample
records, for each kind, the processor time and I/O used since the previous sample, plus memory and
process count now. Process names are used to sort and then dropped. The figures are a floor: a
process that starts and ends between two samples (most `bd` calls) is not seen, so the bead store's
processor time is the Dolt server's, not the sum of its callers'. I/O is Windows's read and write
byte counts, which include pipes and network as well as disk.

**Still missing**

- **Disk activity as a rate on the disk itself.** Only a whole-machine queue length and the
  per-kind I/O bytes exist; per-kind figures cannot say whether the disk was the bottleneck.
- **Per-activity attribution.** The report splits by kind, not by bead or by activity; that needs
  the ledger of section 4 *(not built)*.
- **Short-lived processes.** Sampling every 15 s misses `bd` calls and other quick commands, which
  is exactly the work behind the bead store write latency. Closing it needs an event source (ETW
  process-start tracing) or a wrapper, and costs more than the sampler does.
- **Which activity caused a stall.** The p95 of 141,566 ms is a latency, not a load; the report
  names what was running in an overloaded period, which narrows it, but does not link a slow write
  to a process. bw-ywjd (demo and Verify-now runs counted as real actions) and bw-axfv (CPU profile of
  extension-host stalls) are the follow-ups.
- **A day-long series on disk usage and the cleanup job's effect**, which waits on increment 1 of
  section 8.

The sampler's cost is in the report's last line, so a change that makes it expensive is visible.

### 3.3 Every measurement carries the time it was taken

This is the first of the two rules this page asks future work to keep.

Today the breach file, `~/.beadweaver/metrics/breaches.json`, has a single `as_of` timestamp for
the whole file. Whenever any report family runs, it rewrites that timestamp and carries forward
the rows it did not evaluate ([report.js](../../scripts/metrics/report.js),
`mergeAndWriteBreaches`). The session-start alert then prints that one file-level age next to
every row ([session-alert.js](../../scripts/metrics/session-alert.js), `breachLines`). This is
how a disk reading from 2026-10-20 was printed as "10 hours ago" on 2026-10-31: another report
had run that morning and refreshed the file's timestamp.

Under this design, each measurement row records its own `measured_at`, and every place that
displays a measurement shows the age of that measurement, not the age of the file. If the age
exceeds the resource's stale-after value, the display says so plainly. More importantly, an
admission decision never uses a stale measurement as if it were current. It treats the value as
unknown, and either re-measures on the spot (cheap for disk and memory) or waits for the next
scheduled measurement (quota).

## 4. The activity ledger

### 4.1 What a ledger is for

The ledger is the record of what is running that section 1.3 found missing. It is a list of
activities, one entry each, that is written to when an activity starts, changes, or ends. From
it, anyone, user or agent, can answer questions that have no answer today: What is the machine
doing right now, and for which bead? Which activity is holding the test slot that another is
waiting for? What was cleaned up last night, and how much space did it free? How many sessions
were running when this bead launched? Which activities died without ever ending?

### 4.2 Where it lives

Beadweaver already keeps an event log per bead, written as comments on the bead itself
([conventions.md, "Event log"](conventions.md#event-log-bw-vayz1)). Activities that belong to a
bead, such as its sessions and its verifications, are recorded there, as new event kinds.
Activities that belong to no bead, such as the host collector or a promote, go into a sibling
file, `~/.beadweaver/activities.jsonl` (or the equivalent under `BEADWEAVER_HOME`). Both use the
same record shape so that a single reader can list both.

### 4.3 The record

```
activity {
  id, kind,                 // session | verify | queue-pass | verify-checkout | main-test | shadow |
                            // interval | bisect | promote | probe | closeout-agent | capture |
                            // guard-check | collector | reaper
  bead,                     // the bead id, or null for activities that belong to none
  started_at, ended_at,
  outcome,                  // passed | failed | infra | killed | reaped
  pids: [],                 // every process the activity owns, appended as each is spawned
  leases: [],               // paths the activity created and must remove when it ends
  claims: { seats, slots, disk_bytes, quota_share },   // what admission granted it
  cost,                     // dollars and tokens where known (sessions, agents, probes)
  source                    // what started it: dispatcher | reconciler | queue | user | timer
}
```

A **lease** is a promise about a path. When an activity creates a temporary checkout, a worktree
or a scratch folder, it first records the path as a lease. The lease says: this path exists
because of me, and I will remove it when I am done. If the activity dies first, the lease is how
the cleanup job knows the path is safe to remove and whose it was.

### 4.4 The rules

**Register before starting; lease before creating.** The activity's record must exist before its
first process is spawned, and each temporary path must be added to `leases` before the path is
created on disk. If the activity crashes between those two steps, at most one orphan path can
result, and the cleanup job can find it by reading the record. Compare this with today, where a
verify that dies mid-run leaves a 270 MB checkout that nothing knows about.

**A lease is released only by its holder or by the cleanup job.** Releasing a lease means
removing the path and recording the removal, with the number of bytes freed. That way the nightly
cleanup can report a figure, rather than silently doing or not doing its work.

**The cleanup job runs on a schedule, inside the extension host, and asks no one.** On each pass
it releases leases whose owning process is gone; removes `bw-*` temporary folders and verify
checkouts older than 24 hours that no live activity leases; stops Dolt servers that no activity
owns; prunes git worktrees whose directory has disappeared; and writes one `reaper` activity
recording what it removed and how much space it freed. The kit's existing claim-time sweep
([kit/hooks/bd-retire-workspaces.js](../../kit/hooks/bd-retire-workspaces.js)) keeps running when
a bead is claimed; the cleanup job is the scheduled path that sweep never had. The current
`removeStaleCheckouts` in [verifyWorkspace.ts](../../src/dispatch/verifyWorkspace.ts), which only
runs when the next verify happens to start, is retired in favour of the job.

**Cost is added up, never overwritten.** A bead's recorded spend is the sum of all its session
activities. Today the record holds only the last session's figure (bw-zasd), so a bead that was
relaunched three times looks a third as expensive as it was. The ledger is the source of the sum.

**Nothing inside a session is an activity.** A session's own tool calls, test runs and
subagents belong to the agent running it. The ledger sees one `session` record with its process
ids and its leases, and nothing finer.

## 5. Admission

### 5.1 One question, three answers

Admission is the decision of whether an activity may start now. Today that decision is made in
several places with different rules: the launcher checks the session cap, the wait queue checks
quota, test-slot.js checks slots, and nothing checks disk at all. This design replaces them with
a single function that everything calls before starting an activity:

```
admit(request) -> { go }
               |  { wait, behind: <activity id>, reason }
               |  { refuse, reason }

request = { kind, bead, needs: { seats, slots, disk_bytes, quota }, priority }
```

The three answers mean what they say. *Go* means start now. *Wait* means the activity is
recorded in a waiting state and will be started when the thing it is behind finishes. *Refuse*
means it will not start until something changes, and the reason says what.

### 5.2 How the decision is made

**Budgets are checked in a fixed order**, and the first one that fails supplies the reason: store
health, then the disk floor, then the quota reserve, then session seats, then test slots, then the
memory floor. The order puts the things that would break the activity outright before the things
that would merely slow it down.

**A stale measurement counts as unknown.** For disk and memory, admission re-measures on the spot
because that is cheap. For quota it waits for the next poll rather than guess.

**Waits are visible.** When the answer is *wait*, the activity's record is created in state
`waiting` with the id of what it is behind. The cockpit can then show "verification of bw-x,
waiting for a test slot behind bw-y". Today the same situation is a silent countdown inside the
test-slot lock that ends, ten minutes later, in a failure charged to the bead. The dispatch
model's existing `dispatch-queued` label and `dispatch_wait_reason` field become the bead-facing
view of the same ledger record.

**Priority decides who goes first when several wait.** From highest to lowest: the merge queue's
verification of a bead that is already at Ready to merge; verification after a handoff; the
post-merge test on `main` and a bisect; a session launch; shadow and interval tiers; captures and
promote; probes and collectors. One of the test slots is reserved for the first three classes.
This guarantees that a session's own `npm test` can never hold both slots against the queue.
Sessions take the remaining slot first come first served, exactly as they do today.

*As built (bw-unfy.7, default changed by bw-hmmn):* the reserved slot is *(not built)*. The
test-slot lock (`scripts/test-slot.js` `classGroup`, `nextWaiter`) orders waiters in three groups:
**merging** (the queue's rerun and the main baseline), **sessions** (a session's own runs and
verification after a handoff) and **background** (shadow, interval and full-pass runs). Background
waiters wait while anything else waits anywhere on the machine. Between merging and sessions the
project's `testPriority` decides, and its default is `merging` (the user's call, 2026-12-05): a
merge's verification goes first, then a session's, then background runs. A session that has waited
more than 5 minutes still takes the next slot, so a busy queue cannot starve it. `sessions` (the
mirror, a 15-minute bound for merges) and `balanced` (first come, first served) stay selectable. A
running test is never stopped for a higher-priority waiter (section 2.2).

### 5.3 An infrastructure failure is never the bead's failure

This is the second rule this page asks future work to keep.

When a verification cannot get a slot in time, when a dependency repair fails, when the VS Code
download times out, or when a temporary checkout cannot be created, nothing is known about the
bead's code. Under this design the activity ends with the outcome `infra`, is put back at the
front of its priority class, and runs again once. Only a second `infra` outcome in a row reaches
the user, and it does so as an infrastructure problem in the machine row, not as a Needs You row
on the bead.

This generalises bw-vwgq.5, which proposed the same for merge-queue reruns and was deferred. The
review window shows why it should not stay deferred: four beads were sent back, relaunched and
touched by the user because a slot was busy, and the rework metric counted each one as a defect.

### 5.4 Refusal is rare

Only the disk floor and store health can produce *refuse*. Everything else produces *wait*. A
refusal is recorded as a breach together with the measurement that caused it, so the user sees
"refused: 9.2% free, measured 3 minutes ago" rather than a bead that simply does not start.

### 5.5 Where the validation queue went

An earlier discussion asked whether Beadweaver should have a separate validation queue, a stage
that owns all test runs. Under this design that idea becomes two smaller things rather than a
component.

First, the reserved slot and the priority order above already give the dispatcher's
verifications precedence over everything else and guarantee they never die waiting. That was the
main thing a queue would have bought.

Second, there is still duplicated work: a bead's branch gets a full test pass when its session
hands off, and another when the user clicks Merge, often minutes apart and on an unchanged
branch. This is removed by recording the result of each verification against the pair (branch
tip, `main` tip). If neither tip has moved by the time the queue picks the bead up, the queue
skips its own rerun and uses the recorded result. That record is simply the verify activity's
outcome, so it already lives in the ledger.

### 5.6 What admission replaces

The session-cap check in the launcher; the reason strings in the over-cap wait queue; the
waiting loop inside test-slot.js, for dispatcher-started runs; and the toast that says "origin
is ahead; local main checkout has local changes" (bw-dkue), which becomes a store-health refusal
that names the file blocking the fast-forward.

## 6. What the user sees

- **A machine row in the Dispatch strip.** It shows sessions running against the cap, which
  beads hold test slots, free disk and free memory each with the time they were measured, and
  how many activities are waiting. Clicking it opens a ledger view: every live activity with its
  kind, bead, age, claims and leases, plus the last cleanup pass and what it freed.
- **Breaches show the measurement's age.** A breach older than its stale-after is labelled
  stale, not presented as current. This applies to the status bar (bw-mqwq), the session-start
  hook, and the Metrics panel (bw-xrya.8).
- **A waiting session says so in its own transcript.** The dispatcher's prompt names the wait
  and the activity it is behind, so a user who opens the session is not told the bead is working
  when it is in fact queued.

## 7. The two regimes

[product.md](product.md#goals) says Beadweaver must serve a single developer's machine and a
company's metered cloud. The ledger and the admission function are identical in both. Only the
sources of the budget numbers differ.

| budget | local machine | corporate cloud |
|---|---|---|
| quota | the developer's claude.ai plan windows, probed | metered spend against a team allowance, read from the provider |
| seats | one machine's cap | a per-user or per-team cap set by policy |
| slots and memory | this machine's host samples | the free capacity of a runner pool |
| disk | this drive | the runner's workspace quota |

Each budget source is one small adapter exposing `measure()` and a `stale_after` value. The
admission function never knows which regime it is running in. As a consequence, nothing in
sections 4 or 5 may read a Windows path, a plan name or a drive letter directly.

## 8. Sequence and acceptance

The work splits into four increments. Each is usable on its own and each has a test that can be
observed rather than asserted. The order follows leverage: the first two remove a daily cost
using scripts and small changes to the extension host; the third needs the ledger to exist; the
fourth is the dial that the earlier three were measured for.

**Increment 1: ledger, leases and the cleanup job.** Activities are recorded, leases are
released, and the cleanup job runs on a timer. It is accepted when a verification killed mid-run
leaves no checkout behind after the next cleanup pass; when the count of `bw-*` temporary folders
stays below one day's production for a week; when the number of Dolt processes equals the number
of live stores; when `disk.leaked_worktrees` is measured on every pass and reads zero for a week;
and when every breach row shows its own measured-at and the session-start hook prints it. This
increment absorbs bw-dzgy, the follow-ups to bw-tzrz, bw-ftwk (freezing metric weeks on the same
timer) and bw-zasd.

**Increment 2: one admission call** over seats, slots, the disk floor and quota, with visible
waits and `infra` outcomes. It is accepted when, for a week, no verification ends with "waiting
for a test slot" recorded as the bead's failure; when every wait appears as a row that names what
it is behind; and when bw-zeev's cap is the only cap. This increment absorbs bw-vwgq.5, bw-zeev,
bw-dkue and the pause rule from bw-hjrn.11.

**Increment 3: verified-at records**, and the queue skipping a rerun when nothing has moved. It
is accepted when a bead whose branch tip and `main` tip match its handoff verification merges
without a second test pass, and when merge-queue test minutes per landed bead fall by the share
that was measured as duplicate.

**Increment 4: the concurrency dial and bounded sessions read the ledger** (bw-hjrn.17,
bw-tjvy). The number of sessions running at launch and each session's wall time come from
activity records instead of from new sampling code. It is accepted when the capacity meter's
recommendation cites ledger rows.

Three questions are left open for `/plan-epic`. Should the ledger file be kept per project or
per home directory? Per home is proposed, because slots and disk are properties of the machine,
not the project. May the cleanup job stop a Dolt server it did not start? Yes is proposed, but
only after bw-nakg's check confirms the worktree does not depend on it. Should the reserved test
slot be a third slot, or one of the existing two? One of the two is proposed, because the memory
floor, not the slot count, is the real limit.

## Decisions this page would add

These two entries are drafted in the kit's [entry format](../../.claude/kit/DECISIONS.md). They
are not yet in the decision log; the `/plan-epic` run for the epic that builds this page writes
them. Both pass the three-part test: a capable agent could plausibly undo either to simplify the
code, and the reason for each is not recoverable from the code itself.

**A measurement carries its own measured-at, and a stale measurement is unknown, never
current.**
*Why.* A single file-level timestamp allowed an eleven-day-old disk reading to be printed as
hours old at 157 session starts, and three beads repeated it as fact.
*Rejected.* Re-measuring on every read, because sizing the disk locations is too slow; trusting
the file's timestamp, which is the defect itself.
*Kind.* contract.
*Applies to.* breaches.json, the session-start hook, the status bar, the Metrics panel, and the
admission function.
*Revisit if.* every producer measures on the same timer, so that file age and row age can no
longer differ.

**An infrastructure failure never fails a bead.**
*Why.* In three days, four beads were sent back to a session, relaunched and touched by the user
because a test slot was busy. The bead's code was green each time, and the rework metric counted
each case as a defect.
*Rejected.* Raising the timeout, which hides the contention; adding slots, because the memory
spike of 2026-10-20 is the reason there are two.
*Kind.* contract.
*Applies to.* verification, the merge queue, retry, and the failure-class report.
*Revisit if.* `infra` outcomes exceed one per day for a week, which would mean admission is not
preventing the cause.

## Why (the evidence)

All figures were measured on 2026-10-31 over the period 2026-10-28 to 2026-10-31, unless a
different date is given. The full evidence, with each finding's citation, cost and the bead that
covers it, is in the [inefficiency review of 2026-10-31](../metrics/inefficiency-review-2026-10-31.md)
(bw-xysq); this section summarises the parts that bear on resources. Where the review corrects a
figure here, the review is right.

**Four limits, four bugs.** bw-ygab (meters after an account switch); bw-zeev (two session caps,
one unread); the slot timeouts on bw-vftd, bw-zwmx.4, bw-mxvu and bw-msxj.4, whose verify events
read `rerun: npm test exit -1 ... waiting for a test slot`; and the stale disk breach described
below.

**Slot contention.** The dispatcher ran 64 test runs in the window. 22 of them overlapped another
run, and as many as five ran at once against the two slots. The busiest hour had eleven. The
total was about 137 minutes of test time with a median of 1.4 minutes per run, which is why this
page treats the constraint as contention rather than volume.

**The stale disk reading.** `npm run metrics -- --disk` ran on 2026-10-20 and found 107 GB free,
or 5.7%. Samples taken by the steward and by individual sessions show 150 GB free that evening,
between 146 and 158 GB on 10-21, 215 GB on 10-26, and 214 GB (11.5%) on 10-31. The breach file
kept the 10-20 row while other report families rewrote its `as_of`. 157 session starts printed
`BREACH disk.free_pct: 5.44` with an age that looked fresh. bw-ehyg, the framing of bw-dzgy, and
the inefficiency review of 2026-10-31 all repeated it. The real breach lasted somewhere between
one and six days.

**Leaks.** 41 `bw-verify-*` checkouts (7.1 GB), 25 of them still registered as git worktrees;
1,245 `bw-*` temporary folders, of which 789 were created between 2026-10-20 and 10-22 and never
swept. The steward's cleanup script (`~/.beadweaver/steward/cleanup.js`, outside the repository)
freed 49.8 GB once on 10-20 and has not run since 10-21. The `%TEMP%\claude` scratchpad folder
grew from 1.4 GB to 12.3 GB in eleven days. Three Dolt servers were running with one live store.

**Dependency repair.** 82 `npm ci` runs in new worktrees, at about 20 seconds each, because the
main checkout's `node_modules` was emptied on 2026-10-29 and the junction that normally shares it
could not be used.

**Unaccounted activities.** Shadow runs were built (bw-atnb) but never ran, because no setting
turned them on (bw-ujmq). The guard-friction check has failed since 2026-10-30 with
`spawn ENAMETOOLONG`, and nothing reported the failure. The host collector is not running on this
machine.

**User attention spent on resource failures.** Quoting the window's main-session transcripts:
"is this still running?", "stop it and retry from a shorter path", "please kill the project's
frozen hooks and orphaned dolt servers", and "what's the limit on beads executing right now?".
