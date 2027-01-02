# Bead conventions (the shared contract)

[Spec index](index.md) · Rationale:
[decisions/product.md](../decisions/archive/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)
· Source: [v2 §Bead lifecycle](source/technical-design-v2.md#bead-lifecycle),
[§Contention](source/technical-design-v2.md#contention-footprints-and-pools) (footprints shelved, see [Footprints](#footprints-shelved)),
[§Polecat formulas](source/technical-design-v2.md#polecat-formulas)

*(partly built — `src/dispatch/conventions.ts` names the labels and keys;
`src/dispatch/eligibility.ts` checks eligibility; `src/dispatch/launcher.ts` launches and takes over; `scripts/dispatch/handoff.js` writes
the handoff metadata; stall, verify and merge-watch do not exist yet)*

Both backends read and write the same bead state, so moving from lite to Gas City changes
nothing in the data. **These conventions are the contract; backends differ only in what
executes them.** Everything here lives in `bd` (status, labels, metadata) — no side database.

## Lifecycle

Every dispatched bead carries exactly one `dispatch-*` label, set only by the dispatcher (lite:
the extension and its project hooks; Gas City: the pack's orders and formula steps). One exception sets a
`dispatch-*` label itself: a manual `/bead` claim stamps `dispatch-running` and `dispatch_session`, exactly as a
sling does, so the bead follows the same lifecycle from there
([Manual claims join the lifecycle](#manual-claims-join-the-lifecycle-bw-eptd6)). `dispatch-human` and
`dispatch-submitted` are gone (bw-eptd.6): nothing writes them, and the reconciler migrates a bead still carrying
either to `dispatch-running` (R10, [Reconcile](#reconcile-lite-bw-rzuv1)).

**Open question (bw-qygp.1, PROPOSED — nothing built or changed here yet):** whether Gas City, or a small
out-of-process daemon, should own this lifecycle instead of the in-host reconciler below, so verify and merge can
progress with VS Code closed. The spike's own recommendation is not to adopt Gas City as owner (it restarts killed
sessions but doesn't see the bead half of the lifecycle, has no verify-before-close gate and no supported
ask-the-user mode, and is unsupported on native Windows) — keep the in-host reconciler, and for the Gas backend use
Gas City only as the session runner with Beadweaver's verify gate and merge queue staying the arbiter of terminal
state. Still open for the user to decide. [Decision](../decisions/archive/product.md#who-owns-the-dispatch-lifecycle-keep-the-lite-reconciler-gas-city-runs-sessions-only-proposed-2026-10-09-bw-qygp1).

**One lifecycle for every bead, whoever started its session (epic bw-eptd, written by bw-eptd.3;
[decision](../decisions.md#the-dispatch-lifecycle-is-one-statelabelverb-contract-built-bead-by-bead-2026-10-0311-bw-napq-bw-dafz-bw-rdcs1-bw-rdcs14-bw-vczt1-bw-vczt2-bw-qrwj-bw-vcua-bw-rdcs19-bw-vsnu-bw-zfkb5-bw-dzsp-bw-zywh4-bw-rdcs8-bw-rdcs9)).**
The target the epic builds toward; a row or clause marked *(not built)* is flipped by the child named.

**What the user sees: three groups, five verbs (D4, bw-eptd.7;
[decision](../decisions.md#the-dispatch-lifecycle-is-one-statelabelverb-contract-built-bead-by-bead-2026-10-0311-bw-napq-bw-dafz-bw-rdcs1-bw-rdcs14-bw-vczt1-bw-vczt2-bw-qrwj-bw-vcua-bw-rdcs19-bw-vsnu-bw-zfkb5-bw-dzsp-bw-zywh4-bw-rdcs8-bw-rdcs9)).**
Every view that groups beads — Needs the user, the Dispatch panel's Now tab, the Active Beads tree, the Graph — shows a
slung bead in one of three groups (`visibleGroupOf` in [model/dispatch.ts](../../src/dispatch/model/dispatch.ts)):
**Working** (Queued, Running, Verifying, Merging, Parked), **Waiting on the user** with a reason (`question`, `blocked`,
`checks-failed`, `criteria-unmet`, `conflict`, `permission`, `loop-stopped` (the agent's validation loop spent its failed rounds or hit
the same cause again, bw-tfwx.9; [validation-loop.md](validation-loop.md)), `timed-out` (the checks ran past their time limit with
no test seen failing, bw-sxng), or `ready-to-merge` for a `dispatch-needs-merge` bead;
`waitingOnYouReasonOf`), and **Done** (landed). Every Waiting-on-the-user reason offers the same five verbs from the one
`VERB_TABLE` ([beadContext.ts](../../src/views/beadContext.ts)): **Show Session** brings the bead's own session forward (its
next handoff is verified, since verify follows a fresh handoff, not a label); **Verify now** re-checks the current
handoff and branch with no session (`recheckBead`, [verifyWorkspace.ts](../../src/dispatch/verifyWorkspace.ts));
**Merge**; **Set aside**; **Hold**. The labels in the table below are unchanged underneath — the merge queue and the
merge gate still key on `dispatch-needs-merge` — so the groups are presentation over the same facts. Answer
(*Input needed…*), *Send back…*, Retry and *Connect…* are gone, with the one-answer box and `claude -p` background
mode (bw-eptd.7).

```mermaid
flowchart LR
  subgraph Working
    Queued --> Running --> Verifying
    Merging
    Parked
  end
  subgraph WaitingOnYou["Waiting on the user (+reason)"]
    question
    blocked
    checksFailed["checks-failed"]
    conflict
    permission
    readyToMerge["ready-to-merge"]
  end
  subgraph Done
    Landed
  end
  Running -- "session waits at its prompt" --> question
  Verifying -- "checks pass" --> readyToMerge
  Verifying -- "checks fail / blocked" --> checksFailed
  WaitingOnYou -- "Show Session: a fresh handoff" --> Verifying
  WaitingOnYou -- "Verify now" --> Verifying
  WaitingOnYou -- "Merge" --> Merging
  Merging --> Landed
  Merging -- "main red the same way" --> Parked
  Merging -- "budget spent" --> conflict
```

Every Waiting-on-you reason: **Show Session · Verify now · Merge · Set aside · Hold**. The label-level detail follows.

| state | bd status | label | session slot | eligible | leaves by |
|---|---|---|---|---|---|
| Human-only | open | `human-only` | no | no | never slung: *Start* refuses it with "human-only: work it with /bead" and *Start Epic* skips it and names it in its summary (bw-jbnb.9); a user works it with `/bead`, or removes the label |
| Eligible | open | — | no | yes | dispatcher launches it, the user runs *Start & show* (a sling whose session terminal is shown at once), or a manual `/bead` claim stamps it Running ([Manual claims](#manual-claims-join-the-lifecycle-bw-eptd6)) |
| Deferred | deferred | — | no | no | "later" from *Set aside…*: a date passes (bd wakes it on its own) or the user runs *Undefer* (the plain Issues view; `bd undefer`) |
| Queued | in_progress | `dispatch-queued` | no | no | [the wait queue](#wait-queue-bw-hjrn3) starts it once a session slot frees (unless it joined Needs You first, past `beadweaver.dispatch.waitAlertMinutes`) |
| Running | in_progress | `dispatch-running` | yes | no | its session hands off (→ Verifying: a handoff newer than the last verify record is verified whatever the label, [Verify](#verify)); its live session waits at its prompt (→ Waiting on the user, `question`, reconciler R8); a missed exit is caught by [Reconcile](#reconcile-lite-bw-rzuv1) |
| Waiting on you | in_progress | `dispatch-waiting` + metadata `waiting_reason` (`question` \| `blocked` \| `checks-failed` \| `conflict` \| `permission`) | yes while its session is live, else no | no | `question` with a live session: the session's next turn (→ Running, R8). Otherwise one of the five verbs (bw-eptd.7): *Show Session* (the user answers in the bead's own session; its fresh handoff → Verifying), *Verify now* (re-check as it stands, no session → Ready to merge or Waiting on you), *Merge* (with override for `checks-failed`, → Merging, [Retry](#retry-bw-rdcs5)), *Set aside…*, or *Hold*. A failed check goes back into the live session first, or resumes it in a hidden terminal, straight from Verifying without passing through here (→ Running, bw-eptd.4, bw-xncg.3); the merge queue's conflicts and post-merge test failures reach Waiting on you only once their own budget is spent (bw-eptd.8); `permission` is not written yet *(not built)* |
| Verifying | in_progress | `dispatch-verifying` | while its session is live | no | the four verify checks finish: → Ready to merge; a failure with retry budget left and a session to send it to → Running directly, never through Waiting on the user (bw-xncg.3, [Retry](#retry-bw-rdcs5)); otherwise → Waiting on the user with the reason ([Verify](#verify)) |
| Ready to merge | in_progress | `dispatch-needs-merge` | while its session is live | no | the user merges (→ Merging); or rejects at *Merge…* or uses *Show Session* to give new instructions in the bead's own session, whose fresh handoff is verified again (→ Verifying); or *Verify now* re-checks it as it stands. Shown as Waiting on the user, reason `ready-to-merge` (bw-eptd.7) |
| Merging | in_progress | `dispatch-merging` | while its session is live | no | the merge queue squash-merges it (→ Closed, or Cleanup pending), parks it (→ Parked), sends a merge conflict or post-merge test failure to the bead's own session (→ Running, [bw-eptd.8](#integration-failures-go-to-the-beads-session-bw-eptd8)), or stops (→ Waiting on the user, `checks-failed`, or `conflict` once `mergeFixRetries` is spent) |
| PR open | in_progress | `dispatch-pr-open` | no | no | Stealth only (bw-dfsv.7, [stealth.md](stealth.md#following-the-pull-request-bw-dfsv7)): the merge queue opened a pull request (`pr_url`) instead of pushing `main`. The merge watcher (`src/dispatch/mergeWatcher.ts`) polls `gh pr view --json state,mergeCommit` through `prLanding.ts`: `MERGED` → Closed with `merged_commit` = the PR's merge commit, and Cleanup pending as after a queue merge; `CLOSED` unmerged → Waiting on you (`checks-failed`) with a reason naming the PR; `OPEN` or a `gh` failure → stays. The sidebar and Dispatch panel show the word *PR open* and the PR URL |
| Review | in_progress | `dispatch-review` | no | no | bw-uvke.19: the merge queue landed a bead carrying `[after-merge]` criteria. It pushed and recorded `merged_commit` but did **not** close the bead or remove its worktree or branch: a user does the after-merge step and says whether it worked, with **Done** or **Didn’t work…** (bw-uvke.20, [Review verbs](#review-verbs-bw-uvke20)); either closes the bead, and neither returns it to the dispatch queue. A bead with no `[after-merge]` criterion never passes through here |
| Parked | in_progress | `dispatch-parked` | no | no | the reconciler returns it to Merging once `main` moves on from `parked_on` ([Merge queue: parking](#merge-queue-parking-bw-eptd9)) |
| Cleanup pending | closed | `dispatch-cleanup-pending` | no | no | the reconciler's R3 retries the queue's cleanup (worktree, then branch) once `merged_commit` is on `main`, the queue is idle and the worktree is clean, then drops the label ([Reconcile](#reconcile-lite-bw-rzuv1)) |
| Closed | closed | — | no | no | terminal: merged, or *Set aside…* "never really wanted this" (won't do, reason in the close reason) |

**Gone:** Draft and the `draft` label's meaning (bw-qktp). Nothing creates draft beads (bw-pyyk: approving the plan in
chat is the approval), and the Drafts view and Approve are removed. Holds that remain are the gate labels
(`beadweaver.dispatch.gateLabels`), `human-only` and `bd defer`. `draft` is an ordinary user label now, but a bead an
existing store still carries it on is not dispatched silently: `checkEligibility` keeps refusing it (a retired hold,
`RETIRED_HOLD_LABELS`), so it reads as Gated until a user removes the label.

**Hold** is an overlay, not a row: the label `hold` (plus `hold_at`) on a bead in any state but Cleanup pending
stops Beadweaver acting on it, and Release re-derives the next step ([Hold](#hold-bw-eptd5)).

**Gone:** Retrying, `dispatch-retrying` (bw-eptd.4) — a failed check now goes back into the bead's session and the bead
is Running again; nothing writes the label, readers treat it as Running and the reconciler's R9 migrates it.
Submitted (`dispatch-submitted`) and Human-owned (`dispatch-human`), with *Take over* and *Hand back to system*, are
gone too (bw-eptd.6): the model still reads the two labels (Human-owned as Yours, Submitted as Verifying) until the
reconciler's R10 migrates them to `dispatch-running`. `dispatch-needs-input`
and `dispatch-failed` are gone (bw-eptd.3): nothing writes them, the model still reads them as Waiting on you
(`question`; `blocked` when the verify record says so, else `checks-failed`) and the reconciler's R7 migrates them.

```mermaid
stateDiagram-v2
  [*] --> Eligible
  Eligible --> Queued: slung, no slot
  Eligible --> Running: slung
  Eligible --> Deferred: set aside (later)
  Deferred --> Eligible: undeferred
  Queued --> Running: slot frees
  Running --> WaitingOnYou: session waits at its prompt (question)
  WaitingOnYou --> Running: session's next turn
  WaitingOnYou --> Verifying: fresh handoff (Show Session), or Verify now
  Running --> Verifying: handoff
  Verifying --> ReadyToMerge: checks pass
  Verifying --> WaitingOnYou: blocked, checks-failed, conflict (budget spent)
  Verifying --> Running: conflict, to its session
  ReadyToMerge --> Merging: Merge
  ReadyToMerge --> Verifying: fresh handoff (Show Session, rejected at Merge…), or Verify now
  Merging --> Parked: main is red the same way
  Parked --> Merging: main moved on
  Merging --> Running: conflict or post-merge test failure, to its session
  Merging --> WaitingOnYou: checks-failed, conflict (budget spent)
  Merging --> CleanupPending: merged, cleanup failed
  Merging --> Closed: merged
  CleanupPending --> Closed: cleaned up
  WaitingOnYou --> Closed: set aside (won't do)
  Closed --> [*]
  state "Waiting on the user" as WaitingOnYou
  state "Ready to merge" as ReadyToMerge
  state "Cleanup pending" as CleanupPending
```

**v2 lifecycle contract (bw-dafz, bw-rdcs.1).** The system runs the work; the user is interrupted
only when it is stuck or a decision is theirs
([decision](../decisions/archive/product.md#lite-dispatch-v2-the-system-runs-the-work-the-human-handles-exceptions-2026-10-07-bw-dafz-bw-rdcs1)).
*(Built: the labels, keys and the model's derivation of them, the launcher, the merge queue with its cleanup
([Merge queue](#merge-queue-bw-rdcs6)) and the verify retry ([Retry](#retry-bw-rdcs5)); the Merge verbs ([Merge verbs](#merge-verbs-bw-rdcs10)).)*

- **bd status per place:** `open` in the queue; `in_progress` from sling to merge (every held state, the
  detail being the label); `deferred` for later; `closed` for merged or won't do.
- **Exactly one `dispatch-*` label per held state**, one per bead at a time. `dispatch-cleanup-pending`
  is the exception to "held": it sits on a *closed* bead, so the model keeps showing that bead (and Needs You
  lists it) until cleanup removes the label. Only `dispatch-running` and `dispatch-retrying` hold a session
  slot, because only they have a running session; a session waiting on the user keeps its state, not a slot.
  Verify and retry enforce the invariant at write time: verify re-reads the bead's labels just before relabelling
  (the checks take minutes, and an overlapping verify or retry may have changed them) and removes every other
  `dispatch-*` label; retry clears any stray one with the waiting label it leaves. If a bead still carries two, the model
  shows one state (deterministic) and flags it as `labelConflict` (bw-rdcs.17; the overlap — a verify computing its
  label removal from a snapshot taken before its minutes-long checks, then an overlapping verify or retry
  relabelling meanwhile — was reproduced with a fake backend that relabels mid-checks; the production event that
  actually triggers an overlapping verify was not pinned down).
  **Every transition is one write** (bw-yyag): the new label is added and the old one(s) removed in a single
  `bd update --add-label … --remove-label …` (`IssueBackend.relabel`), never an add then a remove. Two separate
  writes left a window in which a store-watch refresh read both labels and Needs You showed a transient Label
  conflict (seen on bw-rcxh.5: `dispatch-failed` + `dispatch-submitted`, from verify's submitted → failed swap). The
  "add before remove" wording below for individual transitions predates this and now means "in the same write".
  A launch's claim (and a queued bead's start) goes further (bw-vzhd.14): the running label, `in_progress` and its
  metadata (`dispatch_started_at`, `git_branch`, `git_worktree_path`, `dispatch_session`, `retry_count`) are one
  `IssueBackend.update` write, not seven, so the label never shows without `dispatch_started_at` (bw-aakp). A failed
  launch rolls back what a read-back shows the write left.
- **Needs You** lists the beads waiting on the user: Waiting on you (each reason), ready to merge, session lost,
  runner offline, cleanup pending, stale, gate label. Queued, running, retrying, verifying, merging, submitted
  and parked are the system's and never appear —
  **except a Queued bead waiting longer than `beadweaver.dispatch.waitAlertMinutes`** (default 120), which joins it as
  "still queued" ([Wait queue](#wait-queue-bw-hjrn3)): the cap (or, later, a pool or budget) is apparently not clearing,
  which is the user's to fix (raise `beadweaver.lite.maxSessions` in VS Code Settings, or set the bead aside).
- **Runaway sessions: Over spend limit and No commit (bw-jbnb.8).** A Running bead also joins Needs You while
  its session is still live, on two warnings read on the stall timer's own one-minute tick
  ([stall.ts](../../src/dispatch/stall.ts) — no watcher of their own):
  - **Over spend limit** (`over-spend`): the session transcript's cumulative cost (the last `cost-state` line,
    read through `usageFromTranscript` in [capacity.ts](../../src/dispatch/capacity.ts); the text is re-read
    only when the transcript's size changed) is at or past `beadweaver.lite.spendAlertUsd` (default 15). The
    row shows the amount ("$23.40 spent").
  - **No commit** (`no-commit`): no new commit on the bead's branch (the worktree's `HEAD` commit time, or the
    session's `dispatch_started_at` when that is later) for more than `beadweaver.lite.noCommitMinutes` (default
    60), while the transcript keeps growing — written after that commit and within the window. A transcript
    that went quiet is a stall, not this; when both apply, *Stalled* is shown, and *Over spend limit* outranks
    *No commit*. The row shows the minutes ("no commit for 72m").
  - **Stalled** (bw-fwqk) means the session stopped moving: its transcript has not grown for
    `beadweaver.lite.stallMinutes` (default 30) **and** its status file is not waiting (a waiting session is
    Needs you · Question, reconciler R8). Worktree files and bead updates do not count, since a session reading
    code or running tests changes neither; they are the fallback only for a bead with no transcript yet. The
    bead stays Working (bw-hbeg: a heuristic).

  Nothing is stopped automatically: the user decides. Both rows offer **Stop** (the existing verb) and
  **Dismiss**, which clears the row and raises that bead's own limit to twice what the row showed (twice the
  amount spent, or twice the minutes; a new commit resets the no-commit one). Dismissals are kept in memory
  while the bead stays Running in that window, so a reload warns again at the configured limit. Either setting
  at 0 turns its warning off. Why: before this, spend was recorded only after a session ended
  (`sessionExit.ts`) and the stall timer fires only when the worktree stops changing, so a session editing
  files for hours without committing (bw-gkqm.3: 2.5 h, $53.82, nothing committed) or stuck on one bead for
  days (bw-dasy: $232) was invisible until the bill — about 61% of the spend in the 2026-10-20 audit.
- **Backend choice (bw-hs8.6).** `beadweaver.backend` (`lite`, the default, or `gasCity`) is read fresh at
  each sling: it decides only where the *next* dispatch goes. Every bead the dispatcher starts records the
  backend it got in metadata `dispatch_backend` (`lite`/`gasCity`; absent on a bead launched before this
  existed counts as `lite`), and it finishes there regardless of a later setting change — a switch never
  moves a bead already running. When a bead's own recorded backend is unreachable, whatever held state its
  label would otherwise name is shown as **Runner offline** instead (the dispatcher cannot tell session-lost
  from merely unreachable when it cannot reach the backend at all): *Set aside…* applies, same as to a
  session-lost bead; Lite itself is never Runner offline, since it runs natively with no daemon to lose.
  There is no automatic relaunch elsewhere. [Decision](../decisions.md#backend-choice-is-explicit-a-bead-finishes-on-the-backend-that-launched-it-2026-10-14-bw-nqdy).
- **Metadata keys:** `dispatch_session` — the id the launcher chose for the dispatched session
  (`claude --session-id`); nothing clears it before close, because resume needs it. It is deliberately not
  `claude_session_id`, the kit hooks' ownership tag (claim stamps it, release clears it, the stop guard
  blocks a session whose id equals it): a dispatched session never carries that tag, so manual `/bead`
  sessions and the Agent badge keep working unchanged. `dispatch_started_at` — ISO UTC time the dispatcher last started a session on the bead, written by launch, relaunch, resume and retry before the session starts (and, for launch and resume, before the `dispatch-running` label: the model's start grace keys on it — a sling adds `dispatch-running` before the session is registered, so for those few seconds the model would otherwise read "running label, no live session" as session-lost; `heldStateOf` treats such a bead as in-session for `SESSION_START_GRACE_MS` (30 s) after this stamp, bw-aakp) (rolled back with a failed sling or start); R1 compares it with `handoff_at`. `dispatch_retry_count` — failed-check retries already spent (budget `beadweaver.lite.verifyRetries`, default 1;
  a session that reports itself blocked or asks a question is not retried; set to `0` by every sling). `dispatch_wait_reason` —
  why a `dispatch-queued` bead is still waiting ([Wait queue](#wait-queue-bw-hjrn3)): `sessions` (the session cap) or `blocked` (slung behind open blockers, bw-fuzw); stale
  once the bead leaves `dispatch-queued`, so readers key off the label, not this metadata's absence. `dispatch_exit_code` and `dispatch_session_log` — the exit status of the bead's last background session process and the file its stdout/stderr was saved to (extension storage, `sessions/<bead>.log`); written at every session end before push and verify, cleared by a terminal end; verify's "no handoff written" reason and the Needs You *Failed* row (tooltip, *View Session Log*) read them ([decision](../decisions/archive/process.md#a-background-sessions-output-is-saved-to-a-per-bead-log-and-its-exit-status-is-recorded-2026-10-09-bw-rdcs18-epic-bw-qygp)). `merged_commit` — the squash commit the merge queue
  put on `main`; "is merged" checks accept it as well as branch reachability. `dispatch_usage` — the bead's
  session spend (JSON `DispatchUsage`; [capacity.ts](../../src/dispatch/capacity.ts)): `total_cost_usd`,
  input/output/cache tokens, and a per-model breakdown. Written best-effort at session end from the last
  `cost-state` line in the session's own transcript ([sessionOutput.ts](../../src/views/sessionOutput.ts)
  `transcriptPath`); absent when the transcript has none yet, and a missing or unreadable transcript never
  fails the session end. **Cumulative across sessions** (bw-zasd): each session end adds that session's
  spend to the recorded figure (`accumulateUsage`), so a relaunched bead shows the sum of all its sessions,
  totals and `per_model` alike. `last_session` (`{id, usage}`) remembers the share added last so recording the
  same session again replaces it rather than doubling it; a record from before this change has none and is
  kept as it is, the first new session adding to it. `dispatch_plan_share` — a `plan` or `plan+extra` bead's
  share of the capacity it used (bw-erbt): JSON `{"week": {"share": 4.2, "basis": 5}, "window": {...}}`
  (meter points on the 0-100 scale, and how many beads the rate was learned from; a period with no rate yet
  is absent), written beside `dispatch_usage` at session end from the learned or kept rate of that moment and
  not rewritten by a later rate; absent on a bead finished earlier, which the Bill computes instead
  ([dispatch-views.md](dispatch-views.md) "The Bill of a plan-only bead"). `billing_mode` — how the session is billed (bw-stxq.1,
  [billingMode.ts](../../src/dispatch/billingMode.ts)): `plan`, `plan+extra` or `api`. Stamped in the launch
  claim write (and a queued bead's start) from the environment the session is launched into
  (`ANTHROPIC_API_KEY`, `apiKeyHelper`, `CLAUDE_CODE_USE_BEDROCK`/`VERTEX`/`FOUNDRY` → `api`; the environment wins,
  since a key overrides the plan) and otherwise the latest capacity reading (`extra_usage.is_enabled` →
  `plan+extra`, else `plan`); absent when neither says. It must be recorded at launch: `apiKeySource` is not
  written to transcripts (checked 2026-10-31), so it cannot be read back. A running session whose recorded mode
  differs from the probe now is a Needs You *Billed differently* row (`billing-mismatch`, one per bead, beside its
  own state). Limit: the probe runs in the extension host's environment, so a key present only in the terminal's
  shell profile is invisible to both. See [Extra usage: `used_credits`](#extra-usage-used_credits-bw-stxq1).
  `dispatch_backend` — which backend (`lite`/`gasCity`) launched this bead
  ([backendSelection.ts](../../src/backend/backendSelection.ts)); stamped once, at launch, from
  `beadweaver.backend` as it read then — never rewritten by a later setting change, so the bead finishes on
  the backend it started with (see "Backend choice" above). `dx_rating`/`dx_note` — the user's experience
  rating of a merge (bw-gmcr): a 1-5 integer (as a string) and a free-text note, written by
  `DispatchActions.merge` only when the decision screen's Merge button carried a rating (see
  [Decision screen](#decision-screen-bw-jmqz5)); skipping it writes neither, and a bead merged before this
  existed carries neither either. Read by `scripts/metrics/report.js`'s "experience rating" section
  (docs/design/delivery-metrics.md "Experience rating"). `parked_on` — the `main` sha a `dispatch-parked`
  bead was parked against ([Merge queue: parking](#merge-queue-parking-bw-eptd9)); stale once the bead
  leaves `dispatch-parked`.

**Relaunch (cockpit, bw-bhmc.4).** *Relaunch* starts a new `/bw-dispatch` session for a
bead that is `dispatch-running` with no live terminal; any other held bead is refused (a waiting bead's own
session is brought forward, or resumed, by *Show Session*, [Resume and connect](#resume-and-connect-bw-rdcs8)).

**A session that never started (bw-jrmm).** A recorded `dispatch_session` whose process ended before its first turn has no
transcript (`<config dir>/projects/<encoded worktree>/<session>.jsonl`), and `claude --resume <id>` on it only prints "No
conversation found". One shared check (`sessionNeverStarted`, `src/dispatch/sessionStarted.ts`: a dispatcher-launched bead, a
well-formed session id, a recorded worktree, and no transcript there; the disk side is `transcriptOnDisk`) is asked at every
place that would resume a recorded session. *Show Session* opens no terminal, reports that the session never started and
points to *Relaunch* (`never-started`). A verify retry, whether from the session end or from Waiting on you, and a merge-fix
send are refused with the same message *before* `dispatch_retry_count` or `merge_fix_count` is spent and before any label is
written. *Relaunch* is then offered on a bead in Waiting on you (reasons `question`, `blocked`, `checks-failed`, `conflict`,
`permission`, i.e. the `needs-input` and `failed` states) whose recorded session has no transcript, on every surface that
offers it for Session lost (`DispatchItem.neverStarted`, `VerbSpec.neverStartedStates`); running it writes a fresh session
id, moves the bead to `dispatch-running` and drops `waiting_reason` in one write, and starts the session in the bead's
worktree. *Relaunch* is the only way a session starts in this state: there is no automatic relaunch, because a failure that
stays visible is easier to find. A manual `/bead` claim is left out (its transcript is under the main checkout, so absence
under the worktree says nothing), as is Ready to merge (it has a handoff, so its session ran).

**A session that ends never having started (bw-zhwy).** The same check runs at the session end, in
`SessionEndChain.verifySession` (`src/dispatch/sessionEndChain.ts`), before verify. A bead still `dispatch-running` or
`dispatch-retrying` whose session has no transcript is *not* a session that finished without a handoff: verify does not run,
`dispatch_retry_count` is not touched, and no session is started. It lands Waiting on you with the **existing** reason
`checks-failed` (the one `verification could not start` also uses; a new waiting reason would ripple through every view for
no new verb, since *Relaunch* is already offered on `checks-failed` when the session never started). The difference is the
`failure_reason`: "the session never started: it wrote no transcript; its process exited with status N. Relaunch starts a
fresh one" (the exit code, `dispatch_exit_code`, only when one was recorded), never the "no handoff" wording. The event log
records a `state` `failed` with `cause: session-never-started` and that reason. A missing transcript is only meaningful once
the process has ended (a transcript can appear ~23 s after launch, bw-dnkr), which is why this runs at the session end and
nowhere earlier. A custom `sessionCommand` is skipped, since it need not write a Claude transcript. A session with a
transcript and no handoff behaves as before. Auto-relaunch is out of scope on purpose; *Relaunch* is the way out.

*Relaunch* stays interactive (no `-p`), but it is not anonymous: it generates a fresh session id, writes it to
`dispatch_session` (read back) before the terminal opens, and runs `claude <permission flags> --session-id <id>
"/bw-dispatch <id>"`. It always opens a real terminal to show the user, and so always
carries the same deny list and isolation flags as a launch, asked for without a session id (no ask
config or prompt tool: an interactive session asks in its own terminal) (bw-efpv). Without the session id match, the
new session's id would not match `dispatch_session`, and the global claim guard would deny every command in the
bead's worktree as "owns no Bead" (bw-qwbh). The previous `dispatch_session` is replaced, so only the latest session
is resumable. If the id cannot be recorded, nothing starts.

A `dispatch_session` write made this way (a direct `bd update --set-metadata`, not `bd-claim.js`) bypasses the
claim guard's own cache-invalidation calls; `bd-claim-guard.js` self-heals by re-reading the target Bead live
before denying, whenever the cached candidate carries any `dispatch_session` at all (`verifyDispatchSessionLive`,
bw-uhqx), so a Relaunch like this one is not denied by a stale `worktreeIndex` entry warmed before the write. If
the ids genuinely still differ (a second session targeting the same bead, or a cache the live re-check also
confirms is right to deny), the deny message names both the bead's current `dispatch_session` and the caller's
own id and says to relaunch from the cockpit, rather than suggesting `bd-claim.js` — a dispatched session is
forbidden to run it (bw-dpzc).

## Session control: list, attach, stop, message (bw-smgt.4)

*(Built: [backend/types.ts](../../src/backend/types.ts) `SessionControl`, implemented by
[sessions.ts](../../src/dispatch/sessions.ts) `SessionRegistry` — Lite's own terminals and
background processes, the only implementation today. A `GasCitySessionControl` was built
(bw-hs8.9) keyed on a session's `active_bead`, but bw-hs8.18 found that field never appears on a
real session (`GET /v0/city/<name>/sessions` returns `template`/`title`/`work_dir`/`state`/
`activity` instead, with no back-reference to a bead) and deleted it as dead code with no
production importer; the real link from a bead to its Gas City session is `C`'s own
`gc.session_id` metadata, which [gasCityWriter.ts](../../src/backend/gasCityWriter.ts)
`createGasCitySessionController` (session-id-keyed, a different, narrower interface covering only
`stop`/`close`/`message`) and [cityBridge.ts](../../src/dispatch/cityBridge.ts) already use
correctly.)* The mechanism underneath the
ownership verbs below and the cockpit's *Attach*: four verbs on a bead's live session, in a shape
every backend can offer regardless of how it runs sessions. Lite implements them with its own
terminals and background processes; a Gas City `SessionControl` (bead-id-keyed `list`/`attach`,
not just session-id-keyed `stop`/`message`) remains unbuilt — see
[gas-city-bridge.md](gas-city-bridge.md#2-status-one-writer-per-field) for the routes it would need.
Deliberately not part of `IssueBackend`: a session belongs to whichever backend is running it, not
to the bead store.

| Verb | Does | Refusals |
|---|---|---|
| `list` | Every bead with a session live right now, each flagged `attachable` (has a terminal) or not (headless/background). | — |
| `attach` | Brings the bead's session to the front for the user to use directly (Lite: focuses its terminal). | `no-session` (nothing live), `not-attachable` (live, but headless — no terminal to bring forward) |
| `stop` | Soft-cancels the session — disposes its terminal or kills its background process — without touching any bead field, same as Gas City's `stop` ("leaves the session... untouched", gas-city-bridge.md). Reports the session ended at once rather than waiting on the close/exit callback. | `no-session` |
| `message` | Sends text into the bead's live session, the same channel a user typing into it would use (Lite: terminal `sendText`). | `no-session`, `not-interactive` (live, but headless — no stdin channel) |

`stop` and `message` are the mechanism: the user-facing *Stop* verb (bw-vbvr, below) is built on
top of `stop`, same as *Attach* above is built on `attach`/`focus`.

**A Gas City `SessionControl`'s `attach` would always have to refuse `not-attachable`.** Why, for
whoever builds one next: `stop` and `messages` are documented `/v0` routes
(docs/spikes/gas-integration-surfaces.md section 1), but no bring-to-front route exists for a
session there — a Gas City session is a WSL tmux pane the Windows cockpit has no way to bring to
the front over HTTP today (same spike, section 5, never found one live either). So, only for this
backend, `list`'s `attachable` flag (false for every session) would govern `attach` alone, not
`message` too: nudging a session ("equivalent to typing the message into the session's terminal",
cli.md:4271-4272 via the same spike) is a plain HTTP call that works regardless of whether Windows
can show that terminal — a deliberate divergence from Lite, where one flag governs both verbs. A
first attempt at this (`GasCitySessionControl`, bw-hs8.9) carried exactly this reasoning and wrote
its own test scenarios rather than reusing `sessionControl.contract.ts` unmodified for the same
reason, but keyed `list`/`attach` on a session's `active_bead`, a field bw-hs8.18 found never
appears on a real session; it was deleted as dead code with no production importer rather than
fixed, since nothing yet needs a bead-id-keyed Gas City `SessionControl` (see above).

## Ownership verbs: Start & show, Stop, Set aside… (bw-rdcs.9, bw-vbvr, bw-eptd.6)

*(Built: [launcher.ts](../../src/dispatch/launcher.ts) `launch` (with `show`) and `stop`, [actions.ts](../../src/dispatch/actions.ts)
`startSession` and `setAside`, `BdBackend.defer`.)* **The old Hand Back-to-queue verb is gone**: it removed the
labels and reopened the bead, so a bead the user did not want could be slung again
([decision](../decisions/archive/product.md#ownership-verbs-take-over-hand-back-to-system-and-set-aside-replace-hand-back-2026-10-07-bw-rdcs9)).
**There are no ownership states any more (bw-eptd.6, D1; applied to the code in bw-hfze.9):** the word *Yours* is on no
screen, and Gas City's `hold:mayor`/`hold:external` are the **Held** flag (`isOnHold`) over the bead's own state, not a
state. The internal `yours` state survives only for a legacy `dispatch-human` label the reconciler has not yet migrated
and for a manual claim; the table files it under Working and no view groups a bead under it. *Take over* and *Hand back to system* are gone with
`dispatch-human`. A bead's session is the user's to talk to whoever started it: *Show Session* brings a live one
forward (or resumes it), and its next handoff is verified like any other ([Verify](#verify)). The RCA behind this:
31 of 99 hand-backs (2026-10-12..19) re-failed at once on the stale handoff, and a taken-over bead lost the
conversation's result.

| Verb | From | What it does |
|---|---|---|
| *Start & show* (`startSessionBead`) | Eligible | A sling (the same eligibility, cap, worktree and claim as *Start*) whose session terminal is shown at once instead of starting out of sight: for the user who wants to work the bead with its session from the start. Queued when the cap is full, like any sling; the queued bead then starts out of sight. |
| *Stop* (`stopBead`) | In session only (`dispatch-running`, a live session, any session mode). | Ends the session's process tree via `SessionControl.stop` (`Launcher.stop`) and writes **no bead field**: no push, no verify, so the usual verify retry a lost session gets never starts (`sessionEndChain.endSession` short-circuits on the `reason: 'stopped'` the session registry reports, before it ever reaches the backend — this is what tells a deliberate Stop apart from a crash). The bead stays `dispatch-running` with no live session afterwards — Session lost — which *Set aside…* already accepts; its branch and worktree are kept, same as any Set aside. Refused as `not-in-session` for any other state. |
| *Set aside…* (`setAsideBead`) | Session lost, Needs input, Failed, Ready to merge, Yours (not a live session, not Queued/Retrying/Verifying/Merging) | The user **must choose**: *Later* runs `bd defer` (status `deferred`, optionally `--until` an ISO date or `+Nd`/`+Nh`/`+Nw`; without a date it is the indefinite icebox) or *Never wanted* runs `bd close` with reason `Won't do: <the user's reason>` (a reason is required). Both remove the `dispatch-*` label and `failure_reason`/`claude_session_id`, append a note and read the bead back. The bead is **never left `open`**, so nothing returns to the queue to be slung again. |

**Stop vs. a lost session.** Every other way a session's process ends — the terminal closes, the background
process exits, the window reloads and misses the event — runs the full session-end chain (push, then verify,
with its retry): the system cannot tell a crash from a finished session any other way. Stop is the one path a
user can use to cancel deliberately without paying for that: the session registry reports the end with
`reason: 'stopped'` (vs. no reason for a real exit), and `SessionEndChain.endSession` treats that reason as a
pure no-op. *Stop* is in `VERB_TABLE` (beadContext.ts) like every other ownership verb, so it is offered
everywhere that table drives: the command palette, the webview context menu, the Dispatch inspector panel, the
Sessions tree (an In-session row, terminal or not) and the Needs You stalled row — proved against a real window
in [scripts/demo/verify-stop.ts](../../scripts/demo/verify-stop.ts) (`npm run demo:verify-stop`), not just the
package.json consistency tests.

**Branch and worktree on Set aside.** Nothing is deleted: the bead's branch and worktree may hold unmerged work. *Later* keeps
both for when the bead is slung again; *Never wanted* leaves them in place, unmerged, and the bead's note names them so the
user can delete them by hand (the merged-and-clean sweep only retires merged workspaces, so it will not touch them).
`dispatch_session` is kept, because resume needs it.

**Undefer (bw-mjxz).** A deferred bead carries no `dispatch-*` label, so it has left the dispatch surfaces entirely for
the plain Issues view, grouped under its `deferred` status group. *Undefer* (`undeferIssue`, offered only on a `deferred`
issue; `BdBackend.undefer` → `bd undefer`, status back to `open`, read back) is its way out, alongside bd's own
`--until` wake. It writes nothing else: *Set aside…*'s `later` path already stripped the dispatch label and
`failure_reason`/`claude_session_id` on the way in, and never touched `git_branch`/`git_worktree_path`, so the next
*Start* finds the kept branch and worktree through the same `ensure()` check it always uses (existence on disk, not
status or metadata) and reuses them.

Invariants:

- The dispatcher only considers beads with no `human-only`, `dispatch-*` or retired `draft` label, whatever
  `bd ready` returns.
- A failed bead goes back to *its own session* (not the queue) at most `beadweaver.lite.verifyRetries` times
  (default 1; [Retry](#retry-bw-rdcs5)); after that it leaves its held state only when the user abandons it or clears the label.
- When the bead's merge commit is detected on `main`, the dispatcher closes the bead citing that
  commit, leaves the held state and removes the worktree — **only if the bead was
  `dispatch-needs-merge` (verify passed) when merged**. A merge of a bead in any other state is
  not closed; it is flagged in Needs you as "merged, unverified" ([verify](#verify)).

## Hold (bw-eptd.5)

*(Built: [conventions.ts](../../src/dispatch/conventions.ts) `LABEL_HOLD`/`META_HOLD_AT`/`isHeld`,
[reconcile.ts](../../src/dispatch/reconcile.ts) the `reconcileBead` gate and `releaseHold`,
[sessionEndChain.ts](../../src/dispatch/sessionEndChain.ts), [mergeQueue.ts](../../src/dispatch/mergeQueue.ts),
[waitQueue.ts](../../src/dispatch/waitQueue.ts), [stall.ts](../../src/dispatch/stall.ts), the `hold`/`releaseHold`
verbs in [actions.ts](../../src/dispatch/actions.ts), and the `Hold`/`Release hold` rows of `VERB_TABLE`
([beadContext.ts](../../src/views/beadContext.ts)).)*

**Hold** pauses Beadweaver's own machinery on a bead without touching its lifecycle: a second label, `hold`,
outside the `dispatch-*` set (so the one-dispatch-label rule still holds), plus `hold_at` (ISO UTC, when it was
set). While it is set:

- The reconciler proposes nothing for the bead (`reconcileBead` checks `isHeld` before anything else, even a
  live session or a fresh handoff that would otherwise auto-verify).
- A session end is still recorded (the exit code and log, the branch push), but verify does not run
  (`SessionEndChain.verifySession`) — a held bead whose session happened to end sits exactly as it was left.
- The merge queue skips a held `dispatch-merging` bead; the wait queue does not start a held `dispatch-queued`
  one; the stall monitor never flags a held `dispatch-running` one.
- A **live session is not acted on**: nothing here stops it, kills it or resumes it. Hold is an observation
  pause, not a kill switch.

Offered on any non-closed bead (`HOLDABLE_STATES`, `model/dispatch.ts`: every `DispatchState` but
`cleanup-pending`, which only ever names a bead that is already closed); refused on one already held or
already closed. **Release hold** removes `hold`/`hold_at`, then re-derives the next step from facts
(`releaseHold` in reconcile.ts), the same way the reconciler would on its own:

- A fresh handoff (`handoff_at` at or after `hold_at`) means the session finished while held and was never
  verified — verify runs now, same as R1.
- Otherwise a live session is left exactly as it is (nothing acted on it while held, so there is nothing to
  catch up on).
- With neither, the bead is simply left in the state it was held in — its own `dispatch-*` label was never
  touched by Hold, so there is nothing to restore.

Views show the overlay as `<state> - held` (`stateLabelOf`, dispatchPanelModel.ts) rather than as a state of its
own — `DispatchItem.onHold` is independent of `state`, which Hold never changes. Distinct from the pre-existing
"held"/"hatched" vocabulary (`HELD`, `HATCHED` in model/dispatch.ts and dispatchPanelModel.ts), which names which
*states* mean someone or something owns the bead's work; that is unrelated to this hold/release overlay.

Hold/Release hold are on every surface: the webview context menu, the inspector's own button, the command
palette's QuickPick, and (bw-cmmw) every sidebar tree bead row, told apart by the row's `held=` token the same
way the webview tells them apart by `beadHeld` (see "Sidebar trees: the graph's verbs" in
[dispatch-views.md](dispatch-views.md)).

## Manual claims join the lifecycle (bw-eptd.6)

*(Replaces bw-zywh.4's `dispatch-human` and bw-rdcs.19/.20's `dispatch-submitted`; extends
[D1](../decisions.md#the-dispatch-lifecycle-is-one-statelabelverb-contract-built-bead-by-bead-2026-10-0311-bw-napq-bw-dafz-bw-rdcs1-bw-rdcs14-bw-vczt1-bw-vczt2-bw-qrwj-bw-vcua-bw-rdcs19-bw-vsnu-bw-zfkb5-bw-dzsp-bw-zywh4-bw-rdcs8-bw-rdcs9).)*
A bead claimed by an ordinary `/bead` session would be `in_progress` with no `dispatch-*` label, which the
dispatcher cannot see. So the kit's claim script (`bd-claim.js` in the repo's installed kit; on when the kit
config sets `dispatchHumanLabel`) makes the claim a Running bead, the way a sling does: it stamps
`dispatch-running`, `dispatch_session` = the claiming session's id and `dispatch_started_at`, in the same write as
the claim. From there the bead follows the one lifecycle: no ownership state, no *Take over*, no *Hand back*.

- **Config key** `dispatchHumanLabel` in the kit's `config.json` (bw-dtmc; the name is kept from bw-zywh.4), per
  repo: only `true` turns the stamp on; absent or `false` means off (opt-in, like `idFormat`).
- **A bead that already carries any `dispatch-*` label is left alone** on claim, so a dispatched bead (whose
  launched session runs `/bead`) never carries two, and its `dispatch_session` stays the launcher's.
- **Release and abandon undo only their own stamp.** `bd-session-release.js` and `bd-abandon.js` remove
  `dispatch-running`, `dispatch_session` and `dispatch_started_at` only when the bead's `dispatch_session` is the
  releasing session's own id: a dispatched bead's label is the dispatcher's, never a session's to clear.
- **Tracking.** The claiming session is live to Beadweaver through `~/.claude/sessions` (attributed by its
  `claude_session_id`, or after Submit by its `dispatch_session`: `claudeSessions.ts` `attributeSessions`), so the
  bead shows In session while it runs and Needs You hears when it waits. It cannot be *shown*: Beadweaver did not
  open its terminal, and its transcript belongs to the cwd it started in, not the worktree a `claude --resume`
  would run in ([decision bw-nekn](../decisions/archive/product.md)). *Start & show* is the way to work a bead
  with its session in a terminal Beadweaver owns ([Ownership verbs](#ownership-verbs-start--show-stop-set-aside-bw-rdcs9-bw-vbvr-bw-eptd6)).
- **The merge gate gates it like any dispatched bead** ([Merge mode](#merge-mode)): it closes once verify passed,
  or directly when it has no branch work (no `git_branch`, or a branch with nothing beyond main and a clean
  worktree).
- **Legacy labels.** A bead still carrying `dispatch-human` or `dispatch-submitted` (labelled before bw-eptd.6) is
  migrated by the reconciler's R10 to `dispatch-running` (one relabel write); a submitted bead's handoff is then
  fresh and R1 verifies it. Until then the model shows `dispatch-human` as Yours and `dispatch-submitted` as
  Verifying.

## Submit (bw-rdcs.19, bw-rdcs.20, bw-eptd.6)

**Submit** (the kit's `bd-submit.js`, bw-rdcs.20) is how a manual `/bead` session hands off: always an explicit
last step, run from the bead's worktree as `node <kit>/hooks/bd-submit.js <bead-id> <handoff.json|->`, in a repo
whose kit config sets `"submit": true` (instead of the plain Merge ending). It writes the handoff and, in the same write,
moves the bead to `dispatch-verifying` (bw-xncg.1): a handoff newer than the bead's last verify record is
verified whatever its label and whoever wrote it ([Verify](#verify), "The fresh-handoff rule", which also says
when the label is kept).

- **Accepts only outcome `done`.** A blocked session releases; a question goes to the user, who is present, at the session's prompt.
- **Refuses, writing nothing,** unless this session owns the bead (`claude_session_id`), the bead carries a
  `dispatch-*` label (a claim made with `dispatchHumanLabel` off has none, and nothing would verify it), the
  handoff passes the same validator `scripts/dispatch/handoff.js` uses (one implementation,
  `kit/hooks/lib/handoff.js`, so the two cannot disagree), the cwd is the bead's worktree, the worktree is clean
  and the branch has commits beyond the repo's default branch. A bead with no branch commits closes directly.
- **Writes** the handoff keys and `handoff_at`, clears `claude_session_id` and replaces the `dispatch-*` label
  with `dispatch-verifying` (unless held or the queues own the bead), in one write; reads all of it back. `dispatch_session` stays (it attributes the session, above). The bead stays
  `in_progress`; the worktree and branch are kept.
- **Then.** The reconciler's R1 sees the bead owed a verify (`dispatch-verifying`, a fresh handoff) and runs the session-end path
  ([sessionExit.ts](../../src/dispatch/sessionExit.ts) `finishSession`: push the branch, then verify): Ready to
  merge, or Waiting on you with its reason. A manual bead that reaches `dispatch-needs-merge` is queued and merged
  exactly like a dispatched one (the merge queue needs no sling record).
- **No automatic retry into the session yet.** A manual session's `dispatch_session` is not resumable from the
  worktree (above), so retry's `claude --resume` cannot reach it; a failed check waits on the user, who fixes it
  in that same session and Submits again (its next handoff is fresh, so it is verified again).
- **Opt-in per repo** because a repo without Beadweaver has nothing that verifies a submitted bead; absent
  means the plain Merge ending (the user merges the branch; no kit script does it). `bd-start.js` prints the ending the key selects as the "Ending for this repo"
  line, which `/bead`'s "Before closing" points at.
- **Not subagent-aware yet:** the kit keys ownership on the bare session id, like every other kit wrapper
  (the `<session>:<agent_id>` owner id exists only in the global `~/.claude` hooks).

## Inbox inputs

Metadata Needs you reads ([architecture.md](architecture.md#attention-inbox-bw-dzsp-retired-bw-aujf)),
written by the dispatcher, never by the session: `failure_reason` — why the bead's last verify or land failed
(written by verify on every failure but a question, whether the failure then waits on the user or went back to its
session, and removed by a passing verify, bw-xncg.3); `waiting_reason` — why it waits on the user at all (bw-eptd.3,
[Lifecycle](#lifecycle)), present only while the bead is `dispatch-waiting`: verify and a retry remove it, after the
label, whenever they move the bead to any other label (bw-xncg.3); the reasons are `question`, `blocked`, `checks-failed`,
`criteria-unmet` (bw-derz: the handoff came back and verify's `acceptance` check failed, a criterion unmet or without usable
evidence, so the failure is the work's own, not a test's, a merge's or a session's; `waitingReasonOfFailedChecks` in
`verify.ts` ranks `conflict` over `criteria-unmet` over `checks-failed` when several checks fail, and the Merge override
is not offered for it, since only `checks-failed` and `timed-out` have failed checks to override), `timed-out`
(bw-sxng: every failed command was killed by its time limit and none had shown a failing test, `killedOnlyByTimeout` in
`verify.ts`. It is not sent back to the session and spends no retry; **Verify now** or **Merge** runs the checks again, and
the batch merge queue does not bisect it. Mocha's numbered failure lines are not read as a failing test, because fixture
tests print them in passing runs, so a mocha run killed after a failure but before its summary also reads as timed out, and
the rerun then shows the failure),
`conflict`, `permission` and `ai-review` (the Merge gate's AI review found a finding at its `holdAt`, bw-uvke.10, with the
review itself in `ai_review {findings, cost, at}`, [gates](gates.md)); `merged_unverified` — the merge commit, set by the merge watcher when a bead's
branch reached `main` without having been `dispatch-needs-merge` (ignored for display while the bead is
`dispatch-submitted`, `-verifying`, `-needs-merge` or `-merging`: the queue's own step shows instead, bw-wjdd). `question` is the handoff key
above. The user's answer to a `question` is appended to the bead's notes (and resumes the session, [Resume and connect](#resume-and-connect-bw-rdcs8)).

## Eligibility

All must hold ([v2 §Selection](source/technical-design-v2.md#selection-and-ranking)):

1. returned by `bd ready --json` (open, no open blockers);
2. no `human-only`, `dispatch-*` or retired `draft` label (`human-only`'s reason is "human-only: work it with /bead",
   bw-jbnb.9: work only a person can do, which a session could only ask about and wait on);
3. *(footprint and overlap — shelved, no longer a rule; see [Footprints](#footprints-shelved))*;
4. its resource pools (`pool:*` labels) have a free slot;
5. has acceptance criteria — a bead without them is flagged for the user, not launched.

Built: `checkEligibility(ready, pools?)` in `src/dispatch/eligibility.ts` — pure, rules 2, 4 and 5
(rule 1 is the caller's `bd ready` query; rule 3 is shelved). Rule 4 only runs when the caller
passes `pools` (`{sizes, used}`, both name -> count); with none given, a `pool:<name>` label is
ignored. It returns `eligible` beads and, for each ineligible bead, *every* failed rule as a
reason (`labelled`, `pool`, `acceptance`; a `pool` reason also carries the pool's own `name`).
Missing acceptance criteria also sets `flagged`, so the queue can surface the bead instead of
dropping it. It does not read `metadata.footprint`, and does not compare ready beads with each
other.

**Resource pools (bw-hjrn.4).** `beadweaver.pools` (package.json; `preferences.ts`'s `readPools`)
maps a pool name to its max concurrent beads, always including an implicit `sessions` entry sized
to the session cap (`beadweaver.lite.maxSessions`, user scope, bw-yava) unless overridden (whether `lite.maxSessions` is renamed to the `sessions`
pool stays the user's open decision; kept both readable until then, same as this file's intro
says). A bead names the pools it needs with `pool:<name>` labels (`pool:local-model`, per
[product.md](product.md)'s rollout table). At launch and at every wait-queue pass (`Launcher`'s
`doLaunch`/`doStartQueued`, `src/dispatch/launcher.ts`), a full pool is a *wait*, not a refusal:
the bead is queued the same way the session cap queues one, with `dispatch_wait_reason`
`pool:<name>` (`waitReasonPool`/`poolFromWaitReason`, `conventions.ts`) instead of `sessions`. A
bead ineligible for a full pool *and* another reason (a label, missing criteria) is refused as
ineligible, never queued. `beadweaver.pools` names never declared are unconstrained: a `pool:<name>`
label with no matching entry in `sizes` is ignored, so a pool must be declared to be enforced --
**except** a `pool:plan-<name>` name, which `readPools` defaults to size 1 when undeclared (bw-sstr.1):
`/plan-epic` hands that label to each group of children sharing a file that is not already ordered
by a `blocks` edge (`kit/commands/plan-epic.md`), without asking the user to also declare a size for
every group it finds. A declared `plan-*` entry still keeps its declared size. The default is a
lookup-time fallback, not a real entry in `sizes`, so it does not widen the ledger's pools chip
(`DispatchView.pools`, `components.tsx`'s `LedgerRow`), which shows every *declared* pool but the
implicit `sessions` one (already the Sessions n/limit chip) with its live usage, e.g.
"Sessions 4/30, gpu 1/1"; usage counts slot-holding beads (`dispatch-running`/`dispatch-retrying`)
carrying that pool's label, the same notion of "active" the cap itself uses.

**Capacity outlook and reserve (bw-hjrn.7).** `capacityOutlook` (`src/dispatch/capacityOutlook.ts`)
is the one answer to "where is each period heading?" that every capacity warning, ask and suggestion
reads: from the latest capacity reading, the reserve and now, per period (5-hour window, 7-day week)
it gives `used`, `projected` at reset (the meters' own linear pace, `projectedUtilization`, withheld
before 5% of the period has elapsed), `reserveStart` (100 minus the reserve percent), `resetsAt`,
`reachesReserveAt` and `runsOutAt` (each only when it falls before the reset) and a `state`:
`in-reserve` (used is at or past `reserveStart`), else `will-run-out` (projected past
`reserveStart`), else `going-unused` (projected 5 or more points short of `reserveStart`), else
`ok` (also before any projection). A period with no reading has no outlook (undefined), never a
zero. The reserve is two settings, `beadweaver.capacity.windowReservePercent` (default 15) and
`beadweaver.capacity.weekReservePercent` (default 10), the design handoff's recommended defaults
(rev 4 section 6), read by `preferences.ts`'s `capacityReserve`; a value outside 0-<100 falls back
to its default. Nothing holds or starts work on the outlook by itself: capacity warns and asks
(bw-hjrn's 2026-10-24 re-plan, children .9, .11 and .12).

**What a bead costs in capacity (bw-hjrn.10).** `capacityCostOf` (`src/dispatch/capacityCost.ts`)
gives, per period, a typical bead's share (`typicalShare`, utilization points on the meters' 0-100
scale) and utilization per million tokens, always with `basisCount` (how many beads it was learned
from); below `MIN_CAPACITY_COST_SAMPLES` (3) both are absent and the text says "no basis yet",
never a guess. It reads the capacity reading history (bw-hjrn.8) against bead runs (`beadRunsOf`:
every bead with `dispatch_usage` and a `dispatch_started_at` before its `handoff_at`, merged or
not). Each pair of consecutive readings is an interval; one where either reading lacks the period,
the period reset in between (the earlier `resetsAt` is not after the later reading) or utilization
fell is skipped. An interval no bead run overlaps is the user's **own use** (`ownUse`,
`ownUseIntervals`), never bead cost. An overlapped interval's movement goes to beads, against each
overlapping bead's tokens prorated by how much of its run lies inside it; per-token rate times the
sampled beads' median tokens is the typical share. Own use during a bead's run cannot be told apart
and counts toward the bead. `estimateOf(issues, readings)` carries it as `capacity` when given the
history; `capacityShareText` states it ("a typical bead uses about 4% of a window (based on 5
beads)"). The capacity gate (bw-yjdk.4, below) reads it; bw-hjrn.13 is its other consumer.
The bead panel and the decision screen take the beads for it from the shared snapshot, open and
closed (`SnapshotSource.getAll`, bw-hqqs), and the bead panel reads that list once per render, for
the Labels field, the comparison with similar beads and the capacity cost. Why: the views' own
`list()` leaves closed beads out when reads come from the export file, and those are the finished runs.

**Extra usage: a second ask at the limit itself (bw-stxq.5).** When the plan's `extra_usage.is_enabled`
is true and starting one more bead would cross 100% of a period (used + typical share over it, or already
at it, or with no cost basis the projection alone reaching it), `decideGate` raises a separate ask after
the reserve one: "would go past the <period> limit into extra usage ... about $X for the first bead"
(the part of the bead's share over 100%, times the median `total_cost_usd` of beads with usage,
`typicalBeadCostUsd`; "not known yet" below three such beads). Its answer key is
`extra-<period>:<resetISO>`, so it is asked once per period and expires at that reset like the reserve
answer. No answer means the bead stays queued with the same `window:`/`week:` wait reason. Extra
usage off or absent: no such ask.

**The capacity gate: the queue asks before it would run out (bw-yjdk.4).** Before the wait queue starts
a queued bead, `decideGate` (`src/dispatch/capacityGate.ts`, pure) checks each period's outlook plus
the bead's typical share: if starting one more would push a period past `100 - reserve` before it
resets (already past it; used + share over it, with beads started earlier in the same pass counted
against the older reading; or, with no cost basis, the projection alone over it), the answer is
**ask**, and the pass starts nothing more. Every bead left in the pass gets the wait reason
`window:<resetISO>` or `week:<resetISO>` (the week first when both are over) and ONE Needs You row
asks "Continue / Continue just this one / Hold until reset". No answer means hold. An answer is
stored in VS Code globalState under `<period>:<resetISO>`, so it lasts only until that period
resets and then the gate asks again. `Continue just this one` is spent by one start. A running
bead is never read or touched. Once a period's reset time has passed, its stale reading no longer
gates, so held beads start by themselves with no answer. A bead slung directly (`Launcher.launch`
with a free slot) is not gated; only beads that wait in the queue (Sling Epic queues its beads,
as does a full session cap) pass the gate. Held beads read "Held until <period> reset" in the
sidebar and panel; the ask is a sidebar row (`needsyou.capacity-ask`) with the three answers as its
verbs, and counts in the strip, badge and status bar like any Needs You row.

**A plan pool's slot is held until the bead lands (bw-sstr.2).** For eligibility (`poolOccupancy`,
`eligibility.ts`), a `pool:plan-*` slot is held until the bead holding it is merged or closed, not
only while its session runs: any dispatched bead in the group that is not `dispatch-queued` (it is
the one waiting) or `dispatch-cleanup-pending` (already merged) occupies it -- running, retrying,
verifying, needs-merge, merging, failed, needs-input, parked, taken over. So the next bead in the
group starts from a main that already contains the first one's change to the shared file, which is
the rebase conflict a plan pool exists to prevent; freeing the slot at handoff only stopped the two
from running *at once*, still from the same stale base. Declared non-plan pools keep running-only
accounting: they model concurrent use of a resource, not a shared base, so their slot frees at
handoff as before. **Trade-off:** a failed or needs-input bead now holds its whole group until it
is merged, set aside or released. So the queued row names the holder and that bead's current state,
shown as "Queued: waiting for a free unit in pool "plan-jbnb-1", held by bw-x (Failed)" -- so the
user sees which bead to unstick. **The holder is derived, never stored (bw-ayyu):**
`dispatch_wait_reason` holds only the waiting bead's own fact (`pool:plan-jbnb-1`, `sessions`,
`blocked`, `window:...`); the model finds the holder and its state in the snapshot it already has
(`poolOccupancy`, `DispatchItem.poolHolder`), so a holder's transition costs no store write and the row
is never stale. **The bead's own reason is derived too (bw-szyr.1, `src/dispatch/waitReason.ts`):** the row
and the bead panel show `blocked`, `pool:<name>` or `sessions` from the snapshot (open blockers, a full
pool, a full cap), and the wait queue writes a reason to the store only for what the snapshot cannot
derive: a capacity hold (`window:`/`week:`) or an overlap skip, on a pass that starts a bead. Enqueueing
hundreds of beads is one write, and passes while nothing starts write nothing; a dispatched bead's branch
file list is cached by branch tip (`BranchFilesCache`). The wait queue reports
a still-queued line once per change of that reason, not once per pass. A value stored in the old
format (`pool:plan-jbnb-1 held by bw-x (failed)`) still reads (`poolFromWaitReason`,
`poolHolderFromWaitReason`, used only when the snapshot names no holder); it is never written.
The ledger's pools chip still counts only slot-holding beads.

## Session visibility: Show session, Hide session (bw-eptd.2)

*(Built: [sessions.ts](../../src/dispatch/sessions.ts) `SessionRegistry.open`/`show`/`hide`/`handoffWritten`,
[launcher.ts](../../src/dispatch/launcher.ts) `showSession`/`hideSession`, the commands
`beadweaver.showSessionBead`/`beadweaver.hideSessionBead` in
[dispatchCommands.ts](../../src/views/dispatchCommands.ts), and the `session-waiting` Needs-you kind in
[model/dispatch.ts](../../src/dispatch/model/dispatch.ts) and [needsYouModel.ts](../../src/views/needsYouModel.ts).
Lite only: Gas City runs its own sessions.)*

Sessions have visibility, not a type. Every Lite session — launch, queue start, relaunch, resume, verify retry — is the
interactive Claude Code TUI in a registered `bead <id>` VS Code terminal created with `hideFromUser`; nothing calls
`show()` on it. It runs, is listed in `vscode.window.terminals` and is reachable by the extension like any other
terminal; it just does not appear (the spike, [live-tui-sessions.md](../spikes/live-tui-sessions.md) (a)). The user
sees one in two ways:

- **Show session** (`beadweaver.showSessionBead`; the bead row's menu in every state a session can exist in, the
  command palette, and the waiting notification below). A live session terminal is revealed (`show()`). With none
  live, the seeded session is rebuilt: a new `bead <id>` terminal in `git_worktree_path` running
  `claude <permission flags> --resume <dispatch_session>`, shown. It is registered as the bead's session (so it counts
  against `maxSessions`, Hide session puts it away, and it closes when the bead lands), but writes no bead field and is
  not refused at the cap — the user asked to see it. Refusals: `closed`, `no-session` (no usable `dispatch_session`),
  `no-worktree`, `custom-command` (a custom `beadweaver.lite.sessionCommand` cannot be resumed).
- **Hide session** (`beadweaver.hideSessionBead`): `Terminal.hide()` on the live session terminal; the process keeps
  running. `hide()` hides the panel but VS Code keeps the terminal as `activeTerminal` (spike (a)). Refuses
  `no-session` when nothing is live.

These replace *Attach*, *Take over* and *Connect…* **for seeing a session**; those verbs themselves are removed by
bw-eptd.6 (Take over) and bw-eptd.7 (Connect…).

### What a session's end records (bw-anmf)

*(Built: [sessions.ts](../../src/dispatch/sessions.ts) `onDidEndCommand`/`onDidClose` carry a `SessionExit`,
[sessionTail.ts](../../src/dispatch/sessionTail.ts), the terminal adapter and `captureSessionOutput` in
[extension.ts](../../src/extension.ts), and [verify.ts](../../src/dispatch/verify.ts) `exitNote`.)*

A session that ends with no transcript used to leave no trace of why. Now, when the `bead <id>` terminal's command ends
(`onDidEndTerminalShellExecution`) or the terminal closes (`onDidCloseTerminal`), the registry's `onSessionEnded` carries
what VS Code reported, and the session-end chain writes it before push and verify, for interactive sessions as for any
other:

- `dispatch_exit_code` — the command's exit code (`0` included), from shell integration; at a close with no command-end
  event, `Terminal.exitStatus.code`. Cleared when VS Code reports none (an end with no status leaves the key unset, not `0`).
  The first end seen wins: a close after a command end does not replace its code.
- `dispatch_session_log` — the last 16 KB of the command's terminal output, escapes stripped, in extension storage
  (`sessions/<bead>.log`), rewritten at every end; unset when there was no output or the folder is unwritable. It is read
  from the stream started at `onDidStartTerminalShellExecution`, so it needs shell integration, same as the exit code.
- Verify's no-handoff reasons (nothing written, or only an earlier attempt's handoff) end with
  "the session exited with status N" and "its output is in <log>" when those are recorded.

Not recorded: a terminal that closes with neither shell integration nor an exit status (nothing is known), and a session
the user stopped (Stop touches no bead field).

**It comes forward when it needs you.** A live session whose Claude Code session file
(`~/.claude/sessions/<pid>.json`, [claudeSessions.ts](../../src/dispatch/claudeSessions.ts)) reports `status: "waiting"`
is attributed to its bead (`attributeSessions`'s `waiting` set). An `in-session` bead with one joins Needs You once, as
`session-waiting` (*Waiting on you*, first move *Answer*, the Active Beads *Needs you* node rather than *Working*), and
raises one notification, "`<id>` is waiting on you", with a **Show session** button (`notificationActions`;
`session-waiting` is in `beadweaver.notifications.notifyOn`'s default). It is not raised again while it stays waiting.
The file's `waitingFor` names the dialog open on screen. A `waiting` session whose transcript ends on the user's row
asked nothing (its turn died mid-request, bw-tagp) and counts as stopped, **except** where `waitingFor` is `input needed`,
`permission prompt`, `sandbox request` or `worker request`: those are waiting whatever the transcript holds (bw-ptue).
**Why.** Claude Code (2.1.358) writes a pending AskUserQuestion call to the transcript only once it is answered, unless a
PreToolUse hook matching it made it write sooner. This repo has such hooks and a freshly set-up repo may not, so there
a question left the bead showing Running. `npm run check:question-waiting` proves the behavior against a real session.

**Lifetime.** The handoff no longer ends the session ([Verify](#verify)): it stays alive, hidden, through Verifying
and Ready to merge, and is closed when the merge queue lands the bead or Set aside… sets it aside. A live session —
idle after its handoff or waiting on the user — **counts against the session cap** (`beadweaver.lite.maxSessions`, bw-yava) in the launcher, the
wait queue and the model's ledger (bw-bmtp's rule that a user-started conversation bypassed the cap is reversed).
The spike measured ~306 MiB working set per idle `claude.exe` (5 sessions, controlled), so the default cap of 30 is
roughly 9 GB at 30 sessions, which is why the default cap is 8 (bw-jbnb.7, bw-zeev).

**Typing into a session from Windows:** the default terminal profile is PowerShell, which turns an unquoted
comma-separated argument (`--setting-sources project,local`) into a space-separated list. Any flag Beadweaver types
through `sendText` whose value contains a comma must be quoted (`isolation.ts` already quotes
`--setting-sources "project,local"`).

## Gate vocabulary on screen (bw-uvke.15)

On screen, "gate" means only a lifecycle gate: a point where work is checked with a chosen mode
([gates.md](gates.md)). Every other use gets its own word; the internal names stay.

| On screen | Internal name |
|---|---|
| merge guard | `scripts/dispatch/merge-gate.js` (the project `PreToolUse` hook) |
| merge checks | `gateCommands`, the `bead.merge-gate` validation event |
| held for capacity | `capacityGate.ts`, the `window:`/`week:` wait reasons |
| Needs setup (a bead with a blocking label or no criteria; board lane "Ready, needs setup") | the `gated` state, `gate-label`, `dispatch.gateLabels` |
| criteria check | the `criteria` eligibility gate |

`src/test/suite/vocabulary.test.ts` fails on any other "gate" in a view model or dispatch string that reaches a screen.

## Naming the parties: "the user", "agent" and "Beadweaver" (bw-eaey, amended bw-bztz)

**Every piece of text names the three parties the same way: the person using the product is "the user", an AI is "the
agent" (or "agents"), and the product is "Beadweaver". Never "I", "me", "my", "we", "you", "your", "human" or "person"
for any of them.** This covers screens, webview copy, notifications, QuickPicks, settings descriptions, every question
or option an agent puts to the user (AskUserQuestion), every prompt sent to a session, the kit's commands, hook
messages and policies, and the docs. The pronouns flip meaning with the reader: the same sentence is the agent's "I"
in a question and the user's "I" in an option label. This amends bw-eaey, which chose "human"; "user" replaces it
(2026-11-15), and the rule now also covers second-person prose on screens the user alone reads and names the product.

Code identifiers, setting keys and stored values are not prose and keep their names (`human` validation type,
`human-before` mode, `humanNotes.ts`); their on-screen labels say "User", "approval before" and so on.

**Why.** A dispatched session asked (2026-11-08): "my rules forbid editing other beads ... 1. I edit bw-bmfa
(Recommended): You authorise one bd update". There "I" is the human in the option label and the agent in the question.
Written with the parties named, the same dialog reads:

> Criterion 3 says update bw-bmfa, but agents may not edit other beads. How should bw-bmfa be updated?
> 1. **Human edits bw-bmfa** -- the human authorises one `bd update`...
> 2. **Agent puts the text in the handoff** -- the human applies it at merge.

Rules:

- Say "the user" and "the agent" (or "agents" in general), and "Beadweaver" for the product. Not owner, operator,
  lead, reviewer, approver, human, person, "the extension" or "the app".
- There is no exemption for a screen only the user reads: "You approve the plan in chat" is "The user approves the
  plan in chat"; "Just me, on this project" is "Just this user, on this project"; a count such as "0 need you" is
  "0 need the user". Imperative button labels ("Edit this gate…") need no subject and stay.
- Dated decision entries and quoted history are left as written.
- The create guard's manual-criterion detector (`kit/hooks/lib/manual-criteria.js`) flags a user *doing*
  something (confirms, judges, opens ...), not the word "user", so an automated criterion may name the user.
- Enforced for the Gates page and editor by `src/test/suite/partyNames.test.ts`; `REVIEW_GUIDE` in
  `scripts/ui-review/mcp-server.js` states the same rule.

## UI verb Start, code term sling (bw-syyh)

**The user-facing verb is Start; code and metadata say "sling".** Everything a user reads says Start, Starting…,
started (command titles, the walkthrough, toasts, progress titles, pending labels, buttons, setting descriptions);
a queued bead reads "Queued: waiting for …". The shown-session sibling is *Start & show* (`startSessionBead`). Command
ids are `beadweaver.startNext`, `startBatch` and `startEpic`; `launchBead` and `startSessionBead` kept their ids.

**Why the split.** "Sling" is Gas Town's term and reads as jargon to Beadweaver's users. But the word stays in two
places where renaming costs a lot and buys nothing a user sees:

- **Persisted data.** The Start verb writes `dispatch_sling` (historical name, `META_SLING`) on every dispatched bead,
  read by the merge gate's ownership rule, the dispatch model and the wait queue, and records the event kind `sling`
  in the event log. Renaming either needs a migration or a dual read for every existing bead and log.
- **Internal identifiers.** `slingBatch`, `epicSling.ts`, `SlingPreviewPanel`, the webview `sling` message,
  `scripts/demo/*sling*` and the tests keep the name, because Gas City's own CLI is `gc sling` and the city bridge
  maps to it one to one (`src/backend/gasCityWriter.ts`), and a repo-wide rename would conflict with every
  in-flight bead branch. Pack, Gas City and Gas Town docs keep "sling" as upstream vocabulary.

Do not "fix" the internal name to match the UI. If it causes real confusion later, file a bead for it.

## UI term bead, never "issue" (bw-hfze.6)

**The user-facing term for a work item is "bead".** View names (Active Beads, All Beads), command titles (Create
Bead…, Close Bead…, Reopen Bead…, Undefer Bead, Refresh Beads, Filter Beads by …, Open Beads List), toasts, errors,
empty states, webview headings and the walkthrough all say bead. The walkthrough's first step defines it once, in
plain words (`media/walkthrough/setup.md`).

Why: users see "bead" anyway (the product name, `.beads/`, `bead/<id>` branches, `/bead`); "issue" collides with GitHub
Issues and Jira in the same repo, which beads do not sync to; a bead is more than a ticket (acceptance criteria, a
lifecycle, a session, a branch, a merge); and "issue" suggests a problem when epics and features are not. bd's own CLI
says "issue"; that is bd's output and is not reworded.

Out of scope, kept as is (the sling precedent above): command ids (`beadweaver.createIssue`, `closeIssue`, …), the
view id `beadweaver.epics`, code identifiers (`Issue`, `IssueBackend`), persisted data, and text quoting bd output.

## Vocabulary: one on-screen word per state and verb (bw-hfze.1)

**The journey reads the table's words too (bw-hfze.9).** The event log stores internal names (`StateEventTo`: `running`,
`needs-merge`, `merged`, `parked`...); `journeyOf` adds a `word` to every state from `STATE_EVENT_WORD`
(`src/dispatch/model/journey.ts`): Queued · Working · Verifying · Ready to merge · Checks failed · Needs the user · Done ·
Merging. A screen shows `word`, never `state`.

**Every screen says the same word for the same state, and no word means two things.** This is the tier-1 list: the words
a PM or engineer reads on any surface. Engine words (sling, handoff, worktree, slot, pool) are tier 2, decided with
customers, and are not touched here. Applying the list to the screens is bw-hfze.2; the single state-to-group table every
view reads is bw-hfze.8 (built: `STATE_TABLE` in `src/dispatch/model/dispatch.ts`, see
[dispatch-views.md §4.12](dispatch-views.md)); splitting the overloaded words is bw-hfze.4. Source: the design review's vocabulary section
(`docs/drafts/design-review/02-design-review.md`, 2026-10-26) and the proposal agreed on 2026-11-05 and recorded as a
comment on bw-hfze.1. Where the two differ, the later proposal wins.

**Principle.** Internal states are a strict refinement of customer states: every internal state maps to exactly one word
below. Show a distinction only when the next action, or who moves next, differs. Raw facts (bd status, label, reason,
last state event) stay one click away in the inspector.

**Open for the user at Merge:** the waiting group is written "Needs the user" because the party-naming rule above forbids
"you" on screen ("0 need you" is "0 need the user"). The 2026-11-05 proposal wrote "Needs you". If "you" is kept as a
recorded exception, change this one row and bw-hfze.2 follows.

| Concept | On-screen word | Replaces (retire) | Where the old words appear today |
|---|---|---|---|
| Waiting on the user | **Needs the user**, with one reason: Question · Decision needed · Checks failed · Merge conflict · Ready to merge · Session ended · Runner offline · Needs repair | Needs you, Waiting on you, needs-input (as a word on screen), Input needed | `src/views/needsYouModel.ts`, `dispatchTreeModel.ts`, `dispatchPanelModel.ts`, `dispatchStrip.ts`, `src/dispatch/model/dispatch.ts`, `webview/dispatch/trace.tsx`, `epicBox.tsx` |
| The system working | **Working** (detail words kept inside it: Running, Verifying, Merging) | In session, System working; Running as the group name | `src/views/dispatchPanelModel.ts`, `dispatchGraphModel.ts`, `src/dispatch/model/dispatch.ts`, `webview/dispatch/now.tsx`, `graph.tsx` |
| Ready to start | **Ready** | Eligible | `src/views/dispatchTreeModel.ts`, `needsYouModel.ts`, `dispatchPanelModel.ts`, `src/dispatch/model/dispatch.ts`, `webview/dispatch/components.tsx` |
| Blocked by a dependency | **Waiting on other beads** | Blocked (for dependencies only; "Blocked" stops naming a dependency wait) | `src/views/dispatchTreeModel.ts`, `dispatchPanelModel.ts`, `dispatchGraphModel.ts`, `cardAnatomy.ts`, `webview/dispatch/components.tsx` |
| Done or landed | **Done** (and **Won't do** for a bead set aside) | Landed | `src/views/dispatchGraphModel.ts`, `cardAnatomy.ts`, `src/gates/lifecycleModel.ts`, `webview/dispatch/now.tsx` |
| What a bead unblocks | **Unblocks** | Unlocks, Opens, Advances, Reach, "frees N" | `src/views/dispatchTreeModel.ts`, `dispatchTrees.ts`, `dispatchGraphModel.ts`, `nowModel.ts`, `src/dispatch/model/dispatch.ts`, `model/graph.ts`, `webview/dispatch/planner.tsx`, `now.tsx` |
| The terminal verb | **Show Session** (counterpart **Hide Session**) | Talk (bw-wbkk, closed); "Show session" in lower case | `webview/dispatch/now.tsx`, `src/views/dispatchGraphModel.ts`, `cardAnatomy.ts`, `src/gates/lifecycleModel.ts` |
| The customer noun for a work item | **bead** | issue (bw-hfze.6, closed; [section above](#ui-term-bead-never-issue-bw-hfze6)) | `src/views/issueCommands.ts`, `formCommands.ts`, `package.json` command titles |
| Readiness buckets shared by the Graph, Beads list, Board, Lanes and ledger | One set of groups. Backlog (not in active views): **Ready** · **Waiting on other beads** · **Needs acceptance criteria** · **Needs** + the gate label's own name (for example Needs design) · **Decision needed** (a bead whose bd status is `blocked`, with no unmet dependency: Sling refuses it, bw-hfze.10) · **Human only** · **Later**. Active: **Queued** · **Working** · **Needs the user** · **Done** | Ready / In flight / Next / Later; Eligible / In flight / Gated / Blocked / Draft and deferred; In flight / Ready now / Ready-gated / One step / Further out; In flight / Ready / 2 steps / 3+ steps; the ledger's seven groups | `src/dispatch/model/dispatch.ts` (`visibleGroupOf`, `activeNodeOf`, `activeBeadsGroupOf`, `attentionGroupOf`, `sidebarGroupOf`), `src/views/cardAnatomy.ts`, `dispatchPanelModel.ts`, `webview/dispatch/planner.tsx` |

The file lists are a starting point from a search for these words as quoted strings in non-test source, not an audit;
bw-hfze.2 finds the rest when it applies the list.

**Queued** means only waiting for a free session (the note names what for: a session, a bead that must finish, or a usage
reset); it is not Working. **Working** holds only things actually moving.

**Flags, not states** (badges on a row): Held · Still queued · Over spend limit · No commit · Stalled · Billed differently ·
Stale.

**Retired words that must leave the screen:** Gated, Needs planning, Eligible, Yours, In session, In chat, Retrying,
Input needed, Send back, Take over, Talk, Waiting on you, Landed, Parked as a state word, and "Blocked" for a dependency
wait. A Retry tooltip is retired with them.

**Settled in bw-hfze.2 (Needs setup):** **Needs setup** stays as the one state-level word for the `gated` state
(`STATE_PRESENTATION.gated.word`, the state bar, the Board and ledger columns, the Beads list group), because a
state-level table has no room for the label's name. The specific reasons are detail under it: **Needs acceptance criteria**
on a card whose criteria gate fails, and the label's own name (Needs design) when a gate label holds it. The
[Gate vocabulary](#gate-vocabulary-on-screen-bw-uvke15) table keeps "Needs setup" for the same reason.

**Words the surfaces use under these (asserted by `src/test/suite/vocabulary.test.ts`):** the state-level words are
**Running**, **Verifying**, **Merging** (all inside Working), **Session ended**, **Runner offline**, **Decision needed**,
**Checks failed**, **Review** (merged, with [after-merge] steps left for the user), **Cleanup pending** (Done when retryable), **In progress elsewhere** (a bead claimed outside Beadweaver,
including a manual claim, which also reads Working) and **Later** (deferred, and a bead two or more steps from ready).

**Overloaded words split (bw-hfze.4).** Four words each named several things. Each meaning gets its own on-screen word;
internal names (`blocked`, `stale`, `parked`, `hold:mayor`, the handoff outcome `blocked`, `dispatch_wait_reason: blocked`)
are unchanged. `src/test/suite/vocabulary.test.ts` fails on a screen string that says "Blocked", "Stale" or "Parked".

| Internal meaning | On-screen word |
|---|---|
| `waiting` state, Active Beads' `blocked` node, the Beads list's bd status `blocked`, the graph card "Blocked by N" | **Waiting on other beads** (graph card: "Waiting on N") |
| handoff outcome / `waiting_reason: blocked` (the session needs the user's choice) | **Decision needed** |
| a claim with no activity past `dispatch.staleAfterDays` (`stale`, the `yours`+stale card) | **Claim idle** (row suffix "· claim idle", card "Claim idle 5d") |
| a planner judgment whose children changed (`judgmentStale`) | **Judgment outdated** |
| a queued bead past `waitAlertMinutes` (`queue-stale`) | **Still queued** (already on the flags list) |
| `parked` state, tests already fail on main | **Merging** (graph: "Merging · main is red"; the word list files it under Working) |
| the hold overlay (verb Hold / Release hold) | the verb is **Hold**; the state is **on hold** ("Running - on hold") |

Capacity ("Held for capacity") is a separate meaning, settled in [Gate vocabulary on screen](#gate-vocabulary-on-screen-bw-uvke15),
and keeps its words.

**Why.** Measured on 2026-10-26 (kit and panel inventories): waiting on the user had three names, working had four, one
idea ("what this unblocks") had five, and readiness was cut five ways across five views, so a user could not tell whether
two labels meant the same thing. About seven separate state-to-view mappings in `src/dispatch/model/dispatch.ts` disagree with
one another and with the Lifecycle table above, which is the label layer only and does not cover every state.

## State colours: one theme colour per state (bw-hfze.7)

**Every surface paints a state in the colour in this table, and a colour is on exactly one row.** The table is the
`STATE_COLOURS` constant in `src/dispatch/model/stateColours.ts`; `src/test/suite/views/stateColours.test.ts` fails when this
page and the constant disagree, and `node scripts/check-state-colours.js` fails when a file in `webview/` or
`src/views/` uses a state-family theme colour (`charts.*`, `testing.*`, `editorWarning.*`, `errorForeground`,
`disabledForeground`, a status-bar warning) that is not a row here. Each stylesheet defines `--st-<key>` from the table
(`stateCssBlock()` prints the block) and reads that, never a raw `--vscode-charts-*`; tree items read the token through
`stateToken(key)`. Tokens are VS Code theme colours, so light, dark and high-contrast themes each supply their own value
(bw-qzpx). The cue column is the non-colour channel: an icon on every row, so a colour-blind or high-contrast user
reads the same state without the hue.

| Word | Token | Cue (icon) | Surfaces |
|---|---|---|---|
| Needs the user | `charts.orange` | `bell` | Sidebar rows and group, Dispatch strip, Now/Graph/Board cards, state bar, status bar count, decision and close-out headers |
| Working | `charts.blue` | `pulse` | Sidebar rows, strip, Now/Graph cards, state bar, session slots |
| Queued | `charts.purple` | `clock` | Sidebar rows, strip, state bar, Now/Graph cards |
| Ready | `charts.green` | `circle-large-outline` | Sidebar rows, strip, state bar, cards, planner |
| Waiting on other beads | `descriptionForeground` | `circle-slash` | Sidebar rows, state bar, cards, Graph and Lanes |
| Needs acceptance criteria / Needs + a gate label | `charts.yellow` | `checklist` | Sidebar rows, state bar, cards, Gates and planner |
| Human only | `list.deemphasizedForeground` | `account` | Sidebar rows, state bar, cards (the user’s, in progress outside the dispatcher) |
| Later | `disabledForeground` | `calendar` | Sidebar rows, Beads list, Board |
| Done | `foreground` | `check` | Sidebar rows, cards, Graph, ledger, close-out |
| Won’t do | `charts.lines` | `close` | Beads list, Graph (a bead set aside) |
| Unblocks | `textLink.foreground` | `arrow-right` | Graph and Dependencies highlight, minimap, planner |
| Critical path | `charts.red` | `flame` | Graph card outline, Dependencies edges, minimap |
| Met / passed | `testing.iconPassed` | `pass` | Decision and close-out criteria, bead panel, file add |
| Not met / failed | `testing.iconFailed` | `error` | Decision and close-out criteria, bead panel, file delete, conflicts |
| Engine alert | `editorWarning.foreground` | `warning` | Status bar background (capacity, tool version, main behind, push pending), capacity meters, planner full |
| Error | `errorForeground` | `error` | Form errors, Delete and Close buttons, a refused sling |

**Decisions in the table.**
- **A reason is not a state.** Question, Decision needed, Checks failed, Merge conflict, Ready to merge, Session ended,
  Runner offline, Needs repair and the flags that ask the user to act (Stalled, No commit, Over spend limit, Still
  queued, Stale, Billed differently) are all **Needs the user**: one colour, told apart by their own icon and word. A
  failed check is not a second red state; red is Critical path only.
- **A gated bead stays Needs setup wherever it is drawn.** A bead held by a gate label (`needs-design`,
  `needs-decision`) is in the Needs setup state: its sidebar row, its card (drawn with the blocked kind's dashed ring),
  its Needs the user row if a list shows it there, and the state bar all use the Needs setup colour, never the
  attention colour.
- **Engine-health alerts do not share the attention colour.** A low-capacity, tool-version, main-behind or push-pending
  alert is the engine's, not the user's: it uses the Engine alert row (the status bar's warning background and the
  capacity meters), and the status-bar count of beads that need the user is the Needs the user colour on its text with a
  `bell` icon. Two things the user must not confuse are therefore never one hue.
- **Outcomes are not states.** A criterion met or unmet, and a file added or deleted, use `testing.iconPassed` and
  `testing.iconFailed`, so green on a criterion is never the Ready green and the decision screen's one highlighted
  criterion is drawn with a border and a marker, not a solid fill that reads as a text selection.
- **Done recedes.** Done uses the plain foreground (a check says the rest); the state bar sizes by count, and a quiet
  colour keeps the largest segment from being the loudest.
- **Queued is not Working**: purple against blue, `clock` against `sync` ([vocabulary](#vocabulary-one-on-screen-word-per-state-and-verb-bw-hfze1)).

## Launch and takeover

Built: `Launcher` in `src/dispatch/launcher.ts` (wired in `src/extension.ts`).

- **Launch** (`beadweaver.launchBead`), in this order: re-read `bd ready` and `bd list`; refuse
  `not-ready` if the bead is not in `bd ready`; run `checkEligibility` on the bead
  (refuse `ineligible`, naming every reason); if the beads holding a session slot — labelled `dispatch-running` or
  `dispatch-retrying`, or with a live `bead <id>` session terminal whatever their label (bw-eptd.2: a session idle
  after its handoff, or waiting on the user, still holds one; matching the model's `usesSlot` and the wait queue) — number
  `beadweaver.lite.maxSessions` (VS Code Settings, user scope only: a repo's `.vscode/settings.json` cannot change it; default 8; bw-yava) or more, the sling does not start a session at all: it
  **queues** the bead instead ([Wait queue](#wait-queue-bw-hjrn3)) and `LaunchResult` comes back
  `{ launched: true, queued: true }`, not a refusal — the sling had an effect, just not the one asked
  for. Otherwise the **dispatcher owns the bead from
  sling** (bw-rdcs.2; the session never claims or releases): create `bead/<id>` and the worktree
  `.beads/worktrees/<id>` (the kit hooks' names; reused if they
  exist; a **new** branch is cut from the integration ref `refs/beadweaver/<the repo's default branch>` (§ "The repo's default branch" in [main-authority.md](main-authority.md#412-which-branch-is-main-bw-ktag)), not from the local default branch,
  which lags what the queue has landed whenever its post-push `merge --ff-only` is refused and stays behind
  (bw-vftd, bw-mjzh.4). One local read, **no fetch**. Both `bd-claim.js` (`resolveStartPoint`,
  `kit/hooks/lib/git-workspace.js`) and `ensure()` do this. Ref absent: the local default branch, with a note when there is an
  `origin` (`Base: ...` in the claim output, `startNote` on the workspace); no `origin`: local, silently. A claim never
  fails over it. Reattaching an existing branch is unchanged) and pin the worktree to the main store with an absolute `.beads/redirect` (bw-nakg: the worktree's tracked
  `.beads/metadata.json` + `config.yaml` otherwise let a `bd` that cannot ask git for the main checkout auto-start a
  Dolt server of its own with no database, so the session could not write its handoff; the redirect is gitignored,
  rewritten on every reuse, and `node scripts/dispatch/repair-worktree-stores.js` repairs worktrees that already ran one);
  write `dispatch-running`; set status `in_progress`; record metadata `git_branch`,
  `git_worktree_path` and `dispatch_session` (the id the launcher chose and passes as
  `claude --session-id`; nothing in this path clears it); then start the session. There is one way to start it
  (bw-eptd.7 removed `beadweaver.lite.sessionMode` and its `background` mode, `claude -p` with a headless ask channel;
  [decision](../decisions.md#dispatched-sessions-ask-through-a-permission-broker-not-refusal-alone-across-three-launch-modes-2026-10-0710-bw-napf-bw-pcvv-bw-qjxw2-bw-urfw-bw-rdcs15-bw-dejk-bw-zfkb1-bw-tcpd-bw-zfkb2)):
  - an **interactive terminal, hidden** (bw-eptd.2: `hideFromUser`, never `show()`n by the
    launch) named `bead <id>` in the worktree running
    `claude <permission flags> --name "bead <id>" --session-id <uuid> "/bw-dispatch <id> <handoff path>"` (no `-p`;
    `--name` (bw-gfmd) labels the session in claude's `/resume` picker; every resume passes it too). Nothing appears on
    screen until the user asks with *Show session* or the session needs them ([Session visibility](#session-visibility-show-session-hide-session-bw-eptd2)). The flags are the
    launcher's usual set asked for **without a session id**: `--permission-mode auto` (bw-tcpd: the user overriding the
    spike's `manual`), the deny list with PowerShell twins, the isolation settings, and **no ask config or prompt tool**: auto
    mode's classifier decides and never asks the user ([measured in the spike](clean-install.md)); only the deny list is a hard stop. The session does not exit when `/bw-dispatch` finishes; its end is the handoff
    record ([Verify](#verify), bw-zfkb.3). This reverses bw-rdcs.2's no-terminal rule and bw-pcvv's headless ask design for
    dispatched sessions. The flags are composed only by `liteSessionFlags` ([permissions.ts](../../src/dispatch/permissions.ts)), which the clean-install probe also calls (bw-eptd.7).
  *Show Session* on a bead with no live session, a failed check sent back into the session, and an integration fix resume it the same way: the bead's session terminal, hidden unless Show Session shows it, running `claude <permission flags> --resume <dispatch_session> …` (no `-p`) in `git_worktree_path`. One process per transcript (bw-eekp) still holds: a session kept alive after its handoff (bw-eptd.2) is typed into, or closed before a resume starts, rather than refusing it. If anything after the label write throws, the label is removed and
  the status set back to `open`. `beadweaver.lite.sessionCommand` still replaces the whole command
  (`{id}` and `{session}` substituted; `{permissions}` for the [permission flags](#permissions-bw-napf)) and runs the same way, in the bead's terminal.
- **When the process exits** (any exit code, or failing to start), the registry reports the session
  ended — no shell integration or closed terminal is involved. The extension then **pushes the bead
  branch to origin** ([Bead branch pushes](#bead-branch-pushes-bw-rkyk); a repo with no
  `origin` skips the push, same as the merge queue's own push, [decision](../decisions/archive/product.md#a-repo-with-no-origin-remote-skips-the-session-exit-push-too-no-warning-2026-10-11-bw-hfhc);
  any other failed push is shown as a warning and does not skip verify) and then runs [verify](#verify).
  The branch is pushed after every session exit. Every session runs in the bead's terminal; *Relaunch* of a session-lost bead opens a new one.
- **Bead branch pushes (bw-rkyk, rewritten by bw-mjzh.6).** <a id="bead-branch-pushes-bw-rkyk"></a> A bead branch is
  **append-only** ([main-authority.md 4.8](main-authority.md#48-bead-branches-are-append-only-nothing-rebases)): it takes
  the integration ref by `git merge refs/beadweaver/<main>` (a merge commit on the branch), never by rebase, so origin's
  copy is always an ancestor of the local branch and every push is a plain fast-forward. The push
  ([branchPush.ts](../../src/dispatch/branchPush.ts) `pushBeadBranch`) is
  `git push -u origin refs/heads/bead/<id>:refs/heads/bead/<id>`: no `--force`, no `--force-with-lease`, and no recorded
  tip (`git_pushed_commit` is retired; a bead that still carries it ignores it). A branch someone else pushed to, or one
  rewritten locally against the rule, is refused by origin as non-fast-forward and shown as the push warning ("not an
  ancestor of the local branch, so it was not overwritten"), never overwritten. No Claude session may force-push (the deny
  list and the forbidden-actions guard refuse every force) and may not rebase a `bead/*` branch (the guard's
  `rebase-on-bead` rule, [kit/POLICY.md](../../kit/POLICY.md)); no source path forces a push
  (`src/test/integration/noForcePush.test.ts`), the one remaining lease being the merge queue's cleanup *delete* of
  origin's `bead/<id>`, pinned to the tip just judged contained. *Why*:
  [the append-only decision](../decisions.md), which amends the
  [Git profile](../decisions.md#git-profile-autonomous-local-2026-10-01-bw-c5g) entry's leased force-push.
- **Folder trust (bw-znky).** A `claude` TUI started in a folder it does not trust stops at "Is this a project you
  trust?" before it writes any session file, so the bead would look Running with nothing running. A fresh sling
  therefore checks first (`src/dispatch/folderTrust.ts`, `Launcher.launch`, after the worktree exists and before the
  claim) against Claude Code's state file (`<CLAUDE_CONFIG_DIR>/.claude.json`, else `~/.claude.json`), whose
  `projects[<path>].hasTrustDialogAccepted: true` entries are its trust.
  **How Claude Code resolves trust for a worktree (bw-rjhq).** Inside a git repository the entry it looks up is the
  repository's root, and for a linked worktree that is the **main checkout's root**, not the worktree's own path
  (its [permissions page](https://code.claude.com/docs/en/permissions.md), "Project allow rules and workspace
  trust": "as it does for saved rules"); its dialog there reads "Trust this repository?" and names the main checkout.
  A trusted folder *above* the repository does not count: the dialog appears again. Outside a repository a trusted
  folder covers the folders below it. The path is matched **exactly**, with forward slashes, so `c:/repo` does not
  answer for `C:/repo`, and the spelling it looks up is the one of the folder it was started in. Established by
  starting a real Claude Code 2.1.x in a worktree on a new config folder
  ([first-run.js](../../scripts/hermetic-run/first-run.js)): trust for the main root in the start folder's spelling
  started the session; the other drive-letter case, or only a parent folder, stopped at the dialog. An entry for the
  worktree's own path in the exact spelling also started it; Beadweaver does not rely on that.
  So `trustRoot` finds that root (reading the worktree's `.git` file and `commondir`), `isFolderTrusted` asks whether
  the user trusted *it* (in a repository, nothing above it counts), and `trustFolder` records it under **both
  spellings of the drive letter**, since the start folder's spelling is the shell's to choose. Trusted: launch as
  before, no question; a root trusted under one spelling gets the other added without a question, being the same
  folder. Untrusted: a modal asks **Trust this folder** or Cancel, naming the main checkout. Trust writes that root
  (rest of the file kept, read back) and launches; Cancel or dismissing launches nothing, writes no trust and leaves
  the bead open with the worktree this call created removed (refusal `untrusted`). Beadweaver never records trust
  without that choice, never runs a session in an untrusted folder, and does not detect the prompt after launch. A
  state file that is not JSON is never overwritten: the launch is refused. A custom `beadweaver.lite.sessionCommand`
  is not `claude`, so it is not checked. The confined sessions on Windows keep their own state file, and `carryTrust`
  takes the user's trust for the root there by the same rules
  ([clean-install.md](clean-install.md#32-the-os-boundary-on-windows-bw-dhns6)). *Why not the worktree path, as
  before bw-rjhq*: the first confined session of the 2026-12-30 hermetic run had a trusted entry for its worktree,
  spelled `c:/…`, and stopped at the dialog for `C:/…/foreign-repo`. *(Not covered: queue starts and relaunch of a
  lost session, which still start without the check; a path that differs from Claude Code's in more than the drive
  letter's case, for instance through a junction.)*
- **A bead branch checked out in the main checkout (bw-axzc.3).** If the user checks out `bead/<id>` in the main
  checkout, git refuses a second worktree for it and refuses to delete it. Three places detect that and say it plainly,
  `bead/<id> is checked out in <main checkout>; switch it to another branch, or use Open bead worktree`, never git's
  "already checked out" text: dispatch (`gitBeadWorkspaces.ensure` throws `BranchCheckedOutError`, and the launcher
  moves the bead to Needs you with `waiting_reason: blocked` and that sentence as `failure_reason`, from a sling and
  from the wait queue alike; nothing is created); the kit's claim (`locateWorkspace`, the same sentence on stderr);
  and the merge queue's cleanup (`removeBranch` checks first, deleting neither copy, so the bead goes
  `dispatch-cleanup-pending` with the sentence and the retry succeeds once the checkout has moved).
  **Open bead worktree** (`beadweaver.beadWorktree`, [openWorktree.ts](../../src/dispatch/openWorktree.ts)) opens
  the bead's recorded `git_worktree_path` in a new window (`vscode.openFolder`, `forceNewWindow`), so looking at a
  bead's work never needs a checkout of its branch.
- **The handoff script travels with the extension, not the repo (bw-rdcs.16; supersedes bw-mgcq).** A worktree of
  any repo other than Beadweaver has no `scripts/dispatch/handoff.js`, so the launch resolves the script inside the
  running extension (`<extension>/scripts/dispatch/handoff.js`, packaged by the `!scripts/dispatch/handoff.js` line
  of `.vscodeignore`) and passes its forward-slashed absolute path as the second argument:
  `"/bw-dispatch <id> <path>"`. The command file reads `$1` (the id) and `$2` (the path) and runs `node $2 $1 <file.json>`;
  with no `$2` (a custom `sessionCommand` that does not use `{handoff}`) it falls back to the repo's own copy. The
  [permission flags](#permissions-bw-napf) allow exactly `Bash(node <path>:*)`. A path with a character outside
  `[A-Za-z0-9._:/@+-]` (a space) is not passed, since it would have to be quoted into a command line. Because the path is
  resolved from the running extension at each launch, the script cannot be a stale copy. The command file *is* installed
  into the workspace (*Install Commands*), so it can be stale: both it and the script carry a contract version
  (`bw-handoff-contract: N` marker, `CONTRACT = N`), kept equal by a test, and a differing installed copy is
  already offered for overwrite. Command arguments are numbered from `$0` in Claude Code (`/cmd a b`: `$0`=a, `$1`=b),
  so the command file reads the bead id as `$0` and the script path as `$1` (contract 2, bw-awzr; contract 3 adds `attempt` on unmet criteria and the pre-allowed/asking command lists, bw-cemq; contract 4 adds `check` on met command criteria, bw-phxb.9). `{handoff}` is substituted in `beadweaver.lite.sessionCommand`.
- **Sling record** (bw-zywh.3): after the session starts, the launch writes metadata `dispatch_sling`
  and reads it back. A refused launch, or one whose session failed to start, writes none. Format:
  `<UTC ISO time>[/r<rank>][/<name>:<number>...]`, e.g. `2026-10-05T12:00:00.000Z/r2/priority:1/age_days:3.5`.
  It is not JSON because the adapter limits metadata values to `[A-Za-z0-9._:/@+-]` (see
  [architecture.md](architecture.md)); `rank` is a 1-based integer and each score component name
  matches `[A-Za-z0-9_]+` with a finite number. `Launcher.launch(id, {rank?, score?})` takes the
  optional fields; the dispatch model supplies them once it exists (until then only the time is
  recorded). `encodeSling`/`decodeSling` in `src/dispatch/conventions.ts` are the only codec. If the
  record cannot be written or does not read back, the session is kept and `LaunchResult.recordError`
  says so (rolling back a running session for lost metadata would be worse); the extension shows
  it as a warning. This gives the override-rate metric from bead data alone, and `/bead` labelling
  and the merge gate (bw-zywh.4) key on its presence ([dispatch-views Q6, Q10](dispatch-views.md)).
- **A failed sling rolls back what it made (bw-rdcs.14):** if anything fails between the running label and the process
  start, the launcher removes the label, sets the status back to `open`, restores or removes each metadata key it wrote
  and discards the branch and worktree *it* created (`BeadWorkspaces.discard`; a reused branch or worktree stays).
  A rollback step that fails is named in the thrown error.
- **Race guard:** launches run one at a time per extension host, and the re-read happens inside
  that queue immediately before the label write, so a second launch sees the first's label (held
  state, cap count) — refused (not ready, ineligible) or queued (cap, or open blockers: bw-fuzw). Limit: two VS Code windows
  on one repo can still race between read and write; `bd` has no compare-and-set on labels.
- **Start & show** (`beadweaver.startSessionBead`, bw-eptd.6): the same launch, with the session terminal shown
  at once (`launch(id, ctx, onProgress, { show: true })`) instead of out of sight. It shows the same "Starting…"
  mark and phases as *Start* from the press (bw-zytd). A bead the cap queues starts out
  of sight when the wait queue starts it. There is no takeover: `dispatch-human` and *Take over* are gone
  ([Ownership verbs](#ownership-verbs-start--show-stop-set-aside-bw-rdcs9-bw-vbvr-bw-eptd6)).

### Wait queue (bw-hjrn.3)

Built: `WaitQueue` in `src/dispatch/waitQueue.ts` (wired in `src/extension.ts`, called from the same snapshot-change
hook as the merge queue). The only thing that starts a `dispatch-queued` bead.

- **Queuing a sling** writes, in order: metadata `dispatch_wait_reason` (`sessions` for the cap, `blocked` for a bead
  slung behind open blockers — see below, `pool:<name>` for a full resource pool (bw-hjrn.4) — same metadata key;
  a bead the capacity gate holds gets `window:<resetISO>` / `week:<resetISO>`, written by the wait queue), the `dispatch-queued` label, status
  `in_progress`, then [the sling record](#launch-and-takeover) as usual. The reason is stamped before the label for
  the same reason as `dispatch_started_at` before `dispatch-running` (bw-aakp): the label never shows with no reason
  to give. No workspace or session exists yet.
- **Starting it**: on every snapshot change (the same hook that drives the merge queue), the wait queue reads the
  `dispatch-queued` beads, oldest first by their sling record's own time (i.e. when each was queued, not when `bd`
  last touched it), and starts as many as the free slots allow. **Overlap preference (bw-yjdk.8)**: with
  `beadweaver.dispatch.preferNonOverlapping` (default true) it starts the oldest queued bead whose footprint
  (`footprintOf`, with the bead branch's changed files once it exists) shares no hot file (`hotspots`) with any
  dispatched, unmerged bead (running, retrying, live session, or `dispatch-needs-merge`). Advisory, never a gate: if
  every queued bead overlaps, the oldest starts anyway; a bead skipped 3 times (in memory, `OVERLAP_MAX_SKIPS`) goes
  next regardless. A skipped bead's `dispatch_wait_reason` becomes `overlap:<file> with <id>`
  (`waitReasonOverlap`, conventions.ts beside the pool prefix); starting it clears the reason as for any start. Off
  restores strictly oldest-first; a direct launch into a free slot and eligibility are unchanged. Before starting one, it **re-checks eligibility** —
  the bead's own `dispatch-queued` label is stripped first, since `checkEligibility` flags any `dispatch-*` label and
  every queued bead carries one by definition; a bead that lost its criteria or picked up a gate label while it
  waited is skipped, left queued, not started. A still-full pool (bw-hjrn.4) is checked separately, inside the
  launcher's own `startQueued` (not `checkEligibility`, which the wait queue's re-check only uses for the labelled and
  acceptance rules): the bead stays queued, its wait reason rewritten if it had named something else. Starting swaps the label (`dispatch-running` added, then
  `dispatch-queued` removed — add before remove, same as every other transition here) and does the rest of a normal
  launch (workspace, session id, metadata, the session itself) except the sling record, which is **not** rewritten:
  it still says when the bead was first slung, not when it finally started. A launcher refusal (lost a race for the
  slot to a sling made directly) or a throw leaves the bead queued and is reported, not fatal to the pass; like the
  merge queue, a call made while a pass is already running queues one trailing pass over the newest snapshot rather
  than overlapping it.
- **Slung behind its blockers (bw-fuzw)**: a sling of an open, otherwise-eligible bead that is not ready only because
  of open blocking deps (`blocks`, `conditional-blocks`, `waits-for`; never `parent-child`) is queued with reason
  `blocked` instead of refused `not-ready`; blocked wins over the cap. Those deps are its *effective* blockers
  (bw-ukrn, `effectiveBlockers` in `src/dispatch/epicSling.ts`): its own plus those of its open parent, transitively,
  since `bd ready` also omits a child of a blocked parent (bw-mmvr) — the same rule as the model's `waiting` state
  (`src/dispatch/model/graph.ts`). The parent itself is never a blocker; a closed parent passes nothing down. The
  sling's queue check, the wait queue's skip and `startQueued`'s re-check below all use this one rule. Every Start surface offers it on such a bead
  (state `waiting`, bw-vddu), not only Start Epic. A bead that is not open, unknown, already
  carries a `dispatch-*` label, or is ineligible is still refused. The wait queue skips a still-blocked queued bead —
  no launcher call, no report (it would repeat on every snapshot) — so an unblocked bead behind it takes the slot;
  `startQueued` re-checks and refuses `blocked` while any blocker is open. A blocker missing from the list counts as
  closed. Once unblocked, a bead still waiting on the cap has its reason rewritten to `sessions`. Nothing distinguishes
  a blocker that will close on its own from one that never will (an open question for the user, a bead outside the stack): the bead
  just waits, and joins Needs You past `waitAlertMinutes` like any queued bead. Start epic
  ([dispatch-views](dispatch-views.md)) is the batch form: this is what lets one sling run a whole stack.
- **Holds no slot**: only `dispatch-running` and `dispatch-retrying` do, so a queued bead never counts against
  the session cap (`beadweaver.lite.maxSessions`).
- **Needs You, past a wait**: `beadweaver.dispatch.waitAlertMinutes` (default 120) is how long a bead may sit
  `dispatch-queued` before it is the user's problem, not the system's — see the [Needs You bullet above](#lifecycle).

## Footprints (shelved)

Footprints — per-bead path globs, overlap refusal at launch, drift widening at verify — are
**shelved** ([decision](../decisions/archive/product.md#footprints-are-shelved-no-file-contention-concept-or-enforcement-for-now-2026-10-05-bw-mafk),
bw-mafk; v2 §Contention is not built). Nothing in the extension reads or writes `metadata.footprint`:
eligibility, launch, verify, the graph and the bead panel ignore it, and a bead launches without
one. A `metadata.footprint` already on a bead is left alone (the bead panel lists it with the other
metadata). `src/dispatch/footprint.ts` (the glob parser and overlap check) and its tests are kept,
imported by no production module, so reviving the idea is cheap; `META_FOOTPRINT` stays in
`src/dispatch/conventions.ts` for the same reason.

**Planning under shelved footprints** (bw-cjcj): `/plan-epic` still asks each child's likely
*hotspot files* (conflict-prone files, `docs/design/` pages, shared view code), records them on a
`Hotspots:` description line, and gives every group of siblings that shares one a size-1
`pool:plan-<epic>-<n>` label; siblings sharing none get no pool. It writes no `metadata.footprint`,
and the label is scheduling advice, never an eligibility gate (`eligibility.ts` is untouched).

**Footprint source** (bw-mafk.2, *built, not yet consumed*): `footprintOf(issue, branchFiles?)` in
`src/dispatch/footprintSource.ts` returns a bead's footprint as path globs. Precedence: the
measured list (`git diff --name-only main...bead/<id>`, passed by the caller, which does the git
call) when non-empty; else `metadata.footprint` (via `parseFootprint`); else the comma-separated
paths on the description's `Footprint:` line (reading stops at the first sentence end, so trailing
prose like "No src/ changes." is ignored); else `[]` (not an error). Pure, and never imported by
`eligibility.ts` (guard bw-tvqe.8).

**Hot files** (bw-yjdk.7): `hotspots(events, now)` in
`src/dispatch/hotspots.ts` returns the files with 2 or more `conflict` events
(`src/dispatch/events.ts`) in the 60 days up to `now` (ms; an event exactly 60 days old still counts).
A footprint overlap counts only on a hot file, so a broad declared glob (`src/dispatch`) does not
serialize everything: `overlapCounts(files, hot)`. With no `conflict` events at all it returns the
marker `ANY_OVERLAP`, meaning any overlap counts; conflict events that leave no file hot give an
empty set. Pure. The wait queue's overlap preference reads the events of every bead slung and updated in those
60 days, cached for a minute (`MergeQueueController.conflictEvents`), from one `bd export`
(`IssueBackend.storeCommentsByBead`), never a `bd comments` per bead: that started over a thousand processes in
one tick and froze the extension host for 35 s (bw-pytc). A failed export means no events, and the pass goes on.

## Stack rank (bw-aggm)

Metadata key `stack_rank` (`META_STACK_RANK`), on an epic (its order among epics) and on a bead (its order
within its epic). The stack rank is the order views show and the dispatcher launches in: epic rank, then child
rank (docs/design/dispatch-views.md §4.8). Value: a lowercase `a`–`z` string read as a base-26 fraction, compared
lexicographically, **never ending in `a`**; anything else counts as unranked. Sparse by construction:
`rankBetween(before, after)` (`src/dispatch/model/stackRank.ts`) yields a rank strictly between two neighbours (either
may be absent for the top, the bottom or an empty list), so a move rewrites only the moved item. Unranked items sort
after ranked ones by the older order (priority, unblocks, age, id). Priority and the score never write it except to
seed an unranked item or on an explicit re-sort; a reorder writes `stack_rank` only, never bd priority.

## Judgment keys (bw-1wr.13) *(reader built bw-kkqa.5; form built bw-1wr.16: Edit Bead form's Value/Flywheel/Size selects, inherited marked, writes stamp `judged_at`/`judged_children`; score built bw-1wr.14)*

The user's judgments behind the WSJF score (docs/design/dispatch-views.md §4.8; decision "The WSJF score",
docs/decisions.md). Set on an **epic**, so its children inherit them, or on a **bead** to override its epic.
Entered through /plan-epic and the Edit Bead form; no agent judges value or flywheel (bw-ccep).
**Size is the exception (bw-hkvs):** /plan-epic asks all three after the children are planned, and the agent proposes
the size (from the children's summed minute estimates: up to 60 is 1, to 150 is 2, to 300 is 3, to 600 is 4, more is 5,
with a one-line reason); the user can change it. An accepted or changed size is stored as `rank_size` with no marker; "don't know"
leaves it unset; in human-after and automatic (nobody asked) no judgment is written. The Edit Bead form is unchanged.

| Key | Value | Meaning |
| --- | --- | --- |
| `rank_value` | integer 1–5 | End-user value |
| `rank_flywheel` | integer 1–5 | How much it speeds up future work |
| `rank_size` | integer 1–5 | Job size; 5 is the biggest (it divides the score) |
| `judged_at` | ISO-8601 UTC | When the user last set any of the three |
| `judged_children` | string | The judged bead's direct child ids, sorted and comma-joined, at `judged_at` |

**Reading.** For each of the three judged keys, a bead's own value wins; else its epic's, marked *inherited*; else
unset. A value that is not an integer from 1 to 5 (number or numeric string) counts as unset (an invalid own value
falls through to the epic's). `readJudgment(issue, epic?)` in `src/dispatch/conventions.ts` is the one reader: per key
it returns `{ source: 'own' | 'inherited' | 'unset', value }`, plus `judgedAt`; the defaults below are the score's, not
the reader's. An unset
`rank_value` or `rank_flywheel` counts as 3 in the score and is flagged *unjudged*. An unset `rank_size` takes the
**measured default** instead: the median API-rate cost (the Bill's list-price total, `dispatch_usage.total_cost_usd`)
of the epic's merged children, or of every merged bead in the project when the epic has none, banded as:

| Size | API-rate cost |
| --- | --- |
| 1 | under $1.50 |
| 2 | $1.50 to under $3 |
| 3 | $3 to under $6 |
| 4 | $6 to under $12 |
| 5 | $12 or more |

With no cost history at all, size is 3. The cost is an input to the size only and is never shown as money (decision
"Costs are shown in the unit the user is billed in").

**Stale.** A judgment is stale when the judged bead's current direct children, sorted and comma-joined, differ from
`judged_children`. A stale judgment keeps counting, flagged "stale since" the first change seen; re-judging rewrites
`judged_at` and `judged_children`. A leaf bead's judgment has no children to change, so it never goes stale.

## Handoff metadata

Written to the bead by the session's last step, for every outcome:

| key | content |
|---|---|
| `outcome` | `done`, or (legacy) `blocked` / `needs-input`. `handoff.js` still accepts and verify still routes the latter two, but a dispatched session no longer ends with either: it asks at its prompt and waits, and hands off once, `done` ([bw-dispatch.md](../../.claude/commands/bw-dispatch.md) "Ask at your prompt", bw-eptd.3) |
| `summary` | what was built, a few sentences |
| `question` | optional free text; a legacy field kept so an older stored handoff still reads back. No longer required for `needs-input` — the user's ask is `decision.ask` (contract 6), and verify reads `decision.ask` as the question when `question` is empty (bw-jbnb.1) |
| `decision` | **required** when `outcome` is `blocked` or `needs-input`, **refused** when `outcome` is `done` (contract 6, bw-bmtp.1). The ask a user reads and the options they can pick, never a free-text engineering log: `{"ask": "...", "options": [{"label": "...", "consequence": "..."}, ...], "recommendation": {"option": "...", "why": "..."}, "if_unanswered": "..."}` — `ask` at most 30 words; 2-4 `options`, each `label` at most 6 words and `consequence` at most 25 words; `recommendation.option` must name one of the options' own `label`s and `why` is at most 25 words; `if_unanswered` is optional free text |
| `tests_touched` | existing tests changed, skipped or removed, each with a reason |
| `handoff` | what was tried, where it got stuck, what's next |
| `ac_evidence` | one entry per acceptance criterion: the test, or the command and its exit code (a `check` field when the criterion names a command), that shows it met — or `not met` with why. A `[review]` criterion's entry also carries `review` (contract 5); an `[after-merge]` criterion's entry carries `after_merge` (contract 7, bw-jjmt: the step a user does once the queue has merged and what they should see), and `after_merge` on any other criterion is refused. An agent may write either tag into a bead with no confirmation (bw-xgfc: the person reviews it at the end); an untagged criterion that reads as manual is denied (kit `bd-create-guard`, rule `untagged-manual-criterion`). *(The Review state that holds a merged `[after-merge]` bead is not built.)* |
| `handoff_at` | ISO UTC time `handoff.js` wrote the handoff. Stamped by the script (the session's JSON may not carry it) and covered by its read-back; the reconciler compares it with `dispatch_started_at`. `CONTRACT` stays 2: the script adds the key itself, so the session's input and `bw-dispatch.md` are unchanged ([decision](../decisions/archive/process.md#handoff-freshness-stamps-2026-10-08-bw-rzuv2)) |

### A bead that needs no change (bw-mnwm)

A bug already fixed on main, a duplicate, a deliberate no-op and a wrong premise all end with nothing to commit, and
`handoff.js` refuses `done` without a commit. Such a bead **has no handoff**: its dispatched session closes it itself,
as its last step, with `bd close <id> --reason "No change needed: <the evidence>"`
([bw-dispatch.md](../../.claude/commands/bw-dispatch.md) "A bead that needs no change"), and the
[Close gate](gates.md#the-close-gate-bw-kcwr) decides who approves. By default the user is shown the close request,
which carries the session's reason and what the close leaves behind, and approves or declines it; with the gate set to
`automatic` a close that leaves nothing behind runs at once. Declined, the bead stays open and the session asks the user
what they want instead. A branch with any commit beyond main is not this case: it is handed off `done`. The closed
bead's empty worktree and branch are removed by the reconciler ([Reconcile](#reconcile-lite-bw-rzuv1), R3b).

**Why not a handoff outcome.** A fourth outcome (`no-change`, with its own waiting reason and a close verb in Needs You)
was built and withdrawn in this bead: the Close gate already gave the user the same sign-off, and the option of none,
without a contract change. What it gave up: a close request lives in the session, so if the session dies before the user
answers, the finding is not on the bead and the bead reads as ended without a handoff.

**Written by** `scripts/dispatch/handoff.js <bead-id> <file.json|->` (run by the project-local
`/bw-dispatch` command, `.claude/commands/bw-dispatch.md`), or, for a manual `/bead` session, by the kit's
`bd-submit.js` ([Submit](#submit-bw-rdcs19-bw-rdcs20-bw-eptd6)); both validate with
`kit/hooks/lib/handoff.js`. It validates, writes nothing unless the whole
handoff is valid, then writes the keys and moves the bead to `dispatch-verifying` in one write (bw-xncg.1; see
"The fresh-handoff rule" under [Verify](#verify)) and reads both back. Stored as `bd` metadata strings; `tests_touched` and
`ac_evidence` are JSON arrays: `tests_touched` = `[{"test","reason"}]` (reason required),
`ac_evidence` = `[{"criterion": N, "met": true|false, "evidence": "...", "attempt": {...}}]`, where
`attempt` = `{"command": "...", "exit": N, "output_tail": "..."}` is **required when `met` is `false`**
(the run that was tried; `handoff.js` rejects "cannot verify" with nothing run, bw-cemq) and optional
otherwise. **Contract 7 (bw-jjmt, bw-uvke.22):** a criterion whose text starts with `[after-merge]` is a user step possible only
once the queue has merged. Its `met: true` entry carries `after_merge` (the step the user does and what they should see), `done`
is accepted with it, and `after_merge` on any other criterion is rejected. The order is **automate first, then `[review]`, then
`[after-merge]`**: a session tries to automate an untagged manual criterion and hands off `needs-input` asking the author to retag
it only if it cannot (bw-uvke.21); an `[after-merge]` bead lands in the Review state, not Closed. `check` = `{"command": "...", "exit": N}` is **required on a `met: true` entry whose criterion
text names a command in backticks** (contract 4, bw-phxb.9): the exit code lives in a field a check can read,
not in free prose. A criterion whose text, after its number or list marker, starts with `[review]` is judged by a user at Merge
(contract 5, bw-svkc): the **bead's author** declares it, never the session. Its entry carries `"review": "..."` (what to judge and where
the evidence is on the branch), `done` is accepted with it, and `review` on any other criterion is rejected. Criteria are the
non-blank lines of the bead's acceptance criteria (list markers stripped; inline numbering `1. a 2. b 3. c`, run in
sequence from 1, is split into separate criteria, bw-xmqt; a plain one-paragraph field is
one criterion) and `criterion` is the 1-based line number; every criterion needs exactly one entry,
and `outcome: done` requires all `met: true` (a `[review]` entry is `met: true` with `review`: the scripted part is met, the judgement is the user's). A bead with no acceptance criteria cannot be handed off.

Two optional presentation fields on any entry (bw-msxj.14, no contract change): `"points": ["...", ...]`, the
evidence as short bullets, which the decision screen shows as the criterion card's list in place of the `evidence`
string (still required, and shown when `points` is absent); and `"media": ["docs/demos/<id>/shot.png", ...]`,
branch-relative `.png`/`.gif`/`.mp4`/`.svg` paths the decision screen shows inline under that criterion. `handoff.js`
refuses a `points` that is not an array of non-empty strings and a `media` that is not an array of relative paths
(absolute, drive-letter and `..` paths refused); a listed file that is missing, or resolves outside the evidence root,
is shown as text, never loaded.

**Writing order (bw-henm, absorbed by bw-bmtp.1).** A `blocked`/`needs-input` handoff is read by
an engineer with no time for each item's detail, so it opens with: (1) the bottom line plus a
recommendation; (2) what it means for the user of the product; (3) the options, each with its
consequence, so the user can make a balanced call; (4) technical detail last, short, for anyone
who wants to check it. The `decision` field *is* steps 1 and 3 (`ask` + `recommendation`,
`options`); `handoff` carries steps 2 and 4 for the reader who keeps going. Worked example — the
same handoff this rule was written to prevent (bw-uczr.6, 2026-10-18), before and after:

> **Before (an engineering log; the decision is buried in the last sentence):** "AC2 wants the
> beads level under 2,000px. ELK's layout constants currently produce ~4,996px for the complex
> fixture. chainFold.ts folds same-epic runs of 4+ into one node, which brings the Release
> ladder's 18-bead run down to one node and the total to 2,398px — short of 2,000px by about
> 400px. Tried tightening ELK's nodesep/ranksep to close the gap, but that makes every other
> dependency graph denser too. Also considered reshaping the fixture, but that only helps the
> test number. Blocked on whether to lower AC2's target or keep tuning ELK."
>
> **After (`decision`, written first):**
> ```json
> "decision": {
>   "ask": "Folding cuts the widest row from about 5,000px to about 2,400px; the original under-2,000px target isn't reached because the rest is real cross-epic structure, not noise.",
>   "options": [
>     { "label": "Lower AC2 to <2,500px", "consequence": "Ships today; the graph reads clearly, just not as narrow as first asked." },
>     { "label": "Tighten ELK spacing further", "consequence": "Closes the gap, but makes every dependency graph in the app denser and harder to scan." },
>     { "label": "Reshape the test fixture", "consequence": "The number improves without changing what a real repo's graph looks like." }
>   ],
>   "recommendation": { "option": "Lower AC2 to <2,500px", "why": "Ships a working improvement today without a readability regression elsewhere." }
> }
> ```

**Demo evidence for a `[review]` criterion (bw-jmqz.4).** A bead the author labels `user-facing`
is told by `/bw-dispatch` (`.claude/commands/bw-dispatch.md`) and `/bead` (`kit/commands/bead.md`)
to leave its demo in `.beads/bw-media/<bead-id>/` of the main checkout (bw-vbsy.1;
`node scripts/demo/media-dir.js <id>` prints it from any worktree), **not committed**: the folder is
ignored, shared by every worktree and outlives them ([data-placement](data-placement.md), the
`media` class). The demo is a recording made with `npm run demo:record`, one clip per `[review]`
criterion in criterion order ("A bead's recording" below), and each such criterion's `review` note
says what the user should look for in its clip (bw-czcn.8). Screenshots are the fallback, with the
reason in the handoff, when the screen cannot be recorded (not a webview, no ffmpeg, no
`demo:record` script), and for a bead with no `[review]` criterion. `handoff.js` records the folder
in the bead's `demo_media` metadata. (Before bw-vbsy.1 the demo was committed under `docs/demos/<bead-id>/`, which
the readers still fall back to.) `demoMediaOf`
(`src/dispatch/demoMedia.ts`) finds that directory's mp4/png/gif files, recursively, for a viewer
to show (the decision screen and the close-out bundle read it); a bead
with no such directory, or with none of these three extensions in it, gets an empty result, not
an error, and the viewer falls back to showing the `review` field as text — it never waits on the
recorder. `user-facing` is a convention read only by the dispatch contract text, not an
eligibility gate or a `dispatch-*` label: it carries no enforcement, unlike those (`CONTRACT`
stays 5 — this adds an instruction, not a handoff field).

**A bead's recording (bw-czcn.2).** Inside the bead's media folder, a `recording/` directory holds
a before and after pair with one chapter per recorded criterion, read by `readRecording`
(`src/dispatch/demoRecording.ts`) and played at the top of the decision page's For review
([dispatch-views](dispatch-views.md#review-by-recording-bw-czcn5)). `npm run demo:record` writes the
two recordings and the list
([testing](../testing.md#recording-a-beads-change-one-clip-per-criterion-npm-run-demorecord-bw-czcn3), bw-czcn.3,
bw-czcn.4).

| File | Holds |
|---|---|
| `recording/after.mp4` | the bead branch; required |
| `recording/before.mp4` | the commit the branch started from; optional |
| `recording/chapters.json` | the recorded size and the chapters; required |

```json
{ "width": 940, "height": 300,
  "chapters": [ { "criterion": 1, "start": 0, "end": 6, "before": true },
                { "criterion": 3, "start": 6, "end": 9.5, "before": false } ] }
```

- `width` and `height` are the recorded size in pixels, the same for both files.
- `criterion` is the 1-based criterion number, as `criteriaOf` counts it. A criterion with no
  chapter is not recorded.
- `start` and `end` are seconds, and apply to both files: the two play in step on one timeline.
- `before` says whether the before recording shows this criterion. An after-only recording has
  no `before.mp4` and `false` on every chapter.
- Chapters are listed in criterion order, one per criterion, each ending after it starts. One may
  start where the previous ends; they do not overlap.

The reader returns `none` (no recording files), `recording`, or `invalid` with everything that is
wrong. A rejected recording is not lost: `demoMediaOf` lists its mp4 files either way, so they show
as plain demo media.

**A `done` claim is the branch alone** (as `gt done`): run from the bead's worktree, `handoff.js`
refuses `outcome: done` while `git status --porcelain` is non-empty (naming the files) or the
branch has no commits beyond its merge base with `main`. `blocked` and `needs-input` are unaffected.

## One bd write per transition (bw-kmvu)

Every `bd` write is a Dolt commit and costs 0.5-1 s, so **a lifecycle transition is one `bd update`**: the
label change, the status and every metadata key it sets or clears (`--add-label`, `--remove-label`,
`--status`, `--metadata`, `--unset-metadata`) go in the same call, never a call per key. A reader then never
sees a label without the metadata that explains it. In the extension this is `transition()` in
`src/dispatch/lifecycle.ts` over `BdBackend.update` (`IssueChanges` carries `metadata` and `unsetMetadata`).

| Transition | Writes |
|---|---|
| Claim or launch (running or queued) | one `update`: label, `in_progress`, branch, worktree, session, retry count, `dispatch_sling` |
| Handoff | one `update` (`scripts/dispatch/handoff.js`): metadata and labels |
| Verify result | one `update`: `verify`, `failure_reason`, `ai_review`, `gate_decision`, the label, and the stale `waiting_reason`/`failure_reason` unset |
| Merge | one `update` for the stamp (`merged_commit`, `push_pending`, branch stats), then `bd close`, then one `update` dropping `dispatch-merging` |

Three honest exceptions. The Merge verb is one `update` for the label, but when the bead has `[review]` criteria or the
user gives a rating it writes the approval and the rating first and reads them back before the label, so a bead is never
queued unapproved (bw-puwb.1, bw-dnqf): those are separate writes by design. A verify that hands a failure to another session (a conflict, a send-back) writes the
record once first, because that session reads it from the store, so it is two updates. And the merge keeps the
stamp before the close and the label drop after it: the stamp is what a retried pass heals from, and `close` is
its own bd verb. Keys the data-placement table sends to the journal or coordination are not written to the
bead at all and are out of scope here.

## Verify

*Refinement of v2: v2's verify is a Gas City formula step; lite gets the same step*
([decision](../decisions/archive/product.md#no-bead-reaches-needs-merge-or-closes-without-verify-2026-10-03-bw-napq)). The session's claim is an input, not a verdict. No bead reaches
`dispatch-needs-merge` — in either backend or merge mode — until verify passes:

1. **Handoff** present and well-formed; `outcome` is `done`.
2. **Acceptance criteria:** `ac_evidence` has an entry for every criterion, none `not met`. A `[review]` criterion's entry must carry `review`; verify passes, names those criteria in the
   acceptance detail (`awaiting review: N`) and records `awaiting_review: [N...]` in the `verify` JSON. An `[after-merge]` criterion's entry must carry `after_merge` (contract 7); verify lists those criteria on the Merge review panel
   (bw-uvke.18) and the queue then lands the bead in Review rather than closing it (bw-uvke.19). Merge doubles as the
   approval ([decision](../decisions/archive/process.md#handoff-contract-5-a-review-criterion-is-judged-by-a-human-at-merge-2026-10-09-bw-svkc-epic-bw-puwb)).
3. **Rerun:** the project's configured build and test commands, run by the dispatcher (not the
   session) in a temporary checkout of the integration ref with the branch merged in (see
   "Refinery checkout" below), never in the session's worktree; pass/fail counts recorded on the
   bead.
4. **Test integrity:** diff against the base for deleted tests, new skip/only markers, and
   `tests_touched` entries without a reason.

A session's verify also records what changed outside the worktree. Whether that fails the check is the user's
`onOutsideWrite` setting ([Changes outside the worktree](#changes-outside-the-worktree-bw-dhns1)).

Any failure sets `dispatch-waiting` (`checks-failed`, or `conflict` for a branch that does not merge onto the ref) with the reason on the bead. Limit, stated plainly: a
criterion no test captures rests on the session's evidence plus the user's review at merge;
v2's later `bead-reviewed` formula and disposition advisor are meant to strengthen that.

Built: `verifyBead(id, backend, workspace, {commands})` in `src/dispatch/verify.ts` — the decision
and the recording — and, in `src/dispatch/verifyWorkspace.ts`, the real `VerifyWorkspace`
(`gitVerifyWorkspace`) and the trigger (`verifyFinishedSession`, wired in `src/extension.ts`).

- Adapter: "against the base" is `git merge-base HEAD <integration ref>` in the refinery checkout, so only
  committed work counts (uncommitted edits and untracked files in the session's worktree are not
  seen) and `main` moving on does not show up as the session's change. `run` executes each
  command through the shell in that checkout with a time limit of its own (["Time limits per command"](#time-limits-per-command-bw-nfrt)); on timeout the whole
  process tree is killed and the run fails.
  A command **ends when its process exits** (bw-zjsc), not when its output closes, and the limit counts only until
  then. If the output is still open 2 s after the exit, something the command started was left running: the log says so,
  names it, and the command's own exit code stands. The leftover is not killed. *Why:* a detached grandchild can hold
  the pipe (`cmd` with a redirect and `powershell` pass their inheritable copy of it on, even to a child started with
  `stdio: 'ignore'`), and waiting for the pipe reported passing kit runs as timeouts. Windows keeps only a dead
  parent's pid, so the names there are what descends from the shell plus processes started during the command whose
  parent is gone, which may include unrelated ones; on Linux they are the processes carrying the command's
  `BW_COMMAND_MARKER`.
- Refinery checkout (`prepare`/`dispose` on `VerifyWorkspace`, implemented by `gitVerifyWorkspace`;
  the merge queue reuses it): verify makes a temporary detached worktree
  (`<tmpdir>/bw-verify-*`, `git worktree add --detach`) at the bead worktree's committed `HEAD`,
  checks out the integration ref and merges the branch's `HEAD` into it (`git merge --no-ff`, found first with `--no-commit` so a conflict is aborted without a commit), and runs the rerun and test-integrity checks there, so
  what is tested is exactly the tree a squash land produces (same two parents, same three-way merge). A **merge conflict** fails verify with its own check,
  `merge` (`merging the ref conflicts in: <files>`), the merge is aborted, and nothing is rerun
  (there is no combined result to check); at a session end, a conflict that is the only failure then goes to the
  bead's own session with the merge of the ref paused in its worktree, as at Merge ([bw-xncg.4](#integration-failures-go-to-the-beads-session-bw-eptd8)). The checkout is removed (`git worktree remove --force`,
  then `prune`) in a `finally`, so after a pass, a failure, a command timeout or an exception.
  Before making the checkout, stale `bw-verify-*` directories (one whose owner marker names a process that is gone, at once; one with no marker, once untouched for an hour, bw-dzgy) are
  swept in the shared tmpdir; each entry is bounded to 5 s and the sweep stops at the first entry that does not
  finish (a locked directory), reporting it via `onStaleCheckoutSkipped`, so a stuck leftover cannot hang verify (bw-wdcn).
  Dependencies (bw-udye, bw-ayun, bw-tmkc), decided after the merge (so the lockfile checked is the one that would
  actually land, not the branch's own), first that applies: the **main checkout's** `node_modules` is junctioned
  into the checkout if it **matches the checkout's own `package-lock.json`** (a repo with no lockfile: if it is not
  empty); else, when the checkout has a `package-lock.json`, it links the **shared install** for that lockfile
  ([below](#shared-dependencies-bw-weaj)); only when the dependencies cannot be shared does `npm ci` run inside the
  checkout (same per-command time limit). Links are unlinked before removal; an install goes away with the checkout.
  The session worktree is never touched. The batch merge queue's staging checkout takes its dependencies the same way
  (`provideDependencies`). Limit: only dependencies are provided, not other build output (the commands build their own).
  - **Never the bead worktree's own `node_modules` (bw-tmkc).** Until bw-tmkc that folder was tried first. Why it is
    no longer a source: the check before Merge is run by Beadweaver, and that folder is inside the worktree, which
    its session may always write, so the check ran tools the agent could have changed. When git cannot name the main
    checkout, nothing is linked. It also failed beads for the state of their own
    folder: the Windows boundary's launcher marks a session's worktree Low integrity (`scripts/launcher/confine.cs`,
    `Open`), every file made there afterwards inherits the mark, and Windows starts a program whose file is marked
    Low at Low integrity, so a native tool (esbuild.exe) could not write into the checkout. Observed on bw-vcfv,
    2026-12-25: `npm run compile` failed twice in verify with "Access is denied" writing `dist\`, for a bead that
    changed one test file; the mark was still on its worktree with the boundary switched off, and what kept it
    from being removed is bw-nafv's to establish. Tools
    that are plain JavaScript run under the machine's own `node.exe` and were not affected, which is why only the
    build failed. **What this does and does not guarantee:** a session under an OS boundary cannot write the main
    checkout's `node_modules` (it is outside the folders the launcher opens), so its check uses no tools it could
    change. A session with detection only can write there, and that write is not detected: of the main checkout,
    changes outside the worktree cover its `git status` (which ignores `node_modules`), its new commits and a few
    hashed files under `.git` and `.beads`, none of which reaches `node_modules`
    (`kit/hooks/lib/outside-changes.js`, `capture`). Installing in every checkout would not close that either (the
    npm cache and the temporary folder are as writable), and costs an install per check, so it was rejected. The same
    holds for the shared install, which is under `~/.beadweaver`. Not covered: code the check itself runs can write
    through a link (bw-ntsv).
  - **Matching (bw-ayun).** A `node_modules` matches a lockfile when every required (non-optional) package the
    lockfile's `packages` map lists also appears, byte-identical, in that `node_modules/.package-lock.json` — the
    record npm itself writes after an install, a filtered copy of the lockfile it installed from (npm omits the
    root `""` entry and any optional package its platform skipped, so those are not required to appear). A
    `node_modules` with no entries, or no `.package-lock.json` of its own, cannot match. Why: a worktree whose
    `bd-claim` predates a dependency `main` later gained would otherwise look "installed" while missing exactly
    the package a rebased build needs (observed on bw-rdcs.11, 2026-10-13: the worktree's `node_modules` lacked
    `@vscode/codicons`, `node-pty` and `node-addon-api`, which main had, and `npm run compile` failed on the
    rebased checkout though it passed with main's `node_modules` linked instead) — a false failure nobody could
    see, since the dispatcher linked whichever `node_modules` it found first without checking it still matched.
  - **A failed `npm ci`** (the main checkout's install did not match) is recorded as its own `dependencyRepair` outcome, not run blind:
    `checkBead` asks the workspace for it before the rerun, and on failure reports `rerun` as `ok: false` with
    detail `dependency install failed: <reason>` instead of running the configured commands at all — an
    environment failure, never attributed to the code under test. A *successful* repair is noted in the `rerun`
    detail too (`dependencies repaired (<what>); <the usual detail>`), and both outcomes are recorded as a
    `dependency-repair` event (`context: "verify"`, bw-vayz.3's event log).
  - **Dispatched sessions (bw-ayun).** The same check runs directly against the bead's own worktree — no
    temporary checkout — right before `launch`, `resume`, `relaunch` and the queue's own `startQueued` start the
    session command (`Launcher`'s injected `dependencyRepair`, `ensureWorktreeDependencies` in
    `verifyWorkspace.ts`): if the worktree's `node_modules` does not match its own `package-lock.json` (including
    having none), it is repaired first, so the agent's session starts against dependencies that actually
    match instead of chasing a phantom build failure. **Link before copy (bw-esxq):** when the main checkout's
    `node_modules` matches the worktree's lockfile, the worktree's is replaced by a junction to it; when it does not
    (the main checkout is out of date, or the bead changed the lockfile) the worktree links the shared install
    ([below](#shared-dependencies-bw-weaj)), and only dependencies that cannot be shared get `npm ci` there, after
    unlinking any earlier link so the install cannot empty its target through it. Why: each worktree's own install cost ~0.8 GB (35 of 43
    worktrees had one on 2026-10-20), so parked and leaked worktrees filled the disk. A match also requires
    `node_modules/.bin` when the lockfile declares any bins, since an install record survives a lost `.bin`
    (bw-eybk). A repair is recorded as a `dependency-repair` event
    (`context: "session"`); the preflight is best-effort and never blocks the session it was meant to help, even
    if it throws.
  - <a id="shared-dependencies-bw-weaj"></a>**Shared dependencies (bw-weaj,
    [sharedDependencies.ts](../../src/dispatch/sharedDependencies.ts)).**
    - **Where:** `<Beadweaver home>/shared-deps/<hash>/node_modules` (`~/.beadweaver`, or `BEADWEAVER_HOME`). The hash
      covers the lockfile's packages, the repo's `.npmrc`, the platform and the processor. The project's own version
      number is left out.
    - **When it is built:** by the first launch or check that needs a lockfile the main checkout's install does not
      match and that has no complete copy yet, so a new lockfile or an emptied copy means a new `npm ci`. It runs beside
      the final folder, from copies of `package.json`, `package-lock.json` and `.npmrc` (deleted after the install), and
      is moved in only when it matches. Others asking meanwhile wait for it.
    - **How it is linked:** the checkout's `node_modules` is a real folder with one link per package (and per scoped
      package), with `.bin` and the install record copied.
    - **When it is removed:** when another copy is built, every copy no checkout links any more is deleted.
    - **Removing a checkout that links it:** unlink first (`unlinkCheckoutLinks`), then remove with the asynchronous
      `fs.rm`. Never `fs.rmSync` with `recursive` on a checkout: in VS Code's runtime (Node 24.22.3, Electron 43.8.13)
      it deletes the files behind each link, so the shared copy is emptied for every checkout; under Node 22 and with
      the asynchronous `fs.rm` in both, the link alone goes. `git worktree remove` follows links on Windows too
      (bw-ncrj). Measured 2027-01-01 (bw-veipw), after this made `main` red on GitHub CI for a day.
    - **Not shared:** a repo with a root `preinstall`, `install`, `postinstall` or `prepare` script, a workspace or a
      `file:` dependency installs in each checkout, because the install needs the sources.
    - **Why outside the main checkout:** reinstalling there would change the user's files and empty `node_modules`
      under running sessions that link it, and it would depend on what the user does in that folder. The user chose the
      separate copy (2026-12-31).
    - **Why a link per package:** `npm ci` empties the `node_modules` it finds, through a single link too, so one
      session's install would empty every other checkout's dependencies. Do not collapse it to one junction. The main
      checkout's install is still linked whole when it matches, so that hazard remains there.
- **The fresh-handoff rule (bw-eptd.6, the epic's Simplification B).** Verify follows a fact, not a label
  transition: a bead is owed a verify (`verifyOwed`, [reconcile.ts](../../src/dispatch/reconcile.ts)) when it is
  open, not held, records a `git_worktree_path`, carries a `dispatch-*` label whose next step is not someone else's
  (not `dispatch-merging`, `-parked`, `-queued` or `-cleanup-pending`), and its `handoff_at` postdates its last
  `verify` record's `at` (or it has no `verify` record) -- **whatever its label** (running, waiting, needs-merge,
  ...) and **whoever wrote the handoff** (a dispatched session, a session the user talked to through *Show
  Session*, a `/bead` session in a terminal Beadweaver does not own). A `dispatch-verifying` bead is owed one too:
  its verify started and never recorded a result. This one predicate is the reconciler's only verify trigger (R1)
  and `verifyFinishedSession`'s gate; the session registry's `handoffWritten` (a terminal Beadweaver owns) is a
  faster path to the same verify, no longer the only one. Trigger case: bw-vzhd.20 (2026-10-21) was answered
  through Connect while `dispatch-waiting`, wrote a `done` handoff, and was never verified, because only
  running/retrying beads were. A changed handoff on a Ready-to-merge bead is verified again the same way.
  **The handoff moves the label (bw-xncg.1, [decision](../decisions.md#a-handoff-enters-verifying-at-once-the-systems-next-step-is-always-shown-2026-10-25-bw-xncg)).**
  Both writers (`scripts/dispatch/handoff.js`, the kit's `bd-submit.js`) replace the bead's `dispatch-*` label
  with `dispatch-verifying` in the same `bd update` as `handoff_at`, and read the labels back with the keys: the
  moment a session hands off, the bead reads Verifying, never Working or Waiting on you while the system has it. A
  held bead, one carrying `dispatch-merging`, `-parked`, `-queued` or `-cleanup-pending`, or one with no
  `dispatch-*` label keeps its labels; the handoff is still written. One rule, `labelChange` in
  `kit/hooks/lib/handoff.js`, so the two writers cannot disagree. The trigger above is unchanged: a
  `dispatch-verifying` bead is already owed a verify.
- Trigger: the extension reports a launched session ended when its background process exits
  (bw-rdcs.2; no shell integration needed), and, for a relaunched interactive session, when its
  terminal's command finishes (`onDidEndTerminalShellExecution`, needs VS Code shell integration) or
  its terminal closes — once per launch. After the branch push ([Launch](#launch-and-takeover)). Verify then runs while the bead is still `dispatch-running` (or `dispatch-retrying`, [Retry](#retry-bw-rdcs5)) --
  a session's end is always checked, handoff or not -- or when **the fresh-handoff rule** below holds; any other bead
  is left alone. A bead with no `git_worktree_path` raises an error message and keeps its label. Limit: without shell
  integration, a session that exits into an open shell prompt is not seen until the terminal is
  closed, and sessions are only watched while VS Code is open. Closing a terminal on a live
  session verifies a handoff-less bead as `dispatch-waiting` (`checks-failed`).
  **Interactive terminal sessions are verified on the handoff, and kept alive (bw-zfkb.3, bw-eptd.2):** an interactive
  `claude` stays at its prompt after `/bw-dispatch` finishes, so no exit or command-end marks the end. When a `bead <id>`
  terminal session is live and the bead's `handoff_at` is at or after its `dispatch_started_at`,
  `SessionRegistry.handoffWritten` (driven from the snapshot change in extension.ts) reports it once per `handoff_at`,
  and the extension runs push and verify as above. **The session itself is not ended** — no `/exit`, no dispose — so a
  failed check, the user's *Show Session* or a merge conflict can go into the same session (bw-eptd.4, bw-eptd.7, bw-eptd.8). It stays
  registered and live, hidden, through Verifying and Ready to merge, holds its `maxSessions` slot, and is closed
  (`SessionRegistry.stop`, reported `stopped` so nothing is verified again) when the merge queue lands the bead
  (`MergeQueueDeps.closeSession`, after `bd close`, before the worktree is removed) or the user sets it aside
  (`ActionsDeps.closeSession`). *Show Session* on a bead whose session is still alive brings that terminal forward rather than
  resuming ([Resume and connect](#resume-and-connect-bw-rdcs8)); a verify retry's terminal
  replaces it the same way (`SessionRegistry.open` disposes the bead's previous terminal). A `handoff_at` older than the
  launch stamp (an earlier attempt) or a missing stamp does nothing; command-end and terminal-closed endings stay. The
  reconciler's resume-verify rule no longer skips a `dispatch-verifying` bead for having a live session, since every
  handed-off session is live.

- Order: the handoff check first. `outcome: needs-input` with a `question`, or with a `decision` whose
  `ask` is non-empty (contract 6; `decision.ask` counts as the question, bw-jbnb.1), sets
  `dispatch-waiting` with `waiting_reason` `question` (the ask is the reason); `outcome: blocked` sets it with `blocked`
  (bw-eptd.3: no longer routed as a failure); `needs-input` with neither, any other non-`done` outcome, or a handoff
  that does not parse, sets it with `checks-failed` — and nothing is rerun for a session that did not
  finish. On `done`, checks 2–5 all run and every failure is reported, not just the first. The `merge` check sits between acceptance and rerun; a conflict skips rerun
  and test integrity.
- Rerun commands come from `beadweaver.lite.verifyCommands` (default empty), migrated once out of the
  repo's committed `.vscode/settings.json` into the project's own settings file outside every repo
  (`~/.beadweaver/projects/<name>.json`'s `gateCommands`, `src/settings/projectSettings.ts`, bw-smgt.1):
  once migrated, editing the setting in `.vscode/settings.json` changes nothing the gate runs ("Tool and
  workpiece", docs/decisions.md). **No commands
  configured fails the rerun check**: nothing was rerun, so nothing is verified. Pass/fail counts
  are read from `N passing` / `N failing` (mocha-style) in the output when present; the exit code
  is what decides.
- Test integrity: a deleted `*.test.*`/`*.spec.*` file, or an added `.skip`/`xit`-style marker, fails
  unless `tests_touched` names that file (path or path suffix) with a reason; `.only`/`fit` always
  fails; a `tests_touched` entry with no reason fails. A test removed from a file that stays needs an
  entry naming its file, or its name (entry and name match when either contains the other, case
  ignored); an entry naming a removed suite covers every test removed from that file. One rule,
  `kit/hooks/lib/test-integrity.js` (bw-kakc), is run by verify and, on a `done` handoff, by
  `handoff.js` before it writes anything, so the session sees the verdict (rule and an example entry
  in the message) first; `bd-claim.js` warns a removal/replacement bead which tests mention what it names.
  **Diff base (bw-ksjc, bw-ajvf):** never main's tip as a tree, so a test main added after the branch point is
  never read as removed by the bead. `handoff.js` (`readChange`) diffs the worktree against the **merge-base** of
  `HEAD` and the main branch, or the later merge-base with `refs/beadweaver/main` when the branch has taken that
  ref by a merge. Verify diffs its [refinery checkout](#verify) (the branch merged onto the integration ref)
  against that checkout's merge-base with the ref, which is the ref commit it merged onto. A **revert the merge queue makes**
  (`autoRevert.ts`) writes `tests_touched` itself: each test file and test name the reverted commit added
  (`RevertGit.addedTests`), reason `reverted with <bead>`, so it passes without anyone editing it. The judge
  below is wired into every verify entry point: the session-end verify, Verify now, the merge queue's
  re-verify and the batch's per-bead check.
- **Independent judge of an unmatched removal (bw-xrxu).** The strict rule is a name-matching one, so it
  cannot tell an intended removal (the bead's own criterion removes the feature) from a careless one; a
  `file: name` entry that never matched failed bw-peny three times. Verify therefore hands each *test removed
  from a file that stays* that no `tests_touched` entry matches (`unmatchedRemovals` in the kit rule) to a
  read-only `claude -p` run in the bead's worktree (`src/dispatch/removalJudge.ts`, same tools as the AI
  review), shown the removed and added lines of that file, the bead's acceptance criteria and the handoff's
  summary and `tests_touched`. It answers `{legitimate, reason, citation}`; **legitimate** only when a
  criterion requires or contradicts the rule the test encoded, or a replacement test covers it, and only with
  a reason *and* a citation. A legitimate verdict drops that removal from the failure; every verdict (accepted
  or not) is recorded on the `test-integrity` check as `removals[{path, name, legitimate, reason, citation}]`
  in the `verify` record and named in its `detail`, which is what the bead panel, the timeline and
  `failure_reason` show. **Limits:** only that one case is delegated -- a new skip/`.only` marker, a deleted
  test file and a `tests_touched` entry without a reason are never sent and fail exactly as above. A judge
  that is absent (no wiring, e.g. the CLI), cannot start, exits nonzero, times out or answers unreadably
  fails the removal as before: a missing judge is never a pass. `handoff.js` does not call the judge (it is
  the strict preview), so a session that wants certainty names the removal in `tests_touched` as before. The
  judge sees the removed *lines* of the file, not a parsed test body, and is one model's reading, not proof.
- Recording: metadata `verify` is JSON `{passed, label, reason?, checks[], at, logPath?}` (each check has
  `ok`, `detail`, and for rerun the per-command exit code and counts). The new label is added
  before the old `dispatch-*` label is removed, so the bead is never outside a held state, and the
  bead is re-read: a result or label set that did not stick throws.
- **Verify log (bw-fgum).** `checkRerun`'s detail used to keep only a failing command's exit code and
  pass/fail counts, dropping its actual output when the refinery checkout (and its failure) was disposed —
  a resumed session asked to "tell me more" had nothing to read and had to guess (misdiagnosed on bw-rdcs.11
  as stale `out/`; the real cause, `npm run compile`'s "Cannot find module @vscode/codicons", was already
  gone). Now `gitVerifyWorkspace.run` (given a `beadId`) appends every rerun command's header, full output,
  exit code and timing to one log file per run, at `verifyLogDir(worktree, id)` =
  `<git-common-dir>/beadweaver/verify-logs/<id>/<iso>.log` — outside the disposable checkout, so it survives
  `dispose()`. `VerifyWorkspace.logPath()` reports the current run's path; `checkBead` reads it after
  disposing the checkout and carries it as `logPath` on the `VerifyResult`, so it rides along in the `verify`
  metadata on both a pass and a failure. The `rerun` check's own detail still carries only the *tail* of a
  failing command's output (`tailOf`, last 2000 chars) — the full output is in the log, not the bead's
  metadata. The retry prompt (`retry.ts`) and the user-answer resume prompt for a bead waiting on a failure
  (`launcher.ts`'s `promptFor`) both name the log path (`verifyLogPathOf`), so a resumed session reads the
  real failure instead of rerunning blind.
  **The failure text itself, not only its log path (bw-vwgq.2).** Both prompts also name the failure's own
  reason text: `verify` metadata's `reason` field when it is current, falling back to `failure_reason`
  metadata when it is not -- a merge-queue land failure (`MergeQueue.stuck()`'s paths that call it with no
  `verify` argument, e.g. a push race exhausted or an unresolved rebase conflict) stamps `failure_reason`
  without rewriting `verify`, which still holds whatever verify run passed before the land was attempted.
  Without this fallback a resumed session (or, before bw-eptd.7, the user reading *Input needed...*, bw-rqxu) was told only
  that verification failed, not why, forcing a round trip back to the user to ask ("can you give me more
  details about what is failing here?"). The cockpit shows it too: a Needs You failed row carries
  `verifyLog` (`DispatchItem.verifyLog`, `NeedsYouChild.verifyLog`) and offers *View Verify Log*
  (`beadweaver.viewVerifyLog`), opening it read-only like *View Session Log*; the bead panel opens it from the
  verify run's row under Activity. Logs accumulate across retries (one file per run) and are deleted with
  the rest of the bead's workspace when it is cleaned up after merge — `MergeQueue`'s `cleanup` (shared by
  `finish` and `retryCleanup`) calls `QueueGit.removeVerifyLogs(id)` alongside `removeWorktree`/`removeBranch`
  (`gitQueueGit`'s implementation just removes `verifyLogDir`); a bead that merges without ever having a
  logged failure has nothing to remove.
- **Verifying (bw-vczt.2).** Before the checks run, `verifyFinishedSession` adds `dispatch-verifying`
  and removes `dispatch-running`/`dispatch-retrying` (add before remove); the model shows this as
  Verifying (beaker). `verifyBead`'s own swap then removes it along with every other stray
  `dispatch-*` label when it adds the outcome label — the same generic step as always, needing no
  special case for the new label.
- **A window reload does not throw away finished steps (bw-vrxh).** `gitVerifyWorkspace.run` records each command
  that exits 0 in `<git-common-dir>/beadweaver/verify-passes/<id>.json`, keyed by the merged tree
  (`mergedTree`). A restarted verify that reaches the same merged tree does not run that command again: it
  returns exit 0 with `reused`, and the check's detail says "reused". `dispose` deletes the file, so only a verify
  that was cut off leaves passes to reuse. The owner marker (`<checkout>.owner`) also lists the command
  processes running; the next host's stale-checkout sweep kills those process trees (`taskkill /t`) before it
  removes the checkout. On Windows the marker names the command's own processes, not only its shell: `cmd.exe`
  dies with the host and a tree kill by its pid then reaches nothing, and spawning `detached` there (which would
  keep the shell) loses the command's piped output, so the host samples the process tree (PowerShell CIM, 1 s
  after a start and every 10 s) while a command runs. A process started and ended between samples is not
  recorded. Test: `verifyWorkspace.test.ts` kills a real host process mid-verify.

### Resume and connect (bw-rdcs.8)

The user reaches a bead's session only when they choose to. Since bw-eptd.7 that is one verb, **Show Session**, beside the
read-only *View output* (each is offered in the states below, enforced by `VERB_TABLE`/`BEAD_MENU` and the
`package.json` menus):

| Verb | Offered in | What it does |
|---|---|---|
| *Show Session* (`showSessionBead`, `Actions.showSession` → `Launcher.showSession`) | Every state with a session (`SESSION_STATES`): In session, Session lost, Retrying, Verifying, Merging, Yours and every Waiting-on-you reason, Ready to merge included; hidden on a manual claim (its session is the user's own) | Brings the bead's live `bead <id>` terminal forward. With no live session it resumes the recorded one in that terminal, shown: `claude <permission flags> --resume <dispatch_session> --append-system-prompt "<reminder>"` in `git_worktree_path` (see below). Changes **no** label or status: the session's next handoff is verified because it is newer than the last verify record ([Verify](#verify)), whatever the label. Refused, with nothing started: a closed bead, a custom `beadweaver.lite.sessionCommand` (not known to be resumable), or no recorded session id or worktree. Gas City beads are refused too: their sessions run in the city. Stamps a `show-session` verb event (`talk` in event logs written 2026-10-25..26, before bw-wbkk). |
| *View output* (`viewOutputBead`) | In session, Session lost, Retrying (needs a `dispatch_session`) | Opens a read-only virtual document of the session transcript `<claude config dir>/projects/<worktree path, non-alphanumerics as `-`>/<dispatch_session>.jsonl`, one line per event (time, tool, its command or file, a short result, assistant text). It follows the file while the session runs, shows `waiting on <tool>` for a tool call with no result yet and `no activity for N min` after 5 quiet minutes. Starts no process and opens no terminal; changes nothing (bw-eekp). |

**Gone (bw-eptd.7):** *Input needed…* (`answerQuestion`, the one-answer box in `textAnswerPanel.ts`), *Send back…*
(`sendBackBead`) and *Connect…* (`connectBead`). Each was a narrower Show Session: one answer, or new instructions, or a
second terminal on the same transcript. The question, new instructions or anything else now goes into the bead's own
session. *Merge…*'s review screen can still reject a Ready-to-merge bead: it records the reason as a note and a
`review_rejection` event, then brings the session forward with the reason as its next message (`Actions.reject`). Detecting a session already
open elsewhere (bw-mzcx's `.shown` suffix and `beadweaver.sessionShown` key) existed only to disable Connect and went
with it.

**A resumed session writes the handoff again (bw-jwpk).** Show Session sends no prompt (the user drives that terminal), so the
resume carries the instruction as `--append-system-prompt` (`resumeReminder` in
[launcher.ts](../../src/dispatch/launcher.ts)): before ending any turn in which it changed something, commit in the
worktree and run `node <handoff script> <id> handoff.json` again with an outcome that reflects the work as it now
stands. Without it, a session resumed this way on bw-zsxw did the literal edit it was asked for and stopped; the
end-of-session verify then re-read its stale `needs-input` handoff and failed the bead again, though the user had
already acted. A live session brought forward needs no reminder: it is still in its `/bw-dispatch` turn. A
`claude --resume` the user types into a terminal by hand carries none.

**Why a terminal, not a Claude Code editor tab (bw-nekn).** A static read of the Claude Code 2.1.296 extension bundle
found its editor tab and session list are scoped to the workspace's *first* folder, not the bead's worktree
(`sessionListOptions` reads `cwd: this.cwd`); opening the bead's session id there only resumes it if that list
contains it, which it doesn't for a dispatched session (its transcript lives under the worktree slug), so the tab
would open a blank conversation instead — and even if it resumed, the tab would run tools in the workspace folder,
without the launcher's permission flags. Won't do, for now; revisit if Claude Code's session list gains an
`includeWorktrees` option or its open command takes a cwd.

*Relaunch* applies to session-lost beads and to a running bead whose session stopped (below).

**A stopped session can be taken back (bw-cymg).** <a id="stopped-session-verbs-bw-cymg"></a> A `dispatch-running` bead
whose session has sat idle for the grace with no handoff (`session-stopped` in Needs You) offers *Set aside…* and
*Relaunch* beside *Show Session*. Relaunch replaces a terminal that is still up, and clears `claude_session_id` as well as
writing a new `dispatch_session`, so the old session no longer counts for the bead. Why: a live process is not a working
session. A bead claimed from a VS Code chat whose sign-in expired seconds later stayed idle with its process up, so it
never read session-lost, the claim guard kept every other session out, and the cockpit offered no way to take it back.
A session that asked a plain question at its prompt reads the same, so both verbs stay the user's choice: nothing
relaunches or sets a bead aside by itself.

### Merge verbs (bw-rdcs.10)

The user's one routine decision, on the bead and session entities (Dispatch panel, Sessions view, Needs You; the dispatch bar
shows capacity only and carries no bead entities), offered in **Ready to merge** (`dispatch-needs-merge`) only, enforced by
`BEAD_MENU` and the `package.json` menus:

| Verb | What it does |
|---|---|
| *Merge* (`mergeBead`) | At once: `DispatchActions.merge` re-reads the bead, requires `dispatch-needs-merge`, adds `dispatch-merging`, then removes `dispatch-needs-merge` (never unlabelled), reads back. The [merge queue](#merge-queue-bw-rdcs6) does the rest. |
| *Merge…* (`mergeReviewBead`) | First re-reads the bead (refused if it is no longer `dispatch-needs-merge`), then opens the Merge screen (bw-btfj). The bead panel shows the same handoff read-only, in the Merge screen's own rows, under *Result* ([bd-ui](bd-ui.md), bw-sjkr). A `[review]` criterion ([bw-puwb](../decisions/archive/process.md)) is marked for the user's review with the `review` pointer from its `ac_evidence` entry (what to judge, where the evidence is on the branch); the confirmation reads "Merging approves N [review] criteria" (`mergeConfirmText`). A modal confirm follows the panel; only "Merge" queues, anything else changes nothing. It also offers **Reject with reason...** (the decline; *Send back...* is gone, bw-eptd.7): it asks for a reason and calls `DispatchActions.reject`, which records a note and a `review_rejection` event and brings the session forward with the reason ([Gone](#resume-and-connect-bw-rdcs8)); dismissing the modal changes nothing. A bead without `[review]` criteria sees none of the Awaiting-your-review table. The diff is not part of the panel; it stays reachable via *Open Diff* (`diffBead`), a separate verb. (`src/views/mergeReview.ts` holds `mergeAfterReview`/`reviewIfAwaitingMerge`/`mergeConfirmText`; bw-dwhr.) |

**Merge approves only what the user marked Looks right (bw-puwb.1, bw-rabb).** Both verbs go through `DispatchActions.merge`, and the
marks come from the [Merge screen](#decision-screen-bw-jmqz5); the sidebar's *Merge* carries none. It writes metadata `review_approval`
(a JSON string `{"criteria":[N...],"anyway":[N...],"by":"<user>","at":"<iso>"}`) **before** adding `dispatch-merging`, reads it back, and
throws without queueing if it does not cover every `[review]` criterion. `criteria` are the `[review]` criteria marked Looks right;
`anyway` (absent when empty) are the ones the user merged without that mark, and any criterion they marked Not right. With either, Merge
first names them and offers **Merge anyway** or Cancel; Cancel writes nothing. Under the unwatched-recording setting `ask`, that one
question says what is unwatched too. It is never a refusal: Beadweaver does not overrule the user's judgement (bw-azps). A bead with no
`[review]` criterion and nothing marked Not right writes nothing. A bead queued again after its landing failed keeps the record it has.
The key is the user's alone: the merge queue and the merge gate require every `[review]` criterion to be in `criteria`, `anyway` or
`deferred` (`coveredReviewCriteria`; [Merge queue](#merge-queue-bw-rdcs6), [Merge mode](#merge-mode)).

The queue picks up `dispatch-merging` (not `dispatch-queued`, which is "waiting for a session slot"). Both verbs refuse a bead
that is no longer Ready to merge when clicked, so a stale menu cannot queue a bead that was rejected or already queued.

### Review verbs (bw-uvke.20)

The **Review** state (`dispatch-review`, DispatchState `review`) is a bead the merge queue landed with `[after-merge]` criteria.
Needs You lists it (kind `review`, row `needsyou.review`) with the word **Review**, the `eye` icon (colour is never the only
signal) and the step text of each `[after-merge]` criterion, tag stripped, in the row's description and tooltip
(`DispatchItem.afterMergeSteps`). **Review is this state; it is not the `[review]` criterion tag** (a user judgement at Merge):
the UI and this spec keep the two words apart. bw-uvke.9 reuses this state and these verbs.

| Verb | What it does |
|---|---|
| *Done* (`reviewDoneBead`) | `DispatchActions.reviewDone` re-reads the bead (refused unless it carries `dispatch-review`), writes metadata `review_done` (`{"by":"<user>","at":"<iso>"}`), reads it back (throws on a mismatch), then closes the bead and clears `dispatch-review`. |
| *Didn’t work…* (`reviewDidntWorkBead`) | Asks for a note (required; an empty one writes nothing). `DispatchActions.reviewDidntWork` files a **bug** bead (priority of the original, the note and the after-merge steps in its description, one acceptance criterion per step) with a `discovered-from` edge to the original, appends the note to the original's notes, writes `review_failed` (`{"by","at","note","bug"}`), then **closes the original**. |

**Why the original closes on Didn’t work…** Its commit is already on `main` and nothing here undoes it, so keeping it open would
leave a finished bead in Needs You with no move left but to close it; the open work is the bug bead, linked by `discovered-from`
and carrying the note. **Neither verb returns the bead to the dispatch queue**: both end with the bead closed and add no
`dispatch-*` label but the reconciler's `dispatch-cleanup-pending`, which removes the leftover worktree and branch as for any
close that bypasses the queue's `finish()` (bw-ftbk). Both are sidebar verbs (allow-listed in `PARITY_ALLOW_LIST`).

### Decision screen (bw-jmqz.5)

One panel ([src/views/decisionHtml.ts](../../src/views/decisionHtml.ts) renders, [src/views/decisionPanel.ts](../../src/views/decisionPanel.ts)
owns the webview) meant to replace the bead-panel-plus-modal combo above at **Merge…**, and to show the same shape at **Stuck**
(`dispatch-waiting` for a failure).

**Layout (bw-dckx).** The page is one decision block, then two labelled groups of rows (`decisionContent`). It replaces the
earlier single column of about ten sections of equal weight, which made the user read everything to learn that nothing
needed attention. Design source: [the mockup](../drafts/decision-page/mockup.html).

- **The decision block** (`section.decision-card`) holds the header, the agent's `summary`, the conflict line, a Stuck
  bead's question and options, three verdict lines (criteria met, the latest check, files changed; each a link that unfolds
  and scrolls to its row), the **Before merging** list, the decisions Merge approves, and the buttons. Its left edge is
  green, amber or red for the worst thing it reports. In an editor 1240px or wider it is a left column that stays in view
  while the groups scroll; narrower, it is the top of one column.
- **Before merging** (`flagsOf`; headed **What needs attention** on a Stuck bead) lists exceptions only, each from data the
  page already reads: a failed check (with the first line of what it found), a check that ran on an earlier commit, a
  target that moved since the checks ran, a change outside the worktree (or none recorded), a criterion not met or with no
  evidence, a high AI review finding, and a handoff note the agent labelled exactly `Not covered:`. A bead with none shows
  no list. No other agent prose is interpreted: a list that guessed at meaning would be wrong in both directions.
- **For review**: **Acceptance criteria** (never folded: every criterion's text and status show from the start, each
  criterion a `<details>` whose evidence is unfolded only when it is not met, has no evidence or is `[review]`), After
  merge, Outside the worktree (only when it has something to say), **Handoff**, **Checks**, AI review, Demo.
- **Supporting detail**: **Files changed**, Why, **Run details** (the former Stats).
- **A row is one line when it is fine and is already unfolded when it holds bad news** (`foldRow`): Checks unfolds on a
  failed, stale or missing result, Files changed on a conflict. The one-line summaries: Handoff shows its notes' labels
  (else the first sentence); Checks a pass / fail bar with test counts from verify's command runs, steps not run, "out of
  date" and the number of earlier attempts (else the verdict in words); Files changed the file and line totals; Run details
  the cost at API rates (or the share of the plan window), tokens, wall-clock time, retries and a bar of token kinds.
- **Status is an icon plus words**; colour is on icons and bars only, so it reads in high contrast and without colour.
- **The Demo row is absent when there is no demo media, no review pointer and nothing pruned** (it used to say there was
  none on every bead).
- Page-state restore only ever opens a `<details>` the user had open; it never closes one the render opened.
- Not built (follow-up beads): per-step reasons why a check on an earlier commit still applies, an agent-written
  one-sentence handoff summary with per-note headlines, and a step table per earlier attempt.

Tests: [decisionLayout.test.ts](../../src/test/suite/views/decisionLayout.test.ts); in a real window,
`npm run demo:decision-page`.

The sections themselves, in the order they were introduced (bw-xjhp.1; their place on the page is the layout above): the header, **What the agent reported**
(bw-ydyz: customer value (the bead's, then its epic's, `customerValueFor`) first, then the handoff's `summary` and `handoff`
text, escaped, repo paths linked as in evidence, the last two each only when written), **Files changed** (bw-xjhp.6, below),
demo media (`demoMediaOf`) or the
`[review]` criteria's own review pointers as text when there is none, then the **Why** section, shown only once the user has pressed *Explain the cost* on the page or the bead already carries a `cost_explanation` (bw-xjhp.4: before, a "No explanation yet" line and a large button stood on every bead), then **Acceptance criteria**, which open with **card 0** (bw-xjhp.3, decision D2: there is no separate Checks section; passing the checks is itself a condition of merging): the checks line (`checkSummary`), each failing check's name and full detail, and the *Overridden at Merge* record, or "No verify results were recorded." when there are none. Card 0 is rendered by the page only and never stored, so `criteriaOf` numbering, handoff evidence, approvals and the unsatisfied checkboxes keep their numbers; it shows on the Stuck shape too. Then every criterion as its own card
(bw-msxj.14: status word, the `points` as bullets or else the `evidence` string, the `check` command and exit on a line of its own
with verify's rerun of the same command beside it, and the entry's `media` inline; demo media no criterion claims stay in Demo),
`[review]` ones first, the After merge steps, the decisions Merge approves, **Decide**, and last one **Stats** section: the
command runs table (verify's runs), the **Costs** block (`billOf`; headed Costs, not Bill, on every screen that shows it, bw-xjhp.4, with a small *Explain the cost* control on its heading until an explanation is stored), and the per-call numbers (cumulative cost, model and thinking split,
top tool calls by context added, turns per tool). The statistics sit below the decision on purpose: a decision does not
need scrolling past them. A
Ready-to-merge bead offers *Merge*, *Reject with
reason…* and, when it has `[review]` or recorded criteria, *Accept and defer*; a Failed bead offers *Show Session* (primary) and
*Set aside…*, never *Merge* (bw-eptd.7 removed *Retry* and *Send back…*: the failure goes into the bead's own session). A Ready-to-merge bead's *Merge* also carries an optional experience rating (bw-gmcr): five radio
buttons (one click, never a dropdown) plus a note field, both optional and never a reason to block *Merge*; `DecisionPanel`
passes whatever was picked (or nothing) straight to `DispatchActions.merge`'s `rating`/`note` opts.
**Fields appear only when needed** (bw-xjhp.2): the **Reason** field is hidden until *Reject with reason…* or *Accept and defer*
is first chosen; that click reveals and focuses it and sends nothing, and the verb is sent on a click once a reason is typed
(an empty one is refused on the page, and by `DispatchActions.reject` / `acceptAndDefer` as before). **Note on this merge** is
hidden until a rating is picked. Both are `data-reveal` textareas; the page-state script (`shown` in
[pageState.ts](../../src/views/pageState.ts)) keeps a revealed field, empty or not, across a redraw. Tests: the `reason field`
and `merge note` suites in `decisionHtml.test.ts`.

- **Looks right / Not right** (bw-rabb) sit under every `[review]` criterion and every recorded one on a Ready-to-merge bead; a
  second click takes a mark back. The decision block says how many the user has marked, and **Reject** is the main button instead of
  **Merge** while one is Not right. **Not right** on a recorded criterion pauses the recording and shows the moment and which recording
  was on screen ("At 0:07, before"; both on screen counts as after), and opens a note. The notes are the start of the Reject reason,
  with what the user typed kept after them; a reason the user has edited inside the notes is left as it is. Marks, moments and notes are
  page state, so they survive a redraw; a new commit on the bead branch drops the marks and keeps the typed notes. A bead that failed
  has no marks. The bead page is read-only and shows none.
- **Agent text reads as paragraphs with quiet links** (bw-xjhp.5): Summary and Handoff are one paragraph per line in the
  page's font (a leading `Label:` set apart), not a preformatted block; a path in agent-written text is a plain link with no
  buttons, and a folder is a link that reveals it in File Explorer. Media and other evidence paths keep both buttons
  ([closeout.md](closeout.md#evidence-path-actions-built-bw-fwnf)).
- **Files changed** (bw-xjhp.6, [src/dispatch/filesChanged.ts](../../src/dispatch/filesChanged.ts)) lists what **Merge** would
  change, from git and never from the agent's text. Each time the panel is opened, re-shown (`DecisionPanel.show` on an open tab) or
  reloaded it makes a trial merge of the bead's branch with the target branch's tip (the integration ref the merge queue lands on,
  else the local branch) with `git merge-tree --write-tree`, which writes unreferenced objects only: no branch, index or worktree
  moves, no session starts and no checks run. The rows are the files that differ between that tip and the trial result
  (`git diff --name-status` and `--numstat`, renames off): status (added, modified, deleted), the name with its folder dimmed,
  `+added -removed` and a total; a file git calls binary shows *binary* with **Reveal in File Explorer** and **Copy full path**
  in place of counts. Needs git 2.38 or newer: an older git is named on the page instead. A conflicting trial merge puts a line
  at the top of the page (the bead conflicts with the target and Merge sends the conflict to the bead's session) and marks the
  conflicting files; nothing is sent on open. **The target has moved since the checks ran** is shown when the trial result's tree
  is not the `verifiedTree` verify recorded (the tree of the merge it tested), and says the checks rerun at Merge. A bead with a
  `merged_commit` lists that commit against its parent; a bead with neither branch nor merged commit shows the section as none.
  The git read never delays the page: it is drawn first with *Reading the files from git…*, and drawn again (as a background
  change, so typed text survives) when git answers. Tests: [src/test/integration/filesChanged.test.ts](../../src/test/integration/filesChanged.test.ts)
  (a temporary repo) and the `files changed` suite in `decisionHtml.test.ts`.
  **Opening a row** (bw-xjhp.7, [src/dispatch/fileDiff.ts](../../src/dispatch/fileDiff.ts)): each text row's name is a file link,
  and so is a path in the agent's text that names a changed file; both post `openFile` with only the repo-relative path shown,
  and `DecisionPanel` re-resolves it against the list it read (`planOpen`), never the page. A modified file opens VS Code's diff
  editor, the target tip's version on the left and the trial merge result's on the right (a landed bead: the merge commit's
  parent and the merge commit); a conflicting file opens the target against the bead branch's own version, since there is no
  merged result; an added file opens in the normal editor from the bead's worktree; a deleted file opens the target's version
  read-only. Binary rows, unchanged files and a list still loading open as before. Both sides are `beadweaver-git:` documents
  ([src/views/gitContent.ts](../../src/views/gitContent.ts)) read with `git show <object>:<path>`, so they are read-only, are
  the same whatever branch the checkout has out, and the provider accepts only a hex object id and a path with no escape.
  Tests: `open file diff` in [src/test/suite/dispatch/fileDiff.test.ts](../../src/test/suite/dispatch/fileDiff.test.ts) and
  [src/test/suite/views/openFileDiff.test.ts](../../src/test/suite/views/openFileDiff.test.ts).
- **Reject with reason…** (`DispatchActions.reject`) records metadata `review_rejection` — `{"criteria":[N...],"reason":"...",
  "by":"...","at":"<iso>"}`, the bead's own `[review]` criteria numbers at the time, and appends the reason to the notes
  under `SEND_BACK_HEADING` — **before** bringing the bead's session forward, so a rejection is recorded, not only sent back.
  The session gets the reason as its next message (bw-ybwa, `reviewRejectedPrompt`): a line saying the user sent the bead
  back for rework, naming the notes that hold the exact wording, then the reason. The line is made shell-inert and cut at
  1500 characters like every prompt. It is longer than `MAX_TYPED`, so a live session is ended and resumed with it; a
  session that cannot be resumed (a custom `sessionCommand`) has it typed into its live terminal instead, where it may sit
  unsent. Refused before anything is written: an empty reason, or a bead no longer `dispatch-needs-merge`.
- **Accept and defer** (`DispatchActions.acceptAndDefer`) is for when the user marks one or more `[review]` or recorded criteria
  Not right rather than waiving them: one follow-up bead ([src/dispatch/followUp.ts](../../src/dispatch/followUp.ts)) is
  created under the bead's own epic, carrying the epic's customer value (falling back to the bead's own) and "Deferred from
  `<id>` at Merge: `<reason>`" plus the deferred criteria's text. `review_approval` then lists the criteria marked Looks
  right plus `deferred`, mapping each deferred criterion number to the new bead's id; a `[review]` criterion that is neither is
  asked about as at *Merge*. The bead is then queued exactly like *Merge*. A reason is required, and a bead with no matching
  criterion to defer is refused, writing nothing either way.

This amends "One gate, two runners" (bw-nqdy): the decision screen shows every check result (a deterministic check failing
still blocks *Merge* being offered at all — relaxing that is a lifecycle setting, not a screen change); *Accept and defer*
moves a `[review]` criterion to a follow-up bead and never waives it; a rejection is recorded, not only sent back. That
amendment is recorded in [docs/decisions.md](../decisions.md#one-gate-two-runners-verify-and-land-are-deterministic-code-with-a-headless-entry-point-2026-10-14-bw-nqdy).

### Retry (bw-rdcs.5)

A failed verify waits on the user, but the system first sends the failure back to the session that did the work
([decision](../decisions/archive/product.md#a-failed-verify-resumes-the-same-session-once-before-the-bead-is-stuck-2026-10-07-bw-rdcs5)),
into that same session when it is still alive (bw-eptd.4: sessions stay alive after their handoff, bw-eptd.2).
The session-end chain (`src/dispatch/sessionEndChain.ts`) decides this **before verify writes any label** (bw-xncg.3), so
a failure that goes back to its session never shows Needs you on the way: verify (`verifyBead`'s `sendBack` option) first
records the failure (`verify` record, `failure_reason`), then asks `sendFailedVerifyBack(id, deps)` in
`src/dispatch/retry.ts`, and only then writes one label: `dispatch-verifying` -> `dispatch-running` when the failure was
sent back, `dispatch-verifying` -> `dispatch-waiting` (with its `waiting_reason`) when it was not.
`retryFailedVerify(id, deps)` does the same for a bead already `dispatch-waiting` on a failure, relabelling it
`dispatch-waiting` -> `dispatch-running` and dropping its `waiting_reason`; the session-end chain no longer calls it.

1. **Eligible** only for a failure, not a question (`checks-failed`, `conflict`, `blocked`; for `retryFailedVerify`, a
   bead `dispatch-waiting` for one, or a legacy `dispatch-failed`), whose handoff `outcome` is neither `blocked` nor `needs-input` (those go
   straight to the user: the session said it cannot proceed, so a retry would only repeat it), `dispatch_retry_count` is below
   `beadweaver.lite.verifyRetries` (integer >= 0, default 1, `0` turns it off), and it records a resumable
   `dispatch_session` (a UUID) and a `git_worktree_path`. A custom `beadweaver.lite.sessionCommand` is never resumed (its
   command is not known to be `claude`), so it gets no retry. A refusal sends nothing: the bead goes (or stays) `dispatch-waiting`
   with the `waiting_reason` verify wrote — a spent budget leaves it Waiting on you, `checks-failed` — and Needs You lists it.
2. **Back to Running.** The count is incremented (`dispatch_retry_count`) and `dispatch_started_at` stamped afresh, so only a
   handoff written after this counts as the session's answer (a stale one is still the earlier attempt's, bw-krsy); the
   bead reaches `dispatch-running` in one write (from `dispatch-verifying` once the session has the failure, or, for
   `retryFailedVerify`, from `dispatch-waiting` before it). There is no separate retrying state any more.
3. **Into the session.** The failure — the `verify` record's `reason` (or `failure_reason`), plus where its full output is,
   reduced to a plain character set and 1500 characters — goes to the session as the argument of a resume, in a
   **hidden** `bead <id>` terminal in the worktree: `claude <permission flags> --resume <dispatch_session> "<failure
   details>"` (`claude --help`: `-r, --resume [value]` "Resume a conversation by session ID"; the reduced character set
   is what makes the shell quoting safe). A **live** session is ended for it: the registry's `open` replaces the bead's
   terminal (disposing the old one, reporting no session end), and the resume carries on the same conversation. It
   stays out of sight until one of you needs the other (*Show session*). If the terminal cannot open, the count and the
   start stamp are restored and the bead goes to `dispatch-waiting` (from `dispatch-verifying`; for `retryFailedVerify`,
   back from `dispatch-running` with its `waiting_reason` written again first).

   **Never type a long prompt into a live session (bw-dvgg).** Text typed into claude's TUI (`SessionRegistry.message`,
   the terminal's `sendText`) submits only when short: a longer one sits in the input box as an unsent draft
   (bw-vkbn measured 150 characters doing so; a bw-xncg.4 verify-conflict prompt was seen sitting there on 2026-10-30),
   so the bead reads Running while nothing happens. `retry.ts` types a prompt in only when it is at most `MAX_TYPED`
   (80) characters and a live interactive session takes it; anything longer resumes as above. Every retry prompt —
   this one, and `mergeFixPrompt`'s conflict (at Merge or at verify) and failing-tests prompts — is longer, so in
   practice every retry resumes. *Show session* with a prompt (Verify now, a decision's option, Discuss) follows the
   same rule, typing a longer prompt in only when no resume can be built (a custom session command, no recorded
   session). `scripts/metrics/retry-delivery.js` counts, over the worktrees' transcripts, retry prompts that arrived as a
   user turn against the attempts recorded: on 2026-10-30, 129 delivered for 114 recorded over 114 beads, but 18 beads
   short, among them 6 of the 7 merge fixes.
4. **Verify again.** The session's next handoff is verified like any other ([handoff record](#reconcile-lite-bw-rzuv1),
   `endHandedOffTerminals` in extension.ts; or its terminal closing): pass -> `dispatch-needs-merge`; fail ->
   `dispatch-waiting` (`checks-failed`) and, the budget being spent, no further retry.
5. **Reset.** Every sling writes `dispatch_retry_count` = `0`, so a bead slung again has a full budget.

**`dispatch-retrying` is read only** (bw-eptd.4): nothing writes it (a unit test scans `src/` and `scripts/`); readers
still treat a bead carrying it like a running one, and the reconciler's R9 `migrate-retrying` moves it onto
`dispatch-running` once.

**Merge with override** (bw-eptd.4). When the user judges that a failed check should not hold the bead back (a check
that is red on `main` too, a flaky machine), *Merge* on a bead Waiting on you with `checks-failed` asks which of its
failed checks to override — listed from its `verify` record, and only `acceptance`, `rerun`, `test-integrity` or
`outside-changes` (`OVERRIDABLE_CHECKS`: never `handoff`, there is nothing finished to merge, nor `merge`, a conflict is its own reason) —
and why. Both are required; a refusal writes nothing. `DispatchActions.mergeOverride` records metadata
`verify_override` = `{"checks": [...], "reason": "...", "by": "...", "at": "<iso>"}`, reads it back, stamps a
`verb` event (`merge-override`), then queues the bead exactly as Merge does: the [review] approval, then
`dispatch-merging` added and `dispatch-waiting` removed in one write, read back. The merge queue's pre-land re-check
(`MergeQueue.reverify`, also after a merge) then skips **only the overridden checks** (`withOverride`: a failed one counts
as passed, marked `overridden at Merge:`; an overridden `rerun` is not run at all); the merge and every other check still
run, and a different failure there goes back to Waiting on you as before. An override is the current handoff's only: once
the session writes a newer handoff (`handoff_at` later than its `at`) it skips nothing. The decision screen shows it
under Checks (*Overridden at Merge*: the checks, who and when, the reason). *(Offered from the Merge command on such a
bead; adding Merge to every Waiting-on-you reason's verbs is bw-eptd.7. The CLI's batch merge, `mergeBatch.ts`, does
not read overrides.)*

The merge queue's conflicts and post-merge test failures go to the bead's own session the same way, under their own
budget (`mergeFixRetries`, [Integration failures go to the bead's session](#integration-failures-go-to-the-beads-session-bw-eptd8)).
Limit: the retry is issued by the extension host, so a session that
ends while VS Code is closed is verified, and retried, only when the bead is next seen by a running extension.

## Bill (bw-jmqz.3)

`billOf(issue)` ([bill.ts](../../src/dispatch/bill.ts)) assembles what a dispatched bead cost from metadata and
notes already recorded elsewhere — it collects nothing new. Every field but `humanInteractions` is absent when its
source is absent; `humanInteractions` always has a value (0 when there were none), since it is a count over the
notes field rather than a separate metadata key that can itself be missing.

- **Wall-clock**: `handoff_at` minus `dispatch_started_at` (both ISO UTC); absent when either is missing or
  unparsable, so a bead with no handoff yet, or slung before either stamp existed, shows no wall-clock rather than
  a wrong one.
- **Retries**: `dispatch_retry_count`; absent when the metadata key itself is missing (a bead that predates it) or
  is not a number.
- **User interactions**: a count of the notes [`recordHumanNote`](../../src/dispatch/humanNotes.ts) wrote, by heading
  (`ANSWER_HEADING`, `SEND_BACK_HEADING`) — not a separate counter, so it can never fall out of sync with what the
  notes actually say. Since bw-eptd.7 only a rejection at *Merge…* writes one (`SEND_BACK_HEADING`); notes written by
  the retired Answer and Send back verbs still count, so a bead's history keeps its number.
- **Tokens and dollars**: `dispatch_usage` ([capacity.ts](../../src/dispatch/capacity.ts) `DispatchUsage`), parsed;
  absent when the metadata key is missing or not well-formed JSON. Shown whenever recorded, including on a bead
  that finished (`done`) before any further usage was written — it is the last cost-state the session reported,
  not a running total that keeps changing after handoff.

The bead panel shows this under **Costs** in its folded Cost row (bw-sjkr; headed Bill until bw-xjhp.4; the name below stays "the Bill"; [beadPanelHtml.ts](../../src/views/beadPanelHtml.ts)), one row
per field that has a value (User interactions always shown); the metadata keys it draws on
(`dispatch_started_at`, `handoff_at`, `dispatch_retry_count`, `dispatch_usage`) are hidden from the panel's generic
Metadata table so the same number is never shown twice under two different labels. This is the per-bead row of
the outcome log `docs/drafts/merge-gate-narrowing.md` (sections 2 and 7) argues for, and the input the sling
preview's estimate will read from *(not built)*.

## Extra usage: `used_credits` (bw-stxq.1)

The capacity reading carries the plan's extra-usage state ([capacity.ts](../../src/dispatch/capacity.ts)
`ExtraUsage`, from `rate_limits.extra_usage` of the SDK's `/usage` response) and the per-model weekly windows
(`modelScoped`, `rate_limits.model_scoped`); both are absent when the response does not carry them.

- **Unit of `used_credits` and `monthly_limit`: minor units of `currency`** (cents for USD), per the SDK's own comment on
  the sibling `extra_usage` type, `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts:6296` ("Amounts are in minor
  units of `currency` (cents for USD)"). `utilization` is a percentage of `monthly_limit`. **Not confirmed on a live
  response:** no real `extra_usage` payload with a non-zero `used_credits` has been captured in this repo, so a
  figure shown from it must not be presented as verified dollars until one is.
- **Period: the billing period, named monthly by `monthly_limit`** (same comment: "for the billing period"). Unknown:
  whether it resets on the calendar month or on the account's billing-cycle day, and whether `used_credits` counts
  only this machine's sessions (the response is account-wide, so it should not).

Until a live payload settles these, the dollar figures in the cockpit that read `used_credits` must say "per the SDK
documentation" or stay off screen.

### Extra usage as real money (bw-stxq.4)

[extraUsage.ts](../../src/dispatch/extraUsage.ts). Past a limit with extra usage on, a bead's calls bill at API rates.

- **When it began** is read from the kept capacity readings, never assumed: the first reading where `used_credits` rose
  (the call that raised it came after the reading before, so it begins there) or where the window or week is at 100% with
  extra usage enabled. A bead launched with the plan already used up counts from its start.
- **A bead's extra cost** is the list-price cost of its priced calls from then on. `used_credits` is authoritative: its
  change over the bead's span is the figure shown when it rose, and any difference from the attributed sum is labelled
  unattributed. A bead that never crossed has no extra cost at all (not $0).
- **The Bill follows what happened, not the setting.** A `plan+extra` bead shows the same Share rows as `plan`, and an
  "Extra usage" row only when its own calls crossed. A figure read from `used_credits` says "per the SDK documentation".
- **The statement** adds "Extra usage this month: $X of your $Y monthly limit", or "(no cap)" with no limit, from the
  latest reading; it is real money, so it does not say "of your plan".
- **The alert**: a running bead that crosses gets one `over-spend` Needs You alert flagged `extraUsage` (its figure is
  kept as first seen, so it stays one alert as spend grows); Dismiss clears it for that run. The ask before launching is
  bw-yjdk.4's.

## Cost explanation (bw-uzkw.3)

`/explain-cost <bead-id>` (`kit/commands/explain-cost.md`) is the repeatable form of the
investigation a user reader already does by hand from the Bill above and the raw transcript:
which stretches of a bead's session(s) were expensive, and why (a wrong hypothesis followed for
many turns, a stale premise never checked, a test rerun without reading the previous failure, a
long permission wait, context bloat from a large tool result). It writes that judgment once, as
a single bead metadata key, `cost_explanation`, a JSON object:

| field | content |
|---|---|
| `text` | the overall judgment, one short paragraph |
| `causes` | `[{summary, turn_range, tool_calls, tokens, usd_estimate}]` -- each a judgment stated with its own evidence, never a bare label; `turn_range` is `[start, end]`, 1-based and inclusive |
| `session_id` | the *investigation* session's own id -- whose judgment this is, not the bead's own `dispatch_session` |
| `written_at` | ISO UTC, when the write happened |
| `rows_covered` | `[{session, rows}]`, one entry per transcript file the investigation actually read, in the order it read them -- `session` is that file's own id (its basename), `rows` the turns counted in it |

**Opinion, not a number.** `causes[].tool_calls`/`tokens`/`usd_estimate` are the investigation's
own estimate of a stretch, read off the transcript it was looking at -- they are not, and never
update, `dispatch_usage`, the Bill's reported total, or any other field. A `cost_explanation`
only ever explains a cost already recorded elsewhere; it cannot change one.

**Grounded against what was actually read (bw-uzkw.3 AC1).** A cause's `turn_range` is checked
against the sum of `rows_covered`'s own `rows` (turns counted the same way `sessionOutput.ts`
`renderTranscript` does: an `assistant` or `user` row with a parseable `timestamp`) -- a citation
past that bound is a citation to a turn that was never read, and the whole write is rejected,
nothing changed. `session_id`, `written_at` and `rows_covered` are stamped by the writer from the
real session id and the transcript files it was actually handed, never supplied by the
investigation's own draft (which may set only `text` and `causes`) -- an investigation cannot
fabricate the facts its judgment is checked against.

**All sessions, retries included, with no separate history field.** A bead's worktree path is
unique, so every `.jsonl` Claude Code ever wrote for it lives in one directory (`<CLAUDE_CONFIG_DIR,
else ~/.claude>/projects/<worktree path, non-alphanumeric characters as '-'>/` -- the same rule
`sessionOutput.ts` `transcriptPath` uses for *View output*, generalised from one named file to the
whole directory). A retry resumed with `--resume <session>` (`retry.ts`) keeps writing that same
file, so it needs no special handling; a bead taken over, held, or re-slung as a fresh session
leaves a second file there instead, and `/explain-cost`'s instructions are to list and read every
file in that directory, in chronological order, rather than trust a single stored session id.

**Writer:** `kit/scripts/explain-cost-write.js <bead-id> <draft.json> <transcript>...` (validated
by `kit/hooks/lib/explain-cost.js`), invoked only by `/explain-cost`'s own instructions -- the
only path that ever sets `cost_explanation`, and the only field it ever touches: no other bead
field, label, or metadata key is written by this script, which is how "forbid changing any other
bead field" (bw-uzkw.3 AC2) is enforced rather than merely asked for. **A second run keeps the
first** (bw-uzkw.3 AC2): if the bead already carries a `cost_explanation`, the writer appends it
as a note (`bd note`) -- including its own `written_at` and `session_id`, so an earlier
investigation's judgment is never silently lost -- before the new one overwrites the metadata key.

**Reader:** `src/dispatch/costExplanation.ts` `costExplanationOf` (bw-uzkw.4), applying the same
rules as the validator: anything it would reject is shown as "no explanation", never trusted in
part. Displayed and launched from the bead panel and decision screen
([dispatch-views.md](dispatch-views.md) section 15.1).

## Reconcile (lite) (bw-rzuv.1)

*(Built: R1 and R2 below, the first offer, bw-rzuv.3, the system-owned dead ends, bw-rzuv.4, and the fresh-handoff rule, bw-eptd.6, which replaced R1's running/retrying-only trigger, the freshness stamps (bw-rzuv.2), R4 (a verify cut off mid-run, bw-rzuv.5) and R5 (`dispatch-submitted`); Verifying with no grace, the verify claim and R11, bw-xncg.2.)*

A bead's state is the durable facts about it (status, labels, metadata) plus whether a session is alive. Events
move it on (a session exits, verify finishes), and an event is missed whenever the host is not there: a window
reload or quit kills only the tracked terminal, the real session keeps running, finishes and writes its handoff,
and nothing verifies it ([survival results](lite-v0.md), bw-pnct). The reconciler re-derives "what should happen
next" from the facts on activation, on every store change and every 60 s, so a missed event costs a delay, not a
stuck bead. It is `reconcileBead` (pure, `src/dispatch/reconcile.ts`) plus a runner (`src/dispatch/reconciler.ts`).

| rule | durable facts | next state | mode |
|---|---|---|---|
| R1 `verify-handoff` (bw-eptd.6) | `verifyOwed` ([Verify](#verify), "The fresh-handoff rule"): open, not held, `git_worktree_path` set, a `dispatch-*` label other than merging/parked/queued/cleanup-pending, and `handoff_at` later than the `verify` record's `at` (or no record), or `dispatch-verifying` (the handoff moved it there, bw-xncg.1, or a verify was cut off mid-run); no session end in flight in this window; no live verify claim file from another window (below); and, for a fresh handoff under any label but `dispatch-verifying`, first seen owed by this window at least the grace ago. `dispatch-verifying` waits for no grace (bw-xncg.2): the handoff already promised a verify, so it starts on the next pass. A live session does not hold it back: a session stays alive, idle, after its handoff (bw-eptd.2) | the session-end path runs (push, then verify): `dispatch-needs-merge` or `dispatch-waiting` with its reason. An apply that leaves the bead still owed a verify backs off | auto |
| R1 skip `verify-handoff` | as R1 but `verify in flight`, `verify claimed by window <id>`, or `within grace` | none; the reason is logged | skip |
| R11 `verify-cannot-start` (bw-xncg.2) | open, not held, `dispatch-verifying`, no `git_worktree_path`; no session end in flight | `failure_reason` "verification could not start: …", `waiting_reason` `checks-failed`, then `dispatch-waiting` replaces every other `dispatch-*` label in one write; a `reconcile` event. Never left in Verifying | auto |
| R2 `status-matches-label` | status `open` and a dispatcher-owned label (`running`, `retrying`, `verifying`, `waiting` and the legacy `needs-input`/`failed`, `needs-merge`, `merging`, `queued`, the legacy `submitted`) | status `in_progress` (every held state is, per the Lifecycle table) | auto |
| R1b offer `verify-lost-session` | `dispatch-running` or `dispatch-retrying`, not live past the grace, no session end in flight, and not owed a verify (no handoff newer than the last verify record) | none applied; Needs You shows **Ended without a handoff** (below) | **offer** |
| R3 `retry-cleanup` | closed, `dispatch-cleanup-pending`, `merged_commit` set and on `main` (`QueueGit.isOnMain`), no merge-queue pass running, worktree has no uncommitted or untracked files beyond an allow-listed tool-config edit (bw-ftbk; a folder without its own `.git` is a leftover of a removal a locked file interrupted, and counts as clean) | `MergeQueue.retryCleanup`: the queue's own `cleanup` (`removeWorktree`, which deletes such a leftover as plain files; `removeBranch`), then the label is dropped | auto |
| R7 `migrate-waiting` (bw-eptd.3) | not closed, not held; carries a legacy `dispatch-needs-input` or `dispatch-failed` | `waiting_reason` written (`question`; `blocked` when the `verify` record says the handoff was blocked, else `checks-failed`), `dispatch-waiting` added, the legacy label removed; once, since the label no longer matches; a `reconcile` event | auto |
| R9 `migrate-retrying` (bw-eptd.4) | not closed, not held; carries the legacy `dispatch-retrying` (live session or not) | `dispatch-running` added, `dispatch-retrying` removed; once; a `reconcile` event. From there R1/R8 treat it like any running bead | auto |
| R10 `migrate-manual` (bw-eptd.6) | not closed, not held; carries a legacy `dispatch-human` or `dispatch-submitted` | `dispatch-running` added, the legacy label removed, in one write; a submitted bead's handoff is then fresh, so the next pass's R1 verifies it | auto |
| R8 `session-waiting` (bw-eptd.3) | `dispatch-running`, not held; a live session whose own status file says `waiting` (on the user, at its prompt) | `waiting_reason` `question`, `dispatch-waiting` added, `dispatch-running` removed | auto |
| R8b `merge-fix-idle` (bw-cbqz.4) | `dispatch-running`, not held; `merge_fix_count` > 0; its live session has read `idle` for the whole grace (bw-dxyw); no `handoff_at` after `dispatch_started_at` (every merge fix restamps it) | `failure_reason` "The merge-fix session ended without a new handoff; its last reply: …" (from the transcript), `waiting_reason` `checks-failed`, `dispatch-waiting` added, `dispatch-running` removed: Merge is offered, so "re-queue the merge" is one click. A merge-fix session that does hand off is verified as before (R1) | auto |
| R8 `session-busy` (bw-eptd.3) | `dispatch-waiting` with `waiting_reason` `question`, not held; a live session whose status file says `busy` | `dispatch-running` added, `dispatch-waiting` removed. A failure reason is never moved back this way: its session being busy does not mean the failure was dealt with | auto |
| R3 skip `retry-cleanup` | as R3 but a pass is running, `merged_commit` missing or not on `main`, or the worktree is dirty (`removeWorktree` is `--force`, so it would discard the files) | none; the reason is logged once | skip |
| R3b `mark-cleanup-pending` (bw-ftbk) | closed, NOT `dispatch-cleanup-pending`, a recorded workspace (`git_worktree_path` or `git_branch`) that still has a worktree or branch to clean up (`QueueGit.worktreeExists`/`branchExists`, cheap and local), and a commit proving it merged: its own recorded `merged_commit` if that is on `main`, else its branch's own tip if THAT is on `main` (`QueueGit.branchMergedTip`: a fast-forward merge, or a bead with no commits of its own) -- and the worktree is clean | `MergeQueue.markUnlabeledCleanupPending`: stamps `merged_commit` (if it only came from the branch tip) and adds `dispatch-cleanup-pending`, so the very next pass's R3 finishes the job through the normal path | auto |
| R3b skip `mark-cleanup-pending` | as R3b but nothing is left to clean up, neither the recorded `merged_commit` nor the branch tip is provably on `main` (never guessed), or the worktree is dirty | none; the reason is logged once | skip |
| R12 `return-reverted` (bw-zwmx.4) | a revert bead (`reverts_commit`) that is closed with a `merged_commit` — the queue landed it on `main` — whose culprit (the `culprit_bead` of the red-main beads naming it in `revert_bead`) is closed and not yet `reverted_by` it, and/or a red-main bead naming it that is still open. Not a `reconcileBead` proposal (it spans three beads): `revertReturns` (pure) finds them, `applyRevertReturn` writes. An unmerged revert bead (open, in the queue, or closed without a `merged_commit`) yields nothing | the culprit gets `failure_reason` and a note carrying the failing test(s), the bisect range and result, and the revert commit; every `dispatch-*` label and its `merged_commit`, `handoff_at` and `verify` records are removed (the merge it carried was undone; `git_branch` stays); it is reopened (ready to dispatch, so a fresh `/bw-dispatch` session reads the reason); `reverted_by` is written last. Each open red-main bead is closed citing the revert. A failed write is logged and retried next pass; a second pass finds `reverted_by` and the red-main bead closed, so changes nothing, and `reverted_by` also stops a later re-close of the rework from reopening it | auto |
| R12b `mark-revert-landed` (bw-jktu) | a bead reopened by Revert… (`revert_reason` and `revert_bead` set, open) whose revert bead is closed with a `merged_commit` and which lacks `reverted_by` = that revert | writes `reverted_by` and a note (the bead is blocked on the revert bead, so closing it is what frees it; its `dispatch-*` labels were cleared at Revert…) | skip (idempotent) |
| (anything else) | `within grace`, `live session`, `verify in flight`, `dispatch-merging` | none; the reason is logged | skip |

`dispatch-merging` (and parked, queued, cleanup pending) never gets R1: those steps are the merge queue's and the wait queue's.

- **Grace.** `beadweaver.lite.reconcileGraceSeconds` (default 120). Counted from when this window first saw the
  bead without a live session, and activation counts as the first sighting, so nothing acts within the grace of
  activation, which lets `terminals.adopt()` and Claude Code's session files settle first. It does not apply to a
  `dispatch-verifying` bead (bw-xncg.2): the session registry's handoff fast path (`handoffWritten`, then the session
  end) and the reconciler's pass race in the same window, and the one in-flight guard below runs whichever is first.
- **Verify claim (bw-xncg.2, a file since bw-akqa).** Every verify the session-end chain starts (`runVerify`,
  verifyWorkspace.ts) first writes the claim file `<beads dir>/bw-coord/verify-<bead id>.json`
  (`src/dispatch/verifyClaimFile.ts`; the beads dir is the one a worktree's `redirect` points at), JSON
  `{ "window": vscode.env.sessionId, "at": <ISO> }`, rewrites it every half of `beadweaver.lite.verifyStartSeconds`
  (default 60) until the verify ends, and removes it then (only while it is still this window's). It is a
  machine-local lease, not bead metadata: `bw-coord/` is git-ignored (`.beads/.gitignore`), so it is never committed or
  synced, and no `bd` write is made for a claim or its refresh (as `verify_claim` it was the most-written metadata key,
  3,760 of 15,619 recorded updates, each a Dolt commit). Another window's R1 reads the file and skips a bead whose
  claim is from a different window, younger than that setting and not yet answered by a `verify` record at or after
  it; a claim older than that (its window closed or crashed and stopped refreshing it, so the file was left behind) is
  taken over, and the note says so. A missing or malformed file is no claim. Why the refresh: a verify runs for
  minutes (the rerun is `npm test`), so a claim written once would go stale under a live verify and the second window
  would start a duplicate. A claim that cannot be written or read is ignored: it only risks a duplicate verify, never
  the verify itself. Two windows that both see no claim on the same pass can still both start; the claim narrows that
  to one pass, not zero.
- **Verification could not start (bw-xncg.2).** A verify that cannot start never leaves the bead in Verifying:
  no `git_worktree_path` (R11 above, or `runVerify` itself for a Verifying bead), or the verify workspace throwing before
  any result is recorded (its checkout failing to open). `runVerify` writes `failure_reason` "verification could not
  start: <why>", a `verify` record with a failed `start` check (so the handoff is answered and nothing restarts it on
  its own), then `waiting_reason` `checks-failed` and `dispatch-waiting`. Nothing is sent back to the session
  (`VerifyResult.notStarted`): it checked nothing the session could fix. A bead not yet Verifying with no worktree still
  throws and keeps its labels, as before.
- **Re-read, then write.** The pass works from a snapshot; before applying, the runner re-reads the bead with
  `show` and re-evaluates. It runs one pass at a time with one trailing pass (as the merge watcher does).
- **One session end per bead.** A single in-flight guard wraps the session-end path, so the terminal exit, *Hand
  back to system* and the reconciler cannot run two verifies for one bead; the second is dropped and logged.
- **Offers (bw-rzuv.3).** Weak evidence (merely not live) is never applied alone: a background `claude -p` from an
  earlier extension host may still be running unseen (whether `claude -p` writes `~/.claude/sessions` files is
  unverified), and verifying it would resume the same session twice. The runner keeps the set of offered bead ids
  (`Reconciler.offers()`), tracks `dispatch-retrying` beads for the grace the same as running ones, and calls
  `onOffersChanged` when the set changes. The `DispatchStore` reads it fresh at each refresh and passes it to the model as
  `DispatchSnapshot.reconcileOffers`, so the model stays pure; a stale offer for a bead that went live is ignored.
  Needs You then shows **Ended without a handoff** (`ended-no-handoff`) in place of *Session lost* for that bead, and for a
  dead `dispatch-retrying` bead, which had no entry before. Its verbs, from the one `VERB_TABLE`: **Verify now** (the
  in-flight-guarded session-end path: verify records `failed` with the no-handoff reason, and the normal one retry resumes
  the session, so the bead is never left silent), **Relaunch** (running only), **Show Session**, **Set aside…** (allowed for a
  dead retrying bead, which is otherwise the system's). A bead carrying more than one `dispatch-*` label (`labelConflict`)
  is a **Label conflict** entry with *Open Bead*. Both kinds are in `notifyOn`'s enum; `ended-no-handoff` is in its default.
- **Verify now on a stalled in-session bead (bw-zsxw).** `endedNoHandoff` is also true for a bead the model still shows
  `in-session` when it is `stalled` (the `StallMonitor`, labels.ts: no worktree change or bead update in the stall window)
  *and* R1's own offer conditions hold for it (no live session, no fresh handoff): R1 (above) looks at the raw
  `dispatch-running`/`dispatch-retrying` labels, not the model's state names, so it already proposes `offer` for a
  carrying-`dispatch-running` bead the model would otherwise still call `in-session`, exactly when its session is gone.
  Stop (offered to every `in-session` bead regardless) would only kill an already-dead session and fail a bead whose
  work may be done, so Needs You gives this row **Verify now** too (its own contextValue,
  `ended-no-handoff-in-session`, keeps **Relaunch** off it, which does not apply to a bead that is still
  `in-session`) — never while the session is actually live.
- **Verify now on a bead owed a verify (bw-bzdf).** A bead `verifyOwed` (R1, above) holds for — a `handoff_at` after
  its last verify record, whatever its `dispatch-*` label — is verified by Verify now at once, so a user can force the
  verify the reconciler would run once its grace is out (seen on a `dispatch-waiting` bead after a failed verify and a
  fresh handoff). The model carries it as `DispatchItem.verifyOwed` (false while `verifying` shows).
- **Verify now on every open bead (bw-eptd.11).** Verify now is offered on every open bead, whatever its label: the
  Active Beads and All Issues row menus, the graph's bead menu, the inspector and the palette's picker (which lists every
  open bead, each row's detail saying what Verify now would do for it). Invoking it never silently does nothing.
  `DispatchActions.verifyNow` re-reads the bead and does what `verifyNowDecision` (`src/dispatch/verifyNow.ts`) says:
  1. **Re-check, then explain** — a bead waiting on you (`dispatch-waiting`, any reason) or ready to merge, with a
     worktree: re-checked as it stands, fresh handoff or not, with no session (bw-eptd.7 AC6, `SessionEndChain.recheck`).
     A notification then says how it came out, read back from the bead (`recheckOutcome`): *passed, ready to merge*, or
     *still waiting on you, rejected: `verify.reason`*, so a re-check that fails again (bw-apqe's) says why.
  2. **Verify** — `verifyOwed`, or ended without a handoff (the reconciler's offer, on a bead still `dispatch-running`
     or `dispatch-retrying` on that read): the guarded session-end path, unchanged.
  3. **A live session is working** (`in-session` and not waiting at its prompt, or a live `retrying`): nothing is typed
     into, focused or restarted. A non-modal notification says why (*bw-x's session is still working; verify runs on its
     own when it hands off*), with a **Show Session** button.
  4. **A session with nothing to re-check** (a session-lost bead the reconciler has not yet found ended): **Show Session** with
     a first prompt saying why Verify now could not run and what would unblock it — *Verify now was requested, but this
     session has not written a handoff yet …* (or, with one, *the agent's last handoff (`handoff_at`) was already verified at
     `verify.at` and rejected: `verify.reason` …*), ending *If the work is complete and committed, the agent
     re-submits its handoff; otherwise it says what is missing.* A live idle terminal gets it typed in (`SessionControl.message`); with
     none, the session is resumed with it as its first prompt (`Launcher.showSession(id, { prompt })`, inert like every
     prompt). No label changes; only the `verify-now` event is stamped. A short notification gives the same reason.
  5. **Nothing to verify, re-check or resume** — closed, on hold, never dispatched, held by a user outside the
     dispatcher, no `git_worktree_path`, already `verifying`, in the merge queue (`merging`, `parked`), `queued`, or no
     recorded `dispatch_session`: a notification with that specific reason; nothing is launched.

  Why one function: before this, the verb was hidden unless the bead was owed a verify, ended without a handoff or (since
  bw-eptd.7) waited on you, and a user could not tell why it was missing or what it had done. The reason text now comes
  from `verifyNowDecision` alone and is carried on each item (`DispatchItem.verifyNowHint`) for the row tooltip and the
  picker, so the menu, the tooltip, the notification and the session's prompt never disagree. The bead first planned case
  4 for bw-apqe (`dispatch-waiting`, its handoff 27 s older than its retry session); bw-eptd.7 landed first with a
  no-session re-check for every waiting bead, and the user chose (2026-10-26) to keep that and explain its result.
- <a id="re-running-only-what-failed-bw-xbtm"></a>**Re-running only what failed (bw-xbtm).** When Verify now re-checks a
  bead whose last verify failed and ran at least one command (`priorFailureOf`, `src/dispatch/rerunFailed.ts`), a
  multi-select picker comes first; cancelling it runs nothing. When the code has moved, a dialog with the suggestion
  and its whole reason comes before the picker (a picker and a notification cut text at one line).
  - **What it offers.** One item per command that passed, ticked when it is suggested to run again; an unticked one is
    reused, not run, and shows as *reused* with when it passed and its log. Failed commands always run. One more item,
    ticked, narrows a failed command to the tests that failed. The other checks (handoff, evidence, merge, integrity,
    media, a required GitHub CI run) run every time.
  - **The suggestion.** With neither the branch nor the target moved since (the merged tree is the same), nothing is
    suggested to run again. Otherwise a read-only agent (`rerunAdvisor.ts`, `claude -p` in the worktree) is given the
    files that changed and picks what to run again, with its reason. An agent that cannot answer, or a change that cannot
    be read, suggests every pass. It is a judgement the user can overrule, not a rule.
  - **Running only the failed tests** needs a test runner that reads `BW_TEST_GREP` (a regular expression of test names)
    and logs its run, with `filter.grep`, to the shared test-run log. The command is run with it; a pass counts only when
    at least as many passes were logged as tests asked for, and otherwise the whole command runs again, so a runner that
    takes no list, or matched nothing, never passes having run nothing. A command that logs no failing test names runs
    in full.
  - **The backstop stays.** A result that reused a pass from other code, or ran only some of a command's tests, records
    no `verifiedTree`, so the merge queue's re-check runs the commands before landing.
  - Pass: Ready to merge. Fail: Waiting on the user with the new failure; no session is started, as for any re-check.

  Why: one failed test out of 703 cost a second 20-minute verify (bw-ahbh, 2026-12-30). The user chose (2026-12-30) to
  narrow to the failed tests where the runner allows it, and to leave which earlier passes still count to an agent's
  suggestion that the user decides.
- **The merge queue is driven from the tick (bw-rzuv.4).** A `dispatch-merging` bead whose pass threw (`error`
  outcome) keeps its label, and the snapshot only changes when the bead data does, so the 60 s tick calls
  `MergeQueue.process(snapshot)` whenever any non-closed bead is `dispatch-merging`. The queue serialises itself
  (one pass, one trailing) and recovers from `merged_commit` (it never squashes a recorded, landed commit twice), so
  the extra call is safe. Each outcome is logged once per change; the extension shows a `Merge queue:` failure popup
  once per distinct message, not once a minute. Cleanup facts are read only for cleanup-pending beads.
- **Backoff.** An apply that leaves the bead `dispatch-running`, or throws, backs off per bead: 1 minute,
  doubling, to 30 minutes; any change to the bead's status, labels or metadata resets it.
- **R3 is time-bounded (bw-ajmk).** `apply` races `queue.retryCleanup` against `retryCleanupTimeoutMs`
  (default 2 minutes, `DEFAULT_RETRY_CLEANUP_TIMEOUT_MS`) rather than awaiting it unbounded: a worktree
  removal stuck on a locked file (see the Merge queue's cleanup step above) times out into the normal backoff
  instead of stalling every other bead's apply in the same pass, since the pass loop awaits each bead in turn.
- **R3b exists because R3 only ever looks at an already-labeled bead (bw-ftbk).** Every close path other
  than `MergeQueue.finish()` itself -- Confirm Already Merged…, Confirm Merged…, the merge watcher's own two
  recovery closes (all fixed to add the label directly as of bw-ftbk), and any OTHER close outside the
  app entirely, chiefly a raw `bd close` -- can leave a bead closed with its worktree and branch never
  removed and no label pointing R3 at it. R3b is the backstop for that last case: it costs one cheap, local
  existence check (`worktreeExists`/`branchExists`, no fetch) per closed bead that still carries workspace
  metadata -- which every dispatched bead does forever, since cleanup never unsets `git_worktree_path`/
  `git_branch` -- so the common case (cleaned up ages ago) is nearly free, and only a bead that still has
  something on disk pays for the merge-check (a local read of the integration ref). It never removes anything itself, only labels, so
  a mistaken "merged" guess is never possible to make destructive on its own: R3's own, already-conservative
  checks (merged_commit on main, clean worktree) still gate the actual removal on the following pass. A
  branch whose own commits reached `main` individually (not squashed, not fast-forwarded as a whole) is
  NOT recognized by this rule -- see bw-reme.10 -- and needs a user's own confirmation instead.
- **Observability.** The *Beadweaver* output channel logs a bead's proposal when its (kind, mode, reason)
  changes, each apply attempt and result, and each guard drop. An applied auto transition appends a bead note,
  `Reconciler <iso>: <rule> - <reason>`.

**Claude Code's session files, reverse-engineered (bw-bxru).** `~/.claude/sessions/<pid>.json` carries `status`;
Claude Code's own bundle maps it to its session list as `busy→running`, `waiting→waiting`, anything else (including
`shell`) →idle. `shell` is a turn that ended with a background shell job running (`run_in_background`); the session is
woken by that job's task notification, so it is mid-work. Unlike Claude Code's list, `busy` and `shell` both count as
"working" here (bw-ktkn, reversing bw-bxru's "only `busy`"): otherwise a bead moved to Needs You by a question stayed
there while its session ran a background test. `waiting`, `idle`, an unknown value and a missing one are live but not
working. A session is attributed to a bead by
`metadata.claude_session_id` when set, else by `metadata.git_worktree_path` matching the file's `cwd`, since a
session claiming a bead usually starts in the main checkout before the worktree is created on first edit. Live is
terminals ∪ session files, so an unreadable or missing directory degrades to terminal-only liveness rather than
breaking.

## Agent sling (bw-gebv)

A Claude Code session the user started in the repo (a terminal or VS Code panel) can start a bead without the
user pressing Sling: `node scripts/dispatch/sling.js <bead-id>` ([sling.js](../../scripts/dispatch/sling.js)).
Nothing outside the extension host can invoke a VS Code command, so the CLI asks the open Beadweaver window
over a named pipe ([agentSling.ts](../../src/dispatch/agentSling.ts)), the pattern of the permission broker's
pipe but one per workspace, not per session.

- **Pipe.** `\\.\pipe\beadweaver-sling-<key>` on Windows, `<tmpdir>/beadweaver-sling-<key>.sock` elsewhere;
  `<key>` is the first 12 hex digits of the SHA-1 of the repo root (absolute, forward slashes, no trailing
  slash, lower-cased on Windows). The CLI finds the root as the nearest directory above its cwd holding
  `.beads` or `.git`; `BW_SLING_PIPE` overrides the whole pipe name (tests).
- **Protocol.** The CLI writes one JSON line `{"bead":"<id>","session":"<BW_DISPATCHED_SESSION, if set>"}`; the
  host answers one line, `{"status":"started"|"queued","id"}` or `{"status":"refused","message"}`, when the
  sling has finished. The CLI prints `started <id>`, `queued <id>` or `refused: <message>`. Exit 0 started or
  queued, 1 refused, 2 no window.
- **Same handler as the cockpit.** The host runs the `launchBead` verb's own handler (`slingBead` in
  [dispatchCommands.ts](../../src/views/dispatchCommands.ts)): the pending-action guard, sling progress and done
  reporting, then `DispatchActions.sling`. So the sling record, labels and lifecycle are the cockpit's, and a
  refusal carries the text the cockpit would show: ineligible, blocked, over the cap, and `<id> is already
  starting` where the cockpit's second click is silently dropped.
- **Consent: refusal 1.** `beadweaver.dispatch.allowAgentSling`, default off, machine scope (a repo's own
  settings cannot turn it on), read on every request. Off, every request is refused with a message naming
  the setting and nothing is launched. Every sling starts a paid background session, so the user opts in.
- **Runaway guard: refusal 2.** Every terminal the session registry opens for a `bead <id>` session has
  `BW_DISPATCHED_SESSION` in its environment. The CLI sends it, and a request carrying it is refused, so a
  slung session cannot sling others.
- **Windows.** The first window on a workspace to bind the pipe owns it; a second window's bind fails and
  leaves it alone. With no window listening the CLI exits 2 at once, saying no Beadweaver window is open on this repo.
- **Rejected.** A `vscode://` URI via `code --open-url` (cannot choose among several windows, may raise a
  VS Code confirmation, returns nothing to the caller); a request label in the bead store (puts an intent into
  synced data another machine could act on, and waits for the next poll).
- **Out of scope.** Slinging an epic or a batch from the CLI, an MCP tool wrapper, Gas City routing.

## Permissions (bw-napf)

A dispatched session is started with an explicit permission set, passed by the launcher on the
command line ([permissions.ts](../../src/dispatch/permissions.ts)) because only the launch knows a
session is dispatched: a project `.claude/settings.json` would also bind manual `/bead` sessions,
which push under the Autonomous-local profile ([placement rule](../decisions/archive/process.md)). The same
flags go on the first launch (`claude -p ... --session-id`) and on a verify retry
(`claude -p ... --resume`); a manual session passes none and is unaffected. This supersedes the
prompt-only rule in `.claude/commands/bw-dispatch.md`, which now only restates it.

- `--permission-mode manual` (bw-qjxw.1, replacing bw-napf's `dontAsk`): an action that is neither allowed nor
  denied is *asked* (below). Not `dontAsk`: under it the prompt tool is never called (spike bw-pcvv E1).
- `--disallowedTools`: `Bash(git push:*)`, `Bash(git merge:*)`, each with a `PowerShell(...)` twin (`bd close` is no longer
  denied outright, bw-kcwr: the **Close gate** below decides whether it asks the user or runs without an ask, and the merge
  gate and close guard ask the user, whatever the gate says, before a close that would leave unmerged commits or
  uncommitted changes, bw-kmdx)
  (`PowerShell(git push:*)`, …): with only the Bash rule the model ran `git push` through the PowerShell tool and it
  became an ask (bw-pcvv E4). A deny wins over any allow, including the user's global settings and a configured build
  command, and is refused without an ask. `Bash(bd close:*)` is **not** on the list since bw-kmdx: a deny wins over
  a hook's ask, and the user must be able to tell a session to close a bead. `bd close` is instead decided by the
  `PreToolUse` hooks (`scripts/dispatch/merge-gate.js`, the kit's `bd-close-guard.js`): **every** agent `bd close`
  **asks**, the agent being free to propose one at any time and the prompt being the user's sign-off. The ask names
  the bead, the close reason and the work the close leaves behind (unmerged commits, uncommitted files), and says why
  when verify has not passed, `[review]` criteria are unapproved or the bead branch has work beyond main. An
  already-closed bead and an unconfirmed epic are still refused.
- `--allowedTools`: `Read`, `Glob`, `Grep`; `Edit(./**)`, which covers Write (relative to the launch
  directory, the bead's worktree, so an edit anywhere else is asked); read-only git plus `git add`
  and `git commit`; `bd show/list/ready`; `node <extension>/scripts/dispatch/handoff.js`; and each
  `beadweaver.lite.verifyCommands` entry (exact and with arguments; an entry that is not shell-inert
  is left out, so asked). These run without an ask. Each `Bash(...)` allow also has a `PowerShell(...)` twin
  (bw-qjxw.1, [decision](../decisions/archive/process.md#allowed-shell-rules-get-powershell-twins-too-2026-10-07-bw-qjxw1)):
  the first real session under `manual` ran `bd show` through PowerShell and was asked for it — on Windows the
  model often reaches for PowerShell by default, so without twins most of the allowlist would otherwise silently
  become an ask.
  directory, the bead's worktree, so an edit anywhere else is refused); read-only git plus `git add`
  and `git commit`; `bd show/list/ready`; `node scripts/dispatch/handoff.js`; `npm` and `node --test` (by
  default, so a fresh worktree can install its dependencies and a session can run one test file red
  then green); and each `beadweaver.lite.verifyCommands`
  and `beadweaver.lite.allowedCommands` entry (exact and with arguments; an entry that is not
  shell-inert is left out, so refused). `allowedCommands` is where a project declares the extra
  commands its sessions need (bw-urfw,
  [decision](../decisions/archive/process.md#dispatched-sessions-may-run-npm-node---test-and-the-projects-allowedcommands-2026-10-07-bw-urfw)).
  Writes to other beads are refused by omission: only the handoff script writes the bead.
- **Isolation (bw-ymry,** [design](clean-install.md)**).** The flags end in
  `--setting-sources project,local --settings "<extension global storage>/isolation.json"`
  ([isolation.ts](../../src/dispatch/isolation.ts)), on every launch, verify retry and resume, so the customer's user-scope
  hooks, commands, agents and `permissions.allow` rules stay out of a dispatched session: the allow list above is the
  whole policy (the customer's user-level *deny* rules stop applying too). `--setting-sources` alone still loads
  `~/.claude/CLAUDE.md`, so the generated file sets `claudeMdExcludes` to its absolute forward-slash path (`~/…` and
  backslashes did not match, clean-install.md §4 V5); it is rewritten per launch, outside the worktree. Both flags are
  non-variadic, so they also close the variadic `--disallowedTools` list before `--session-id`/`--resume` and the prompt.
  The `{permissions}` placeholder of `sessionCommand` carries them too.
- `beadweaver.lite.sessionCommand` receives the flags only where it contains `{permissions}`.
- *Show Session*'s resume carries the same flags ([Resume and connect](#resume-and-connect-bw-rdcs8)), as do a verify retry, an
  integration fix and *Relaunch*. No Lite launch carries an ask config: every session is the interactive TUI and asks in
  its own terminal (bw-eptd.7). The flags are composed by `liteSessionFlags`, the one function the extension and the
  clean-install probe both call.

### Asking the user (bw-qjxw.1)

**Superseded for Lite (bw-eptd.7, [decision](../decisions.md#dispatched-sessions-ask-through-a-permission-broker-not-refusal-alone-across-three-launch-modes-2026-10-0710-bw-napf-bw-pcvv-bw-qjxw2-bw-urfw-bw-rdcs15-bw-dejk-bw-zfkb1-bw-tcpd-bw-zfkb2)).**
Lite no longer runs `claude -p`, so none of the ask channel below applies to it: no `--mcp-config`, no Lite
`PermissionBroker`, no `beadweaver.lite.askTimeoutSeconds`. A Lite session asks in its own terminal and the user answers
there, through *Show Session*. What follows is kept as the record of the channel Gas City's asks still share in part
(`cityBridge`'s poller feeds the same ask form) and of the measurements behind it.

[Decision](../decisions/archive/process.md#dispatched-sessions-ask-the-human-through-a-permission-prompt-mcp-tool-not-by-refusal-alone-2026-10-07-bw-pcvv).
Every `claude -p` a dispatched bead ran (launch, verify retry, resume) also gets
`--mcp-config "<file>" --strict-mcp-config --permission-prompt-tool mcp__bw__approve`, so Claude Code sends each ask to the
`approve` tool of an MCP server `bw` instead of refusing it.

- **The config** is written per session, just before its process starts, to
  `<extension global storage>/ask/<dispatch_session>.json` (outside the worktree, so a session cannot commit or edit it;
  forward-slashed on the command line; a path that is not shell-inert refuses the launch). It runs
  `node <extension>/scripts/dispatch/permission-server.js` (shipped in the vsix by `!scripts/dispatch/permission-server.js`
  in `.vscodeignore`, resolved from the running extension like the handoff script) with `BW_ASK_PIPE` and
  `BW_ASK_DEADLINE_MS` in its environment. `--strict-mcp-config` keeps the user's own MCP servers out of the session.
- **The pipe** is per session: `\\.\pipe\beadweaver-<dispatch_session>` (a socket file in the temp directory off Windows).
  [`permission-server.js`](../../scripts/dispatch/permission-server.js) connects once per ask, writes
  `{tool_name, input, tool_use_id}` as one JSON line and returns the one-line answer as the tool's text:
  `{"behavior":"allow","updatedInput":…,"updatedPermissions"?:[…]}` or `{"behavior":"deny","message":…}`. A connected host
  is waited on however long the user takes.
- **No host** (a window reload, a quit, a pipe that closed without an answer): the server re-sends the same ask every
  second until no host has held it for `beadweaver.lite.askTimeoutSeconds` (default 120), then denies with "Beadweaver is
  not reachable …; hand off needs-input naming it". The deadline runs from when a host last held the ask, not from the ask.
- **The broker** ([permissionBroker.ts](../../src/dispatch/permissionBroker.ts)) listens on the pipe of each session the
  extension starts, and — so a reloaded window re-attaches to sessions it did not start — on the pipe of every
  `dispatch-running` or `dispatch-retrying` bead with a `dispatch_session`, re-checked on each snapshot change. It stops
  listening when the session's process ends (deleting the config) or when a bead it saw running no longer is. It holds
  each ask as pending until answered; an ask whose session went away is dropped, and so is a late answer to it.
- **The answer (bw-qjxw.2; surfaces in [dispatch-views.md §4.11](dispatch-views.md#411-the-asking-group-bw-qjxw2)).** Each
  pending ask is a Needs You entry under *Asking* and one warning notification "Dispatched session (<id>) wants to run
  <tool>: <command>" with *Allow once*, *Allow for this session* (Bash and PowerShell only) and *Deny*. **Closing the
  notification answers nothing** (it used to deny): the ask stays pending, listed under *Asking*, until a button, the
  entry or the `askTimeoutSeconds` deadline answers it. *Allow once* is `allow` with the input unchanged. *Allow for this
  session* first shows the command prefixes (editable, `;`-separated, each must be the start of a command in the line),
  then returns `allow` with
  `updatedPermissions: [{"type":"addRules","rules":[{"toolName":"<Bash|PowerShell>","ruleContent":"<prefix>:*"}, …],"behavior":"allow","destination":"session"}]`,
  which Claude Code holds for the rest of that session (spike bw-pcvv E8). Claude Code matches each part of a command
  joined by `&&`, `||`, `;` or `|` on its own, so the line is split into segments (quotes respected, `2>&1` not a split)
  and there is one prefix and one rule per segment, minus `cd` and segments the launch rules already allow
  (`launchCovers`, [permissions.ts](../../src/dispatch/permissions.ts): the fixed allow list and `npm`/`node --test`; a configured
  build command is not known to it and only adds a redundant rule). A single-segment command gets the one prefix it always did
  ([bw-avqu](../decisions/archive/process.md#allow-for-this-session-grants-one-rule-per-command-segment-2026-10-08-bw-avqu): a `cd … && npx tsc | tail` used to grant only `cd:*`, so everything after it asked again). Segmenting also drops a leading `time` and unwraps `( … )` (`$( … )` stays inside its
  segment), so `cd x && time (npx tsc -p . | tail -3)` offers `npx tsc -p ; tail -3`, not `time ; tail`. After a grant the
  prompter answers `allow` (plain, no toast) every *other* pending ask of the same session and tool whose segments are all
  `cd`, launch-covered or covered by the granted prefixes, and does the same for an ask that arrives later and is covered;
  an ask with any uncovered segment still raises its toast (bw-phxb.1: Claude Code raised a second ask before the first was
  answered, and a toast per identical call). *Deny* returns "The Beadweaver user denied
  <tool>: <command>. Do not retry it; hand off needs-input naming it …". An `AskUserQuestion` ask is answered in one form
  with every question (bw-kahf; [dispatch-views.md §4.11](dispatch-views.md#411-the-asking-group-bw-qjxw2); multi-select
  honoured, plus an *Other* free-text field): `allow` with `updatedInput` = the input plus
  `answers: {<question text>: <label>}` (spike bw-pcvv E9; several labels are joined with `, ` in option order, Other text last). An answer to an ask that is
  no longer pending (the session ended, or another surface answered first) sends nothing and says so.
- **A denial still surfaces as `needs-input`.** The denied call returns its message to the model (the JSON result's
  `permission_denials` lists it); `bw-dispatch.md` tells the session to stop and hand off `needs-input` whose `question`
  names the refused action. There is no dispatcher-side parsing of denials.
- **How the bead gets merged (bw-emug).** `bw-dispatch.md` tells the session that the user merges with the cockpit's
  **Merge** (or **Merge…**) verb once the bead shows Ready to merge, that its closing report says so, and that a user
  asking for "the merge command" is answered with that verb, never with `git merge`, `git rebase` or `git push`, even
  when the repo's own `CLAUDE.md` documents a hand procedure. Why: the queue lands on origin and never moves the
  user's local main ([main-authority.md 4.3](main-authority.md#43-land)), so a hand merge is pushed from a stale main
  and rejected. Seen 2026-11-10 in jastudy (session `ad0bf628`, `machineTranslate-3h4i`): the recovery left the fix on
  `master` twice plus a merge commit. Prompt-only; nothing enforces what a session says.
- **The Scope ask (bw-jmqz.6).** `bw-dispatch.md` tells a session that finds mid-work scope its bead's acceptance
  criteria do not cover (not a contradicted premise -- just more scope than was scoped) to ask through one
  `AskUserQuestion` with header `Scope`, the scope stated in the question text, and exactly the options `Add to this
  bead`, `Defer to a new bead`, `Drop` (that fixed set and order; no free text -- the fork itself is the user's
  answer, not elaboration on it). `isScopeAskQuestion` (`conventions.ts`) recognises the shape; the ask form
  (`askFormPanel.ts`) opens `renderScopeAsk` (`askFormHtml.ts`) instead of the plain question form when it matches
  and a real backend is wired in to read the bead and create its follow-up (`AskFormPanel.show`'s `deps`), reusing
  the decision screen's own customer-value and bill sections (`decisionHtml.ts`'s `customerValueSection`/
  `billSection`) so the user judges the fork with the same two numbers Merge and Stuck show -- not the full
  `DecisionPanel` class itself, which re-derives its state from the bead's dispatch label on every change event and
  has no "mid-work ask pending" state to key off of. `Add to this bead` and `Drop` answer the ask with their own
  label and create nothing; `Defer to a new bead` creates the follow-up (`followUp.ts`, generalized with an optional
  `context` phrase so the same function writes "Deferred from `<id>` at Merge: `<reason>`" for Accept-and-defer and
  "Deferred from `<id>` mid-work: `<scope>`" here) and answers with its id, through the same `updatedInput.answers`
  shape every other `AskUserQuestion` answer uses, so `AskPrompter` needs no change to carry it back to the session.

**Verified end to end (bw-qjxw.1, 2026-10-07; Claude Code 2.1.293, Windows 11, VS Code 1.141.0 test build with this
extension loaded from its bead worktree, bw-demo beads asking the session to run `node --test smoke.test.js`).** Allow:
the toast "Dispatched session (demo-ntquit) wants to run Bash: node --test smoke.test.js 2>&1 | tail -15" appeared; a
second ask left unanswered for 12 minutes was answered *Allow once* by a mouse click in the Notification Center and the
session's tool result was `# tests 1 # pass 1 # fail 0`, then commit and handoff `outcome: done`. Deny (mouse click on
*Deny*): tool result "The Beadweaver user denied Bash: node --test smoke.test.js …", handoff `needs-input` whose question
names the command, label `dispatch-needs-input`. Reload with the ask pending: the reloaded window's extension host (new
pid) re-listened from the bead's `dispatch_session`, the server re-sent the same `tool_use_id`, the toast reappeared, and
*Allow once* ran the test (`# pass 1 # fail 0`). Quit with the ask pending (`askTimeoutSeconds` 30): `Code.exe` exited,
the session kept running, and 31 s later its tool result was "Beadweaver is not reachable (ENOENT) … hand off needs-input
naming it"; it handed off `needs-input` naming `node --test smoke.test.js`. Allowlisted `bd show` and the shipped handoff
script ran without an ask throughout.

**Verified with a real session (bw-qjxw.2, 2026-10-08; Claude Code 2.1.293, Windows 11).** `claude -p` with the launcher's
real permission flags and ask config, the shipped `permission-server.js`, the real `PermissionBroker` and `AskPrompter`;
only the VS Code widgets were replaced by a scripted `AskUi` (so the notification, pick list and input box as drawn by VS
Code were *not* observed in this run). Prompt: run `node -e "console.log(111)"`, then the identical command a second
time. *Allow for this session* (prefix prefilled `node -e`): one ask reached the host, the broker's answer was
`{"behavior":"allow",…,"updatedPermissions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"node -e:*"}],"behavior":"allow","destination":"session"}]}`,
and the session printed `111` twice with `permission_denials: []`. Control, *Allow once*: two asks. `AskUserQuestion` (sqlite
or postgres): the toast offered *Answer…* and *Deny*, the pick list showed `sqlite | postgres | Other…`, the answer
`updatedInput.answers = {"Which database should we use?":"postgres"}` reached the session, whose reply was `CHOSEN=postgres`.

bw-napf's original verification, under `dontAsk`, kept for the deny and allow rules it established. Verified against Claude Code 2.1.292 (`claude --help`: `--permission-mode <mode>` choices include
`dontAsk`; `--allowedTools`/`--disallowedTools` "Comma or space-separated list of tool names";
`--settings` not needed). In a scratch directory, `claude -p --permission-mode dontAsk --allowedTools
... "Bash(git push *)" --disallowedTools "Bash(git push:*)" ... --output-format json` with a prompt to run
`git push origin main`: `permission_denials` was `["Bash:git push origin main"]` and the result was
`needs-input: git push origin main because the permission layer denied it`; a `Write` to a path outside
the directory was likewise in `permission_denials`, and the in-directory write succeeded.

## Changes outside the worktree (bw-dhns.1)

A script, a build or a test run in a session can write anywhere the user can. Beadweaver records a
**baseline** before a session starts and verify compares against it, recording the paths and who else was
active. One implementation, `kit/hooks/lib/outside-changes.js`, serves the launcher, `bd-claim.js`,
verify, the merge queue and the escape suite.

**What happens next is the user's choice (bw-dhns.11).** These settings, read from the local and user
settings files only; a project file that names them is ignored, and the gate-approval guard refuses a
session's write to either file. The defaults are `hold` and `detectOnly`, the user's choice from the
[reliability report](../reliability.md) (bw-dhns.12).

| Setting | Values (default first) |
|---|---|
| `onOutsideWrite` | `list`: the check passes with a warning that names the paths. `sendBack`: it fails and the bead goes back to its session with the paths, under `verifyRetries`. `hold`: it fails and the bead waits on the user; no session is sent anything |
| `onNoBoundary` | `detectOnly`: the session starts. `refuse`: no session starts, and the refusal says why and names the setting |
| `sessionBoundary` | `on`: sessions run inside the OS boundary. `off` (bw-dhns.6): new sessions start without it, record `detection-only`, and `onNoBoundary` is not asked |

A failed `outside-changes` check names the setting and up to 20 paths, and Merge can override it: a
comparison cannot say who wrote, so the user has the last word. Linux and WSL2
([clean-install.md 3.1](clean-install.md#31-the-os-boundary-on-linux-and-wsl2-bw-dhns7)) and Windows
([3.2](clean-install.md#32-the-os-boundary-on-windows-bw-dhns6)) have an OS boundary; on macOS `refuse` starts no
session. The bead's `session_boundary` metadata says what bounded its session: `linux`, `windows` or
`detection-only`. A new settings file Beadweaver creates holds none of these keys, nor `sandboxHiddenPaths`,
so it does not outrank the user's own file.

**Shown at Merge (bw-dhns.2).** The decision page has an **Outside the worktree** section: every
recorded path, who else was active (the user always, plus the other sessions that were live), and the
boundary the session ran under, from the bead key `session_boundary` (absent or `detection-only`
reads as detection only). The section holds only warnings: a comparison that found nothing shows
no section at all, and one that did not run says "Not checked" and why, so a page without the section
always means checked and clean.

**Compared again at Merge (bw-dhns.2).** The merge queue runs the comparison once more before it runs
anything else. A path Verify did not list is added to the bead's verify record, the user gets a
notification naming it, and the merge goes on: nothing here refuses a merge or sends a bead back,
whatever `onOutsideWrite` says, so a write first seen at Merge lands. The two lists are added together,
so a write cleaned up between Verify and Merge stays listed, and a check Verify failed stays failed (an
override at Merge marks it). A comparison that fails is reported and Verify's list stands.

**When the baseline is taken.** A dispatched bead: at launch or queue start; a relaunch keeps the
first one. A manual `/bead` claim in a repo with `submit: true`: by `bd-claim.js`; verify compares
after Submit. It is kept under `<BEADWEAVER_HOME>/baselines/<repo>/<bead>.json`, never in the bead
store, and dropped after 30 days.

| What | Recorded |
|---|---|
| Main checkout (without `.beads/`) and every other worktree | HEAD, and each uncommitted or untracked file with a hash of its content |
| The repo's `.git` | `config` (without its `[branch …]` sections), `hooks/`, `info/` |
| Main's `.beads/` | the files directly in it (without bd's own churning ones) and `hooks/` |
| `~/.claude` | `settings.json`, `settings.local.json`, `CLAUDE.md`, `hooks`, `commands`, `skills`, `agents`; never `projects` or transcripts |
| Beadweaver settings | `<BEADWEAVER_HOME>/projects/` |
| Home folder | the files directly in it (without shell histories, `.claude.json*` and `ntuser.*`) |

**Left out.** Commits the merge queue landed (reachable from `refs/beadweaver/main`) that the main
checkout took in meanwhile, including a file that was untracked or modified at the baseline and that such a commit
left tracked and clean (bw-jhbt); edited or deleted afterwards, it is listed. The worktree of a bead whose own session ran meanwhile: it has a baseline
taken, or ended, since this one, or its session is running now; that bead is named. A clean worktree
that was removed. Beadweaver's own temporary checkouts.

The bookkeeping of Claude Code's skill sync (bw-hmgp): in `~/.claude/skills/synced/<account>/`, the file
`.last-complete-round`, the `.staging/` folder and `manifest.json.tmp*` leftovers. The sync rewrites them while sessions
run, so watching them held beads whose session wrote nothing outside its worktree (that the sync is the writer is
inferred from their place and content, not observed). A file of one of those names anywhere else is watched.

A synced skill update that the sync's manifest records (bw-agnp). Each capture keeps, per account, every `manifest.json`
entry's `updatedAt` and content hash. Left out: the files of a skill whose entry got another `updatedAt`, came or went; a
`manifest.json` that differs only by such entries and its `lastUpdated`; and a new file in `~/.claude/skills/.trash/`
holding what one of those files held. Listed: a skill edited or added with no such entry, an entry rewritten under the
same `updatedAt`, any other change to the manifest, and everything when the manifest is gone or does not parse. Why: the
skills are instructions later sessions load, so a session writing one must not pass unseen, yet every hold on a skill
file seen up to 2026-12-31 came with a manifest change. The user chose (2027-01-01) this over leaving out all of
`skills/synced/`. That the sync moves `updatedAt` with each update is inferred from two skills' file times, not
documented. A session that rewrites the manifest too is not seen. A baseline recorded without the entries leaves nothing
out.

A file removed from `~/.claude/skills/.trash/` (bw-ahbh). The sync moves the skills it drops there, and Claude Code's
retention clean-up deletes them once they are older than `cleanupPeriodDays` (30 days by default), or sooner when there
are newer copies ([Claude Code's `.claude` directory](https://code.claude.com/docs/en/claude-directory#cleaned-up-automatically)).
Whichever Claude Code process runs the clean-up, the comparison would charge the files to every bead open across it
(bw-vpta, 218 files). Only removals are left out: nothing there is loaded, but a new or changed file there is still
listed, and so is a skill that leaves its own folder. The cost: a session that deletes a trashed copy is not seen.

**Beadweaver's own writes (bw-hsaj).** Two writers note each file's state before and after in
`<BEADWEAVER_HOME>/own-writes.jsonl`, and a difference those notes lead through, step by step from the baseline, is
not listed:

- `npm run promote`, for the files its kit install writes (the installer's `--check` names them);
- the extension, for every settings file it writes (settings pages and commands) and every save of a project's
  `settings.json` in the VS Code editor.

Only notes made since the baseline count. A write by anyone else breaks the chain, so a later Beadweaver write over it
does not hide it: the file stays listed. Not noted, so still listed: `set-gate-commands` and any other script (a session
can run it), an edit of a settings file in another editor, and `node scripts/kit/install.js` run by hand. Why notes
rather than leaving the paths out: a session can write both files, and left out, its change of the gate commands or the
Merge gate would not be seen. The notes are no barrier against a session that means to forge them, like the baseline
itself (below).

**Every other change is charged to the bead being verified**, whoever made it (the user, Claude Code itself, another
program), and `onOutsideWrite` decides what happens next. The only writers set apart are the ones named above.

**What it cannot see.** A state comparison says what changed, not who changed it: the user is always
possible. Not covered: ignored files in a checkout, folders inside the home folder other than those
above, anywhere else on the machine, a write undone before verify, and a worktree created during the
session. A session with no boundary can also rewrite its own baseline or move
`refs/beadweaver/main`: this finds accidents, it does not stop an agent that means to hide.

## Merge mode

Replaced by the Merge gate (bw-uvke.7): whether a verified bead waits at Ready to merge, is queued with no user, or is
held 1 in N is now the `merge` gate's policy, not a merge-mode setting. See [The Merge gate](gates.md#the-merge-gate).
What stays here: a dispatched session itself never merges or pushes, and on its own closes only a bead with no work to merge (an already-fixed or duplicate bead), whatever the gate says. The launch denies
`git push` unconditionally ([permissions.ts](../../src/dispatch/permissions.ts) `DENIED`); `git merge` is allowed in the bead's own worktree and `merge-gate.js` refuses it when HEAD is the target branch or the integration ref (bw-cjbv); `bd close`
asks the user or runs without an ask per the Close gate ([Gates](gates.md#the-close-gate-bw-kcwr)), and the hooks below
ask the user, in either mode, before any close of a bead with unmerged work (bw-kmdx: they used to refuse it). And
the dispatcher detects the merge on `main` and closes the bead only if it was `dispatch-needs-merge` (verify passed), see
[Lifecycle](#lifecycle) (user, 2026-10-03: auto-closing is acceptable behind that condition). The queue-only profile
(`BW_QUEUE_ONLY`, default on; `merge-gate.js` denies a `main` push and a `bd close` of a bead with branch
work, [CLAUDE.md](../../CLAUDE.md) "Enforcement") sends every bead through Submit and the merge queue.

The former `ask` mode and its `/merge-bead` command are removed (bw-rdcs.10): the user's half of the handoff is
now two verbs in the cockpit ([Merge verbs](#merge-verbs-bw-rdcs10)), which put the bead on the merge queue instead of
having an attended agent type `bd close`/`git push`. The dispatched session's contract is unchanged.

Built: `scripts/dispatch/merge-gate.js`, a project-local `PreToolUse` hook (`.claude/settings.json`)
that denies `bd close <id>` for a *dispatched* bead unless its `verify`
metadata has `passed: true`. A bead is dispatched when it has a `dispatch_sling` record
([sling record](#launch-and-takeover)) or any `dispatch-*` label (bw-eptd.6 dropped the `dispatch-human` exception:
a manual `/bead` claim is `dispatch-running` like a slung bead, so it is gated the same way). A dispatched bead with
no branch work -- no `git_branch` recorded, or a branch with nothing beyond main and a clean worktree
(`noBranchWork`) -- has nothing to verify or merge, so it closes directly. It gates the mechanism, not the `auto` setting: a user merging by hand is
unaffected, and a bead never dispatched is not gated. It fails open when the bead cannot be read.

The gate also denies `bd close` for a dispatched bead whose `[review]` criteria are not all covered by its `review_approval`
metadata ([Merge verbs](#merge-verbs-bw-rdcs10), bw-puwb.1), even after verify passed, so an agent cannot land around the user's approval.

All three modes use the same labels; switching changes behaviour, not data.

Queue-only enforcement (bw-rdcs.11): with `BW_QUEUE_ONLY=1` the same hook also denies, to any Claude session, `git push`
that could update `main`, and `bd close` of a bead that has a bead branch with commits beyond main or
an unclean worktree, so a manual `/bead` session cannot advance `main` either; default ON now that manual beads have
a path to Ready to merge (Submit, bw-rdcs.19/.20) ([decision](../decisions.md#git-profile-autonomous-local-2026-10-01-bw-c5g)).
A bead whose branch has zero commits beyond main and a clean worktree closes directly instead: there is nothing for
the queue to merge, and bd-close-guard's own merged+clean checks already hold (bw-vbmx).

### Merge queue (bw-rdcs.6)

The only thing that lands work on `main` ([bw-dafz](../decisions/archive/product.md#lite-dispatch-v2-the-system-runs-the-work-the-human-handles-exceptions-2026-10-07-bw-dafz-bw-rdcs1)).
`MergeQueue` ([src/dispatch/mergeQueue.ts](../../src/dispatch/mergeQueue.ts)) takes the beads labelled
`dispatch-merging` (the user pressed Merge: [Merge verbs](#merge-verbs-bw-rdcs10)), oldest `updated_at` first, **one at a time**
(a pass never overlaps another; a change during a pass queues one trailing pass, over whatever snapshot the later
caller read — possibly taken before the running pass's close landed). A bead already given an outcome earlier in
the same `process()` call is never looked at again even if a trailing snapshot still shows it `dispatch-merging`:
otherwise a fresh re-check would (correctly, but confusingly) call an already-merged bead "no longer queued" and
the extension would show that right after the toast saying it merged ([decision](../decisions/archive/product.md#a-trailing-merge-queue-pass-never-re-reports-a-bead-it-already-finished-2026-10-11-bw-hfhc)). For each:

0. **`[review]` approval.** A bead whose `[review]` criteria are not all covered by `review_approval` (the Merge verbs record it)
   goes straight to `dispatch-waiting` (`checks-failed`) with a `failure_reason` naming the unapproved criteria; nothing is squashed. This
   covers a bead labelled `dispatch-merging` by any other route.

   **Origin's copy of the branch (bw-rkyk).** The squash is of the *local* branch, so before anything else the queue
   reads origin's `bead/<id>` (`QueueGit.originBranch`): absent, or *contained* -- its tip is the local tip, an
   ancestor of it, or a tip the local branch once had (its reflog; a branch is append-only since bw-mjzh.6, so
   origin's copy is an ancestor unless someone else pushed to it) -- goes on. Anything else means someone else pushed to it: the bead goes to Stuck
   (`dispatch-waiting`, `checks-failed`) with a `failure_reason` naming both tips and the `git log local..origin` to
   compare them; nothing is squashed or deleted. The batch queue skips such a bead the same way.
1. **Re-check against current main, always.** The refinery check ([Verify](#verify): `checkBead`, the same four
   checks in a fresh checkout of the integration ref with the branch merged in) runs again whatever verify said before --
   a local read of the ref, never a fetch (bw-mjzh.4). When the *only* failing check is
   that merge (a conflict) or `rerun` (tests that fail once the branch sits on current main, and that
   [parking](#merge-queue-parking-bw-eptd9) does not claim), it is an integration failure and goes back to the
   bead's own session ([Integration failures go to the bead's session](#integration-failures-go-to-the-beads-session-bw-eptd8)).
   Any other failing check stops here, straight to Stuck.
2. **Land on the integration ref.** What has landed is the local ref `refs/beadweaver/<main>`
   ([main-authority.md 4.1-4.3](main-authority.md#41-the-integration-ref)), which nothing checks out and the user's `main` never pins. In a
   temporary detached worktree of the ref's current tip the bead is committed by the project's `landStrategy`
   ([Settings](#settings-user-project-local-bw-mjzh9)): `squash` (the default) is `git merge --squash bead/<id>`, one commit whose
   message is `<title> (<id>)` plus the handoff `summary` as the body; `merge` is a merge commit over the bead's own
   commits. This is the only step that knows which; everything after it is strategy-blind. The ref then moves by
   **compare-and-swap** (`git update-ref <ref> <new> <old>`); a lost swap means another land moved it first, so the
   worktree is reset to the new tip and the commit made again (a bounded number of times). The ref is then **pushed**
   to origin (`refs/beadweaver/<main>:refs/heads/<main>`, plain, never forced). A conflict, an empty squash or a rejected
   push that catch-up cannot repair takes the land back off the ref and leaves `main` and origin as they were. Local
   `main` and its checkout are never moved by a land, so a dirty checkout cannot refuse one. A repo with no `origin` lands on the
   ref and pushes nothing. **Origin unreachable** (a transport error on the push, not a decline) does not fail the
   land: the land stands on the ref, the bead closes with a visible *pending push*, and the next push of the ref
   carries it. A push origin **rejects** because `main` moved without the queue (a user pushing by hand is an
   ordinary situation) runs the **catch-up** once ([main-authority.md 4.4](main-authority.md#44-catch-up-the-only-place-origin-is-read-after-bootstrap)):
   fetch origin's `<main>`, fast-forward the ref when it is behind, replay the ref's own lands onto origin's tip
   (or merge origin in, when a `merge` land is among them), and push; a rewritten origin history or a replay conflict is
   refused and the land is taken back. Catch-up also runs at activation, on a slow timer while sessions are live
   (`beadweaver.git.catchUpMinutes`) and from the *Sync with origin* verb: nothing else reads origin, and no store
   change, poll tick or view refresh may start a `git fetch` or `git ls-remote`
   (`git.network_calls_per_minute_idle`, [Delivery metrics](delivery-metrics.md), enforces it).
   Deleting the temporary worktree afterward is best effort: a folder that
   cannot be deleted (Windows EBUSY, a process still holding it) is a warning on the land, never a failure, since
   a throw there would discard a land that already reached the ref and leave the bead to fail against its own
   landed changes on the next pass (bw-vwgq.6).

   **Reinstall the kit when the squash touches `kit/` (bw-jbnb.4).** Between the squash commit and the push, in
   the same temporary worktree: when the squash changed any path under `kit/` and the squashed tree has
   `scripts/kit/install.js`, that script installs the kit into the checkout (`node scripts/kit/install.js .`, the
   host's own binary in node mode), whatever it changed is committed as a second commit on top of the squash
   ("Reinstall the kit after `<title> (<id>)`"), and `install.js --check` must then pass; both commits are pushed
   together, so `main`'s tip always passes `--check`. A squash that does not touch `kit/` runs no install. A failing
   install or a failing `--check` pushes nothing: the bead goes to Stuck (`dispatch-waiting`, `checks-failed`) with
   `failure_reason` "kit reinstall failed for `<id>`, nothing was merged: `<the installer's output>`", `main`
   untouched, and the attempt is not retried. `merged_commit` is the squash, not the reinstall commit. *Why:* the
   installed kit drifted from `kit/` twice (bw-pnpy, then again by 2026-10-20), each time leaving fixed guard bugs
   live; dispatched sessions cannot reinstall (`.claude/kit/` is kit-protected), and the queue runs git in the
   extension host outside Claude hooks, so it is the one place every landed kit change passes through. The
   reinstall is a commit of its own rather than amended into the squash because `.claude/kit/VERSION` records the
   last commit that touched `kit/` (bw-tktz): amending would change the squash's sha after `VERSION` named it. The
   batch queue ([Batch merge queue](#batch-merge-queue-staging-branch-with-bisection-bw-bqxx-built-not-wired-in),
   CLI only) does not reinstall.
3. **Confirm, record, close.** `merged_commit` is set on the bead as soon as the ref has moved (the swap is the land, so
   this is the source of truth a retried pass can self-heal from even if the check right after it throws); the commit
   must then be an ancestor of the integration ref (`QueueGit.isOnMain`, one local `merge-base --is-ancestor`, never a
   fetch). The bead is then closed ("Merged to main in <sha> by the merge queue (<strategy>)") and
   `dispatch-merging` removed. Nothing after the commit step depends on which strategy produced `merged_commit`.

   **Verify the landed commit (bw-fpmn).** Between the reachability check and the close, the queue asks the
   workspace `checkLanded(squash)`: is the squash's tree exactly the tree of the merged checkout the re-verify ran
   in (`gitVerifyWorkspace` records that tree when it prepares, and keeps it after dispose)? The re-verify tests the
   *merged* branch, not the squash, and `promote` no longer re-tests (bw-wxax), so otherwise the squash itself would
   reach `main` untested whenever `main` moved between the re-verify and the land (a `merge --no-ff` onto the ref and a squash
   onto it give the same tree by construction, so only the ref moving in between can differ). Equal trees: the verified result is the landed result, and the bead closes as above. Unequal (or
   no tree was ever verified): the bead goes Stuck (Needs You) with `merged_commit` kept and the tree mismatch as
   the reason, a `verify-landed` step ending `failed`, and is not closed. The squash is already pushed, so nothing is
   reverted here; Retry re-enters through `merged_commit` and closes it once the user has looked. *Why a tree
   comparison and not a second test run:* it costs one `rev-parse`, where a rerun would double every merge's test
   time, and it flags exactly the cases where the tested code and the landed code differ; a legitimate `main` move
   also parks, which is the safe direction. A workspace without `checkLanded` is not checked.

   **`merged_commit_before_rewrite` (bw-dcyz).** `main`'s history was rewritten from the root once, on or before
   2026-10-15 (author email moved to the GitHub noreply address; dates kept, hashes quoted in messages rewritten;
   local `main` was reset onto it at 2026-10-15 18:53 -0700). That left 122 closed beads with a `merged_commit`
   not reachable from `main`, each with an identical-tree twin that is. Their `merged_commit` now names the twin
   and the old hash is kept under `merged_commit_before_rewrite`; close reasons quoting a pre-rewrite hash were
   rewritten to the twin's hash (326 of them). This was a one-off exception, not a precedent: rewriting pushed
   `main` stays forbidden, and nothing writes `merged_commit_before_rewrite`.
4. **Clean up, after the confirmation.** The bead's worktree (`git_worktree_path`) is removed, then `bead/<id>` is
   deleted on `origin` and then locally (`-D`: a squashed branch is not reachable). Origin's copy is deleted only
   after the same check as step 0 (contained), or, with no local branch left, when its tip is on `main`; the delete
   is leased on the tip just checked, so a push landing in between survives (bw-rkyk). A squash-merged branch's tip
   is never on `main`, so "reachable from main" alone could never clear one. If either fails the *closed* bead gets
   `dispatch-cleanup-pending` and Needs You lists it.

**Lead time, captured before the branch disappears (bw-bnak).** A squash leaves no trace on `main` of how long the
branch itself took, and step 4 deletes it, so step 3 reads it off the branch one last time, before `cleanup()` runs:
`first_commit_at` — the branch's earliest commit not yet on `main`, author time, ISO UTC — and
`branch_commit_count` — how many such commits it had. Both are written by `MergeQueue.finish`
(`QueueGit.branchStats`). A failure to compute them (the branch already gone, or a git error) leaves them absent;
it never blocks the merge.

**Bug attribution: `caused_by` (bw-fukq, bw-ypgw).** A bug bead may carry a `caused_by:<bead>` metadata value naming
the bead whose change introduced it (`bd update <bug> --set-metadata caused_by=<bead>`,
[scripts/metrics/backfill/check-attribution.js](../../scripts/metrics/backfill/check-attribution.js) `--apply`).
This is how [delivery metrics](delivery-metrics.md#caused_by)'s change-failure rate tells a regression apart from a
bug that was always there, or one some other change caused — without the link every bug would have to be guessed
attributable or not, which would make the rate a story about filing habits rather than delivery. A bug with no
`caused_by` is **unattributed**: a data gap, never silently counted as a non-failure.

**Why removal disables Electron's asar handling (bw-ajmk).** The extension host is an Electron process, and
Electron's patched `fs` treats any path ending in `.asar` as a packed archive: `stat`/`readdir` on one opens
it and keeps the handle open for the process's lifetime, which on Windows locks the file for good. A worktree
that ran `npm test` downloads VS Code into `.vscode-test/`, which carries `node_modules.asar` — once anything
stated that file, `git worktree remove --force`'s own leftover `fs.rm(dir, {recursive: true})` would walk
into it on removal and hang on `EBUSY`, and because `Reconciler.apply` awaited that removal directly, one
bead stuck this way stalled R3 for every other bead in the same pass (`Beadweaver.log` showed "applying
retry-cleanup" as the last line for hours). Three changes close this: the stall walk
([stallAdapters.ts](../../src/dispatch/stallAdapters.ts)) never stats `.vscode-test` or any `*.asar` entry,
so the lock is never taken in the first place; worktree removal itself
([mergeGit.ts](../../src/dispatch/mergeGit.ts), [mergeBatch.ts](../../src/dispatch/mergeBatch.ts),
[verifyWorkspace.ts](../../src/dispatch/verifyWorkspace.ts)) runs its `fs.rm` with `process.noAsar` set
(`withoutAsar`, [noAsarFs.ts](../../src/dispatch/noAsarFs.ts) — Electron's own switch to disable the patch for
a call's duration, a no-op outside Electron) so a `.asar` file already locked some other way is still deleted
as a plain file; and `Reconciler.apply`'s call to `queue.retryCleanup` is bounded
(`retryCleanupTimeoutMs`, default 2 minutes) so a cleanup that still hangs times out into the normal backoff
instead of stalling the pass, per [R3 below](#reconcile-lite-bw-rzuv1).

A failure at step 1 or 2 puts the bead on `dispatch-waiting` with `failure_reason` and, for a failed check,
the `verify` record; nothing else changes, **except for the land recovery and the integration failures below**:
a rebase conflict or a post-rebase test failure goes to the bead's own session first, under
`beadweaver.lite.mergeFixRetries`, and only a spent budget (or no session) makes it wait on the user
(`conflict`). Every other failure waits on the user at once (`checks-failed`). A queue pass that died after pushing but
before closing is recovered: a bead whose `merged_commit` is already an ancestor of the integration ref
(`QueueGit.isOnMain`, a local read, bw-mjzh.1) is closed and cleaned up, never
squashed twice. A pass that died *earlier* — `land()` pushed the squash but the process never reached the
`merged_commit` write at all — is also recovered (bw-buqh): a retried `land()` of the same branch then
correctly reports "adds nothing to `main`" (the content is already there), and with no `merged_commit`
recorded yet, `one()` searches the integration ref (`refs/beadweaver/<main>`, local, not the user's `main`) for a commit
whose message's first line exactly matches this land's own subject (`QueueGit.findCommitsByMessage`). Exactly
one match self-heals the same way; zero or several matches (a genuine coincidence, or a rewritten history)
falls through to Stuck unchanged — this is confidence for the system to act alone on, not a guess. For that
unresolved case, **Confirm Already Merged…**
(`DispatchActions.confirmAlreadyMerged`, `beadweaver.confirmAlreadyMergedBead`) is the user's own escape
hatch, reachable from a Waiting-on-you failure/blocked Needs You row: it runs the
same search, refuses outright with no match, asks a plain confirm for one match, or lets the user pick among
several, then stamps `merged_commit` and closes — no `bd` CLI, no hand-edited metadata.

#### Land recovery: retry, merge the ref in (bw-hvjk, bw-mjzh.6)

Before step 2's failure reaches Stuck, `MergeQueue.landWithRecovery` ([mergeQueue.ts](../../src/dispatch/mergeQueue.ts))
tries, in order, within the one `one()` call that is landing this bead:

1. **A push rejected because `main` moved again (`push of <mainRef> failed: ...`).** Retried: a fresh `git.land`
   call re-reads the ref, re-commits and re-pushes from scratch, since the race is between *this* land's read of the ref and
   its push, not anything stale in the bead's own worktree. Up to `beadweaver.lite.mergeLandRetries` (default 3)
   attempts total; still rejected after that, Stuck with the final reason naming the attempt count.
2. **The commit step conflicted against the ref (`squash of <branch> onto <mainRef> failed:
   ...conflict...`).** The branch takes the ref by a merge commit in its own worktree (`dir`,
   `git_worktree_path`): `git.mergeRefInto(branch, dir)` runs `git merge --no-ff` of the integration ref, which
   only appends to the branch. On success the refinery check (step 1) reruns against the merged tip before `land` is
   retried — the merged tip is what verify checks. At most one merge attempt per `one()` call.
3. **The merge itself conflicts, or the merged tip fails its tests.** An integration failure, handled exactly
   as one found at step 1 (next section).

Anything else at step 2 (an empty squash, a merge failure that leaves no conflict markers, a push the remote
answered and declined) goes straight to Stuck as before, `main` untouched.

**Landing failures that return to Ready to merge (bw-hyuf).** A land that fails *reaching* origin says nothing about
the bead, whose checks already passed: the queue's read of origin's bead branch failed (`fetch of origin ... failed:`),
or the push of the ref got no answer *and* the land could not stand locally. (A push with git's transport
wording -- could not resolve host, unable to access, connection refused/reset/timed out, remote end hung up -- after the ref
has moved is not a failed land: it is a **pending push**, step 2.) Such a failure is not retried as a race. `MergeQueue.returnToReady` puts `dispatch-needs-merge` back in place of
`dispatch-merging` and records a `needs-merge` state event whose reason is the git error; the report line carries it
as a warning. It sets no `failure_reason` and no `waiting_reason`, so the bead is not Failed: Merge, once the network
is back, queues it again. A merge conflict, a failing check, a squash conflict, a remote that declines the push
(hook, branch protection) and a kit reinstall failure still go to Stuck. Backstop: a bead already stranded in Failed
(`dispatch-waiting`) whose recorded `verify` passed (`passed: true`, label `dispatch-needs-merge`) is accepted by
Merge (`DispatchActions.merge`), which queues it from its waiting label.

#### Integration failures go to the bead's session (bw-eptd.8)

A merge conflict, or tests that fail only once the branch sits on current `main`, is not something the user
should have to type "merge main and try again" for, and not something a session that knows nothing of the bead can be
trusted to fix: bw-hvjk's context-free `claude -p` resolver failed both conflicts it met on 10-19 (bw-nzzt.3,
bw-ajwn.6), and bw-nzzt.3's own session resolved its conflict as soon as it was asked. So the failure goes to the
bead's own session, the one that wrote the code, with C4's mechanism ([Retry](#retry-bw-rdcs5)), and the result
comes back to the user as a changed diff to approve. `MergeQueue.integrate` ([mergeQueue.ts](../../src/dispatch/mergeQueue.ts)):

1. **Which failures.** Step 1's re-check failing on exactly one check, `merge` or `rerun` (after
   [parking](#merge-queue-parking-bw-eptd9) has declined a `rerun` failure), or step 2's squash conflict
   ([Land recovery](#land-recovery-retry-merge-the-ref-in-bw-hvjk-bw-mjzh6) step 3). Anything else, or two failing checks, is Stuck.
2. **Merge the ref in the bead's own worktree.** `git.mergeRefInto(branch, dir)` merges the integration ref into the
   branch (no fetch, no rewrite), so the session works on what would land. A conflict is **left paused** there, git's markers in place, and a `conflict`
   event ([Event log](#event-log-bw-vayz1)) names the files. **Spec pages settle themselves (bw-zkmw):** in a conflicted
   `docs/design/*.md`, a hunk where each side only adds lines or only removes lines (two beads each adding a section, or each
   removing a different "Not built" item, one item per line) is resolved by union
   ([specPageMerge.ts](../../src/dispatch/specPageMerge.ts)), staged and, when nothing else conflicts, committed, so it
   costs no merge fix. A hunk where a side replaces a line, any other file, and a non-diff3 hunk stay a conflict for the
   agent, with git's own markers. Not `merge=union` on `docs/`, which would keep both sides of real edits. A clean merge with a failing re-check (or step 1's own
   `rerun` failure, already run on this same merge in the temporary checkout, so not run twice) is a test failure,
   named by `CheckResult.failingTests` when the run log has them, else by the check's own detail. A clean merge
   that passes lands as before.
3. **Send it to the session.** `sendMergeFix` ([retry.ts](../../src/dispatch/retry.ts)) checks its own budget,
   `merge_fix_count` against `beadweaver.lite.mergeFixRetries` (default 2; separate from `verifyRetries`; bw-xgua: it
   records the merge target's tip in `merge_fix_target`, and a later conflict found after that tip moved is a fresh
   attempt, count back to 0, since sibling beads landing broke the branch again, not the fix failing; a conflict with the
   target unmoved is charged as before; `merge_fix_total` is never reset and 3 times the setting ends the loop, the
   bead then waiting on the user with "cap reached". No new verb: Verify on a parked conflict reaches `sendMergeFix`, so
   it sends the fix once the target has moved), stamps the
   count and a fresh `dispatch_started_at`, relabels `dispatch-merging` → `dispatch-running` in one write, then types
   the failure into the live session (`SessionRegistry.message`) or, with none, resumes `dispatch_session` in a hidden
   terminal. The message names the files or tests. For a conflict it says to resolve, `git add` and run
   `git -c core.editor=true merge --continue` exactly as written, and not to rebase (the branch is append-only): that one
   command is in every dispatched session's allowed tools ([Permissions](#permissions-bw-napf), `MERGE_CONTINUE` in
   permissions.ts) so finishing the merge asks nobody, and `-c core.editor=true` keeps git from waiting on an editor no
   one can see. Since bw-cjbv a session may also run a plain `git merge` (for example `git merge refs/beadweaver/main`)
   with its bead branch checked out; `merge-gate.js` refuses any `git merge` where HEAD is the target branch or the
   integration ref, `git push` of main stays denied, and the guard refuses `git rebase` on a `bead/*` branch.
4. **Back through Ready to merge, never straight to land.** The bead is `dispatch-running`, which the queue never
   takes; its fresh handoff is verified like any other ([Verify](#verify)) and reaches `dispatch-needs-merge`, where
   the user approves the changed diff with Merge before the queue sees it again.
5. **Spent budget.** A refusal (budget spent, no recorded session or worktree, the terminal would not open) aborts a
   paused merge, so the worktree is left clean on the branch's pre-merge tip, and the bead goes to
   `dispatch-waiting` with `waiting_reason` `conflict` and a `failure_reason` naming the files or tests plus why it
   was not sent. A test failure's merge is not undone (it is a commit on the branch). With no `fixInSession` wired at all (tests), every
   integration failure waits on the user at once, and a `rerun` failure does not touch the worktree.

6. **Conflicting beads go one at a time (bw-wdea).** Before a conflict is sent, the queue's `conflictHold` dep
   ([conflictOrder.ts](../../src/dispatch/conflictOrder.ts)) checks the other beads that could land first (Ready to
   merge, Merging, or Waiting on a `conflict`) with `git merge-tree --write-tree` (objects only; no worktree, index or
   branch is touched). A bead waiting on anything else (a question, a failed check), held or closed is not one, nor
   one recorded as `conflict` whose `failure_reason` says its tests failed on the merged tip or the merge was refused, and
   neither is a branch with no commits beyond the target: it conflicts with this bead only because the target does, so
   it would sort first and hold this bead for good (bw-nbqb). Beads whose
   branches conflict pairwise form a set; the one with the fewest conflicting files against the target goes first (one
   already clear of the target, i.e. fixed and waiting to land, sorts first of all). The others are not sent: the paused
   merge is aborted and the bead returns to Ready to merge with the reason "waiting for bw-x, which conflicts with it, to
   land first", and is tried again when that one lands against the new target. A bead that conflicts with no other bead
   is never held, and a branch git cannot read is never held. Nothing here stops a bead launching.

Removed with this: `src/dispatch/conflictResolution.ts`, its settings `beadweaver.lite.conflictResolutionModel` /
`conflictResolutionEffort`, its permission set, and the `auto_resolved_conflict` metadata the queue wrote after an
auto-resolved land. The `conflict-resolved` event kind is still read, for older beads' event logs; nothing writes it.
*Consequence:* a post-merge test failure that spends the budget waits as `conflict`, not `checks-failed`, so Merge
with override (which needs `checks-failed`, [Retry](#retry-bw-rdcs5)) is not offered for it; Show Session is.

**At verify too (bw-xncg.4).** A session-end verify whose only failed check is `merge` takes the same path rather
than the generic retry: its prompt ("Verification of this bead failed... fix it") gave a session nothing it may do,
since it may not start a merge itself (observed on bw-uczr.15, 10-25: the resumed session ended in a minute with no
commits). `verifyBead` calls its `onConflict` hook (`VerifyOptions`, [verify.ts](../../src/dispatch/verify.ts))
before writing any label; `SessionEndChain.conflictToSession` ([sessionEndChain.ts](../../src/dispatch/sessionEndChain.ts))
fills it from the queue's own pieces, `mergeRefInWorktree` and `sendToSession` (exported from mergeQueue.ts, which
`integrate`/`sendBack` now call too): the ref is merged into the worktree with the merge left paused, and `sendMergeFix` relabels
`dispatch-verifying` → `dispatch-running` (never Waiting on you in between) under the same `mergeFixRetries` budget and
`merge_fix_count`, with the prompt saying verification, not the queue, found it (`IntegrationFailure.at: 'verify'`).
`verifyRetries` is not spent. Not sent (budget spent, no session): the paused merge is aborted and verify writes
`failure_reason` (files plus why) and `dispatch-waiting`/`conflict` as before. A conflict beside another failed check
still goes the generic way. Verify now (`recheckBead`) passes no hook: it starts no session.

**Merge watcher and the queue.** The squash commit is not reachable from the bead branch, so reachability cannot see a
queue merge; the watcher keys on `merged_commit` (it must be on `main`) and, for a bead the queue landed but did not
close, closes it citing that commit. A merge made *outside* the queue (a fast-forward or merge commit that carries the
branch) is still detected by reachability and, unless the bead was `dispatch-needs-merge`, flagged
"merged, unverified" as before. Wired in `extension.ts`: every snapshot change runs the watcher, then the queue.

**How reachability tells "merged" from "fresh" (bw-zywh.1).** A fresh bead branch's tip is already an ancestor of
`main`, and a fast-forward-merged branch has the exact same graph shape — the shape alone can't distinguish them.
`gitMergeGit` returns the first-parent merge commit that pulls the branch tip in through a non-first parent, or, for
the fast-forward case, the tip itself, but only if the branch's reflog still has a `commit...` entry (evidence it
once carried work of its own); that survives a rebase onto a moved `main` (which adds only `rebase...` entries).
The reflog's newest entry must also be the tip that was read: the two are separate git calls, and a fresh branch's
first commit landing between them once flagged the pre-commit tip, already on `main`, as merged (bw-wjdd, seen on bw-eapt).
Reflogs are local and expire, so an old fast-forward merge can read as not-merged once its reflog is gone — the safe
direction, since a false "merged" would close a bead wrongly.

#### Batch merge queue, staging branch with bisection (bw-bqxx) *(wired in, off by default: bw-vvke)*

`MergeBatch` ([src/dispatch/mergeBatch.ts](../../src/dispatch/mergeBatch.ts)) checks several `dispatch-merging`
beads together instead of one rerun per bead: each candidate first passes the cheap per-bead checks (handoff,
acceptance, merge onto the ref, test-integrity — `checkBead` with `skipRerun`). The chain's base is the integration
ref, a local read (same as the plain queue's step 2 above; no fetch). The
survivors are then committed onto one staging chain in a temporary worktree, by the project's `landStrategy` and the configured build/test
commands run **once** against its tip.
On pass the ref moves to the chain's tip by one compare-and-swap and is pushed once, each bead keeping its own squash commit as `merged_commit`. On failure it
bisects: a shrinking sub-chain is retested, a passing sub-chain becomes the base for the next, and a subset with no
bad bead in it always passes its first check — so one bad bead among `n` costs about `2*log2(n)+1` checks and ends
up `dispatch-waiting` while everyone else merges. A squash conflicting with the chain (not a test failure) excludes
that bead the same way a rebase conflict excludes one from the plain queue. Its git side is a port, `BatchGit`
(bw-nnwt; real adapter `gitBatchGit` in [mergeGit.ts](../../src/dispatch/mergeGit.ts), which reuses the plain
queue's `isOnMain` and cleanup), so its suite runs in the unit tier against the in-memory `FakeRepo`; the
BatchGit contract (`src/test/contracts/batchGit.*`) holds that fake to the real adapter, and one end-to-end run
against a scratch repo + local bare origin stays in the integration tier, same split as `mergeQueue.test.ts`.

**Wired into the live queue (bw-vvke), off by default.** `beadweaver.lite.mergeBatchSize` (default 1) is how many
ready beads one `MergeQueue` pass hands to `MergeBatch` together; 1 keeps the strictly one-at-a-time queue the
[original decision](../decisions/archive/product.md#batch-merge-queue-built-and-tested-not-wired-in-2026-10-11-bw-bqxx)
relied on. Above 1, `mergeQueue.ts` `pass()` takes the oldest ready beads in groups of that size (a leftover single
bead merges alone), still calls `closeSession` and `afterMerge` for each bead that merged, and reports each outcome.
A batch does not send a conflict or failing test back to the bead's session (`fixInSession`) or park on main's
baseline: a bead the batch cannot land waits on the user. Path-conditional `gatePaths` apply per attempt (a
command runs when any bead in that sub-batch touched its paths). It was built although the trigger in
`docs/drafts/test-placement/decision.md` (median queue wait over 30 min) was not met (baseline about 13 min), at
the user's instruction; "after" is measured by setting the size above 1 and reading "wait at Ready to merge".

**The queue takes the test slot itself (bw-unfy.8).** With `acquireSlot` wired (`queueSlot.ts`, a merging-class
`scripts/test-slot.js` run), `pass()` first lands every bead whose rerun runs no tests (`whenChanged` with an unchanged
rebased tree, an overridden rerun, a rebase conflict) with no slot, then takes one slot for the rest and, once it is
granted, forms the batch from the newest snapshot: an idle machine lands a single bead at once, a busy one batches what
became ready while it waited -- no fill timer, no minimum. The held slot's token travels as `BW_TEST_SLOT_HELD`
(`RunTag.env`, to the gate commands of both `one()` and `MergeBatch`); `test-slot.js` `acquire` honours it while a live
lock carries that token, so `runTest.ts` and `run-integration.js` take no second slot. Why a pre-check and not a lazy
slot inside `checkBead`: the batch must be chosen after the grant, which a slot taken mid-check cannot do.

**Landed-tree guard for batches (bw-unfy.3).** After `landChain`, `MergeBatch` compares main's tip tree
(`BatchGit.landedTree`, the integration ref's tree, a local read) with the tree of the chain tip it tested (`BatchGit.treeOf`),
bw-fpmn's single-bead guarantee extended to a batch. A mismatch (or a failure to compare) parks every bead of the
batch at `dispatch-waiting` with `failure_reason` "the batch was not verified as landed: ..." and closes none. The
checkSummary wording for a skipped rerun stays "rerun skipped (batch merge)": the per-bead cheap checks run with
`skipRerun`, and the one batch run is the real gate.

#### Merge queue: shadow runs after merge (bw-atnb)

After a bead is closed, `MergeQueue.finish` passes the bead id and its squash commit to `afterMerge`, without
awaiting it and swallowing any throw. The extension's `afterMerge` queues shadow runs
([shadowRuns.ts](../../src/dispatch/shadowRuns.ts)): the project settings file's `shadowTiers` whose paths the squash
touches run in a clean checkout of it, one merge at a time, logged with `scope: "shadow"` and the bead id. Their
result is measurement only: it never blocks, delays, parks or reopens anything. Off unless `shadowTiers` is set.
Details and the week's report: [docs/testing.md](../testing.md) "Shadow runs after merge".

#### Time limits per command (bw-nfrt)

Verify and the merge queue's re-check, the batch path included, give each command its own time limit
([verifyWorkspace.ts](../../src/dispatch/verifyWorkspace.ts) `commandLimit`), the first of:

1. `gateTimeouts[<the exact command>]`;
2. `gateTimeouts.kit` or `gateTimeouts.integration`, which cover every command of that tier (the whole-tier npm
   scripts, their shards, and `run-selected.js <tier>`, whose file list changes from bead to bead);
3. the tier's built-in limit: kit 30 minutes, integration (and host) 20 (bw-uwqd);
4. 10 minutes.

`gateTimeouts` is a settings key in minutes, read from all three layers like `gateCommands`, and edited on the
[Gates page](gates.md#editing-gates). A command over its limit
has its whole process tree killed, and its output ends with the limit it hit and where that came from
(`time limit reached (10 min, the default limit): command timed out after 600000 ms and was killed`). Verify doubles
whichever limit applies when another test run holds a slot beside the command (bw-sxng, [docs/testing.md](../testing.md)
"Two runs at once"); the line then gives the total and says it was doubled.

The user sets this repo's own limits on the Gates page. The kit and integration suites run as three shards each
(bw-rhme), so a single command stays well short of its tier's limit.

#### Merge queue: path-conditional gate commands (bw-zgdn)

The project settings file's `gatePaths` maps a gate command to path prefixes; the queue's rerun
([verify.ts](../../src/dispatch/verify.ts) `checkRerun`) runs such a command only when the bead's diff touches one of
them, and names every skipped command in the check's detail. A command with no entry always runs, so an empty
`gatePaths` (the default) is today's behavior. The merge-batch path
(`MergeBatch`, bw-vvke) filters per attempt by the union of its beads' changed paths. Details: [docs/testing.md](../testing.md) "Path-conditional gate commands".

**Test selection at handoff (bw-qhkb.5), replacing "the first verify at handoff does not filter".** Verify at handoff and the
queue's re-check share `checkRerun`, which runs the gate commands (compile and the unit tier) and then only the host, git-bd,
kit and tooling tests `scripts/select-tests.js` says the change reaches (`VerifyWorkspace.selectTests`,
[testSelection.ts](../../src/dispatch/testSelection.ts)). A change the selector cannot place, or a selector that fails, runs
the gate commands alone (bw-vrcp): the check says integration tests were not run and why, and a broken integration test is then
caught only by the full pass on `main` after landing (revert per `onPostMergeFailure`) and by CI. The
rerun check's detail names what ran and what was skipped and why, which the user approving at Merge reads. Details and tests:
[docs/testing.md](../testing.md) "A handoff runs unit tests plus the integration tests its change reaches".

#### Merge queue: skipping a rerun on an identical tree (bw-unfy.1)

The project settings file's `queueRerun` is `whenChanged` (the default; a missing or invalid value reads as it) or
`always`. When verify's rerun passes it records the tree it passed on as `verifiedTree` in the bead's `verify`
metadata ([verify.ts](../../src/dispatch/verify.ts) `VerifyResult`, from `VerifyWorkspace.rebasedTree`). Under
`whenChanged` the queue's re-check rebases as before, and when the rebased tree is exactly that tree it does not run the
gate commands: the `rerun` check passes as `skipped` with its reason, a `state` event (`cause: rerun-skipped`) carries the
reason, and `test-results/runs.jsonl` gets a zero-count `source: "queue"` line with `rerunSkipped` set to it. A different
tree (main moved), no recorded tree (an older bead), or `always` reruns as before. A rerun that was overridden at Merge,
skipped, or selected no command records no `verifiedTree`.

#### `githubCi` (bw-skty)

The project settings file's `githubCi: true` (absent by default; local layer only) makes Merge queue a bead only when GitHub CI
on the bead branch's tip is green. Only `true` turns it on. See [gates.md](gates.md#where-each-check-runs-the-users-computer-or-github-ci-bw-skty).

#### Merge queue: `requireChecks` (bw-vbsy.11)

The project settings file's `requireChecks: true` (absent by default; local layer only) makes the queue land behind GitHub's
checks: it pushes the squash to a staging branch, waits for the checks on that commit (`checksTimeoutMinutes`, default 30),
and pushes `main` only on a pass. A failed check leaves `main` alone and sends the bead to Needs You naming the check; a
timeout or an unreadable GitHub returns it to Ready to merge. Design and the failure table: [main-authority.md 4.3.1](main-authority.md#431-landing-behind-githubs-checks-requirechecks-bw-vbsy11).

#### Merge queue: `queueRerun: never` (bw-unfy.2)

`queueRerun` may also be `never`: the queue lands a bead with no gate command run, but only when all three hold
(`neverRerunFallback`, [intervalChecks.ts](../../src/dispatch/intervalChecks.ts)): (a) every gate command is also one of
the project's `intervalCommands`; (b) the project file names `onPostMergeFailure` itself (`onPostMergeFailureSet`); (c) main's
last interval run was green (`intervalGreen`: the interval state's `lastRunSha` is its `lastGreenSha`; a red, still-running
or missing run reads as not green). Why (c): a permanently red interval run cannot tell a new break from an old one, and with
`onPostMergeFailure: revert` it would revert the wrong thing. If any fails, `never` acts as `whenChanged` and the `rerun`
check's detail (so the bead's timeline) is prefixed `queueRerun "never" acts as "whenChanged": <which condition>`.
`verifiedTree` is the rebased tree, recorded when the rebase finishes, not when tests run; so under `never` the workspace is
told `declareUntested`, `checkLanded` answers `{ ok: true, untested }` instead of vouching for the tree, and the queue records a
`verify-landed` step ending `landed untested; covered by interval checks`. Gap: the batch path (`MergeBatch`) still runs the
gate commands for a group of two or more; `never` only skips them for a bead that lands alone.

#### Merge queue: parking (bw-eptd.9)

A re-check (step 1) that fails on nothing but the `rerun` check, with no rebase conflict alongside it, is not
necessarily this bead's own regression: `main` itself may already be failing the same tests, in which case the
fix is someone else's and belongs on `main`, not in this session (the RCA behind this: 17 post-rebase
test-failure episodes 2026-10-12..10-19, several answered "try again, we just merged the fix", bw-eptd epic).
`MergeQueue.tryPark` ([mergeQueue.ts](../../src/dispatch/mergeQueue.ts)) decides this before falling through to
Stuck:

1. The re-check's failed checks must be exactly one, and it must be `rerun` — any other failure (handoff,
   acceptance, rebase, test-integrity), alone or alongside a rerun failure, goes straight to Stuck exactly as
   before parking existed.
2. That `rerun` check must name actual failing test names (`CheckResult.failingTests`, read back from the
   shared test-run log each configured command's own reporter appends to, `scripts/test-log.js`, bw-auda.5) —
   absent or empty is "no signal", never "nothing failing", so it goes to Stuck too.
3. `git.mainSha()` (the integration ref's tip, a local read, same base every other read in this file uses) and
   `mainBaseline.failingTestsOnMain(sha)` — `main`'s own baseline at that sha, computed on demand (a clean
   checkout of `sha`, the same configured commands rerun in it, `computeMainBaseline` in
   [verifyWorkspace.ts](../../src/dispatch/verifyWorkspace.ts)) and cached in Beadweaver's extension global
   storage (`fileMainBaselineStore`, [mainBaseline.ts](../../src/dispatch/mainBaseline.ts)) keyed by that sha,
   so a later park decision for the same `main` sha needs no repeat run.
4. `parkable` (mainBaseline.ts): every one of the re-check's own failing test names must also be in that
   baseline. If so, `dispatch-merging` is swapped for `dispatch-parked`, `parked_on` is stamped with the sha,
   and a `state` event (`to: 'parked'`) is recorded — no session is messaged, no user is asked, and `main` is
   untouched. Any failing test the baseline does not carry falls through to Stuck unchanged: that failure is
   this bead's own to answer for.

Both `git.mainSha` and `mainBaseline` are optional `MergeQueueDeps`; absent either, `tryPark` always returns
undefined and every re-check failure reaches Stuck exactly as it did before this existed.

**Coming back.** A `dispatch-parked` bead holds no session slot and is never offered to a user (Needs You
excludes it, same as Queued/Running/Verifying/Merging). The reconciler's own rule
([Reconcile](#reconcile-lite-bw-rzuv1)) reads the integration ref's current sha once per pass (local, no network), but only when at least
one `dispatch-parked` bead is present (never on an empty tick), and compares it against each one's own
`parked_on`: unchanged skips; moved on swaps `dispatch-parked` back for `dispatch-merging` (add before remove,
so the bead is never outside a held state) so the queue's own `one()` decides afresh next pass, rather than this
rule guessing whether the parked tests now pass. The ref is the queue's own record of what has landed, so there is no fresher
source to re-validate against.

#### Interval checks: the suites no merge runs (bw-ebra)

The queue's re-check runs only the project's gate commands (`gateCommands`, in this repo `npm run compile` and
`npm test`). Suites too slow to add to every merge (in this repo the tooling tests and the real git/bd tests)
used to run only when a session chose to, so a bead that changed behaviour could merge and leave them red
for days. bw-ebra found 15 such failures. Interval checks run those suites on their own schedule,
decoupled from the merge lifecycle ([intervalChecks.ts](../../src/dispatch/intervalChecks.ts), wired in
`extension.ts`):

- **When.** A one-minute tick; `main` is looked at (`git.mainSha()`, the integration ref, a local read) at most once per
  `intervalMinutes` (default 30). If `main` has not moved since the last run, nothing runs. If it has, the
  commands run once against its tip, so every merge since the last run is checked as one batch. A run in
  flight is never doubled, and a run's tip is recorded before it starts, so a crash mid-run is not retried
  every tick.
- **Where.** A clean, detached checkout of that tip (`runInCleanCheckout`, the same mechanism as
  [main's baseline](#merge-queue-parking-bw-eptd9)), never the user's own checkout. Run log lines are
  tagged `source: interval`. Quarantined failures do not count, because each runner settles them itself
  ([testing.md](../testing.md#quarantine-list-bw-hgax)).
- **What it files.** One bead per failing test, or `command failed: <command>` when a command exits non-zero
  without naming a test. The bead records `red_main_test`, `red_main_commit`, and `red_main_since`: the last
  green tip, where a bisect starts. An open bead with that `red_main_test` is updated, not duplicated. This is
  the same key `scripts/dispatch/check-main-health.js` (bw-auda.4) uses, so a failure either one finds is
  filed once. A closed bead is not reused, because failing again is a new regression.
- **Closing it when it passes (bw-xbqv).** The bead also records `red_main_tier`, the validation that filed it.
  Every finished run of that validation (`closeFixedRedMain`, [intervalChecks.ts](../../src/dispatch/intervalChecks.ts))
  closes each open bead of its tier whose test is not among the run's failures, the reason naming the tier, source
  and commit. A run where a command failed without naming a test closes nothing. Other runs on main and merges close
  beads too, with or without a tier (bw-ghwn, [checks.md "The main row"](checks.md#the-main-row-bw-dtux)).
- **Who broke it (bw-zwmx.1).** When a red bead has `red_main_since`, [culprit.ts](../../src/dispatch/culprit.ts)
  binary-searches the first-parent commits in `(red_main_since, red_main_commit]`, running the same
  `intervalCommands` in a clean checkout at each step; a step is bad iff the test's title is in
  `failureTitles`. Results are cached per commit, so several failing titles cost one run per commit. The culprit
  commit is recorded as `culprit_commit`, and `culprit_bead` when a bead's `merged_commit` is that commit. No
  range: no bisect. A commit no bead landed: `culprit_commit` only. No reruns and no confidence threshold, since
  gate correctness is the gate author's job
  ([decision](../decisions.md#a-red-post-merge-gates-response-is-a-per-project-setting-revert-default-or-fix-forward-2026-10-30-bw-zwmx)).
- **Fix forward (bw-zwmx.2).** `onPostMergeFailure` is `'revert'` (the default) or `'fixForward'`. Under
  `fixForward`, once a red bead has a `culprit_bead`, [`fixForwardRedMain`](../../src/dispatch/intervalChecks.ts)
  makes that red-main bead the fix bead: a non-blocking `caused-by` relation to `culprit_bead` and the bisect
  result (range, culprit commit, culprit bead) appended to its notes, ready to dispatch. Nothing is created and
  nothing is reverted. A bead already related to its culprit is skipped. No `culprit_bead` (no range, or a commit
  no bead landed) means nothing to relate. Under `revert` this does nothing; the revert path is the next entry.
- **Revert (bw-zwmx.3).** Under `revert` (the default), once a red bead has a `culprit_bead`,
  [`revertCulprits`](../../src/dispatch/autoRevert.ts) makes one revert bead per culprit commit (`reverts_commit`),
  `related` to the culprit and to the red-main bead, and records `revert_bead` on the red-main bead, which is what
  makes a second pass do nothing. Its branch `bead/<id>` and worktree `.beads/worktrees/<id>` are cut from a fresh
  origin/main and hold `git revert --no-edit <culprit commit>`
  ([`gitRevertGit`](../../src/dispatch/mergeGit.ts)). It carries a system-written `done` handoff (no session wrote
  it; it cites the failing test and the bisect result, and its one criterion's evidence is the revert commit), and
  gets `dispatch-merging` last, after branch, worktree and handoff are stamped, so the queue takes it like any bead
  with no approval step. `verify`'s `checkBead` needs nothing special for it: it reads only the bead's metadata and
  acceptance criteria. A revert that does not apply (checked first in a throwaway checkout) gets no bead and no
  branch; the red-main bead goes to Needs you (`dispatch-waiting`, `conflict`, `failure_reason` "revert does not
  apply cleanly: ..."). A revert that fails the queue's gate takes the queue's normal Needs-you path. A
  `culprit_commit` no bead landed is never reverted automatically.
- **Configured where.** `intervalCommands`, `intervalMinutes` and `onPostMergeFailure` live in the project's own
  settings file (`~/.beadweaver/projects/<name>.json`, [projectSettings.ts](../../src/settings/projectSettings.ts)).
  They are never migrated from a repo's `.vscode/settings.json`, so a branch cannot schedule commands on the
  machine or choose how main is repaired. A missing or invalid `onPostMergeFailure` reads as `revert`.
  `intervalCommands` empty, the default, is off. Extension code runs in every workspace it opens, so nothing is assumed about a
  consumer repo's scripts.
- **This repo's configuration (bw-kfsb).** `intervalMinutes` 30 (the default, so not written) and
  `intervalCommands`: `npm run test:scripts`, `npm run test:integration`, `npm run check:package-activation`. The
  first two are the suites no merge runs; the integration tier is the only one that tests `mergeGit.ts` and
  `beadWorkspaces.ts` against real git, and it went red unnoticed twice (bw-qkus: 12 failures; bw-ftbk shipped broken).
  `check:package-activation` is in because it is the only check of the installed VSIX and nothing else runs it
  automatically; two shipped bugs were of that class (bw-jeuj, bw-etns). The kit and e2e tiers stay out until they are
  green (bw-ebra recorded kit 26/53 and e2e 19/53 red): switching a red tier on files a red-main bead per failure with
  no culprit, since the first run has no last-green tip to bisect from. The integration tier was greened first
  (12 failures, all fixed here; the existing bw-band quarantine entry stays); a tier that is red on `main` must be
  greened or quarantined before it is added.

**Why not the queue, and why not a nightly run.** Adding these suites to every merge costs ~3.5-8.5 min per
bead on a serial queue. The test-placement memo (docs/drafts/test-placement/decision.md, option B1) rejected
that for latency. A nightly run (bw-kfsb's original design) finds a break up to a day late. An OS-scheduled
task was already rejected because nobody else can see it ([testing.md](../testing.md#detecting-a-red-main-bw-auda4)).
An interval queue inside Beadweaver catches a break within about `intervalMinutes` of the merge that caused it,
costs nothing while `main` is idle, and is visible as beads in the cockpit (the user's call, 2026-10-26).

## Event log (bw-vayz.1)

What the cockpit does to a bead is stamped as **bead comments**, one event per comment, so a report
(epic bw-vayz) can count user touches, stuck events and attempts per landed bead. Comments rather
than metadata because they are append-only (no lost update between two writers) and metadata is
overwritten per verify and stripped at close (bw-wcph).

- **Prefix:** `bw-event ` (with the trailing space), then single-line JSON. A comment without the prefix,
  with unparseable JSON, a `v` other than 1, or an unknown `kind` is not an event and readers skip it.
- **Version:** `v: 1`. Every field below is always present; an additive change keeps `v`, anything else bumps it.
- **Common fields:** `v` (number), `at` (ISO-8601 UTC instant the event was recorded), `kind`.
- **Kinds:**
  - `verb`: `name` (the user verb, e.g. `merge`, `relaunch`), `prompted` (boolean: the bead was in Needs You when it was used).
  - `reconcile`: `rule` (a `ReconcileKind` from reconcile.ts: the repair the reconciler applied).
  - `verify`: `attempt` (number, 1-based), `passed` (boolean), `failed` (names of the failed checks, empty when passed), `reason?` (bw-vwgq.2: the failed check's own reason text, capped at `REASON_MAX_LENGTH` (events.ts); absent when `passed`).
  - `sling`: no further fields; the launcher started a session for the bead (also when the sling only queued it behind the cap).
  - `state`: `to`, one of `queued`, `running`, `verifying`, `needs-merge`, `failed`, `needs-input`, `merged`, `parked` (bw-aftb.2: `queued`/`running` are written by the launcher at sling and at queue start, `verifying` where verify enters it); `source?`, who claims the change -- `observed` (Beadweaver set the label), `reported` (the session's handoff moved it), `human` (a cockpit verb) or `reconciler` (a repair rule) -- and `cause?`, what triggered it (`sling`, `queue-start`, `handoff`, `session-end`, `recheck`, `verify-attempt-N`). A state event with no valid `source` (every one written before bw-aftb.2, and producers not yet converted: the merge queue, the merge watcher, the session-end handler) parses as `source: 'unknown'`, never `observed`. (bw-eptd.9: the `main` sha is `parked_on` metadata, not here); `reason?` (bw-vwgq.2, `to: 'failed'` only) why, capped the same way -- the full text, if longer, is `failure_reason` metadata, never truncated there.
  - `conflict` (bw-vzhd.12): `files` (the paths a rebase conflict was found in while landing, before it goes to the bead's own session; see [Integration failures go to the bead's session](#integration-failures-go-to-the-beads-session-bw-eptd8)).
  - `conflict-resolved` (bw-hvjk): `files` (the conflicting paths bw-hvjk's resolver resolved before the bead landed). Read only since bw-eptd.8, which removed the resolver; nothing writes it.
  - `session` (bw-sheg): a session's lifecycle, for active-versus-parked time. `edge`, one of `started`, `resumed`
    (a later session on a bead whose earlier one ended), `went-quiet` (no transcript output for longer than the
    `beadweaver.lite.stallMinutes` threshold), `active-again`, `ended`; `source`, `dispatcher` or `manual`.
    `since?` (`went-quiet`, `active-again`): when the quiet began (the last output) or the output that ended it --
    the event is written when the change is noticed, up to a minute later. `went-quiet` also carries why the
    session might be parked: `blockers` (open `blocks` dependencies), `waits` (`needs-input`, `needs-merge`,
    `failed` from the bead's labels, `ask` for an ask pending in Needs You; `needs-input` also when the live session
    has sat idle at its prompt for the whole grace, `session-stopped` in Needs You, so a question or "still blocked"
    report in prose counts as a user wait, bw-tmyy) and `throttled` (`{window: five-hour |
    seven-day, resetsAt}` per used-up plan rate-limit window, from the capacity reading, bw-hjrn.1); all three empty
    reads as deprioritized/idle. `outcome?` (`ended`, manual only): `submitted` or `released`.
  - `decision-pick` (bw-beyk): `option` (the label the user clicked on the decision screen), `recommended`
    (boolean: it was the decision's recommended option). Written by `DispatchActions.pickDecision` once the choice
    reached the session, never for a refused or unsent click.
  - `decision-discuss` (bw-beyk): no further fields; Discuss… reached the session.
  - `decision-detail` (bw-beyk): no further fields; the user opened the decision's collapsed technical detail.
  - `validation` (bw-tfwx.3, [validation-loop.md](validation-loop.md)): `edge` (`requested` | `result`), `validation`
    (its name), `commit?`; `requested` also carries the agent's `reason?` (bounded to `REASON_MAX_LENGTH`); `result` carries
    `state` (`passed` | `failed` | `stopped` | `refused`), `reused?: true` when a kept result answered, `failing?` (test
    names), `logPath?` and, for a refusal, `detail?`. Written by `requestValidation` (`bw validate`); local.
- **Who writes system events (bw-vayz.3):** `sling` by `Launcher` (launcher.ts); `reconcile` by `Reconciler` once a repair
  has been applied, never for a proposal that was only evaluated, skipped or failed; `verify` by `verifyFinishedSession`
  (verifyWorkspace.ts), one per attempt (`attempt` = retries spent + 1), `failed` = names of the checks that failed,
  `reason` = the failed check's own `VerifyResult.reason` when the attempt failed, absent when it passed;
  `state` to `needs-merge` / `needs-input` right after the verify event, to `failed` by the session-end handler in
  extension.ts only when the failure is not sent back for a retry (so fail, fail, pass is three verify events and one
  state event), to `failed` also when the merge queue marks a bead stuck -- `MergeQueue.stuck()` passes it the same
  reason it stamps on `failure_reason` metadata (bw-vwgq.2), including for a land failure after verify had already
  passed, where the preceding verify event carries none -- and to `merged` by `MergeQueue` when it lands a
  bead and by the merge watcher when it closes one whose branch reached `main` -- once per bead: the watcher leaves a
  queue-landed bead (`merged_commit` on main) alone while the queue runs a pass and re-reads it before closing, since
  the queue's own `merged_commit` write triggers a watcher pass mid-landing (bw-qyfp); to `parked` by `MergeQueue.park`
  (bw-eptd.9), instead of `failed`, when the re-check's only failing test names are also failing on `main`
  itself ([Merge queue: parking](#merge-queue-parking-bw-eptd9)); `conflict` by `MergeQueue`, as soon as a
  rebase of the bead's own worktree against main conflicts, before the conflict is sent to the bead's session or the
  bead waits on the user (bw-eptd.8); `conflict-resolved` is no longer written (bw-eptd.8 removed the resolver that
  wrote it) and is read only from older logs. `session` with `source: dispatcher` by `SessionEventTracker`
  (src/dispatch/sessionEvents.ts), fed each `DispatchStore` refresh and a one-minute tick: a dispatched session
  is one whose open bead is live and `dispatch-running`/`dispatch-retrying`, `started` when it first appears,
  `ended` when it leaves that set; it tracks only while VS Code is open, so a session that outlives the window
  has no `ended`. `session` with `source: manual` by the kit (kit/hooks/lib/session-events.js): `started` by
  `bd-claim.js`, `ended` by `bd-submit.js` (`outcome: submitted`) and `bd-session-release.js` (`released`); a
  failed write warns and never fails the script.
  **A `reason` survives metadata being overwritten (bw-vwgq.2):** `failure_reason` and `verify` metadata are each a
  single key, so a later attempt (even a passing one) overwrites the record of an earlier failure; the append-only
  event log is where that earlier failure's reason is still readable afterward.
- **Writer:** `EventLog.record(id, event)` in src/dispatch/events.ts, built once in src/extension.ts. It never
  rejects or throws: a failed comment write is logged to the Beadweaver output channel and the action it
  records proceeds unchanged. Call sites await it (or `void` it) and need no try/catch.
  **Written in the background (bw-vzhd.14):** the extension's EventLog stamps an event's `at` when it is recorded and
  returns at once; the comment writes run one after another in recorded order, and `deactivate` flushes them. Why:
  each is a bd write (~0.5-1 s, several seconds under load), a launch or merge records a dozen, and awaited they
  were most of a launch's time (a 3-bead shot 3 dry run: ~11 s of a ~33 s launch). Events are display only, so nothing
  waits on one being stored; an event can show up in the timeline a few seconds after the action it records.
- **Where an event is stored (bw-kszn,
  [decision](../decisions.md#high-frequency-bw-events-live-in-a-local-per-bead-file-not-in-the-dolt-store-2026-11-17-bw-kszn)).**
  A Dolt comment is a Dolt commit, and events were 22,455 of the store's 53,597 commits in 35 days, so only the
  durable outcomes stay comments. The rule is `isLocalEvent` (`src/backend/localEvents.ts`); every other event is
  appended to `<beads dir>/bw-events/<id>.jsonl` (the beads directory a worktree's `redirect` points at; git-ignored,
  never synced), one `bw-event ...` line each. The kit's phase and session writers
  (`kit/hooks/lib/local-events.js`) and the extension's `BdBackend.addComment` both write it.

  | Kind | Store | Reader that justifies it |
  |---|---|---|
  | `verify`, `conflict`, `conflict-resolved`, `state` to `needs-merge` / `needs-input` / `failed` / `merged` / `parked` | **Dolt comment** | the failure reason that outlives overwritten metadata (above); `conflict-classes.js` (`b.comments` `conflict`, `state merged`, scripts/metrics/conflict-classes.js:70,88); the merge queue controller's read over recent beads (src/dispatch/mergeQueueController.ts:123) |
  | `step`, `phase`, `state` to `queued` / `running` / `verifying` | **local** | the progress timeline and `currentPhase` (src/views/beadPanelModel.ts:119, src/dispatch/store.ts:297), display only on the machine that ran the bead |
  | `session` | **local** | active-versus-parked time (scripts/metrics/harness-baseline.js:67 `eventsOf`; scripts/metrics/flow.js `sessionsOf`) |
  | `sling`, `dependency-repair` | **local** | scripts/metrics/host.js:73 `launchStarts`; the timeline |
  | `validation` | **local** | the request and result of an agent's `bw validate` (bw-tfwx.3); the durable result is the validation-results store |
  | `verb`, `decision-pick`, `decision-detail`, `decision-discuss`, `reconcile` | **local** | human-touch counts in scripts/metrics/harness-baseline.js:67 and reconcile counts in scripts/metrics/report.js:122 `analyse` |

  `BdBackend.comments(id)` returns the store's comments and then the local events, so every reader of
  `eventsFromComments` (the store, the bead panel, the merge queue controller) is unchanged, and
  `eventsFromComments` orders by `at` because the two runs interleave. The metrics scripts read a beads export,
  which has only the Dolt comments, so they append the local lines (`scripts/metrics/local-events.js`).
  Measured effect: of a launch-plus-merge burst of 39 events, 3 reach Dolt (src/test/suite/backend/localEvents.test.ts).
  The events the store did not hold before this change stay readable only in the Dolt comments they already are.
  **Migrating the old ones (bw-mmfm).** `node scripts/migrate-local-events.js [--dry-run]` (needs `npm run compile:tests`;
  logic in `src/backend/migrateLocalEvents.ts`) copies every comment `isLocalEvent` accepts into the bead's file, ordered by
  `at`, adding only lines the file does not already hold (a rerun adds nothing), reads the file back, and only then deletes
  exactly those comments from the store with `bd sql DELETE` (bd has no comment delete). Shared kinds and human comments
  are never touched, so `comments(id)` returns the same events before and after. `--dry-run` prints per-bead counts and
  writes nothing. Run it with the cockpit closed, after `bd backup sync` and a restore check (`dolt backup restore` into a
  scratch folder, `dolt fsck`, equal comment counts).
  **Measured (2026-11-17, live store):** 27,911 events across 880 beads moved; comments 31,908 to 3,998 (3,867 shared-kind
  `bw-event`s remain). `.beads/dolt` was 2,629 MB before and 2,643 MB after `CALL DOLT_GC()`: **no shrink**, because the
  deleted comments are still referenced by earlier Dolt commits, which GC keeps. Reclaiming the space needs the history
  itself shrunk (flatten or truncate old commits), a separate piece of work.
  **Trial: a history-filtered copy (bw-dqvz).** `node scripts/filter-bead-store.js` (needs `npm run compile:tests`; test
  `scripts/filter-bead-store.test.js`) builds a filtered copy of a COPY of the store: `--dry-run --source <copy>` reports
  commits and comments to remove, per kind, and writes nothing; `--source <copy> --out <dir>` builds it; `--verify --source
  <copy> --out <dir>` checks it. It refuses the live `.beads/dolt` and any directory beside a server file, never pushes,
  and proves the source copy unchanged by a fingerprint. Method: `dolt filter-branch` with `DELETE FROM comments WHERE
  <localEventSqlCondition>` (the SQL twin of `isLocalEvent`, `src/backend/localEvents.ts`), then the commits it left empty
  (27,704) are dropped by replaying the rest with `DOLT_RESET`/`DOLT_COMMIT`, keeping each commit's date, author and
  message. `dolt rebase --empty=drop` was rejected: it resets committer dates to the replay time. The merge commit is
  replayed with `DOLT_MERGE --no-commit` and its content checked against the filtered merge.
  **Measured (2026-11-17, a copy of the live store):** commits 69,280 to 41,576 (27,704 emptied and dropped); filter 23,130 s
  (6.4 h), replay 389 s; `dolt fsck` 74 to 76 s, "No problems found". Size **did not shrink**: copy 2,593 MB before and
  2,573 MB after `dolt gc --full` (`.dolt/noms` 1,561 to 1,540 MB), and `dolt clone` of the result stays 1,540 MB. fsck still
  counts 56,480 unreachable commit objects that neither GC nor a clone removed. 1,033 MB of the 2,593 MB is
  `.dolt/git-remote-cache`, which no history filter touches. So the comments were not the bulk of the store: the trial
  halves nothing, and by itself would not bring the pre-push check under its timeout (the live store's check timed out; the
  copy's `dolt fsck` took 76 s, but the push's own timeout was not reproduced here). Verified against the source copy: every
  non-comments table has equal row counts and table hashes, the remaining comments equal the source's non-migrated rows,
  zero migrated-kind comments at HEAD and at three sampled past commits, fsck clean.
  **A later switch-over would need:** every commit id changes from the first commit that held a migrated comment (earlier
  ones keep their ids); the GitHub `refs/dolt/data` backup has to be overwritten by the user, and every other clone
  re-cloned; anything that stores a Dolt commit id (bead `merged_commit`-style metadata that records a Dolt hash, saved
  backups, `dolt_log` references) needs checking; the live store gained 96 migrated-kind comments after bw-mmfm, which
  must be migrated to event files again before the filter, and the store runs on a copy taken while no session writes.
  `events` rows are metadata history and stay.
- **Reader:** `eventsFromComments(await backend.comments(id))`; `parseEvent` / `formatEvent` are the only codec.
  Backend: `IssueBackend.addComment` (`bd comments add <id> -f - --json`, text on stdin) and `comments`
  (`bd comments <id> --json`).

## Hooks and the existing claim conventions

The bead-workflow kit (`kit/` in this repo, installed per repo into `.claude/kit/` by `scripts/kit/install.js`; formerly the author's global `~/.claude/hooks/`, bw-rcxh) stamps and enforces its own
state: status `in_progress` plus `metadata.claude_session_id` on claim, `git_workspaces` /
`git_branch` for the bead's worktree, a stop guard, a merged-before-close guard, and automatic
worktree cleanup. They serve other repos too. The claim script stamps `dispatch-running` and `dispatch_session`, and release and
abandon undo their own stamp ([Manual claims join the lifecycle](#manual-claims-join-the-lifecycle-bw-eptd6)), when the
repo's kit config sets `dispatchHumanLabel`; **the kit's claim script stamps it, not the extension**.

- Dispatch behaviour is implemented as **project-local** hooks and scripts in this repo, wired
  through the project `.claude/settings.json`.
- Kit hooks and Beadweaver's dispatch hooks are both project hooks in `.claude/settings.json`; they add
  to each other. Known interaction: the kit's stop guard blocks a session that still owns an open bead, which
  a `human`-mode session at needs-merge does. Planned answer: the session hands off with
  `bd-session-release.js`, which releases ownership and records done / remaining /
  verification. The kit's close guard (merged before close) agrees with v2.
- Any further conflict gets a narrow opt-out in the kit hook keyed on `.claude/kit/config.json`, as its
  own bead.
- **The extension reads bead data only** — labels and metadata — and never assumes which hooks
  wrote them. The existing Agent badge (`claude_session_id`, see
  [architecture.md](architecture.md)) is the one place it reads a kit-hook key today.


### Revert… and its metadata (bw-jktu)

The Revert… verb (merged bead, user reason) reuses bw-zwmx.3's revert bead (`reverts_commit`, branch from origin/main, system handoff naming the reason, `dispatch-merging`). On the reverted bead it writes `revert_bead` (the revert), `revert_reason` (the user's text, also in `failure_reason` and notes), a `blocks` edge on the revert bead, clears `dispatch-*`, `merged_commit`, `handoff_at`, `verify`, and reopens it. `reverted_by` is written when the revert merges (R12b). A revert that does not apply creates no bead or branch and changes nothing.

## Settings: user, project, local (bw-mjzh.9)

The layers are named as Claude Code names its own, user, project and local, in the same order of precedence (bw-egej.4). Design: [main-authority.md §4.11](main-authority.md#411-settings-user-project-local). Code: `src/settings/settingsLayers.ts` over `projectSettings.ts`; the extension and `bw` read through it.

| layer | file | reaches |
|---|---|---|
| **local** | `~/.beadweaver/projects/<name>-<code>/settings.json` | this user, this project, this machine |
| **project** | `.beadweaver/settings.json`, committed | everyone who clones the repo |
| **user** | `~/.beadweaver/settings.json` | every project on this machine |

**The local file's folder (bw-egej.5).** `<name>` is the main checkout's folder name and `<code>` the first six hex digits of a
SHA-1 of its full path (lower-cased on Windows and macOS, forward slashes), so two clones in folders of the same name keep
separate settings. One function names it, `kit/hooks/lib/project-key.js` (node builtins, no git process; a linked worktree's
`gitdir:` file leads back to the main checkout), and every reader and writer goes through it: `projectName` and
`projectSettingsPath` in `src/settings/projectSettings.ts`, the kit's target-branch resolver, and `scripts/test-slot.js`.
The folder also holds `location.json` (the main checkout it was made for), written when the extension starts.

- **One-time move.** The first time a checkout is opened and has no `settings.json`, an existing `projects/<name>.json` is
  *renamed* into its folder (`src/settings/projectFolder.ts`). Where several clones share a folder name, the first one opened takes
  it and the others start empty; that is the point of the split.
- **Adopting after a move.** A checkout with no settings is offered a same-named project folder whose recorded location is no
  longer a checkout (`findAdoptableProjects`); on the user's yes (`adoptProject`) the folder is renamed to the new key. A folder
  whose checkout still exists is another clone's and is never offered, and neither is one with no recorded location.
- **Stray files.** `projects/bw-gfmd.json`, `bw-smgt.2.json`, `bw-vkbn.json` and the like were written when a bead worktree's
  own folder name was taken as the project. No checkout has such a name, so nothing moves or adopts them; they stay where they
  are, unused, and can be deleted by hand.

- **Per field, in the order local, project, user, built-in default.** A field present but invalid in a layer (wrong type, unknown enum value) is logged and falls back to the *next* layer, not the default. A missing or unparseable file is no layer. Keep local files to the keys you mean to override: a key written at its default (the one-time migration from `.vscode/settings.json` writes every key) still wins over the project and user layers.
- **The project layer is the landed tree.** It is `git show refs/beadweaver/<main>:.beadweaver/settings.json` (one local git call, no fetch), never a working tree or a bead branch. A bead that edits the file is verified and landed under its base's settings; the next bead sees the new values once the queue has moved the ref. No ref, or no file at it: no project layer.
- **Not project-settable: `allowedCommands`, `intervalCommands`, `shadowTiers`, `validations`, `queueRerun`, `testSlotLimit`, `testPriority`, and `sessionCap`** (the session cap is VS Code's `beadweaver.lite.maxSessions`, user scope). They constrain what a session may run or what the host runs unattended, so a landed change would widen the next session with only the merge as review. A project file that sets one has it ignored, with a logged line naming the key (R12); local and user still set them. (`validations`, `queueRerun`, `testSlotLimit` and `testPriority` are not named in the design table; they are classed with the host-unattended and capacity keys.)
- **Takes all three layers:** `landStrategy` (default `squash`), `catchUpMinutes` (default 5, `0` off; an explicit `beadweaver.git.catchUpMinutes` in VS Code Settings still wins), `mergePath`, `onPostMergeFailure`, `idPrefix`, `gateCommands`, `gatePaths`, `gateTimeouts`, `intervalMinutes`, `quietWindows`.
- **Committed gate commands always run (bw-fwqv):** a local `gateCommands` list adds to the project file's and cannot drop from it ([main-authority.md 4.11](main-authority.md)).
- `bw settings show` prints every field, its value and the layer it came from (`local`, `project`, `user` or `default`), then a `warning:` line for each ignored or fallen-back value.

## Target branch (bw-rjqy)

Beads land on the repo's *default branch* unless the user records another: a feature branch a team is integrating on, say.
One setting, one resolver, every caller follows it.

- **The setting** is `targetBranch` (a branch name, e.g. `gholt/report-generator`) in the **local** layer only:
  `~/.beadweaver/projects/<name>-<code>/settings.json`, where `mode` and `storeLocation` live, so a Stealth repo's tree is never written
  to. It is not a project-layer or user key: a landed file could not redirect where the next bead lands, and the
  resolver reads the local file directly. `<name>-<code>` is the *main checkout's* key, also when asked from a bead
  worktree (`projectKey` in `kit/hooks/lib/project-key.js`: a walk up to the nearest `.git`, following a linked worktree's `gitdir:` file back to the
  main checkout, with no git process, so the decision screen's render path stays free of one). Absent, blank or unreadable means none recorded,
  and every behaviour is as before. `BEADWEAVER_HOME` moves the folder, as for the other settings.
- **Resolver order** (`kit/hooks/lib/main-branch.js`, still node builtins only, so the VSIX and the plugin carry it as
  before): 0. the recorded target, whether or not it exists; 1. the branch `origin/HEAD` names; 2. local `main`, then
  `master`; 3. none. Step 0 is read by `resolveMainBranch` and its async twin, so `src/dispatch/mainBranch.ts`, the kit's
  hooks (`bd-close-guard`, `bd-session-recover`, `bd-submit`, `git-workspace`), `scripts/dispatch/handoff.js`,
  `merge-gate.js` and `check-merged-commits.js` follow it with no change of their own. `defaultBranch` is the order
  without step 0; `recordedTargetBranch` is step 0 alone.
- **What follows.** A new bead branch is cut from the target (`startPoint`: the integration ref, else the local target,
  else `origin/<target>` when the user never checked it out); verify merges the target's integration ref into the bead
  branch; the handoff's commits-beyond check counts against the target (`comparableRef`, which falls back to
  `origin/<target>`); the queue squash-merges into the target and pushes it, never the default branch; Stealth opens its
  pull request with `--base <target>` ([stealth.md](stealth.md#landing-by-pull-request-bw-dfsv6)); the merge watcher,
  `bd-close-guard` and the merge gate treat reaching the target as merged, and `merge-gate.js` denies a Claude session's
  `git push` naming the target as it does one naming `main`.
- **Stealth landing (bw-perw).** A Stealth repo also records `landing` (`pullRequest` or `local`) in the same project file.
  `local` squashes onto the local target with bead ids stripped, pushes nothing, needs no `gh` or GitHub remote, and closes
  the bead with `merged_commit` = the squash; unset, a GitHub origin keeps pull-request landing and any other origin lands
  locally. A dirty main checkout, or a target checked out in another worktree, refuses and moves nothing
  ([stealth.md](stealth.md#landing-locally-bw-perw)).
- **A target that does not exist** (not a local branch, not `origin/<target>`) refuses the launch (`startPoint`) and the
  merge (`gitQueueGit`'s landed-ref read) with a message naming the branch (`targetBranchProblem`). It never falls
  back to the default branch: a typo must not land work somewhere unintended. The check is local git; origin is
  consulted through the remote-tracking ref, so a branch deleted on origin since the last fetch is found at the merge's own fetch.
- **The cockpit** names the target wherever it says where a bead lands, *only when a target is recorded*: the decision
  screen's `Lands on <target>` badge on a Ready to merge bead, the merge queue's `merged to <target>` report and close
  reason, the pull-request report, and the Open Diff failure message.
- **Why the integration ref follows the target.** `refs/beadweaver/<mainRef>` was already named for the branch it
  tracks (`landedRefName`), so a target gets its own ref (`refs/beadweaver/gholt/report-generator`) with no new
  mechanism, and switching targets never moves or reuses another branch's ref: what landed on the default branch stays
  on `refs/beadweaver/main`. The name keeps its slashes, which git allows in a ref path.
- **A bead in flight when the target changes.** *Not built:* the target is read each time it is needed, not recorded on
  the bead at launch. A bead cut from the old target is verified against, and lands on, the new one (it takes the new
  target by the merge commit verify already makes, a conflict going back to the session as for any moved base). Change
  the target between beads, not during one; recording `target_branch` on the bead at launch is the follow-up if that proves wrong.
- **Setting it** (`src/dispatch/targetBranch.ts`, `setTargetBranch`, the one writer). Two surfaces, both refusing a
  branch that exists neither locally nor on origin (or is not a valid branch name) *before* writing anything:
  1. *Onboarding.* The setup page (stealth.md, [Setup flow](stealth.md#setup-flow)) has a *Target branch* field under
     the Shared/Stealth choice, empty by default with the default branch as its placeholder, and above it a list of
     the repo's local branches (`localBranches`, the default branch first) that fills the field when one is picked; Save
     records it with the choice, and a refusal saves neither. The first-run walkthrough has an optional step after the mode step, *Choose
     the branch beads land on*, which runs the command below.
  2. *After onboarding.* The setup page, reopened with *Beadweaver: Choose Setup*, shows the recorded target; and
     *Beadweaver: Set Target Branch* (`beadweaver.setTargetBranch`) picks from the local and origin branches (`landingBranches`), with a
     *Default branch* entry that clears the setting. Editing the key in the file (*Open Project Settings*, which has the
     schema) still works and is not validated until a launch or merge refuses it.
  The page leaves a recorded target alone when its message carries no `targetBranch` field.
- **Out of scope:** a different target per bead or per epic.

## Validations: one declared table (bw-djaj)

A project declares what runs, and when, as one table in its project settings file
(`~/.beadweaver/projects/<name>.json`, `src/settings/projectSettings.ts`), key `validations`:
`{ name, commands, trigger, ...trigger fields }`. Pure logic in `src/dispatch/validations.ts`;
`extension.ts` wires one runner (a one-minute tick) for the scheduled triggers, the queue's gate and the
post-merge runs for the event triggers, and the **Beadweaver: Run Validation…** command for `manual`.
Moving a suite between "before merge" and "after merge", or adding a time for one to run, is an edit to
this table, not to `src/dispatch`.

**Triggers.** Names and fields are Gas City's order triggers
(docs.gascity.com/tutorials/07-orders.md, looked up 2026-10-31):

| `trigger` | field | fires |
|---|---|---|
| `cooldown` | `interval` (`"30m"`, `"2h"`, `"1d"`) | when the interval has elapsed since the last look **and main moved** since the last run |
| `cron` | `schedule` (five fields, local time) | at a matched minute; one missed occurrence is caught up once on the next tick; never backfilled for a validation that has never run |
| `condition` | `check` (a command) | each tick the check exits 0, at most once per main tip |
| `event` | `on`: `bead.merge-gate` or `bead.merged`, optional `paths` | `bead.merge-gate`: in the merge queue's re-verify (a blocking gate). `bead.merged`: after each landed merge whose changes touch `paths`, non-blocking |
| `manual` | none | only through Run Validation… |

`quietWindows` (`["22:00-06:00"]`, local time, may wrap midnight) is a project setting beside the table: a `cron` or
`condition` run never starts inside one. A cron occurrence that fell inside a window is caught up once after it ends
if the validation has run before.

**What a run does.** Scheduled and manual runs execute `commands` against main's tip in a clean checkout, never the
user's own, tagged in the run log with `source` `interval` (cooldown), `cron`, `condition` or `manual`. A red run files
or updates one `Red main: <test>` bead per failing test under the `red_main_test` key (`fileRedMain`, the key
`check-main-health.js` also uses), then bisects and responds per `onPostMergeFailure`, so bisect and revert apply unchanged.

**Aliases.** The three older keys keep working and are read as table entries; a project file written before this table
behaves as before, and a file with no table and no keys runs the gate only:

| key | table entry |
|---|---|
| `gateCommands` | `{ name: "gate", trigger: "event", on: "bead.merge-gate", commands }` |
| `intervalCommands` + `intervalMinutes` | `{ name: "interval", trigger: "cooldown", interval: "<n>m", commands }` |
| each `shadowTiers` entry | `{ name: <tier>, trigger: "event", on: "bead.merged", commands: [command], paths }` |

| `githubCi: true` (bw-tfwx.1) | `{ name: "githubCi", trigger: "manual", runsOn: "githubCi", commands: [] }`, any workflow |

An explicit entry of the same name replaces its alias. Precedence is the project file only; there is no per-bead override.

**Where it runs, and who may ask (bw-tfwx.1).** Two fields on any entry. `runsOn` is `"local"` (the default: this
computer, `commands` required) or `"githubCi"`: a GitHub CI workflow, `workflow` required and `job` optional, which
Beadweaver reads and never runs (`commands` not needed, trigger defaults to `manual`, and Run Validation refuses it).
`agentMayRequest: true` marks a validation an agent may ask Beadweaver to run; absent means it may not, and
`agentRequestable` (`src/dispatch/validations.ts`) is the one check. `bw validations list` prints every validation with
where it runs and whether an agent may ask. An entry that is not usable is dropped, and `bw settings show` prints a
warning line with its index, name and the reason (`validations[1] "bad" ignored (a githubCi validation must name its workflow)`).

**Setting the table up (bw-smtx).** The table is not hand-written. The same session that agrees the gate
([launch-prerequisites.md](launch-prerequisites.md), bw-thax.3) goes on, after the gate, to walk the rest of it in plain
language, one step at a time. Each step says what it is for, proposes a value from what the session found in the repo (CI
jobs are the evidence for the schedules), and has an option that keeps the default, so the user can skip it:

| step | writes | default |
|---|---|---|
| 1. gate paths | `gatePaths`: a gate command that runs only when the change touches its paths (`!` excludes) | every gate command always runs |
| 2. after-merge tiers | `validations` entries, `event` / `bead.merged` with `paths` | none |
| 3. scheduled runs | `validations` entries, `cooldown` or `cron`, and `quietWindows` | off |
| 4. red main | `onPostMergeFailure`: `revert` or `fixForward` | `revert` |
| 5. queue rerun | `queueRerun`: `whenChanged`, `always` or `never`; `never` is explained with its preconditions (the scheduled checks cover every gate command, main's last run was green, and step 4 was set) | `whenChanged` |
| 6. allowed commands | `allowedCommands`: extra commands a dispatched session may run for red/green TDD | the gate commands only |

It ends by showing the whole table, writing it and reading it back. **Beadweaver: Set Up Validations...**
(`beadweaver.setUpValidations`) reopens the session on an already-configured project, starting from its current table: the
extension writes the table as JSON to `current-validations.json` in its storage folder and the file's path is the prompt's
second argument (`verificationSetupCommand`, `src/dispatch/verificationSetup.ts`), so every step starts at what is saved.

**The writer** is `node scripts/set-gate-commands.js [<repo>] --table '<json>'` (`setValidationTable`,
`src/settings/setValidations.ts`; `--show` prints the table in the same shape; the gate-only `-- "<cmd>"...` form is unchanged).
It takes the *whole* table, not a patch: a key left out is written as its default (the key is removed from the file) and every
key the table does not own is kept. Before anything is written it checks each entry with the parsing the runtime uses and refuses,
writing nothing and leaving the file byte for byte as it was: a trigger that is not one of the five, a cron that is not five valid
fields, a command the permission layer's `INERT` filter refuses (gate, allowed, tier, schedule and a condition's `check`), a
`cooldown` interval that is not `<n>m|h|d`, an `event` that is not `bead.merged` (the merge gate *is* `gateCommands`), an entry
named `gate` or listed twice, a `gatePaths` key that is not a gate command, a quiet window that is not `HH:MM-HH:MM`, and
`queueRerun: never` without `onPostMergeFailure` set. It then reads the file back through `readProjectSettings` and
`validationsOf` and compares.

**The full pass (bw-qhkb.6).** A fifth trigger, `pass`, is Beadweaver's own and replaces the shadow runs, the interval
checks and the post-merge overlap for a repo that declares it: each `pass` entry is one *category* (unit, scripts,
each integration subdivision, e2e), and the entries together, in table order, are the one background run
([src/dispatch/fullPass.ts](../../src/dispatch/fullPass.ts)). Rules:

- **One at a time.** The categories of a pass run one after another against `main`'s tip, read when the pass starts;
  two passes never run at once.
- **A merge that lands mid-pass restarts it, up to the group size (bw-jxjg.2).** A pass's group is every merge in
  (tip of the last finished pass, tip], one squash commit per bead. While the pass covers fewer than `passGroupSize`
  beads (project setting, default 5), a bead that lands stops it (the running test processes end, the test slot is
  freed, nothing of the stopped run is settled or filed, and the run log line says `stopped`, not failed) and a new pass
  starts on the new tip. A stopped pass never moves the start of the group, so the bisect still reaches every bead
  since the last finished pass. A pass that covers the group size finishes, and the beads that land during it are the
  next group. This replaces bw-qhkb.6's first rule, that a merge mid-pass waits for the next pass
  ([decision](../decisions.md#a-scheduled-check-restarts-for-a-bead-that-lands-up-to-the-group-size-replacing-bw-qhkb6s-a-merge-mid-run-waits-for-the-next-run-2026-12-05-bw-jxjg2-epic-bw-jxjg)).
  A pass starts only when main moved since the last one.
- **Only new failures are reported.** A failing test an open red-main bead (`red_main_test`) already tracks is not
  filed again. A new one is filed, bisected over the group to the merge that caused it (`culprit.ts`, bw-zwmx.1) and
  answered per `onPostMergeFailure` (`fixForward` or `revert`); a category whose run no longer fails a tracked test
  closes that bead (`closeFixedRedMain`).

This repo's project file does not declare `pass` entries yet: it still carries `intervalCommands` (read as the
`interval` alias above); moving it to `pass` entries is the sibling bead's settings work. Why one rule: in the week of 2026-11-23 integration ran 54 times in the background and was red on
every run, about nine hours that could say nothing new.

**The explainer dry runs (bw-zjde).** Three `bead.merged` entries, `explainer-film-plan` (`npm run demo:explainer`),
`explainer-sections23` and `explainer-sections457` (`... -- --section 2,3` / `4,5,7`), each filtered to
`src/views/`, `src/test/demo/explainer`, `scripts/demo/explainer/` and `scripts/demo/promo/`
(`src/dispatch/explainerValidations.ts`). A merge touching none of those runs none of them. One command per entry, so a
red run files `Red main: command failed: <that take's command>` and the take is named; `onPostMergeFailure` then
responds as for any post-merge failure.
- *Where it is declared.* In the user's local project file, not the repo: `validations` is not project-settable
  (`settingsLayers.ts`, R12), since a landed file could add commands that run on the user's machine. The command
  **Beadweaver: Install Explainer Checks** writes the three entries there (`addProjectValidations`); it adds only names
  the table lacks, so it never overwrites a hand edit and is safe to run again.
- *Why post-merge, not `npm test`.* A dry run takes minutes per take (sections 4,5,7 about 3 min), too slow for every
  test run, yet the takes break whenever a view they drive changes (bw-ywhg, bw-bjgd). `bead.merged` runs only when a
  merge touches what they depend on, and it is non-blocking. This differs from the `bw-demo` lane, which stays on demand
  with no scheduled task ([testing.md](../testing.md)): that is a time-based schedule on one machine; this fires on the
  merge that could break a take.
- Section 0 (the cold open) is not among them: it always records and has no dry run.
The `interval` alias keeps its last-run state file, so moving to the table loses nothing. `gatePaths` stays keyed by gate command.

**Divergences from Gas City, and why.**
- `cooldown` also requires that main moved since the last run. Gas City's cooldown alone would rerun an unchanged main;
  bw-ebra rejected that, nothing runs while main is idle. `cron` has no such condition: a nightly run exists to catch
  what a changed main did not show.
- `event` names are Beadweaver's own (`bead.merge-gate`, `bead.merged`), not Gas City bus events; no bus integration.
- An order runs a formula or an exec script; a validation only runs `commands` (exec-shaped). Several commands in one
  entry run in order in one checkout.
- `condition` runs once per main tip, where Gas City runs on every tick the check passes.
- A `manual` validation runs on main's tip through the cockpit command rather than `gc order run`.
