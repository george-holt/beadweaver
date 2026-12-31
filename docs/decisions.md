# Decisions

Why things are the way they are, including paths considered and rejected. The rationale is the
point — a decision without its reason gets helpfully "fixed" later.

A **central decision** here is one that meets all three: it binds future work, it has a reason
not recoverable from the code or the spec, and a capable agent without the reason would plausibly
undo it. Local rationale and findings that are expensive to rediscover but don't bind anyone live
in the matching [docs/design/](design/index.md) page's own "Why"; how a bead did its work lives in
its close reason. The full test, the three Kinds below, and the entry format are in
`.claude/kit/DECISIONS.md`.

What the extension *is* — the spec — lives in [docs/design/](design/index.md). This file records
*why*.

Entries are grouped by **Kind**. Question any of them when they stop making sense, but read the
rationale before reversing anything.

## Contract

## The dispatch lifecycle is one state/label/verb contract, built bead by bead (2026-10-03..11, bw-napq, bw-dafz, bw-rdcs.1, bw-rdcs.14, bw-vczt.1, bw-vczt.2, bw-qrwj, bw-vcua, bw-rdcs.19, bw-vsnu, bw-zfkb.5, bw-dzsp, bw-zywh.4, bw-rdcs.8, bw-rdcs.9)

**Rule.** A bead carries exactly one `dispatch-*` label at a time, set only by the dispatcher or the claim hooks (exceptions: `dispatch-human` on a manual claim, `dispatch-submitted` on a manual handoff); the label plus a small set of metadata keys (`dispatch_sling`, `dispatch_session`, `claude_session_id`) is the sole durable record of lifecycle state, who owns it, and which verbs apply — never a new bd status or a new `DispatchState` per nuance. No bead reaches Ready-to-merge or closes without a passing verify (`ac_evidence` per criterion). **Hold** (bw-eptd.5) is a second label, `hold` (plus `hold_at`), outside this one-`dispatch-*`-label rule: an overlay on whatever state the bead is already in, not a state of its own — it pauses the reconciler, verify, the merge queue, the wait queue and the stall monitor for the bead, leaves a live session running untouched, and Release re-derives the next step from facts (conventions.md#hold-bw-eptd5) rather than guessing a new state to land in. **(D1, epic bw-eptd, written by bw-eptd.3; bw-eptd.5 and bw-eptd.6 extend it)** Every bead follows one lifecycle whoever started its session (conventions.md#lifecycle): no ownership states (`dispatch-human`, `dispatch-submitted`, Take over and Hand back go with bw-eptd.6), and hold is the overlay above. Every stop for the human is one state, **Waiting on you** — `dispatch-waiting` plus metadata `waiting_reason` (`question` | `blocked` | `checks-failed` | `conflict` | `permission`, written before the label) — replacing `dispatch-needs-input` and `dispatch-failed`, which nothing writes any more (the reconciler's R7 migrates a bead still carrying one; the model reads them meanwhile). A session asks at its prompt and waits rather than ending with a `needs-input`/`blocked` handoff; while its live session waits, R8 moves the bead `dispatch-running` -> `dispatch-waiting` (`question`) and its next turn moves it back. **(D4, epic bw-eptd, written by bw-eptd.7; amends D1)** A bead's *visible* state is one of three groups: **Working** (queued, running, verifying, merging, parked), **Waiting on you** plus a reason (`question` | `blocked` | `checks-failed` | `conflict` | `permission` | `ready-to-merge`), and **Done** (`visibleGroupOf`, `waitingOnYouReasonOf` in model/dispatch.ts). The labels underneath are unchanged: `dispatch-needs-merge` stays its own label (the merge queue and merge gate key on it) and is presented as the reason `ready-to-merge`. Every Waiting-on-you reason offers the same five verbs, from the one `VERB_TABLE`: **Show Session** (bring the bead's own session forward; its next handoff is verified), **Verify now** (re-check the current handoff and branch with no session, `recheckBead`), **Merge**, **Set aside**, **Hold**. Answer, Send back, Retry and Connect go (Take over and Hand back went with bw-eptd.6), and with them the one-answer box and `claude -p` background mode. Verify follows a fact, not a label transition: a handoff newer than the bead's last verify record is verified (bw-eptd.6). *Note (2026-10-25, bw-wbkk):* bw-eptd.7 renamed Show Session to "Talk" in the UI; that rename was reversed by user decision on 2026-10-25 — the user-facing name is **Show Session** everywhere (command palette, menus, buttons, notifications, spec). Internal names follow (kind `showSession`, `Actions.showSession`, verb event `show-session`): the rename stood one day, so nothing keeps the in-between name.
**Why.** bd has no held-state vocabulary rich enough for Queue/running/retrying/verifying/merging/cleanup-pending/needs-input/failed/human, and the dispatcher must survive relaunch, retry, crash and reload while staying unambiguous about whose turn it is; that requires one label read by every view, verb refusal and reconciler rule off the same fact, not several derived guesses. A manual claim and a taken-over dispatcher bead render identically (`dispatch-human`) but need different verbs, so ownership is told apart by sling/session metadata, not a new state. **(D1)** The RCA of 2026-10-12..19 (epic bw-eptd): 53 episodes were well-formed `blocked` handoffs routed to `dispatch-failed` (verify.ts) though they carry the same decision as `needs-input`, so a human decision point read as a crash; and Human-owned lost the conversation's result — 31 of 99 hand-backs re-failed at once on the stale handoff. One waiting state with a reason keeps what the human must do in one place, and a session that asks at its prompt keeps the conversation in the session that has the context. **(D4)** bw-vzhd.20 (2026-10-21) was answered through Connect, wrote a `done` handoff, and was never verified, because nothing watched a Connect terminal and the reconciler only verified running/retrying beads. The machine then had 15 states and 32 edges, and reaching verify or merge from a stuck state meant resuming a session; the user found it "difficult to reason about" (2026-10-21). Three groups and one set of five verbs are what the human has to hold in their head; the labels keep the detail the machinery needs.
**Rejected.** Custom bd statuses per held state (breaks `bd ready`/reporting); a `DispatchState` per nuance — manual claim, dead-retrying session, verifying — instead of a model flag (multiplies every exhaustive per-state switch); reusing `dispatch-verifying` directly from Submit (breaks the reconciler's grace-period logic, which needs to know verify hasn't started yet); an `unclaim` command or a new disposition beyond Set aside's later/never (no demonstrated need); keeping "awaiting merge" as the name once users could act on the state ("ready to merge" says what to do now). **(D1)** Keeping Human-owned with a fixed Hand back (the stale-handoff re-failures are structural: the human's conversation is not the bead's session); Hold as a `dispatch-*` state (loses the underlying state); keeping `dispatch-needs-input` and `dispatch-failed` as two labels with `blocked` moved to the first (the reason, not the label, is what differs, and more reasons — conflict, permission — are coming); collapsing the model's `needs-input`/`failed` states into one `DispatchState` in bw-eptd.3 (they stay as the two verb families of Waiting on you, `waitingFamilyOf`, so every verb table and package.json menu kept working; the user only ever sees "Waiting on you"). **(D4)** A CI-style Build/Verify/Merge gate pipeline (fits poorly with one live session that goes back and forth with the human); folding `dispatch-needs-merge` into `dispatch-waiting` as a label (the merge queue and the merge gate key on it; only the presentation groups it); reason-specific verbs beside the five (Answer, Send back, Retry: each was a narrower Show Session, and Retry restarted a session the bead already has).
**Kind.** contract
**Applies to.** `src/dispatch/model/dispatch.ts`, `src/dispatch/actions.ts`, `src/dispatch/reconcile.ts`, `src/dispatch/conventions.ts`, `conventions.md#lifecycle`, `conventions.md#hold-bw-eptd5`, `src/views/beadContext.ts` (VERB_TABLE), `dispatchPanelModel.ts`, `src/dispatch/verify.ts` and every writer of `dispatch-waiting` (`markWaiting`), `.claude/commands/bw-dispatch.md` (ask at the prompt); **(D4)** `visibleGroupOf`/`visibleGroupsOf` and `WAITING_STATES` in model/dispatch.ts, `src/dispatch/verifyWorkspace.ts` (`recheckBead`), `src/dispatch/sessionEndChain.ts` (`recheck`), and every view that groups beads (Needs You, the Dispatch panel's Now tab, the Active Beads tree, the Graph).
**Revisit if.** A held state needs its own bd status for `bd ready`/reporting to be correct; a third "handed off, needs verify" source appears that can't reuse `dispatch-submitted`; a taken-over bead's liveness needs the same instant signal `sessionDead` gives a manual claim; **(D1)** a waiting reason needs verbs neither family offers, which is when the model's two families should become one `DispatchState` keyed by reason; **(D4)** a reason needs a sixth verb that none of the five can express (e.g. a human decision that is neither a conversation nor a merge), or Verify now on a waiting bead is shown to land beads Ready to merge that a human would have sent back.
**Superseded (partial, 2026-10-12 by bw-gdyv/bw-vczt.13).** The verb table this entry points to (bw-vczt.1's "Verb contract per state", [archived here](decisions/archive/product.md#dispatch-graph-v4-design-handoff-rev-4-is-the-input-and-its-open-questions-are-settled-2026-10-07-bw-vczt1)) also listed Open handoff (failed) and Open terminal (yours). Both are dropped from the contract, not deferred: the user closed bw-gdyv won't-fix while reviewing epic bw-vczt for close, because both verbs came from that table rather than the rev-4 handoff's own §3 table, no command was ever written for either, and the menu stays `VERB_TABLE` as built (human decision, 2026-10-09, bw-vczt.7). Today's "Open handoff" inspector button on a failed bead is `openDetails` (opens the bead tab), not a handoff-document viewer. Revisit if a future design-handoff revision reintroduces either verb, or a user explicitly asks for a handoff-record viewer or an integrated-terminal verb.

## Dispatch lifecycle labels are written only through `src/dispatch/lifecycle.ts` (2026-11-15, bw-tfcg)

**Rule.** A bead's `dispatch-*` label changes only through `src/dispatch/lifecycle.ts`; no other module calls `addLabel`/`removeLabel`/`relabel` with a lifecycle label.
**Why.** Per-call-site transition rules produced the stale and raced labels in the fix history (21 "stale" and 11 "race" fix commits): `markWaiting` used one `relabel`, `mergeQueue.ts` two writes, and the kit's hooks hard-coded label strings. A direct `addLabel` looks harmless at the call site, so a capable agent would plausibly add one without knowing the transition table and the one-write rule exist. (Epic bw-brap.)
**Rejected.** Leaving each writer to apply the rules itself (the status quo that produced the fix history); a convention in prose only (an agent adding a writer does not read it).
**Kind.** contract
**Applies to.** `src/dispatch/lifecycle.ts` and every writer of a `dispatch-*` label (bw-bbjt moved the merge path; bw-aekv moves the rest and adds the test that forbids direct writes), the kit's label vocabulary (bw-mhaj).
**Revisit if.** The lifecycle moves out of the extension host (a Gas City controller owns the transitions), or the transition table needs a writer the module cannot serve.

## A validation result counts only for the exact tree it ran on; a GitHub CI result counts on the bead's own tip (2026-12-12, bw-tfwx.2, epic bw-tfwx D2)

**Rule.** A kept validation result (`src/dispatch/validationResults.ts`) answers a lookup only for the validation's name and the git tree it ran on; another tree returns nothing, and a cancelled or stopped run never answers as a pass. The one exception: a GitHub CI result counts on the bead's own tip (the bead branch, not merged with the target).
**Why.** Counting a result for a moved target would let a pass go stale unseen, so the default is the exact tree. A GitHub CI run costs minutes and the target moves often, so requiring a run on every merged candidate would cost one more CI run per bead for every move of the target. A capable agent would plausibly widen "same tree" to "same bead" or "same diff" to save runs, or narrow the CI case, without knowing this trade was made.
**Rejected.** Keying on the commit id (a rebuilt or squashed commit with identical files would miss); keying on the bead (a result outlives the code it judged); re-running CI on the merged candidate for every bead (the cost above; bw-hwyy owns CI on the queue's candidate).
**Kind.** contract
**Applies to.** `src/dispatch/validationResults.ts`, `docs/design/checks.md` "Validation results", and the children of bw-tfwx that reuse results (the handoff gap-fill, the merge queue's skip).
**Revisit if.** Failures that appear only after merging with the target become common.

## A run Beadweaver makes at an agent's request, on a commit, is evidence; the request only adds to the gate's bar (2026-12-12, bw-tfwx.3, epic bw-tfwx D3)

**Rule.** A validation run that Beadweaver makes at an agent's request (`bw validate`), on a commit, in a clean copy, is evidence and may stand in for the gate's own run of the same validation on the same tree. A run in the agent's own shell still is not. An agent's request adds validation and never lowers the gate's bar: nothing the gate requires is dropped, and no validation becomes optional, because an agent asked for it.
**Why.** This amends "an agent's runs are never evidence" (bw-dnek), which existed because the agent controls its own shell and can report anything. A run Beadweaver makes is Beadweaver's own, on a commit it names, with a log it keeps, so the reason for distrust is gone, and re-running every validation at handoff only to repeat what Beadweaver already ran costs minutes per bead. A capable agent would plausibly either keep refusing every agent-requested result (the old rule, read literally) or let a request replace a required validation (widening "evidence" to "waiver"), without knowing where the line was drawn.
**Rejected.** Treating the agent's own shell runs as evidence (the agent controls them); letting a request lower the gate's bar or skip a required validation (an agent could then ask for the easy ones and be done); re-running every validation at handoff regardless (the cost above).
**Kind.** contract
**Applies to.** `src/dispatch/validateRequest.ts`, `docs/design/validation-loop.md`, and the children of bw-tfwx that count a kept result toward the gate (the handoff gap-fill, the merge queue's skip).
**Revisit if.** An agent can alter the clean copy's inputs (a validation that reads from outside the commit), or results begin to disagree with the gate's own runs on the same tree.

## At an agent's request for a GitHub CI validation, Beadweaver pushes the bead's own branch; a session still cannot push (2026-12-12, bw-tfwx.4, epic bw-tfwx D1)

**Rule.** When an agent asks `bw validate` for a validation that runs on GitHub CI, Beadweaver (the `bw` process, not the agent's `git`) pushes the bead's own branch to origin with the existing plain fast-forward push (`src/dispatch/branchPush.ts`). Nothing but that one branch is pushed: never `main`, never another ref. A session itself still cannot run `git push` (its permission rules deny it). A push that origin refuses, or a branch not at the worktree's latest commit, pushes nothing and records no result.
**Why.** This amends the git profile ("agents do not push; the dispatcher's own handoff push is the one exception"): checks that run only on GitHub CI need the branch there, and the alternative was the user pushing by hand and prompting the agent to read the run. The push is made by Beadweaver, bounded to the bead's own branch, on an explicit request, so the reason sessions may not push (an agent publishing arbitrary refs, or `main`) does not apply. A capable agent would plausibly either widen the push (a bare `git push`, `--all`, a force) or move it into the session's own shell to avoid the round trip, without knowing the push was kept out of the session on purpose.
**Rejected.** Letting the session run `git push` for its own branch (the guard that stops it from pushing `main` would need to tell branches apart, and a denied rule is simpler than an allowed exception); the user pushing by hand (the loop would wait on the user); pushing on every commit (a CI run nobody asked for).
**Kind.** contract
**Applies to.** `src/dispatch/validateGithubCi.ts`, `src/dispatch/branchPush.ts`, `docs/design/validation-loop.md`, the git-profile decision, and the children of bw-tfwx that cancel or re-request a CI run (bw-tfwx.5).
**Revisit if.** An agent needs to push a branch that is not its bead's (a stacked or shared branch), or the repository's CI is triggered by something other than a push of the bead branch.

## The decision page shows what Merge will do, by a read-only trial merge on open (2026-11-30, bw-xjhp.6, epic bw-xjhp D1)

**Rule.** Each time the decision page is opened, re-shown or reloaded, it trial-merges the bead branch with the latest target tip (`git merge-tree --write-tree`) and lists the files that differ between that tip and the result. It never rebases, reruns checks or starts a session, and a conflict found on open is only shown.
**Why.** The user decides on the latest target. The merged result sits on the right, so nothing other beads landed shows as reverted. Bead branches are append-only (conventions.md "Bead branch pushes"), and Merge already sends a conflict to the bead's session.
**Rejected.** A diff against the fork point (other beads' work shows as reverted); rebasing to preview (forbidden on bead branches); sending a conflict to the session on open (a page view would start work).
**Kind.** contract
**Applies to.** The decision panel (`src/dispatch/filesChanged.ts`, `src/views/decisionPanel.ts`).
**Revisit if.** Bead branches stop being append-only, or the merge queue lands somewhere other than the integration ref.

## Check results are criterion 0 on the decision page, a card the page renders and never stores (2026-11-30, bw-xjhp.3, epic bw-xjhp D2)

**Rule.** The decision page has no separate Checks section. Verify's results (the summary line, each failing check's full detail, the Overridden at Merge record) are the first card of Acceptance criteria, numbered 0, shown on every shape including Stuck. The card is built by the page only: it is never written to the bead, so `criteriaOf` numbering, `ac_evidence`, recorded approvals and the unsatisfied checkboxes keep the bead's own numbers.
**Why.** Passing the checks is itself a condition of merging, so reading it in a different section from the criteria split one decision in two. Storing it as a criterion would renumber every criterion and break the evidence keyed to them; a capable agent tidying the numbering would plausibly do exactly that.
**Rejected.** A stored criterion 1 for the checks (renumbers evidence and approvals); keeping the separate section (the split the user objected to).
**Kind.** contract
**Applies to.** `src/views/decisionHtml.ts` (`checksCard`), conventions.md "Decision screen".
**Revisit if.** Verify's results become part of the criteria the bead's author writes.

## Layering: `src/dispatch` and `src/backend` never import `src/views`; `src/backend` never imports `src/dispatch` (2026-11-15, bw-tfcg)

**Rule.** The layers are `backend` ← `dispatch` ← `views`, and a lower layer never imports a higher one. Shared pieces live in the lower layer and the higher one re-exports them.
**Why.** Dispatch and backend had grown imports of UI modules (`views/sessionOutput`, `views/planningModel`) and the backend of dispatch modules, so a UI change could break the layers beneath it and a second backend could not be added without dragging the views along. The spec had also drifted from the code (it said views depend only on the backend interface, while views import dispatch 122 times by design). Enforced by `src/test/suite/layering.test.ts` (bw-hsmx); the test is the mechanism, the reason is here. (Epic bw-brap.)
**Rejected.** Listing known exceptions in the spec (they were all removable, so none is kept); stating the rule without a test (the exceptions had accumulated unnoticed).
**Kind.** contract
**Applies to.** `src/backend/**`, `src/dispatch/**`, `src/views/**`, `docs/design/architecture.md` "Rules".
**Revisit if.** A shared module has no natural lower home, or views need a rule the import graph cannot express.

## High-frequency `bw-event`s live in a local per-bead file, not in the Dolt store (2026-11-17, bw-kszn)

**Rule.** *(Amended 2026-11-17, bw-turs, epic bw-kxaq: the contract is wider than events. Bead data has three homes, chosen by shape: the **bead** holds current state and durable outcomes, the **journal** holds what happened and every measurement, **coordination** holds machine-local leases. Every metadata key and event kind is assigned one in `src/dispatch/dataPlacement.ts` ([data-placement.md](design/data-placement.md)), and the `data placement` test fails on a `META_` constant or an event kind with no row; that test is the mechanism. The event rule below is the journal half.)* Only `verify`, `conflict`, `conflict-resolved` and `state` to `needs-merge`, `needs-input`, `failed`, `merged` or `parked` are Dolt bead comments; every other `bw-event` (step, phase, session, sling, verb, reconcile, dependency-repair, decision-*, state to `queued`/`running`/`verifying`) is a line in `<beads dir>/bw-events/<id>.jsonl`, routed by `isLocalEvent` in `src/backend/localEvents.ts`. A new event kind is local unless it is a durable outcome another machine or a later session needs.
**Why.** Each Dolt comment is a Dolt commit. Measured 2026-11-05: 22,455 of 22,572 comments were `bw-event`s, 53,597 commits in 35 days, `.dolt` 1.6 GB after a full GC, and the pre-push fsck timed out so every auto-push failed. The event log is display and telemetry for one machine; nothing reads another machine's step or phase events. A capable agent adding a producer would see `addComment(id, 'bw-event ...')` working and never learn that each call costs a commit.
**Rejected.** Batching comments into fewer commits (lower ceiling, still grows the store); moving every event, `verify` and terminal `state` included (those are the few records that should survive a lost local disk and reach other clones via `refs/dolt/data`); a second store API for events (every reader of `comments(id)` would change; `BdBackend` instead returns local events after the bead's own comments, and `eventsFromComments` orders by `at`).
**Kind.** contract
**Applies to.** `src/backend/localEvents.ts`, `BdBackend.addComment`/`comments`, `src/dispatch/events.ts`, the kit's `hooks/lib/local-events.js` (phase and session events), `scripts/metrics/local-events.js` and the metrics scripts that read a beads export, [conventions.md "Event log"](design/conventions.md#event-log-bw-vayz1).
**Revisit if.** Beadweaver supports one bead store worked from several machines at once and needs their step or phase events together, or Dolt commit cost stops being the limit.

## Dolt history in the bead store is not a record: it may be compacted or reset (2026-11-17, bw-turs, epic bw-kxaq)

**Rule.** Nothing may depend on the Dolt commit history or the `bd` audit table of the bead store surviving. The store may be compacted (`bd compact`) or reset by a re-import at any time. What must survive goes on the bead (current state, durable outcomes) or in the journal (`<beads dir>/bw-events/`); a reader never reconstructs a fact from `dolt log`, `dolt diff` or the audit table.
**Why.** Every bd write is a Dolt commit of about 12 KB kept for good (bw-vctn: 1.5 GB after 47 days, the backup push's integrity check timing out, writes slowing at p95). A re-import gives 8 MB against 1,561 MB, keeps every bead and comment date, and drops history and the audit table; it is the only reset that is cheap enough to run. A capable agent would see the history and use it as an audit trail, and every use makes the reset lossy. This is a one-way door: once something reads history, the store can no longer be shrunk without breaking it.
**Rejected.** Keeping history as the audit trail (it is what makes the store grow without bound); filtering history in place (bw-dqvz: 6.4 hours for 1.3 percent).
**Kind.** contract
**Applies to.** the bead store under `.beads/`, `src/dispatch/dataPlacement.ts`, [data-placement.md](design/data-placement.md), the conversion and compaction beads of epic bw-kxaq (bw-akng, bw-dsca).
**Revisit if.** A requirement needs a tamper-evident audit trail of bead changes; then it gets its own record, not this store's history.

## Launch, queue ranking, retry and merge run one at a time, serialized on durable facts (2026-10-03..07, bw-phfp, bw-1vx.4, bw-rdcs.2, bw-rdcs.6, bw-rdcs.5, bw-xbqu, bw-rdcs.10)

**Rule.** Launches are serialized in-process and capped by counting the `dispatch-running` label itself (not terminals); the queue ranks ready beads by effective priority, then unblock count from `blocks` edges only, then `created_at`, then id; the dispatcher launches `claude -p` as a background child it owns start-to-merge (sessions never claim/release); a failed verify resumes the same session once (configurable budget) before Stuck; the merge queue squashes in a temporary detached worktree and only moves local `main` after the remote push succeeds, never a rollback path; only Merge/Merge… (not `/merge-bead` or merge-mode `ask`) advance a bead out of Ready-to-merge.
**Why.** The label is the one fact every later check reads, so counting it plus a fresh re-read at launch time makes a double-win within one host impossible without a side database; `parent-child` edges must not leak an epic's priority onto children; building the squash in a scratch worktree means a conflict or rejected push leaves `main` provably untouched, which "on failure main is untouched" requires without a rollback path; mode `ask` existed only so an attended agent could type commands after a human yes, and once the verbs ask and the queue merges, that agent adds nothing.
**Rejected.** A weighted ranking score (needs planner judgments lite doesn't have); counting parent-child edges for ranking (inherits an open epic's priority); a bd-side compare-and-set or lock for cross-window serialization (no demonstrated need yet); switching the merge-mode default to `auto` (removes the per-bead checkpoint the user wanted); the dispatched session asking and merging itself mid-run (verify only fires on session end, so it could never see its own `verify.passed`).
**Kind.** contract
**Applies to.** `src/dispatch/launcher.ts`, `src/dispatch/mergeQueue.ts`, `src/dispatch/model/dispatch.ts` (queue ranking), `scripts/dispatch/merge-gate.js`.
**Revisit if.** Parallel windows on one repo are used; a stale `dispatch-running` label after a restart starts eating cap slots; the queue must batch several beads per check (bw-bqxx's built-but-unwired `MergeBatch` is the mechanism); bd gains other blocking dependency types or an eligible-since timestamp.
*Superseded in part 2026-11-02 (bw-cquk, epic bw-mjzh; [What has landed is a local ref](#what-has-landed-is-a-local-ref-the-queue-owns-origin-is-a-mirror-2026-11-02-bw-cquk)): the squash is built on `refs/beadweaver/<main>`, not a temporary detached worktree on a fetched origin, and the queue no longer moves the human's local `main` at all. One-at-a-time serialization and "on failure main is untouched" stand. Not built until bw-mjzh.2 lands.*

## The handoff contract: say what a session may run, make "cannot verify" cost a run, and turn every ask into a decision with options (2026-10-07..18, bw-rdcs.16, bw-cemq, bw-svkc, bw-rdcs.18, bw-bmtp.1)

**Rule.** The handoff script ships inside the extension and its absolute path is passed at launch, never installed into the workspace (a worktree holds only tracked files); `bw-dispatch.md` states explicitly what runs without asking and what asks; `validateHandoff` rejects a `done` outcome with any unmet, unevidenced criterion, and a `met: false` entry must carry `{command, exit, output_tail}` so reporting "unverifiable" costs a real run; a criterion the bead's author (never the session) marks `[review]` is the one exception — verify passes it and Merge doubles as the human's approval. A session's full stdout/stderr is saved to a per-bead log in global storage (not the worktree) and its exit code recorded, so a session that died before writing a handoff is diagnosable instead of silently "no handoff." **(D1, bw-bmtp.1)** An agent's question to a human is a structured `decision` handoff field — `ask` (<=30 words), 2-4 `options` each with a `label` and `consequence`, and a `recommendation` naming one of those options and why — enforced by `validateHandoff`: `decision` is required when `outcome` is `blocked` or `needs-input`, and refused when `outcome` is `done`. The free-text `question` field stays, as an optional legacy field only, so an already-stored handoff still reads back.
**Why.** An installed copy drifts from the shipped script and the extension's own location changes per version, so resolving the path at launch keeps it current by construction; sessions kept asking for things the launch rules already allowed and reporting UI checks as unverifiable although `npm test`/`demo:capture` run headless fine — the contract had to be legible to the model, not just true. **(D1)** Free-text asks drift into engineering logs (bw-uczr.6's blocked handoff, 2026-10-18, is the example bw-henm named) — the decision the human must make ends up buried in the last paragraph behind file names and tuning constants; a validator-enforced shape holds where writing instructions alone did not.
**Rejected.** An environment variable for the handoff path (shell- and permission-rule-dependent); accepting a post-merge-only criterion as `done` with it unmet (breaks `validateHandoff`'s and verify's unmet-criterion checks — needed a new marker instead); a size cap/rotation on the session log (no evidence yet it grows large). **(D1)** Writing instructions alone, with no validator enforcement (already tried; did not hold, bw-henm); an LLM summarizing the handoff into a decision at display time (cost, non-deterministic, can hide what the agent actually asked).
**Kind.** contract
**Applies to.** `scripts/dispatch/handoff.js`, `kit/hooks/lib/handoff.js`, `kit/hooks/bd-submit.js`, `.claude/commands/bw-dispatch.md`, `kit/commands/bead.md`, `pack/agents/bw-worker/prompt.template.md`, `src/dispatch/verifyWorkspace.ts`, `SessionRegistry` logging.
**Revisit if.** A log is ever seen to grow large; a further human-only-judgable criterion class needs a kind other than `[review]`; verify or the "Your call" card (bw-bmtp.2+) find the `ask`/`options`/`recommendation` shape too rigid for some asks.

## A check needing a person is automated first, then `[review]`, then `[after-merge]`; an after-merge check lives on the child (2026-11-07, bw-uvke.22, bw-jjmt; amended 2026-11-08, bw-xgfc)

**Rule.** A criterion that seems to need a person is automated first (a named UI scenario, an `npm run demo:*` script or an integration test); only what cannot be automated is `[review]` (judged at Merge), and only what needs the merged result is `[after-merge]` (judged in the Review state, contract 7). A tagged criterion is written with no confirmation: the person reviews it at the end (amended 2026-11-08, bw-xgfc; bw-jjmt had required the human's yes before it was written, which was superseded). An untagged criterion that reads as manual is still denied with the instruction to automate it. A check possible only after merge goes on the child bead as `[after-merge]`, not on the epic; `/plan-epic`'s "possible only after release goes on the epic" now covers release only.
**Why.** Putting a post-merge check on the epic left the child closing with nothing recording that its result still had to be looked at, and the epic's check ran long after the change was fresh. A planner reading the old rule would put it back on the epic.
**Rejected.** Keeping post-merge checks on the epic (the child closes unverified); letting a session stop and ask about any manual criterion (blocks unattended runs when a test would do); confirm-at-creation, the human typing `confirm manual criteria <id|create>` before a `[review]`/`[after-merge]` criterion could be written (bw-jjmt, removed by bw-xgfc: the user's intent is that a person-needing criterion is simply reviewed by that person at the end, so consent at creation was a second, unwanted touchpoint that interrupted them mid-session and blocked unattended sessions that split a bead; its original purpose, keeping manual criteria from stranding beads in `dispatch-failed`, is covered by the automate-first deny and by `[after-merge]` no longer blocking the merge). Accepted cost: nothing stops an agent tagging `[review]` to skip writing a test; the check moves to the end, where Merge shows every `[review]` criterion and `scripts/metrics/review-history.js` shows whether tagged criteria are growing.
**Kind.** contract
**Applies to.** `kit/hooks/bd-create-guard.js`, `kit/hooks/lib/manual-criteria.js`, `kit/commands/plan-epic.md`, `kit/commands/bead.md`, `docs/testing.md`, `scripts/dispatch/handoff.js`, `src/dispatch/verify.ts`, `src/dispatch/mergeQueue.ts`.
**Revisit if.** Epics need a release-time check that no child can own, or `[after-merge]` beads pile up unreviewed in Needs You.

## Session terminal liveness and close hygiene are derived from pid and git facts, not assumed (2026-10-08..09, bw-avdy, bw-wcph, bw-eekp)

**Rule.** A terminal is "live" iff its recorded shell pid still matches (survives a reload, not a quit); Connect/View-output on a live background session is read-only — a second `claude --resume` on a live transcript corrupts it, so a live session gets *View output* (a polled, re-rendered transcript file) instead. Closing a bead strips every `dispatch-*` label except `dispatch-cleanup-pending`, clears `git_*` metadata once its workspace retires, and a litter sweep (ignoring `claude_session_id`) clears unregistered worktree directories, merged orphan branches and stale metadata of already-closed beads, reporting what it could not remove rather than failing silently.
**Why.** A fresh-profile test harness measured "neither survives a reload or a quit," which is wrong for a normal window — pid tracking is the only signal that matches real VS Code behaviour; a closed bead's stale labels/metadata were making label- and metadata-keyed views count ghosts, and nothing but a sweep run only at claim time ever cleared litter left by a failed Windows removal.
**Rejected.** Always-live or always-ended terminal tracking (each wrong for one of reload/quit); attaching a terminal to a live `-p` process (no such mechanism exists); a stdout tail for Connect (superseded by the saved session log for the dead-before-handoff case).
**Kind.** contract
**Applies to.** `src/dispatch/launcher.ts` (terminal registry), `kit/hooks/bd-close-cleanup.js`, `retireWorkspaces`/`sweepLitter`, `src/views/sessionOutput.ts`.
**Revisit if.** A surviving shell whose `claude` exited while no window listened needs a command-end signal the reconciler doesn't yet own.

## Reconcile from durable facts: the host re-derives lifecycle state on a timer, not an event log (2026-10-08..09, bw-rzuv.1, bw-rzuv.2, bw-rzuv.3, bw-rzuv.4, bw-rzuv.5)

**Rule.** On activation, on store changes and every 60s, the extension re-derives each bead's next step from bd facts alone (no event journal, no "Verify" button). Strong evidence (a fresh handoff, told apart from a stale one by `handoff_at >= dispatch_started_at`) auto-verifies a lost session (R1) and auto-sets `in_progress` on a dispatcher-labelled open bead (R2); weak evidence (not-live, no fresh handoff — a background `claude -p` might still be running unseen) is only an *offer* in Needs You, never an auto-verify (R3), because auto-verifying it risks resuming one session id twice; a cleanup-pending bead's cleanup is retried and the merge queue re-run every tick (R4); a verify interrupted mid-run by a reload is resumed after a grace period (R5).
**Why.** The user chose auto-verify specifically where a human would press the same button on the same evidence a host crash destroyed; everything needing judgment is logged and surfaced, never guessed, because the double-resume and double-land hazards have no safe timeout.
**Rejected.** An event journal (misses the exact case here — the host wasn't running to write it); a manual Verify button (makes the human do what the system can already see is due); auto-verifying weak evidence after a longer grace (no safe timeout exists for the double-resume hazard); a Gas-City-owned lifecycle in place of this in-host reconciler (proposed and declined — bw-qygp.1: Gas City has no verify gate, no ask-the-human mode, and doesn't own the bead half of the lifecycle at all).
**Kind.** contract
**Applies to.** `src/dispatch/reconcile.ts`, `conventions.md#reconcile-lite-bw-rzuv1`.
**Revisit if.** `claude -p` is shown to write session files (weak evidence could become strong); a dead retrying bead needs Relaunch; the double-land is shown to produce a second commit.
*Refined 2026-10-14 (bw-nqdy): on the Gas City backend, the same deterministic verify and land run as a Gas City exec order (see "One gate, two runners" below). The rejection of a Gas-City-owned lifecycle still stands: Gas City triggers the run, and the decision logic stays Beadweaver's code.*

## A session's questions are answered in one editor-tab form, never a quick pick (2026-10-11, bw-kahf, bw-wubr)

**Rule.** Every pending ask from a dispatched session — `AskUserQuestion`, a permission prompt, Input needed, Send back — opens one editor tab per ask (not a QuickPick/input-box chain), shows every question with its descriptions and previews at once, and is re-validated against the live pending-ask state before the answer is accepted; closing the tab answers nothing, same as dismissing a notification.
**Why.** QuickPick answered one question at a time and silently dropped each option's `description`/`preview`, so context the session wrote never reached the human; the page is untrusted input and must be re-checked the same way the webview's other forms are.
**Rejected.** Opening the session in a Claude Code editor tab (it's a live headless process blocked on the permission server; a second process on its transcript is exactly what Connect already refuses, and a Claude tab can't resume a worktree-recorded session at all — bw-nekn); a section of the bead panel (an ask is transient and per-tool-call; the panel re-renders from bead state that knows nothing of it).
**Kind.** contract
**Applies to.** `src/views/askFormPanel.ts`, `src/views/askFormHtml.ts`, `src/views/askPrompt.ts`, `src/views/textAnswerPanel.ts`.
**Revisit if.** Claude Code exposes a way for an extension to render a running session's question in its own panel; users want to answer from the notification without opening a tab.
**Amended 2026-10-25 (bw-eptd.7, finishing epic bw-eptd's D2 and D4).** *Superseded from 2026-10-19 (the epic's design date) for the Lite backend: the editor-tab form as the place a dispatched session's asks are answered, and Input needed and Send back as forms.* A Lite session is the interactive Claude Code TUI in its own `bead <id>` terminal (D2), so its `AskUserQuestion` and permission prompts are answered in that session, which the human brings forward with **Show Session**; there is no broker for Lite asks and no one-answer box (`textAnswerPanel.ts` and `inboxAnswer.ts` are deleted; Input needed and Send back are gone with the D4 verbs). The editor-tab form stands for **Gas City**, whose sessions run in the city and whose asks still arrive through `cityBridge`'s poller (`askFormPanel.ts`, `askFormHtml.ts`, `askPrompt.ts`). A Lite `Scope` ask no longer opens the decision screen; a deferred scope is named in the handoff (`bw-dispatch.md`). Why: a form takes one answer, and the RCA behind epic bw-eptd showed the human wanted a conversation (~60% of responses to a stopped session went to Take over/Connect). Rejected: keeping the form beside the terminal for Lite (two places to answer one session, and the broker it needs is what D2 removes).

## Description, acceptance criteria, design and notes open as editor-tab documents (2026-10-12, bw-yzwf.3) — superseded 2026-10-17, bw-yzwf.11

**Superseded.** User feedback after watching bw-yzwf.10's demo ("the quick pick UX is not a good idea for this workflow. I need to see all the fields at once.") called for one form showing every editable field at once, which this editor-tab-per-field design cannot give (each field is its own tab, reached by its own command). Reversal confirmed by the user 2026-10-17 (bw-yzwf.11). See the entry below for the new rule and trust boundary.

**Rule (original, no longer in force).** Each of a bead's four free-text fields (description, acceptance criteria, design, notes; `title` stays out — single-line, edited elsewhere) opens as its own real text-editor document, backed by a `FileSystemProvider` (`beadweaver-bead:`), not an input box or a form embedded in the bead panel; the bead panel itself never posts a message to the extension host to drive an edit. Ctrl+S is the save path; a save whose stored value changed since the document was opened is refused and offered Compare/Overwrite, and a save on a bead a live Claude session still owns gets the same confirm every other write does (`IssueActions.write`).
**Why.** Multi-line free text (acceptance criteria, design) needs a real text editor — undo, selection, word wrap, paste — that an input box or a single webview text area doesn't give for free; keeping the bead panel postMessage-free (true until now only because it had nothing to write) means its only trust boundary stays "data from the bead store, nothing it can't verify," instead of adding a second surface that accepts untrusted webview input. User-confirmed 2026-10-12.
**Rejected.** A text area inside the bead panel's own webview, posting edits back via `postMessage` (breaks the panel's "never posts a message" property, and duplicates the stale-value and live-session guards every other write already has); a single input box per field (no multi-line editing, no diff-on-conflict).
**Kind.** contract
**Applies to.** `src/views/beadFieldDocs.ts`, `src/views/beadPanelHtml.ts` (the postMessage-free property it must keep), `src/views/issueActions.ts`, `src/views/issueCommands.ts`.
**Revisit if.** The bead panel needs a second, different reason to start posting messages; a field needs rich (non-text) editing a text document can't represent.

## The bead panel is a single editable form and posts messages (2026-10-17, bw-yzwf.11)

**Rule.** The bead panel (`src/views/beadPanel.ts`/`beadPanelHtml.ts`) shows every editable field of a bead at once, in place, as one form — no field requires its own command or a chained QuickPick/InputBox sequence. Saving posts one message to the extension host; the host never trusts the page's own data beyond which fields changed and to what — it re-reads the bead fresh before writing anything, applies the same per-field write functions `IssueActions` already exposed (so the live-session confirm and stale-value guard are unchanged in kind, just surfaced as an in-form banner instead of a native modal or a Compare/Overwrite choice), and a field is written only if the fresh-read value still matches the value the form was opened against — otherwise that field is refused as a conflict and reported back to the form, while unrelated changed fields still save. `beadFieldDocs.ts`'s editor-tab-per-field `FileSystemProvider` is removed; nothing else used it. The panel's new trust boundary: a message is accepted only as "the user asked to change these fields to these values for this bead id, as of the last render" — never as a fact about the bead's current stored state, an issue it didn't itself render, or a command to run — and every write still goes through `IssueActions`, through the backend, exactly as a tree-view or palette command would.
**Why.** The prior editor-tab-per-field design, chosen in bw-yzwf.3 specifically to avoid this, turned out to be the wrong trade for this workflow: a user who wants to see and change several fields together has to open several tabs and lose the bead's own context in each. Confirmed 2026-10-17 (bw-yzwf.11) that seeing every field at once is worth taking on a second, bounded trust boundary rather than keeping the panel read-only.
**Rejected.** A second, separate "Edit Bead" webview/editor-tab alongside the untouched, still postMessage-free bead panel (the bead's own scope named this as an alternative) — rejected because it would duplicate the panel's rendering and dependents/handoff sections in a second surface for no end-user benefit, not because the postMessage-free property was worth preserving once one bead panel needed to write.
**Kind.** one-way door
**Applies to.** `src/views/beadPanel.ts`, `src/views/beadPanelHtml.ts`, `src/views/beadForm.ts`, `src/views/issueActions.ts`, `src/views/issueCommands.ts`.
**Revisit if.** The form needs to carry page-authored facts about bead state (not just field edits) for the host to act on without re-reading them; multiple panel instances racing a save surface a conflict this design doesn't catch.

## No outcome layer; epics end in a demo and close on a human yes (2026-10-01, bw-c5g)

*Folds two bw-c5g sub-decisions from the same Q&A: dropping jastudy's outcome type, and adopting its demo-and-human-close gate.*

**Rule.** Only built-in Beads types are used — there is no outcome layer above epics, and jastudy's outcome-tied rules (approval labels, `tracks` edges, the outcome-measured WIP cap) are not adopted. Instead: the last child of every epic produces a user-point-of-view demo of the user-visible change (a test is not a demo; pure-tooling and research-only epics are exempt), and an epic closes only on an explicit human yes — shown the evidence (each child's close reason, the demo) first. Agents close beads freely; silence or a go-ahead for other work is not a yes for this.
**Why.** User choice over the ported jastudy workflow: outcomes added a layer of bookkeeping with no corresponding need here, while the demo-and-human-close gate was kept because it is the point at which a human actually looks at what shipped, which per-bead closes don't force.
**Rejected.** Porting the outcome type and its rules wholesale (jastudy's shape): rejected outright by the user, no middle ground explored.
**Kind.** contract
**Applies to.** `/plan-epic`, epic close protocol, `bd ready --exclude-type=epic,decision`.
**Revisit if.** An epic's scope grows large enough that per-epic tracking stops being enough structure (candidate for reintroducing something outcome-shaped).

## Gas Town and Gas City shape the backend interface now (2026-10-01, bw-c5g)

**Rule.** Views never call `bd` directly; they talk only through a backend/provider interface (`IssueBackend`), designed to accommodate a future Gas Town daemon and Gas City (WSL2) backend even though neither is built yet. Every change to that interface must keep both backends' eventual needs in mind, not just the `bd` CLI adapter's — this is a standing constraint on `IssueBackend` evolution, not a fact true only on 2026-10-01.
**Why.** The user chose "shapes architecture now" over "nice-to-have later" or "eventual main goal" specifically so the interface wouldn't need a disruptive reshape once Gas Town/City work starts; the cost of getting the boundary wrong is paid by every view built against it in the meantime.
**Rejected.** "Nice-to-have later" (build the CLI adapter free-form, retrofit the interface when Gas Town/City work begins) — rejected because retrofitting an interface after views depend on its concrete shape is the expensive path this decision exists to avoid.
**Kind.** contract
**Applies to.** `src/backend/types.ts` (`IssueBackend`), every view and every future backend adapter.
**Revisit if.** `bw-7hi` (the Gas Town/City research spike) runs and shows the interface guessed wrong, or a view is found calling `bd` directly.

## Placement rule: which namespace owns which protection (2026-10-07, bw-akka)

**Rule.** A protection has three parts — declaration, enforcement, detection — and each may live in a different namespace, but the declaration is always in the repo (so it travels and is reviewed in git); each fact has exactly one owning namespace, and a second namespace may detect disagreement but never restate or override it. A fixed class-to-owner table assigns store topology/lifecycle, bead ownership, worktree confinement, and project-specific conventions to specific namespaces (global Claude, project Claude, extension, bd config, orchestrator). *Narrowed by bw-ftxd (2026-10-07): bead ownership, worktree confinement and the topology guard move from global Claude to the per-repo kit — see that entry.*
**Why.** Triggered by a real incident: an unreviewed `~/.beads/config.yaml` edit silently overrode this repo's own store-mode setting across seven concurrent sessions, because the override namespace (global bd config) could restate a fact already declared in the repo, and nothing detected the mismatch.
**Rejected.** Letting any namespace restate a fact for convenience (the status quo that caused the incident); enforcing everything in the repo-local namespace alone (can't reach sessions it didn't launch).
**Kind.** contract
**Applies to.** `.claude/kit/hooks/*`, `.beads/metadata.json` vs `~/.beads/config.yaml`, the extension's preflight checks.
**Revisit if.** A new namespace is added (e.g. a new orchestrator), or a protection is found declared in two places at once.
*Direction set 2026-10-14 (bw-nqdy, "Beadweaver owns the guardrails where work becomes durable"): lifecycle protections move from project Claude hooks to the extension and orchestrator as their verbs move.*

## Clean install: isolate dispatched sessions from `~/.claude`, detect the rest (2026-10-07, bw-jmec)

**Rule.** Dispatched and planner `claude -p` sessions launch with `--setting-sources project,local` plus a generated `claudeMdExcludes` for the user's global `CLAUDE.md`, so global hooks, commands, agents and allow rules don't leak into a customer's dispatched session. What can't be isolated (managed settings/CLAUDE.md, a shadowing command, bd store topology, a signed-out CLI) is detected in preflight and reported — never silently edited. The extension writes nothing under `~/.claude` or `CLAUDE_CONFIG_DIR`.
**Why.** Observed directly on claude 2.1.293: user hooks and `CLAUDE.md` fired, and a user allow rule ran, even under `--permission-mode dontAsk --allowedTools Read` — so the allowlist alone was not the whole policy, and a customer's global config could silently change dispatched behaviour.
**Rejected.** `--bare` and an empty `CLAUDE_CONFIG_DIR` (both log a subscription user out, and Beadweaver never handles auth); having the extension edit the customer's global config to fix a conflict (never offered, by design).
**Kind.** contract
**Applies to.** `src/dispatch/launcher.ts` (session launch flags), `docs/design/clean-install.md`, the preflight check.
**Revisit if.** A Claude Code upgrade changes `--setting-sources` behaviour (the clean-install check re-runs its probes on upgrade) or managed-settings behaviour becomes verifiable.

## The bead-workflow kit is project-owned and installed per repo (2026-10-07, bw-ftxd)

**Rule.** The author's whole bead workflow (claim/release/abandon/stop/close/merge hooks, worktree confinement, the repo/store/bead-id guards, `/bead`, `/plan-epic`, `/ready-beads`, the `independent-check` agent, the CLAUDE.md policy section) is owned by this project, sourced once in `kit/`, and copied by an installer (`scripts/kit/install.js`) into each repo that opts in — not installed globally in `~/.claude` for every session on the machine.
**Why.** User's explicit call, reversing bw-fvh/bw-c5g's "global, so every project gets it for free": reaching every session on the machine was the earlier decision's counted benefit, but for any project that doesn't use this workflow it's a cost — those projects inherited hooks, commands and policy text written for a workflow they never asked for.
**Rejected.** Moving only the project-specific label convention and leaving the rest global (the original bw-akka audit's narrower framing): rejected because the same "pollutes other projects" objection applies to the guards too, not just the label. Plugin delivery (`--plugin-dir`): plugin hooks are untested under session isolation and the marketplace path is machine-specific; revisit if `bw-ymxw` shows plugins work under dispatch.
**Kind.** contract
**Applies to.** `kit/`, `.claude/kit/` in every installed repo, `scripts/kit/install.js`, `.claude/kit/config.json` (`idFormat`, `dispatchHumanLabel`).
**Revisit if.** `bw-ymxw` demonstrates plugin hooks work under `--setting-sources project,local`, making plugin delivery viable.
*Superseded in part 2026-10-14 (bw-nqdy, "Tool and workpiece"): the kit stays project-owned with its source in `kit/`, but sessions will load it from a pinned tool install, not from a tracked `.claude/kit/` copy in each repo. Until that install exists, this rule stands. bw-rcxh closed on 2026-10-14 with install drift and the missing `POLICY.md` import deliberately left unfixed, for this reason.*
*Revisit condition met; plugin delivery adopted 2026-10-14 (bw-nmde, the user's decision on bw-ymxw's evidence). bw-ymxw live-tested five things and none was a blocker:
- `--resume`;
- a custom session command;
- interactive launch;
- the plugin's own `PreToolUse` hook firing and denying under `--setting-sources project,local`;
- a `plugin/` directory packaging into the `.vsix` and resolving by absolute path (`docs/design/clean-install.md`, branch `bead/bw-ymxw`, not yet merged).
So the kit reaches sessions Beadweaver launches as an extension-bundled plugin loaded with `--plugin-dir`, and the "pinned tool install" of "Tool and workpiece" is that plugin inside the installed VSIX. Limit: only sessions Beadweaver starts get `--plugin-dir`. Manual sessions keep the in-repo `.claude/kit/` until they are retired, which the user intends.*
*Superseded in part 2026-12-09 (bw-ktzf): the in-repo `.claude/kit/` is no longer tracked, and manual sessions are not retired; they keep the project hooks, from an untracked install. See [The installed kit is per-machine and untracked](#the-installed-kit-is-per-machine-and-untracked-2026-12-09-bw-ktzf).*

## Decision logs merge with git's `union` driver (2026-10-11, bw-xxru)

**Rule.** `.gitattributes` marks `docs/decisions/*.md` `merge=union`, so a rebase or merge always keeps both sides' appended lines instead of writing conflict markers. Trade-off accepted: if two branches edit the *same existing lines* of one entry, `union` silently keeps both versions instead of stopping — read a merged entry carefully when two beads might amend the same decision.
**Why.** On 2026-10-11, 8 of 9 bead branches waiting to merge conflicted with `main`, and 7 of those conflicted only in these append-only files, where the right resolution is always "keep both." Fixing it structurally removes a recurring merge-queue bottleneck rather than retrying a losing race.
**Rejected.** One file per entry with a generated index: removes the shared file (and its conflicts) but reorganizes every existing link for a problem one `.gitattributes` line solves.
**Kind.** contract
**Applies to.** `docs/decisions.md` and its archive, `.gitattributes`, `bd-merge.js` (needs no change).
**Revisit if.** A duplicated or interleaved entry turns up after a merge, or entries start being inserted mid-file rather than appended.

## Coverage via c8, no enforced threshold yet (2026-10-06, bw-cwxg)

**Rule.** `npm run test:coverage` runs the Mocha suite under `c8` (reads V8's built-in coverage via `NODE_V8_COVERAGE`), uploaded as a CI artifact on every run (`if: always()`). There is no enforced minimum-coverage threshold.
**Why.** Chose c8 over `nyc`/`istanbul` because it needs no instrumentation hook inside the Electron extension host — it works unmodified against the suite's existing `tsc`-compiled output and source maps, where `nyc`'s require-time instrumentation would have to run inside a spawned subprocess it doesn't control. No threshold because there's no evidence yet (a slipped regression, a flaky-coverage incident) that a hard gate is worth the false-positive risk of blocking merges.
**Rejected.** `nyc`/`istanbul` (needs a Babel/ts-node instrumentation hook incompatible with the Electron test host); an enforced threshold now (no evidence it's needed yet).
**Kind.** contract
**Applies to.** `package.json` (`test:coverage`), `.c8rc.json`, `.github/workflows/ci.yml`.
**Revisit if.** Coverage visibly regresses without anyone noticing from the artifact alone.

## bw-demo workspace isolation: a fresh workspace per run; the lock stays for the shared one (2026-10-09, bw-vhyy + bw-evtx)

*Folds bw-vhyy (the original lock) and bw-evtx (which supersedes it for automated runs, two days later).*

**Rule.** Automated demo/test runs each get a fresh, isolated bw-demo-shaped workspace built from a committed fixture (`scripts/demo-workspace.js`), with their own debug port, VS Code storage and extension package — never a copy of the shared, changing `~/source/bw-demo`. The shared workspace itself is still serialised by an exclusive-create file lock (`scripts/demo-lock.js`) for runners and manual use that target it directly.
**Why.** bw-vhyy's lock fixed one race (concurrent reseeds of the shared workspace corrupting each other) but only by queuing runs, which became the bottleneck once several test sets needed to run in parallel; bw-evtx's fresh-workspace-per-run avoids the race by never sharing state rather than by serialising access to it. The lock's original objection to a copy — a copy taken mid-reseed has the same race — doesn't apply to a workspace built from a static fixture, which nothing else writes.
**Rejected.** Dropping the lock entirely once fresh workspaces existed: rejected because manual/direct use of the shared workspace still needs it. Copying the live `~/source/bw-demo` per run (bw-vhyy's original alternative): has the mid-reseed race bw-vhyy itself identified.
**Kind.** contract
**Applies to.** `scripts/demo-workspace.js`, `scripts/demo-lock.js`, `scripts/clean-install/run.js`, every extest-driven demo/test script.
**Revisit if.** Queueing on the shared-workspace lock becomes the bottleneck again (then give the shared workspace fresh-copy treatment too), or parallel runs collide on a resource not yet isolated (ports, storage, extensions dir were the three found so far).

## Command names are `bw`-prefixed and checked before launch (2026-10-05, bw-gmak)

*Amended 2026-10-24 (bw-pyyk): `/bw-plan-epic-draft` is removed, which reverses bw-mxyh's draft-gated planning ([archive entry](decisions/archive/process.md#draft-gate-the-planning-variant-is-plan-epic-draft-not-a-same-named-override-2026-10-04-bw-mxyh)). Planning an epic in chat, where the human sees every proposed bead and confirms the set once, already is the approval; the Drafts view then asked for the same approval a second time, blind (id, title and type only, `src/views/draftsHtml.ts`), so a human could not tell reviewed beads from unseen ones, and the copy had drifted from `/plan-epic`. `/bw-dispatch` is now the only shipped command; the rule below holds for it unchanged. Nothing else in the product creates `draft` beads; the label, the Drafts view and Approve stay, dormant, until bw-qktp removes the concept (it must keep any leftover `draft` bead out of dispatch). Rejected: keeping the command and showing descriptions in Drafts (fixes the blindness, still approves twice); keeping the draft gate as a hold for agent-filed beads (gate labels such as `needs-design` and `bd defer` already hold a bead, with a visible reason).*

**Rule.** The shipped commands are named `/bw-dispatch` and ~~`/bw-plan-epic-draft`~~ *(removed 2026-10-24, bw-pyyk)*, not `/dispatch`/`/plan-epic-draft` (no name can be made unshadowable, so the prefix only lowers the odds); `findCommandProblems` refuses a launch whose command is missing or has a competitor at user level, project skill level, or in a registered plugin, and warns once at activation ~~for both commands~~.
**Why.** A same-name test against real Claude Code (2.1.195) showed a project command is the weakest definition — user commands, user skills and project skills all beat it, and a plugin's bare name beat it in some runs and not others with identical setup — so `/dispatch` could be replaced silently by anything a user had under that name, silently dropping the draft gate it enforces.
**Rejected.** Namespacing through a plugin (adds an install step, and plugin bare-name precedence was observed nondeterministic); an interactive-mode shadow probe (can't run non-interactively, so it detects nothing in the dispatched path that matters).
**Kind.** contract
**Applies to.** `src/dispatch/commandShadow.ts`, `src/dispatch/conventions.ts` (command name constants), `.claude/commands/bw-dispatch.md`.
**Revisit if.** Claude Code adds a namespacing mechanism that actually prevents shadowing, or the global `/bead` command (outside this repo) is found to resolve the same way.

## Dispatch preflights the store bd will actually use (2026-10-07, bw-chny)

**Rule.** `checkStore` asks `bd dolt show --json` for the effective store and compares it with the repo's declared profile before every launch and once at activation; a mismatch blocks with a `store-unsafe` refusal (not a warning). Unparseable output or an unclassified failure does not block, so the check itself can't become the outage.
**Why.** This is rule 5 of the namespace placement rule (bw-akka): the extension is the only party positioned to ask bd for its effective answer and compare it against the repo's own declaration. The 2026-10-06 incident was seven concurrent sessions working against a store that had silently changed underneath them with nothing checking for it.
**Rejected.** Warning instead of blocking (the incident this exists to prevent is exactly the one a warning wouldn't have stopped); reading bd's `Notice: shared-server mode is enabled` stderr instead of a direct comparison (dropped on success by the adapter; not pursued since the direct ask-and-compare was simpler and sufficient).
**Kind.** contract
**Applies to.** `src/backend/storageProfile.ts` (`checkStore`), the `store-mismatch`/`engine-too-old`/`migration-pending` error kinds, every dispatch launch and extension activation.
**Revisit if.** bd changes `dolt show`'s machine-readable output shape, or a mismatch is seen that this check doesn't classify.

## Backend writes: free text on stdin, inert args, response read-back (2026-10-03, bw-rmar)

**Rule.** The backend's writes send free-text values (e.g. close reason) over stdin rather than argv, require argv-borne values to match an inert character set, and confirm success only by parsing bd's own JSON response — a disagreeing echo is `bad-output`, bd's exit-0 `[]` for an unknown id is `command-failed`.
**Why.** `execBd` runs through a Windows shell, so quoting arbitrary free text on the command line is unsafe; bd exits 0 for several known failure shapes, so the exit code alone proves nothing.
**Rejected.** Trusting argv quoting for free text (unsafe under cmd.exe); trusting bd's exit code as the success signal.
**Kind.** contract
**Applies to.** `src/backend` — every command that mutates a bead.
**Revisit if.** bd starts exiting non-zero for unknown ids. (Already widened once: non-inert metadata values now go via `--metadata @file`, confirmed against real bd.)

## Read path: embedded bd plus export snapshot, not a Dolt server (2026-10-05, bw-eyrh)

**Rule.** Display reads go through the exported `export.auto` JSONL snapshot (~1.4 ms) rather than a spawned `bd ... --json` per read (~425 ms) or a Dolt server + pooled SQL; writes, and anything the snapshot can't serve, stay on spawned `bd`.
**Why.** The spike measured all three on native Windows: server mode recovered reliably (auto-restart, no lost writes) but cost a separate dolt binary, a persistent 90–340 MB unmanaged process, version-skew backup incompatibility, and a port that changes every start — for no read-speed win over the snapshot. Rejected on cost, not robustness; that distinction isn't visible from the code.
**Rejected.** Per-call spawn (too slow); Dolt server + pooled SQL (2.6 ms, but adds an install and an unmanaged process for no speed gain).
**Kind.** contract
**Applies to.** `src/backend` adapter's read path; every panel/tree.
**Revisit if.** Dispatched runs show write queueing under embedded mode, a view needs sub-second freshness for writes made outside `bd`, or the snapshot grows too large.

## One shared snapshot read behind a read interface (2026-10-05, bw-bhmc.1)

**Rule.** All display reads go through one `SnapshotSource`/`SnapshotReader`, not per-panel `bd` calls; launch, takeover and verify keep their own fresh reads because they act on what they read; `ready` is read lazily per snapshot, not with every list.
**Why.** With every panel open, one `.beads` change cost 7+(open bead tabs) separate serialized `bd` calls, ~0.8 s each at measured size — a bottleneck the design hadn't yet picked a fix for.
**Rejected.** Deriving `ready` from the list on every refresh (the eventual goal, deferred to a later slice); keeping per-panel spawns (status quo being replaced).
**Kind.** contract
**Applies to.** Every panel/tree; `show` of a closed bead falls back to `bd show`.
**Revisit if.** The read path changes underneath (bw-gwze), or a surface needs a read the snapshot can't serve. (Measured 2026-10-05: ~3.3–3.7 s before → ~0.7–1.1 s after, on a 350-bead store.)

## The dispatch model derives readiness and held states from the list snapshot (2026-10-05, bw-bhmc.2)

**Rule.** `deriveDispatch` computes readiness, held state, staleness, needs-you membership and rank purely from the list snapshot (no `ready` set): any non-closed bead of any type is a blocker; held = a known `dispatch-*` label or `in_progress` with none; state precedence is deferred > draft > waiting > gated > ready; staleness falls back `updated_at` → `created_at`.
**Why.** The spec left these as prose or a now-superseded diagram; e.g. that an open epic a bead `blocks`-depends on does hold the waiter departs from the handoff's narrower "open work item" language — a tie-break decided during the build, not rereadable from the spec.
**Rejected.** The handoff's narrower "open work item" blocker definition; keeping `ready` as a snapshot field (§8's diagram, now superseded by §4.3).
**Kind.** contract
**Applies to.** `src/dispatch/model/graph.ts`, `src/dispatch/model/dispatch.ts`, every `DispatchItem`-based view.
**Revisit if.** The pinned test against real `bd ready` output shows drift, or a store trips the 50 ms slow-derivation warning.

## Storage modes: the snapshot read path stands, mode is detected not configured (2026-10-05, bw-gwze / bw-qscg / bw-srza)

**Rule.** The snapshot read path stands across all three storage setups (embedded, per-repo/shared Dolt server, remote service); storage mode is detected from `.beads/metadata.json`/`config.yaml` rather than configured, with a cheap, bd-spawn-free multi-root collision preflight that warns when two folders resolve to the same (server, database) under different project ids.
**Why.** The spike found the exported snapshot identical across all three modes, so bw-eyrh's "not a Dolt server" narrows to "lowest-cost default among supported modes," not a rejection of server modes; real hazards on this machine (prefix collisions, a globally-exported Dolt password, a shared server that doesn't auto-start, `SSL_CERT_FILE` ignored on Windows) need an early, cheap warning rather than an opaque read failure.
**Rejected.** Pooled SQL (no measured speed win, adds a driver, remote numbers unmeasured); configuring storage mode explicitly instead of detecting it from disk.
**Kind.** contract
**Applies to.** `src/backend/storageProfile.ts`, `src/backend/storageCollision.ts`, the `identity-mismatch` error kind.
**Revisit if.** A remote server is used over a real network, a trusted-CA TLS setup contradicts the findings, or snapshot reconcile cost on remote proves too high.
*Amended 2026-12-15 (bw-sjvf):* the first "Revisit if" trigger will not be pursued: Beadweaver does not set up or test a remote server over a real network (see [A bead store belongs to one person](#a-bead-store-belongs-to-one-person-2026-12-06-bw-vbsy12-epic-bw-vbsy)). Remote modes stay detected, not promoted.

## Dispatch tree slices 4–6: relaunch, epic bands, needs-you — built choices (2026-10-05/06, bw-bhmc.4/.5/.6, bw-aujf)

**Rule.** Relaunch is a `Launcher` method (not a second `launch`) restricted to session-lost or answered beads; hand-back (as first built) removes the dispatch label without reopening the bead; epic bands show only priorities holding an open epic; the Needs-you tree is exactly `model.needsYou`, widened to carry *stalled* and *merged-unverified* so the standalone Inbox tab could be retired.
**Why.** The design left each of these open (§4.6, §4.1/§4.2, Q2/Q11); each was resolved by a concrete build-time gap, not derivable from the spec text alone.
**Rejected.** A second `launch` entry point for relaunch (the ready-bead precondition doesn't hold for held beads); showing empty priority bands as drop targets; keeping the Inbox tab alive for categories the tree didn't cover (its answer/diff features turned out to already have command-based equivalents).
**Kind.** contract
**Applies to.** Queue, Sessions, Epics, Needs-you trees; `DispatchItem`/`NeedsYouKind`; Inbox tab (retired).
**Revisit if.** A needs-you category needs an action no generic row command already expresses. (Hand-back's "doesn't reopen" is superseded by the session-cap entry below.)

## Snapshot reads with a spawned-bd fallback, and the posted-model webview protocol built on it (2026-10-05/06, bw-kyww, bw-hhfj, bw-bhmc.7/.8/.10/.11)

**Rule.** The snapshot file reader is read only when `export.auto` is on (never enabled silently), treats `conditional-blocks` the same as `blocks` and `waits-for` as gating on every `parent-child` child of the target, and falls back to spawned `bd` on any doubt (missing/stale/unparseable file, a dangling edge, or a remote reconcile window). Every webview built on top of it (Dispatch panel, bead graph, epic map, sidebar strip) has the host post one full model on every store change; the host acts on a bead id only if it's present in the model it last posted — the same untrusted-page rule as bw-wmkt.
**Why.** bw-eyrh's snapshot read path only pays off if staleness is bounded and edge-type handling doesn't silently show a bead as ready when `bd ready` wouldn't — both required testing against real bd, not just reading the export format's docs. The one-posted-model protocol is what lets the panel's actions run safely without the page re-asserting branch/worktree facts.
**Rejected.** Auto-enabling `export.auto` (it rewrites a tracked config file — caught when a test run dirtied this repo's own config); deriving `ready` from `blocks` edges only, once `waits-for`/`conditional-blocks` turned out to need different semantics; hand-written DOM updates over Preact (would be rewritten once the graph needed incremental rendering anyway).
**Kind.** contract
**Applies to.** `src/backend/snapshotFile.ts`, `webview/dispatch/**`, `src/views/dispatchPanelModel.ts`.
**Revisit if.** bd changes the export row shape, a store relies on dependency types beyond `blocks`/`waits-for`/`conditional-blocks`, the shared Dolt server's schema-skew blocks live verification long-term, or a second webview needs the shared protocol extracted into a library.

## Gas City bridge: the user bead stays canonical, the city bead is a work order (2026-10-10, bw-puhq)

**Rule.** The user's `bw-` bead owns identity, spec, acceptance, dependencies, dispatch labels and terminal state; at sling the bridge copies it once into a city-store bead (the work order), links both ways, and only the bridge (from the Windows host) writes the user bead's labels, deriving them from the city bead and session list. The city bead closing just means the run ended; only verify/human-merge/merge-queue can close the user bead.
**Why.** `gc sling` refuses a cross-store route, so one shared store isn't available; this copy-once-and-link shape, with the user bead as sole recovery point on failure, resolves ambiguity the spike left open — not inferable from the spike data alone. Design only; nothing built yet.
**Rejected.** Continuous mirroring/syncing of both beads (added complexity, no established need); letting anything in the city close the user bead; a single store spanning Windows and the city (blocked by `gc sling`'s cross-store refusal).
**Kind.** contract
**Applies to.** The planned Gas City bridge, `U.gas_city_bead`/`C.bw_origin` metadata, `merge-gate.js`, the dispatch model's city read path.
**Revisit if.** bw-jwcu shows routing can bridge cleanly, the still-proposed lifecycle entry (bw-qygp.1) is rejected, or the rig-add spike shows the work can't reach a branch Windows can verify.
*Under test 2026-10-14: bw-dtsm checks whether one canonical store per project (the Gas City-managed rig store) can replace this bridge. The user is open to dropping separate stores if it passes. Not decided.*

## Show the dispatch permission policy once, before the first Sling (2026-10-13, bw-cgns)

**Rule.** Before a Beadweaver installation's very first dispatch, show a popup explaining what a dispatched AI session can do without asking (everyday git/npm/build commands) and what it will never do on its own (git push, git merge, bd close) — everything else, it asks first. If you click away instead of Continue, the dispatch doesn't start. Once you've seen it and clicked Continue, it won't ask again.
**Why.** This policy already existed and already governed every dispatched session, but nobody was ever told about it before it kicked in.
**Rejected.** Showing it every time (needless, once you've already agreed); a settings toggle you'd have to find and turn on yourself (easy to miss, more setup than a popup).
**Kind.** contract
**Applies to.** `src/dispatch/actions.ts`, `src/dispatch/permissions.ts`, `src/extension.ts`, `src/views/dispatchCommands.ts`.
**Revisit if.** The policy itself changes (a new always-allowed or always-refused command) in a way worth telling people about again.

## One gate, two runners: verify and land are deterministic code with a headless entry point (2026-10-14, bw-nqdy)

*Flagged for human review: written by a standalone bead (bw-nqdy), not by `/plan-epic`.*

**Rule.** Verify (rerun the gate commands, check the handoff's evidence) and land (squash onto `origin/main`, push, record `merged_commit`, close) are deterministic code that can run without VS Code. Lite's extension host calls them in-process, and stays the lifecycle owner while VS Code is open (bw-pswy). On Gas City, an exec order on the controller calls the same entry point. The merge path is a per-project setting: the local queue (the default) or a pull request (Gas City's `mr` strategy plus CI). No LLM decides whether work lands.
**Why.** Gas City's stock gate is an LLM, the Gastown pack's refinery:
- When no gate commands are configured, it reads them from `CLAUDE.md` in the branch under test.
- When tests fail, it decides by agent judgment whether the branch caused it, and merges anyway if it calls the failure pre-existing.
- It spends an LLM turn every time it wakes while idle.
Gas City orders can instead run a plain script on the controller with no session. So one implementation can serve both backends, rather than two gates that drift apart. Evidence: bw-dtsm's design field (gascity-packs `gastown/formulas/mol-refinery-patrol.toml`, gascity `internal/orders/`).
**Rejected.** The refinery as the gate (above). `mol-review-quorum` (two LLM reviewers plus an LLM synthesis step, described upstream as a scaffold). A second, Gas City-only implementation. A detached owner process for Lite (declined, bw-pswy).
**Kind.** contract
**Applies to.** `src/dispatch/verify.ts`, `src/dispatch/verifyWorkspace.ts`, `src/dispatch/mergeQueue.ts`, `src/dispatch/mergeBatch.ts`, `src/dispatch/mergeGit.ts`, `src/extension.ts` (wiring), and the future pack's orders. Refines "Reconcile from durable facts" above.
**Revisit if.** Gas City ships a configurable deterministic landing gate; or the order runner's limits (no event payload, 300 s default timeout, no retries) can't fit a full verify.

*Amended 2026-10-23 (bw-jmqz, decision screen; recorded by bw-cfxe): the human's decision at Merge and Stuck is made on one screen, and these rules bind it:*
- *The screen shows every check result, including failures with their detail. It never summarises a failed deterministic check away.*
- *Merge is not offered while a deterministic check has failed; a failed bead gets recovery verbs (Retry, Send back, Take over, Set aside) instead. Relaxing this is a lifecycle setting (bw-gzte), not a change to the screen. Why: a Merge button beside a red check makes the human the gate's override, which is the LLM-judges-the-failure behaviour this entry exists to avoid.*
- *Accept and defer moves a `[review]` criterion to a follow-up bead and never waives it. `review_approval` still lists every `[review]` criterion and maps each deferred one to the new bead's id.*
- *A rejection is recorded (`review_rejection`: criteria, reason, who, when) before the session is resumed, not only sent back.*
*Spec: [Decision screen](design/conventions.md#decision-screen-bw-jmqz5).*

## Backend choice is explicit; a bead finishes on the backend that launched it (2026-10-14, bw-nqdy)

*Flagged for human review: written by a standalone bead (bw-nqdy), not by `/plan-epic`.*

**Rule.** Which backend runs a project's new beads is a setting the user chooses. Detecting a reachable city only suggests a switch: one notice, with Switch and Not now. Each bead records the backend that launched it and finishes there. Switching sends new work to the new backend while running work finishes on the old one. A bead whose backend is unreachable shows as "Runner offline", with Wait or Retry here, and is never relaunched elsewhere automatically. Views, states and verbs are the same on both backends.
**Why.** User direction (2026-10-14): moving between Lite and Gas City must be smooth, quick, and make sense to customers. Picking by reachability is smooth but silent. Stopping WSL would change who runs beads with nothing shown, and customers couldn't explain why a bead behaved differently.
**Rejected.** The v2 spec's auto-pick, "Gas City when a supervisor is reachable, else lite" (`docs/design/source/technical-design-v2.md:112`), superseded here. Moving running beads between backends (a session can't move; Retry, from the bead's pushed branch, is the explicit verb).
**Kind.** contract
**Applies to.** `docs/design/architecture.md`, `docs/design/product.md`, bw-hs8.6, `src/dispatch/preferences.ts`, and the dispatch model (a per-bead backend field, not built).
**Revisit if.** Users show they want automatic failover and accept its surprises.

## On Gas City, follow Gas City's model: pull work, read native state, one interaction shape (2026-10-14, bw-nqdy)

*Flagged for human review: written by a standalone bead (bw-nqdy), not by `/plan-epic`.*

**Rule.** On the Gas City backend, Beadweaver shapes what agents may pick up rather than pushing each bead:
- Eligibility and budget are a pack `work_query` and `scale_check`. Both are needed: `work_query` filters only at claim time, and `scale_check` drives how many sessions start.
- The cockpit derives its states from Gas City's own fields, `/v0` API and event stream, instead of mirroring them into `dispatch-*` labels.
- Permission prompts and questions use Gas City's pending-interaction shape (request id, kind, prompt, options; answered with `respond`). Lite's permission broker adopts the same shape, so Needs You handles one shape for both backends.
Beadweaver's own logic ships as a pack (prompt, formula, orders, scripts), never as a patch to Gas City.
**Why.** Fighting Gas City's pull model and duplicating its state is what makes a bridge need two writers per field. The research for bw-dtsm found a native home for each piece: `work_query` parsing in gascity `cmd/gc/cmd_hook.go`, and the pending-interaction API in `internal/api/`, which Gas City's own dashboard uses. This also matches the standing view that Beadweaver's value is UX and policy, not orchestration.
**Rejected.** Slinging each bead from the cockpit and mirroring state into labels (the bw-puhq bridge's write side, now held behind bw-dtsm). A Beadweaver-only ask channel for Gas City sessions.
**Kind.** contract
**Applies to.** `src/backend/types.ts` (session control and pending interactions join the interface), `src/dispatch/permissionBroker.ts`, `src/dispatch/model/dispatch.ts` (state derivation per backend), `pack/` (not built), bw-hs8.4, bw-hs8.5.
**Revisit if.** bw-dtsm shows the store must stay split (the bridge's write side then returns, for the store only, not for state); or free-text questions, which Gas City's tmux runtime doesn't detect, need a channel of their own.

## On Lite, match Gas City where it doesn't block our desired workflow (2026-10-14, bw-nqdy)

*Flagged for human review: written by a standalone bead (bw-nqdy), not by `/plan-epic`. Added at the user's request (2026-10-14).*

**Rule.** When Lite needs a concept Gas City already has (a data shape, a name, a state, a config key, a lifecycle step, an output format), Lite adopts Gas City's version. It diverges only where matching would block a workflow Beadweaver deliberately wants, such as:
- Lite running natively on Windows with no daemon (bw-pswy);
- the deterministic gate rather than an LLM refinery;
- explicit backend choice;
- the human approving at Merge.
Each divergence is explained where the divergent thing is defined.
**Why.** User direction (2026-10-14): moving a project from Lite to Gas City should be smooth and make sense. Every concept Lite names or shapes differently is something a customer relearns at the switch, and something the Gas City backend must translate. Matching costs little when it's chosen while building, and avoids a second vocabulary that drifts. Already chosen this way:
- Gas City's pending-interaction shape for Lite's permission broker;
- `work_query`'s output format for `bw eligible`;
- pack-import pinning as the model for promotion.
**Rejected.** Designing Lite independently and translating at the Gas City boundary (two vocabularies, and two writers per field wherever state crosses). Copying Gas City wholesale, including where it blocks the desired workflow (the cases listed above).
**Kind.** contract
**Applies to.** Lite's dispatch conventions (`docs/design/conventions.md`), new shapes and names in `src/dispatch/` and `src/backend/types.ts`, and new settings. It is the Lite-side counterpart of "On Gas City, follow Gas City's model".
**Revisit if.** Gas City changes a shape Lite adopted in a way that would churn Lite users; or a Gas City concept fits Lite badly enough that matching costs more than translating.

## Phase events are bead comments, not a local file (2026-10-18, bw-ajwn)

**Rule.** Phase and step events are stored as bw-event bead comments (src/dispatch/events.ts), never in a local JSONL.
**Why.** They sync with the bead through Dolt and read the same on every backend; a local file is invisible to Gas City and other machines.
**Rejected.** A JSONL in the main checkout like test-results/runs.jsonl: local-only, unsynced.
**Kind.** contract
**Applies to.** events.ts, kit/scripts/bw-phase.js, timeline.ts.
**Revisit if.** Comment volume (about 20-40 per bead) measurably slows bd reads or the snapshot.

## Self-reported phases are never verification evidence (2026-10-18, bw-ajwn)

**Rule.** Every timeline entry carries source reported|observed; only observed entries (test runs, verify, merge steps) may count as evidence, and verify.ts ignores reported ones.
**Why.** A capable agent could plausibly cite its own "Green 3.2" as proof that AC 3 passes; the agent is not the trust base.
**Rejected.** One undifferentiated event stream.
**Kind.** contract
**Applies to.** timeline.ts, verify.ts, the bead timeline view.
**Revisit if.** Agent phase reports become independently checked (e.g. a hook confirms each Red had a failing run).

**Amended 2026-12-08 (bw-tbws, epic bw-xtbk; approved by the user at planning).**
**Rule.** A run the agent starts in its own session is shown to the user and never counts as verification evidence, even when Beadweaver's wrapper recorded its true exit code and full log. Build and tests and Re-check never skip or shorten their own run because a session run passed.
**Why.** The agent chooses what to run, when, and on which state of its worktree; a recorded pass says the command passed there, not that the merged result passes. The record makes the run trustworthy as a fact about the session, which is exactly what makes it tempting to reuse.
**Rejected.** Letting a passing session run on the same tree stand in for Build and tests (saves minutes per bead; moves the trust base into the session).
**Kind.** contract (a one-way door: a trust boundary)
**Applies to.** `src/dispatch/verify.ts`, `src/dispatch/mergeQueue.ts`, the kit's session wrapper, the Runs list and Merge screen wording.
**Revisit if.** Sessions run in a sandbox whose tree Beadweaver itself builds and hashes.

## Promote build versioning: committed MAJOR.MINOR.0, patch is a commit count, sha stamped separately (2026-10-19, bw-tmhq)

**Rule.** main's package.json always holds MAJOR.MINOR.0, bumped by hand only at milestones. `npm run promote` rewrites a throwaway build's (never committed) package.json version to MAJOR.MINOR.N, where N = `git rev-list --count` of the commit being promoted -- an ordinary, monotonically increasing integer, never the commit hash. The full sha is stamped separately, as `beadweaverBuildCommit` in that same package.json, and is what `promoteTo` later verifies the installed extension actually carries before recording the promote (merged with bw-hcrk's independent fix for the same bug: `--force` on every install, and resolving `code.cmd`'s absolute path on Windows so a bare `code` can't resolve to the GUI launcher).
**Why.** Committing a version bump on every commit would make every concurrent bead branch conflict on the same package.json line at merge. VS Code also requires the packaged `version` field to be strict 3-part numeric semver, so the sha could not live there even if we wanted it to.
**Rejected.** Bumping and committing MAJOR.MINOR.PATCH on every commit (merge conflicts across concurrent branches). Encoding the sha (or a shortened form) into the version string (not valid semver; VS Code would refuse or behave unpredictably).
**Kind.** contract
**Applies to.** scripts/promote/lib.js (promoteTo, computeBuildVersion, stampBuildCommit, verifyInstalled, extensionId); package.json's committed version; src/dispatch/toolVersion.ts (tool.json's recorded version, shown in the status bar).
**Revisit if.** VS Code starts accepting non-numeric version segments, or the build/install pipeline moves off VS Code's extension-packaging constraints.

## Integration failures go to the bead's own session first; a changed diff is re-approved (2026-10-24, bw-eptd.8, D3 of epic bw-eptd)

**Rule.** A rebase conflict or a test failing only once the branch sits on current `main`, found by the merge queue, goes to the bead's own session (`sendMergeFix`, C4's mechanism: typed into the live session or resumed in a hidden terminal) under its own budget, `beadweaver.lite.mergeFixRetries` (default 2), before the human sees it. The queue leaves a conflicting rebase paused in the bead's worktree and relabels `dispatch-merging` -> `dispatch-running`. The session's fresh handoff goes through verify to `dispatch-needs-merge`, so the human approves the changed diff with Merge again; nothing lands straight from a fix. A spent budget leaves `dispatch-waiting`, `waiting_reason` `conflict`, `failure_reason` naming the files or tests. Dispatched sessions may run exactly `git -c core.editor=true rebase --continue` to finish that rebase without asking.
**Why.** The RCA of 2026-10-12..19 (epic bw-eptd): 27 rebase/squash conflict and 17 post-rebase test-failure episodes, about half of all Failed beads, each answered by a human typing some form of "rebase and try again". bw-hvjk's context-free `claude -p` resolver failed both conflicts it met on 10-19 (bw-nzzt.3, bw-ajwn.6); bw-nzzt.3's own session resolved its conflict as soon as it was asked. The session that wrote the code has the context; a resolution is still a semantic change the human never saw, so it comes back for approval.
**Rejected.** bw-hvjk's context-free resolver (removed with its settings and permission set; it lacked the context and failed in practice); landing an auto-resolved diff without re-approval (an unreviewed change reaches `main` on the strength of a re-run alone); the session fetching and rebasing by itself (needs `git fetch`/`git rebase` allowed broadly; the queue already knows the base and leaves the rebase paused, so one exact command suffices); sharing `verifyRetries` as the budget (a verify retry and an integration fix are spent on different things).
**Kind.** contract
**Applies to.** `src/dispatch/mergeQueue.ts` (`integrate`, `sendBack`, `fixInSession`), `src/dispatch/retry.ts` (`sendMergeFix`, `mergeFixPrompt`), `src/dispatch/permissions.ts` (`REBASE_CONTINUE`), `beadweaver.lite.mergeFixRetries`, `conventions.md#integration-failures-go-to-the-beads-session-bw-eptd8`.
**Revisit if.** Sessions routinely spend the budget on the same conflict (the session lacks something the human has); a re-approval proves pure ceremony for trivial resolutions (e.g. lockfile-only), which would argue for landing those directly; or a post-rebase test failure that waits as `conflict` needs Merge with override, which today requires `checks-failed`.

## A claimed bead confines only its own repo and the repos it declares (2026-10-25, bw-hvct)

**Rule.** The claim guard's worktree confinement, including creating a bead worktree on first touch, applies only to two kinds of repo: the bead's own repo (the one whose Beads store holds it, which the merge queue manages), and repos the bead lists in its `git_declared_repos` metadata. Any other git repo a session touches gets no confinement and no worktree: a test workspace such as bw-demo, a scratch repo, another project. The rule that keeps sessions out of another bead's recorded worktree is not scoped. It applies wherever that worktree lives.
**Why.** Inferring a bead's scope from whatever path the session touched (machineTranslate-0pdg.19, `kit/POLICY.md` "Multi-repo worktree isolation") came from a project whose beads really did span repos. Here, almost every second-repo worktree recorded on any bead was a mistake (checked 2026-10-24): bw-demo about 8 times, a per-run demo copy, trip-split, four scratch repos, and one worktree nested inside another. The exception is `~/.claude`, from before the kit moved into the repo (bw-ftxd). These mistakes blocked reads and test runs in bw-demo, left stray worktrees behind, and broke `bd-merge.js` when a bw-demo reseed deleted one (bw-hahj). The guard already knows the bead's own repo. It cannot know whether the bead means to change another repo, so the bead has to declare it. Accepted cost: in a repo the bead hasn't declared, a manual session's edits are limited only by Claude Code's own permissions. Dispatched sessions keep their launch-scoped edit rules.
**Rejected.** A kit-config allowlist of test workspaces (built first on this bead): it fixes bw-demo and leaves every other accidental repo. Skipping worktree creation only for read-only commands: it needs a shell parse, which this guard already rejected as brittle. Keeping discovery and sweeping stray worktrees afterwards: it treats the symptom.
**Kind.** contract
**Applies to.** `kit/hooks/bd-claim-guard.js` (`inProjectScope`, `declaredRepos`), `kit/POLICY.md` "Multi-repo worktree isolation", the `git_declared_repos` metadata key.
**Revisit if.** Beads here routinely need to change a second repo and declaring it each time becomes the friction, or confinement moves out of session hooks into the extension (the bw-nqdy direction).

## A handoff enters Verifying at once; the system's next step is always shown (2026-10-25, bw-xncg)

**Rule.** A handoff moves the bead to dispatch-verifying in the same write as handoff_at. The bead leaves Verifying only for Ready to merge, for its own session to fix something (shown as Working · fixing ...), or for Waiting on you with the reason verification failed or could not start. Waiting on you means only the human can act; anything the system will do next shows as the system's step.
**Why.** User, 2026-10-25: the sidebar has to lead, not lag; when they finish something they need to see at once that the system has picked it up. bw-uczr.15 sat in Needs you through a handoff, a verify and a conflict the system could have handled itself.
**Rejected.** A display-only Verifying inferred from verifyOwed (a guess the store does not record, which every surface would have to re-derive); a separate "preparing for verification" state (overkill); leaving conflicts to the merge step only (the human approves a diff that then bounces).
**Kind.** contract
**Applies to.** kit/hooks/lib/handoff.js, src/dispatch/{verifyWorkspace,sessionEndChain,retry,reconcile}.ts, conventions.md. Refines bw-eptd.6's fresh-handoff rule: the trigger stays verifyOwed; the handoff now also moves the label.
**Revisit if.** "Could not start" failures turn out common (beads handed off with no window open), or double verifies across windows persist despite the claim.
**Built (bw-xncg.1).** `labelChange` in kit/hooks/lib/handoff.js is the one rule both writers (scripts/dispatch/handoff.js, kit/hooks/bd-submit.js) apply in the handoff's own `bd update`: every dispatch-* label is replaced by dispatch-verifying; a held bead (`hold`) or one carrying dispatch-merging, -parked, -queued or -cleanup-pending (reconcile.ts `NOT_VERIFIABLE`) keeps its labels, and a bead with no dispatch-* label is not pulled into the lifecycle. This reverses the lifecycle entry's earlier rejection of "reusing `dispatch-verifying` directly from Submit": the grace-period worry no longer holds, because `verifyOwed` already counts a dispatch-verifying bead as owed a verify (reconcile.ts:155), so the reconciler's verify-handoff rule and its grace treat it exactly as a fresh handoff.

## A close-out report is a dated file in the repo; the epic's `closeout_report` metadata names the newest (2026-10-31, bw-msxj.4)

**Rule.** An epic's close-out report is saved as `docs/closeouts/<epic-id>/<stamp>.md`, its images as `docs/closeouts/<epic-id>/<stamp>/<image>`, where `<stamp>` is the UTC save time `YYYY-MM-DDTHHMMSSZ` (e.g. `2026-10-31T061648Z`). A re-run writes a new stamp and never edits or deletes an earlier report. The epic's metadata key `closeout_report` holds the repo-relative path of the newest `.md`, set only after the files are written and then read back. A fresh session resumes from that key alone.
**Why.** The report is judged by a human over days and must survive a closed panel and a new session, so it lives in the repo (reviewable, diffable, kept with the code it is about) and the bead store holds only a pointer. A timestamp rather than a bare date keeps two runs on one day apart without a collision suffix; it has no colons because a file name must be valid on Windows (the development platform), and its characters fit the `[A-Za-z0-9._:/@+-]` that `bd update --set-metadata` accepts as a plain string.
**Rejected.** A date-only name with a `-2` suffix on collision (the user chose the timestamp, 2026-10-31: the name alone then says when); keeping the report only in the bead store (a long markdown body with images does not fit metadata, and is not reviewable); overwriting one `latest.md` (loses the earlier case a human already read).
**Kind.** contract
**Applies to.** `src/closeout/reportStore.ts` (`META_CLOSEOUT_REPORT`, `CLOSEOUT_DIR`, `saveReport`, `readReport`), `docs/design/closeout.md` "Report store", and every later close-out bead that writes or reads a report (the reasoners, the panel, Discuss, the close verb: bw-msxj.7, .8, .9, .11).
**Revisit if.** Reports grow large enough that committing images bloats the repo (move images out, keep the pointer), or a second report per epic per second is ever needed.

## Session signals: presence follows the process, health follows the session (2026-11-01, bw-djvs)

**Rule.** A bead's session presence (live / ended / none / unknown) is derived from whether an agent process is reachable, never from the bead's work phase; health monitoring (stalled, no-commit, over-spend) attaches to a live session in a work-expecting state, not to the `dispatch-running` label, and judges "stalled" and "no-commit" from one activity measure: the session transcript's mtime plus the session file's busy/waiting/idle status.
**Why.** Since bw-eptd.2 a dispatched session stays alive after its handoff until the bead lands, so a phase-derived badge says "ended" for verifying, awaiting-merge, failed and needs-input beads while Show session still reaches a live process; `sessionPresenceOf`'s own comment still carries the old premise. Monitoring keyed to the label stops at handoff even when the human resumes work in the kept-alive session, and the two current "activity" proxies (bead updatedAt + worktree mtime vs transcript growth) overlap, so a session thinking for a long time is flagged both ways. `bw-phase` comments do not bump `updated_at` (verified on bw-djvs), so updatedAt is blind to the best liveness evidence. The code does not state this binding: the phase switch reads as intentional, and a capable agent would plausibly "fix" a new state by adding it there. Evidence: docs/spikes/session-signals.md. Why no mechanism instead: the invariants test will carry the presence half once follow-up bead 1 lands, but the health half has none today. This is the contract between the dispatcher's facts and every view that shows the session badge or a health alert.
**Rejected.** Keeping phase-derived presence and patching each corner (as bw-hgxk did): every new state or post-handoff behaviour reopens the gap. Presence from the terminal registry only: misses sessions the human runs elsewhere, and a closed shell without shell integration still reads live. Keeping both stall measures: they double-flag a session that is reading or thinking. A hang timer on process status alone: the session file cannot tell hung from idle.
**Kind.** contract
**Applies to.** `src/dispatch/model/dispatch.ts` (`sessionPresenceOf`, `needsYouOf`), `src/dispatch/stall.ts`, `src/dispatch/stallAdapters.ts`, `src/views/dispatchTreeModel.ts` (badge and pill), `docs/design/dispatch-views.md`.
**Revisit if.** Claude Code's session file gains a field that separates hung from idle, or the session file stops being written, which would remove the process signal this relies on.

## A session whose status is `shell` is working, not waiting on the user (2026-12-08, bw-ktkn; reverses the "only `busy` is working" bullet of bw-bxru)

**Rule.** `attributeSessions` counts a live session whose Claude Code status is `shell` (its turn ended with a `run_in_background` job) as working, exactly like `busy`. The reconciler therefore reads it as `busy`: R8 moves a `dispatch-waiting`/`question` bead back to `dispatch-running`, and never moves a running one to waiting. `waiting` and `idle` stay not-working.
**Why.** bw-bxru ([archived](decisions/archive/product.md#session-liveness-and-activity-come-from-claude-codes-session-files-2026-10-06-bw-bxru)) kept `shell` out of working for two reasons: Claude Code's own session list shows it as idle, and `shell` had never been seen in a file. It was seen on 2026-10-31 (bw-pctd, bw-jztx.7). After the user answered a question, each session ran briefly, then ended its turn with a background test and waited for that job's task notification. The session is mid-work, woken by its own task, and nothing waits on the user. Only the short `busy` windows between tool calls moved those beads back to Running, so they stayed in Needs You. Claude Code's list is built for a person watching one chat; Beadweaver asks "is anything waiting on the user", and there the answer is no. A capable agent reading Claude Code's mapping would plausibly restore "only `busy`".
**Rejected.** Keeping "only `busy`" and relying on the reconciler to catch the `busy` windows (it can miss them, and a session can sit in `shell` for the whole test run); counting `idle` as working too (an idle session at its prompt does wait on the user, and the idle-grace stop detection needs it).
**Kind.** contract
**Applies to.** `src/dispatch/claudeSessions.ts` (`attributeSessions`), `src/dispatch/reconcile.ts` (R8 `session-waiting`/`session-busy`), `docs/design/conventions.md` (Claude Code's session files), `docs/design/dispatch-views.md`; every view that reads `working`.
**Revisit if.** A finished session is shown to keep reading `shell` while a leftover background job runs, so it stays Working with nothing left to do (the idle-grace stop detection does not see it); Claude Code adds a status that separates a background job from a leftover one.

## Stealth lands by pull request; the queue never pushes main (2026-10-30, bw-dfsv)

**Rule.** In Stealth, Merge squashes onto fresh origin/main, pushes one neutrally named branch and opens a PR via gh; no bead id appears in the branch name, commit subject or PR body; the bead is done when the PR merges on the host.
**Why.** In a team repo main is protected and reviewed, and the team must see only an ordinary PR; the bead id in the subject was also the queue's self-heal key, so that lookup moves to the PR branch.
**Rejected.** Local-only squash with no push (work never reaches the team); pushing main (visible, usually forbidden).
**Kind.** contract
**Applies to.** mergeGit, mergeQueue, prLanding, the dispatch lifecycle (new PR open state).
**Revisit if.** Hosts other than GitHub are needed, or a whole-team mode wants the queue to push main again.

## There is no draft state: planning in chat is the approval, and a leftover `draft` label stays a hold (2026-11-02, bw-qktp)

**Rule.** The Draft state, the Drafts view and Approve are removed; a bead's hold comes from gate labels (`beadweaver.dispatch.gateLabels`), `human-only` or `bd defer`. `draft` is an ordinary user label, but `checkEligibility` still refuses a bead carrying it (`RETIRED_HOLD_LABELS`), so it reads as Gated until a human removes the label.
**Why.** After bw-pyyk nothing creates draft beads (the human's yes to the plan in chat already is the approval), and Draft duplicated gate labels and `bd defer`. The refusal is kept because existing stores (user repos, bw-demo, the demo seeds) still carry `draft` beads, and the launcher, the wait queue and `bw eligible` read `checkEligibility` without `gateLabels`: dropping the refusal, or only adding `draft` to the default gate labels, would make those beads dispatchable silently, and an explicit `gateLabels` setting would bypass the second.
**Rejected.** Adding `draft` to the default gate labels (bypassed by any explicit setting; the launcher and CLI ignore gate labels); a one-time relabel of existing stores (writes to stores Beadweaver does not own); keeping the state and view (a second, redundant hold).
**Kind.** contract
**Applies to.** `checkEligibility`, the dispatch model's states, the bead menus and inspector, the Drafts view (gone).
**Revisit if.** No store anyone runs still carries a `draft` label (then `RETIRED_HOLD_LABELS` can go), or a first-class "proposed by an agent" state is wanted again.

## What has landed is a local ref the queue owns; origin is a mirror (2026-11-02, bw-cquk)

*Epic bw-mjzh; design in [main-authority.md](design/main-authority.md). Amends the merge-queue steps in [conventions.md](design/conventions.md#merge-queue-bw-rdcs6), which bw-mjzh.10 rewrote: the origin-first rule of step 2 and the "freshly fetched" reads of steps 1 and 3 and of R3 (bw-dath, bw-vwgq.1, bw-vftd), and the "only moves local `main` after the remote push succeeds" clause of [Launch, queue ranking, retry and merge](#launch-queue-ranking-retry-and-merge-run-one-at-a-time-serialized-on-durable-facts-2026-10-0307-bw-phfp-bw-1vx4-bw-rdcs2-bw-rdcs6-bw-rdcs5-bw-xbqu-bw-rdcs10). bw-upxw's "a refused fast-forward is a warning" stays true and becomes moot.*

**Rule.** What has landed is the local ref `refs/beadweaver/<main>`, owned by the merge queue and never checked out; origin's `main` is a mirror the queue pushes after every land and consults only on a rejected push, on a slow clock (`catchUpMinutes`), at activation, or on request. No read of landed state, and no store-change handler, poll tick or render, runs `git fetch` or `git ls-remote`. The queue never moves or reads the human's own `main`; a human working on a dirty `main` and pushing it by hand is supported.
**Why.** Origin became the authority by accident: the human's `main` is checked out and dirty, git cannot fast-forward past that, and each of four patches was right alone (bw-upxw warn instead of fail; bw-dath squash onto `FETCH_HEAD`; bw-vwgq.1 fetch before every reachability check; bw-vftd cut bead branches from a fetch). Their sum made every reader of "main" a network call. Measured 2026-11-01/02 (bw-ewsm): the reconciler fetched on every store change, `.git/FETCH_HEAD` rewritten 48 times in 85 s, 2,080 VS Code `git status` runs in seven hours (worst 15.3 s), seven closed beads retried forever. Each reversed decision was correct for the condition it met; this design removes the condition (the dependence on a checked-out, clean local `main`), so the fetches have nothing left to compensate for. Fixing bw-ewsm in place would leave the shape that produces the next one: every existing reader fetches, so the next reader will.
**Rejected.** Make local `main` the authority and ask the human to work on a branch (the first rule a one-person, one-clone project breaks); cache the fetch per pass and mark the failure terminal (removes this instance, keeps the shape); mirror the ref as a branch (it would be checkoutable and listed, which defeats the point; decided 2026-11-02).
**Kind.** contract
**Applies to.** `src/dispatch/mergeGit.ts` (`freshMainRef`, `land`), `src/dispatch/mergeQueue.ts`, `src/dispatch/verifyWorkspace.ts`, `src/dispatch/beadWorkspaces.ts`, `src/dispatch/reconciler.ts`, `kit/hooks/lib/git-workspace.js` (`resolveStartPoint`), `kit/hooks/bd-merge.js`, `autoRevert`; the forbidden-actions guard and the merge gate keep judging `main`/`master` on origin, unchanged. **As built (bw-mjzh.10):** `kit/hooks/bd-merge.js`, the pre-queue merge wrapper, was not moved onto the ref: it still fetches and rebases, but the merge gate denies it to Claude sessions by default and no session has run it since 2026-10-12, so bw-bzhd retires it instead. The metric is `git.network_calls_per_minute_idle` (`scripts/metrics/gitNetwork.js`, threshold 1, fed by `src/metrics/gitNetwork.ts`, which each git runner calls before it spawns): it counts network reads only (`fetch`, `ls-remote`, `pull`, `clone`; a `push` is a land or a handoff, work somebody asked for) as the busiest ten-minute stretch of the last 24 h in calls per minute, so the designed traffic (a catch-up every `catchUpMinutes`, default 5; a due cleanup job; a land's own fetch) stays far under 1 and a loop does not. A mechanism (a fake `run` that throws on `fetch`/`ls-remote`, and that metric) enforces the read side; the ownership of the ref is not visible in the code, so the entry stays.
**Revisit if.** Several machines land into one origin routinely enough that the catch-up replay (design §4.4, the diverged case) becomes the common path rather than the exception.

## Bead branches are append-only and nothing rebases; how a bead lands is a project setting (2026-11-02, bw-cquk)

*Epic bw-mjzh; design in [main-authority.md §4.8-4.9](design/main-authority.md#48-bead-branches-are-append-only-nothing-rebases). Amends the Git profile entry's bw-rkyk refinement (leased force-push, `git_pushed_commit`, "rebasing it is the documented way to update it"), the `rebase` verify check (and its rebase-onto-main step in the queue), and the guard rule `merge-into-bead` (bw-kmsq, `kit/hooks/forbidden-actions-guard.js`, `kit/POLICY.md` "A bead branch is never judged").*

**Rule.** A bead branch is append-only: it catches up with main by merging `refs/beadweaver/<main>` into it, never by rebase; verify tests `merge --no-ff` of the branch onto the ref (the tree a land produces), so what is tested is what lands; every push of a bead branch is a plain fast-forward. No step rebases a bead branch: not verify, the queue, the kit hooks, nor a session. **As built (bw-mjzh.6, bw-mjzh.7, bw-mjzh.10):** the catch-up's replay (design 4.4) does run `git rebase --onto` for `squash` lands, in a temporary detached worktree of the ref, because those lands are single commits that exist only on the ref and origin has never seen them; it rewrites nothing a bead branch or a recorded `merged_commit` depends on. When the lands to replay include a `merge` land, the catch-up merges origin's tip into the ref instead, since a rebase would rewrite the bead's own commits and the branch tip would stop being an ancestor of main. The rule is about bead branches, and the replay is the one rewrite, of the ref's own unpushed lands. The guard refuses `git rebase` on a `bead/*` branch and allows merging the ref in. How a bead appears on main is the project's `landStrategy` (`squash`, the default, or `merge`); the two share one code path with one switch at the commit step, and no code outside the land step may assume which strategy produced a `merged_commit` (it asks `isOnMain(tip)` or reads the setting).
**Why.** bw-rkyk's leased force-push and `git_pushed_commit` existed only to push branches the rebase had rewritten, and the same rewrite is why a rebased tree can differ from the three-way merge that lands (bw-fpmn had to compare trees afterwards). The finding that "a merge of main into a bead branch never helps" (bw-vzhd.13, bw-eptd.11) was true only under the rebase it now replaces: the rebase replays the pre-merge commits and reopens the conflict the merge commit resolved. Gas Town never rebases; its Refinery merges `--no-ff`, tests that result and pushes, so the submitted head stays in main's ancestry (`internal/refinery/engineer.go`, read 2026-11-02). Measured October: all 53 conflict episodes were two beads touching the same files in one lifetime; this changes how a collision is resolved (once, by merging), not whether it happens, so plan pools remain the prevention. The land strategy is a setting because projects differ on whether main wants one commit per bead or the branch's history underneath.
**Rejected.** Keeping the rebase and fixing its symptoms one at a time (the pattern of the four patches above); squash-only (provenance is weaker once the tested head is gone, accepted for `squash` as today and removed by `merge`); a land-strategy switch spread through verify, cleanup and metrics (the single-switch rule above is what keeps the two paths one pipeline).
**Kind.** contract
**Applies to.** `src/dispatch/branchPush.ts`, `src/dispatch/verifyWorkspace.ts` (the `rebase` check becomes `merge`), `src/dispatch/mergeGit.ts` (`rebaseOntoMain`, `land`), `src/dispatch/mergeBatch.ts`, `kit/hooks/forbidden-actions-guard.js` (`merge-into-bead` removed, rebase on `bead/*` refused), `kit/POLICY.md`, `.claude/commands/bw-dispatch.md` (the conflict instruction says merge), `src/settings/projectSettings.ts` (`landStrategy`), CLAUDE.md "Forbidden regardless of profile". The guard and tests are mechanisms for the rebase ban; the asymmetry with the superseded rule, and the single-switch rule for `landStrategy`, are not visible in the code.
**Revisit if.** A bead branch gains a second concurrent writer, or a project needs linear history on main with the branch's commits kept (neither strategy gives that).

## Settings are declared locally, in the repo or globally, and the repo layer is read from the landed tree (2026-11-02, bw-cquk)

*Epic bw-mjzh; design in [main-authority.md §4.11](design/main-authority.md#411-settings-user-project-local). Refines [Tool and workpiece](#tool-and-workpiece-the-running-beadweaver-is-a-pinned-install-the-repo-is-only-what-it-works-on-2026-10-14-bw-nqdy) (bw-nqdy), which put each project's settings in the tool install; the tool still loads from the pinned install.*

**Rule.** A setting may be declared in three files and resolves per field, most specific first: local (`~/.beadweaver/projects/<name>.json`), repo (`.beadweaver/settings.json`, committed), global (`~/.beadweaver/settings.json`), then the built-in default. The repo layer is read from the landed tree (`git show refs/beadweaver/<main>:.beadweaver/settings.json`), never from a working tree, so a session that edits the file changes nothing until that edit lands through the queue, and the re-check of that very bead runs under its base's settings. A setting that constrains what a session may do is never repo-settable: a repo value for it is ignored with a logged reason. **As built (bw-mjzh.9):** the list is `allowedCommands`, `intervalCommands`, `shadowTiers`, `queueRerun`, `testSlotLimit`, `testPriority` and `validations` (the code comments the group as "constrain a session, or run on the host unattended: local and global only"), plus `sessionCap`, which is VS Code's `beadweaver.lite.maxSessions` and so is no field at all (`src/settings/settingsLayers.ts` `FIELDS`, `REPO_FORBIDDEN_EXTRA`). `bw settings show` prints each field with the layer it came from.
**Why.** Most settings vary by project and by machine (the human's call, 2026-11-02), and policy such as `landStrategy`, `mergePath` and the gate commands belongs next to the code it governs. bw-nqdy's reason stands: the tool must be immune to the work (2026-10-14: a merged kit change swapped live guards; an agent edited bw-demo's settings). Reading the repo layer from the landed tree keeps that immunity, because the only way to change a repo value is a land the human approved, and a constraint-widening setting stays out of reach since a merge alone would be its only review.
**Rejected.** One per-user file only (today; cannot carry project policy to everyone who clones); reading `.beadweaver/settings.json` from the working tree (a session could weaken its own gate or widen its own permissions); making every setting repo-settable (a landed change would widen the next session's permissions).
**Kind.** contract
**Applies to.** `src/settings/projectSettings.ts`, the CLI that shares it (`bw settings show`), the queue, verify and the launcher where they read settings; `.beadweaver/settings.json`.
**Revisit if.** A second constraint-class setting is wanted at repo level (it would need a review step stronger than a merge), or the landed-tree read proves too slow for the launcher's hot path.

## Gate policy resolves bead > local > repo > global > default, with a repo lock as a floor (2026-11-03, bw-uvke D1)

*Epic bw-uvke; schema and worked precedence in [gates.md](design/gates.md#gate-policy-schema-and-precedence). Builds on the layering above.*

**Rule.** Per gate, the effective entry comes from the most specific layer that declares it: bead, then local, then repo, then global, then the built-in default. A repo-layer lock `{minimum: <mode>}` sets a floor no lower layer can loosen below (a looser value is ignored, with a reason). Strictness order is human-before > human-after > sampled > automatic; among matching rules the strictest mode wins.
**Why.** The human's choice (2026-11-03) of VS Code-like layering with a team lock: an individual can tune their own checking, and a team can still guarantee that some point is never less than reviewed. Strictness is a total order so "loosen" and "tighten" are decidable, which the lock and D2 both need.
**Rejected.** Strictest-wins across layers (nobody can opt out of a stricter outer layer, so a person cannot relax a global default for one project); plain most-specific-wins (a team cannot guarantee review, since any local or bead value overrides it).
**Kind.** contract
**Applies to.** `src/gates/`, the Gates page, the merge queue, eligibility.
**Revisit if.** A layer other than repo needs to lock, or the strictness order gains a mode that is not comparable to the four.

## OpenTelemetry is the tracing API; exporters stay local; OTel imports stay inside src/metrics/ (2026-11-08, bw-drwg)

*Epic bw-drwg; landed by bw-rsyh. Spec: [runtime-performance.md](design/runtime-performance.md).*

**Rule.** Operation tracing uses @opentelemetry/api with local exporters only (JSONL and Chrome Trace Event JSON), and no module outside src/metrics/ imports an OpenTelemetry package.
**Why.** Context-carrying spans across await, standard ids and standard attributes (error.type) without maintaining a homegrown context core like AWS Toolkit's spans.ts; the no-op API with no provider registered keeps trace.ts's "off costs nothing" property; confining imports to src/metrics/ limits how far an SDK major-version change spreads.
**Rejected.** A homegrown AsyncLocalStorage span core (the AWS approach: same behaviour, ours to maintain); @vscode/extension-telemetry (Application Insights upload; nothing here leaves the machine); keeping flat trace.ts spans (cannot attribute a slow action to its causes).
**Kind.** contract
**Applies to.** src/metrics/tracing.ts, src/metrics/trace.ts, every span call site.
**Revisit if.** The bundle-size increase measured by the OTel core child is unacceptable (bw-rsyh measured dist/extension.js 795,736 -> 990,206 bytes, +194,470), or data ever needs to leave the machine (then vscode.env.createTelemetryLogger is the gate).

## The user-facing term for a work item is "bead", never "issue" (2026-11-14, bw-hfze.6)

**Rule.** Every user-visible string (view names, command titles, toasts, errors, empty states, walkthrough, webview headings) says "bead" for a work item; command ids, code identifiers (`Issue`, `beadweaver.createIssue`), persisted data and quoted bd output keep "issue" (conventions.md "UI term bead").
**Why.** George's decision of 2026-11-03, over the epic's earlier note that engine words are decided with customers. (1) Users meet "bead" anyway: the product name, `.beads/`, `bead/<id>` branches, `/bead`, agents' transcripts. (2) "Issue" collides with GitHub Issues and Jira in the same repo, and beads sync to neither. (3) A bead is more than a ticket: acceptance criteria, a lifecycle, a session, a branch and a merge. (4) "Issue" suggests a problem; epics and features are not problems. Recorded counterpoint: bd's own CLI says "issue" (50 uses to 12 in `bd --help`) and PMs know the word, so a reader must be told what a bead is once, where it is first met (the walkthrough).
**Rejected.** "Issue" everywhere (matches bd, but collides with GitHub/Jira and understates the object); "work item" or "task" (a third word that appears nowhere else in the product); a mix by surface (the state this fixed: "Active Beads" beside "All Issues").
**Kind.** contract
**Applies to.** `package.json` (titles, views, walkthrough), `media/walkthrough/`, `src/views/` user-visible strings, `BackendError` messages, `docs/design/conventions.md`.
**Revisit if.** Customers read "bead" as jargon even after the walkthrough's definition, or bd renames its own term.

## The `decision` bead type is retired; a question for the user is a task labelled `human-only` or `needs-decision` (2026-11-29, bw-vgab)

**Rule.** No bead has the type `decision` (`bd` also accepts `dec` and `adr`). Decisions are recorded in `docs/decisions/`; a question the user must answer is an ordinary task labelled `human-only` or `needs-decision`. Nothing reads the type: the ready query is `--exclude-type=epic`, Sling epic skips only epics, the kit treats only epics as non-implementation, and `bd create --type decision` is denied by the create guard (`create-guard/decision-type`).
**Why.** `decision` is `bd`'s architecture-decision-record type, but this repo keeps its decision log in `docs/decisions/` and used the type for open questions that blocked work. Those beads were hidden from every Dispatch view, so the beads they blocked looked blocked for no visible reason (9 hidden edges from 2 open decisions, measured 2026-11-05). Showing them was the first fix tried (bw-vgab); the user chose to retire the type instead, since it had never added anything a labelled task does not. Supersedes dispatch-views.md 4.5's container treatment and the `epic,decision` ready query in the entry above ("No outcome layer").
**Rejected.** Displaying decision beads like any other bead but never slinging them (built and tested in bw-vgab, then reverted): it adds a state rule that special-cases a type nothing else needs, and keeps the ADR type's two meanings.
**Kind.** contract
**Applies to.** `bd ready` queries (`src/backend/`, `kit/hooks/bd-start.js`), `src/dispatch/epicSling.ts`, `kit/hooks/lib/git-workspace.js`, `kit/hooks/bd-create-guard.js`, the bead form and filter type lists, `scripts/metrics/efficiency.js`.
**Revisit if.** `bd` gives the decision type behaviour Beadweaver wants (for example, blocking display or an ADR export).

## One-way door

## Dispatched sessions ask through a permission broker, not refusal alone, across three launch modes (2026-10-07..10, bw-napf, bw-pcvv, bw-qjxw.2, bw-urfw, bw-rdcs.15, bw-dejk, bw-zfkb.1, bw-tcpd, bw-zfkb.2)

**Rule.** The human-mode prohibitions (no push/merge/`bd close`, no edits outside the worktree) are launch-scoped flags the launcher puts on `claude`, never prompt prose or project settings (only the launcher knows a session is dispatched); a headless background session asks a live human through an MCP permission-prompt tool whose answers are durable Needs-You entries, never a guessed command prefix; the global claim guard recognises a dispatched session by matching `dispatch_session` to the calling session id, confined to that one worktree. After measuring both headless `auto` (permissive, never escalates a refusal) and headless `manual` (asks too much) and interactive `auto`/`manual` (interactive `manual` asks only on the risky cases), sessions launch in a **visible terminal by default** (`beadweaver.lite.sessionMode`), under **`auto`** mode for terminals and **`manual`+MCP-broker** for the headless fallback; the deny list (push/merge/close) wins unconditionally in both, with a PowerShell twin for every Bash rule.
**Why.** Measured, not assumed: headless `auto` silently ran `curl|bash` and wrote outside the worktree with zero MCP asks; interactive `manual` put exactly those two cases in front of the human while letting routine read-only commands through with no dialog — that's the behaviour wanted, and no classifier-based mode was found to add protection the deny list didn't already provide. The deny list itself is the trust boundary — everything else here is how a dispatched session reaches a human without it.
**Rejected.** An env-var dispatched-session opt-out (spoofable); stamping `claude_session_id` on a dispatched session (reopens the stop-guard/release hazards bw-rdcs.2 closed); keeping headless `manual` or interactive `auto` as the default (each measured worse than the chosen combination); a `--settings` file instead of flags (needs no file to write/clean/race).
**Kind.** one-way door
**Applies to.** `src/dispatch/permissions.ts`, `src/dispatch/launcher.ts`, the kit's `bd-claim-guard.js`; since bw-eptd.2 also `src/dispatch/sessions.ts`, `src/dispatch/waitQueue.ts`, `src/dispatch/mergeQueue.ts`, `src/dispatch/actions.ts` (Set aside).
**Revisit if.** A Claude Code upgrade changes `--permission-prompt-tool` behaviour; asks arrive faster than a human can answer; real-window reload is shown to kill the session process; the classifier-based auto mode is reconsidered with an `autoMode.hard_deny` section.
**Amended 2026-10-21 (bw-eptd.2, epic bw-eptd's D2; outside constraint).** *Superseded from this date: "sessions launch in a **visible terminal by default**", and the session ending at its handoff (bw-zfkb.3's `/exit`).* Lite runs every session as the interactive Claude Code TUI in a registered `bead <id>` VS Code terminal created **hidden** (`hideFromUser`), shown only when the human asks (*Show session*; *Hide session* puts it back) or when the session reports it is waiting on the human (a Needs-you entry and a notification with *Show session*). The session is **not** ended at its handoff: it stays alive through verify and Ready to merge, so failed checks, Send back and conflicts can go into the same session, and is closed when the merge queue lands the bead or the human sets it aside. A live session — including one idle after its handoff or waiting on the human — **counts against `beadweaver.lite.maxSessions`**, which reverses bw-bmtp's D2 (a human-started conversation bypassed the cap). Why: user decision 2026-10-19 (epic bw-eptd, from the RCA of 190 exception episodes 10-12..10-19: ~60% of human responses to a stopped session went to Take over/Connect to talk to it, and 31 of 99 hand-backs re-failed at once on a stale handoff). Rejected: `claude -p` background mode (no conversation to come back to; removed by bw-eptd.7, which finishes this amendment); psmux/tmux (an extra dependency for a negligible resource difference); a Claude Code editor tab (bw-nekn). Cost measured by the spike (docs/spikes/live-tui-sessions.md (e)): ~306 MiB working set per idle session, so the default cap of 30 is ~9 GB at full occupancy; the default is unchanged. Revisit if: real `claude` is shown not to write `status: waiting` when it waits on the human (the spike's (b) was inconclusive; bw-eptd.3 settles it), or memory at the cap proves a real constraint.
**Amended 2026-10-25 (bw-eptd.7, finishing D2).** *Superseded from 2026-10-19 for the Lite backend: "a headless background session asks a live human through an MCP permission-prompt tool whose answers are durable Needs-You entries", "three launch modes", `beadweaver.lite.sessionMode`, and "**`manual`+MCP-broker** for the headless fallback".* Lite has one launch mode: the interactive TUI under `--permission-mode auto`, its flags composed only by `liteSessionFlags` (permissions.ts), which the extension and the clean-install probe (`scripts/clean-install/run.js`) both call. There is no `claude -p` launch, no `--mcp-config`/`--permission-prompt-tool`, no Lite `PermissionBroker` and no `beadweaver.lite.sessionMode`/`askTimeoutSeconds`; an action the flags neither allow nor auto-approve is asked in the session's own terminal. The deny list (push/merge/`bd close`, PowerShell twins) and the claim guard stand unchanged. Gas City's sessions keep their broker (`cityBridge`). The clean-install check stays a headless `claude -p` *probe* of those flags (it has no prompt tool, so a would-be ask is a permission refusal it can read); the session-runner comparison (`compare.js`, bw-ucdc) is retired, since only one runner remains. Revisit if: the clean-install probe and the interactive session are shown to treat the same flags differently (then the probe must drive a real terminal, extest-style, as bw-eptd.10's demo does).

## An agent's actions are allowed, asked or refused; every agent close asks, and a deny flag may not stand where the user can say yes (2026-11-30, bw-kmdx)

*Amends "Dispatched sessions ask through a permission broker" above: its "the deny list (push/merge/`bd close`) wins unconditionally" no longer covers `bd close`.*

**Rule.** The rules are the user's, made for agents and the harness, so the user can always override one by telling the agent in chat. Each agent action is one of three:
- **Allowed without asking:** reads, edits inside the bead's worktree, `git add`/`commit`/`status`/`diff`/`log`, `bd show|list|ready`, `npm ...`, `node --test`, the handoff and phase scripts.
- **Asks the user** (Claude Code's permission prompt, from a `PreToolUse` hook answering `ask`): **every agent `bd close` of an open bead**, whatever its state. The agent is free to start the conversation: it may propose a close at any time, with its reason and evidence (fixed by a named commit, duplicate of a named bead, cannot reproduce). Only the change needs the user's sign-off, and the prompt is that sign-off, so the user need not say yes in chat first. The prompt names the bead, the close reason and the unmerged commits and uncommitted files the close leaves behind, and says why it is asking when verify has not passed, `[review]` criteria are unapproved, or the bead branch has work beyond main. An unreadable bead asks too. Declined, the bead stays open and the session is told. The one way a close runs unprompted is the user's own standing sign-off: the Close gate (bw-kcwr, `docs/design/gates.md`) set to `automatic`, and then only for a close with nothing wrong and nothing left behind; unmerged commits, uncommitted changes, a verify that has not passed and unapproved `[review]` criteria still ask. The merge gate reads that gate itself on every close, through the built `bw` (`bw gates show close`), so manual sessions follow it and a change applies to the next close; a gate it cannot read asks. The merge gate (`scripts/dispatch/merge-gate.js`, which asks for every close) and the kit's close guard (`kit/hooks/bd-close-guard.js`, which asks about unmerged commits and uncommitted changes) never rewrite the command. Everything the launch flags neither allow nor deny asks too, as before. The merge queue's own closes run in the extension host, not as an agent command, and are not prompted.
- **Refused, with no way round it in the session:** `git push` of main and `git merge` (the merge queue is the only path onto main), force-push, history rewrites, visibility changes and publishing (forbidden-actions guard), `bd close` of an already-closed bead (a silent no-op), `bd close` of an epic without the user's typed `confirm epic <id>`, edits outside the worktree.
`Bash(bd close:*)` is therefore no longer in the launch deny list (`src/dispatch/permissions.ts`).
**Amended 2026-12-16 (bw-cjbv): `git merge` is refused by what it moves, not by its name.** *Narrows "`git push` of main and `git merge`" above.* A dispatched session may `git merge` (for example `git merge refs/beadweaver/main`) inside its own bead worktree, without an ask: `Bash(git merge:*)` leaves the launch deny list and joins the allow list. `scripts/dispatch/merge-gate.js` refuses a `git merge` (deny, `merge-into-target`) when the branch HEAD is on, where git would run it (`-C` honoured), is main/master, the repo's recorded target branch, the integration branch or anything under `refs/beadweaver/`; it applies with or without `BW_QUEUE_ONLY`. `git push` of main stays denied as before, and the Set up verification session keeps its flat `git merge` deny. **Why.** The bw-kmdx reason was that a hand merge would race the queue onto main. That is only true of a merge whose HEAD is the target branch; the catch-up the append-only rule prescribes (`git merge refs/beadweaver/main`, which the `rebase-on-bead` guard's own message suggests) moves only the bead branch, and the flat deny refused it (user-authority audit 2026-12-03, and the user, 2026-12-15). A permission prefix rule cannot express "only when HEAD is the bead branch", so a hook judges it. **Rejected.** Keeping the deny and having the queue do every catch-up (a session that hits a conflict could not resolve it itself); gating the new check on `BW_QUEUE_ONLY` (a dispatched session in another repo does not carry that setting, and the deny it replaces held unconditionally). **Revisit if.** A dispatched session is found to have moved main or the integration ref with a merge form the hook does not parse (a shell wrapper, `git -C` through a variable).
**Why.** The user's direction (2026-11-29, after bw-qjsx and bw-ywnq), clarified 2026-11-30: the agent may be proactive and call for the user's attention, but needs the user's sign-off before it makes the change. The flat deny had no channel for that sign-off, and a deny wins over a hook's ask, so the launch flag had to go for the ask to be reachable. Because the deny covered every close, the ask must too: asking only where the hooks used to refuse would leave a close of a verified or never-dispatched bead running unprompted. `git merge` and `git push` of main stay refused, not asked: the queue-only rule exists so two paths onto main cannot race (Git profile, bw-rdcs.11), and an approved hand push would be exactly that race, whereas an approved close races nothing.
**Rejected.** Keeping the launch deny and adding a typed confirmation for every close (a second channel beside the permission prompt, and a bead's close would need the user to leave the session); moving `git merge`/`git push` of main to ask as well (races the merge queue, not requested); asking only where the hooks used to refuse (built first in bw-kmdx, then reversed: a close the hooks allowed, such as a bead with passing verify or one never dispatched, would be left to the session's permission mode, so an agent could close it unprompted); requiring the user to say yes in chat before the agent may run `bd close` (it stops the agent being proactive, and the prompt already is the sign-off); telling the hook the Close gate's answer through an environment variable or a file the launcher writes (fixed at launch, and a manual session has no launcher to set it); a second reader of the settings layers inside the hook (it would drift from `effectiveGates`).
**Kind.** one-way door
**Applies to.** `src/gates/closeGate.ts`, `src/dispatch/permissions.ts`, `scripts/dispatch/merge-gate.js`, `kit/hooks/bd-close-guard.js`, `kit/hooks/lib/close-decision.js`, `docs/design/conventions.md` (permissions), `docs/design/gates.md` (C3).
**Revisit if.** A dispatched session's ask is shown to be answered by auto mode instead of reaching the user (the bw-kmdx `[review]` check; then fall back to the typed `confirm` the kit uses for epics, bw-gcch), or an agent `bd close` is found running unprompted in a dispatched session. Measured 2026-11-30 (`node scripts/clean-install/interactive.js --probes bd-close-dispatched`, real interactive `claude` 2.1.332, auto and manual): the prompt reached the terminal and a decline left the bead open. A headless `claude -p` probe cannot tell an ask from a deny, so it cannot check this.

## The repo is public; only the user changes its visibility and publishes, by running the release command (2026-10-01, bw-c5g; amended 2026-12-06, bw-vbsy.12 and bw-egej.14, epics bw-vbsy and bw-egej)

**Rule.** The GitHub repo is public from the cut (bw-vbsy.14). Changing its visibility stays the user's act alone and an agent never does it. Beadweaver is published to the VS Code Marketplace and Open VSX by the user running one release command on the user's machine, with the publish tokens taken from that machine's environment. No token is stored in GitHub, and no workflow or agent publishes: an agent never runs the release command, publishes, or tags a release. Building a `.vsix` locally for testing is fine; the license for a release is MIT.
*Superseded 2026-12-06 (bw-vbsy): "The GitHub repo stays private." Superseded 2026-12-06 (bw-egej.14): "The extension is not published (VS Code Marketplace, Open VSX, or anywhere else) until the user explicitly asks in the current conversation."*
**Why.** The user chose "public, MIT" and reversed it the same day (2026-10-01), keeping the repo private; epic bw-vbsy then made it public on purpose, and epic bw-egej releases the extension. Publishing is a trust-base, class-3 change ([docs/verification.md](verification.md)): a published version cannot be recalled, and a token that lives anywhere but the owner's machine can publish without the owner. So the act stays the owner's, on the owner's machine, and the forbidden-actions guard keeps denying publishing by agents.
**Rejected.** Treating the first-chosen "public" answer as standing: overridden same-day by the same user, so it cannot be read as current intent. Reading "the repo is public" as leave to publish the extension: the repo and the extension are separate acts. Publishing from a GitHub workflow with tokens stored as repository secrets: a stored token lets automation publish without the owner at the keyboard. An agent running the release command for the user: the guard denies it and this entry keeps it so.
**Kind.** one-way door
**Applies to.** Repo visibility settings, the release command and its pipeline (`bw-0mc`, `bw-egej`), any release/marketplace step, `forbiddenActions` in `.claude/kit/config.json`.
**Revisit if.** The user asks to change visibility, or to let a workflow or an agent publish.

## A bead store belongs to one person (2026-12-06, bw-vbsy.12, epic bw-vbsy)

**Rule.** A bead store belongs to one person: Beadweaver never pulls into a store, backup is push-only, a restore replaces the whole store, and work with other people lives in a shared tracker, not in a shared store.
**Why.** Most Beads projects in the wild are single-person (bw-hfxs), and Beadweaver should not spread multi-user stores: merging two people's Dolt histories into one store is a failure mode it would be spreading, not a feature it would be offering.
**Rejected.** Pulling a remote store into the local one, or syncing two stores both ways: it makes a store multi-user and a pull can overwrite beads the person has not backed up.
**Kind.** outside constraint
**Applies to.** Backup and restore of the bead store, anything that would pull into it, the shared-tracker path for work with other people.
**Revisit if.** Beads gains a supported multi-user store, or the user asks for Beadweaver to support one.
*The policy and correctness wording of backup belongs to the entry bw-mprz owes (epic bw-azps), not here.*
*Amended 2026-12-06 (bw-tunt), direction set by the user in a planning session:*
- **Purpose.** The store helps one user turn ideas into working code. For a single-user project it can and should also hold larger work items; work shared with other people lives in a shared tracker such as GitHub Issues.
- **Backup destination.** One destination per store, never shared with another person or another store. The destination itself is the namespace, so no shared-namespace feature is built; the existing pause on a rejected push is what catches two stores pointed at one place. Suggested: a private repo of the user's own, or a synced folder, not the code remote.
- **Two computers.** One computer holds the live store at a time. To switch, back up on one and restore on the other. Nothing new is built for this; the docs and the setup page say so.
- **Untested.** Multi-person sync has never been tried. That a second person's use overwrites or conflicts is reasoned, not observed, and every place that warns about it says so.
*Amended 2026-12-15 (bw-sjvf, epic bw-pbpt), by the user:*
- **Rejected.** A shared or remote Dolt server reached over a network, with trusted-CA TLS, as a way to use one store from several places or people. The spike bw-sjvf was closed without being run: Beadweaver is a tool for one person. A team can use it, but it is not a collaboration tool. Use from two computers follows "Two computers" above.

## Nothing Beadweaver relies on is read from a checked-out tracked file (2026-12-06, bw-vbsy.12, epic bw-vbsy)

**Rule.** Beadweaver reads what it relies on from what has landed (the integration ref) or from what is kept on the machine outside git, never from a tracked file in a checkout.
**Why.** A checkout is whatever branch or worktree happens to be open, and in a public repo anyone's change to a tracked file would become something Beadweaver acts on; a value read from the checkout silently varies with where it runs.
**Rejected.** Reading configuration or rules from the working copy for convenience: it varies per branch and per worktree, so the same check gives different answers in different places.
**Kind.** contract
**Applies to.** Every place Beadweaver reads a rule, list or setting it depends on.
**Revisit if.** A tracked file is shown to be the only place a needed value can live.

## A bead store is never tracked in the repo, not even its ignore file or README (2026-12-15, bw-gfyx, epic bw-egej)

**Rule.** Nothing under `.beads/` is tracked by the code repo: `git ls-files .beads` prints nothing. The store is hidden by `.git/info/exclude` and Setup never commits it, in Shared and Stealth alike.
**Why.** bw-egej.7 made one local store for both modes, so the committed `.beads/.gitignore` and `README.md` that bw-vbsy.6 kept no longer have a purpose. bw-egej.7 wrote no entry, so bw-vbsy.6's test kept asserting them and main went red when bw-pwys's squash deleted them.
**Rejected.** Restoring the two files to satisfy the old test: they describe a committed store that no longer exists.
**Kind.** contract
**Applies to.** `src/test/integration/beadStoreUntracked.test.ts`, Setup's `initializeBeadStore`, `docs/design/stealth.md` "One store, either way".
**Revisit if.** A store is again meant to be shared through the code repo.
*Amends bw-vbsy.6, which kept `.beads/.gitignore` and `.beads/README.md` tracked.*

## Kit self-protection: guards run from the main checkout; edits need a human-typed confirmation (2026-10-08/11, bw-rcxh.3 + bw-tsvv, refined bw-rcxh.9)

*Folds bw-rcxh.3 (the mechanism and its first residual), bw-tsvv (closing the path-alias and indirect-shell gaps), and bw-rcxh.9 (narrowing scope to the governing kit, after the confirmation-channel fix forced by bw-gcch).*

**Rule.** Every kit hook resolves and runs through the *main checkout's* copy, even from inside a bead worktree, so the guard an agent is constrained by cannot be the copy it could edit. `bd-claim-guard.js` denies any edit or shell write that touches `.claude/kit/` or a kit-owned hook group in `.claude/settings.json` — including path-alias disguises (8.3 names, trailing dots, ADS) and indirect shells (`cd && write`, inline-eval, `rm -rf .claude`, git write verbs) — unless a human has typed `confirm kit edit` (a `UserPromptSubmit` hook, not a script an agent can run for itself). The check applies only to the repo the running guard actually lives in, not to any `.claude/kit` path string.
**Why.** An agent must not be able to edit the guard that constrains it, but the straightforward version of that rule ("any edit under `.claude/kit`") blocked installing the kit into a different repo (bw-demo) and, separately, Claude Code's own auto-mode classifier refuses an agent "confirming" its own guard even with a human's go-ahead in the conversation — so the confirmation channel had to be the human's keystroke, not a script.
**Rejected.** An `autoMode` allow entry for the confirm script (an LLM judgement, not a guarantee, and it would cover every agent); a hook `ask` decision (headless routing to the permission-prompt tool is undocumented and the classifier may still deny after a yes).
**Kind.** one-way door
**Applies to.** `kit/hooks/bd-claim-guard.js`, `kit/hooks/run.js`, `kit/hooks/bd-confirm-prompt.js`, `kit/settings.fragment.json`.
**Revisit if.** `kit/test/test-kit-protection.js` finds a new bypass shape, or an already-installed repo's matcher drifts from `kit/settings.fragment.json` (filed as bw-pnpy).
*Direction changed 2026-10-14 (bw-nqdy, "Tool and workpiece"): once guards load from the pinned tool install, an agent's edits to `kit/` change no running guard, and the typed confirmation is needed only to change the tool install itself. Until then this rule stands.*

## Kit self-protection -- amendment (2026-10-30, bw-axzc)

**Rule.** Every kit hook runs main's committed .claude/kit, materialized outside every working tree under <git-common-dir>/beadweaver/; no working tree, the main checkout's included, is the governing kit.
**Why.** The main checkout's working tree follows the human's branch. On 2026-10-29, 22 of 24 local branches carried a kit different from main's, so a git checkout changed every session's guards, a branch without a hook disabled it silently (run.js exits 0), and a bead branch's agent-editable kit became governing the moment a human checked it out.
**Rejected.** The main checkout's copy (branch-dependent, above). Plugin-only (manual sessions and repos without the extension load no plugin; bw-jhhv's stated limit). A detached worktree pinned at main (one more worktree to leak; 11 leaked today).
**Kind.** one-way door
**Applies to.** kit/hooks/run.js, kit/settings.fragment.json, scripts/kit/install.js, kit/hooks/bd-claim-guard.js.
**Revisit if.** Manual sessions also load the shipped plugin, making a per-repo governing copy redundant.
*Superseded in part 2026-12-09 (bw-ktzf): when main commits no `.claude/kit`, the governing copy is a content-hashed copy of the main checkout's untracked install; main's committed tree still governs a repo that commits its install. See [The installed kit is per-machine and untracked](#the-installed-kit-is-per-machine-and-untracked-2026-12-09-bw-ktzf).*
*Built in bw-axzc.1: the hook command in settings.json runs `<git-common-dir>/beadweaver/run.js` (installed there by the installer, since a command that points into a working tree stays branch-dependent); that resolver extracts main's `.claude/kit` tree to `beadweaver/kit/<tree id>/` on first use after main moves and runs the hook from it; hook state lives in `beadweaver/state/`, which a kit change does not reset. The working-tree `.claude/kit` stays protected from agent edits (it is the installer's source of record and holds the wrappers an agent runs), but no guard runs from it.*

## The installed kit is per-machine and untracked (2026-12-09, bw-ktzf)

**Rule.** `kit/` is the only tracked copy of the kit. `.claude/kit/` in this repo is an install, written per machine by `scripts/kit/install.js` and gitignored, as on a customer's computer; the repo's own kit config is the tracked `.claude/kit-config.json`, which the installer copies in. When main commits no `.claude/kit`, the hooks run from a content-hashed copy of the main checkout's install (never a bead worktree's); a repo that commits its install still resolves from main's committed tree. The plugin's guard runner stands down for either.
**Why.** The tracked install duplicated `kit/` (about 125 files) and was re-committed on every kit change. It cannot simply be dropped: the plugin ships only five safety guards (bw-thax.4), and the close, create, repo, decisions, stop and no-progress guards, session recovery and autopush exist only as project hooks from the install.
**Rejected.** Moving every guard into the plugin (those guards serve this repo's own process, per bw-thax.4). Running the install in place (it could change under a running session; the content hash prevents that).
**Kind.** contract
**Applies to.** `kit/hooks/run.js`, `scripts/kit/plugin-guard.js`, `scripts/kit/install.js`, `.gitignore`, `.claude/kit-config.json`, `CLAUDE.md`.
**Revisit if.** The project-only guards also ship in the plugin, making the per-machine install redundant.

## Tool and workpiece: the running Beadweaver is a pinned install; the repo is only what it works on (2026-10-14, bw-nqdy)

*Flagged for human review: written by a standalone bead (bw-nqdy), not by `/plan-epic`.*

**Rule.** Everything that runs or constrains a session loads from a tool install pinned to one commit on `origin/main`, outside every repo and worktree. That covers the extension, the kit's hooks, policy and commands, the merge gate, the Gas City pack, and each project's settings (gate commands, merge path, id prefix, session cap). The repo, including `kit/`, `pack/` and `scripts/dispatch/merge-gate.js`, is only source. A change to it takes effect when the human promotes it: build from a clean checkout of an `origin/main` commit, test, install, and record the commit. Rolling back means pointing at the previous commit. On Gas City, promotion is bumping the pack import's `version = "sha:<hex>"` and running `gc import install`.
**Why.** Today the same files are both the tool and the work, and on 2026-10-14 that caused four separate problems:
- A dirty main checkout (the human's own edits) blocked the queue's fast-forward. That left local `main` behind and failed five beads (bw-hjrn.4, bw-bsks, bw-efpv, bw-smgf, bw-yzwf.8).
- `merge-gate.js` loads from `$CLAUDE_PROJECT_DIR`, the agent's own worktree, so an agent can edit the gate that checks it.
- A merged kit change swaps the live guards at once, which is why kit edits need typed confirmations (bw-thas).
- An agent tried to hand-edit bw-demo's settings (bw-rdcs.22).
Building Beadweaver with Beadweaver needs the tool to be immune to the work, the way a compiler bootstraps from a pinned earlier build. Gas City gets this for free: `gc` is a compiled binary, and rig config lives in `city.toml`, outside the rig.
**Rejected.** Keeping the tracked `.claude/kit` copy as the live guard (the failures above). Per-edit confirmations as the protection (friction on every kit change, and they protect only the kit). Promoting from a worktree or from the main checkout (could promote unmerged or dirty code).
**Kind.** one-way door
**Applies to.** `kit/`; `.claude/kit/` (to become install output, no longer tracked); `scripts/kit/install.js`; `scripts/dispatch/merge-gate.js` and its hook entry; a promote script (not built); `pack/` (not built); per-project settings (today VS Code settings such as `beadweaver.lite.verifyCommands`).
**Revisit if.** Waiting for a promotion (for example, a guard fix that can't apply until then) proves costlier than the self-modification risk; or Claude Code plugin delivery (bw-ymxw) offers a pinned-load mechanism that replaces the tool install.
*Refined 2026-11-02 (bw-cquk, epic bw-mjzh; [Settings are declared locally, in the repo or globally](#settings-are-declared-locally-in-the-repo-or-globally-and-the-repo-layer-is-read-from-the-landed-tree-2026-11-02-bw-cquk)): "each project's settings" are no longer only per-user files. A value may also come from the repo's `.beadweaver/settings.json` or a global file, read from the landed tree, and never for a setting that constrains a session. Built (bw-mjzh.9) only when that child lands.*
*Refined 2026-10-14 (bw-nmde): the second condition is met and adopted. The tool install is the installed VSIX, with the kit and the merge gate bundled as a Claude Code plugin that sessions load with `--plugin-dir` (evidence: bw-ymxw, five live tests, no blocker). Promoting means installing a new VSIX built from an `origin/main` commit; rolling back means reinstalling the previous one. On Gas City, the agents' provider args load the same plugin, and the pack-import pin still moves with each promotion. Only sessions Beadweaver starts load the plugin. Manual sessions keep the in-repo kit until they are retired.*
*Refined 2026-11-07 (bw-aqmr; user decision, extends bw-dfsv.3): the plugin's dispatch command is what Shared launches too, not only Stealth. Shared had run the repo's committed `.claude/commands/bw-dispatch.md`, so a bead branch cut before that file existed printed `Unknown command: /bw-dispatch` (seen in a Shared repo; the stale cut is bw-fegj). Shared repos therefore stop receiving a committed copy (Install Commands writes nothing), and a copy already committed is inert: a project command does not shadow the namespaced plugin command. Manual sessions do not need the command. This repo keeps its copy only because `scripts/kit/build-plugin.js` builds the plugin from it.*

## The session cap is the VS Code setting, read at user scope; it is not a project-file key (2026-11-03, bw-yava)

*Amends bw-zeev, which moved the cap from `beadweaver.lite.maxSessions` to `sessionCap` in `~/.beadweaver/projects/<name>.json`. Applies [Tool and workpiece](#tool-and-workpiece-the-running-beadweaver-is-a-pinned-install-the-repo-is-only-what-it-works-on-2026-10-14-bw-nqdy) to the cap rather than amending it.*

**Rule.** The cap in effect is `beadweaver.lite.maxSessions`, read from the user (global) scope or its default of 8, never from workspace or folder scope (`src/dispatch/preferences.ts` `withUserScopeCap`; the setting is also declared `"scope": "application"`). `sessionCap` is no longer a `ProjectSettings` field: a leftover one in an existing project file is ignored, and migration no longer copies the repo's `maxSessions` into it.
**Why.** bw-zeev hid the real cap in a file the user never opens while the visible setting went on showing a different number: on 2026-11-02 Settings said 8 and the Start-epic preview said 30, from a stale `sessionCap: 30`. The user's direction is that the cap is set in Settings. Reading only the user scope keeps what "Tool and workpiece" wanted from bw-zeev: a repo's committed `.vscode/settings.json` (the workpiece) cannot raise the machine's concurrency.
**Rejected.** Writing the setting through to the project file (two places for one number, the cause of the bug); honouring a stale `sessionCap` over the setting; reading the setting at any scope (a bead could raise its own cap).
**Kind.** contract
**Applies to.** `src/dispatch/preferences.ts`, `src/extension.ts` (`prefs`), `src/settings/projectSettings.ts`, `package.json` (`beadweaver.lite.maxSessions`). The scope restriction is not visible from the setting's value.
**Revisit if.** A per-project cap is wanted (for example a small repo on a shared machine): add it as a layered setting under [main-authority.md §4.11](design/main-authority.md#411-settings-user-project-local), user-scope-wins, not as a hidden file.

## Beadweaver owns the guardrails where work becomes durable; in-session hooks shrink to what can't be undone (2026-10-14, bw-nqdy)

*Flagged for human review: written by a standalone bead (bw-nqdy), not by `/plan-epic`.*

**Rule.** The trust boundary is what reaches `main` and what is written to the bead store. Beadweaver enforces both deterministically (verify, the merge queue, and its own store writes), and an agent is given no command for lifecycle steps (claim, close, merge, pushing `main`) rather than a hook that forbids them. Prevention inside a session is kept only for actions outside git that can't be undone later: writing the shared store or its config, pushing, editing `~/.claude`, writing outside the worktree. That prevention comes from the launch environment Beadweaver sets (working directory, deny list, setting sources, later a sandbox), plus a check at verify that nothing outside the branch changed.
**Why.** Hooks inside Claude intercept one command at a time, and agents can read, edit or route around them. The 2026-10-14 investigation found two guard layers (global and kit) that had to agree. The kit's lifecycle hooks exist mostly because agents hold commands they shouldn't need. Gas City's model ("the controller drives all SDK infrastructure operations; user agents execute work") makes the same split, and under it most kit hooks become unnecessary for dispatched work.
**Rejected.** More and stricter Claude hooks (each adds a bypass surface and an agreement problem). Checking only after the fact (too late for irreversible actions).
**Kind.** one-way door
**Applies to.** `kit/hooks/*` (the claim, close, stop and merge guards shrink as their commands move), `src/dispatch/launcher.ts`, `src/dispatch/permissions.ts`, `src/dispatch/verify.ts`, `src/dispatch/mergeQueue.ts`. Consistent with the permission-broker entry above: the deny list stays the launch-time trust boundary.
**Revisit if.** Manual `/bead` sessions can't be started by Beadweaver and turn out to need the hooks permanently (then the hooks stay, for manual sessions only).

## Webviews treat the page as untrusted input; diff reads the bead, not the message (2026-10-03, bw-wmkt)

**Rule.** A webview that answers questions or opens a diff never trusts the page's own data: an answer is accepted only for a needs-input id present in the list the host last rendered, and "open diff" always reads the branch recorded on the bead (never one the page sends), rendered as `git diff main...<branch>` in an untitled diff editor, with the branch name validated against `^[A-Za-z0-9][A-Za-z0-9._/-]*$`.
**Why.** The page runs inside a nonce-tagged script the host must still treat as adversarial input once it can postMessage; letting a message assert its own branch name would let a stale, buggy, or malicious page value be read as a git option. This trust posture was a deliberate security call for this surface, not something derivable from the code.
**Rejected.** A custom side-by-side diff view or the Git extension's API (more surface, not built); trusting the page's own branch value in the message payload (an injection vector).
**Kind.** one-way door
**Applies to.** Any webview host bridge rendering a diff or accepting answers (Inbox-origin pattern; later reused verbatim by the Dispatch panel's "Open diff," bw-bhmc.7).
**Revisit if.** A side-by-side per-file diff is wanted, or a surface needs actions beyond answer and diff.

## A guard fix never weakens a catch (2026-10-17, bw-vzgs)

**Rule.** No must-deny corpus entry is removed or flipped to allow without a [review] criterion judged at Merge.
**Why.** The loop rewards lowering false denials; the cheapest way to do that is to stop denying. Catches are rare (about 1 in 4 denials) and silent when lost.
**Rejected.** Trusting the full kit suite (it never covered the audit's catch shapes); per-guard judgement.
**Kind.** one-way door
**Applies to.** kit/test/corpus/, kit/hooks/*, scripts/dispatch/merge-gate.js.
**Revisit if.** The corpus runner can itself prove equivalence of deny sets.

## Friction data stays on this machine (2026-10-17, bw-vzgs)

**Rule.** Transcript text never goes into tracked files, bead text or the corpus; those carry rule ids, counts, session ids and synthetic shapes only.
**Why.** The bead store syncs to the git remote (refs/dolt/data), and transcript commands can carry paths, secrets and customer data.
**Rejected.** Quoting real commands as evidence (convenient, but permanent once synced).
**Kind.** one-way door
**Applies to.** scripts/metrics/*, kit/test/corpus/, any bead filed from friction data.
**Revisit if.** Never for customer repos; for this repo only, if redaction is proven.

## Only a human loosens a gate (2026-11-03, bw-uvke D2)

*Epic bw-uvke; the resolver's side of this is in [gates.md](design/gates.md#gate-policy-schema-and-precedence). The kit guard that enforces the write side is bw-uvke.8.*

**Rule.** Gate overrides and gate approvals are written only through cockpit verbs that record `by` and `at`. A kit guard denies session writes to `gate_override`, `gate_approval` and `review_approval`, and to the global and local settings files. The repo layer takes effect only once it has landed. The resolver ignores, with a reason, any bead-layer value that loosens a gate and carries no human `by`/`at` record; a tightening needs none.
**Why.** Bead metadata and `~/.beadweaver` are writable by the agent whose work is being checked, so without this an agent could lower the bar on its own work. The resolver cannot tell who wrote a value, only whether it carries the record the cockpit verbs leave, so the record is the trust boundary.
**Rejected.** Trusting overrides as written (an agent edits its own bead's metadata and merges unreviewed).
**Kind.** one-way door
**Applies to.** `src/gates/policy.ts`, kit hooks (bw-uvke.8), bead panel verbs.
**Revisit if.** Beadweaver can attribute a metadata write to a session versus a person without relying on the record's presence.

## The always-on safety guards have no off switch a session or a repo file can reach (2026-12-09, bw-thax.4, epic bw-njnn)

*Epic bw-njnn; approved by the user at planning, 2026-12-09. What ships and how is in [clean-install.md](design/clean-install.md), section 6, "The kit: what ships, and why".*

**Rule.** Worktree confinement (with shell-edit and shell-write-outside), the store guard, the process-kill guard, the gate-approval guard, the merge gate and the refusal to rebase or force-push a bead branch ship in the plugin every session Beadweaver launches loads, and nothing a session can write (a repo file, a project setting, an environment variable it sets) removes one from that list. The rules a user may change are separate settings in the local and user layers (epic bw-xwhc), and that epic adds no switch for these.
**Why.** Safety is part of the product promise to customers (the user, 2026-12-09): a customer is told agents are kept in their worktree and away from the bead store, other processes and the target branch. The code alone would not stop the next change from adding an "off" setting for a guard that causes friction, and the friction is real (confinement-family rules fired 120 times in the 14 days to 2026-12-09), so the pressure to add one will come. A guard the guarded session can turn off protects nothing. A mechanism covers part of this (the plugin build fails when a guard is missing, and the guard runner stands down only when main's committed kit runs the same guard), but no mechanism stops a new settings field, hence the entry.
**Rejected.** Making every guard a setting (simplest for a team with a different workflow, but it makes the promise conditional on a file an agent may reach). Shipping the kit installer so each repo carries its own guards (writes tracked files into the customer's repo, which Stealth forbids, and lets a bead edit the guards its own session runs under).
**Kind.** one-way door
**Applies to.** `scripts/kit/build-plugin.js` (`GUARDS`), `scripts/kit/plugin-guard.js`, the guard settings of epic bw-xwhc, `kit/hooks/bd-claim-guard.js`'s `BW_SHELL_WRITES` (shell-edit keeps a user-set switch by the user's choice, bw-xwhc.3: it is the one named exception).
**Revisit if.** A guard in the list is shown to block a mainstream workflow that no user-side action can get around.

**Amended 2026-12-23 (bw-dhns.8, epic bw-dhns D2).** Under an OS boundary that Beadweaver recorded at launch (`session_boundary` of `windows` or `linux`, on the bead dispatched to that session), the rules that refuse a command for how it looks are off: shell-edit, shell-write-outside, the launch denies of `sed -i`, `perl -i`, `node -` and `python -`, store-guard shell-write and edit-config, kit-edit of the worktree's own kit, and gate-settings. They stay on where the boundary leaves the main checkout or the bead store open: the main `.git`, the store folder, the worktree's `.git` pointer, and writes that could remove the kit's hook entries. A Linux session whose main `.git` could not be locked records `linux-unsealed` and keeps every rule. A record alone switches nothing off: the OS must confirm it, by the hook's Low integrity on Windows and a read-only main `.git` on Linux (chosen by the user, 2026-12-23), since a session can write the record through a `bd` spelling no guard can read.
**Why.** The boundary refuses the write itself, and the rules cost a retried turn 96 times in 75 sessions for one catch (14 days to 2026-12-09). The boundary opens parts of `.git`, the kit's state folder and an embedded store on purpose, so there the rules still protect something.
**Rejected.** Switching the rules off everywhere, as planned: one shell line could delete history or an embedded store, or record a confirmation in the kit's state. Narrowing the boundary's openings first: agents stay refused until then.
**Kind.** one-way door

## Outside constraint

## Sessions choose their own tests; the Merge gate's Build and tests is where required tests run (2026-12-05, bw-jxjg.1)

**Rule.** The session instructions (`bw-dispatch.md`, `bead.md`, docs/testing.md "Test scope in a session") tell the agent to choose which tests to run before handing off; no category is required, and the old ban on unfiltered kit and integration runs is advice that states the cost. This replaces bw-cpfr's fixed scope (unit and script in full, heavy tiers only narrowed).
**Why.** The user's decision. Required tests are enforced at the Merge gate (Build and tests, Re-check) and by Scheduled checks, whatever the session ran, so a fixed session scope duplicated enforcement and stopped the agent from running what its change needed. The cost the advice states: the project has one test slot, and a full integration run holds it for about 8 minutes (kit about 11).
**Rejected.** Keeping bw-cpfr's fixed scope: it told every session the same thing whatever it changed. Dropping the cost advice: an agent would run full tiers by habit and queue every other session behind the one slot. No code-level mechanism makes this self-evident: it is wording an agent reads, so a record is the only place the reason survives.
**Kind.** outside constraint
**Applies to.** `.claude/commands/bw-dispatch.md` (Test scope), `kit/commands/bead.md` (Test scope in a session), docs/testing.md "Test scope in a session"; checked by `kit/test/test-session-test-scope.js`.
**Revisit if.** Sessions routinely hand off beads the Merge gate then fails on tests the session could have run, or full-tier runs by sessions keep the test slot busy.

## Latency budgets are fixed targets from day one, not set from a baseline (2026-11-03, bw-pjwd)

**Rule.** The action-latency budgets breach immediately: perceived/actual p95 <=100 ms to open a local form, <=1 s for an action that writes to bd, responsive <=300 ms after shown.
**Why.** The user's choice: these are UI-feel targets, not process norms to discover from data.
**Rejected.** Baseline first with alerts off until then (bw-zttx's precedent, bw-bfgh/bw-urbg) -- a capable agent following that precedent would plausibly turn these alerts off.
**Kind.** outside constraint
**Applies to.** scripts/metrics/thresholds.json latency.* entries, scripts/metrics/latency.js, scripts/bench/latency.js.
**Revisit if.** Real-use p95 sits well above a budget for reasons the product accepts.

## A bead shows whose hands it is in, the instant that changes (2026-11-27, bw-gyke)

**Rule.** Once the user confirms an action, every surface showing the bead moves it to Working within 100 ms and names what is being done, never the outcome, and only the action's own result or failure ends that.
**Why.** The user, 2026-11-27: the biggest issue throughout the product is that it does not immediately register the intent of the user. The request is a fact Beadweaver holds before the store does, so showing it is accurate, not optimistic.
**Rejected.** Keeping the bead in its last observed group with only a changed word (bw-tjvp): the counts and the group keep saying the bead needs the user after the user has acted. Showing the outcome at once: that would claim something not yet true. Writing the intent to the bead: too chatty for the store (bw-kxaq).
**Kind.** outside constraint
**Applies to.** Every state-changing verb and every view that shows a bead: the sidebar trees and strip, the status bar, the Dispatch panel, the Beads List, the decision screen, the bead panel.
**Revisit if.** Users report that a bead in Working that then fails is more confusing than one that never moved.

## Cross-epic edges are labelled stubs at rest; the full path shows on hover or selection (2026-10-19, bw-gkqm)

**Rule.** In the lanes graph and the Dependencies view, an edge between beads in different epics is drawn at rest as a short labelled stub at each end ("-> doc3 · Documentation"); the full path is drawn only while either end is hovered or on the selection path.
**Why.** The user's top design concern (2026-10-19): full cross-epic paths cross other epics' bands and labels and cannot be followed. Stubs keep the information without the clutter.
**Rejected.** Full paths always (rev 4 section 2 as built: unreadable with 10+ epics); hiding cross-epic edges (loses which epics block which).
**Kind.** outside constraint
**Applies to.** Amends rev 4 §2 "Cross-lane edges" for edges between epics. `src/views/dispatchEdges.ts`, `webview/dispatch/graph.tsx`, `webview/dispatch/depGraph.tsx`, `src/views/dependencyLayout.ts`.
**Revisit if.** Users act on a bead without noticing its cross-epic blocker.

## A red post-merge gate's response is a per-project setting: revert (default) or fix forward (2026-10-30, bw-zwmx)

**Rule.** onPostMergeFailure (project settings, default revert) decides what a confirmed culprit gets: revert bisects, reverts it through the merge queue and reopens it for its agent with no threshold or approval; fixForward files the fix linked to the culprit. Either way only an action that cannot be carried out goes to Needs-you.
**Why.** Post-merge tests express the engineer's intent as much as pre-merge gates; only their timing differs, chosen for cost. Gate correctness is the gate author's responsibility, so the system adds no judgment of its own; a wrong gate (flaky, stale expectation) is corrected by fixing the gate. Whether undoing landed work beats a red main depends on the team, so it is a setting; revert is the default because it treats the deferred gate exactly like the immediate one (human, 2026-10-30).
**Rejected.** One fixed policy for everyone; fix-forward as default; human-approved reverts (makes the deferred gate weaker than the immediate one); rerun-before-blame or confidence thresholds (judgment that belongs to the gate author).
**Kind.** outside constraint
**Applies to.** projectSettings, intervalChecks, culprit bisect, autoRevert, merge queue, reconcile.
**Revisit if.** Reverts of correct work become frequent enough that fixing gates cannot keep up.

## Git profile: Autonomous-local (2026-10-01, bw-c5g)

**Rule.** Agents commit freely on their own bead branch, in the bead's worktree, without asking first. Agents do not merge into `main` and do not push `main`; the human does not push by hand either. Finished work ends at **Ready to merge** (`dispatch-needs-merge`) and the merge queue (`src/dispatch/mergeQueue.ts`, the cockpit's Merge / Merge… verbs) squash-merges, pushes, records `merged_commit` and closes the bead — for a manual `/bead` bead (via Submit, `bd-submit.js`) exactly as for a dispatched one. No Claude session force-pushes any branch, and rewriting history pushed to `main` and any git write the current user message has withheld stay forbidden regardless of profile. One exception is held by the extension host, never by an agent: the dispatcher's handoff push of a bead branch is a leased force-push, `--force-with-lease=refs/heads/bead/<id>:<sha>`, pinned to the sha it recorded on the bead at its previous push (`git_pushed_commit`). A remote branch is deleted only when its tip is reachable from `main`, except that the merge queue deletes origin's `bead/<id>` when its tip is the local tip it squashed, an ancestor of that tip, or a past tip of the local branch (its reflog).
**Superseded (2026-10-01 original rule, amended 2026-10-07/12 by bw-rdcs.11).** Agents used to commit, rebase-and-ff merge their own finished bead branch into `main`, and push `main` themselves, without stopping to ask. Decided by the user (bw-dafz notes, Gas Town's model): only the merge queue lands work on `main` now; two independent paths onto `main` (N Claude sessions pushing directly, plus the queue) was exactly the race this amendment removes.
**Why.** `bd init` wrote the conservative default ("don't commit or push without being asked") into CLAUDE.md; in jastudy that default produced exactly the risk it was meant to prevent — finished work sitting unmerged and unpushed. Single-developer repo removes the main reason to gate routine *committing* on a human, and that part of the original reasoning still holds; it doesn't extend to *merging/pushing main*, which the queue now centralizes through one re-checked, serialized path (see "Launch, queue ranking, retry and merge" above) instead of leaving it to whichever session gets there first.
**Rejected.** The conservative default (ask before every commit/push): tried in jastudy, caused the problem above, still rejected. Leaving the coordinator's own interactive session free to keep merging/pushing `main` by hand alongside the queue: reintroduces the same race the queue exists to remove.
**Kind.** outside constraint
**Applies to.** `.claude/kit/hooks/bd-merge.js`, `.claude/kit/hooks/bd-submit.js`, `scripts/dispatch/merge-gate.js` (`BW_QUEUE_ONLY`), the Session Completion protocol in CLAUDE.md, every bead-closing session.
**Enforcement.** `scripts/dispatch/merge-gate.js`'s queue-only mode (`BW_QUEUE_ONLY` in the session environment) denies, to any Claude session in this repo, `git push` that could update `main` (bare, `HEAD`, `main`/`master`, `--all`/`--mirror`), `bd-merge.js`, and `bd close` of a bead that has a `git_branch` (the queue closes it after merging; the global close guard already requires the branch merged). Other pushes and beads without a branch (epics, decisions) are unaffected; the queue itself runs git in the extension host, not through Claude hooks, so it is never blocked by this.
**Default: ON** (set 2026-10-12), now that bw-rdcs.19/.20 give manual `/bead` beads their own path to Ready to merge (Submit) alongside the dispatcher's — the gap that justified OFF (no Claude session in this repo should still need `bd-merge.js` + `git push` for a bead with a branch). The one residual case, non-bead commits, is the open proposal directly below, and even that proposal's own design routes through the queue rather than a raw push, so it didn't block this. Set as `env.BW_QUEUE_ONLY: "1"` in `.claude/settings.json`, and the kit config key that selects the Submit ending (`submit: true` in `.claude/kit/config.json`) turned on, both after the human's one-time "confirm kit edit".
**Commits that belong to no bead (PROPOSAL, awaiting the human's confirmation):** docs, decision entries and bd housekeeping (e.g. 3845a46) get a bead like everything else: a small `chore` bead whose branch carries the commit, merged by the queue. The cost is one cheap bead per batch (decision entries appended by a bead already ride that bead's branch and need nothing extra). `bd` data itself is not a git commit (`refs/dolt/data`), and `.beads/issues.jsonl` is a passive export that need not be committed. No direct commits to `main`, so the invariant has no exception. Alternative if that proves heavy: let the human commit and push docs-only changes by hand (typed directly, not through a Claude session) — an explicit exception to "the human does not push."
**Revisit if.** The repo gains a second committer; an autonomous merge/push causes an incident; the non-bead-commits proposal above is confirmed or rejected.
*Refined 2026-10-26 (bw-rkyk, approved by the human in the session): bead branches follow origin through a rebase.* What matters most is not losing work, so the order of protection is: `main`'s content and history first, then any shared branch's; a branch one owner works alone needs only its content protected, not its history. A bead branch has one owner at a time (the dispatcher owns it from sling to merge), and rebasing it is the documented way to update it (kit/POLICY.md, "A bead branch is never judged"; bw-kmsq denies merging `main` into it). Under the old rule every handoff push after a rebase failed non-fast-forward and origin's copy went stale; the recurring warning made a force-push look necessary, which led bw-vzhd.13 (10-19) and bw-eptd.11 (10-26) to merge `main` in instead and then fail verify on the same conflict. The lease is pinned to the recorded sha because a plain `--force-with-lease` compares against the last-fetched `origin/bead/<id>`, which any fetch updates, voiding the lease. Agents don't get the exception because they never need it: the push runs in the extension host, consistent with "Beadweaver owns the guardrails where work becomes durable". "Tip reachable from `main`" can never be true of a squash-merged branch, so the queue instead proves origin's copy holds nothing the local branch never had, and before landing it stops the bead (Needs you) when origin's tip is neither the local tip, an ancestor of it, nor a past tip of the local branch. The past-tip clause was approved separately the same day: without it the queue's own rebase, or a failed handoff push, would stop a safe bead.
**Rejected (bw-rkyk).** Per-rebase refs `bead/<id>-r<N>`, or hidden `refs/beadweaver/<id>/<N>`, with no force: refs pile up, and cleanup cannot prove a pre-rebase copy is contained in the squash. Dropping the per-handoff push: loses the only off-machine copy of unmerged work. Letting agents force-push `bead/*`: asks an agent to judge which branches are private, and no agent needs it. A plain `--force-with-lease`: any fetch voids it.
**Applies to (added, bw-rkyk).** `src/dispatch/branchPush.ts`, `src/dispatch/beadWorkspaces.ts` (`push`), `src/dispatch/sessionExit.ts`, `src/dispatch/mergeGit.ts` (`originBranch`, `removeBranch`), `src/dispatch/mergeQueue.ts`, `src/dispatch/mergeBatch.ts`, `docs/design/conventions.md` "Bead branch pushes", CLAUDE.md "Forbidden regardless of profile". No mechanism replaces this entry: the lease, the merge check, the guard and `noForcePush.test.ts` are mechanisms, but the asymmetry itself (the dispatcher may force-push a bead branch, agents may not) is not visible in the code, and a capable agent could plausibly "fix" it in either direction.
**Revisit if (added, bw-rkyk).** A bead branch gains a second concurrent writer (paired sessions, or a human pushing from another clone), or the queue stops squash-merging.
*Superseded in part 2026-11-02 (bw-cquk, epic bw-mjzh; [Bead branches are append-only](#bead-branches-are-append-only-and-nothing-rebases-how-a-bead-lands-is-a-project-setting-2026-11-02-bw-cquk)): the bw-rkyk refinement above goes. Bead branches are not rebased, so the dispatcher's leased force-push, `git_pushed_commit` and the "past tip of the local branch" clause retire (every handoff push is a plain fast-forward); the guard refuses `git rebase` on a bead branch instead of `git merge main`. The ban on agents force-pushing any branch, and on force-pushing or rewriting `main`, stands. Nothing is built yet: the bw-rkyk mechanism stays in force until bw-mjzh.6 lands.*

## Audience, jobs and MVP (2026-10-01, bw-c5g) — audience superseded 2026-10-26, bw-udnu

*The audience sentence is superseded (bw-udnu): PMs first, engineers second, Beads users broadly a lower-priority audience that design must not foreclose; see "The method is the product". The four jobs and the MVP history stand as history.*

**Rule.** Audience is Beads users broadly (not just the author or one team) — so onboarding, errors and docs must work for strangers. All four jobs (bd UI, agent supervision, planning views, code↔issue linking) are in scope long-term; the MVP is job 1 (a human-friendly `bd` UI), chosen over leading with agent supervision because it's the foundation the other jobs build on. Distribution target is VS Code Marketplace and Open VSX, MIT, published by the user running the release command on the user's machine (see "The repo is public; only the user changes its visibility and publishes" above).
**Why.** Recorded here because it existed only in conversation and Beads memories before this bead; without it, "why MVP is job 1 and not job 2" has no durable answer.
**Rejected.** "Just me" and "my team/company" as audience (narrower, less onboarding burden but a different roadmap); leading the MVP with job 2 (agent supervision) — more differentiated but has nothing to supervise without job 1's data model.
**Kind.** outside constraint
**Applies to.** Product roadmap, onboarding/error-message design, `bw-1vx` epic scope.
**Revisit if.** The MVP ships and real users ask for a different job first.

## BeadWeaver v2 technical design is the governing spec (2026-10-03, bw-wurv) — superseded 2026-10-26, bw-udnu

*Superseded 2026-10-26 (bw-udnu, next entry): v2 is source material for the engines, not the governing spec, and the product is the method above the engines. The backend facts in the rule (two backends, one convention set, merge mode, hook locality, Gas Town separate) stand.*

**Rule.** The user-supplied *BeadWeaver — Technical Design (v2)* is the governing spec; the product is a dispatcher (VS Code cockpit + Gas City pack) over two backends — lite (beads only) and Gas City (WSL 2) — sharing one bead-convention set, Lite v0 on Windows first. Merge mode is a setting (`human` default, `auto`); dispatch hooks are project-local so global `~/.claude` hooks stay untouched; Gas Town stays a separate, turn-key backend rather than folding into Gas City's.
**Why.** Five open conflicts between the repo and the new spec were resolved by explicit user answers on 2026-10-03 (audience/priority, merge-mode default, hook locality, Gas Town's independence, where the pack/WSL migration live) — decisions that exist only in that conversation.
**Rejected.** Folding Gas Town into the Gas City backend (proposed on shared-data-model grounds; user rejected it — someone already running Gas Town shouldn't need Gas City particulars); dropping "Beads users broadly" entirely rather than deprioritizing it.
**Kind.** outside constraint
**Applies to.** Whole-extension product scope, `docs/design/`, backend interface, `.claude/settings.json` hook wiring.
**Revisit if.** Lite v0's gate (a week of parallel beads with no collisions) fails for a reason conventions can't fix, or the WSL 2 move is abandoned.

## The method is the product; v2 is source for the engines; two engines by decision (2026-10-26, bw-udnu)

*Written by a standalone bead; flagged for human review (acceptance criterion 4 of bw-udnu).*

**Rule.** Beadweaver's purpose is delegation to AI agents without supervising the machinery, for PMs first and engineers second ([product.md](design/product.md)); the method (intent, guardrails, cost and value, and the views that carry them) is the product. The v2 technical design is source material for the engines, not the governing spec. Lite and Gas City are both engines by decision, Lite possibly permanent; the method sits above both, and nothing user-facing may assume one of them.
**Why.** The purpose moved in three steps that exist only in conversation and untracked drafts: the author's own engine room (2026-10-01..14), then "I didn't actually want to be in the engine room, but I couldn't trust that things would go well in there without my supervision", then "a journey to make sure the engine room doesn't need direct supervision", which is what opens it to non-developer PMs (George, 2026-10-26). "I've already decided that Lite could be permanent" (George, 2026-10-24, how-i-operate §2). Neither the code nor the spec said which framing a new surface should serve; four documents stated four purposes (design review part 1, §1).
**Rejected.** Keeping v2 governing (it describes the author as mayor at a controller and is three weeks behind the thinking). Picking one engine (Gas City's native-Windows support is someone else's bet; Lite is the demo path). The bare-metal developer as a customer (others are extremely focused on that experience). Writing the purpose only in drafts (every agent reads product.md; nobody reads docs/drafts).
**Kind.** outside constraint
**Applies to.** docs/design/ as a whole, every user-facing surface and its vocabulary, the roadmap, the choice of what to build on Lite versus consume from Gas City.
**Revisit if.** Gas City runs natively on Windows (Lite may retire); external users ask for the engine room rather than the method; the Lite-versus-Gas City A/B criteria (how-i-operate §4) are written and decide otherwise.

## Footprints are shelved: no file-contention concept or enforcement for now (2026-10-05, bw-mafk)

*Amended 2026-11-01 (bw-mafk.1): the revisit condition fired. The harness baseline ([bw-hnsm](metrics/harness-baseline-2026-10.md)) shows rebase conflicts at 0.03 per merge in 2026-W43 and 0.17 in W44 (31 conflicts over 375 merges since they were recorded, about 8%). The original rule below is **superseded as of 2026-11-01**; the amended rule is first.*

**Rule.** Footprints are scheduling advice in the wait queue only, never an eligibility rule; pool:plan-* labels stay the hard gate until bw-mafk.6's measurement shows footprints make them unnecessary.
**Why.** The baseline caps the gain near one merge in twelve, and loosening a working gate before its advisory replacement is measured is the irreversible option. The "never eligibility" half is already a mechanism (guard bw-tvqe.8); this entry is needed for the "pools stay" half.
**Rejected.** Retiring pools now; predicting footprints from bead text (speculative, costly); a hard footprint gate (bw-ctfp, reversed).
**Kind.** outside constraint
**Applies to.** `src/dispatch/waitQueue.ts`, `footprintSource.ts`, `hotspots.ts`, `pool:plan-*` labels (conventions.md), `/plan-epic`.
**Revisit if.** bw-mafk.6 shows conflicts per merge not falling, or pools and footprints disagree in practice.

**Superseded (2026-10-05) — Rule.** Beadweaver has no footprint/file-contention concept for now — new views don't introduce it, nothing enforces it — reversing bw-ctfp's "no footprint, no launch" and departing from the v2 spec's footprint principle.
**Superseded — Why.** 0 of 62 beads in this repo carried `metadata.footprint`, so the prior gate made every bead ineligible; Gas Town/Gas City also have no footprint concept, catching collisions after the fact in their merge queue instead — a product call, not a derivable fact.
**Superseded — Rejected.** Keeping bw-ctfp's gate (makes every real bead ineligible); building footprints now (no evidence of real collisions yet).
**Superseded — Applies to.** Eligibility rule 3, verify's footprint-drift check, graph conflicts, the bead panel's footprint section, the `/dispatch` prompt line (the removal of that code stands).
**Superseded — Revisit if.** Parallel sessions actually collide on files in practice (met: W43-W44).

## Session cap raised to 30, with the mechanisms that make it safe to run (2026-10-05/06, bw-dfub, bw-yrru, bw-gmdc, bw-fnjd)

**Rule.** `beadweaver.lite.maxSessions` default moves from 2 to 30 (no upper bound; invalid values fall back to 30). Three mechanisms were hardened to make that concurrency observable and safe: hand-back now fully reopens a bead (clears `claude_session_id`, sets status `open`, keeps worktree metadata) instead of only removing the dispatch label; `ensureReady` auto-starts a down shared Dolt server but the extension never stops it, on editor close or otherwise; dispatch slot/held tiles get one needs-attention vs. quiet-wait split instead of a flat hatch for every held state.
**Why.** At a cap of 2, a bead left `in_progress`-but-unlabelled, an unstoppable background server, or an unlabelled held tile were minor; at 30 they compound — a stale `claude_session_id` on a reopened bead would silently block that session's own one-bead-per-worker claim later, and 30 tiles in one flat hatch hide which actually need a human. This scaling argument isn't visible from the code.
**Rejected.** Hand-back as label-removal only (contradicts the design's "returns to eligible" under `bd ready`); the extension stopping the shared server itself (already detached with no common parent by the time `bd dolt start` returns, and it's a machine-wide singleton other windows may use); per-state marks (gold/red/etc. per held state) for tiles, rejected as busier than a two-way split.
**Kind.** outside constraint
**Applies to.** `DEFAULT_MAX_SESSIONS` (the capacity preference); `DispatchActions.handBack`, `ensureReady` in `src/backend/storageProfile.ts`, and dispatch strip/bead-panel hatch rendering (the contract-level consequences the higher cap required).
**Revisit if.** 30 parallel sessions collide on files or exhaust Claude capacity in practice; Dolt processes accumulate across closed windows; a user expects Hand Back to also reorder the queue.

## Verification runs in temp-folder isolation; permissions are skipped only in a hooks-and-guards lane (2026-10-11, bw-zqnc)

**Rule.** Verification runs against throwaway workspaces, never bw-demo, another real repo, the live `~/.claude` or the live bead store. The real-`claude` harness has two lanes: `launcher` (the dispatcher's own permission flags, for scenarios about permissions) and `off` (`--permission-mode bypassPermissions`, empty profile only, for scenarios about hooks, guards and the workspace). Isolation is a temp folder on native Windows — no OS boundary yet.
**Why.** Agents kept reaching for real repos and the live profile, and kit-install work stalled on permission prompts and on the auto-mode classifier refusing an agent's self-confirmation (bw-rcxh.5). Most verification is about hooks, not permissions, and PreToolUse hooks/deny rules still apply under `bypassPermissions`. The user ruled out any Linux substitute: the behaviour under test (path aliases, PowerShell, junctions, named pipes) is Windows-specific.
**Rejected.** WSL2 or a Linux container for the `off` lane (loses Windows coverage); an allow rule for the guard's confirm command (an agent could confirm for itself); a Windows-capable sandbox now (spike bw-dtfv, not started until the temp-folder lane shows a concrete need); skipping permissions for every scenario (the permission scenarios would measure nothing).
**Kind.** outside constraint
**Applies to.** `scripts/clean-install/` (lanes, `isolatedEnv`), `docs/testing.md` (tier routing), `.vscode/settings.json` (`beadweaver.lite.allowedCommands`).
**Revisit if.** An `off`-lane session writes outside its temp workspace, a test needs an OS boundary the temp folder can't give, or bw-dtfv finds a cheap Windows-capable boundary.

## Development stays on Windows; the Gas City city lives in WSL with its own stores (2026-10-09/10, bw-gesb.1 → bw-gesb.3)

*bw-gesb.3 decides the question bw-gesb.1 deferred — one amended entry, not two.*

**Rule.** Phase 2 builds a working Gas City setup without committing to moving development into WSL (bw-gesb.1); the user then decides (2026-10-10, option A of three, bw-gesb.3): development stays on Windows, the Gas City "city" itself lives in WSL with its own stores, bridged by mirrored networking.
**Why.** Direct user platform choice made on spike evidence (mirrored networking confirmed; WSL `bd` could read/write the shared store; `gc` against the shared store stayed unverified, which is why a two-store bridge, bw-puhq, exists rather than one shared store) — not inferable from the repo alone.
**Rejected.** Moving development into WSL now (no evidence yet it's needed); assuming one shared store between Windows and the WSL city works without a bridge (the `gc`-against-shared-store path is unverified).
**Kind.** outside constraint
**Applies to.** Dev environment setup, the WSL city, networking mode.
**Revisit if.** bw-jwcu shows routing can bridge to a Windows-hosted store, bw-puhq's bridge proves unworkable, bw-gesb.9 passes and gives a reason to want one store, or `/mnt/c` rig slowness becomes a blocker.
*Under test 2026-10-14: bw-dtsm checks one canonical store per project (the Gas City-managed rig store), including whether Windows `bd` can reach it and whether it can sync to a git remote. The user is open to it if it passes. Not decided.*

## Gas Town backend target: the Gastown pack on Gas City first (2026-10-10, bw-vshv)

**Rule.** Beadweaver supports the Gastown pack running on Gas City first; a standalone `gt`-only adapter is deferred — both stay lower priority than Lite v0.
**Why.** Direct user decision on build order (2026-10-10), left open by bw-wurv point 5 — not derivable from code or spec.
**Rejected.** A standalone `gt` adapter independent of Gas City (deferred, not ruled out, but not the first route).
**Kind.** outside constraint
**Applies to.** Gas Town backend epic (`bw-n4c`), its dependency on the Gas City pack and bridge (`bw-puhq`, `bw-gesb`).
**Revisit if.** The pack route's dependencies (cross-store bridge, Gas City itself) prove unworkable, making the standalone adapter the only viable route.

## Dispatched sessions do not run through the Claude Agent SDK (2026-10-12, bw-fmrd)

**Rule.** Dispatched sessions never run through `@anthropic-ai/claude-agent-sdk`'s `query()`; `beadweaver.lite.sessionMode` stays limited to `terminal`/`background`. No new `sdk` mode is added.
**Why.** Anthropic's current docs are unambiguous that a distributed third-party product built on the Agent SDK may not offer claude.ai/subscription login to its users (must use a metered API key instead) — a live probe in this bead confirmed this is a contractual limit, not a technical one (`query()` with no `ANTHROPIC_API_KEY`, pointed at an already-authenticated `claude` CLI, reused that OAuth session without error). That is a different cost model than today's `terminal`/`background`, which rely on the end user's own unmodified `claude` CLI login — a case Anthropic's docs do permit. Separately, an in-process `query()` loop is torn down by an extension-host reload or a VS Code quit, where `terminal`/`background` are independent OS processes the host only watches; the Agent SDK's `canUseTool` route was also already considered and rejected once before, for the permission-ask channel specifically, in the bw-pcvv decision above, for the same reload-fragility reason.
**Rejected.** Using the SDK only if Beadweaver stays single-user/non-distributed (contradicts the stated Marketplace/Open VSX direction, even while on hold); billing `sdk` sessions on a separate API key instead of the user's subscription (changes the cost model users already rely on; not pursued further). A full comparison matrix (`scripts/clean-install/runners/sdk.js`, `docs/design/clean-install.md` section 7) shows the SDK is otherwise at least as capable as `background` — permissions, isolation, launch-control, take-over and observability are all at parity or better — so this is a one-reason rejection, not a broad one. Gas Town/Gas City (bw-vshv, above) remains the already-planned, ToS-clean route to "sessions without a visible local terminal", since its sessions run remotely rather than avoiding a terminal via the SDK.
**Kind.** outside constraint
**Applies to.** `beadweaver.lite.sessionMode`, `src/dispatch/launcher.ts`, `src/dispatch/processRunner.ts`.
**Revisit if.** Anthropic grants written approval for a distributed product to reuse claude.ai/subscription login via the Agent SDK; Beadweaver's distribution plans are dropped for good, removing the "other people's subscriptions" concern; or a future SDK version adds a detached/out-of-process execution mode so a session survives an extension-host reload the way `terminal`/`background` already do.

## Detecting a red main runs manually for now, not wired into every workspace (2026-10-13, bw-auda.4)

**Rule.** `scripts/dispatch/check-main-health.js` (`npm run check:main-health`) runs by hand, after a merge; it is not wired into the merge queue, a scheduled task, or the Linux lane.
**Why.** The mechanisms we have for execution are either a poor match or are broken.
**Rejected.** Wired into the merge queue (would run against every installed workspace, not just this one); a Windows scheduled task; the Linux lane (currently broken).
**Kind.** outside constraint
**Applies to.** `scripts/dispatch/check-main-health.js`, `docs/testing.md`.
**Revisit if.** The Linux lane is finished, or Beadweaver can scope automation to one project instead of running it in every installed workspace.

## The capacity-meter SDK probe stays despite bw-fmrd's login-reuse concern (2026-10-16, bw-wczf)

**Rule.** `src/dispatch/capacity.ts`'s `probeCapacity`/`makeCapacityQueryOpener` (the Agent SDK's experimental `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` control request, opened via a never-yielding `query()`) stays as the capacity meters' only source for five_hour/seven_day rate-limit utilization; the vendored SDK dependency (`scripts/vendor-sdk/run.js`) is kept. Amended by bw-cmys (2026-10-18): the vendored closure now ships only the SDK package itself (`sdk.mjs` and its own declared `files`), not the ~250MB platform-native binary or the peer-dependency closure that used to come with it (`@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`, `zod`, and everything they pulled in) -- `sdk.mjs` imports nothing but Node builtins, and the probe now passes the user's own installed `claude` as `pathToClaudeCodeExecutable` (`src/dispatch/claudeExecutable.ts`'s `resolveClaudeExecutable`) instead of relying on the SDK's bundled binary. Confirmed live: the probe still returns real `five_hour`/`seven_day` readings through the user's own `claude.exe`, independently of the SDK's `claudeCodeVersion`.
**Why.** bw-wczf's spike found no CLI route — no subcommand, flag, `--output-format` field, or local file — exposes the same data at zero token cost without a live session; the one route that carries the right shape, the `statusLine` hook payload, only fires inside a running interactive/background session and so carries the same claude.ai-login-reuse exposure bw-fmrd flagged, with no savings over the current probe. bw-fmrd itself didn't cover this probe — it ruled on dispatched sessions' own `query()` loop, not a one-shot, prompt-less control request opened independently of any bead — so the login-reuse question for the probe specifically needed its own answer; asked live and confirmed by the user, 2026-10-16.
**Rejected.** Dropping the capacity meters outright (loses user-visible value over an unresolved, not a confirmed, ToS concern — the probe never sends a prompt or spends tokens, unlike the dispatched-session case bw-fmrd ruled on); gating the probe behind a setting (no concrete trigger yet to gate on).
**Kind.** outside constraint
**Applies to.** `src/dispatch/capacity.ts`, `src/dispatch/claudeExecutable.ts`, `scripts/vendor-sdk/run.js`, the capacity meters (`src/extension.ts` ~448-456).
**Revisit if.** Anthropic's docs change what a distributed product's one-shot, prompt-less `query()` may read from a user's own claude.ai login; a future `claude` CLI version exposes the same five_hour/seven_day fields through a documented non-interactive route; or bw-fmrd's own concern is resolved (written approval, or Beadweaver's distribution plans drop for good).

## Dependency views: position shows structure; state rides on the card (2026-10-17, bw-pwtv)

**Rule.** In the Dependencies, Focus and Matrix views (epic bw-uczr), a bead's position comes only from its dependencies (and, in the matrix, epic order); its state is carried by the card's icon, word, weight and line style, never by a column or lane.
**Why.** The user's direction after reviewing seven options ([docs/design/dependency-graph.md](design/dependency-graph.md), the bw-pwtv canvas): position is the strongest visual channel and the card already says state, so spending position on state repeated it and crushed long chains into one "Later" column, where their lines looped into what looked like a box.
**Rejected.** Uncapped state columns (option A; today's lanes graph keeps its columns); state lanes inside the dependency graph.
**Kind.** outside constraint
**Applies to.** `webview/dispatch/{depGraph,focus,matrix}`, `src/views/dependencyLayout.ts`. Amends rev 4 §1's Position row ([source](design/source/dispatch-views-rev4/README.md#1-the-visual-system-applies-everywhere)) for these views only; the lanes graph keeps it.
**Revisit if.** Users can't find "what can I start now" in these views without the columns.

## Beads level: epic rows in plan order; the horizontal layout is still being trialled (2026-10-25, bw-uczr)

**Rule.** In the Dependencies view's beads level, epics are stacked one per row in model.epics order (Other last), never placed in columns by the dependencies between epics. Inside a row, position comes from dependencies only. Three horizontal modes (Current, Own epic, Shared axis) stay switchable until the human picks one; the losers are then removed.
**Why.** User, 2026-10-25: a flat list of epics top to bottom, where the horizontal room holds each epic's beads; the dependency map should drive the horizontal layout. Which scope of dependencies works best is to be judged by eye.
**Rejected.** Epic boxes as ELK layers (today's layout: the box position follows the dependencies between epics, not the plan); a persisted or setting-backed toggle (it's an experiment).
**Kind.** outside constraint
**Applies to.** `src/views/dependencyLayout.ts`, `webview/dispatch/depGraph.tsx`. Refines "Dependency views: position shows structure; state rides on the card" for the beads level only.
**Revisit if.** The human picks a mode after the demo (bw-uczr.21); the entry then records the pick and the toggle is removed.

## The Graph view drops its state columns too; cards carry state (2026-10-30, bw-pter)

**Rule.** The Dispatch Graph view no longer places a card by its state: no Ready / In flight / Next / Later columns, no full-width row per epic, no Needs planning band, no column headers. Inside each epic's box, position comes from dependencies only (the Dependencies view's own-epic layout); the card's state icon and word say its state.
**Why.** Human, at bw-pter's prompt: the goal of the view is information density -- seeing as much of an epic's content at once as possible -- and the card already says what state a bead is in, so the columns spent the strongest visual channel repeating it.
**Rejected.** Keeping rev 4's state columns in the Graph view (the carve-out in "Dependency views: position shows structure; state rides on the card"); state lanes or bands inside the epic boxes.
**Kind.** outside constraint
**Applies to.** `webview/dispatch/graph.tsx`, `src/views/dependencyLayout.ts` (`layoutEpicParts`, `layoutGraphView`), [dispatch-views.md "Packed epic boxes, no status columns"](design/dispatch-views.md). Ends that entry's "today's lanes graph keeps its columns" exception: rev 4 §1's Position row no longer holds for the Graph view either.
**Revisit if.** Users can't find "what can I start now" in the Graph view without the columns.

## Epic boxes stack top to bottom; they are not packed toward an aspect ratio (2026-10-30, bw-zmze)

**Rule.** In the Graph view and the Dependencies view's beads level, epic boxes stack one per row, top to bottom, left-aligned, in epic order with No epic last, each as wide as its own content. They are never packed side by side toward a target aspect ratio (bw-pter's and bw-uczr.14's 16:10 `packRows`), and never stretched to the panel's width. In the beads level a cluster of epics joined by cross-epic lines stacks as one unit, its epics side by side as ELK placed them.
**Why.** Human, 2026-10-30, after bw-pter shipped: the Graph panel is wide and short, so the packed boxes came out as two or three epics in one row running off the right edge, and reaching the rest meant scrolling sideways or zooming out until the text was unreadable -- "epics should stack vertically." Scrolling down a column of epics is the natural motion in a panel; packing toward 16:10 optimised a ratio, not reading. Clusters stay whole (human, at bw-zmze's prompt) so their cross-epic lines keep ELK's left-to-right routing.
**Rejected.** Packing toward 16:10 (or any ratio) -- wide rows overflow; full-panel-width lanes per epic (bw-pter removed them: they spent width on emptiness); splitting a beads-level cluster into one epic per row (would need the Graph view's router for its cross-epic lines, a much larger change).
**Kind.** outside constraint
**Applies to.** `src/views/dependencyLayout.ts` (`stack`, `layoutEpicParts`, `layoutBeads`); the epics level (`layoutEpics`, ELK's own `elk.aspectRatio`) and ELK's packing of one lone group's own beads are unaffected.
**Revisit if.** Many small epics make the column so tall that a reader loses the overview, or the panel becomes tall and narrow by default.

## Root causes are acted on where they are listed (2026-10-17, bw-pwtv)

**Rule.** The Focus view's trace panel gives each root cause its state's first verb as a button; Peek stays without verb buttons.
**Why.** The cause is usually several steps upstream and off screen, so reaching its context menu is the click-hunt the view exists to remove (user, 2026-10-17: act "right there").
**Rejected.** Context menu only (bw-vczt.7's reasoning, which assumed the bead you act on is the one you selected); buttons in Peek too (not asked for).
**Kind.** outside constraint
**Applies to.** `webview/dispatch/trace.tsx`, `src/views/dispatchPanel.ts` (verb routing). Supersedes in part bw-vczt.7's "no verb buttons" ([archived](decisions/archive/product.md#peek-replaces-the-graph-popover-the-bead-menu-in-four-groups-s-space-enter-and-esc-on-the-hovered-card-2026-10-09-bw-vczt7)) for the trace panel only.
**Revisit if.** A button acts on a different bead from the one its row names, or users ask for verbs in Peek as well.

## No-progress backoff lives in the kit, not globally (2026-10-17, bw-mfqw)

**Rule.** The no-progress/backoff guard (`kit/hooks/bd-no-progress-guard.js`) ships only in the in-repo kit; it is not duplicated into the user's global `~/.claude/hooks`.
**Why.** The triggering incident (bw-dasy, 2026-10-14) was a dispatched session running Beadweaver's own kit — the asset that ships to every Beadweaver user and every dispatched/`/bead` session — and it's the only copy with a test harness here (`kit/test/test-no-progress-*.js`, clean-install K1/K2) guarding against regressions. A global copy would throttle tool calls in the user's unrelated projects with no review harness there.
**Rejected.** A global `~/.claude/hooks` copy alongside the kit one (the bead's own "and/or" framing): deferred, not ruled out — it has no test harness in this repo, and a bug there would affect every other project, not just Beadweaver's.
**Kind.** outside constraint
**Applies to.** kit (process component).
**Revisit if.** The user wants the same protection in projects that don't run the Beadweaver kit, or wants this extracted into a standalone reusable hook package.

## Attention hierarchy: two bead trees, Active Beads and All Issues (2026-10-17, bw-fvas; amended 2026-10-19, bw-nzzt.1; amended 2026-10-22, bw-kbyk; amended 2026-10-24, bw-nzzt.6; amended 2026-10-30, bw-hbeg; amended 2026-11-21, bw-szyr.5)

*Flagged for human review (the bw-hbeg amendment).*

**Amended (2026-11-21, bw-szyr.5; user decision, text landed as written in epic bw-szyr).** Working reads top to
bottom as a conveyor belt (lifecycle order, bw-eptd.7 stands): with a long queue, one plain leaf row per epic at the
top ("bw-jmuy: 9 more queued"), then the next few to start with the next starter lowest, directly above the first
running row; the pane opens scrolled to the bottom of Working (once, never on a refresh); the full ordered queue,
with wait reasons, lives in the Dispatch panel, grouped by epic. Three flat groups and no sub-groups (bw-hbeg) stand.
**Why.** With hundreds of queued beads the running sessions sat under hundreds of rows and the header read "Working
(503)"; the user's own sessions are the end of the belt, so that is where the pane opens.

**Rule.** *(bw-hbeg, superseding the seven nodes, the first-move sub-groups and Landed's name below.)* Active
Beads is three flat groups — **Working (n)**, **Needs You (n)**, **Done (…)** — always shown (an empty one "(0)",
bw-kbyk still applies), each header words and a count with no icon, no sub-groups. Needs You holds only definite
human-only signals; the four heuristics (a stalled or no-commit session, a queued bead past `waitAlertMinutes`, a
stale claim) are Working, flagged on the row, and the shared model moved with them (`attentionGroupOf`,
`activeNodeOf`), so the graph's Act-now lane and the activity-bar badge follow. Gate-label and label-conflict beads
are Needs You (no automatic repair exists). `cleanup-pending` splits by who moves next: Done when the reconciler
will retry it, Needs You when it cannot (its retry-cleanup rule *offers* those). Needs You is ordered newest
`updated_at` first, whatever the state; each row's icon names its state. Bead-row dependency expansion is a
setting, default off. *As amended through bw-nzzt.6:* the sidebar has two bead trees: **Active Beads** (all seven lifecycle nodes, always —
an empty one shown as "‹Label› (0)" with no expand arrow, since stable row positions beat a
shorter list (bw-kbyk, user direction 2026-10-22; until then empty nodes were omitted and the rows
below jumped as beads moved) — in this order — Blocked, Queued, Working, Verifying, Needs you, Ready to merge, Merging — with
Needs you grouped by first move, not root cause: Answer, Check on it, Tidy up — those three always
shown too, an empty one as "‹Label› (0)" — then Landed, always last, "Landed (0)" when nothing
landed in the window (bw-nzzt.6, user direction 2026-10-24: these categories never disappear, not
a setting)) and **All Issues**
(the Epics pane renamed: epics, a "No epic" node for every open non-epic bead with no parent, and
status/type/text filters as native title-bar buttons). The Needs you, Queue and Sessions panes are
gone, absorbed into Active Beads; the Issues pane is gone, absorbed into All Issues. `Blocked` in
Active Beads means a `waiting` bead with at least one open blocker itself in an Active Beads node
— waiting on something in flight, not merely waiting on something open; every other `waiting` bead,
and every `ready`/`gated`/`draft`/`deferred` bead, has no Active Beads node at all (All Issues
only). Session liveness ("session live" / "session ended" / "session unknown"; no word for none)
is a pill on every row, never a tree category. The bead graph keeps rev-4's own 7 legend groups
unchanged: the sidebar no longer shares the graph's grouping function. Full derivation:
[dispatch-views.md §4.12](design/dispatch-views.md).
**Superseded (2026-10-17 original rule, amended 2026-10-19 by bw-nzzt.1).** The sidebar used to
read the *same* grouping function as the graph: a new top-level Active group (something executing
on the bead right now — `in-session` not stalled, `retrying` not dead, `verifying`, `merging`)
ahead of the graph's existing 6 remaining legend groups unchanged (Needs you, Queued — including
`dispatch-submitted` — Yours, Ready, Blocked, Needs planning), with session liveness a badge on
every row and `gate-label`/`label-conflict` a badge on the row's one true group rather than a
second home. That grouping (`sidebarGroupOf`/`sessionPresenceOf`, bw-xuxj) is superseded here by
`activeNodeOf`/`activeBlockerOf` (bw-nzzt.1): `awaiting-merge` now leaves Needs you for its own
Ready to merge node instead of sharing it, and `submitted` joins Verifying instead of Queued.
**Why.** User direction 2026-10-18: four overlapping panes (Needs you, Queue, Sessions, Issues)
each showed part of one bead's journey, so nothing showed in one place what is in flight, what
waits on the human and what starts next; the user does not use the Queue pane; and a bead with no
parent epic appeared in none of the four. Scoping Blocked to waiting-on-*active* only (not every
waiting bead) matters because all waiting beads (40 at the time) would otherwise bury in-flight
work under Blocked. bw-hbeg (user direction 2026-10-30, and VS Code's UX guidance "avoid deep
nesting"): the first-move sub-groups cost a level of indent and a header each for a split the row
icon already conveys, and VS Code's tree gives every leaf row a twistie gap whenever its parent has
an icon or a sibling is collapsible — icon-less headers and non-collapsible rows return that width.
A heuristic in Needs You trains the human to skim past Needs You.
**Rejected.** One sub-group per Needs You kind (~15 kinds — `stalled` and `needs-input` differ in
first move, not root cause, so they share a sub-group); a webview filter header for All Issues
(loses native VS Code tree behaviour); every waiting bead under Blocked (buries in-flight work
behind the common case of a bead simply waiting its turn). bw-hbeg: keeping the first-move
sub-groups, collapsed (still nests, still costs the twistie gap); Done for every cleanup-pending
(hides the dirty-worktree case, which only a person can resolve).
**Kind.** outside constraint
**Applies to.** `src/dispatch/model/dispatch.ts` (`activeNodeOf`, `activeBlockerOf`,
`activeBeadsGroupsOf`), `src/views/dispatchTreeModel.ts` (`SESSION_PILL_LABEL`),
`src/views/needsYouModel.ts` (`NEEDS_YOU_FIRST_MOVE`, the agent-blocked row's own label — no longer
the bare word "Blocked", absorbing bw-uwrt), `docs/design/dispatch-views.md`. The pure model is
implemented here (bw-nzzt.1); the UI wiring (replacing the Needs you/Queue/Sessions panes with
Active Beads, and the Epics/Issues panes with All Issues) is bw-nzzt.2 through bw-nzzt.4.
bw-hbeg adds `src/dispatch/model/dispatch.ts` (`activeBeadsGroupOf`, `cleanupRetryable`),
`src/dispatch/reconcile.ts` (`retryCleanup`'s offers), `src/views/needsYouModel.ts`
(`activeBeadsNeedsYouRows`), `src/views/dispatchTrees.ts`.
**Revisit if.** A future rev-4 revision changes the graph's own 7 legend groups in a way Active
Beads should track; users find a heuristic (stalled, no commit) is missed in Working often enough
that it needs Needs You after all; the Now tab (bw-rjtj) adopts the three groups and the two
should share one builder.

## Two complete surfaces: the sidebar alone and the Dispatch panel alone each do everything (2026-10-19, bw-eazq)

*Flagged for human review.*

**Rule.** Every user capability is reachable from the sidebar alone and from the Dispatch panel
alone; opening a focused editor tab (bead details, decision screen, Ask form, Drafts) is the only
allowed hand-off.
**Why.** User direction 2026-10-19: customers work either sidebar-only or panel-only and must
never be forced to switch mid-task. Duplication between the two surfaces is deliberate.
**Rejected.** One primary surface with the other as a summary; identical rendering in both (trees
and a canvas each do different things well).
**Kind.** outside constraint
**Applies to.** package.json menus, src/views/actionCatalogue.ts, src/views/dispatchPanel.ts,
src/views/dispatchTrees.ts. Enforced by the parity test (actionCatalogue.test.ts); this entry
records why parity matters, which the test's allow-list cannot.
**Revisit if.** One surface turns out unused, or a capability cannot be expressed natively in one
of them.

## Store topology: the repo declares a Dolt server; no per-user file overrides it (2026-10-20, bw-zanh)

*Human decision 2026-10-07 (coordinator session, bw-zanh note); written at the human's direction
2026-10-20.*

**Rule.** This repo's bead store runs in bd's server mode, declared in the committed
`.beads/metadata.json` (`dolt_mode: server`, database `beadweaver`; `bd dolt show` reports it as
`Mode: per-project` with a live server connection). The per-user `~/.beads/config.yaml` keeps
`dolt.shared-server` off or absent, so bd never substitutes a different store for the one the repo
declares, and `bd show` prints no shared-server Notice. Topology is declared in the repo, never in a
per-user file.
**Why.** bd resolves a repo/global conflict in favour of the global file, with only a stderr
Notice: on 2026-10-07 `~/.beads/config.yaml` set `dolt.shared-server: true` while the repo pinned
embedded, and every command ran against the global choice. Nothing in the code makes that precedence
visible, and a clean install (bw-thax) can only see what the repo declares. Server mode itself is
the human's call for a store with up to 30 concurrent writers: the spike
([docs/spikes/dolt-server-reliability.md](spikes/dolt-server-reliability.md), row 7) measured
embedded-mode write queueing at a 10.4 s worst case against 1.9 s under a server. bw-eyrh's "not a
Dolt server" governs the read path only and stands.
**Rejected.** Embedded mode (no extra binary, but the write queueing above); the global
`shared-server` flag as the declaration (one process for every project on the machine, declared
outside the repo, so an installer cannot see or check it); the Notice as the safety signal
(`checkStore`'s direct comparison, bw-chny, is the enforced check instead).
**Kind.** outside constraint
**Applies to.** `.beads/metadata.json`, `~/.beads/config.yaml` (`dolt` block),
`src/backend/storageProfile.ts` (`checkStore` compares bd's effective store with this declaration),
[docs/design/clean-install.md](design/clean-install.md).
**Revisit if.** bd lets a repo pin its topology so a per-user file cannot override it; the store
moves into Gas City (WSL), where the city owns the Dolt server; or a measured write stall appears
under server mode.

## Capacity warns and asks; it never silently holds work (2026-10-24, bw-hjrn)

**Rule.** Capacity never stops a running bead or quietly refuses a start: it warns as a period
heads for run-out, and before a queued start that would go over it pauses and asks once per period;
unanswered means hold until that period resets.
**Why.** User direction 2026-10-24 (re-planning bw-hjrn.5): a low-fuel light, not a governor. The
user decides whether the rest of their plan goes to dispatch; a queue left running must not eat the
reserve they keep for their own work, nor stop without saying so.
**Rejected.** Design handoff rev 4 section 6's enforced dispatcher rule ("never spend into a
reserve" as a hard stop; docs/design/source/dispatch-views-rev4/README.md:341-351), which takes the
choice away and holds work silently. Warnings alone with no ask: an unattended queue would still
run the week out.
**Kind.** outside constraint
**Applies to.** src/dispatch/waitQueue.ts, src/dispatch/launcher.ts, the capacity outlook and gate
(bw-hjrn.7, .11), Needs You. A mechanism cannot carry this alone: the governing design source says
the opposite, so an agent reading it would build the hard stop.
**Revisit if.** Users ask for an automatic hard stop, or API plans expose real spend limits.

## v2's advisors are dropped; the human judges value per epic; execution-order work runs measurement-first (2026-10-31, bw-ccep)

*Standalone bead, flagged for human review. Records what the 2026-10-26 Rollout rewrite (bw-udnu, [product.md](design/product.md#rollout)) left implicit, and the sequence the user approved on 2026-10-31.*

**Rule.** The v2 advisors ([technical-design-v2.md "AI advisors"](design/source/technical-design-v2.md#ai-advisors): the disposition advisor and the portfolio planner, v2 rollout step 6 "Advisors and review") are dropped, not deferred: no automated agent judges a bead's value or flywheel, and no roadmap phase waits on one. The v2 score ([technical-design-v2.md "Selection and ranking"](design/source/technical-design-v2.md#selection-and-ranking)) stays, re-homed as stage-3 work: its value and flywheel inputs are set by the **human, per epic**, children inheriting unless overridden per bead (bw-1wr.13 decides the keys; bw-1wr.14, .16, .15 build it). Work on execution order runs in this sequence, each step gated on the one before where named: (0) a baseline from the recorded event log (bw-hnsm: sessions running vs outcomes, rebase conflicts per merge, cost per merged bead; bw-dqpn: per-criterion judgment history, the phase 5 gate); (1) the value ranking, independent of 0; (2) concurrency as a recommended dial, after 0 (bw-hjrn.17); (3) conflict-aware batching, advisory only, after 0 (bw-mafk, revived narrowly); (4) typed resources beyond sessions, after 2; (5) the forecast view, after 1, 3 and 4 (bw-xjzf automated).
**Why.** Stage 3 ([product.md](design/product.md#purpose)) keeps three decisions human: what to build, what good means, and what it was worth; a planner that scores value would take the third away, which is the opposite of the thesis. The score's mechanical half already runs (`deriveDispatch`'s effective priority, unblock count, age) and was only waiting on judgments, so the cheapest honest source of those is the person who already states each epic's customer value in `/plan-epic`. Measurement goes first because the constraints are not yet known: 28 rebase conflicts in 340 merges since 2026-10-19 (about 8%) cap what file-aware batching can save, and the concurrency at which throughput per session bends has never been measured (the 2026-10-20 runbook cut `maxSessions` from 30 to 8 on an impression). Assumptions taken without an explicit answer, so they are visible: the objective is value landed per unit of human attention with cost as a constraint; concurrency is a dial the user sets, never a controller; footprints are scheduling advice, never an eligibility rule.
**Rejected.** Keeping the advisors as a deferred phase (nothing on the roadmap would ever trigger them, and five places pointed at a "phase 6" that had become a different phase); a planner that judges value with sticky human overrides (v2's shape: moves the one judgment stage 3 reserves for the human); building conflict-aware batching first (its ceiling is one merge in twelve); an automatic concurrency controller (bw-hjrn.13's rule: never change a setting without a click).
**Kind.** outside constraint
**Applies to.** `src/dispatch/model/dispatch.ts` (rank modes and the score-off comment), [dispatch-views.md §4.8](design/dispatch-views.md#48-ranking) and Q17, [architecture.md](design/architecture.md), [product.md Rollout](design/product.md#rollout); beads bw-1wr.13/.14/.15/.16/.18, bw-hnsm, bw-dqpn, bw-hjrn.17, bw-mafk, bw-xjzf.
**Revisit if.** The human override rate on judged epics stays near zero for a month (then a suggested judgment costs nothing and a planner-as-draft is worth a look), or the baseline shows a constraint the sequence has in the wrong place (for example conflicts well above 8% of merges, or no visible concurrency bend at all).

## Costs are shown in the unit the user is billed in (2026-10-31, bw-stxq)

**Rule.** Usage a plan covers is shown as capacity (share of the week and the 5-hour window), never
as a per-bead dollar charge; dollars appear only as a labelled "of your plan" equivalence (chiefly
capacity left unused) or as real charges, for extra usage past a limit and for API billing. The
billing mode is detected per session, not assumed.
**Why.** User direction 2026-10-31 ([docs/drafts/cost-design.md](drafts/cost-design.md), bw-nhzc):
list price overstated a plan user's cost by at least 39× (about $740 of list price against a weekly
cap worth about $23 of a $100/month plan, week reset 2026-10-28). It also hid the two things a plan
user acts on: capacity going unused, and the moment real money starts.
**Rejected.** List price as the cost for everyone (today's behavior; right only for API users).
Amortized plan dollars per bead (presents as a charge something that isn't one). Showing covered work
as $0 (hides overspend: a runaway bead in a quiet week would look free).
**Kind.** outside constraint
**Applies to.** The Bill and the Why section (`src/dispatch/bill.ts`, `src/views/beadPanelHtml.ts`,
`src/views/decisionHtml.ts`), the capacity meters and weekly statement, the sling preview, the queue's
asks; epic bw-stxq. `costPrices.ts` stays as the source of the "at API rates" evidence and of real
charges.
**Revisit if.** Anthropic bills plan usage per token, or a user population on API keys outgrows plan
users enough that list price should lead.

## Stealth is the user's explained choice at setup, stored outside the repo (2026-10-30, bw-dfsv)

**Rule.** Each repo is Shared or Stealth by the user's recorded choice (~/.beadweaver/projects/<name>.json), made on the setup page with its implications shown; every code path that writes into the repo, its remote or its history consults that mode.
**Why.** The human (2026-10-30): the mode has consequences for the user's team and deserves an informed choice, not a silent switch; storing it in the repo would itself be a leak.
**Rejected.** Inferring the mode from whether .beads/ is tracked (silent switch; used only to pre-select the recommendation). A tracked setting (leaks in Stealth).
**Kind.** outside constraint
**Applies to.** setup page, walkthrough, every repo writer; the stealth leak check at verify is the enforcing mechanism.
**Revisit if.** A whole-team mode needs a shared, committed setting.

## In Stealth, only local ignore mechanisms; never a tracked .gitignore or the user's global git config (2026-10-30, bw-dfsv)

**Rule.** Stealth hides Beadweaver and Beads paths with .git/info/exclude and state under ~/.beadweaver only; it never edits a tracked .gitignore, the user's global gitignore or gitattributes, even where bd's own --stealth does.
**Why.** A global edit leaks into every other repo of the user's; a tracked edit is exactly what Stealth exists to avoid (extends bw-efzs, which rejected tracked .gitignore lines for repos we don't own).
**Rejected.** Running bd init --stealth as-is; tracked .gitignore lines.
**Kind.** outside constraint
**Applies to.** stealth init, beadWorkspaces, anything that ignores a path.
**Revisit if.** bd's stealth mode stops writing global config.

## Stack rank is the order; priority and the WSJF score only seed and re-sort it (2026-11-01, bw-kkqa)

**Rule.** Epics carry a stack rank among epics and beads a stack rank within their epic; views and the dispatcher's launch order follow it; bd priority and the WSJF score only place unranked items and re-sort on request, and a reorder writes rank only, never priority.
**Why.** The human found four bd priorities cannot order real work, and wants what they see to be what runs; manual order must stick once set.
**Rejected.** Priority-band-only ordering with no stored rank (bw-1wr.8, 'invent as little as possible', reversed here); the score as the order (takes the ordering away from the human); drags changing priority (bw-1wr.8's band-boundary snap).
**Kind.** outside constraint
**Applies to.** src/dispatch/model/dispatch.ts, src/dispatch/launcher.ts, src/dispatch/model/epicReorder.ts, docs/design/dispatch-views.md §4.8, docs/design/conventions.md.
**Revisit if.** Stack ranks are rarely set by hand (seeded ranks dominate), so the manual order adds nothing over the score.

## The WSJF score: human-judged value, flywheel and size, size measured in API-rate cost on fixed doubling bands (2026-11-05, bw-1wr.13)

**Rule.** Keys `rank_value`, `rank_flywheel`, `rank_size` (integers 1–5), `judged_at` and `judged_children` live on an epic and may be overridden per bead; a bead reads its own value, else its epic's (marked inherited), else unset. Score = (w_v·value + w_f·flywheel + w_u·log2(1+unblocks) + w_e·inflight + w_a·age) / size, unset value and flywheel counting 3 and flagged unjudged. An unset size defaults to the median API-rate cost of the epic's merged children (else the project's), banded 1 under $1.50, 2 $1.50–3, 3 $3–6, 4 $6–12, 5 $12 or more (3 when there is no history). A judgment is stale when the judged bead's children change; it keeps counting, flagged, until the human re-judges. Default weights are the Value-first preset, 2/1/1/1/0.5; the other presets are Equal 1/1/1/1/0.5 and Unblock-first 1/1/2/1/0.5.
**Why.** The human, 2026-11-05, answering with data from the store's 733 merged beads. Wall-clock time (start to handoff) has no correlation with cost (r = 0.00, n = 355; p99 91 h) because it mostly measures waiting on a human. API-rate cost weights usage by model, the closest thing to the plan capacity a bead uses. Fixed bands keep a 3 meaning the same thing over time, and 3 sits on the median ($3.0), matching "missing = 3". Value counts double so the order follows what the human judged matters. Stale judgments are kept rather than reset because epics gain children often, and a ranking must not jump on its own. The judge is always the human (bw-ccep dropped the advisors), so there is no `judged_by` key.
**Rejected.** Wall-clock, output tokens (ignores the model mix) and the billed plan share (the same work changes size with the plan or the week's cap) as the size unit. Rolling quintiles (sizes drift as history changes) and linear dollar bands (about 75% of beads would be size 1). Resetting a stale judgment to 3, or raising a Needs You card for it. v2's equal starting weights (technical-design-v2.md "Selection and ranking"), reversed by the Value-first default.
**Kind.** outside constraint
**Applies to.** docs/design/conventions.md "Judgment keys", docs/design/dispatch-views.md §4.8, the judgment-key reader (bw-kkqa.5), the score (bw-1wr.14), the Edit Bead form (bw-1wr.16), /plan-epic's judgment questions. The API-rate cost is an internal size input only, never shown as money (the billed-unit rule above, bw-stxq).
**Revisit if.** The human overrides the measured size default on most beads; the human override rate, or where merged beads sat in the ranking, shows the score ordering work against the human's judgment; or model prices change enough to shift the bands' shares (today 26/25/26/17/6%).

## Acceptance criteria are written for the human reader first (2026-11-07, bw-cwtp)

**Rule.** Each criterion is one line: a plain claim of what is true for the user, then " Checked by:" and the test or command; a [review] criterion is a yes/no question with "Yes if" and "No if".
**Why.** The person approving at Merge could not tell what was promised; the rule "every criterion names its check" (bw-phxb.3) led agents to lead with the check and bury the claim.
**Rejected.** A two-line claim/check format (criteriaOf counts lines, so it would shift handoff evidence numbering); free prose with no check named (a dispatched session cannot verify it).
**Kind.** outside constraint
**Applies to.** kit/commands/plan-epic.md, kit/commands/bead.md, kit/hooks/bd-create-guard.js, the Merge decision screen.
**Revisit if.** Acceptance criteria get a structured field (claim and check stored separately) instead of one text blob.

## Accuracy over precision: the cockpit may lag but never lies and never blocks (2026-11-22, bw-szyr)

**Rule.** Anything waiting on the user shows within seconds; everything else may lag up to a minute and updates on events, not per-bead polls. Enqueue is one write. Starts are adaptive only, against measured headroom, with no fixed rhythm. Session starts, verify runs and merge reruns draw from one shared budget (`src/dispatch/admission.ts`).
**Why.** Slinging 11 beads (bw-jmuy, 2026-11-21) froze the cockpit for 264 s, 101 s and 112 s in a row, because starts, verify runs and reruns each ran on their own timing and coincided. An agent would otherwise add a poll to make a display more current, or let the merge queue run independently of starts.
**Rejected.** A fixed delay between starts (it wastes an idle machine and still collides with a rerun); a per-bead poll to keep rows current; letting the merge queue time its own reruns.
**Kind.** outside constraint
**Applies to.** src/dispatch/admission.ts, src/dispatch/waitQueue.ts, src/dispatch/mergeQueue.ts, src/dispatch/store.ts, docs/design/runtime-performance.md.
**Revisit if.** Headroom measured on a real machine shows the thresholds (docs/design/runtime-performance.md "Admission") gate too often on a healthy host or too little on a lagging one.

## A handoff runs unit tests plus only the integration tests its change reaches; a miss surfaces after landing (2026-11-30, bw-qhkb.5, epic bw-qhkb)

**Rule.** The handoff check (verify) and the merge queue's re-check run the project's gate commands (compile and the unit tier) and then only the host, git-bd, kit and tooling tests `scripts/select-tests.js` says the change reaches; a change it cannot place selects every integration test. The full pass of every test belongs to main, per group of changes (bw-qhkb.6). The host command is not a gate command. This supersedes "the first verify at handoff does not filter" (bw-zgdn) and the staged path in docs/drafts/test-placement/decision.md (bw-fgxs).
**Why.** The user decided it on 2026-11-29: a handoff check that opens a VS Code window and reruns 831 tests the change cannot affect cost the user's machine (bw-ysqd, a film bead, was checked 10 times in one day; handoff verify ran 117 times in 7 days for 1 failure caught), and a miss by the subset is accepted because the full pass on main reports it. A capable agent would see a selective check as a gap and add the host command back to the gate.
**Rejected.** Running everything at handoff (the cost above); staging the check so only the first verify is full (bw-fgxs: the first verify is the one that costs most and catches least); selecting by changed path prefixes alone (gatePaths cannot tell which host test imports a changed screen).
**Kind.** outside constraint
**Applies to.** `src/dispatch/verify.ts` `checkRerun`, `src/dispatch/testSelection.ts`, `scripts/select-tests.js`, `scripts/run-selected.js`, the project's `gateCommands` (`~/.beadweaver/projects/<name>.json`), docs/testing.md.
**Revisit if.** The full pass on main (bw-qhkb.6) shows the selection missing breakage often enough that landing-time failures cost more than the handoff time saved.

## A scheduled check restarts for a bead that lands, up to the group size, replacing bw-qhkb.6's "a merge mid-run waits for the next run" (2026-12-05, bw-jxjg.2, epic bw-jxjg)

**Rule.** A scheduled check (the full pass) that covers fewer than `passGroupSize` beads (project setting, default 5) is stopped when the target moves, and a new run starts on the new tip with the same group start. A check that covers the group size finishes, and the beads that land during it form the next group. A stopped run is not a failure: no test process is left, the test slot is freed, no red-main bead is filed, and the run log marks it `stopped`.
**Why.** The user decided it on 2026-12-05: a bead that landed in the first minutes of an hour-long run waited for the whole run, and then for a second one, before anything checked it; the result of a run on a tip main has already left says nothing about what main is now. The bound is the other half: restarting without limit would let a busy day finish no run at all. A capable agent would see the restart as wasted work and put the wait back, or see a stopped run as a lost one and move the group start to it, which makes the bisect over the group (bw-zwmx) lose the earlier beads.
**Rejected.** Always wait for the run in progress (bw-qhkb.6's rule: the delay above); restart with no bound (a busy day finishes nothing); stop by elapsed time instead of by beads covered (a run's cost is in what it covers, not in how long it has gone).
**Kind.** outside constraint
**Applies to.** `src/dispatch/fullPass.ts`, `src/dispatch/verifyWorkspace.ts` `runInCleanCheckout`, `src/settings/projectSettings.ts` `passGroupSize`, docs/design/conventions.md "The full pass".
**Revisit if.** Stopped runs outnumber finished ones on a normal week, or the group size of 5 lets a bad bead hide among too many for the bisect to name quickly.

## Cross-process locks are held by the OS, never by a pid file (2026-12-07, bw-rgfh)

**Rule.** A lock between processes is taken through scripts/os-lock.js, which Windows (a named pipe) or Linux (an abstract socket) releases when the holder exits; no lock is a file created with 'wx' and judged stale by its pid.
**Why.** On Windows a deleted file stays delete-pending while any handle is open, so a lock taken as another is released fails with EPERM; pid liveness misjudges reused pids; and check-then-unlink races. Four copies of this lock produced bw-ecca, bw-zphx, bw-nrqa and bw-patt-style fixes.
**Rejected.** One hardened file lock (retry EPERM/EBUSY, rename before unlink): fixes today's error but keeps guessing ownership. proper-lockfile: mtime heartbeats, the same guessing.
**Kind.** outside constraint
**Applies to.** scripts/os-lock.js and every lock between processes.
**Revisit if.** Beadweaver must run on macOS, which has no abstract sockets.

## A held OS lock never depends on its holder answering (2026-12-08, bw-dsrq, epic bw-rgfh)

**Rule.** A lock taken through scripts/os-lock.js is held whenever its address is in use. Nothing may treat a silent holder as a free lock or as a failure. Asking the holder who it is is best-effort, with a short timeout, and is used only for display. holder() tells 'held, no answer' apart from 'free'. Who holds a lock that is busy comes from a record the holder wrote beside it (for test slots, slot-<n>.lock).
**Why.** The holder answers on its own event loop, and a blocked Node event loop cannot serve connections. A run that blocks it (spawnSync in scripts/run-integration.js and test-slot.js) cannot answer for minutes. A waiter that waited for the answer stalled 5 s per ask, up to 50 times, then threw. That is the silent stall this epic exists to remove, and it fails the opposite way from the original bug: nothing leaks, but the waiter hangs. The first design assumed the holder always answers; nothing in the code showed otherwise until bw-qtcj ran a real test runner as the holder.
**Rejected.** Answering from a worker thread or child process in the holder: every holder must remember to start it, and a holder that forgets reintroduces the stall. Raising the ask timeout: slows every waiter and still fails on a long hold.
**Kind.** outside constraint
**Applies to.** scripts/os-lock.js and every caller of take() or holder().
**Revisit if.** Holders move off the main event loop, or os-lock reads the record from the OS instead of asking the process.

## Every repository setting is asked on the setup page; Get started only links to it (2026-12-14, bw-tppe)

**Rule.** The Get started walkthrough never asks a setting itself. A step that needs one opens the setup page (`beadweaver.chooseSetup`).
**Why.** The user found settings spread over walkthrough steps and separate windows confusing (2026-12-14): the mode and the target branch were asked in the walkthrough and again on the setup page, and each extra window was an extra click and a lost place.
**Rejected.** A step per setting (the old five-step walkthrough). Dropping the walkthrough, since VS Code's Get started is where new users look.
**Kind.** outside constraint
**Applies to.** `package.json` walkthroughs, `media/walkthrough/`, the setup page.
**Revisit if.** The setup page grows past one screen of choices.

## What follows a write outside the worktree, or a missing OS boundary, is the user's setting, never the project's (2026-12-22, bw-dhns.11, epic bw-dhns D1)

**Rule.** What Beadweaver does when a session wrote outside its worktree, and when the boundary cannot be set up, is a setting of the user in the local and user layers, never the project layer; the defaults are the user's choice from the reliability report of bw-dhns.12 ([reliability.md](reliability.md)): hold the bead for the user, and start with detection only.
**Why.** A state comparison cannot attribute a change, so no single reaction is right for every user, and a default must rest on measured reliability.
**Rejected.** A fixed reaction: always sending back bounces beads for the user's own edits, never sending back leaves stray writes for the user to clean up. A project-layer setting: a session can reach it.
**Kind.** outside constraint
**Applies to.** `src/settings/settingsLayers.ts`, `src/dispatch/verify.ts`, `src/dispatch/launcher.ts`.
**Revisit if.** Beadweaver can attribute a write to a process.

## Unwatched recordings: Merge asks by default and waits only when the user sets it (2026-12-31, bw-czcn)

**Rule.** When a bead has recorded criteria the user has not watched, Merge asks (Merge anyway or Cancel) and records a Merge anyway; Merge is disabled only under the user's own Wait setting, and Reject is never held.
**Why.** The user chose a setting with the values Off, Ask and Wait, default Ask, on 2026-12-31, in line with the user's principle of 2026-12-03 that Beadweaver never interferes with the user's judgement (bw-azps). A setting that reads like a simple on/off invites the next change to collapse it to one.
**Rejected.** Off and Wait only: a hard block whose only way through is to change a setting. Ask only: the user asked for blocking to be available. Wait as the default: it holds Merge for a user who never asked for it. No code mechanism replaces this entry: the enum shows the three values but not why Ask is the default or why Wait must stay opt-in.
**Kind.** outside constraint
**Applies to.** The decision page and the Merge action (`src/views/decisionHtml.ts`, `src/dispatch/actions.ts`), the setting in `package.json` (bw-czcn.7); the same reasoning turned bw-rabb's "Merge needs every [review] criterion ticked" into Merge anyway or Cancel.
**Revisit if.** Users on Ask routinely press Merge anyway without watching, so the question has stopped informing the decision.

## Chronological log

A dated per-bead record of every decision ever classified for this file, including the ones
folded into the entries above, lives under [docs/decisions/archive/](decisions/archive/index.md)
— history, not required reading. It exists so a bead id in an "Applies to"/"Rejected" field can
still be traced to its original write-up.

**Where to write a new entry:** central decisions happen a few times per *epic*, not per bead.
`/plan-epic` writes the epic's decisions; a child bead that meets the three-part test stops and
asks instead of writing one; a standalone bead (no epic) may write one, flagged for human review.
Append it here, under the Kind it matches, in the format above. See `.claude/kit/DECISIONS.md`
for the full test, the "never a decision" list, and worked examples.
