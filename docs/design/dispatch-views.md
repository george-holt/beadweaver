# Dispatch views: harmonizing the design handoff with the build

[Spec index](index.md) · Inputs:
[design handoff rev 4 README](source/dispatch-views-rev4/README.md) (current; decisions in
[product.md](../decisions/archive/product.md#dispatch-graph-v4-design-handoff-rev-4-is-the-input-and-its-open-questions-are-settled-2026-10-07-bw-vczt1))
and its prototype `Dispatch Graph v4.dc.html`; [design handoff README](source/dispatch-views-handoff/README.md) (revision 2, superseded)
and its prototype `Bead Dispatch Live.dc.html`; [v2](source/technical-design-v2.md);
[conventions.md](conventions.md); [architecture.md](architecture.md); [lite-v0.md](lite-v0.md)

> **Status: proposal, 2026-10-04 — not approved, nothing built.** Part 1 reconciles the handoff
> with the spec and the code. Part 2 is the first layer of a technical design. No beads have been
> filed. Once approved, the decisions move to `docs/decisions/` and this page joins the spec
> index.

---

# Part 1 — Harmonization

## 1. Summary

- The handoff is a **visual and interaction design** for the dispatcher we are already building.
  Its surfaces are new: one Dispatch editor tab, sidebar trees, a status bar item, QuickPick
  commands and a badge. Most of its *model* is already in the code under other names
  (`checkEligibility`, effective priority, unblock count, the held-state query, the inbox).
- It was designed against **machineTranslate's bead store**. It has no `dispatch-*` labels and no
  footprint metadata, so the prototype **infers** held state, sessions and footprints. In this
  repo those are real data or real registries. The inference rules should not be ported. The
  states they stand for should be mapped onto the built lifecycle.
- The biggest semantic gap: the handoff has **two held states** (in session / parked). Our
  lifecycle has **five held labels**, and each label combined with "is a terminal live" means
  something different and needs a different action (§4.1).
- **Footprints are shelved (user, 2026-10-05; [decision](../decisions/archive/product.md#footprints-are-shelved-no-file-contention-concept-or-enforcement-for-now-2026-10-05-bw-mafk), backlog `bw-mafk`).**
  The handoff's footprint gate, footprint chips, "footprint clash" tile state and the slot
  planner's file-overlap checks are **not** part of this design. The built footprint enforcement
  is removed under its own bead (C1).
- The handoff adds four new concepts. **Epic order** (a user-ranked list of epics, used in
  ranking), **gate labels** (`needs-design`, `needs-decision`), **parked staleness** and the
  **slot planner** (batch sling). Each needs a decision before it is built (§7).

## 2. Where the handoff and the build already agree

| handoff | built / spec |
|---|---|
| held = has a `dispatch-*` label ("target") | `heldStateOf`, the held-state query ([dispatch.ts:885](../../src/dispatch/model/dispatch.ts)) |
| unblock count = transitive open dependents; eff = min priority over bead + dependents, "↑ via X" | `computeGraph`'s effectivePriority / unblocks, surfaced as `DispatchItem.priorityFrom` ([graph.ts:54-188](../../src/dispatch/model/graph.ts)) |
| only `blocks` deps count; `related` / `discovered-from` ignored | the `BLOCKS` constant ([graph.ts:11](../../src/dispatch/model/graph.ts)) |
| acceptance-criteria gate | eligibility rule 5, with `flagged` ([conventions.md:62-68](conventions.md)) |
| score formula; value / flywheel default 3, "unjudged" | v2 §Selection and ranking, the same text |
| sessions are terminals named `bead ‹id›`; Show session focuses the terminal (Attach and Take over are gone, bw-eptd.6) | `VsCodeTerminals` ([extension.ts:39-61](../../src/extension.ts)); `showSessionBead` |
| "Needs you": questions, failures, ready to merge | the attention inbox ([architecture.md](architecture.md#attention-inbox-bw-dzsp-retired-bw-aujf)), later folded into `model.needsYou` (bw-aujf) |
| every command usable without the webview; QuickPick of ranked candidates | consistent with "views never call `bd` directly" and the existing command style |
| theme through `--vscode-*` variables | existing webviews already use them |

## 3. What the handoff adds

Five things are new. **Epic order** and **rank modes** (epic-first or priority-first). The
**dispatch bar and slot strip** (capacity at a glance). The **per-epic skill-tree graph** with
tiers, blocker-count badges and an **unblock path**. The **slot planner** (a greedy,
batch filling the free slots, then "Start N"; without its file-overlap checks). The **epic map**. Also new: the native shell (activity
badge, status bar, sidebar trees, 14 commands, `beadweaver.*` settings, walkthrough) and
success metrics.

## 4. Conflicts, and the proposed resolution

### 4.1 Held states: two (handoff) vs five labels × session (built)

The handoff splits held beads into **in session** and **parked**. Parked beads do not use a slot
and are offered "Resume or hand back". In lite, every held label except `dispatch-running` is
*expected* to have no session, because the session ended and verify ran. Those beads are
waiting on the user, not "parked". Proposed derived state, shown with the handoff's visual
grammar:

| label | live terminal | proposed state (tile label) | uses a slot | in Needs you | named fix (bead panel action) |
|---|---|---|---|---|---|
| `dispatch-running` | yes | **In session** (solid blue) | yes | no | Attach (= take over, §4.6; offered only with a registered session terminal, so not in `background` session mode, bw-zfkb.5) · View output (read-only transcript tail; Connect is refused while the session is live, bw-eekp) |
| `dispatch-running` | no | **Session lost** (blue hatch, attention border) | yes (label is the cap counter) | yes | Relaunch · View output · Hand back |
| `dispatch-waiting`, `question` or `permission` | no | **Waiting on you · Question** (or · Permission; hatch, attention border) | no | yes | Show Session · Verify now · Merge · Set aside · Hold (bw-eptd.7; was Answer) |
| `dispatch-waiting`, `question` | yes | **Waiting on you · Question** (its live session waits at its prompt; reconciler R8) | yes | yes (`session-waiting`) | Show Session (and the other four) |
| `dispatch-waiting`, any reason, recorded session has no transcript (bw-jrmm; the session never started) | no | **Waiting on you** (as its reason above) | no | yes | **Relaunch** (a fresh session in the worktree) · Verify now · Set aside · Hold. Show Session reports that the session never started and points to Relaunch; the verify retry is refused without spending a retry. Not offered for Ready to merge or a manual claim |
| `dispatch-waiting`, `blocked`, `checks-failed` or `conflict` | — | **Waiting on you · Blocked on a decision** / **· Checks failed** / **· Merge conflict** (hatch, attention border) | no | yes | Open handoff · Show Session · Verify now · Merge · Set aside · Hold · View decision… (bw-eptd.7; was Retry) |
| `dispatch-needs-merge` | — | **Waiting on you · Ready to merge** (bw-eptd.7; hatch, attention border) | no | yes | Show Session · Verify now · Merge · Set aside · Hold · Merge… · Open diff |
| `dispatch-human` (legacy, bw-eptd.6: read until the reconciler migrates it to `dispatch-running`) | either | **Yours** (hatch; attention border once stale) | no | no (yes once stale) | Set aside |
| `in_progress`, no `dispatch-*` | — | **In progress outside the dispatcher** (hatch) | no | no | — (see C3) |

The dispatch bar keeps the handoff's segments. "In flight, no session" becomes the sum of the
hatched states, and its tooltip breaks them down. **Stale** (`staleAfterDays`) applies to every
hatched state. **Stall** (`lite.stallMinutes`, built) applies only to a live
`dispatch-running` session. They are two settings for two different things (§4.7).

**Built (bw-fnjd):** per-state marks were never implemented — every hatched tile shared one plain
dashed border, so a user hovering a block for a reminder of what the colour meant got only the
bead id/title, and nothing told "this needs you" (session-lost, needs-input, failed,
awaiting-merge, stale `yours`) apart from "this is an expected wait" (fresh `yours`, outside). Two
fixes, both derived from the existing `needsYou` rule
(`src/dispatch/model/dispatch.ts:386`, `needsAttention` in `src/views/dispatchPanelModel.ts`) so
the tile, the bar and the Needs-you tree cannot disagree: (1) every tile's tooltip now adds the
state's label and a one-line meaning (`STATE_LABEL`/`STATE_MEANING`); (2) a held cell needing
attention gets a solid border in the gated/red colour instead of the plain dashed hatch border
(`.cell.hatch.attention`, `webview/dispatch/dispatch.css`) — a shape change, not hue alone, so it
still reads without colour. The per-state gold/red marks this table originally proposed were
dropped in favour of one binary "needs you / expected wait" split, since the finer marks were
never actually distinguished by any downstream logic. The sidebar strip's slot cells never show
anything but in-session/session-lost/idle (only `dispatch-running` beads use a slot), so the strip
needed the tooltip fix only, not a new border.

**Built (bw-feqw):** the strip shows a setup welcome when the workspace folder has no bead store.
`classifyFolder` (`src/backend/folderState.ts`) returns `empty-no-git`, `git-no-store`, `nonempty-no-git` or
`ready` from the folder's top level. `empty-no-git` and `git-no-store` show "This folder isn't set up for
Beadweaver yet" and a "Set up this folder" button, which posts `setup` and runs `beadweaver.chooseSetup`;
`nonempty-no-git` shows a plain not-supported-yet line (bw-kxcp). Both sidebar views are webviews, so
`viewsWelcome` cannot render there. Nothing opens uninvited, and a Stealth repo (store outside the folder)
counts as `ready`.

**Built (bw-vsnu):** `dispatch-human` is one label for two different things — a bead `/bead` was
claimed into directly (no sling record, no `dispatch_session`: `manualClaim` on `DispatchItem`)
and a bead the dispatcher slung and the user then took over (keeps its sling/session metadata
under the label swap, launcher.ts's `doTakeover`). Both showed as the same "Yours" tile with the
same person icon, so a manual claim read as a stuck, never-dispatched bead with no sign a chat
session held it, and its menu offered Hand back to system (certain to refuse: no sling record to
verify against) and Take over/Open terminal (nothing to focus: the dispatcher never opened a
terminal for it). Fix: a manual claim's tile, row and tree description say so without hover (word
"In chat" plus a short prefix of the owning `claude_session_id`, replacing the person icon with
`comment-discussion`), its menu drops Hand back to system and Take over (`VerbSpec.hideWhenManual`,
threaded through `beadContext.ts`'s `beadManual` webview-context key and a `session.yours-manual`
tree contextValue), and `sessionDead` (the claim's `claude_session_id` matches no live Claude Code
process, via the same `liveSessions` set `attributeSessions` already builds) moves it into Needs
you at once as its own kind (`session-dead`) rather than waiting on `staleAfterDays`. Set aside…
is the one verb left on a manual claim, and is how its claim is released.

**Built (bw-fdpq):** `dispatch-failed` is one label for two different things too — a session that
crashed or wrote a malformed handoff, and one that finished a well-formed handoff with
`outcome: blocked` (conventions.md#verify: both set `dispatch-failed`, since a blocked session is
not retried either). Both showed as plain "Failed" with the red error icon, so a session that had
correctly stopped to ask the user to pick between two valid next steps read exactly like a crash.
Fix, UI-only (the label and every retry/merge rule that reads it are unchanged): `verify.ts`'s
`unfinished()` sets a `blocked: true` flag on the `VerifyResult` (and so in the `verify` metadata
record) only for a parsed, well-formed `outcome: blocked` handoff — never for a missing or
unparseable one. `model/dispatch.ts`'s `blockedOf` reads that flag back for a `failed` bead
(`DispatchItem.blocked`), and `needsYouOf` gives it its own `NeedsYouKind`, `'blocked'`, instead of
`'failed'`. `blocked`'s presentation (`needsYouModel.ts`) keeps the `failed` group's hint, session
log, verify log and no-session wording (same underlying state), but a `question`-icon and the
`charts.yellow` colour used for `needs-input`, not red, plus its own "Blocked" label — a decision
point, not a crash. Every needsYou-scoped package.json menu entry for `failed` (Answer, Take over,
Connect, Set aside, View session/verify log) was extended to `blocked` too, since the two act on
the same bead the same way.

**Built (bw-eptd.3): Waiting on you.** `dispatch-needs-input` and `dispatch-failed` are one label now,
`dispatch-waiting`, with metadata `waiting_reason` (`question` | `blocked` | `checks-failed` | `conflict` |
`permission`; conventions.md#lifecycle). Every surface says **Waiting on you** and names the reason with
a word and a codicon from one table, `WAITING_REASON_PRESENTATION` (`model/dispatch.ts`): Question
(`question`), Blocked on a decision (`debug-pause`, never the bare "Blocked" the blocked-on-beads state
uses), Checks failed (`error`), Acceptance criteria not met (`checklist`, bw-derz), Merge conflict (`git-compare`), Permission (`shield`). `stateWordOf`/
`stateIconOf` give the tree rows and the inspector "Waiting on you · <reason>" and the reason's icon;
`cardLook` gives the Graph card the same; Needs You's groups (`needs-input`, `blocked`, `failed`, and since
bw-derz `criteria-unmet`: the handoff came back failing its acceptance criteria, grouped as an *Answer* move with
the `checklist` icon, and its decision form opens with the unmet criteria and the agent's evidence, the failure
verbs of `failed` unchanged)
are labelled "Waiting on you · …" and each row names its own reason. The model keeps `needs-input` and
`failed` as the two *verb families* of the one state (`waitingFamilyOf`: Answer for a question or a
permission; Retry, the logs and Confirm Already Merged… for a failure), so the verb tables and
package.json menus are unchanged. A bead still carrying a legacy label reads the same way (`waitingReasonOf`)
until the reconciler's R7 migrates it. A live session that waits at its prompt is moved to
`dispatch-waiting` (`question`) by R8 and stays `in-session` in the model (`sessionWaiting`, Show session),
since resuming it would start a second process on its transcript; its next turn moves it back to Running.

### 4.2 Concurrency cap: live sessions (handoff) vs `dispatch-running` labels (built)

The handoff computes `free = cap − inSession`. The build counts `dispatch-running` labels
([decision bw-phfp](../decisions/archive/product.md)). Labels are durable and visible to other VS Code
windows, and terminals are not. **Proposal: keep the label count.** A "session lost" bead then
holds a slot until it is relaunched or handed back. That is why it goes in Needs you.

**Amended (bw-eptd.2):** sessions now stay alive after their handoff, so the count is the labels
(`dispatch-running`, `dispatch-retrying`) **plus** any bead with a live `bead ‹id›` session terminal,
whatever its label: a session idle after its handoff, or waiting on the user, holds its slot until
the bead lands or is set aside (the model's `usesSlot`, the launcher and the wait queue agree).

### 4.3 Eligibility: the model's own `deps` gate vs `bd ready`

The prototype computes the deps gate from `blocks` edges alone. The build trusts `bd ready`
(rule 1), which also applies bd's own rules such as status and deferral. **Proposal (revised for
scale, §13):** the display model computes readiness from the `list` snapshot (open, not
deferred, no open `blocks` blocker). It does **not** call `bd ready` on every refresh, because
each call costs about 0.8 s on a store machineTranslate's size. `bd ready` stays the authority at
the moment that matters: the launcher already re-reads it before every launch
([conventions.md:76](conventions.md)). So a bead the model shows as eligible but bd disagrees
about is refused at sling, with bd's reason, and never launched. A unit test pins the model's
readiness rule against `bd ready` output captured on a fixture store, so drift shows up as a
failing test rather than as silent disagreement.

**Built (bw-mmvr):** `bd ready` also omits a child whose open parent is blocked (a `blocks` edge on
an open bead), so `computeGraph` (`src/dispatch/model/graph.ts`) counts a bead's effective blockers
as its own open `blocks` blockers plus its open parent's, transitively (parent via `parent` or a
`parent-child` edge; cycle-guarded). The pin gained a second fixture, `src/test/fixtures/bd-ready-complex/`
(bd 1.3.1, complex bw-demo seed), asserting every model-ready bead is in `bd ready`.

### 4.4 Gates

| gate | handoff | built | proposal |
|---|---|---|---|
| deps | graph wait = 0 | `bd ready` | §4.3 |
| label | `needs-design`, `needs-decision` (setting `gateLabels`) | any `dispatch-*` (and a leftover retired `draft` label, which reads as Gated) | The Draft state, its tile and the Drafts view were removed in bw-qktp. `gateLabels` adds user-defined gates on top. **New eligibility rule** → conventions.md, Q4 |
| footprint | shared *file* with a held bead; footprint optional (`requireFootprint` false) | glob overlap with any held bead; **footprint required** | **none.** Footprints are shelved (`bw-mafk`). The gate strip has three segments: deps, label, criteria |
| criteria | `acceptance_criteria` present | rule 5 | same |
| pools | — | rule 4, built (bw-hjrn.4): `checkEligibility`'s `pool` reason, enforced at launch and the wait queue, not in the 3-segment gate strip | gate strip stays deps/label/criteria; a full pool is a wait (`dispatch-queued`), not a gate a card shows |

The prototype records only the *first* failing gate. `checkEligibility` returns *all* of them.
The tile shows the first, in the handoff's order. The 4-segment gate strip shows all of them.

### 4.5 Work items vs containers; outcomes

- The handoff treats `decision` as a work item. This repo first treated it as a container (a ready
  query of `--exclude-type=epic,decision`), then **retired the type (bw-vgab, user instruction
  2026-11-29).** Why: `decision` is `bd`'s architecture-decision-record type; this repo records
  decisions in `docs/decisions/`, and a question the user must answer is an ordinary task labelled
  `human-only` or `needs-decision`. A decision-typed blocker was invisible in every Dispatch view,
  so the beads it blocked looked blocked with no cause (the 2026-11-05 finding). Nothing reads the
  type any more: the ready query is `--exclude-type=epic`, Sling epic skips only epics, and the kit
  treats only epics as non-implementation. `bd create --type decision` (also `dec`, `adr`) is denied
  by the create guard (`create-guard/decision-type`).
- The handoff's capstone is "the outcome the epic `tracks`". This repo has **no outcome
  layer**, by the user's standing preference and a recorded decision
  ([decisions/process.md](../decisions/archive/process.md)). **Proposal:** the capstone is the epic
  itself: its title plus the first line of its description. That is the prototype's existing
  fallback ("EPIC CAPSTONE"). Drop `tracks` handling. **Answered (Q3):** outcome support is
  dropped. `tracks` comes back later as Gas Town convoy membership, not as an epic-to-outcome
  link.
- Epic resolution (follow `parent` up to the first `epic`, otherwise "No epic") is fine as
  written. Nested epics: use the nearest one.

### 4.6 Sessions and terminals

- **cwd.** The handoff opens the terminal in the worktree. The build opens it in the repo
  root, because the worktree does not exist until the `/bw-dispatch` session claims the bead
  ([extension.ts:51](../../src/extension.ts)). **Resume / relaunch** of an existing held bead can
  use `metadata.git_worktree_path`. The first launch cannot.
- **Model: Sonnet, fixed (built, bw-avma).** Every Lite session's flag line carries `--model sonnet`
  (`DISPATCH_MODEL`, [permissions.ts](../../src/dispatch/permissions.ts)), on first launch, verify
  retry and resume alike (one `liteSessionFlags` line). Spec: technical-design-v2.md "Model by
  role". Without it a session inherits the user's `~/.claude/settings.json` model (Opus in
  practice). There is no setting: a constant is the smaller change, and a setting can be added when
  someone needs another model. *Effort:* no `--effort` flag is passed. v2's "low effort" was written
  for polecats doing small work; beads here are open-ended and the TDD loop (red, green, refactor)
  rewards reasoning, so the session keeps Claude Code's default effort. Revisit if cost data says
  otherwise.
- **Registry survives reload.** `VsCodeTerminals` only knows terminals it opened in this window.
  After a window reload (persistent terminal sessions), the live `bead ‹id›` terminals should be
  re-associated by name on activation. Otherwise every live session reads as "session lost".
  *Measured (bw-avdy, with a sleeper standing in for `claude`):* a reload keeps the terminal's shell
  and process; a full quit leaves a fresh shell and a dead process. `adopt()` reads a terminal as live
  only if its shell pid is the one recorded at launch (procedure and results:
  [lite-v0.md](lite-v0.md#session-persistence-across-reload-bw-bhmc3); registry built, bw-bhmc.3).
- **Liveness and activity (built, bw-bxru).** Claude Code writes `~/.claude/sessions/<pid>.json` per
  running session (`pid`, `sessionId`, `cwd`, `status`). The cockpit polls it
  ([claudeSessions.ts](../../src/dispatch/claudeSessions.ts)), drops dead pids, and attributes a
  session to the open bead whose `claude_session_id` is its `sessionId`, else whose
  `git_worktree_path` is its `cwd`. A bead is live if a terminal **or** a session file says so, so
  unreadable files fall back to the terminal registry. `status: busy` or `shell` (a background job it will be woken by, bw-ktkn) marks the bead *working*
  (`DispatchItem.working`, `in-session` only); the slot cell pulses, and is still under
  `prefers-reduced-motion`. Vocabulary and rationale:
  [decisions/product.md](../decisions/archive/product.md#session-liveness-and-activity-come-from-claude-codes-session-files-2026-10-06-bw-bxru).
- **Attach = take over.** v2 says typing into a live session redirects it, so the cockpit must
  mark the bead user-owned first. **Proposal:** Attach is the existing `takeOverBead`. There is
  no separate "peek" in lite. A focused terminal accepts input, so peek and take over cannot be
  told apart. *Superseded for seeing a session by bw-eptd.2 (below); Take over itself is gone (bw-eptd.6): a manual claim is Running, and Start & show opens an Eligible bead's session shown.*
- **Sessions are hidden until one of you needs the other (built, bw-eptd.2).** Every Lite session's
  `bead ‹id›` terminal is created with `hideFromUser` and never shown by the launcher, so slinging a
  bead puts nothing on screen. The bead row's menu offers **Show session** and **Hide session** in
  every state a session can exist in (`SESSION_STATES`: in session, session lost, retrying,
  verifying, needs input, failed, ready to merge, merging, yours), and both are in the command
  palette. Show session reveals the live terminal, or, with none live, opens a new one resuming the
  bead's `dispatch_session` and shows it; Hide session hides it again while it keeps running. A live
  session whose Claude Code session file says `status: waiting` puts its `in-session` bead in Needs
  you as **Waiting on you** (`session-waiting`, first move *Answer*, the Active Beads *Needs you*
  node), once, and raises one notification "‹id› is waiting on you" with a **Show session** button.
  The session is no longer ended at its handoff: it stays alive, hidden, through Verifying and Ready
  to merge, holds its slot (§4.2), and is closed when the bead lands or is set aside. Panel-only
  today: no sidebar tree row carries Show/Hide session yet (the notification and the palette reach
  them from anywhere). Contract:
  [conventions.md](conventions.md#session-visibility-show-session-hide-session-bw-eptd2).
- **Stopped at start-up (built, bw-jaqs).** Claude Code writes `sessions/‹pid›.‹hash›.key` at launch and
  `sessions/‹pid›.json` only once the session is running, so a live process with a key and no status file a
  minute on (`STARTUP_GRACE_MS`) is held on its terminal before its first turn: a setup screen, a trust prompt,
  a question from a new Claude Code version. Its bead joins Needs you as **Stopped at start-up**
  (`session-startup`, first move *Answer*, notified by default, **Show Session**), whatever its state, and
  the row says it has not started its first turn and for how long. A key file names only a process id, so
  `StartupWatch` (`src/dispatch/startupStuck.ts`) gives it to the bead whose `bead ‹id›` terminal shell is
  an ancestor of that process; one launched under a session that has started is that session's own child and
  is ignored. The process table is listed once per such launch, not per poll. The key file's content is a
  secret and is never read, and its mtime is the launch time. After a window reload that lost the terminal
  there is nothing to match, so no row.
- **Hand back** (lite, no pack) **was replaced by bw-rdcs.9**: it reopened the bead (bw-yrru), so a bead the user
  did not want could be slung again. Now *Hand back to system* returns a taken-over bead to the dispatcher and
  verifies it, and *Set aside…* makes the user choose *later* (`bd defer`) or *never wanted* (closed as won't do); a bead
  never drops back into the queue
  ([conventions.md](conventions.md#ownership-verbs-start--show-stop-set-aside-bw-rdcs9-bw-vbvr-bw-eptd6)).
  Needs a confirmation step (Q7).
- **Relaunch / Resume** after an answer or a lost session is not built (the inbox notes the
  relaunch-after-answer gap). What command does a relaunch run? Q8.

**Session-end log (built, bw-vwjf).** Every session end is appended as one JSON line to
`session-ends.jsonl` under the extension's global storage (`context.globalStorageUri`, the same folder as
`capacity-history`), by `src/dispatch/sessionEndLog.ts`, fed from `SessionRegistry`'s end paths. A record is
`{bead, session, at, code, signal, cause}`: `session` is the bead's `dispatch_session`, `code` the exit code VS Code
reported (`signal` names it when the code is 128 + a signal, so 137 reads `SIGKILL`), and `cause` is who ended it:
`stop` (the Stop verb), `replace` (a new session took the terminal's place), `window-close` (the terminal closed) or
`process-exit` (the command ended, or `adopt` found its shell gone after a reload). It is for explaining an end after
the fact (bw-dnqf: a session cut off mid-tool-call at exit 137), not an input to any decision.
*Retention* is built into the writer, with no other cleaner: each append may prune, at most once an hour (and on the
first append after activation), dropping records older than 14 days and then the oldest records until the file is
under 256 KiB. A line that does not parse is dropped at the same time. A failed write warns in the Beadweaver output
channel and never blocks the session end.
*Investigation of an exit 137 (bw-hzqv) is still open.* Checked 2026-12-08: `session-ends.jsonl` did not exist in
`globalStorage/george-holt.beadweaver/` (the log window covered is empty), so no 137 has been recorded. A record
carries no in-flight tool call or process chain yet; if the first 137 cannot be explained from `{bead, session, at,
code, signal, cause}` alone, extend the record then.

### 4.7 Settings: handoff names vs existing names

| handoff | existing | proposal |
|---|---|---|
| `sessions.maxConcurrent` (default 10) | `lite.maxSessions` (default 8) | keep `lite.maxSessions`; default raised from 2 (v2: "start at 2") to 30 by user request (bw-dfub), then lowered to 8 (bw-jbnb.7: claude launches hung for good at 15-25 sessions), no upper bound |
| `sessions.staleAfterDays` (5) | — | add, as `dispatch.staleAfterDays` |
| — | `lite.stallMinutes` (30) | keep. A different concept (§4.1) |
| `repository.path` | first workspace folder only | **built** (bw-bhmc.11). Answers the open question in [architecture.md](architecture.md#open-questions): one backend, for the configured `.beads` folder |
| `backend.mode` auto/lite/gascity | — | add when there is a second backend. Include `gastown` then |
| `sessions.terminalLocation` | `lite.terminalLocation` | **built**, renamed off `sessions.*` (bw-nzzt.2): that prefix now names the Active Beads pane's own session pill/badge concept, not a dispatcher-session setting |
| `dispatch.requireFootprint`, `footprint.excludeGlobs` | — | drop. Footprints are shelved |
| `dispatch.gateLabels` | — | add if Q4 = yes |
| `ranking.epicMode`, `ranking.weights` | — | add. Default mode is Q2 |
| `notifications.notifyOn` | — | add with the badge slice |
| — | `lite.verifyCommands` | keep |

### 4.8 Ranking

- v2: "sort by effective priority first". The handoff defaults to **epic order first**. Those
  conflict. **Answered (Q2, Q11):** epic order first, where epic order is
  (epic bd priority, created_at, id), the same order Gas City uses for work.
- **Stack rank (bw-aggm, bw-kkqa) supersedes the derived epic order above whenever it is set.** The
  stored `stack_rank` metadata is the order: epics are ordered by their rank among epics, and an
  epic's ready beads by their rank within it; the queue and the dispatcher's launch order (`slingNext`
  takes `queue[0]`) are epic rank, then child rank. An item with no (or a malformed) rank is shown at
  its priority-then-score place among the ranked ones (*built: bw-kkqa.2*, `seededOrder` in
  `src/dispatch/model/stackRankSeed.ts`): before the first ranked item it precedes, else last; ranked items never
  move. It stores a rank only when the user moves it (the move first stores the places its unranked siblings were
  shown at, so the stored ranks reproduce the list) or asks for Sort by score (below). The `priority` rank mode is unchanged. This reverses Q11's "no `epic_rank`
  metadata" (decision "Stack rank is the order", docs/decisions.md). The reorder UI for the stack rank is a separate bead (bw-kkqa.1).
- **The score is WSJF (bw-1wr.13; decision "The WSJF score", docs/decisions.md)** *(built: bw-1wr.14, `wsjfScore` in
  `src/dispatch/model/dispatch.ts`, exposed as `DispatchItem.score`; the measured size is `measuredSizeOf` in
  `src/dispatch/estimate.ts`; the stack-rank seeding that reads it is bw-kkqa.2)*: v2's
  cost-of-delay terms divided by job size,
  `score = (w_v·value + w_f·flywheel + w_u·log2(1+unblocks) + w_e·inflight + w_a·age) / size`.
  `value`, `flywheel` and `size` are the user's 1–5 judgments, own or inherited from the epic (conventions.md
  "Judgment keys"); an unset value or flywheel is 3, flagged unjudged; an unset size is the measured default from the
  epic's merged children. `inflight` is 5 when the bead's epic has a child labelled `dispatch-running` or
  `dispatch-needs-merge`, else 0. `age` is days since created (decision bw-1vx.4) divided by 7, capped at 5. Weights
  come from the VS Code setting `beadweaver.ranking.weights` (read by `readPreferences` as `rankWeights`): a preset
  name or an object `{ value, flywheel, unblocks, inflight, age }` (an object may name some keys, the rest keep
  Value-first's; a bad name or number falls back to Value-first).
  The presets are `value-first` 2/1/1/1/0.5 (default), `equal` 1/1/1/1/0.5 and `unblock-first` 1/1/2/1/0.5, so
  in-flight (up to 5) always outweighs age (up to 2.5). The score only places unranked items and re-sorts on
  request; the stack rank above is the order. An epic's own score (`EpicSummary.score`) is the same formula over
  the epic's own judgment, with its measured size.
- **Sort by score** *(built: bw-kkqa.2)*: `beadweaver.sortByScore`, a button in the panel's header and in the
  sidebar Epics tree's title bar, and in the palette. With the `epics` scope it rewrites the stack rank of the open
  epics; given an epic's id (or chosen from its list), of that epic's open beads: fresh ranks in priority-then-score
  order (priority ascending, score descending, id), every item of that one scope and nothing outside it
  (`DispatchActions.sortByScore`, each rank read back). It runs only when the user asks; nothing re-sorts a ranked
  item on its own.
- **The why-bar** *(built: bw-1wr.15; `whyBarOf` in `src/dispatch/model/whyBar.ts`, exposed as `DispatchItem.whyBar`)*:
  the score drawn as stacked contributions, one segment per term (value, flywheel, unblocks, in flight, age), each
  `weight × term / size`, so the segment widths sum to the score. A value or flywheel segment is **hatched** where
  that judgment is unset (a 3 stood in). Marks beside it: *unjudged*, *judgment stale* (the judged bead's direct
  children differ from `judged_children`, conventions.md "Judgment keys"), *user-set* (the judgment is on the bead
  itself, not only inherited) and *Planner moved this* (the bead's epic-mode queue position differs from
  `DispatchSnapshot.rankSeen`, the position the user last saw; absent = nothing moved). The Bead panel's column
  (`BeadColumn.whyBar`, drawn by `WhyBarView`) and the Queue node (`BeadNode.whyBar`, tooltip lines from
  `whyBarLines`) both read the item's one `whyBar`, so they cannot disagree. *(not built: the host does not yet
  persist `rankSeen`, so "Planner moved this" has no producer outside the model.)*
- The built queue sorts by eff, then unblocks, then age, then id. Once the dispatch model exists,
  the queue should *be* the model's rank, so the two can never disagree.

### 4.9 Refresh and data

- The handoff watches `issues.jsonl`. Decision bw-eyrh (2026-10-05) now makes that export the
  views' read path, so the handoff is right here. See the note in §13.
- **Closed beads** are needed for the per-epic "done" counts, but `list()` hides them. The
  snapshot needs `bd list --all` (~0.8 s at 5000 issues, measured; this repo has 62).
- Today each panel calls `provider.load()` separately. With six or more surfaces on one model,
  load **once per change** and fan out (Part 2).

### 4.10 Existing views vs the handoff's surfaces

| built | handoff counterpart | proposal |
|---|---|---|
| Issues tree (sidebar) | — (generic bd UI) | **retired** (bw-nzzt.3: merged into the Epics tree, renamed All Issues, under a "No epic" node; its title-bar and row verbs moved there too) |
| Issues list (tab) | — | keep (bd-ui, not dispatch) |
| Queue panel (tab) | Queue tree + slot-planner candidate table | **retired** (bw-bhmc.4: the Queue tree shipped) |
| Graph panel (tab): all open beads, layered; conflicts between *any* two open beads | per-epic skill tree; conflicts only against *held* beads | **retired** (bw-bhmc.8: the bead graph shipped). Keep the "two ready beads overlap" hint as a slot-planner status ("shares a file with X") |
| Attention inbox (tab) | Needs-you tree + badge + Answer Question… | **retired** (bw-aujf: every category it showed, stalled and merged-unverified included, is now in `model.needsYou`). Keep the answer flow (from the tree, the same `answerQuestion`; an editor tab since bw-wubr) |
| Bead panel (tab): handoff, verify, footprint vs changed files | the selected row's expansion (list) or card popover (graph) in Dispatch | both. The expansion is the dispatch summary, and "Open details" opens the existing tab |
| Drafts panel (tab) | — | removed (bw-qktp) |

#### Sidebar pane sizing (bw-swyr)

Rule: Active Beads takes the free height; Dispatch and Checks start small; All Beads starts
collapsed. Order and set of panes are unchanged. In `package.json` `contributes.views.beadweaver`:
Dispatch `initialSize: 1`, Active Beads `initialSize: 8`, All Beads `visibility: "collapsed"`,
Checks `initialSize: 1`.

Why this is an approximation: VS Code has no extension API to size a view to its content, and a
webview cannot set its own pane height. `initialSize` is a relative weight applied only to a
fresh layout, and VS Code honours it only for a view in a container the same extension
contributes (workbench source, view-extension-point handler, 1.143), which this one is. A
size the user dragged is remembered and wins. VS Code also holds a view at a minimum height
(bw-zatx), so "only as tall as its content" is met as "small", not exactly.

### 4.11 The Asking group (bw-qjxw.2)

**Gas City only since bw-eptd.7.** A Lite session asks in its own terminal and the bead shows as Waiting on you
(`question`), answered through *Show Session*; there is no Lite broker, so only asks relayed by Gas City's `cityBridge` poller reach
this group. `beadweaver.lite.askTimeoutSeconds` and `beadweaver.lite.sessionMode` below are removed.

A dispatched session that needs a permission or a question answered waits for a user (conventions.md,
[Permissions](conventions.md#permissions-bw-napf)). Needs You shows each such ask as an entry in a first group, **Asking (n)**,
above every other group, because a live session is blocked on it:

- **Entry:** label `<bead id> <tool>`, description the command (else the file, else the first question), icon
  `$(comment-discussion)`. The word *Asking* and the icon carry the meaning; the yellow is extra
  (bd memory `colour-never-the-only-signal`). Click, or the inline *Answer*, opens the answer; the inline *Deny* refuses without a prompt.
- **Lifetime:** an entry exists while the broker holds the ask. It is removed when the ask is answered (from any surface) and when
  the session's pipe closes (session ended, or `askTimeoutSeconds` ran out).
- **Notification:** still raised once per ask as the attention signal, with the same choices. It cannot be withdrawn, so it
  may outlive the ask: an answer to it then sends nothing and shows "<id>: the session is no longer waiting for that answer;
  nothing was sent." **Closing it, or Notifications: Clear All, answers nothing**; the entry remains.
- **Prompt wording:** *Allow once* · *Allow for this session* · *Deny*. Tools other than Bash and PowerShell offer only
  *Allow once* and *Deny*. An `AskUserQuestion` ask's notification offers *Answer…* and *Deny*.
- **Permission form (bw-wubr):** *Allow for this session* on the notification, or the entry, opens an editor tab "<bead id>
  asks" headed "<bead id> wants to run <tool>" with the whole command (or file, or input) unshortened and wrapped, one radio
  per choice with a line on what it does (from the notification, *Allow for this session* is already checked; from the
  entry nothing is), and for Bash/PowerShell one editable field per session prefix, prefilled per command segment
  (`sessionPrefixes`: the leading words, at most three, stopping at the first path, quote or file name) and enabled only
  while *Allow for this session* is chosen. A cleared field is left out. *Send answer* is checked by the extension
  (`prefixError`: at least one prefix, each the start of a command in the line), and the prompter checks again before it
  grants; a refusal shows above the button and sends nothing. Never a silent grant; **closing the tab answers nothing**.
  *Allow once* and *Deny* on the notification still answer directly.
- **Question form (bw-kahf):** only a background session asks through the broker; a terminal session asks in its own
  terminal and never reaches this group. Since bw-eptd.7 every Lite session is a terminal (the background mode and its
  `beadweaver.lite.sessionMode` setting are gone), so nothing reaches it from Lite. *Answer…* on that notification, or the entry, opens an editor tab "<bead id> asks" with every
  question of the ask at once: the `header` as a chip, a radio group for a single-select and checkboxes for a `multiSelect`,
  each option with its `description` and its `preview` (monospace), and an *Other* text field per question (typing in it
  clears a single-select's radio, and picking a radio clears it). *Submit answer* is checked by the extension, not the page
  (`answersFrom`): every question needs an answer, a single-select takes one, a label must be one of its options; a refusal
  is shown above the button and nothing is sent. A valid submit sends the answers and closes the tab. **Closing the tab answers
  nothing**; the entry remains. Opening the same ask again reveals its tab. The tab closes by itself when the ask stops
  pending (answered or denied elsewhere, session gone). Permission asks use the same kind of tab (above).
- **Counts:** the Needs You badge and the status bar count pending asks with the other needs-you entries; the status bar names
  them in words: `$(pulse) 2 need the user (1 asking)` (bw-hjrn.16; was `$(pulse) Window 46% · Week 62% · 2 need you (1 asking)`
  from bw-hjrn.2, and `1/3 · 0 held · 2 need you (1 asking)` before that).

Code: `needsYouModel.ts` (`AskNode`, the group, the counts), `askPrompt.ts` (the choices and the decisions sent),
`askFormPanel.ts`/`askFormHtml.ts` (the question and permission forms),
`dispatchTrees.ts` (the tree), `dispatchStatus.ts` (badge, status bar).

### 4.12 The attention hierarchy: one table for the graph and the sidebar (bw-fvas)

**One state-to-group table (bw-hfze.8).** `STATE_TABLE` in [dispatch.ts](../../src/dispatch/model/dispatch.ts) gives every
`DispatchState` exactly one of five groups, Backlog · Queued · Working · Needs the user · Done
([conventions.md "Vocabulary"](conventions.md#vocabulary-one-on-screen-word-per-state-and-verb-bw-hfze1)), plus its
ledger/strip chip, attention, Active Beads row detail and graph-card look. `attentionGroupOf`, `sidebarGroupOf`,
`activeNodeOf`, `visibleGroupOf`, `activeBeadsGroupOf` and the graph's `cardKindOf` read it, never a set of their own;
`stateGroupOf` applies the definite-signal overrides (merged-unverified, ended without a handoff, a session waiting or
stopped, over spend, a dead manual claim) once. Queued is its own group, not under Working; a bead waiting on other beads
(`waiting`), gated or deferred is Backlog and in no active view (the Blocked node and `activeBlockerOf` are gone, as is
Needs You's gate-label row); `parked` is Working, not a Failed card. `src/test/suite/views/stateGroups.test.ts` iterates
every state across the sidebar, Now, strip and graph card.

**Regrouped (bw-eptd.7, D4; [conventions.md#lifecycle](conventions.md#lifecycle); flattened, bw-hbeg).** The Active
Beads tree's root is flat groups: **Queued** (`active.queued`, bw-hfze.8), **Working** (`active.working`), **Needs You**
(`active.needsYou`, no sub-groups, badge `activeBeadsNeedsYouCount`) and **Done** (`active.done`) — see "Built (bw-hbeg)"
below for the mapping (seen in VS Code: [the sidebar](../demos/bw-hfze.8/screenshots/01-sidebar-queued-and-working.png),
[the Now tab](../demos/bw-hfze.8/screenshots/02-now-tab-queued-and-working.png)). The Now tab reads the same groups (§4.13, bw-rjtj); the Graph groups by `visibleGroupOf` (it sorts
its in-flight column Waiting on you first and its cards carry `visibleGroup`). The per-state
tables below are what each group is built from; their own node names are superseded.

The graph groups beads by rev-4's attention weight (act/glance/ignore) and 7 legend groups
(`Attention`/`Group`, [dispatch.ts:196-198](../../src/dispatch/model/dispatch.ts)); the sidebar
groups them by whether they have a session (Needs you / Queue / Sessions / Epics trees,
[dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts)). This is the single source-of-truth
analysis both are meant to share, done once so bw-xuxj implements rather than re-derives it.

**Method.** For every `DispatchState` ([dispatch.ts:130-150](../../src/dispatch/model/dispatch.ts))
and every override `attentionGroupOf` applies
([dispatch.ts:209-245](../../src/dispatch/model/dispatch.ts)): who moves next, whether something
is executing on it *right now*, its session (live/ended/none), the cost of missing it and how
often it occurs, and the attention level the code gives it today, with the reason. A row is
flagged where this derivation disagrees with the code.

| State / override | Who moves next | Active now? | Session | Urgency · frequency | Attention (code) | Flag |
|---|---|---|---|---|---|---|
| `in-session` (quiet or working) | system | yes (process runs; `working` flag distinguishes spinner from static icon, line 618 — a sub-state inside Active, not a group of its own) | live | low · very common | glance / system | — |
| `in-session` + `stalled` | you | ambiguous: process is live but producing nothing (`StallMonitor`, bw-aujf) | live | high (silent burn) · rare | **act / you** (override, line 241) | note: "active" can't mean "a process exists" — it must mean "producing observable progress," or stalled reads as Active when it is the opposite |
| `session-lost` | you (relaunch / hand back) | no | ended | medium-high (idle slot) · occasional, **but see flag** | act / you | the *reported* frequency is much higher than the *true* one: `DispatchStore.refresh()` re-derives on the `SessionRegistry`'s own change event, which fires the instant a session ends — before `verifyFinishedSession`'s label swap to `dispatch-verifying` lands (store.ts:102-104, extension.ts:456-464, verifyWorkspace.ts:529-532). `heldStateOf` has a start-side grace (`SESSION_START_GRACE_MS`) but no end-side one, so almost every normal session end is misread as `session-lost` for one refresh and notifies (it's in `DEFAULT_NOTIFY_ON`) before correcting itself. `Reconciler` already tracks `notLiveSince`/`verifyInFlight` for its own grace logic (reconciler.ts:148,167-169; reconcile.ts:132,142,164) but neither reaches the model. Filed as [bw-nagq](#), P0 (user-reported, 2026-10-17) — not implemented here. |
| `session-lost`/`retrying` + `endedNoHandoff` | you (Verify now / relaunch / connect / set aside) | no (process is actually dead; `retrying`'s base state implies system is working) | ended | high (unseen outcome) · rare | **act / you** (override; for `retrying` this jumps two levels from the base glance) | this is bw-xuxj's bug cited verbatim: a dead `retrying` bead is correctly in `model.needsYou`, but `retrying` is not in `SESSION_STATES` ([dispatchTreeModel.ts:26](../../src/views/dispatchTreeModel.ts)), so it has no Sessions-tree row at all — invisible there, right there in Needs you |
| `runner-offline` | you (wait, or set aside — no fix is actually executable) | no, but "no" undersells it: the dispatcher can't observe the backend at all | **neither** live, ended, nor none — "unknown, backend unreachable" | low-medium · rare (non-`lite` backends only) | act / you | the live/ended/none session badge bw-xuxj plans has no slot for this; needs a 4th value |
| `needs-input` | you (Answer) | no | ended | high · common | act / you | — |
| `failed` (crash, or structural retry refusal) | you (Connect / Set aside) — already past the system's one automatic retry (`retryFailedVerify`, [retry.ts](../../src/dispatch/retry.ts); [sessionEndChain.ts:81-93](../../src/dispatch/sessionEndChain.ts)) | no | ended | high · occasional | act / you | — |
| `failed` + `blocked` (well-formed `outcome: blocked`) | you (pick between two valid paths the session named) | no | ended | high · rare | act / you (same base state) | naming collision, not a logic bug: `NeedsYouKind` `'blocked'` means "a failed session asked you to choose"; `DispatchState` `'waiting'` (below) is rev-4's informal "Blocked" — two unrelated things share the word. Risky if a sidebar group is ever literally named "Blocked" |
| `awaiting-merge` | you (Merge / Merge… / Send back) | no | ended | medium (finished value idle) · common | act / you | — |
| `yours` (fresh, taken-over) | you, by hand, in a VS Code session already running | dispatcher can't see your keystrokes — reads as "no" by any observable signal | live (your terminal) | low · common | glance / yours | — |
| `yours` (fresh, manual claim, no sling record) | you, by hand | same as above | **none** (no dispatcher terminal at all, [dispatchTreeModel.ts:81](../../src/views/dispatchTreeModel.ts)'s `manual` split) | low · occasional | glance / yours | — |
| `yours` + `stale` | you (a nudge: did you forget this?) | no | live or none, now plausibly abandoned | medium · occasional | **act / you** (override; rev-4 README:64) | — |
| `yours` + `sessionDead` (manual claim, claimed chat ended) | you (release the claim or take over again) | no | ended, with a *definite* signal (no `staleAfterDays` wait needed) | high (claim is orphaned) · rare | **act / you** (override) | — |
| `outside` (`in_progress`, no `dispatch-*` label) | human, entirely outside the dispatcher's awareness | not tracked (not "no" — the dispatcher has no opinion) | none | none from the dispatcher's side · varies | glance / yours | pre-flagged by the code itself ([dispatch.ts:231-234](../../src/dispatch/model/dispatch.ts)) as a judgment call, not a rev-4 entry; lumping it with fresh `yours` is defensible today (same attention) but the two diverge over time (fresh `yours` can go stale; `outside` never will) — a sidebar badge, not a group split, is enough to say so |
| `queued` | system (waiting for a slot/pool/window) | no | none | low · common | glance / queue | — |
| `queued` + `queueStale` (> `waitAlertMinutes`, default 120m) | you (raise cap/pool, or set aside) | no | none | medium · rare | **act / you** (override; rev-4 README §5) | — |
| `retrying` (not dead) | system (resuming the same session) | yes | live | low · occasional | glance / system | — |
| `verifying` | system (the refinery's own check, not the bead's agent) | yes (Motion channel, rev-4 §4) | **ended** — the agent's own session already exited; this is the dispatcher's post-process step | low · common | glance / system | the session badge should read "ended" here even while the *system* is visibly active — session liveness and system motion are different channels (rev-4 keeps them separate: session vs Motion) |
| `merging` | system (merge queue) | yes (Motion) | none (no agent session involved) | low · common | glance / system | — |
| `submitted` (manual `/bead` session, Submit, awaiting verify pickup) | system | no — waits its turn, same as `queued`, but has no Motion | ended (the manual session already finished) | low · occasional | glance / system | `submitted` sits in the `system` *group* but is not Active — the group conflates "system owns it" with "system is visibly doing it right now" (see "Active" below). It also has no stale/age escape hatch the way `queued` does: a wedged verify pipeline leaves a `submitted` bead with no path into Needs you at all — filed as [bw-zafh](#) |
| `cleanup-pending` (closed, worktree/branch not yet gone) | system first (`reconcile.ts`'s `retryCleanup`), you if it keeps failing | no (bead is closed; "active" doesn't really apply to housekeeping on finished work) | none | low (cosmetic/disk, not blocking) but deliberately **act / you** per rev-4 README:60 · common (every merge) | act / you | low perceived urgency vs. the handoff's own deliberate Act-now placement; not a disagreement, since the handoff explicitly lists it, but it is the most common Act-now entry the Needs-you tree will ever show, worth naming as a noise risk |
| `gated` (no criteria / gate label) | you (write criteria, clear the gate label) | no | none | low (nothing is running; a gate costs nothing by being missed today) · common | ignore / plan | — |
| `gated`/`ready`/any non-held state + `gateLabels.length > 0` (`NeedsYouKind` `'gate-label'`) | you | no | none | low-medium · occasional | **ignore / plan (unchanged)** — `attentionGroupOf` never reads `gateLabels` | **Disagreement #1.** The same bead is "ignore" weight on its card and simultaneously an entry in `model.needsYou` ([dispatch.ts:933](../../src/dispatch/model/dispatch.ts)). Today's Needs-you tree and the graph's card weight disagree about the same bead at the same instant. |
| any state + `labelConflict` (`NeedsYouKind` `'label-conflict'`) | you (Resolve Label Conflict…) | whatever the base state says | whatever the base state says | medium (a convention violation) · rare | **unchanged from the base state** — pushed as a *second*, additive `needsYou` entry ([dispatch.ts:936-939](../../src/dispatch/model/dispatch.ts)), never promoted | **Disagreement #3**, same shape as #1: a `ready` bead with a label conflict stays "ignore" on its card while also sitting in Needs you. |
| `waiting` (blocked on an open dependency; rev-4's informal "Blocked") | nobody, until the blocker closes | no | none | none right now, by definition · very common | ignore / blocked | **Disagreement #2** (naming, not logic): see `failed`+`blocked` above — the model's `'blocked'` `NeedsYouKind` and rev-4's "Blocked" legend group (which this state belongs to) are unrelated. Filed as [bw-uwrt](#). |
| `deferred` | you, later, by your own earlier choice (not "nobody" — you parked it on purpose) | no | none | none (deliberate) · rare | ignore / blocked (judgment call, [dispatch.ts:231-234](../../src/dispatch/model/dispatch.ts), no rev-4 entry) | semantic nuance only: "chose not to act" (`deferred`) and "cannot act yet" (`waiting`) share a group though they arrived differently; the attention *level* is right either way (nothing to do), so not reopened here |
| `ready` | system (eligible for the next Start) | no | none | none immediately (a user noticing "there's ready work" is a throughput concern, not an attention one) · common | ignore / ready | — |
| any state + `mergedUnverified` | you (the branch reached `main` unverified — check it, then Confirm Merged… closes it, bw-jvwf) | no, typically (post-merge) | usually none | highest — overrides every other kind ([dispatch.ts:916](../../src/dispatch/model/dispatch.ts)) · rare | **act / you**, regardless of base state | — |

**"Active now" cannot be read off `DispatchState` alone.** It needs the override chain above
(`mergedUnverified`/`endedNoHandoff` first, then `stalled`/`stale`/`sessionDead`/`queueStale`, else
the base state) *and*, within `in-session`, the separate `working` flag for the working-vs-quiet
icon distinction — never a second top-level group, since both are still "a process is attached to
this bead right now."

**Disagreements found: three**, all the same shape (a `needsYou` kind that never changes
`attention`/`group`): #1 `gate-label`, #2 a naming collision between `NeedsYouKind.blocked` and
the `waiting`/"Blocked" legend group, #3 `label-conflict`. None need a model change — §4.12's
proposed grouping below resolves #1 and #3 with a badge, not a group move, so a bead is never
silently two different things in two views; #2 is a rename, filed as its own bead since it touches
vocabulary other code already matches on.

#### Proposed sidebar grouping

Primary split, per the user's direction: **Active** (something is executing on the bead *right
now*) vs. **not active** — then, since a flat 19-state list under "not active" would be unscannable
the way a 7-chip legend is not, the same 6 remaining groups rev-4 already validates for the graph.
Session (live/ended/none, **plus `unknown`** for `runner-offline` — flagged above) becomes a badge
on every row, never a category; `gate-label`/`label-conflict` become a non-colour badge on the
row's true group, never a second home for the same bead.

| Group | States (by override priority, same order as `attentionGroupOf`) | Relation to the graph's legend |
|---|---|---|
| **Active** | `mergedUnverified`/`endedNoHandoff` beads first move to **Needs you** below (checked before this group, same as the model); then `in-session` (not stalled), `retrying` (not dead), `verifying`, `merging` | **New — not one of rev-4's 7.** The graph never needed a textual bucket for "active" because Motion animates the card directly; its closest analogue, legend chip "System working" (`group: 'system'`), also contains `submitted`, which is not active. The sidebar is a tree with no animation, so "Active" must mean what it says: the motion-eligible slice of `system`, not the whole group. |
| **Needs you** | `model.needsYou`'s primary entries, unchanged: `session-lost`, `runner-offline`, `needs-input`, `failed`/`blocked`, `awaiting-merge`, `cleanup-pending`, plus the stale/dead/queue-stale/merged-unverified/ended-no-handoff overrides wherever they land | Same as the graph's "Needs you" chip. |
| **Queued** | `queued` (not stale), `submitted` | Same states as the graph's "Queued" chip, **plus `submitted`** — not in rev-4's vocabulary at all (it postdates the handoff, bw-rdcs.19/.20's manual-submit path); placed here, not in Active, as the closest analogue: waiting its turn for a system step, not executing one. |
| **Yours** | `yours` (fresh), `outside` | Same as the graph's "Yours" chip. |
| **Ready** | `ready` | Same as the graph's "Ready" chip. |
| **Blocked** | `waiting`, `deferred` | Same as the graph's "Blocked" chip. |
| **Needs planning** | `gated` | Same as the graph's "Needs planning" chip. |

Every `DispatchState` appears in exactly one group by this function (instance-level, same as
`attentionGroupOf`'s own override chain — a bead's *group* depends on its overrides, not its state
alone, exactly as its *attention* already does): 4 states feed Active (absent an override),
6 feed Needs you as their primary home, 2 Queued, 2 Yours, 1 Ready, 2 Blocked, 2 Needs planning —
19 states, 19 homes. Six of the seven groups are *identical* to the graph's legend groups by name
and membership; only Active is new, for the stated reason above, and `submitted`'s placement in
Queued is a modest, stated addition to rev-4 rather than a mechanical carry-over.

**Model-table corrections, filed as beads, not made here:** `submitted`'s missing stale/age escape
hatch ([bw-zafh](#)); the `NeedsYouKind.blocked` / "Blocked"-group naming collision
([bw-uwrt](#)).

**Built (bw-xuxj):** `sidebarGroupOf`/`sessionPresenceOf`
([dispatch.ts](../../src/dispatch/model/dispatch.ts)) implement this table as two pure functions:
`sidebarGroupOf` maps a `DispatchItem`'s already-overridden `group` (so the stale/stalled/merged-
unverified/ended-no-handoff moves into Needs you are already folded in) onto the seven sidebar
groups above; `sessionPresenceOf` gives the badge (`live`/`ended`/`none`/`unknown`). The old
session-based Sessions tree (`SESSION_STATES`, 8 states) is replaced by `sidebarGroupNodes`
(`dispatchTreeModel.ts`): Active / Queued / Yours / Blocked / Needs planning as collapsible
sections (contextValue `statusGroup`, the Issues tree's own group-row convention, so the generic
bead commands already exclude it) — Needs you and Ready keep their existing, separate trees, so a
bead is never a second home for itself. `commandCandidates` no longer sources from what the
Sessions tree shows (`allBeadNodes` now covers every state, in `STATES` order), so narrowing that
tree to its five groups never narrows what a command can act on. The session badge is a plain
word appended to the row's description (`live`/`ended`/`no session`/`unknown`) — a manual claim's
own "in chat …/ended" note already carries the same information and keeps it instead of a
redundant second badge. `STATE_PRESENTATION` (word + codicon, `dispatch.ts`) is the one table
`dispatchTreeModel.ts` and `dispatchPanelModel.ts`'s `STATE_LABEL` both read now, covering every
state (`epicBeadNodes` used to fall back to the raw state id and a generic `circle-outline` for
the 11 states outside the old 8-state `SESSION_STATES`; it now shows the same word and icon as
every other tree). The graph's own `cardLook` (`dispatchGraphModel.ts`) is unchanged -- out of
scope -- and keeps its dynamic, duration-bearing words.

Package.json's `view/item/context` entries for `beadweaver.sessions` that named `session-lost`,
`needs-input`, `failed`, `runner-offline` or `awaiting-merge` are removed (those states have no
Sessions-tree row any more; Needs You already carried the matching `needsyou.*` entry, so no verb
is lost) — the states that remain there are `in-session`/`in-session-terminal`, `retrying`,
`yours`/`yours-manual`, plus the ones with no state-specific verb at all (`queued`, `submitted`,
`verifying`, `merging`, `outside`, `waiting`, `deferred`, `gated`), which fall through to
the generic Open/Copy/Edit entries only.

**Superseded by bw-nzzt.1 (2026-10-19).** The "Proposed sidebar grouping" table above and its
`sidebarGroupOf`/`sessionPresenceOf` pair are kept for the record — `sidebarGroupNodes` still reads
them until bw-nzzt.2 rewires that tree — but the sidebar itself moves to two bead trees, **Active
Beads** and **All Issues**, agreed with the user 2026-10-18 and recorded as the amended
[decisions.md "Attention hierarchy"](../decisions.md#attention-hierarchy-two-bead-trees-active-beads-and-all-issues-2026-10-17-bw-fvas-amended-2026-10-19-bw-nzzt1)
entry. The sidebar no longer shares the graph's grouping function at all: the graph keeps rev-4's
7 legend groups unchanged, and Active Beads has its own 7 lifecycle nodes.

| Active Beads node | States / entries | Relation to the superseded grouping above |
|---|---|---|
| **Blocked** | `waiting` with at least one open blocker (`unmet`) itself in an Active Beads node — the row names that blocker. A `waiting` bead with no active blocker, and every `ready`/`gated`/`deferred` bead, has no Active Beads node at all (All Issues only). | Narrower than the old **Blocked** (`waiting`, `deferred` unconditionally): scoped to waiting-on-*active*, so the ~40 ordinarily-waiting beads don't bury in-flight work. |
| **Queued** | `queued` (not stale) | Same as the old **Queued**, minus `submitted` (moved to Verifying below). |
| **Working** | `in-session` (not stalled), `retrying` (alive), `yours` (fresh, taken over or manual), `outside` | Same beads as the old **Active** plus the old **Yours**, merged into one node: both read as "someone or something is working this by hand or in a live process" from the pane's point of view. |
| **Verifying** | `submitted`, `verifying` | `submitted` moves here from the old **Queued** — the epic's description places it with the system step it is waiting to be picked up for, same as `verifying` itself, not with `queued`'s "waiting for a slot" meaning. |
| **Needs you** | The overrides `attentionGroupOf` already checks (merged unverified, ended without a handoff, a stalled in-session bead, a stale or session-dead `yours` claim, a queued bead stuck past `waitAlertMinutes`), plus `session-lost`, `runner-offline`, `needs-input`, `failed` (Answer/agent-blocked included), `cleanup-pending` as base states. Sub-grouped by first move, not root cause: **Answer** (needs-input, agent-blocked), **Check on it** (stalled, session-lost, ended-no-handoff, failed, runner-offline, session-dead, merged-unverified, queue-stale), **Tidy up** (label-conflict, cleanup-pending, stale claim, gate-label). | Same beads as the old **Needs you**, minus `awaiting-merge` (now its own node, below), plus the new first-move sub-grouping in place of one entry per `NeedsYouKind`. |
| **Ready to merge** | `awaiting-merge` | Split out of the old **Needs you**: a verified, finished bead waiting for a user to merge reads as a different kind of "done" than a bead actively asking a question, even though both are nominally Act-now. |
| **Merging** | `merging`, `pr-open` | Same as the old **Active**'s `merging` member, now its own node rather than sharing Active/Working with live sessions. `pr-open` (bw-dfsv.7, Stealth: `dispatch-pr-open`) joins it: the system's move, GitHub merging the pull request. Its row and the Dispatch panel's row and bead column show the word *PR open* and the PR URL (`pr_url`; `DispatchItem.prUrl`). |

`ready` and `gated` have no Active Beads node (the old **Ready** and **Needs planning**
are gone from this pane entirely — they live in All Issues instead, whose status/type/text filters
are built in bw-nzzt.4, under "Built (bw-nzzt.4)" further down).

**Built (bw-nzzt.1; Blocked node and `activeBlockerOf` removed, bw-hfze.8: a `waiting` bead is Backlog):** `activeNodeOf` and `activeBeadsGroupsOf`
([dispatch.ts](../../src/dispatch/model/dispatch.ts)) implement the table above as pure functions:
`activeNodeOf` takes a `DispatchItem` and resolves its node from `STATE_TABLE` (`waiting` and the other Backlog states
come back `undefined`); `activeBeadsGroupsOf` buckets a whole
item list into `ACTIVE_BEADS_NODE_ORDER`'s order, empty nodes omitted (the pure data only -- the
Active Beads tree itself shows every node, empty ones included; see "Built (bw-kbyk)" below). `NEEDS_YOU_FIRST_MOVE`
([needsYouModel.ts](../../src/views/needsYouModel.ts)) maps every `NeedsYouKind` onto Answer /
Check on it / Tidy up, `awaiting-merge` to none (it leaves Needs you for Ready to merge instead).
The session pill (`SESSION_PILL_LABEL`, [dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts))
reads "session live" / "session ended" / "session unknown", with no word at all for `none`. The
agent-blocked row (`NeedsYouKind` `'blocked'`) is relabelled "Agent blocked" so it no longer
collides with the bare word "Blocked", which now names the Active Beads node above (absorbing
bw-uwrt). None of this bead wires a view: the Active Beads/All Issues tree UI, the removal of the
Needs you/Queue/Sessions/Issues panes, and the "No epic" node and filters are bw-nzzt.2 through
bw-nzzt.4.

**Built (bw-nzzt.2):** the view itself. `activeBeadsNodes` and `activeBeadsBadge`
([dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts)) turn `activeBeadsGroupsOf` into tree
rows (the session pill, and -- for Blocked only -- the active blocker's id in the description) and
the pane's own badge (Needs you count plus Ready to merge count, pending asks excluded since they
are a live signal outside the pure model); the Needs you node's own children are left empty there
and filled in separately by `activeBeadsNeedsYouChildren` ([needsYouModel.ts](../../src/views/needsYouModel.ts)),
which sub-groups its bucket by `NEEDS_YOU_FIRST_MOVE` and folds every pending ask into Answer even
though an asking bead's own state reads as Working, not Needs you (the same overlap the old Needs
You tree's Asking group already tolerated). `ActiveBeadsTreeProvider`
([dispatchTrees.ts](../../src/views/dispatchTrees.ts), view id `beadweaver.activeBeads`) assembles
both into one tree, replacing `DispatchTreeProvider`'s Queue use, `SessionsTreeProvider` and
`NeedsYouTreeProvider` outright; a lifecycle or first-move group header carries the Issues tree's
own `statusGroup` contextValue, so the generic bead commands already exclude it. Every
`view/item/context`, `view/title` and reveal/focus path that named `beadweaver.needsYou`,
`beadweaver.queue` or `beadweaver.sessions` now names `beadweaver.activeBeads` instead; rows keep
their exact `needsyou.*`/`session.*`/`queue.bead` contextValues, so no per-state verb moved. The
Start Next/Toggle Ranking Mode/Refresh title-bar buttons that lived on the old Queue view now live
on Active Beads instead (the ranked queue itself is unchanged, read by `beadweaver.startNext`
independently of what a tree currently shows). `beadweaver.sessions.terminalLocation` is renamed to
`beadweaver.lite.terminalLocation` (unrelated setting, caught by the same name prefix once the tree
view id changed) -- the "Settings: handoff names vs existing names" table (§4.7) above records it.

**Built (bw-eazq.4):** a bead row in either tree -- Active Beads or All Issues -- answers "what is
in the way?" on its own, without opening the Dispatch graph: a bead with an open blocker gets a
"Waiting on (n)" child node, and a bead with an open dependent gets an "Unblocks (n)" child node,
each omitted when its count is 0. `dependencyNodes` ([dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts))
builds these from the same facts the Dispatch panel's own Waiting on / Unblocks columns already
read: `unmet` (a bead's own open blockers) for Waiting on, and `opens` followed by `advances` (what
closing the bead would do to its dependents) for Unblocks; every row is a plain `issueBeadNode`
(state word, title, id), so selecting one in Active Beads selects that bead the same way any other
row there does. The two child nodes are built only once a bead row is actually expanded --
`BeadNode.waitingOnCount`/`unblocksCount` carry just the counts onto the row itself so
`dispatchTrees.ts`'s `getTreeItem` can mark it `Collapsed` without calling `dependencyNodes` first,
which runs from `getChildren` instead, once VS Code actually asks for that row's children.

**Built (bw-vkgh.4):** the Active Beads pane's own "Landed (4h)" node, parity with the Now view's
Landed column (bw-vkgh.2). `landedNode` ([dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts))
turns `DispatchModel.landed` -- the landed model (bw-vkgh.1's `landedBeads`) run over the model's
own work-type issues plus the snapshot's separately read closed beads (bw-mmqk, §"Where the closed
beads come from" under the Now tab, below) and `now`, wired into `derive` ([dispatch.ts](../../src/dispatch/model/dispatch.ts))
-- into one more lifecycle-shaped node, each row's description reading "Closed ‹age› · unblocked
‹n›". `ActiveBeadsTreeProvider` ([dispatchTrees.ts](../../src/views/dispatchTrees.ts)) appends it
after `ACTIVE_BEADS_NODE_ORDER`'s own groups rather than folding it into that order -- a closed
bead has no `ActiveBeadsNode` of its own -- so it is always last. When the landed model is empty
`landedNode` returns undefined and the tree shows "Landed (0)" in its place (bw-nzzt.6, below).

**Built (bw-kbyk):** Active Beads always shows all seven lifecycle nodes, in
`ACTIVE_BEADS_NODE_ORDER`, whatever the bead states: an empty one reads "‹Label› (0)" with its
normal icon and no expand arrow (`TreeItemCollapsibleState.None`), so the rows below it no longer
jump as beads move between states. `ActiveBeadsTreeProvider.getChildren`
([dispatchTrees.ts](../../src/views/dispatchTrees.ts)) fills in the empty ones itself; the shared
`activeBeadsGroupsOf`/`activeBeadsNodes` still omit them, because their other readers -- the badge
(`activeBeadsBadge`) and the Now view's in-flight list ([nowModel.ts](../../src/views/nowModel.ts))
-- want only the non-empty ones. A node's tree id is `active.‹node›` whether it is empty or not, so
expansion and selection survive a node going from 0 to n and back. Needs you reads "Needs you (0)"
when nothing waits on you and no ask is pending. Once a model is loaded the pane is never empty, so
the old "Nothing in flight." row is gone; "Reading beads…" and the backend error messages are
unchanged. (Needs you's sub-groups and Landed followed in bw-nzzt.6, below.)

**Built (bw-nzzt.6):** the rest of the pane stops appearing and disappearing too (user direction
2026-10-24: these categories never disappear; not a setting). Needs you always holds Answer, Check
on it and Tidy up, in `FIRST_MOVE_ORDER`: an empty sub-group reads "‹Label› (0)" with no expand
arrow, so "Needs you (0)" itself is expanded over three "(0)" rows rather than childless. Landed
always shows, last: "Landed (4h)" with its rows as before when something landed in the window, and
"Landed (0)" with no arrow when nothing did -- a zero count, like every other empty node, rather than
the window, since there is nothing in it to time. Both are filled in by
`ActiveBeadsTreeProvider.getChildren` ([dispatchTrees.ts](../../src/views/dispatchTrees.ts)), not in
the shared functions: `landedNode` still returns undefined when nothing landed. Tree ids are `needsyou.move.‹move›` and `active.landed`
whether empty or not, so expansion and selection survive 0 → n → 0.

**Built (bw-hbeg): three flat groups, no sub-headers.** The first-move sub-groups above are gone from Active Beads
(`activeBeadsNeedsYouChildren` and `FirstMoveGroupNode` were removed with the Now tab's own sub-groups, bw-rjtj). `activeBeadsGroupOf`
([dispatch.ts](../../src/dispatch/model/dispatch.ts)) places every open bead:

| Group | Technical states |
|---|---|
| **Working** | in-session, retrying, verifying, merging, queued, parked, yours, outside — and the four *heuristics*, flagged on the row with their own icon and note rather than moved: in-session + stalled (" · stalled"), in-session + no-commit (" · no commit for ‹n›m"), queued + queue-stale (" · still queued"), yours + stale (" · stale") |
| **Needs You** (a `session-stopped` session also records a `needs-input` wait on its went-quiet event, so metrics count it as waiting on the human, bw-tmyy) | awaiting-merge, needs-input, session-waiting, session-stopped, pending asks, failed (+ blocked), over-spend, billing-mismatch (a running session billed differently from what the plan probe says now, bw-stxq.1), merged-unverified, session-lost, ended-no-handoff, session-dead, runner-offline, the guard-friction row; gate-label and label-conflict beads; cleanup-pending the reconciler cannot retry |
| **Done** | closed within the landed window; cleanup-pending the reconciler will retry itself (warning icon, Retry cleanup) |

**Built (bw-szyr.5): Working reads as a conveyor belt.** Working's rows read top to bottom, lower meaning further along,
so with hundreds queued the running sessions are not buried. [`queueFold.ts`](../../src/views/queueFold.ts)'s
`foldQueue` is the one function both surfaces read. *Start order* is the wait queue's own: the longest-queued bead first
(`queuedAgeMs`, from `dispatch_sling`), ties by id. With more than `QUEUE_NEXT_SHOWN` (3) queued, the rest fold into
**one plain leaf row per epic** at the top — "bw-jmuy: 9 more queued", "No epic: 9 more queued" for beads with no epic,
the epic starting soonest lowest — then the next three starters as ordinary rows with **the next starter lowest**, directly
above the first running row, then running, verifying, merging and parked as before (bw-eptd.7). No row gains an expand
arrow and there are no sub-groups (`BeadNode.fold` marks a fold row; its `contextValue` is `queue.fold`, so no bead verb
applies). The group header still counts every bead, folded ones included ("Working (503)"). The Now tab's Working column
reads the same `workingNode`, so it folds the same way and draws the fold row as a plain button.
- **Opens at the bottom.** `WorkingReveal` ([dispatchTrees.ts](../../src/views/dispatchTrees.ts)) reveals the lowest
  Working row with `select: false, focus: false`, **once**, the first time the pane is visible with such a row; a later
  refresh never reveals again, so the user's scroll position is never taken back. The `Beadweaver: Jump to Now` button
  (`beadweaver.jumpToNow`, the pane's title bar) reveals it again on request.
- **The queue list.** Clicking a fold row runs `beadweaver.showQueue` (internal; the epic id, or null for "No epic"),
  which opens the Dispatch panel's Now tab on `DispatchView.queue` (`queueList`): every queued bead grouped by epic, each
  row with its start position (`#1` starts first), title and wait reason (`waitingFor`: "a session slot", "bw-x to land",
  ...), laid out like the belt — the group holding the next starter, and that starter, lowest — in a box that opens
  scrolled to the bottom (`webview/dispatch/queue.tsx`). A row's `folded` flag is read from the same `foldQueue` call, so
  the sidebar and the panel cannot disagree. Tests: `src/test/suite/views/queueFold.test.ts` ("Working fold", "reveal
  bottom", "panel queue", "queue fold parity").

**Built (bw-dxyw): a stopped session.** A live in-session bead whose Claude session file reads `idle` for the whole grace period (`IDLE_GRACE_MS`, 30 s, so the gap between two turns does not flicker) and whose `handoff_at` is not newer than `dispatch_started_at` (every start, relaunch and send-back restamps it) is Needs You as `session-stopped`, row label "Session stopped, waiting for you", Show Session first (it shares the `session-waiting` row verbs). A dispatched session gets one prompt, so nothing continues it but the human: a definite signal, not a heuristic (`ClaudeSessionReader` stamps `idleSince`, `attributeSessions` returns `stopped`, `DispatchSnapshot.stoppedSessions`, `DispatchItem.sessionStopped`). A *busy* but quiet session is still the stalled heuristic below. Detection and display only: no stop guard, hook or label write. *Not yet wired:* the `beadweaver.notifications.notifyOn` enum and the Show Session menu entry in package.json name `session-waiting` only; `session-stopped` is on by default in code and borrows `session-waiting`'s menu.

The heuristics left Needs You because none is a definite user-only signal — the session may still be working, a slot
may still free up — and the shared model moved with them (`attentionGroupOf`, `activeNodeOf`), so the graph's Act-now
lane and the badge follow. Over spend stays: money is being spent past a limit the user set. *Who can retry a
cleanup* comes from the reconciler: its retry-cleanup rule now makes an `offer` (not a `skip`) for the three cases no
later pass fixes — no `merged_commit`, one not on main, a dirty worktree — and the model reads the offer set it already
receives (`snapshot.reconcileOffers`) into `cleanupRetryable`. A busy queue or ungathered facts stay a skip, so the bead
reads as retryable (Done); Retry cleanup (`beadweaver.retryCleanup`) calls the queue's own `retryCleanup`, which
re-checks every safety condition and removes nothing when one fails.

Layout: each group header is words and a count, **no icon** — VS Code's tree (`alignIconWithTwisty`; bw-hbeg's design
read .vscode-test 1.142.0's source) drops a leaf row's twistie gap only when its parent has no icon and no sibling is collapsible, so
icon-less headers plus non-collapsible rows give the rows the full width. Each bead row's icon names its technical
state, and a Needs You row's description leads with that state's word ("Question · P2", "Session lost · P1"). Needs You
lists pending asks first (a session blocked on you now), then its beads newest `updated_at` first whatever their
state (`touchedAgeMs`), then the guard-friction row. Dependency expansion (bw-eazq.4's Waiting on / Unblocks children)
is behind `beadweaver.trees.dependencyExpansion`, default off, in both Active Beads and All Issues. Done starts
Collapsed; its id `active.done` is stable, so VS Code restores a user's expand across a reload. The activity-bar badge
is the Needs You row count (`activeBeadsNeedsYouCount`, asks and the friction row included). Code:
`needsYouModel.ts` (`activeBeadsNeedsYouRows`), `dispatchTreeModel.ts` (`workingNode`, `doneNode`), `dispatchTrees.ts`.

- **Width.** The prototype assumes `min-width: 1480px`. An editor tab is often 900–1200 px.
  One column (bw-qsau): the centre takes the whole width. There is no epic column, no splitter and no narrow-width
  epic dropdown on any of the five centre tabs; epics show only as graph lanes and groups (see Why, below). A page
  state saved by an older panel with `epicColWidth` and `epicColCollapsed` still restores: nothing reads those keys, and a write
  keeps the saved blob whole, so they ride along unused. There is no inspector column (rev 4 had one, on the right, up to 1400 px):
  in the Beads list the selected row expands in place with why it is or is not ready and its verbs; on the graph
  the selected card gets Peek, with no buttons, its verbs being on the card's context menu
  ([decision](../decisions/archive/product.md#the-inspector-column-is-gone-the-list-expands-the-selected-row-the-graph-shows-a-popover-without-buttons-2026-10-09-bw-pqcq);
  Peek replaced that popover in bw-vczt.7).
  The canvas itself is always laid out at `CANVAS_W` (2048 px at bw-hgdz's 2x; rev-4: 1024); Fit scales it to the pane's width, up (to 2x) or down (to 0.3x).
- **Why there is no epic column (bw-qsau, human direction 2026-11-15).** Every epic showed twice in the panel: in a
  left-hand column and as a lane or group in the Graph and Dependencies. Epics now show only as graph lanes and
  groups, with the centre taking the full width. What the column did lives elsewhere: reordering is on the lane
  heads (bw-jxpx) and spotlighting an epic is the epic context menu's `beadweaver.spotlightEpic`. (Focusing an epic
  was the sidebar Epics tree's, and was itself removed in bw-dmsk: the graph always draws every epic.) Removing it also ends bw-jkgc's cause (dispatch-layout failed
  at 1920x1080 because the panel sat under the width where the column and the Graph both drew).
- **Colour is never the only signal.** Every state or category also carries a non-colour channel visible
  without hover: a word, an icon, a shape or border style, a pattern, or position. Tooltips do not count; motion
  may add emphasis but never carries meaning alone (it is off under `prefers-reduced-motion`); text never sits
  on a pattern. Check red/green neighbours especially (eligible beside gated; a gate pill's ✓ / ✕).
  **Secondary detail may still move to mouseover** under space pressure, but only when a non-hover channel other
  than that text already lets the viewer tell categories apart at a glance, and the hidden text is elaboration the
  viewer seeks once they have noticed something that way — not the only way to tell data points apart. Whether a
  given piece of text is primary (must stay visible) or secondary (may hide) is a per-view judgment, recorded in
  that component's own spec's "Why," not a fixed list here: the same data point can be primary in one view and
  secondary in another
  ([decision](../decisions/archive/product.md#a-view-detail-may-move-to-mouseover-only-when-it-is-secondary-to-that-view-and-only-when-a-non-hover-channel-already-shows-its-category-2026-10-12-bw-reme3),
  bw-reme.3). `StateBar` (below): icon, colour and position are the non-hover channel; the segment's count and word
  are the secondary detail that moves to mouseover once a segment has no room for them.
- **Epic identity colours.** "Six `--vscode-charts-*` colours, never red or green" leaves blue,
  yellow, orange and purple. Blue already means *in session*, and yellow means *unblock path,
  stale, idle*. So epic identity collides with state. **Proposal:** epics are identified by rank
  number and name. The colour is only a thin left stripe, cycling orange and purple plus
  neutral. No state is ever carried by epic colour.
- **State by colour *and* word.** This is already the graph's rule. The prototype's tiles keep
  it (`● IN SESSION`, `ELIGIBLE · #3`).
- **Fonts.** Map to `--vscode-font-family` / `--vscode-editor-font-family`, as the handoff says.
- **No header lockup (removed bw-tzap.1; was bw-ctkn.3).** `<header class="top">` (`webview/dispatch/index.tsx`)
  holds the ledger row alone. It used to lead with the small lockup (logo README §3: a 24 px `BeadweaverMark`
  and the "BeadWeaver" wordmark, the mark animated while `DispatchView.working`), which cost a row of vertical
  space in a pane whose space belongs to the work; the editor tab's own icon and title already say whose panel
  this is. The per-card "Working" word was always the real carrier of "a session is mid-turn", so nothing a
  viewer needs went with it. `DispatchView.working` is still computed by `buildDispatchView`, though no
  page reads it any more; the note below records its rule.
  *Why `sessionBusy`, not "verifying/merging/planning sessions" (bw-pfru):* the logo handoff's rule is "while an
  agent is spending tokens". Verify and the merge queue run git/npm in the extension host and start no Claude
  session; a merge-queue conflict or post-rebase test failure goes back to the bead's own session, relabelled
  `dispatch-running` first (`sendMergeFix`, `retry.ts`), so it is already `in-session`; and planning has no
  dispatch state or session at all. The only token spend `working` missed was a bead's own session still busy
  after its label moved to verifying or merging, which `sessionBusy` covers. Slot cells keep `working`
  (in-session/retrying only).

### 4.13 Now view (bw-vkgh epic)

**Four columns, the same as Active Beads (bw-eptd.7 D4; bw-hbeg; bw-rjtj; Queued split out of Working, bw-hfze.8):** *Needs You*, *Queued*, *Working* and *Done*
(`NowView{needsYou, queued, working, done, cleanups}` in [nowModel.ts](../../src/views/nowModel.ts); `NeedsYouColumn`,
`WorkingColumn` (drawn twice, for Queued and Working), `DoneColumn` in `webview/dispatch/now.tsx`). They hold exactly what the sidebar's groups hold:
`activeBeadsNeedsYouRows` (§4.12) for Needs You, `queuedNode(model, undefined, true)` for Queued, `workingNode(model, undefined, true)` (`activeBeadsGroupOf`) for
Working, and Done is the landed beads plus the retryable cleanup-pending beads. Column names below that differ
(*Waiting on you*, first-move groups, *In flight*, *Landed*) are superseded.

**Cards, not text rows (bw-byxb).** Every entry in the three columns is drawn with the Graph's own `Card`
(`webview/dispatch/graph.tsx`, the same component the Graph and Dependencies views use), in flow: `Card`'s `at`
is optional, and without it the card is `position: relative; width: 100%` (class `in-flow`) inside a `.card-flow`
wrapper that holds its ⋯ button, rather than placed on a canvas. The host builds the cards, the page does not
re-derive them: `NowView.cards` maps each entry to a `LaneCard` (`laneCardOf` for a bead the model tracks, so
the look and the `contextProps` are the Graph card's for the same bead; keyed by `treeId` for a pending ask,
else bead id). Two entries have no graph equivalent and a defined look:

- **A pending ask** is its bead's card worded *Asking*, kind `decision` (the amber "Agent is asking" meta line),
  with the question as its excerpt. A bead in **Ready to merge** (`awaiting-merge`) shares kind `decision` but is
  not a question: `metaLineOf` takes the card's `state` and shows the green "✓ Verify passed" line (with its age
  when known) for it, never "Agent is asking".
- **A landed bead** (and a cleanup-pending one the model no longer holds as an item) is `doneLaneCard`
  (the same builder the Graph's Show-done cards use): the Done word, the bead id and title, and as its line
  its age, `New ·` first when it landed since the last look, then `unblocked <ids>`.

**Gestures and verbs match the Graph's.** Click selects; double-click opens Peek (Peek lives on the Graph, so
the page selects the bead, switches to the Dispatch tab's Graph and sends the same peek request the context menu's
Peek does); right-click selects (on the right-button press) and then VS Code's webview context menu opens with the
card's `data-vscode-context`. The menu is therefore the one from `package.json`'s `webview/context` entries,
gated by the same state, and a verb runs through the same host handler as from the sidebar row (so the same
`staleReason` guard applies). The selected card shows its one hop (waits on / unblocks) and Show in graph under
it, as before (bw-vkgh.3). `nowRowMenu.test.ts` asserts a Now card's `data-vscode-context` equals the Graph
card's for the same bead.

**Why the panel opens on Now, not the graph.** A developer supervising several agent sessions works
by the minute and the hour: what is running, what just finished, and what that unblocked. Opening
the Dispatch panel on the bead graph shows the whole universe instead, so finding that meant hunting
through it, and neither the panel nor the sidebar showed what landed in the last few hours at all.
The Now tab (`webview/dispatch/now.tsx`) is the panel's default tab (`index.tsx`'s own `tab` state
starts `'now'`); the five centre views (the bead graph and the other four, §9) are one click away,
each its own tab in the same bar. There is no Epic map tab (removed, bw-fxgb).

**One tab bar (bw-rdad).** The panel has one `role="tablist"`: **Now | Graph | Dependencies | Focus |
Matrix | Beads** (`DISPATCH_TAB_LIST` in `src/views/centreView.ts`, which the page renders from). The former
Dispatch tab and the second Graph/Dependencies/… toggle (including the one in the Graph's frozen header) are
gone; `DispatchTab` is `'now' | Centre`, and the page keeps one `tab` state. No tab has an epic column (bw-qsau).
Arrow keys follow the WAI-ARIA tabs pattern (`tabAfterKey`: Left/Right wrap,
Home/End jump, automatic activation, roving tabindex). Every path that used to switch to Dispatch and then pick
a centre now sets that centre's tab directly: Peek and Show in graph (Graph), the `showGraph`/`peek`/
`spotlight`/`reveal` nudges (Graph), `showCentre` (its centre), Enter on a selection (Focus). A state saved
before this change (`tab: 'dispatch'` plus the centre it showed) restores to that centre's tab, `'now'` to Now,
anything else to the default (`restoreTab`, via `restoreDispatchState`).

**Three columns, built from the model, not re-derived in the page** (`src/views/nowModel.ts`'s
`buildNowView`, host-only -- see below):

- **Needs You** (bw-rjtj): one flat list, no Answer / Ready to merge / Check on it / Tidy up sub-groups -- the
  same rows, in the same order (pending asks first, then beads newest `updated_at` first), that the sidebar's
  Needs You group shows (`activeBeadsNeedsYouRows`, §4.12), so the two surfaces cannot disagree
  (`nowModel.test.ts` compares them). Each card carries the icon of its technical state, as its Active
  Beads row does. Pending asks (bw-wcyn): `DispatchPanel` takes the same live ask source the sidebar reads
  (`combinedAsks`), passes it to `buildNowView`, and re-posts when an ask arrives or is answered -- an asking
  bead whose own state still reads Working comes forward here too.
- **Working**: `activeBeadsGroupOf` 'working', including the four heuristic-flagged states (stalled, no
  commit, still queued, stale) with their own icon and note.
- **Done (4h)**: first the merged beads whose leftover worktree/branch the reconciler will retry
  (`NowView.cleanups`, warning icon, from `doneNode`), then the landed beads below. A cleanup-pending bead the
  reconciler cannot retry is in Needs You instead.
- **Landed beads** (Done's rows; the column was called *Landed* before bw-rjtj): `DispatchModel.landed` (bw-vkgh.1's `landedBeads`, `src/dispatch/model/landed.ts`),
  the one shared landed model this column and the sidebar's matching "Landed (4h)" node (bw-vkgh.4)
  both read, so they cannot disagree either. Each row shows its age (minute-granular: "now", "23m",
  "3h 20m" -- never seconds or days, bw-rnhf's duration rule) and what it unblocked ("unblocked 2 ->
  now Ready"). **Time scale, two different things:** the 4-hour landed window is always rolling,
  regardless of when the viewer last looked -- "since you last looked" can span a weekend, which
  would make "recently finished" mean something different every time. The **"new" marker** layered
  on top is the one place "since last looked" actually applies: a landed bead closed after the
  panel's own per-workspace "last looked at Now" timestamp (`workspaceState`, read once when
  `DispatchPanel` opens and written back when it is disposed, so a bead landed before this viewing
  session stays marked new throughout it, however many times the panel re-posts) is marked `isNew`.
  No prior look recorded (the panel's first-ever open) marks nothing new: there is no earlier look
  for "since" to mean anything against.

  **Where the closed beads come from (bw-mmqk).** The landed model needs the closed beads, which
  the shared read's `get()` does not carry when bd's JSONL export is fresh: `SnapshotFileReader`'s
  `list()` is the open beads only, mimicking plain `bd list`, and every consumer of `get()` (the
  issue tree, Ready, Needs you, the epic counts) relies on that. So the reader's `listAndClosed()`
  splits one read of the file into `issues` and `closed`; `SnapshotSource` keeps `closed` beside
  `issues` (`getClosed()`), `DispatchStore` hands it to `deriveDispatch` as `snapshot.closed`, and
  `derive` adds it to the landed model's input and nowhere else. On the bd fallback `get()` is
  `bd list --all`, which already carries the closed beads, so `closed` is empty there rather than a
  second spawn; both paths give the same `model.landed`. Before this, Landed was always empty
  whenever the export file was fresh -- it only worked on the fallback, which is why it looked fine
  when built.

**Up next strip**: reuses the existing slot planner data (`DispatchView.planner`, §9) rather than a
second copy of it -- the top of the ranked queue, with Start per row and Start… opening the full
Planner for a custom batch.

**Why `nowModel.ts` is a separate, host-only module from `dispatchPanelModel.ts`.** `needsYouModel.ts`
(needed for Needs you's first-move grouping) pulls in `permissionBroker.ts`'s pending-ask plumbing,
which imports Node's `net` -- fine for the extension host, fatal for the webview bundle, which
`esbuild` targets at a non-Node platform. `dispatchPanelModel.ts` is shared with the webview
(several of its own exports are imported there, e.g. `stateBarLabelsFit`, `editBatch`), so it must
never add a *value*-level import reaching `net`; it only ever imports `nowModel.ts`'s `NowView`
*type* (erased at compile time) and takes an already-built `NowView` as a plain parameter
(`buildDispatchView`'s last argument, defaulting to an empty one for every other caller).
`DispatchPanel.post()` is the one place that calls `buildNowView` and threads its result in.

**One hop on the selected card, and Show in graph** (bw-vkgh.3). Selecting a Needs You or Working
row (the columns' current names, bw-rjtj; *In flight* is superseded) draws, inline under it, what that bead **waits on** and what it **unblocks**: one hop each way,
open beads only (`nowModel.ts`'s `nowNeighbourhood`, carried as `NowView.selected` for the store's
selected bead). Waits on is the bead's `unmet` -- the same open blockers the graph's edges and Peek's
"waiting on" read, including any it inherits from a blocked parent; an open epic blocker
is named with no state. Unblocks is every open work item whose `unmet` names it. A closed or unknown
selection draws nothing. **Show in graph** selects the bead and scopes the Graph to it plus exactly
that one hop (`neighbourhoodIds`; `buildLanesView`'s `scopeIds`: each bead in its own epic's lane, no
done cards, edges only between scoped beads), then switches the page to the Graph. The scope is
panel state on the host (`DispatchPanel.graphScopeId`), re-read from every model so it follows the
one hop as beads change, and posted as `DispatchView.graphScope`; the Graph header names it with a
**Show all** that clears it. Focusing an epic also clears it, and so does the bead closing.

### The graph canvas (rev 4, bw-vczt.4)

Supersedes the per-epic tier graph (bw-bhmc.8) and the capstone box (bw-hshj, retired with it: the epic box's header
carries the epic name, id, priority and counts). The page draws what `buildLanesView` returns and what
`layoutGraphView` (`src/views/dependencyLayout.ts`) lays out, and derives nothing.

**Packed epic boxes, no status columns (bw-pter, 2026-10-30; human, accepted at the bead's prompt).** The canvas no
longer places a card by its state: rev-4 §2's Ready / In flight / Next / Later columns, the full-width row per epic
and the Needs planning band are gone, and so are the column headers. The human's reason: the goal of this view is
information density -- seeing as much of an epic's content at once as possible -- and the card's own state icon and
word already say what state a bead is in. Instead:

- **One box per epic** (then No epic), each as wide as its own content, **stacked top to bottom, one per row,
  left-aligned**, in epic order (`layoutEpicParts` through `stack`, shared with the Dependencies view's beads level).
  A box's header is the epic header control (`epicBox.tsx`'s `EpicBoxView`, bw-tzap.6), the same one the Dependencies
  view's epics level and beads level use, at `EPIC_NODE_W` x `EPIC_NODE_H`; the box is at least that wide. *Why stacked, not packed (bw-zmze, 2026-10-30; human):* bw-pter packed the boxes into rows toward a
  16:10 canvas, and the Graph panel is wide and short, so two or three epics came out in one row running off its right
  edge: reaching the rest meant scrolling sideways or zooming out until the text was unreadable. The human: "epics
  should stack vertically." Inside a box nothing changed, and no box is stretched to the panel's or the widest box's
  width.
- **Two parts per epic.** The beads with a dependency (to or from any bead, other epics' included) come first, laid out
  **exactly as the Dependencies view's "Own epic" rows lay them out** (`layoutRowAxis`: one flat ELK run, each bead
  pinned to its depth among the dependencies inside its epic, a blocker always left of what waits on it -- except
  that a bead with no blocker sits one column before its earliest dependent, not in column 0, so its line never skips
  a column (bw-rbdp: on bw-mysd such a line ran round the whole middle column and drew a false box); every other
  bead starts on a new line below them, left-aligned at the box's left content edge, left to right and wrapping
  (`placeRowGrid`; **a line holds as many cards as fit the pane at 1x, at least one**, bw-uktu: `gridColumns` of the
  pane's width as it is when the layout is computed, less the 16 px canvas margin and the box's padding and insets;
  about 2 across in a 1,020 px pane, 3 at 1,504 px, 5 at 2,472 px. A later resize alone does not lay out again, so
  nothing moves under the reader; the next change of the graph's structure wraps at the width of that moment. *Why
  (user, 2026-12-09):* the grid was four across, or as wide as the box's dependency rows if wider. Four is about
  1,900 px, wider than most panes, and since the Graph now opens at 1x and scrolls sideways a grid as wide as a long
  chain would sit off screen. One card size on every screen: a smaller screen sees fewer cards, never smaller ones;
  the smallest screen considered is 1024 × 768 and larger screens are favoured where there is a trade-off). Within each part the cards keep the lanes model's order
  (Ready, In flight, Next, Later, Needs planning, then done with Show done). *Why below, not beside (bw-bctf,
  2026-10-31; human, superseding bw-pter's "grid after them"):* bw-pter put the grid to the right of the last
  dependency column on the same rows, so in the No epic box `dzgy`, `ktkn`, `yfws` started in column 2 beside the
  `hnsm → mafk` chain and read as part of it. The human: beads with no dependency "should start on a new line on the
  left side", the rule the Dependencies view's beads level already follows (bw-tzap.4).
- **Long chains fold, as in the Dependencies view** (`foldChains`, bw-uczr.6): a run of 4+ beads, each the sole
  same-epic blocker of the next, is one dashed "N steps · a → b" node (`ChainNodeView`, shared with the Dependencies
  view) that opens back into its cards on click; a selected bead, or one that needs you, never folds. *Why (human, at
  bw-pter's prompt):* unfolded, the complex seed's 18-step Release ladder laid out 18 columns wide, so the packed
  canvas was ~8,700 px and Fit stopped at its 0.3× floor with every card unreadable. A chain node is not a card: the
  arrow keys and Peek skip it.
- **Lines: the Dependencies view's router and edge layer.** The in-epic lines go through `routeEpicEdges`, i.e.
  `routeDependencies` (`src/views/depRouter.ts`, bw-trds.1) with the same options the Dependencies view uses
  (corner 48, clearance 10, approach 18, arrowhead 8, lane spacing 18), over the Graph's own card size (416 × 132, the
  same `BEAD_NODE_W`/`BEAD_NODE_H` the Dependencies view's beads level already draws): rounded orthogonal paths, one
  shared stem and one arrowhead per fan-in, a junction dot where the branches meet. A line between two epics goes
  through `routeCrossEdges`, the same router over every placed card but unbundled (it may run in any direction between
  boxes, mostly vertically now that they stack, so it keeps its own arrowhead; several into one bead all land on the one tip the router gives every
  line into it, along one horizontal shaft, so they draw as one -- the human accepted this in place of merging
  cross-epic fan-ins into a stem, at bw-pter's prompt), and is drawn as the Dependencies view draws a cross-group line: a
  labelled stub at each end at rest (`edgeStubs`, cut at the box border; the label is the far end's short id and epic
  title), the full polyline while either end is hovered or it is one of the selected bead's own lines. Both views draw
  through one component, `DepBeadEdges` (`webview/dispatch/depBeadEdges.tsx`), so the same dependency looks the same
  in either. Crossings between drawn polylines get arcs (`depPathsWithJumps`). Every coordinate is graph space,
  computed once per change of the graph's structure, never per pan, zoom, hover or selection.
  **A line that detours round a card** (its direct route would cross one) is planned with 10px more room around every
  other card than a direct line needs, so its corners keep a real radius (at least 8px; planned only 13px out, the
  curve's own 10.8px clearance cut them to 2.2px, bw-frkj), and falls back to the bare 13px when the roomier search
  finds no route. Unbundled, it lands on the vertical its target's direct lines turn on, so lines into one bead come
  in together rather than 12px apart; bundled, it joins the merge rail from above, as high as the run that clears
  its row's cards, instead of at the rail's top end, 8px above the target. A shape whose two fan-ins share one column
  gap (bw-qazu's `pwys` and `yqgh`: their rails need 18px apart, the 68px gap leaves 3.5px) widens past `stretch` 1,
  so the view draws it unbundled; the dep-route gallery (`detour-qazu-shape`) draws it bundled, widened.
- **Selection** lights exactly the selected bead's own lines (`direct`), as the Dependencies view has since bw-trds.3,
  and dims the rest; the cards keep their transitive on-path / downstream glow. **Critical path** colours the chain's
  lines (`.dep-edge.critical`; a shared stem when any edge it carries is on the chain) and outlines its cards.
- **Why the router could not just replace the lanes router over the old columns** (found at the start of bw-pter):
  `depRouter` routes left to right and widens the whole graph (`stretch`) when two cards in one row are too close
  for an arrowhead; the old Ready → In flight gutter (28 px) forced a 1.03× stretch on any row with both, so lines
  missed the cards, and Later held every bead two or more steps deep, so a fan-in with a blocker in its own column
  made the stretch infinite. Placing by dependency removes both.
- **bw-trds' boundary lifted.** bw-trds routed only the Dependencies view and left the lanes graph untouched
  ("edgeJumps.ts read-only here"); bw-pter lifts that for the Graph view. The lanes router (`dispatchEdges.ts`), its
  metrics (`edgeMetrics.ts`), their tests and `npm run edges:gallery` are removed; `edgeJumps.ts` stays, for
  `depGraphJumps.ts`. The bullets below that describe columns, lanes, the band and the lanes router's edges
  (bw-vczt.5 through bw-gkqm.8) are kept as the record of that design, not as what is built.

- **Canvas.** All epics at once, as above, always: there is no single-epic view (epic focus was removed, bw-dmsk;
  an old save that carries one opens on every epic). Each row's filter button (a keyboard-reachable
  toggle labelled "Spotlight <id> in the graph") spotlights that epic in the all-epics graph instead (bw-hanx;
  there is no arrow button). The canvas is as wide as its packing, `--canvas`
  background, in a box **as tall as the whole scaled graph** (bw-gptn). The page under the ledger and tabs scrolls
  (`.page-scroll`): the **wheel scrolls** it natively, with a scrollbar, to the end of the graph, while the ledger row,
  the tabs and the graph header (Beads / Graph, Critical path, Show done, **Fit**) stay frozen at the top of the pane.
  **Ctrl+wheel zooms** the graph at the pointer (0.3-2.5x; a trackpad pinch arrives as one, and the event stops there,
  so the page-wide Ctrl+wheel zoom does not also fire); wider than the pane, the box scrolls sideways. Drag pans,
  **Fit** shrinks the canvas to the pane's width, at the top. **The Graph opens at 1x and only Fit shrinks it
  (bw-uktu, user, 2026-12-09):** the opening camera is `openCamera` (1x at the left margin), whatever the canvas and
  the pane measure, and a pane resize, a new scope, Show done and a data change all keep the reader's zoom; a new
  scope still starts at the top-left. *Why:* the Graph used to fit its width on first draw and on each of those, and
  the canvas is as wide as its widest epic box, so one long dependency chain (484 px a column) drew every card in the
  view too small to read: an 8-column box in a 1,500 px pane is about 0.38x, 13 px text near 5 px. The usual canvas
  convention is fixed-size nodes, a readable opening zoom and Fit as a button. **Fit's sizing rule (bw-pdhb, superseding bw-reme.11):** Fit is width-first but
  never enlarges: scale = (box width - 16) / canvas width, clamped to **0.3 .. 1** (`fitCamera`, `MAX_FIT_SCALE = 1`). In a box
  the canvas width + 16 px or wider the Graph is drawn at **1x**, so its 13 px card title is 13 px on screen, the same type and card
  scale as the Dependencies and Focus views, which render unscaled; the 1x canvas sits **left-aligned at the 8 px
  margin** (`placeCanvas`, which also places a Ctrl+wheel zoom), leaving the space to its right empty, not centred.
  Narrower, the scale falls with the width (bw-wnbc's single column still draws the Graph) down to the 0.3 floor, so
  a narrow box has no sideways scroll at Fit. Why (user, 2026-10-22): bw-reme.11 enlarged the canvas to fill a wide box
  (up to 2x, ~1.5x and ~20 px titles in a typical wide panel) to avoid an empty region either side of a centred 1x
  graph; the user found the other views' scale reads much better than the zoomed-in Graph, and chose 1x, left-aligned,
  over filling the width. Height never shrinks it: the all-epics canvas is thousands of px tall, so fitting its height
  would shrink it to a speck; a tall graph is read by scrolling (the *larger-scale* alternative, "fit height", is only
  right for a graph that happens to be short, and would leave side margins). It fits
  (the Fit effect in `graph.tsx`) on the Fit button alone (bw-uktu; before it, also on first draw, any change of the
  box's width, Show done and a new scope); a manual wheel-zoom or pan stands until Fit.
  **A data change never refits (bw-mysd.4):** a bead changing column or appearing re-lays the
  canvas out but keeps the zoom. Across such a layout an anchor card (selected, else focused, else the topmost visible)
  keeps its on-screen position: `anchorScroll` (`dispatchGraphModel.ts`) gives the scroll, applied in a layout effect
  before paint. While the next layout is computed the box keeps the last one's extent (an empty spacer, no "Laying out"
  note), so the pane's scroll is not clamped away, and a card that held focus when the canvas came down is focused
  again. Measured through `probeView` (`zoomDeltaY` and `focus` acts). `scrollContent` and `zoomAt` are in
  `src/views/dispatchGraphModel.ts`. The box fills the row when the epic list is taller (bw-msjk). Peek is
  placed in the box's pixels, outside its sideways scroll, through `onScreen(cam, { left: scrollLeft, top: 0 })`.
- **2x geometry (bw-hgdz, an experiment).** The card is still **416 × 132** and every spacing around it in
  `dependencyLayout.ts` is at `GRAPH_SCALE`; the column, lane and band numbers below are retired (bw-pter). Every length in the next three bullets is rev-4's number below times
  `GRAPH_SCALE` (2): the card is **416 × 132**, columns at x **32 / 476 / 1048 / 1620**, step **180**, the canvas
  **2048** wide, and the edge router's clearances (`EDGE_MARGIN`, `RUN_PAD`, `CORNER_R`, …) and the Dependencies
  view's ELK spacing scale with it, so routing keeps its shape. Font sizes do not scale: the extra room holds more
  content (full title, description excerpt, recent activity), not bigger text. The spacing is derived from
  `CARD_W`/`CARD_H` (column x = previous column + card + gutter; step = card + row gap), and the CSS card size reads
  `--card-w`/`--card-h`, which `graph.tsx` sets from them, so the drawn card cannot drift from the layout.
- *(Retired by bw-pter.)* **Columns by depth**, left edge x **16 / 238 / 524 / 810**: Ready (group `ready`), In flight (groups `you`,
  `system`, `queue`, `yours`), Next (blocked, `depth` ≤ 1), Later (blocked, `depth` ≥ 2; a deferred bead waits on
  nothing, so it is Later too). Headers at y 12. Within a column: Ready by queue rank; In flight by attention
  (act first), priority, then group; Next and Later by the smallest row of their blockers (fewer crossings).
- *(Retired by bw-pter.)* **Lane.** Starts at y 40 with a 1 px top border; header at +10 (epic name, then `bw-id · P1 · N open · N done · N
  deferred`); cards start at lane y + 40. Card **208 × 66**, step **90** (24px between rows, two edge margins, so
  an edge can pass between any two rows; rev-4 had 74, an 8px gap: bw-gkqm.8, below). A lane is one row tall at
  least.
- *(Retired by bw-pter.)* **Needs planning band.** Gated beads (group `plan`), column-aligned under the lane: 6 below the columns, x 10,
  width 1002, dashed `--bd2`, radius 9; header `checklist` + count; cards sit in the same four column x's from band y +
  32, wrapping every four. Lane height = band bottom + 16, or columns bottom + 8 with no band.
- **Card.** Line 1: codicon (state), sentence-case state word (600), id without `bw-` (muted); line 2: the title **in
  full, never clamped** (bw-hgdz; it was clamped at two lines, bw-tkdh); then, when the bead has a description, a muted
  **excerpt** of it (`descriptionExcerpt` in the model: whitespace collapsed, cut at a word within 180 characters with
  an ellipsis; three lines at most, one under activity lines, and the first thing to shrink when the card is full).
  Content is vertically centred in the card (`safe center`, so an overfull card keeps its state line). Weight from the
  model's `attention`: act = tinted red fill, 2 px red border, shadow; glance = surface fill, 1 px hue border (dashed for
  queued, dotted grey for outside); ignore = transparent, hairline `--bd2`, muted title (dashed for gated).
  Hue and icon follow the group; the state word is always present. The word carries the age or count rev-4 §1 asks
  for wherever a source exists -- `DispatchItem.sessionAgeMs` (Working/Running/Stalled, from `dispatch_started_at`),
  `queuedAgeMs` (Queued, the sling time), `touchedAgeMs` (the `yours`+stale card's "Stale 5d", the same clock `stale`
  is judged against) and `retryCount`/`retryBudget` (Retry n/m, from `dispatch_retry_count` and
  `prefs.retryBudget`/`beadweaver.lite.verifyRetries`) -- formatted by `formatDuration`
  (`<60m` -> `23m`; `<24h` -> `3h 20m`; else `Nd`, rev-4 §1). A missing or unparsable stamp falls back to the bare
  word (`cardLook`, `src/views/dispatchGraphModel.ts`).

  **Why no duration on plain "Yours" or "Merging" (bw-vczt.12).** Rev-4's handoff shows "Yours 3h 20m" (time since
  take-over/claim) and "Merging 1/1" (an attempt count), but no code anywhere stamps either: a manual claim writes
  no claim time, and the merge queue counts no attempt per bead. Adding a source for either is new instrumentation,
  not a read of data the model already has like the other four words, so both stay bare pending a bead that adds the
  stamp. The `running+stalled` word is "Stalled", not the rev-4 mockup's "Silent" -- already decided, unrelated to
  durations (bw-vfgr, see [decision](../decisions/archive/product.md#the-runningstalled-card-word-is-stalled-not-the-rev-4-mockups-silent-2026-10-11-bw-vfgr)).

  **Current phase, in place of the plain age (bw-ajwn.6, docs/design/progress.md).** When `snapshot.events`
  carries phase/step events for a bead (read by `src/dispatch/store.ts` for any bead labelled
  `dispatch-running`/`dispatch-retrying`/`dispatch-verifying`/`dispatch-merging`), `derive()` runs them through
  `timelineOf` and carries its `current` entry onto the item as `currentPhase`/`currentPhaseAgeMs`.
  `currentPhaseWord` (`src/views/dispatchGraphModel.ts`, reused by `dispatchTreeModel.ts`'s row descriptions and
  `dispatchStripModel.ts`'s `current` list, so the three surfaces this bead touches can never disagree) then
  overrides the plain word two ways by the entry's own `kind`: a **reported** phase (the agent's own
  announcement, `in-session`/`retrying`) replaces the word outright -- `Green 3.2 · 4m`, no "Working" -- since
  the phase is more informative than a bare duration; an **observed** step (the system's own timing,
  `verifying`/`merging`) is appended to the state's own word instead -- `Verifying: rerun · 1m` -- since that
  word is already system-set, not guessed, and the step only adds detail to it. No events read for a bead (the
  common case until bw-ajwn.2/.3 report and observe them) falls back to exactly the word described above,
  unchanged.

  **What the system is doing, ahead of the phase (bw-xncg.5).** Two words win over the timeline entry, in the same
  `currentPhaseWord`, so card, tree row and strip still read alike. A `verifying` bead reads verify's own current
  step, `DispatchItem.verifyStep`: the latest `step` started at or after `handoff_at` (so a retried bead's earlier
  verify never shows), worded "rebasing onto main", "running npm test" (the rerun names `beadweaver.lite.verifyCommands`,
  carried on `DispatchPrefs.verifyCommands`; none configured reads "running the checks"), "checking the criteria", and
  so on -- "Verifying · starting" before the first one. It carries no duration: the word is the step. An `in-session`
  bead its session was sent back to reads what it is fixing, `DispatchItem.fixing`: "Working · fixing: conflict with
  main (1 of 2)" (`merge_fix_count` of `beadweaver.lite.mergeFixRetries`; "tests failing on main" when the queue sent
  back a failing rerun instead of a conflict) or "Working · fixing: failed check (1 of 2)" (`dispatch_retry_count` of
  `beadweaver.lite.verifyRetries`). Neither counter is cleared when its fix lands, so the start stamp decides which one
  this run is: a merge fix only when the queue's own `send-to-session` step brackets `dispatch_started_at` (both
  send-backs stamp it; `retry.ts`), else a nonzero retry count (reset at every launch). A session waiting at its
  prompt keeps its Waiting word. A pending user verb (bw-tjvp) still replaces either word while it is in flight.

  **Why snapshot-accurate, not a live ticking clock (bw-vczt.12).** Every duration is computed once, in `derive()`,
  from `DispatchSnapshot.now`; nothing re-renders the graph between snapshots just to age a number up. A ticking
  word would need either a webview timer (cost: a redraw tick never justified by anything else changing, on every
  open panel) or the extension host re-deriving on a timer (cost: the same `deriveDispatch` work rev-4 already
  warns `SLOW_DERIVE_MS` about, run for no state change). The model already treats "now" this way elsewhere --
  `ageDays`, `stale`, `queueStale` are all snapshot-accurate -- so a ticking exception for these five words alone
  would be its own source of visible skew between cards that do and don't tick. Revisit if the panel grows a
  reason to re-render on an interval regardless (e.g. a live countdown elsewhere); then these words could ride
  along for free.
- **Ledger row** (replaces the dispatch bar, slot strip and held strip at the top of the panel): one proportional
  **7-state bar** (`StateBar`, `webview/dispatch/stateBar.tsx`, bw-reme.3; replaced the seven standalone legend chips),
  its seven segments in order (Needs you, System working, Queued, Yours, Ready, Blocked, Needs planning), each drawn
  at its attention level, width proportional to the model's group count (`DispatchView.stateBar`; zero-count groups
  take no width). A segment is a button: click pins its group (`togglePin`), hover/focus previews it (`onHover`), same
  as the chips it replaced. Icon, colour and position are the non-hover channel (§5) and always show; the count and
  word are secondary detail, shown inline when the bar has room (`stateBarLabelsFit`, a pure function of the
  available width and the visible segments' label lengths) and moved to mouseover otherwise (§5's test, bw-reme.3).
  Beside the bar: two **capacity mini-meters** (bw-hjrn.2, pace-projection redesign bw-rnhf:
  `DispatchView.capacityMeters`), 176 px each, a four-row stack over a 6px bar — label and time-left, the
  "{u}% used" value, the bar (used fill, then the projected-by-reset segment at 35% opacity, always an
  estimate), then the projection label. Under pace reads in the theme's blue with "{p}% at reset"; projected to
  exceed the cap before reset (over pace) reads in warning yellow with the projected segment filling to the
  end and "runs out in {t}" in a lighter warning tone for text contrast — colour is never the only signal (§5):
  the wording and the solid-vs-dotted tick also carry the distinction. No pace tick (the rev-4 §6 UI design this
  replaced had one; the projected mark already carries what it showed). The **reserve zone** is back (bw-hjrn.9):
  the bar's end, hatched from where the user's reserve starts (`MiniMeter.reserve`, from
  `beadweaver.capacity.windowReservePercent`/`weekReservePercent`, defaults 15 and 10), named in words in the
  meter's hover and screen-reader text ("Your 15% reserve starts at 85%"). While either period is running low, the
  **low-fuel row** (`DispatchView.capacityWarning`, below) takes its own line at the end of the ledger row. With no capacity reading
  yet, or before 5% of the period has elapsed (too noisy to extrapolate from), a meter says so in words rather
  than drawing a bar that implies a reading. Then, only when `beadweaver.pools` names any pools beyond the
  implicit session cap (`DispatchView.pools`, bw-hjrn.4), a **pools** count chip, each pool's own used/size —
  with no pools configured the chip is absent; the session cap itself shows only in the slot planner's "N of cap
  session slots free" (`webview/dispatch/planner.tsx`), never here (bw-hxxz). Then a **Create Issue…** button (bw-eazq.3;
  `beadweaver.createIssue`, the same command the sidebar's own `view/title` toolbar runs), an icon-only
  **Go to bead** button (codicon search; accessible name and title "Go to bead", bw-reme.1; no shortcut, bw-hkwm) and
  **Start…** (opens the slot planner view, `beadweaver.openPlanner`; slinging itself goes through the planner's batch). The sidebar
  strip's slot boxes are the same count. The sidebar strip and the epic-row mini bar reuse the same `StateBar`
  component and bar model (bw-reme.4, bw-reme.5); the sidebar strip also shows the same two capacity meters
  (bw-hjrn.16, below).
- **Sidebar strip** (`webview/dispatch/strip.tsx`, model `StripView` in `src/views/dispatchStripModel.ts`,
  bw-reme.4): drops its own six segments (in session, held no session, eligible, gated, blocked 1, blocked 2+)
  for the shared `StateBar` at full (non-mini) size, fed `DispatchView.stateBar` so the strip can never disagree
  with the panel's ledger row; its own `ResizeObserver` decides label-vs-icon-only the same way
  (`stateBarLabelsFit`). The strip has no canvas to spotlight a group on, so its segments are plain buttons with
  no-op pin/hover (`onPin`/`onHover` do nothing) rather than real affordances. The text line below it reads
  `"n running · n need the user · n ready"`, pulling the two counts straight from the bar's `you` and `ready`
  groups rather than the old held/eligible sums (so the strip's wording matches the panel's state-bar group
  names, not its own); it carries no session-cap value (bw-hxxz) — the cap shows only in the slot planner.
  Under the text line, the **Window and Week capacity meters** (bw-hjrn.16): `StripView.capacityMeters` is
  `buildDispatchView`'s own `capacityMeters` for the same model and time, rendered by the same `CapacityMeters`
  component (`webview/dispatch/capacityMeter.tsx`, styles in `capacityMeter.css`) as the ledger row, so the two
  surfaces carry the same label, value, used and projected-by-reset bar, tooltip, and "No reading" / "no
  capacity reading yet" with no reading. The only difference is layout: in the narrow sidebar each meter takes
  half the row (`strip.css`) instead of 176 px, wrapping under the other when even that will not fit.
  Under the meters, the panel's own **low-fuel row** (bw-hjrn.9): `StripView.capacityWarning` is
  `buildDispatchView`'s `capacityWarning`, rendered by the same `CapacityWarningRow`, so a sidebar-only user
  sees the warning in the panel's words without opening it. Its one button is **Open** (the Dispatch panel).
  Under the warning, the **weekly capacity statement** (bw-stxq.3; `capacityStatement.ts`,
  `DispatchView.capacityStatement`/`StripView.capacityStatement` as `{ row, detail }`, plan mode only; bw-yhzq made it a
  disclosure row; the strip only, the Dispatch panel's webview does not render it): for the latest complete 7-day week
  (else the running one) *beads*, *other use* (total minus beads), *reserve* (`weekReservePercent`, neutral) and *left
  unused* (never the reserve) sum to 100%.
  **Collapsed (the default)** it is one muted caption row under the meters (`webview/dispatch/capacityStatement.tsx`,
  description-foreground colour, no bullets, no border, a chevron as the only affordance): "Last week: 66% unused · about
  $15 of your plan" (a running week: "This week so far: 66% unused", never dollars; no price: the percent only). The whole
  row is one `<button>` with `aria-expanded`, so pointer, Enter and Space open and close it. Dollars appear only on left
  unused: its share times the weekly plan price (`beadweaver.capacity.planMonthlyPrice` / (365/12/7); the usage response
  carries neither plan nor price), in whole dollars, always "of your plan", never a charge.
  **Opened** it adds two lines and no repeat of the row: "5% beads · 24% other use · 5% reserve" and "This month: about
  $40 of your plan unused" (the month's complete weeks), then only when they apply the Beadweaver-itself line (bw-stxq.7),
  the extra-usage line (bw-stxq.4) and, with the price unset, the one prompt to set it. No line says "You".
  **Remembered:** the open/closed choice is the strip webview's own state (`vscode.getState`/`setState`, key
  `statementOpen`), so it comes back when the view is rebuilt; anything but `true` reads as closed.
  Built from `CapacityStore.history()` (about 8 days, so one past week).
  It has no Start button (bw-zqwg removed the one that started the queue's top bead): a bead starts from
  its own context menu in Active Beads or All Issues (**Start Bead…**, **Start & Show**), and the queue's #1
  is still *Beadweaver: Start Next Eligible Bead* in the palette.
- **Kept.** Show done (closed beads join their epic's box), critical path (per epic), roving-tabindex
  arrow-key navigation (`neighborTile`, pure geometry), epic list up/down, drag and Reset.
- *(Retired by bw-pter, through bw-gkqm.8 below: the lanes router.)* **Edges** (bw-vczt.5, `routeEdge` in `src/views/dispatchEdges.ts`, pure) run from the blocker's right edge, mid-height, to
  the dependent's left edge, mid-height, ending in a 3 px dot, and never cross a card (4 px margin). Adjacent columns are one
  horizontal-tangent cubic; each skipped column gets a free y (current y, else the nearest card top-4 / bottom+4) and a flat
  run between cx-6 and cx+CW+6. Where the 14 px Ready/In flight gutter is too narrow for the standard cubic to finish its
  vertical travel clear of the next column's margin, the hop becomes a steep S in the middle 6 px of the gutter. (Why: the README rule alone can't guarantee a route never crosses a card -- with only 14 px of gutter and a 4 px margin, just 6 px is free, and a standard cubic dropping several rows still clips the target's mid-height inside it; `routeEdge` samples each hop against every card and only swaps in the steep S where a hop would actually clip, caught by a test asserting no route enters a card's bounds. bw-vczt.5.) Edges that run
  backwards (dependent in an earlier column than its blocker, possible only via Needs planning cards, whose column cycles
  `n % 4` independent of row; bw-vczt.10) loop instead: out through the gutter flanking the blocker's column, flat across at
  a y clear of every card between the two columns (above or below, whichever is the shorter detour from the blocker), then
  down through the gutter flanking the dependent's column. The selection path (transitive blockers and dependents) is drawn in the foreground colour
  at 2px, after (on top of) the default edges; the card glows keep their yellow / purple. **Decided (bw-zbrq):** critical
  path (orange) and downstream (purple) keep hue, against both renderings compared on `bw-demo` in both themes
  ([decision](../decisions/archive/product.md#critical-path-and-downstream-keep-hue-orange-and-purple-stay-2026-10-10-bw-zbrq)).
- **Cross-epic edges are labelled stubs at rest (bw-gkqm.4).** An edge whose two beads are in different epics (`cross`
  on the model's `GraphEdge`) no longer draws its full `routeEdge` path by default: a card's blocker/dependent chain
  used to run the full height of the canvas through every lane in between, uncrossable at a glance
  ([the selected path, drawn in full](images/graph-v4-selection-path.png)). At rest it draws instead as a short
  22px flat stub out from each end's own card (`fromStub`/`toStub`, `src/views/dispatchEdges.ts`), labelled with the
  other end's short id and epic title (`GraphEdge.fromStubLabel`/`toStubLabel`, composed in `buildLanesView`, e.g.
  "→ doc3 · Documentation") -- never reaching the next column, let alone another lane's band. The full path is drawn
  instead exactly when `crossEdgeExpanded` (`src/views/dispatchGraphModel.ts`) says so: either end is hovered, or the
  edge is on the current selection path (already true whenever `onPath`/`onDownstream` is set). A non-cross edge is
  always "expanded" -- only cross-epic edges ever collapse to stubs. ([decision](../decisions.md#cross-epic-edges-are-labelled-stubs-at-rest-the-full-path-shows-on-hover-or-selection-2026-10-19-bw-gkqm), the epic's central design call.)
- **Edge quality baseline (bw-gkqm.2).** `src/views/edgeMetrics.ts` scores a routed fixture (every edge run through `routeEdge`)
  for crossings (edge pairs that cross), shared segments (edge pairs that run collinear for a stretch), minimum
  clearance to any card that isn't one of that edge's own two ends, total bends (curved, non-flat pieces across every
  edge) and total drawn length. `npm run edges:gallery` (`scripts/edges/gallery.js`) routes and scores a fixed set of
  fixtures — today's demo graph (the `scenario-v3` fixture) plus four deliberate stress cases (many cross-epic edges,
  a 24-long chain through the Needs-planning band, a 12-way fan-in, and the 14px Ready/In-flight gutter) — and writes
  one PNG per fixture plus `scores.json` under `test-results/edge-gallery/` (gitignored). This bead only measures:
  no routing behaviour changed. The baseline, captured 2026-10-19 before bw-gkqm.3/.4/.5 touch the router:

  | fixture | edges | crossings | shared segments | min clearance | bends | length |
  | --- | --- | --- | --- | --- | --- | --- |
  | today-scenario | 16 | 8 | 0 | 9.12 | 18 | 4249.33 |
  | cross-epic-fanout | 12 | 22 | 8 | 4 | 24 | 11275.95 |
  | deep-chain | 23 | 0 | 4 | 6 | 18 | 7542 |
  | fan-in-10 | 12 | 0 | 0 | 41 | 36 | 11292.98 |
  | narrow-gutter | 8 | 0 | 0 | 12.66 | 8 | 331.73 |

  Already visible in `today-scenario.png`: one edge runs the full height of the canvas, through every lane in
  between — the same shape as [the selected-path screenshot](images/graph-v4-selection-path.png) in the
  epic's description. `cross-epic-fanout`'s 8 shared segments and clearance pinned at exactly 4 (the bare
  `EDGE_MARGIN`, not a margin of comfort) are the numbers bw-gkqm.3/.4 are judged against.
- **A real pathfinder, per-corridor lane assignment, and arc jumps (bw-gkqm.3, 2026-10-20).** `EDGE_MARGIN` stays
  12. `routeEdge`'s old fixed menu (`cubic`, `steep`'s bent S, `bridge`'s loop, each confined to the one gutter it
  was crossing and diversified only by hashing the edge's own id) is replaced outright by a real search: an
  orthogonal grid A* (`search`/`astar` in `src/views/dispatchEdges.ts`) over every candidate row/column the local
  obstacle field offers — every relevant card's margin boundary, each offered again a few steps further out, plus
  a lane column's `RUN_PAD` pads and a few nudges off each endpoint — so a hop that can't transit its gutter
  directly can detour around the obstruction entirely (a capability the old menu never had: it only ever moved
  vertically within the x-span of the column it was already crossing). `routeEdge(from, to, cards)` still exists
  for a single pair (the shape tests in `dispatchEdges.test.ts` use it directly), but the view, the gallery and
  `edgeMetrics.scoreFixture` now call the new batch entry point, `routeEdges(edges, cards)`: edges are planned in a
  fixed, deterministic order (by `from>to` id, never a hash) and each one's flat runs are *reserved* — recorded in
  a `Reservations` index, bucketed by exact row/column so a 686-edge stress fixture stays linear rather than
  quadratic — as a strong (not absolute) cost penalty on the next edge's own search, so two edges that would
  otherwise land on the exact same row through the same gutter are kept apart by the search itself, not a hash
  guess. `npm run edges:gallery`, captured 2026-10-20 with this bead's router:

  | fixture | edges | crossings | shared segments | min clearance | bends | length | jumps |
  | --- | --- | --- | --- | --- | --- | --- | --- |
  | today-scenario | 16 | 5 | 0 | 12 | 19 | 4319.52 | 0 |
  | cross-epic-fanout | 12 | 14 | 0 | 12 | 43 | 13163.28 | 7 |
  | deep-chain | 23 | 0 | 0 | 12 | 32 | 7684.75 | 0 |
  | fan-in-10 | 12 | 0 | 0 | 41 | 36 | 11292.98 | 0 |
  | narrow-gutter | 8 | 0 | 0 | 12.45 | 8 | 395.86 | 0 |

  All five fixtures meet AC1 (0 shared segments, ≥12px clearance, crossings at or below the bw-gkqm.2 baseline;
  `today-scenario` improved 8→5, `cross-epic-fanout` 22→14). Two details made the last of `cross-epic-fanout`'s
  shared segments go: sibling edges leaving one source card (`ar0>bn0`, `ar0>dn0`) used to share their first
  vertical leg, pinned to the card's exit x; the search now also offers 1-3px nudges off each endpoint, because in
  the 14px Ready→In-flight gutter only `x ∈ [a.x, a.x+2)` clears the next column's 12px margin, and the reservation
  cost pushes the second sibling onto one of them. Each corner of the search's orthogonal skeleton is then rounded
  by a 4px cubic (`roundCorners`), kept sharp only where the rounding would cut into a margin — so bends counts rose
  (every search corner is now a curved piece) while lengths fell slightly. Jumps are computed against what is drawn
  (`drawnSkeletons` in `edgeJumps.ts`): a collapsed cross-epic edge contributes its two bw-gkqm.4 stubs, never its
  hidden full path, and the lanes graph recomputes them as hovering expands one. The gallery's `jumps` column
  scores every edge fully drawn.

  **A harder finding than the 14px gutter this bead was scoped against.** The two pre-existing exhaustive-pairing
  tests (`the default edge never crosses a card: every forward pair in a full grid`, `a dense synthetic fixture
  ... clears every card`) still fail — not from a search gap, but from a provable topological impossibility at
  `EDGE_MARGIN=12` that is *deeper* than the single 14px gutter this bead's premise named. In the plain 3-row grid
  fixture, routing `r0` (Ready, row 0) to `f1` (In-flight, row 1) requires reaching `f1`'s own left-edge entry
  point, which sits in a region sealed on every side: blocked above by `f0`'s margin, below by `f2`'s margin, to
  its left by `r1`/`r2`'s margin reaching into the gutter, and `f1`'s own un-grown body to the right. An exhaustive
  grid-A* search over a 136,653-node, 2px-resolution window spanning far past any plausible detour (`x ∈
  [-200,700]`, `y ∈ [-100,500]`) explored its entire ~221,000-state reachable component from `r0`'s exit and never
  reached `f1`'s entry: it is not merely hard to find, no orthogonal (or even direct diagonal) path connects the
  two points at this margin, for this row spacing (`CARD_STEP=74` vs `CARD_H + 2*EDGE_MARGIN=90`, so any margin
  past 7px makes adjacent rows' grown zones touch). 10 of the 54 pairs in the full-grid fixture are sealed this
  way (every pair touching a *middle* row's own card: `r0>f1`, `r1>f0`, `r1>f2`, `r1>n0..l2`, `r2>f1`). The five
  gallery fixtures mostly dodge this shape — only a 3+-row single lane with an edge landing on a middle row's own
  entry triggers it, which `today-scenario`'s real data and the other stress fixtures don't do — but the two
  exhaustive tests exist specifically to try every pair, including the sealed ones. No pathfinder, however
  complete, routes through a geometrically closed region.

  **Resolved (human, 2026-10-21).** The two exhaustive tests now skip exactly the sealed pairs, found by
  `connected()` in `dispatchEdges.test.ts`: an exact flood fill over the cells the margin boxes cut the canvas into,
  independent of the router. The skips are pinned so a regression can't hide in them: 10 of 54 in the 3x3 grid,
  230 of 686 in the dense synthetic fixture, where most cards are middle rows. Every other pair must route clean.
  The real fix is bw-gkqm.8: keep 12px from cards an edge passes in open space, but let its final approach into its
  own card run as close as half the gutter width (7px in the 14px gutter), so no layout change is needed. (Built in
  bw-gkqm.8, which in the end widened the rows anyway, for a different reason: see its entry below.) Separately,
  the human prefers bus routing to this bead's parallel lanes: edges heading the same way should share one trunk
  and split visibly, not stack 1-4px apart. That is bw-gkqm.9, which also replaces the 'shared segments = 0' metric.

  **What a real pathfinder bought, in the end (the question asked 2026-10-20, now answered by having built it).**
  It fixed `cross-epic-fanout`'s lane crowding completely (11 shared segments → 0, crossings 38→14, under
  the 22 baseline) via real per-corridor reservation instead of hash-guessed offsets, and it gave every hop the
  ability to detour around an obstruction entirely rather than being confined to the one gutter it was crossing —
  both exactly as predicted. It did *not*, and structurally could not, open a gutter that is geometrically sealed:
  the 14px-gutter analysis that motivated this bead undersold the problem, since the real failure mode is a *row*
  being sealed on all four sides, not only a *column* gutter being too narrow — going around helps when there is
  an actual way around, and for 10 of 54 pairs in the stress fixture there provably is not.
- **Bundled edges: one trunk per bundle, visible splits, arcs on every square crossing (bw-gkqm.9, 2026-10-22).**
  The human's direction (2026-10-21): where several edges pass through one area, draw one trunk for as long as they
  run together, not bw-gkqm.3's stack of lanes 1-4px apart; and (2026-10-22) "this needs to look pretty, and be
  easy to read". What `routeEdges` now does, all in `src/views/dispatchEdges.ts`:
  - **Mates share a trunk.** Each reservation records its owner edge and its direction of travel. Two edges are
    *mates* when they share a source or a target; a step along a mate's run, going the same way, costs half
    (`BUNDLE_FACTOR`), so the search rides it for as long as their paths agree and leaves where its own path really
    turns off. A column skip joins a mate's run over a free line up to `BUNDLE_PULL` (32px) nearer. Everything else
    on or near a line is *foreign*: an unrelated edge's run, a mate going the other way, or any run closer than
    `MIN_SEPARATION` (10px) but not on the same line. Foreign keeps the old 2000px penalty, so unrelated edges
    never share a run and never sit in a smear beside one. A line used by a mate *and* an unrelated edge counts as
    foreign, so an edge merges onto a trunk only below the point where the last unrelated edge has left it.
  - **Splits and merges are rounded.** Corners round at `CORNER_R` = 10px (bw-gkqm.3's 4px read as a circuit
    trace's right angle), capped at half either adjacent run, stepping down 8/6/4 where the full radius would cut
    into a card's margin (`fitBend`). The joints *between* hops are rounded too (`roundJoins`). Before, only corners
    inside one search hop were, and the joint where a search hop leaves a column's run is often exactly where a mate
    merges or splits.
  - **Backward loops nest.** Forward edges route first, in `from>to` order. Backward edges (the Needs-planning
    loops) route last, shortest solo route first, so the loop hugging the grid takes the inner lane and longer
    ones nest around it. With one global order, two `deep-chain` loops took the inner lane first and the later,
    shorter ones had to cross them (3 crossings). Routing *everything* shortest-first fixed that but broke the
    bundles on `cross-epic-fanout` (36 crossing pairs, 56 bends), so the ordering applies to loops only.
  - **Jumps** (`src/views/edgeJumps.ts`): a bundle crossing a line draws one arc (`Jump.keys` lists every mate on
    the run). Where the horizontal run has no room (a corner or its end within `JUMP_R`), the arc moves to the
    vertical run, bowing right, rather than being dropped. A dropped arc left a square crossing a reader could take
    for a T-junction.

  **The metrics changed with it** (`src/views/edgeMetrics.ts`). *Shared segments* is gone: it scored a bundle's
  trunk as a defect. `ambiguity` replaces it: pairs a reader could misread, either `overlap` (on one line without
  being mates going the same way) or `near-parallel` (closer than `MIN_SEPARATION` without being on one line).
  `crossings` now counts *places* on screen (crossings within 3px are one) rather than pairs. A pair count scores a
  3-edge bundle crossing another as 9, which pushes a router back toward stacked lanes; the 4px-lane variant of this
  router scored 7 pairs on `cross-epic-fanout` but 35 ambiguous pairs. `unjumped` counts square crossings no arc
  marks. **A finding about the old numbers:** `routesCross` never counted a horizontal run crossing a vertical one.
  On whole-pixel coordinates the crossing point is a sample vertex of both polylines, which the strict
  proper-intersection test reads as a touch. So the crossing columns in the bw-gkqm.2 and bw-gkqm.3 tables above
  under-count: each of bw-gkqm.3's 7 jumps on `cross-epic-fanout` marks a crossing its own score didn't count. The
  edgeQuality suite holds crossing *places* to bw-gkqm.2's pair numbers, which is no looser, since a place is never
  more than the pairs crossing there. It also requires `ambiguity` 0 and `unjumped` 0. `npm run edges:gallery`,
  2026-10-22:

  | fixture | edges | crossing places | unjumped | ambiguity | min clearance | bends | length | jumps |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | today-scenario | 16 | 5 | 0 | 0 | 12 | 19 | 4316.51 | 0 |
  | cross-epic-fanout | 12 | 9 | 0 | 0 | 12 | 38 | 13144.68 | 7 |
  | deep-chain | 23 | 0 | 0 | 0 | 12 | 34 | 7823.66 | 0 |
  | fan-in-10 | 12 | 0 | 0 | 0 | 41 | 36 | 11292.98 | 0 |
  | narrow-gutter | 8 | 0 | 0 | 0 | 13.05 | 8 | 386.85 | 0 |

  Before/after PNGs: `docs/demos/bw-gkqm.9/`. The gallery canvas now fits the routes as well as the cards, because
  `deep-chain`'s loops run past the cards and were cropped out of the picture. **Still not right, and not this
  bead's:** an edge can leave its own card by running along that card's border, or arrive along the target's, since
  an edge's own cards get no margin. That reads as part of the card's outline. It is the same mechanism as
  bw-gkqm.8 (how an edge approaches its own card), so it belongs there. `today-scenario`'s 5 crossings are curved
  S-hops crossing at an angle, which draw an X and need no arc.
- **Approach zones, own borders and wider rows: the sealed pocket opened (bw-gkqm.8, 2026-10-23).** What an edge
  may do near its own two cards, and the row spacing that lets it go between rows. Each `planEdge` now builds the
  obstacle field for its own edge (`obstaclesFor`): every card grown per side, where before every card got one margin
  and the edge's own two got none.
  - **Relaxed final approach.** *Why:* bw-gkqm.3 proved (above) that at `EDGE_MARGIN=12` a middle-row card's
    attachment point in the 14px Ready->In-flight gutter is sealed on all four sides: 10 of 54 grid pairs and 230 of
    686 dense-fixture pairs. The human chose (2026-10-21) to relax clearance there. *Rule:* a gutter narrower than two
    margins that lines the edge's own blocker (its right edge) or its own dependent (its left edge) is one of the
    edge's `approachZones`. The card sides lining it get half the gutter's width, 7px, so the route runs down the
    gutter's centre (x 231). Every other side of every card keeps 12px. So a point outside the zone's x-range is
    always ≥12px from every non-own card, and a point inside it is ≥7px. No other edge gets the relaxation: a gutter
    that is not an edge's own approach stays closed to it. The exhaustive tests now route every pair, and
    `connected()` and its pinned skips are gone.
  - **Never along an own card's border.** *Why:* bw-gkqm.9's review (2026-10-22) found that with no margin on its
    own two cards, an edge could leave its blocker by running up or down the card's right edge, or arrive along the
    dependent's left edge. That reads as part of the card's outline, not as a line between two cards. *Rule:* the
    edge's own cards keep the same margin as any other card (12px, or 7px on a side lining its zone). The route
    crosses that margin only on a flat stub straight out of the blocker's right edge and one straight into the
    dependent's left edge. A turn off or onto a stub rounds only as far as leaves `RUN_PAD` (6px) of it straight
    (`roundJoins`, `fitBend`'s `keepBefore`/`keepAfter`), so every route leaves and arrives heading right on at
    least 6px of straight line, and no run lies on either card's border.
  - **Rows 24px apart (`CARD_STEP` 74 -> 90; human, 2026-10-23).** *Why:* with the own-card margin, a dependent
    straight below its own blocker in one column could no longer squeeze through the 8px gap between them. It had
    to go around the whole column, about 1,300px on `demo-complex`'s `demo-rel10>demo-rel11`. Asked whether to keep
    that loop, the human asked instead why not widen the gap between cards. At 24px, two margins, any edge passes
    between any two rows at the full 12px. The cost: every lane is about 22% taller.
  - **Search changes that came with it.** A state now carries its heading, not only its axis. With the axis alone,
    a 1px step out and straight back cost no turn, and the search used it to dodge every per-turn cost. Every hop
    sets off heading right, and a turn at either end costs like any other, because every hop starts at the tip of a
    run heading right (a stub or a skipped column's flat run) and ends where one starts. Before, a hop could set off
    either way for free, which made the hop's ends the cheap place for a corner. Two costs steer corners to where
    they can be rounded. `shortTurnCost`: a turn under `2*CORNER_R` from either end loses radius and pays for it.
    `SHARP_COST`: a corner whose rounding would cut into a margin, e.g. the single line through a 24px row gap meeting
    a card's corner. It is priced above moving the corner 10px out (54) and below adding a jog to dodge it (68).
    When the bounded window (`DETOUR_Y`) has no way through, the search retries over the whole plane instead of
    returning the straight fallback through a card. A search's candidate lines are kept inside its window, because a
    line past the window could run through a card the window never loaded as an obstacle.

  **The metrics changed with it.** `minClearance` takes the edge's zones and skips samples inside them;
  `zoneClearance` scores those samples. `ownBorderRuns` counts a missing or short (< `RUN_PAD`) stub at either end,
  plus every flat run lying on a border of either own card. `scoreFixture` reports `zoneClearance` and `ownBorder`
  (both in `scores.json`). The edgeQuality suite requires `minClearance` ≥12, `zoneClearance` ≥7 and `ownBorder` 0
  (-1 means no sample of that kind). `npm run edges:gallery`, 2026-10-23:

  | fixture | edges | crossing places | unjumped | ambiguity | min clearance | zone clearance | own border | bends | length | jumps |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | today-scenario | 16 | 8 | 0 | 0 | 18.82 | 57 | 0 | 17 | 4878.53 | 0 |
  | cross-epic-fanout | 12 | 6 | 0 | 0 | 12 | 7 | 0 | 50 | 14692.8 | 6 |
  | deep-chain | 23 | 0 | 0 | 0 | 12 | 57 | 0 | 32 | 6863.35 | 0 |
  | fan-in-10 | 12 | 0 | 0 | 0 | 58.94 | 57 | 0 | 24 | 12422.96 | 0 |
  | narrow-gutter | 8 | 0 | 0 | 0 | -1 | 14.23 | 0 | 16 | 465.3 | 0 |

  Crossing places are under bw-gkqm.2's baseline everywhere (`today-scenario` 8 of 8, `cross-epic-fanout` 6 of 22).
  `deep-chain`'s backward loops now run through the row gaps instead of around the grid. Before/after PNGs:
  `docs/demos/bw-gkqm.8/`.
- **Spotlight (bw-vczt.6).** Clicking a legend chip pins its state group (again to unpin), hovering previews it over the
  pinned one, clicking an epic row (graph, all-epics view) pins an epic; epic AND state combine
  (`src/views/dispatchSpotlight.ts`, unit-tested). Whatever is outside goes to opacity .25 (edges .2) over .2s and never
  moves; the Needs planning band dims unless the state is plan or empty and its epic matches; other chips drop to .45 and
  Clear spotlight appears while active. Epic rows show a mini proportional 7-state bar on their second line
  (bw-reme.5): the shared `StateBar` (`mini`) fed `EpicRow.stateBar`, the epic's open items counted per group in the
  panel bar's order (the counts sum to the epic's open items). It sits beside, not inside, the row's title button;
  its segments pin and preview the same page-wide state group as the ledger bar, and its labels follow the same fit
  rule (the hover exception covers it). It replaces the four counts (`needYou/systemQueue/yours/ready`).
  **Layout pass (bw-reme.1):** epic and bead titles wrap rather than truncate (rows may differ in height and have a
  little more vertical padding); the epic row shows its own priority (`EpicRow.priority`, P1, P2) beside the id instead
  of the dispatch-order rank number (`EpicRow.rank` stays for the stripe cycle and card links); the centre toggle lists
  **Graph** first, then **Beads**, and with no saved choice the centre is the graph (a saved Beads choice still wins).
- **Peek (bw-vczt.7)** replaces bw-pqcq's popover: 340 px (`raised`, 1 px `bd2`, radius 10, deep shadow) on the
  selected card, opened by a click (which selects), Space, a double-click or *Peek* in the menu; closed by Space, Esc, the
  close button or a click outside. It shows the state icon and word with Act now / Glance / Ignore, the title (15/600),
  `bw-id · Epic · P2`, the reason, the session line, *Waiting on* and *Unblocks* columns, and "Space or Esc closes ·
  Enter opens the bead"; no verb buttons. Placed by the README rule (`peekPlacement`, `src/views/dispatchPeek.ts`):
  x = card.x + 216 when card.x < 560, else card.x - 348; y = card.y - 8; clamped (at bw-hgdz's 2x: card.x + `CARD_W` +
  16 when card.x < 1120, i.e. left of the Later column, else card.x - 340 - 16; y = card.y - 16). Drawn at 340 viewport px with the edge
  facing the card through the camera (`peekOnScreen`), so it stays beside the card at any zoom
  ([decision](../decisions/archive/product.md#peek-replaces-the-graph-popover-the-bead-menu-in-four-groups-s-space-enter-and-esc-on-the-hovered-card-2026-10-09-bw-vczt7)).
- **Card redesign and docked Peek (bw-zwhb)** supersede the placement above and the card anatomy below where they differ
  (the card keeps its `CARD_W` x `CARD_H` and its place in the lanes layout; no dependency line moves).
  - *Six kinds* (`cardKindOf`, `src/views/cardAnatomy.ts`): ready, running, needs decision, blocked, failed, done. A bead
    waiting on a person (`needs-input`, `awaiting-merge`, any `waitingReason`) is a decision, not a failure. Each has its
    own icon **shape** besides its colour (`KIND_SHAPE`: hollow ring, spinning ring, filled disc, dashed ring, filled disc
    with a cross, faint filled disc), so a greyscale screenshot still tells them apart; a 3px top edge carries the colour.
  - *Header row*, one line that never wraps: icon, monospace id, dim "·", state label (ellipsis, `min-width: 0`), elapsed
    time right-aligned (running and decision cards only, once -- the "· now" age stamp is gone; a quiet running session
    turns it amber), then an always-reserved 24x22 slot for the ⋯ button, so the id never shifts when it appears.
  - *Body*: title (14px, two lines), description (12px, two lines), and one optional meta line only when informative
    ("Unblocks xmcn, vjcv", "Waiting on xmcn", "✓ Verify passed", "Agent is asking"). The card face has **no buttons**
    (bw-cfwm, human 2026-11-01): every verb is in the context menu or the ⋯ button, which opens the same native menu.
  - *Running card*: the description gives way to a live section -- the reported phase, then progress, then the last three
    log lines (oldest dimmest). Progress is **"step N of M"** with M segments (current one
    pulsing) when the reported phase is one of the eight in `PHASE_SEQUENCE` (scope ... handoff), else **"steps unknown"**
    with a sweeping bar (`progressOf`). Only Peek's buttons still post `cardAction`, which the host checks against the
    action catalogue and the bead's state (`DispatchPanel.cardAction`) because the card need not be the selection.
    The removed buttons did something only where the catalogue allowed it -- Stop in `in-session`, View decision in
    `failed`, Merge… in `awaiting-merge` -- and the menu's `when` clauses already cover exactly those.
  - *Context menu*: unchanged and native (`webview/context`, bw-jxcp); the human kept it over an in-page menu on
    2026-11-01, so its items show no shortcut column. **Shift+F10** on a focused card opens it from the ⋯ button.
  - *Epic header ⋯* (bw-ddse): an epic's header (`EpicBoxView`, a lane head or a group strip; not Other or No epic) carries the
    same ⋯ More Actions button as a card, `shown` always since a header has no hover state to wait for, at its right edge.
    It opens the epic's own menu (`beadEpic`: Start Epic…, Spotlight Epic, Move Epic Up / Down, ...), beneath the button
    rather than wherever a right-click lands. Why: the explainer film shows the user starting an epic from its menu, and a
    menu opening from the middle of a header strip, over its cards, read as unconnected to anything (the user, 2026-11-25).
  - *Group header* (`EpicBoxView` with `kinds`): epic id chip, title (15px), "9 / 15 done", a 6px bar with one segment per
    bead (done, running, decision, failed, ready, blocked) and a legend with a count per kind. The "N steps" line shows
    only when the count is above zero, and the coloured left stripe is gone.
    **In a narrow lane (bw-fmty)** the strip gives up width in a fixed order, and nothing is drawn over anything else:
    the id chip, "N / M done" and at least 12 characters of the title (cut with an ellipsis) always show; the legend
    goes first, a whole entry at a time from the last one (an entry is shown whole or not at all); then the bar
    narrows from its 120px. A lane is never narrower than one card (`CARD_W`), which leaves room for the kept parts.
    Why: a one-card lane (460px) is narrower than the strip's fixed parts (about 511px with a two-entry legend). The
    title row had a zero flex basis and `min-width: 0`, so it got what was left, the title shrank to nothing and
    "12 / 13 done" spilled out of the row over the bar (the user's screenshot of bw-kkqa, 2026-12-27). The strip
    also sets `flex-wrap: nowrap` itself: the slot strip's `.strip` rule in `dispatch.css` shares the class name and
    would otherwise wrap the bar and legend onto a second row that the 36px strip clips.  - *Peek is docked* right of the board (`flex: 1 1 320px`, max 400px) and wraps below it when narrow, following the
    selection: **Space** toggles, the **arrows** move the selection and Peek follows, **Esc** closes it (an open native
    menu takes its own Esc first). It shows the kind edge, icon, id chip (click copies), state, title, description and
    Epic / Depends on / Verify, with the primary verb as a button, View verify log and Open in panel.
    `peekPlacement` / `peekOnScreen` remain in `dispatchPeek.ts` (tested) but the graph no longer calls them.
- **Keys on the hovered card (bw-vczt.7)**, else the focused one (roving tabindex as before): **S** slings a ready or waiting bead (bw-vddu),
  **Space** toggles Peek, **Enter** selects and opens the bead, **Esc** closes Peek. Ignored while focus is in an input
  and with Ctrl, Alt or Meta held (`cardKeyAction`, unit-tested). No hover-expand.
- **Show Bead… lands on the graph (bw-twjg).** The search (palette, the views' toolbar button, the panel's Go to bead button) selects the
  bead, reveals it in its tree and opens Dispatch on the graph with its card scrolled into view and focused; it no longer
  opens the bead's record, and Peek stays closed (human, 2026-10-10). The verbs are the card's: its context menu, S,
  Enter for the record. Every epic is always drawn, but **an epic may be drawn collapsed** (bw-tujc) and **closed beads
  are drawn only with Show done**, so the card is not always there to land on (bw-umqu). The page is sent a one-shot `reveal` nudge, counted so that re-showing the
  bead already selected still scrolls to it, and acted on once the card is laid out (`revealDue`).
  **Nothing hides the bead it lands on (bw-umqu).** Before the card is awaited, the page removes the bead's lane from the
  shared collapsed list (`revealNeeds`, `epicCollapse.ts`; Graph and Dependencies read one list, so both open) and the Graph
  turns Show done on for a closed bead. The same runs for the *selected* bead whenever a Graph or Dependencies view is
  switched to, so a bead selected anywhere (a tree, another view) is open, in view and focused on arrival. A folded chain
  never hides it (selected beads are never folded). Why the Graph waits for the layout: a view mounted with a selection has no
  card positions yet, so the scroll-and-focus effect runs once per selection when the card first exists (`landedOn`).
  The Dependencies view used to keep a selection of its own that a view switch dropped; it now takes the page's selection
  (`selectedId`), reports a card picked in it (`onSelectBead`), and scrolls to and focuses the selected card once drawn.
  The trees need nothing: `TreeView.reveal` expands the ancestors of the row it selects (Active Beads' Done group
  included). Tested by `dispatchPage.test.ts` "Show Bead… and view switches keep the selected bead in view".
- **A bead id on the clipboard is offered first (bw-reme.10).** When Go to bead opens its picker without a bead (the panel's
  magnifying glass, the palette or the toolbar button; all three run `beadweaver.showBead`), the extension host reads
  the clipboard once (`vscode.env.clipboard.readText()`; not from the webview, which would need permission and focus) and
  offers it as the first entry, `From clipboard: <id> - <title>`, only if the whole trimmed text is exactly the id of a bead
  the model holds (`clipboardBead`: one line, no surrounding prose, an existing id, so an unknown id, multi-line text or
  anything else adds nothing). The text is never logged or shown otherwise. No entry is active until Down: the clipboard
  entry sits first, so **Down then Enter** opens it, and a stray Enter opens nothing (the rest of the list is as it was;
  with nothing useful on the clipboard the first bead is active as before). Chosen over pre-highlighting because the user
  asked for Down then Enter (a pre-highlighted entry would make Down land on the second bead) and an automatic selection
  could open a bead the user did not mean to. The entry stays while the query is empty or part of its id and goes when
  the user types anything else (`showBeadItems`); typing the id still finds the bead in the ordinary list.
  **No default shortcut (bw-hkwm).** package.json declares no keybinding for `beadweaver.showBead`, so the button
  advertises none (it used to name a Ctrl+Alt chord on B that nothing bound). Why not bind that chord: VS Code
  already uses it to toggle the secondary side bar, so a default binding would take it from every user. A user who wants a
  chord binds one themselves; `dispatchWebview.test.ts` fails if the button ever advertises a shortcut package.json
  does not bind.
- **Working-card edge accent (bw-dpat; replaced rev-4 §4 Breathe, bw-vczt.8).** A card whose agent is spending tokens carries
  a static `.edge-accent` strip: 3px wide, the full card height, `var(--k-running)`, absolutely positioned (no border, so the
  text and the card size never shift) and clipped by the card's radius. It never animates and is identical with and without
  `prefers-reduced-motion`. `breathes()` still decides (the predicate and the `breathing` model field keep their names):
  running+working (not stalled), retrying+working, verifying, merging; never queued, quiet, stalled, waiting or act-now. The
  sync and refresh icons still spin, only then (`cardSpins`; nothing spins under reduced motion). **Why the breathing was
  removed:** after living with it the human found a whole-card luminance oscillation (10% blue, opacity 0.2 → 1, 5s) pulled
  peripheral attention, and working cards already carry the progress sweep, the spinning icon, the ticker roll and the bold
  "now" stamp. A still edge says "agent active" without adding motion. The slot cell no longer pulses. `retrying+working`: the model sets `working` for `in-session` and `retrying` alike, from the same
  `workingSessions` attribution (`dispatch.ts`), so a retrying bead whose relaunched session is busy breathes too.
  Planning (rev-4's fifth state) does not exist in the model yet.

**Demoing `working: true` without real Claude spend (bw-vczt.9).** `attributeSessions` reads `~/.claude/sessions/<pid>.json` from the real home directory with no override hook, and writing into that directory would be a shared-state write visible to every other running Beadweaver instance on the machine. The demo instead redirects `USERPROFILE`/`HOME` to a throwaway directory for only the one VS Code process it launches, gives the demo bead `dispatch-running` plus a `claude_session_id`, and backs the pid with a real, checkable `node -e 'setInterval(...)'` process and a session file under `<fakeHome>/.claude/sessions/<pid>.json` with `status: "busy"` -- no real sling, no real spend, and the real `~/.claude/sessions` is never touched.
- **Card anatomy: activity line and age stamp (bw-jzjz.2).** Once a working, non-stalled `in-session` card's
  transcript has a known latest action (`cardActivity`, gated on `latestAction`/`lastOutputAt` together --
  no activity data at all means the card looks exactly as it did before this bead), three things change
  together, never independently: the spinning `sync` codicon swaps to the static Beadweaver mark
  (`BeadweaverMark`, `working={false}`, bw-ctkn's mark reused rather than redrawn -- the handoff's
  reduced-motion baseline, not only under `prefers-reduced-motion`); a one-line activity line appears under
  the title (editor monospace, 12px, a 3×8 bead-coloured marker prefix, ellipsis; bw-hgdz: no longer at the
  title's expense -- the 2x card shows the full title -- and followed by the session's older recent actions,
  `parseActivity`'s `recentActions`, the last `RECENT_ACTIONS` (3) tool calls newest first, as quieter static lines
  that shift down as the ticker rolls a new one in above them); and an age stamp follows the state word -- "· now" (bold,
  `--blue-light`, a color-mix tint of `--blue` toward `--fg`, matching the existing `--meter-accent-text`
  pattern) for under a minute after the newest output, then `formatDuration`'s minutes/hours (bw-ypkh.1: no
  seconds granularity -- the user manages work by the minute and hour), muted until quiet-at-2m turns it bold
  `--amber` (`--vscode-editorWarning-foreground`). Quiet-at-2m is a card-level early cue only: the Stalled word
  and the Needs-you entry are unchanged, and amber satisfies the colour rule because it also changes weight and
  text, same reasoning as the capacity meter's warning tone. A fixed 56px width on the age stamp keeps the
  header from jittering as its text grows and shrinks. Formatting is a pure `ageStamp(now, lastOutputAt)`
  (`dispatchGraphModel.ts`); the webview re-renders on a 60s timer (bw-ypkh.1) while any card has activity,
  never baking wall-clock time into the model itself. Text swaps in place, no animation -- the same
  reduced-motion baseline the edge accent uses, just without a flag to check.
- **Activity line and age stamp on a manual `/bead` card (bw-jztr).** A live manual claim's "In chat" card
  shows the same activity lines and age stamp, busy or idle (it has no Working/Stalled word to carry
  freshness otherwise); its `comment-discussion` icon stays, so it still reads as a chat, not a dispatched
  session. Why the transcript is found the way it is: a manual session's transcript lives under the cwd it
  *started* in (usually the main checkout), not the bead's worktree, and nothing in the bead records that cwd.
  Claude Code's own live-session file (`sessions/<pid>.json`, `claudeSessions.ts`) does, keyed by session id,
  so `liveTranscriptPaths` matches the bead's `claude_session_id` to it -- no new metadata, and a manual bead
  whose session has no live file (ended, or never stamped) gets no tail rather than a guessed path. A dead
  claim (`sessionDead`) drops its activity with it.
- **Card anatomy: the ticker roll and the age crossfade (bw-appv, design handoff "Working card: motion
  and freshness spec").** Two ambient motions layer onto the activity line and age stamp, both under the
  same reduced-motion baseline (a static look, never the only carrier of meaning).
  - **Needle: removed (bw-uvdz).** bw-appv also drew a thread-and-beads "needle" along the card's bottom
    edge. bw-zwhb's card redesign added its own live progress (phase word plus the "step N of M" segments
    or the "steps unknown" sweep, `cardAnatomy.ts`), so a running card showed two progress visualizations
    at once; the bar supersedes it and the needle (with its shared-clock helper and the extra bottom
    padding) is no longer built.
  - **Ticker roll.** When `cardActivity`'s line changes, the activity line rolls up 18px over ~500ms
    (`.activity-lines.rolling`, `cubic-bezier(.3,0,.2,1)`) instead of just swapping text. `tickerAdvance`
    (`dispatchGraphModel.ts`) decides: unchanged text never rolls, and rolls are throttled to one per
    ~1.5s -- a burst of updates inside that window collapses to showing only the final line, unanimated,
    never replaying a roll per intermediate update. The webview keeps one `TickerState` per card (a
    `useRef`, since `Card` is keyed by id and so keeps its hook state across the data-refresh re-renders
    that replace `LaneCard` with a fresh object every poll). Reduced motion: text swaps in place, as
    bw-jzjz.2 always did.
  - **Age crossfade.** The instant the age stamp leaves its "now" look it crossfades (~0.5s,
    `age-crossfade`) to the muted relative age -- once, not on every later tick through `recent` or
    `quiet`. `Card` keys the `<span class="age">` `'now'` vs `'age'`, so only that one transition remounts
    it; ticking seconds afterward keeps the same key and never replays the fade. Reduced motion: no
    crossfade, same as bw-jzjz.2's plain text swap.
- **Paging is gone.** The No epic lane lists every bead (it can be a hundred rows tall); scrolling reaches the
  rest. "Every open bead appears exactly once" (unit test) is the rule.

### Dependency views: the elkjs layout adapter (bw-uczr.2)

The new dependency views (beads level, Focus, Matrix -- `docs/design/dependency-graph.md`'s A.1,
beside today's lanes graph) are laid out with elkjs (`layered`, direction RIGHT, `ORTHOGONAL` routing,
`NETWORK_SIMPLEX` node placement), not the hand-rolled `layoutLanes`/`routeEdge` pair the lanes graph uses.
`src/views/dependencyLayout.ts` wraps it in pure functions, among them
`layoutBeads(groups, beads, edges)` (`layoutEpics` was removed with the epics level, bw-zcgp; the Dependencies view calls `layoutBeadsView`, which lays out the set without implied lines, bw-pqwb), returning absolute positions for every box and line; callers decide what
counts as one edge (e.g. aggregating bead-level dependencies into one line per group pair with a count) before
calling in. Checked on the complex bw-demo scenario (`scripts/seed-bw-demo-complex.js`, `BW_TEST_GREP="dependencyLayout" npm test`): every line's two ends land on its two boxes (60/60 bead-level; the 9/9 group-level check went with `layoutEpics`) and no two boxes overlap.

**Why elkjs is a runtime dependency, loaded only in the webview, as its own chunk (bw-uczr.2).** elkjs ships
code that runs in the user's VS Code at runtime (the layout itself), so it belongs in `package.json`'s
`dependencies`, the same reasoning as `preact`, not in `devDependencies` where the spike first put it
(scripts/spike/elk-layout/README.md's recommendation 4). `esbuild.js` bundles `src/views/dependencyLayout.ts`
as its own entry, `dist/webview/dependencyLayout.js` -- a separate esbuild context from the one that builds
`dispatch.js`/`strip.js`/`planning.js`/`planner.js`, so none of those pull elkjs in. The extension-host bundle
(`dist/extension.js`) never imports this module at all, so it never sees elkjs either (checked:
`BW_TEST_GREP="elk bundle" npm test` greps the built files for a marker string unique to elkjs's bundled
source). The chunk is **3.5 MB unminified, 563 KB gzipped** (measured 2026-10-17; the project does not minify
any bundle today) -- too large to ride along in a page every panel loads, which is why a future bead's panel
code must load `dependencyLayout.js` with its own `<script nonce="...">` tag only when a dependency view
actually opens, the same way `dispatch.js` is loaded today (`dispatchPanel.ts`), rather than importing it from
`webview/dispatch/index.tsx`.

### Collapsing an epic (bw-tujc, bw-wxtv) *(built)*

**One set of controls (bw-wxtv).** Three things fold epics, and they look and behave alike:

- **The per-epic twistie**, `FoldButton` in `webview/dispatch/epicBox.tsx`, is the first control of the epic's title row,
  left of the title, in all three places it is drawn: a Graph lane strip, a collapsed epic box (the same header control
  at card size) and the first loose bead's tag in Dependencies. It is `chevron-down` with `aria-expanded=true` when
  expanded and `chevron-right` with `aria-expanded=false` when collapsed, as in VS Code trees.
- **The toolbar toggle**, `CollapseAllToggle`, sits in the Graph's header row beside Show done and Fit, and in a header
  row above the Dependencies canvas (which has no Fit or Show done). It reads **Collapse all** (`codicon-collapse-all`)
  while any epic the view draws is expanded, and **Expand all** (`codicon-expand-all`) once every one is collapsed; the
  rule is `collapseAllRule` in `src/views/epicCollapse.ts`. It writes the page's one `collapsedEpics` list, so both views
  stay in step and it survives a reload. Collapse all lists the epics drawn at that moment, so an epic that appears
  later is expanded.
- **Chain fold** ("N steps", `chainFold.ts`) is a different thing: it hides beads inside an expanded epic and opens with
  its own click, not with these controls.

The twistie and the toggle share one size (18px, the height of the title line, so a header row does not grow), hover
background and focus ring (`.epic-fold`, `.fold-toggle` in `depGraph.css`).

**Why the header row does not toggle on click.** VS Code trees toggle on a row click, but here the row already means
other things: right-click opens the epic's context menu, the Graph lane head is focusable and carries the drag handle for
reordering, and a collapsed box is a graph node. A row click that folded the epic would fire on the way to a drag or a
text selection and re-lay the whole canvas out. The twistie is the only click target that folds, so a fold is always
deliberate.

Each epic lane on the Graph canvas has the fold button the Dependencies view's beads level has
(`webview/dispatch/epicBox.tsx`'s `fold`, `aria-expanded`; rules and layout in `dependency-graph.md` 8.3). Collapsed, the
lane is one card-sized epic box with its title and open / done counts; the lines between it and other beads or collapsed
lanes are one counted line per pair (`src/views/epicCollapse.ts`); lines inside it are not drawn. The collapsed ids are the
page's `collapsedEpics`, shared with the Dependencies view and kept across a reload. Show Bead… on a bead in a collapsed
lane waits until the lane is expanded. The webview DOM check (`scripts/demo/webview-checks.ts`, `npm run
demo:webview-checks`) collapses and expands every epic in both views through the toolbar toggle and asserts the chevrons
(first control before the title, icon and `aria-expanded` per state), the toggle's label and icon, the boxes and the
counts. `npm run demo:capture-bw-wxtv` screenshots both views mixed, collapsed and expanded in Dark, Light and High
Contrast (`docs/demos/bw-wxtv/`).

### Context menus on beads

Right-clicking a bead in the Issues list, Inbox, the Dispatch panel (list, graph cards, Peek, planner)
or the bead panel's header opens VS Code's native menu in the rev-4 README's groups, plus `5_edit` added bw-yzwf.9
and `6_manage` added bw-eazq.3
(bw-vczt.7, `BEAD_MENU` in `src/views/beadContext.ts`; package.json follows its order, tested):

1. **State verbs**: the bead's state's verbs from `VERB_TABLE` (Start; Merge, Merge..., Open Diff, Send Back...; Hand Back
   to System; Relaunch; Input Needed...; Take Over; Connect...; Set Aside...), plus View output (in session, session lost,
   retrying) and **Start Epic** on an epic row, in any state (bw-acng: an epic row carries no dispatch
   state, so this item is gated on bead type -- `beadEpic` in the row's context -- rather than on `states` like the rest of
   the group). The state's primary verb, the inspector's first button, comes first.
2. **Peek** and **Open Bead**.
3. **Spotlight Epic** and **Spotlight State** (the card's legend group); both open the Dispatch graph.
4. **Copy Bead ID**, and **Copy Session ID** when the bead records a session (`beadSession` in its context).
5. **Edit Bead…** (bw-yzwf.9): the field-action hub (see "Read and reach", [bd-ui.md](bd-ui.md)), offered on every
   bead regardless of state.
6. **Close Issue…** and **Delete Bead…** (bw-eazq.3), offered on every bead regardless of state like Edit
   Bead…; **Undefer Issue**, only once deferred; **New Child Bead…**, only on an epic row (gated on
   `beadEpic`, the same bead-type gate as Start Epic, not on a state). The commands the All Issues tree's own
   row menu already ran (`issueCommands.ts`); the panel was the one surface missing them.

Edit Bead… is also reached on every Active Beads and All Issues bead row (`view/item/context`, see "Sidebar trees: the
graph's verbs" below; group rows carry no bead facts and get none) and as an `editor/title` button on the
bead panel's own tab. The bead panel's four long-text sections (Description, Acceptance criteria, Design, Notes)
carry their own, narrower right-click menu -- `webviewSection: 'beadField'` plus the section's `field`, offering
only that field's own `Edit <field>…` (`fieldContextAttr` in `beadContext.ts`) -- not part of `BEAD_MENU`, which is
keyed on `webviewSection: 'bead'` instead.

**Not a native menu (bw-vczt.9).** Despite being called the "native" context menu above, this renders as a themed `.monaco-menu`/`[role="menu"]` DOM overlay in the outer workbench document (not inside the webview iframe, and not an Electron `Menu.popup()`) -- confirmed by an extest probe that right-clicks a card, switches back out of the graph's iframe, and finds the overlay there. The actual obstacle to screenshotting it was never the menu's nature: the plain extension-host mocha suite simply has no way to simulate a right click at all.

Right-clicking a graph card also selects it. Not yet offered: Plan (bw-uhtd). Open handoff and Open
terminal were dropped, not deferred -- see the amended
[verb contract](../decisions/archive/product.md#dispatch-graph-v4-design-handoff-rev-4-is-the-input-and-its-open-questions-are-settled-2026-10-07-bw-vczt1)
(2026-10-12). The items are scoped by the `webviewId` context key (the bare view type or view id of the
webview that was right-clicked) together with the row's `webviewSection` and `beadState`. Mechanism, state table and refusals: [decision](../decisions/archive/product.md#right-click-menus-on-beads-in-webviews-native-webviewcontext-no-messages-2026-10-06-bw-jxcp).
New bead elements in the not-yet-built views adopt the same attribute (`beadContext.ts`).

**Why this took two misdiagnoses to land (bw-jxcp).** The menus first simply never showed: a `when` clause of `webview =~ /^beadweaver\./` matched nothing, because for a `WebviewPanel` VS Code actually sets a context key of `mainThreadWebview-<viewType>`, not the bare view type (bw-vpwn's fix). That fix still matched nothing -- there is no `webview` context key for these menus at all; the real key is `webviewId`, found only by reading VS Code's own bundle (`workbench.desktop.main.js`) (bw-wnss's correction). An undocumented platform quirk, costly to rediscover -- see [decision](../decisions/archive/product.md#right-click-menus-on-beads-in-webviews-native-webviewcontext-no-messages-2026-10-06-bw-jxcp) for both corrections in full.

**One catalogue, both surfaces (bw-eazq.1).** `ACTION_CATALOGUE` in `src/views/actionCatalogue.ts` lists every
bead (and epic-row) action once -- its command, whether it takes the bead id, and which of `sidebar`/`panel`
reach it today -- and replaces the Dispatch panel's former local `COMMAND` table: the inspector's buttons now
look up their command there, by the same `kind` `VERB_TABLE` uses. `PARITY_ALLOW_LIST` names the entries missing
a surface, each with a reason: a "gap: `<bead id>`" for one a later bead closes (bw-eazq's own gap list), or a
different reason for one that stays one-surface on purpose (Peek and Spotlight are graph-canvas features; Set
Epic Priority already has a panel equivalent through a different mechanism).
`actionCatalogue.test.ts` reads package.json's `webview/context` and `view/item/context` menus and fails,
naming the command, when one is reachable from only one surface and not on the allow-list (bw-eazq, "Two
complete surfaces"). An allow-list reason other than a "gap:" names no bead (tested, bw-cmmw): the four
"panel-only today (bw-eptd.5 / bw-eptd.2)" reasons outlived the beads they cited.

**Sidebar trees: the graph's verbs (bw-cmmw).** Right-clicking a bead in Active Beads or All Issues offers exactly
what right-clicking the same bead in the graph offers (`BEAD_MENU`, `menuFor`), less the three graph-canvas verbs
(Peek, Spotlight epic, Spotlight state), in the same groups and order. A tree item can tell a menu nothing but its
`viewItem`, so the tree appends the facts the webview passes as `BeadContext` keys to each bead row's own kind
(`session.yours`, `needsyou.failed.shown`, `queue.bead`, `epic`, ...) as tokens --
`;state=<s>;session=0|1;terminal=;manual=;epic=;held=;ended=;stalled=;asking=;conflict=;unverified=;`
(`treeMenuSuffix`, applied by `rowContextValue` in `dispatchTrees.ts`) -- and each shared verb has one
`view/item/context` entry whose `when` is `treeMenuWhen` of its `BEAD_MENU` item, verbatim (tested). A row kind can
therefore never widen or narrow a verb: a failed bead offers the same verbs as a Needs you row, an All Issues row or a
graph card. What stays keyed on the row kind (`^kind;`): the inline icons (Verify now's among them, on an ended Needs you row; its
right-click entry is a shared verb on every open bead since bw-eptd.11) and the guard-friction row's two verbs (not a bead; its row
carries no facts, so no bead verb matches it). Set Epic Priority stays a sidebar-only inline icon on an
epic row (Focus Epic's was removed, bw-dmsk). `actionCatalogue.test.ts`'s parity suite evaluates every entry for both trees, every state (closed
included) and every combination of the ten flags against `menuForFacts`, and checks that the rows both trees build
carry their own bead's facts.

*Why tokens on `viewItem`, not per-kind regexes.* Before, each tree entry listed the row kinds it applied to, so a
verb reached a row only if someone remembered that row kind -- Hold and Show session never did, and All Issues rows
(kinds `bead`/`queue.bead`/`bead.deferred`) could not tell a failed bead from a ready one at all. Carrying the same
facts as the graph makes parity structural instead of a list to keep in step. *Why the graph gained two verbs.* The
sidebar alone offered Set aside on a dead retrying bead and Connect on a live stalled one; parity could have dropped
them from the sidebar instead, but the human chose to keep them (2026-10-22): the webview now passes `beadEnded`
(VERB_TABLE's existing `endedStates`, which the inspector already honoured) and `beadStalled` (`stalledLive`: stalled
and not ended -- an ended one has no live session to connect to, bw-zsxw; VERB_TABLE's `stalledStates`), and graph
cards and Peek pass `beadHeld`, which they had left out. The ask, label-conflict and merged-unverified verbs need the
tree to know the live ask set, so All Issues takes the same ask source as Active Beads; Answer/Deny Session's Ask and
View Session/Verify Log resolve the bead's own ask or log by id when the clicked element (a graph bead, a plain row)
carries only the id.

Epics are beads too: every epic row shows its id (`bw-xxxx Title` in the Epics tree; the id beside the title in the
Dispatch panel's epic list and graph capstone), and those rows carry the same menu, now including
**Start Epic** on the epic list and graph lane header rows and the bead panel header for an epic (bw-acng;
not on graph cards, ledger rows or a task/bug bead panel, which never carry `beadEpic`). An All Issues epic row is a
graph epic to its menu (`state=` empty, `epic=1`): Start Epic, New Child Bead, Open, Copy, Edit, Close, Delete. Epic
bands, the "No epic" node, status groups and dependency groups are not beads and carry no facts, so they get no bead
verb. The right-click menu also repeats the row's inline actions (inline icons alone never appear in it).

**Why one screen at two points (bw-jmqz.5).** *Merge…*'s review and a Failed bead's menu verbs
(*Retry*, *Send back…*, *Take over*, *Set aside…*) show the same facts -- customer value, demo media, checks, the
bill, every criterion's evidence -- but a user reads them at two different moments of the same question, "is this
bead's work actually done." One component (`decisionHtml.ts`/`decisionPanel.ts`) that renders both states, rather
than a Ready-to-merge-only review panel plus a separate Failed-only verb set reading the same bead fields twice,
keeps that question's evidence in one place as the states it covers grow (bw-jmqz.6's mid-work Scope ask opens the
same screen). The two states still diverge on what can be *done* about the evidence -- only Ready to merge offers
*Merge*, *Reject with reason…* and *Accept and defer*; only Failed offers the retry-or-escalate verbs -- so the
actions section, not the evidence sections, is what tells them apart.

**Why a refresh keeps your place (bw-mysd.1).** The screen used to replace its whole page on every change event, and
change events fire on every store refresh, including an agent's transcript writes: each redraw, with a real `bd show`,
wiped the merge note, reason, rating, ticked boxes, an open Technical detail and the scroll, and a refused
Merge's own re-render did the same. The rule: *a background re-render never costs the user anything.*
`DecisionPanel.render({background: true})` (1) reads through the snapshot backend (`deps.snapshot`), not `bd show`;
(2) draws nothing when the page equals the one shown (`renderDecisionPanel` without nonce, as `BeadPanel.contentOf`,
bw-zuwr); (3) over a page that has reported input (`pageState.ts` `hasInput`) keeps it and posts `changed`, which
reveals a "changed -- Reload" banner (BeadPanel's `updated`, bw-eepf). A button's result and Reload read fresh and
always redraw (except a Merge or Accept and defer the user cancelled, which is drawn as a background change: nothing
happened, and a redraw would stop the recording the user went back to, bw-czcn.9), and `pageState.ts`'s page script restores note, reason, rating, checkboxes, open details and scroll
from `vscode.getState()`, falling back to the state the panel embeds from the page's last `pageState` post. Why both:
`setState` is the webview's own and survives anything the host does; the embedded copy exists because the host cannot
drive the page, so it is what the extension-host test can see. `pageState.ts` is page-agnostic so the other panels
reuse it.

**Evidence paths open the file (bw-tqme).** In the criteria table's evidence and `[review]` notes (and the Demo
section's review pointers), a repo-relative path token -- optionally `path:line` -- renders as a link
(`decisionHtml.ts`'s `linkPaths`), but only when `DecisionPanel` vouches that it names a regular file inside the
*evidence root*: the bead's worktree (`git_worktree_path`) until `merged_commit` is stamped, the repo root
(`beadsFolder()`) after. Clicking posts `{type: 'openFile', path, line?}`; `handleMessage` re-resolves it against
the same root (`resolveEvidenceFile`) rather than trusting the page, refuses an absolute path, a `..` escape or a
missing file with a `Not opened: ...` report, and otherwise opens it with `vscode.open` (an image opens in the image
preview; a line selects that line). Why the worktree first: before the merge the evidence exists only on the bead
branch, and a reviewer looking in the main checkout concludes it was never made (2026-10-19). Evidence is
agent-written, so everything else in it stays escaped text.

**Every entry point, and only two (bw-btfj).** `DecisionPanel.show` is reached exactly two ways, both through
`CommandDeps.openDecision` (`dispatchCommands.ts`, wired in `extension.ts`), never by constructing it directly:

- ***Merge…*** (`beadweaver.mergeReviewBead`, `VERB_TABLE`'s `mergeReview` verb, `states: ['awaiting-merge']`) --
  offered everywhere a Ready-to-merge bead's menu is drawn (webview cards, the Needs You and Sessions trees, the
  Dispatch inspector's primary button). It now opens the decision screen directly; the bead-panel-plus-modal combo
  it used to open (`mergeAfterReview` in the now-deleted `mergeReview.ts`) is gone, so there is no second review
  surface competing with the bead panel's own editable form (bw-yzwf.11) for this moment. Clicking Merge here
  queues directly, with no second modal confirm (bw-nqer): the screen itself, read before the click, is the
  deliberate review step, so a confirm on top of it was redundant. `DecisionPanel.handleMessage` disposes the
  panel on a successful Merge, Reject, Accept and defer, Retry or Send back -- it no longer lingers showing
  "not awaiting a decision" once the bead's `dispatch-needs-merge`/`dispatch-failed` label is gone. A failed
  attempt (e.g. `queued: false`) leaves it open with the `Not merged: ...` message so the user can retry or
  choose another verb. Take over and Set aside are unchanged -- still just a re-render.
- ***View Decision…*** (`beadweaver.viewDecisionBead`, the `viewDecision` verb, `states: ['failed']`) -- the
  Failed/Stuck counterpart, added by this bead because none of *Retry*, *Send back…*, *Take over* or *Set aside…*
  ever opened the screen that already rendered them (`decisionPanel.test.ts`'s Failed-state assertions passed
  against a panel no production code constructed). It sits first among `failed`'s verbs (right after the
  bespoke *Open handoff*), on the Needs You row's inline icon and context menu, and on the webview card menu,
  the same reach `mergeReviewBead` gets for `awaiting-merge`.

**The decision leads the Stuck screen (bw-beyk) *(built)*.** A bead waiting on you for a failure (`isFailureWait`)
shows its decision first, above the evidence: `decisionOf` (verify.ts) -- the handoff's own `decision`, or the
system-written one for a verify failure -- rendered by `decisionHtml.ts`'s `decisionSection`: the `ask` in title type
(`--fs-title`, larger than the body), one button per option carrying its consequence, the word *Recommended* on the
recommended option with its `why` beneath, `if_unanswered` when given, *Discuss…* (unless an option already is
Discuss), and the technical `detail` inside a collapsed `<details>`. Show Session stays the screen's one primary button.

- **An option click** posts the option's index; `DecisionPanel` maps it to the label of the decision it rendered and
  calls `DispatchActions.pickDecision`, which re-reads the decision (a label it does not offer is refused, nothing
  sent), then runs Show Session with the line `The user's choice: <label>. The agent says in one line what it will do,
  then waits for the user's reply before acting.` as its prompt -- bw-eptd.11's delivery (`Launcher.showSession(id, {prompt})`): typed into a
  live session, or the first prompt of a resumed one, made shell-inert either way. An option labelled Discuss is Discuss.
- ***Discuss…*** sends `DECISION_DISCUSS_PROMPT` the same way: restate the decision in at most 5 lines -- the ask,
  each option and what it leads to, the recommendation -- then wait.
- **Why wait-for-my-reply, never "Continue in this worktree".** A click is cheap and a session acting on a mis-click
  is not: the session answers in the terminal Show Session just brought forward, and the user's reply there is what
  lets it act. No new terminal and no cap logic: Show Session is the one way in (bw-eptd.2 D2 reversed bw-bmtp D2).
- **Events:** `decision-pick {option, recommended}`, `decision-discuss` once the line reached the session, and
  `decision-detail` when the detail is opened ([conventions.md "Event log"](conventions.md#event-log-bw-vayz1)).
- **The system-written options match what a click does.** A verify failure's decision offers *Fix it in this
  session*, *Explain the failure first* and Discuss (`VERIFY_FAILURE_OPTIONS`); Fix it is recommended only while
  the one automatic retry is unspent. The Retry / Send back / Take over options it used to offer named verbs
  bw-eptd.6/.7 removed, so a click on one would only have typed a dead verb's name into the session.

**Plain *Merge* stays, and skips the screen on purpose.** `beadweaver.mergeBead` (`VERB_TABLE`'s `merge` verb)
queues a Ready-to-merge bead directly, with no decision screen -- the fast path for a bead with nothing to
review a second time. *Merge…* is the deliberately slower path: open every
section of evidence first, then decide. Both still queue through `DispatchActions.merge`/the merge queue exactly
once; neither bypasses it. The bead panel itself (`beadweaver.openBead`) is not a third entry point -- it stays
the editable record (status, labels, notes, fields), not a decision surface, for both a dispatched bead and one
a manual `/bead` session carried to Ready to merge via Submit: `DecisionPanel`'s own fresh read
(`IssueBackend.show`) and its `git_worktree_path`-keyed demo media (`demoMediaFor`) do not distinguish the two.

### Review by recording (bw-czcn.5)

*(Built. `npm run demo:record` writes both recordings.)*
A bead with a recording ([conventions "A bead's recording"](conventions.md#handoff-metadata)) opens **For review**
with a player (`recordingReviewHtml.ts`):

- Both recordings, driven from the after one, so they play in step. An after-only recording shows one and says there is
  no before. A chapter the before recording does not show says so over that pane.
- **Arrangement.** Side by side when both fit at the recorded size, otherwise before above after. On the page neither is
  ever drawn larger than recorded. A line above states the scale and the arrangement.
- **Compare** (bw-czcn.6): *Both at once* (the default), *Switch between them*, or *Play before, then after*. **Before**
  and **After** show one in place of the other (choosing either moves to *Switch*) and keep the moment. The sequence
  plays each criterion's clip from before and then the same clip from after, going on to the last one; a clip the before
  recording does not show plays from after only. Why both recordings always play in step, even the hidden one: switching
  then only hides a pane, so the moment cannot drift. An after-only recording has these controls disabled.
- **Fill the editor** shows only the toolbar, the recording, the timeline and the criterion being watched, and may draw
  the recording at up to twice its recorded size.
- **Keys**, listed under the timeline: Space play or pause, B switch at the same moment, left and right arrow to the
  previous or next criterion (left goes to the start of this one first), F fill the editor, Escape back to the page.
  They do nothing while the focus is in a field (input, select, textarea) or with Ctrl, Alt or Meta; Space on a button,
  link or section heading outside the review keeps its usual meaning, so keyboard use of the page is not taken over.
- A timeline with one chapter per recorded criterion, then those criteria in criterion order: each its usual card, a
  play button that takes both recordings to its clip, and the review note as **Look for**. The one being played is
  highlighted. Criteria with no clip follow under *Not in the recording*, as they are listed without a recording.
- **Width.** The review may grow to hold two recordings side by side; the rows under it stay 900px. The decision card
  stays beside it only where that costs the recording no size, and otherwise goes above it.
- The recording files are not listed again under Demo or on a card. A bead with no recording, or one the reader
  rejects, shows the page without a player.

`npm run demo:decision-recording` checks it in a real window at 1600 and 2600 wide; `recordingKeys.test.ts` checks the
keys and the sequence by running the page script.

### Looks right and Not right (bw-rabb)

Every `[review]` criterion and every recorded one has the two buttons, in the recorded list and in the criteria list. What
they record, and what Merge does about the rest, is in [conventions "Decision screen"](conventions.md#decision-screen-bw-jmqz5)
and ["Merge verbs"](conventions.md#merge-verbs-bw-rdcs10).

- **Why.** The old "unsatisfied" checkbox read an unticked box as approval, so pressing Merge without looking approved
  everything. Now approval is a press on **Looks right**, and a Not right keeps where in the recording the user saw it.
- **Where the marks live.** Each mark is a hidden checkbox and each moment and note a field, so the page's redraw
  restore keeps them without a second mechanism. The checkboxes are named by the branch tip, which is what drops a mark
  made on an earlier commit.
- Space on either button presses it rather than playing the recording.

### Unwatched recordings (bw-czcn.7)

Each recorded criterion shows **before seen** and **after seen** (`recordingWatch.ts`); a criterion the before recording
does not show needs only *after seen*. A mark is set when the criterion's clip has played to its end in that recording,
on screen and without a jump from its start: seeking near the end, a hidden pane (Switch, or the other half of the
sequence) and a hidden page count for nothing. What was watched is kept in VS Code workspace state for the bead and its
branch tip, so a new commit on the branch clears it. It is not a bead field: it is one user's viewing on one machine.

`beadweaver.review.unwatchedRecording` says what Merge does while a recorded criterion is unwatched
([why Ask is the default](../decisions.md#unwatched-recordings-merge-asks-by-default-and-waits-only-when-the-user-sets-it-2026-12-31-bw-czcn)):

| Value | Decision page | Merge, Merge with override, Accept and defer |
|---|---|---|
| `off` | A line under the buttons counts the unwatched | Nothing else happens |
| `ask` (default) | The same line, saying Merge will ask | Asks: **Merge anyway** or Cancel. Merge anyway writes `merge_unwatched {criteria, by, at}` on the bead |
| `wait` | Merge and Accept and defer are disabled and say why | Refused |

Reject is never held. Under `ask` and `wait` the sidebar's **Merge** on a bead with unwatched recorded criteria opens
the decision page instead. One exception, the user's (2026-12-31): under `ask`, a bead that is not ready to merge (failed
checks, or a failed landing) stays in the sidebar, which asks **Merge anyway** or Cancel after any override prompts,
because that bead's page has no Merge button and opening it would hold the bead as `wait` does. The action layer holds the line (`DispatchActions`), so the page's disabled button is not the
only thing that does. The page marks and counts in place and the host does not redraw for it, which would stop the
recording being played.

### Pending actions (bw-xuhh, generalized to every state-changing verb by bw-tjvp)

**Why.** A sling often shows nothing in the pane for several seconds: the launcher re-reads `bd ready`/`bd
list`, creates the bead's worktree, repairs its dependencies if `node_modules` drifted, and writes roughly six
bd fields in turn, each a process spawn, before the host's own refresh repaints anything. A user who reads that
silence as "my click missed" slings again -- the second request queues behind the first, is then refused
because the bead is already running, and surfaces as a warning toast right after what was in fact a success.
Response-time thresholds (Nielsen's 0.1 s / 1 s / 10 s, Doherty's ~400 ms) say the fix is layered, not a single
spinner: acknowledge within one frame, make the repeat harmless rather than only discouraged, and only then
worry about the several-second wait itself. bw-xuhh built this for sling, in the webviews only; the same gap
exists for Merge, Verify now and Retry, and for the Active Beads/All Issues trees, which had no pending state
at all -- a row acted on there simply sat still, indistinguishable from one nothing had happened to, until the
next refresh moved it (or didn't). bw-tjvp generalizes the mechanism past sling and past the webviews.

**Six more verbs (bw-gyke.10).** Close ("Closing…"), Set aside ("Setting aside…"), Release hold ("Releasing…"),
Relaunch ("Relaunching…"), Retry cleanup ("Retrying cleanup…") and Delete origin branch anyway ("Deleting
branch…") each mark their bead pending at the confirming step, never while a prompt or form is open: Close and
Set aside start the mark through an `onConfirmed` hook the action calls after the user's last answer, so backing
out changes nothing. Release hold is pending until the bead stops carrying the hold (`observedState` answers `held`
for that kind), Close until the bead is no longer listed as open. `src/views/pendingCommands.ts` maps command to
kind; the build check in `pendingVerbs.test.ts` fails, naming the command, for a cataloged writing command that is
neither mapped nor on the shrink-only `NO_PENDING_YET` list.

**The source of truth (the constraint).** The bd/git store stays the only truth. A pending mark is an
*overlay*, never written to the store:

- one host-side registry keyed by bead id (`PendingActions`, `src/dispatch/pendingActions.ts`): `{action,
  startedAt, phase?}`, generalizing bw-xuhh's sling-only `Set` in `registerDispatchCommands`
  (`src/views/dispatchCommands.ts`) -- fed by every command that changes a bead's state (Start, Merge, Verify
  now, Retry) and read by every view (the native trees and the webviews);
- a pending bead moves to Working on every surface at once, worded for what is being done ("Starting…"), and the
  counts follow ([decision](../decisions.md#a-bead-shows-whose-hands-it-is-in-the-instant-that-changes-2026-11-27-bw-gyke)).
  The request is a fact Beadweaver holds before the bead store does, so this is accurate, not optimistic; it
  replaces the earlier rule that a pending row stayed in its last observed group, which left the group and the
  counts saying the bead still needed the user after the user had acted. Built for Start (bw-gyke.1):
  `DispatchStore.attachPending` derives the one model every view reads as if the bead were already running
  (`in-session`, using a slot, flagged `starting`), so the sidebar tree, the strip, the status bar and the Dispatch
  panel agree on group and counts by construction; the registry supplies only the word. Merge (bw-gyke.8) is the
  same overlay: a pending Merge, from the command or the decision screen's Merge button (the mark is made when
  Merge is chosen, never when the screen opens), derives a Ready-to-merge bead as `dispatch-merging`, so it leaves
  Needs you for Working, worded Merging, and every count follows. Verify now (bw-gyke.9) does the same whatever
  state the bead started in: the model swaps the bead's dispatch label for `dispatch-verifying`, and
  `PendingActions.resolveAgainst` leaves a Verify now this window is running alone, because the verb is offered on
  every bead and so no list of start states can say when it is done: only the run's result (`finish`) or failure
  (`fail`, whose reason stays on the row) ends it. `DispatchStore.verifyFactsOf` gives `verifyNowDecision` the bead
  as it was before the overlay. Retry moves the same way as a later child of bw-gyke lands it;
- a failed action is a new event, not a rollback (bw-gyke.4): the bead goes under Needs you with "<Verb> failed:
  <reason>" on every surface and stays there across refreshes until a new attempt (which clears it) or
  `PendingActions.dismiss`, or until the bead store itself moves the bead on. A bead with no dispatch label (a
  failed Start, or Verify now on a Ready bead) is shown as waiting on the user (`DispatchStore.withPendingStarts`);
  one already in its own Needs-you group (Ready to merge, Session lost) keeps its state and carries the reason
  (`DispatchItem.actionFailed`, `why`; `BeadRow.failure`; the decision screen's banner). No dismiss verb is in the
  UI yet;
- the mark clears only when a refresh shows the bead's state has actually left the states the action started
  it from, read from what the bead store itself shows (`DispatchStore.observedState`, not the overlay) (`PENDING_FROM_STATES`: sling leaves `ready` or `waiting` (bw-vddu), merge leaves `awaiting-merge`, verify leaves
  `session-lost`/`retrying`, retry leaves `failed`), or the action reports failure (shown in place) -- never on
  a timer. The action always reports done in a `finally`;
- a repeat of the same action on a bead already pending is dropped at the registry (one enforcement point, as
  bw-xuhh's host guard already was for sling).

**The layers**, for every entry point (a card's Start, S on a hovered/focused card, the sidebar strip's Start
#1, Planner's Start N, Start Epic's Confirm, a tree row's or card's Merge/Merge…/Verify now, and Retry on the
decision screen's Failed/Stuck view):

1. **Instant feedback, wherever the row is drawn.** A webview marks the bead "pending" in its own state
   (`src/views/pendingSling.ts`) the moment the click, key or Confirm fires, before any host round trip -- the
   control used and the bead's own card/row both switch to a "Starting…" state, per the project's colour rule
   (bd memory `colour-never-the-only-signal`): a word ("Starting…", later a phase name) and a non-colour shape,
   never colour alone. A native tree row has no page-local state to flip early, so it instead reads the shared
   `PendingActions` registry directly: `registerDispatchCommands` and the decision screen
   (`src/views/decisionPanel.ts`, Merge's and Retry's own buttons) mark the bead pending *before* calling
   `DispatchActions`/the launcher, and the Active Beads and All Issues trees (`dispatchTreeModel.ts`'s
   `pendingOverride`, threaded through `allBeadNodes`/`activeBeadsNodes`/`epicBeadNodes`/`noEpicBeadNodes`, and
   `needsYouModel.ts`'s `childNode` for a Failed row's Retry) swap the row's state word for the action's own
   ("Merging…", "Verifying…", "Retrying…") and its icon for a spinning `sync`, redrawing the instant the
   registry's own change event fires -- the same frame the old code showed nothing in.
2. **A repeat is a no-op, twice over.** While pending, a webview's own guard drops a second click/press for the
   same id outright (`isPending` in `pendingSling.ts`) -- the control stays in the DOM and focusable
   (`aria-disabled`, never the native `disabled`, so keyboard focus is not lost), it just does nothing again.
   Defence in depth on the host: `PendingActions.start` is the one enforcement point every sling-, merge-,
   verify- or retry-shaped command goes through (`launchBead`, `slingNext`, `slingBatch`, `mergeBead`,
   `mergeReviewBead`'s Merge button, `verifyNowBead`, the decision screen's Retry button); a duplicate for an id
   already pending is dropped before it ever reaches `Launcher.launch`/`DispatchActions` a second time -- no
   second launch, no confusing "Not slung"/"Not merged" toast after a just-shown success. A webview's guard is
   the UX; the host's is the one every caller (not only a webview) goes through.
3. **Phase text past about a second.** `Launcher.launch` takes an optional `onProgress` callback
   (`src/dispatch/launcher.ts`) and reports its own phases as it reaches them -- "Checking the store", "Checking
   eligibility", "Creating worktree", "Repairing dependencies", "Starting session" -- plus "Waiting for `<id>`"
   up front when another launch is already running in the launcher's serialization queue. `DispatchActions.sling`
   adds "Waiting for your confirmation" while the once-per-installation dispatch-policy disclosure (bw-cgns) is
   up. The command layer relays every phase both to `PendingActions.setPhase` (for the trees) and to whichever
   webview cockpit surface is open via a small in-process broadcaster (`SlingProgressBroadcaster`,
   `src/dispatch/slingProgress.ts`) that the Dispatch panel, Planner and the sidebar strip each subscribe to
   once, turning it into a `slingProgress {id, phase}` postMessage -- the same one-shot-nudge shape as the
   existing `peek`/`reveal` messages, never part of the model. Merge and Verify now do not yet report a phase
   past their own start (the merge queue's own phase text is a separate, later surface: docs/design/progress.md);
   their pending word has no phase suffix until something feeds `setPhase` for them.
4. **Resolves without flicker.** The host always reports done in a `finally`, so a pending mark can never be
   orphaned. A *failure* clears the pending mark right away (`PendingActions.fail`) and shows the reason both
   inline -- a word and an icon, per the colour rule, never colour alone (a tree row appends `· <reason>` and
   switches to the `warning` icon; a webview shows it on the control itself) -- and as the existing warning
   toast. A *success* does **not** clear the mark on the command's own answer -- it waits for the next posted
   model to show the bead's own state has left the action's `PENDING_FROM_STATES` (`resolvePending` in
   `pendingSling.ts` for a webview; `PendingActions.resolveAgainst`, called from every `DispatchStore` refresh
   in `extension.ts`, for the trees), because the model's own refresh can lag a beat behind the command
   returning; clearing on the command's own answer would flip the row back to its old group for exactly that one
   frame. A bead the fresh model does not list at all is dropped the same way. Planner's Start N and Start Epic
   mark every id in the batch pending at once, show "Starting *k* of *N*" on the button (counting down as each
   id's own `slingDone`/model-resolve lands) and disable it for the duration; the VS Code commands run inside
   `vscode.window.withProgress` (Window location), so the same phase text also reaches the status bar when the
   pane itself is hidden.
   **A bound on a mark (bw-gyke.6).** A mark that never resolves would show "Starting…" forever (a Start sat
   open 2 hours in the latency log, bw-qwwa; a crash can leave a request with no result). Each kind has a limit
   measured from its *last report* -- its start or its latest `setPhase` -- in `PENDING_LIMIT_MS`
   (`pendingActions.ts`): sling 3 min, retry 3 min, merge 10 min, verify 15 min, sort 2 min (a list-wide sort has no bead, so it ends as its inline failure, not a Needs-you row). A timer in `extension.ts` calls
   `PendingActions.expire()` every 10 s; an expired mark is dropped and the bead is listed under Needs you
   ("Did not finish", `timedOutActionRows`, `needsyou.action-timeout`, no verbs) until a fresh attempt or the
   bead leaving the model clears it. *Why these numbers:* the latency log held no completed-duration distribution
   for these kinds (only the 2 h outlier), so they are not a measured p95; each sits well above the slowest honest
   run of its kind (worktree creation plus a dependency repair; a check run) so only a stopped action trips it.
   Revisit them when the log records completed durations.
5. **Announced for assistive tech.** Each webview surface keeps one `aria-live="polite"` region
   (`role="status"`) that says "Starting `<id>`[: phase]" as it starts, then "`<id>` started" / "`<id>` queued" /
   "`<id>` not slung: `<reason>`" once it ends (`announceSlingStart`/`announceSlingDone`, `pendingSling.ts`);
   pending cards/rows/buttons also carry `aria-busy`. The native trees rely on VS Code's own tree-item
   accessibility (the row's label/description change is what a screen reader re-announces); no bespoke
   `aria-live` region of their own.

**A pending action survives a window reload (bw-gyke.5).** The registry is in memory, so a reload during a Start
used to snap the bead back to Ready with nothing to say what had been asked. The bead journal
(`<beads dir>/bw-events/<id>.jsonl`, [data-placement.md](data-placement.md)) now holds it, never an extra write to
the bead (bw-kxaq: bead writes are for information valuable in the longer term):

- `PendingActions.start` appends a `request {action}` line the instant the user's confirmation registers the
  action; the action's own end appends a `result {action, ok, reason?}` line: `fail` writes `ok: false` with the
  reason (bounded like a `state` event's), and the model refresh that resolves a success (`resolveAgainst`) writes
  `ok: true`. Each line carries its time (`at`), so the journal reads asked, then done or failed with the reason.
  Both kinds are `journal` in `src/backend/dataPlacement.ts`; the write goes through `EventLog.record`, in the
  background, so the click waits for nothing.
- At activation (`extension.ts`), `openActionsInJournal` (`src/dispatch/pendingJournal.ts`) reads every bead's
  journal, and a journal whose newest `request`/`result` line is a request is a pending action:
  `PendingActions.restore` marks it pending again, without a second request line. The first model refresh then
  resolves it against the bead's own state like any other (so a Start that did land clears at once).
- A restored action whose bead never leaves its "from" state stays pending: a request that never gets a result is
  bounded by bw-gyke.6, not here.

**Does a second window on the same repo notice? No (established bw-gyke.5; fixing it is not in that bead).** Two
reasons, both from the code. The workspace watcher (`BEADS_WATCH_GLOBS`, `src/dispatch/beadsWatch.ts:10`) is
`.beads/*` and `.beads/embeddeddolt/**`: `.beads/*` matches the `bw-events` directory being created, but not a
line appended to a file inside it, so a journal write raises no event in the other window. And the registry is read
from the journal only once, at activation: a window opened after the request restores it, a window already open
never re-reads, so it learns of the action only from the bead's own state change (the label the action's result
writes), as before this bead. Closing the gap needs a watcher on `.beads/bw-events/*.jsonl` and a re-read of the
changed bead's journal into the registry.

Pure logic lives in `src/dispatch/pendingActions.ts` (the shared host-side registry, used by commands,
`decisionPanel.ts` and both native trees), `src/views/pendingSling.ts` (a webview's own local pending-map
transitions) and `src/dispatch/slingProgress.ts` (the host-side webview broadcast), all tested directly rather
than through a page. A user-point-of-view walkthrough with screenshots of sling's own pending state (click →
instant "Starting…" → "Waiting for your confirmation" phase text → In session) is at
`docs/demos/bw-xuhh/walkthrough.md`; the Active Beads tree's own Merge is at `docs/demos/bw-tjvp/`.

### Page errors are reported, not silent (bw-eekz) *(built)*

The Dispatch page posts every error it hits to the host as `{type: 'webviewError', message, stack, view, centre,
source}` (`src/views/webviewErrors.ts`, imported by `webview/dispatch/index.tsx`):

- **render**: an error boundary around `<App/>` (`webview/dispatch/errorBoundary.tsx`) catches a render error and
  shows a "Something went wrong - Reload view" fallback with the message, instead of a half-drawn page. Reload view
  posts `reloadView`; the host re-sets the page's html and re-sends the model once it says `ready`.
- **error** / **rejection**: window `error` and `unhandledrejection` listeners (an error in a message handler or an
  event handler never reaches a boundary). Chromium's benign "ResizeObserver loop completed…" notice is skipped.
- **duplicate**: a MutationObserver on `#root` reports "page duplicated (N copies)" when it holds more than one
  `.dispatch`, once per new count.

The host (`DispatchPanel`) writes each to the Beadweaver output channel, shows one warning per panel session
pointing to Output, and counts them (`webviewErrors`, also on the extension API). The extension-host suite's root
`afterEach` (`src/test/suite/index.ts`) fails any test that leaves one recorded; `dispatchPage.test.ts` runs the
real built page in a real webview, switching every centre view while the store changes.

**Why:** on 2026-10-18 the Dispatch tab held the whole page 5-6 times, each copy an older ledger snapshot, and the
error behind it reached only a devtools console nobody had open, so the repro was lost without a stack. The root
cause is still unknown; this makes the next occurrence leave a stack in Output and fail a test.

### Why a verb showed the "which bead?" picker: `beadweaver.log.verbs` (bw-estf) *(built)*

A boolean setting, **off by default**, shown in Settings under Beadweaver. When on, each verb on a bead writes one
line to the Beadweaver output channel (`src/views/verbLog.ts`); the setting is read live (`onDidChangeConfiguration`),
so no reload. Off, nothing is formatted or written.

- **Which paths**: `pick` (every Start / Stop / Merge / ... verb), Show Bead…'s picker
  (`dispatchCommands.ts`), Act on Bead… (`beadVerbPicker.ts`), and at the webview boundary every verb message the
  Dispatch page posts (`DispatchPanel.handleMessage`), as received and before any check can drop it.
- **A `pick` line**: `[verb] <command> pick=<kind> arg=<shape> exit=<exit> resolved=<id|->`. `exit` is `given` (the arg
  carried an id), `stale` (the menu was drawn in another state, with the reason), `model-not-loaded`, `no-candidates`,
  `picker-shown` (the fall-through: the arg had no id), then `picker-chosen` or `picker-cancelled`.
- **A webview line**: `[verb] webview message <shape> id=<in-posted-model|NOT-in-posted-model|no-id-or-no-model>`:
  a payload that lost its id on the way reads `no-id-or-no-model`.
- **The shape is never text**: `typeof`, top-level key names, and only the values of `id`, `issue.id`, `beadState`,
  `type` and `kind`, and only when they look like an id or an enum word; any other string is logged as its length.
  A bead's title or description cannot reach the log.

**The action log (bw-bscm)** extends the same channel and setting to everything the user does in Beadweaver. To turn it
on: Settings, search `beadweaver.log.verbs`, tick it (no reload); lines appear in the Beadweaver output channel.

- **Every command**: each `beadweaver.*` command registers through `registerLoggedCommand` (`verbLog.ts`), whatever
  surface ran it (palette, tree click, menu, webview button). It writes `[verb] #<n> <command> start arg=<shape>` and, when
  it finishes, `[verb] #<n> <command> <ok|failed|threw> <ms>ms` (`failed` = it resolved `{ ok: false }`).
- **Tied to the pick lines**: while a command runs, the `pick` lines above carry the same `#<n>` (an `AsyncLocalStorage`
  invocation id), so a fall-through reads against the command that caused it.
- **Every webview message**: each panel's `onDidReceiveMessage` listener calls `logWebviewMessage`:
  `[verb] webview <panel> type=<type> bead=<id>` (`bead=` only when the message carries a `bw-` id). Panels:
  askForm, bead, closeout, decision, dispatch, dispatchStrip, gates, planner, planning, setup, slingPreview.
- **Never logged**: titles, descriptions, reasons, notes or any free text, file contents or paths. Argument shapes use
  `describeArg`; a message's `type` and id are written only when they look like an id or enum word. Nothing is sent off
  the machine. Off, nothing is formatted and no invocation id is taken.
- **Parity tests** (`verbLog.test.ts`) fail on a `vscode.commands.registerCommand` outside `verbLog.ts` or an
  `onDidReceiveMessage` in `src/views` whose file does not call `logWebviewMessage`.

**Why:** on 2026-11-07 verbs increasingly showed the picker instead of acting on the bead they were run on. Which
surface sends an arg with no id is not knowable from the code; this records it instead of guessing at a fix.

### Active Beads redraws after a rejected refresh (bw-unhg) *(built)*

`SelfHealingTreeProvider` (`src/views/treeSelfHeal.ts`) wraps the Active Beads provider. A change event that VS Code
does not follow with a request for the root rows while the view is visible is fired again after 1.5 s, up to 3 times;
the next real change starts over. A hidden view is left alone (VS Code refreshes it when shown).

**Why:** on 2026-11-19 the pane kept drawing bw-jewa as Session lost for 9 hours while the store said Ready to merge;
the Code log showed `No tree item with id '1/active.done' found` at the reload. A refresh VS Code rejects never reaches
the provider, so nothing on our side could see the pane was stale. Unverified: that the error was the cause; the fix
makes any lost refresh recover, whatever lost it.

### Tree row ids must not encode state (bw-xcza) *(built)*

An Active Beads bead row's `TreeItem.id` is `bead:<id>` (`dep:<id>` under a Waiting on / Unblocks header, an ask row's
own `treeId`), built by `activeBeadRowId` (`dispatchTreeModel.ts`); it never contains the row's `contextValue`, which
carries the state (`session.in-session`, `-terminal`, `yours-manual`...).

**Why:** a tree context menu hands the verb a handle that VS Code resolves back to the row *by id* at invoke time.
The old id was `contextValue:id`, so a state or terminal change while the menu was open re-ided the row, the handle
resolved to `undefined`, and `Show Session` and every other row verb fell through to the bead picker
(`arg=undefined exit=picker-shown`, observed 2026-11-07 with `beadweaver.log.verbs` on). The state is conveyed by
`contextValue`, which VS Code re-reads each render, so the id has no need for it. The Epics tree already used the bare
bead id (`dispatchTrees.ts` `getTreeItem`, `item.id = node.id`) and needed no change.

**Backstop:** a verb that still arrives with no arg acts on the Active Beads row focused in the last 15 seconds
(`RowFocus`, `rowFocus.ts`; `exit=focus-fallback` in the verb log) and otherwise shows the picker as before, so a
Command Palette call is unchanged. An open bead only; a focused id that has since left the model is ignored.

**Second backstop (bw-ysaa):** an inline action, or a right-click on an already selected row, fires no selection change,
so the 15 seconds expire unheard. `RowFocus.focused()` therefore falls back, with no time limit, to the row selected in a
visible Active Beads or All Issues tree (selection changes in both feed the window). Accepted trade-off, chosen by the
human: a Command Palette call with no arg acts on that selected row instead of showing the picker. Every store, pending
and ask change still refreshes the whole tree (`dispatchTrees.ts`), which is the suspected cause of the dropped handle;
that was not reproduced, since an extension-host test cannot open a context menu.

**Surface in the verb log (bw-ysaa):** every picker line ends `surface=...`, captured when the command starts
(`VerbSurface`, `verbSurface.ts`): `webview:dispatch` when the Dispatch webview's `execute` ran it, else
`tree-or-palette views=[<view>(visible,sel=<id>),...]`, so a recurrence names its source.

### Cockpit pages keep your place through a refresh (bw-mysd.2) *(built)*

- **Only a change is posted.** Each panel (Dispatch, Planner, Planning) and the sidebar strip pass what they would
  send through a `PostGate` (`src/views/postGate.ts`): a message whose JSON equals the last one posted is dropped, so
  a store change that altered nothing visible re-posts nothing.
- **A failed read keeps the view.** `DispatchStore` still unsets `model` while a read has failed (`store.ts`); the
  gate keeps the last good model and posts it with `stale: <why>`, never `{type: 'message'}` (which unmounts every
  component and loses zoom, expanded chains, level, Peek and scroll). The page shows a `.stale-banner` laid over the
  view (absolutely positioned, so it moves nothing). With no good model yet, the plain message is still sent.
  A page that says `ready` again (first load, Reload view) holds nothing, so the gate is reset and it is sent the model.
- **`probeView` (test seam).** `DispatchPanel.probeView()` posts `{type:'probeView', nonce}`; the page answers
  `{type:'viewProbe', ...}` (`webview/dispatch/probe.ts`) with the `.page-scroll` and `.tree-viewport` scroll offsets,
  graph zoom, focused element id / `data-id`, the centre of the visible area in unzoomed content units, and whether
  the view is stale. The extension-host suite cannot read a webview's DOM, so the graph views' place-keeping is
  measured through this (`dispatchPage.test.ts`, "Dispatch page: probeView").

**Why:** every `bd` event re-posted the model, and a failed read replaced the page with a message, so a refresh moved
the user's viewport, focus and half-typed input (epic bw-mysd).

## 6. Concerns

- **C1 — Built footprint enforcement must come out first.** Today the launcher refuses any bead
  without a footprint, and 0 of 62 beads have one, so nothing can be launched. Removing it is a
  code change: eligibility rule 3, verify's footprint-drift check and its write-back, the graph's
  conflict drawing, the bead panel's footprint section, and the `/bw-dispatch` prompt's
  "stay inside the footprint" line. Spec pages change in the same bead. Not yet filed.
- **C2 — The fixture and the handoff's counts belong to another repo.** "304 open work items,
  12 held" uses the *inferred* held rule on machineTranslate data. Under our rules the same file
  has 0 held, because it has no `dispatch-*` labels. **Proposal:** build a small synthetic
  fixture in our conventions (labels, a cross-epic block, a cycle, a leftover draft label, a
  lost session) for the unit tests. Optionally use the 908-bead file only as a performance and
  smoke fixture. Standing note: files from machineTranslate are not copied into this repo
  without the user's ask. Committing `data/beads.json` (machineTranslate titles and
  descriptions) is Q1.
- **C3 — Manual `/bead` work is invisible to the dispatcher.** *(Its collision half is moot
  now that footprints are shelved. What remains is showing these beads as in flight.)* A bead claimed by an ordinary
  `/bead` session is `in_progress` with `claude_session_id` but no `dispatch-*` label. It holds a
  worktree, yet eligibility does not treat its footprint as held. The handoff's *inferred* rule
  (worktree or `started_at`) would have caught it. Proposal: count `in_progress` beads that have
  a footprint as held, and show them as "in progress outside the dispatcher". This changes
  conventions.md, so it is Q6.
- **C4 — One model, many surfaces.** One pure model feeds the trees, status bar, badge,
  QuickPicks and two webviews. Those can only agree if they all read one derived snapshot. They
  must not each re-derive from `bd` (Part 2).
- **C5 — Batch sling is sequential.** "Start N" goes through the serialized launcher, one bead
  at a time, re-checking each. A later bead can be refused if an earlier one changed held state.
  The planner's suggestion is advice. The launcher stays the enforcement point, and refusals are
  reported per bead.
- **C6 — The handoff folder is untracked and duplicates v2.** Its
  `BeadWeaver Technical Design v2.md` differs from `docs/design/source/technical-design-v2.md`
  only in the verbatim header and three escaped brackets. Proposal: move the handoff to
  `docs/design/source/dispatch-views-handoff/`, kept verbatim like v2, and drop the duplicate v2
  copy and `support.js` / `Bead Cards.dc.html` if you don't want them versioned.
- **C7 — Metrics vs "no side database".** Some metrics can be derived from bead data:
  merged/day, parked time, and override rate, if each sling records its rank and score breakdown
  in metadata as v2 already asks. "Idle slots while eligible work waits" and "time to first
  sling" need sampling in the extension. That is a local log, not bead data (Q10).

## 7. Questions and answers

Answered by the user on 2026-10-05 unless marked open. These move to `docs/decisions/` when the
plan is approved and filed.

**Guiding principle (user, 2026-10-05): invent as little as possible.** Where Gas Town or Gas
City already has a concept, use theirs. Where neither has one, don't add one unless it is needed.

| # | question | answer |
|---|---|---|
| Q1 | Commit the handoff folder? | **Yes:** the README and the live prototype under `docs/design/source/`. machineTranslate's `data/beads.json` stays out of git |
| Q2 | Default rank mode | **Epic order first** (a recorded deviation from v2's "effective priority first"). With Q11, "epic order" is the epics' bd priority |
| Q3 | Outcomes / `tracks` | **Drop outcome support.** The capstone is the epic. `tracks` *is* a Gas Town concept, but it means **convoy membership**: a convoy `tracks` the beads it batches (`bd dep list <convoy> -t tracks`, gastown `internal/cmd/convoy.go`, `internal/convoy/operations.go`). It is not an epic-to-outcome link. So the dispatch views ignore `tracks` now. It returns as **convoys**, with the Gas Town/City backends (v2: "graph with … convoys") |
| Q4 | Gate labels | **Yes:** `dispatch.gateLabels`, default `needs-design`, `needs-decision` |
| Q5 | Footprints | **Shelved** entirely (`bw-mafk`). See §1 |
| Q6 | Beads claimed outside the dispatcher | **`/bead` applies a label, and the views also show unlabelled `in_progress` beads as *unmanaged*** (we can't prevent every path). See the note below |
| Q7 | Hand back (lite) | **Superseded (bw-rdcs.9):** Hand back to system (verify) and Set aside… (later / won't do); no return to the queue |
| Q8 | Relaunch | **A new session:** `claude "/bw-dispatch <id>"`, seeded by the bead's handoff and notes |
| Q9 | Retire the Queue / Graph tabs | **Yes**, each in the slice that replaces it |
| Q10 | Metrics | **Yes:** record each sling's rank and score breakdown on the bead now. Defer sampled metrics |
| Q11 | Where epic order lives | **bd priority on the epic**, nothing new. Gas City's dispatch order is `(priority, created_at, id)`, "priority-first, FIFO within a priority band", with no human ranking beyond bd priority (gascity `engdocs/architecture/dispatch.md`). Gas Town's `gt ready` sorts by priority (`internal/cmd/ready.go`). So epic rank = (epic priority, created_at, id). The picker shows **priority bands** (P0…P4), and "moving" an epic changes its priority. Consequence: two epics in the same band cannot be ordered by hand, only by age. No `epic_rank` metadata |
| Q12 | Owning epic | **A new "Dispatch cockpit" epic** that blocks `bw-rfyv`. `bw-1wr` is superseded or narrowed |
| Q13 | UI verb | **Revised (bw-syyh): "Start"** (was "Sling"); its shown-session sibling is "Start & show" (was "Start session"). Command ids `startNext`/`startBatch`/`startEpic` (were `sling*`); `launchBead` and `startSessionBead` unchanged. Code and metadata keep "sling" ([conventions.md](conventions.md#ui-verb-start-code-term-sling-bw-syyh)) |
| Q14 | Read path | **Revised (user, 2026-10-05):** the read path is undecided until spike `bw-gwze` (storage modes: embedded, local service, remote service) settles it, and `bw-kyww` is now blocked by `bw-gwze`. `SnapshotSource` (`bw-bhmc.1`) sits behind a read interface, starts with one spawned `bd list` per change, and does not depend on `bw-kyww`. Replacing the drop-events window with defer-not-drop (R2) moves to `bw-kyww` or its replacement, because it depends on whether reads touch the watched files |
| Q15 | Remove the built footprint enforcement (C1)? | **Yes**, as the first bead of the new epic. Disconnect the uses and keep `footprint.ts` and its tests, so reviving `bw-mafk` is cheap |
| Q16 | Does `/bead` label in every repository? | **A config setting, default on in every repository** (user, 2026-10-05). Proposed mechanism: a per-workspace `bd config` key that the claim hook reads. An absent key means on. No new file |
| Q17 | Keep effective priority (our invention, not Gas City's) | **Yes**, keep it. The v2 weighted score stays off until user value judgments exist (bw-1wr.13; v2's advisors were dropped 2026-10-26, [decision](../decisions.md#v2s-advisors-are-dropped-the-human-judges-value-per-epic-execution-order-work-runs-measurement-first-2026-10-31-bw-ccep)) |

**Note on Q6: `/bead` applying a label.** The existing state that fits is `dispatch-human`
(Human-owned: `in_progress`, "human finishes or hands back", uses no slot), so no new label is
needed. Three consequences need handling in the bead that does this:

1. **The merge gate would block `/bead`.** `scripts/dispatch/merge-gate.js` denies `bd close` (and, until
   bw-bzhd retired it, `bd-merge.js`) for any bead with a `dispatch-*` label unless verify passed ([conventions.md,
   merge mode](conventions.md#merge-mode)). A `/bead` session could then no longer close its own
   bead. Proposed fix: gate on **"was slung"** (the sling record from Q10 is present), not on
   "has a `dispatch-*` label". A bead taken over after a sling is still gated, as v2 intends. A
   bead started with `/bead` is not.
2. **`/bead` is global** (`~/.claude/commands/`, `bd-claim.js`). It also serves other
   repositories, and the global hooks were kept unchanged for Beadweaver so far
   ([conventions.md, hooks](conventions.md#hooks-and-the-existing-claim-conventions)). **Answered (Q16):**
   label everywhere by default, with a per-repository config setting to turn it off.
3. **Release must remove it.** `bd-session-release.js` must drop `dispatch-human`. Otherwise a
   released bead stays human-owned and is never eligible again.

**Applying the principle further (answered: Q17).** Gas City orders work by plain `(priority, created_at,
id)`. Our queue uses effective priority (inherited from what a bead blocks), and v2 adds a
weighted score. v2 calls the score a deliberate deviation. Effective priority is also our
invention. Keep both (they are pure display logic and already built), or fall back to Gas
City's order? *Rec:* keep effective priority. It is what makes a low-priority blocker of urgent
work rise. Keep the v2 score off until value judgments exist (human-set per epic since the advisors were dropped: bw-1wr.13, [decision](../decisions.md#v2s-advisors-are-dropped-the-human-judges-value-per-epic-execution-order-work-runs-measurement-first-2026-10-31-bw-ccep)), because with no judgments
it is noise.

---

# Part 2 — Technical design, layer 1 (breadth first)

Components, their responsibilities and the seams between them. Each box becomes its own
layer-2 design inside the bead that builds it.

## 8. Shape

```
 bd list --all (once/change)   VS Code terminals         workspace state / epic metadata
          │                          │                              │
   IssueBackend (built)       SessionRegistry (new)          Preferences (new)
          └────────────┬─────────────┘                              │
                SnapshotSource (new) ── one read per change ────────┤
                       │  Snapshot {issues, ready, sessions, now}   │
                       ▼                                            ▼
        deriveDispatch(snapshot, prefs) → DispatchModel   (pure; src/dispatch/model/)
                       │
                DispatchStore (new): model + shared UI state, onDidChange
   ┌──────────┬────────┼──────────┬──────────────┬────────────────┐
 Sidebar   Status bar  Commands   Dispatch strip   Dispatch panel
 trees     + badge     QuickPicks (WebviewView)    (WebviewPanel)
   └──────────┴────────┴────┬─────┴──────────────┴────────────────┘
                            ▼  intents (validated ids)
                DispatchActions (new) → Launcher, answerQuestion, backend writes (built)
```

## 9. Components

| component | responsibility | new / reuse | location (proposed) |
|---|---|---|---|
| **Graph metrics** | per-bead `unmet`, `wait`, `tier`, blocker count, unblock set (REACH), effective priority / via, plus what closing the bead would do: OPENS (direct waiters it alone unblocks) and ADVANCES (the rest of REACH whose wait drops but stays blocked). Cycle-safe | extracted from `buildQueue`; OPENS/ADVANCES new (bw-1wr.9) | `src/dispatch/model/graph.ts` |
| **deriveDispatch** | work items, epic resolution, lifecycle × session state (§4.1), gates (wraps `checkEligibility` + gate labels + bd-ready check), score breakdown, rank (both modes), ledger counts, needs-you list, suggested batch, provenance flags | new, pure | `src/dispatch/model/dispatch.ts` |
| **SessionRegistry** | `bead ‹id›` terminals: open, focus, list live ids, re-associate by name on activation, emit change and session-ended | extracted from `VsCodeTerminals` in `extension.ts` | `src/dispatch/sessions.ts` |
| **SnapshotSource** | on watcher / registry / safety-poll change: one `list --all` + registry → one `Snapshot`. Single-flight with a trailing read, defer-not-drop, publish only on change (§13). Replaces the per-panel reads and the stall monitor's own `list` | new, takes over `IssuesTreeProvider`'s watcher | `src/dispatch/snapshot.ts` |
| **Preferences** | rank mode, weights, cap, gate labels, stale days. Settings only. Epic order is not stored here: it is the epics' bd priority (Q11) | new | `src/dispatch/preferences.ts` |
| **DispatchStore** | holds the latest model + shared UI state (`selectedBeadId`, `batch[]`; the epic focus it once held was removed in bw-dmsk). One event all surfaces subscribe to. Selection is shared across trees, webviews and QuickPicks | new | `src/dispatch/store.ts` |
| **DispatchActions** | sling(ids[]) via `Launcher` (per-bead result), attach (`takeOver`), relaunch, hand back, answer (`answerQuestion`), reorder epic. The only writer | new, over built pieces | `src/dispatch/actions.ts` |
| **Sidebar trees** | Needs you, Sessions, Queue, Epics. TreeItem label + description + codicon, `ThemeColor` for state icons, inline actions, `getParent` so Show Bead… can `reveal` | new | `src/views/dispatchTrees.ts` |
| **Status bar + badge** | One item, off by default ([status-bar.md](status-bar.md), bw-gtxu): `$(bell) n need the user` as its dispatch segment, never a warning background. Badge = needs-you count; its tooltip also says when the window is projected to go unused while ready work waits | new | `src/views/dispatchStatus.ts` |
| **Commands** | the handoff's 14 commands. Every bead argument resolves through a ranked QuickPick | new + existing | `src/views/dispatchCommands.ts` |
| **Dispatch panel / strip** | webviews that render a *view model*. They never derive state and never call `bd` | new | `src/views/dispatchPanel.ts`, `webview/dispatch/` |

**Built (bw-bhmc.2):** *Graph metrics* (`computeGraph`, which `buildQueue` now reads) and
*deriveDispatch* (states, gates, epic resolution, rank in both modes, ledger, needs-you, suggested
batch, a 50 ms slow-derivation warning). Choices the design left open are in the
[decision](../decisions/archive/product.md#the-dispatch-model-derives-readiness-and-held-states-from-the-list-snapshot-2026-10-05-bw-bhmc2).
**Built (bw-bhmc.13):** the §4.3 readiness pin, `src/test/suite/dispatch/model/readiness.test.ts`,
checks the model's deps-ready set against `bd ready` output captured in `src/test/fixtures/bd-ready/`
(see its README).
**Built (bw-bhmc.4):** *DispatchStore*, *Preferences*, *DispatchActions*, the Queue and Sessions trees and
the commands (Start Next, Start Bead…, Attach, Relaunch, Hand Back, Show Bead…, Refresh), and
`Launcher.relaunch`; the Queue tab is retired ([architecture.md](architecture.md#queue-and-sessions-trees-bw-bhmc4-first-built-as-the-queue-tab-bw-1vx4),
[decision](../decisions/archive/product.md#queue-and-sessions-trees-relaunch-and-hand-back-semantics-2026-10-05-bw-bhmc4)).
**Built (bw-bhmc.6):** the Epics tree (priority bands, epics in epic order, each expanding to its open beads),
Set Epic Priority…, Focus Epic… (removed, bw-dmsk) and Toggle Ranking Mode
([decision](../decisions/archive/product.md#epics-tree-bands-the-description-symbols-focus-and-the-rank-toggle-2026-10-06-bw-bhmc6)).
**Built (bw-nzzt.3):** the Epics tree is retitled **All Issues** (its view id stays `beadweaver.epics`, so a
user's layout -- size, position, collapsed state -- survives the rename), and gains a "No epic" node, last among
the priority bands, holding every open non-epic bead with no parent epic (`noEpicBeadNodes`,
[dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts); omitted when empty). The standalone Issues tree
(`beadweaver.issues`, `issuesTree.ts`) is removed: its title-bar verbs (Create, Open Issues List, Refresh) and
row verbs (Close, Undefer, New Child, Delete) move onto All Issues, keyed off the plain `bead`/`queue.bead`/
`bead.deferred`/`epic` `contextValue`s the Epics tree already used, rather than the old `issue.<status>(.epic)?`
scheme. `messageFor` (backend-error-to-user-message) moves to its own module,
[backendMessages.ts](../../src/views/backendMessages.ts), since every surface that showed it (not only the old
Issues tree) still needs it.
**Built (bw-nzzt.4):** All Issues filters. Three title-bar buttons -- **Filter by Status…** and **Filter by Type…**
(multi-select pickers) and **Filter by Text…** (an input box: case-insensitive, on id or title) -- and a **Clear
Filters** button shown only while a filter is active (context key `beadweaver.allIssues.filtered`). The active
filters read as text in the view's description (`Status: Open, Closed · Type: bug · "login"`), and the filter is
stored per workspace in `workspaceState` (`beadweaver.allIssues.filter`), so it survives a reload. The filter is a
pure function, `matchesIssueFilter` in [dispatchTreeModel.ts](../../src/views/dispatchTreeModel.ts), applied by
`epicBands`, `epicBeadNodes` and `noEpicBeadNodes`.
- **Status buckets** are Open, In progress, Blocked, Deferred and Closed, read off the dispatch state
  (`statusOfState`): `ready`/`gated` are Open, `waiting` is Blocked (waiting on an open blocker -- the model
  does not carry bd's own `blocked` status separately), every held state is In progress, and `cleanup-pending` is
  Closed. **Closed is off by default**, so the default filter is the tree as it was before filters existed.
- **Closed beads** come from `model.closedItems` (every closed work item, already derived for the graph's
  Show-done tiles), not `model.items`, which holds open beads only. A closed bead is listed after the open ones,
  under its epic while that epic is open, otherwise under No epic; its row reads "Closed" (`contextValue`
  `bead.closed`, so only Open, Copy Bead ID and Edit apply). A `cleanup-pending` bead is in both lists and is shown
  once, from `model.items`.
- **Epics** match on type and text only, since every epic the tree shows is open. Under a non-default filter an
  epic stays when it matches itself or still has a bead that passes; a band with no epic left goes. The default
  filter keeps every open epic, an empty one included. A filter that leaves nothing says "No issues match the filters."
**Built (bw-bhmc.5):** the Needs-you tree (`needsYouModel.ts`, `NeedsYouTreeProvider`), the badge on it, the status bar
item and notifications (`dispatchStatus.ts`), `Answer Question…` (an InputBox then; an editor tab since bw-wubr → `answerQuestion`) and
`beadweaver.notifications.notifyOn`. The tree shows exactly `model.needsYou` plus a no-criteria summary; *stalled*
and *merged, criteria not confirmed* stayed in the Inbox tab at first, which bw-aujf folded into the model (next
paragraph).
**Built (bw-qjxw.2):** the *Asking* group ([§4.11](#411-the-asking-group-bw-qjxw2)), `askPrompt.ts`, `Answer`/`Deny` on its entries, and pending asks in the badge and the status bar. `registerDispatchStatus` was imported but never called until this bead, so the status bar item, the badge and the `notifyOn` notifications bw-bhmc.5 describes became live here.
**Built (bw-aujf):** *stalled* (the StallMonitor's answer, carried on the snapshot as `stalledIds`) and
*merged, criteria not confirmed* (`META_MERGED_UNVERIFIED`) are now `NeedsYouKind`s like any other — in
`model.needsYou`, the tree, the badge and `notifyOn`'s enum (not its default, matching *stale* and *gate-label*).
The Inbox tab is retired: `beadweaver.openInbox`, `InboxPanel`, `inboxModel.ts` and `inboxHtml.ts` are gone: the
Needs-you tree's existing generic row actions (Open Bead, Hand Back, Copy Bead ID) cover both new kinds, and the
Dispatch panel's "Open diff" action now runs `beadweaver.diffBead` directly instead of opening the Inbox tab
([decision](../decisions/archive/product.md#fold-stalled-and-merged-unverified-into-needs-you-retire-the-inbox-tab-2026-10-06-bw-aujf)).
**Built (bw-rzuv.3):** two `NeedsYouKind`s from the reconciler and the label check. *Ended without a handoff* (`ended-no-handoff`):
a `dispatch-running` or `dispatch-retrying` bead the reconciler offers ([Reconcile](conventions.md#reconcile-lite-bw-rzuv1)),
shown in place of *Session lost* (and new for a dead retrying bead); `DispatchItem.endedNoHandoff`; verbs Verify now, Relaunch (running only), Show Session (Connect… until bw-eptd.7),
Set aside…, as `VERB_TABLE` rows (`endedStates`), so the inspector and the Needs You tree menus (`needsyou.ended-no-handoff`, `…-retrying`)
come from one table. Since bw-eptd.11 Verify now is a plain `states` row on every open state, so the webview context menu
and every sidebar row offer it too ([conventions](conventions.md), "Verify now on every open bead").
*Label conflict* (`label-conflict`): any bead with more than one `dispatch-*` label (`DispatchItem.labelConflict`), with Open Bead.
**Built (bw-bhmc.7):** the *Dispatch panel* shell, `beadweaver.openDispatch`: the dispatch bar, slot and
held strips, headline, gated breakdown, the epic picker, a state-grouped bead list and the bead column
(gate strip, reason, unblock-path groups, the action that names the fix, Open details; since bw-pqcq the
selected row's expansion in the list and a card popover on the graph, not a column), in Preact with
its own esbuild entry ([architecture.md](architecture.md#dispatch-panel-bw-bhmc7),
[decision](../decisions/archive/product.md#dispatch-panel-preact-one-posted-model-ids-checked-against-it-2026-10-05-bw-bhmc7)).
**Built (bw-vczt.4):** the rev-4 lane canvas and ledger row replace the tier graph, dispatch bar, slot strip and held strip below ([the graph canvas](#the-graph-canvas-rev-4-bw-vczt4)). **Built (bw-bhmc.8, superseded for the graph by bw-vczt.4):** the *bead graph* (skill tree) in the panel's centre column with the selected bead's unblock
path, the No-epic group by type and paged; the standalone Graph tab and `beadweaver.openGraph` are retired
([architecture.md](architecture.md#bead-graph-bw-bhmc8),
[decision](../decisions/archive/product.md#bead-graph-tiers-from-the-model-no-epic-paged-the-graph-tab-retired-2026-10-06-bw-bhmc8)).
**Removed (bw-fxgb):** the *epic map* (bw-bhmc.10), an "Epic map" tab of epic cards with an All / In flight / Has
eligible filter. The panel's tab bar is now Now | Dispatch; the epic column (and collapsible epics, bw-tujc) is the
epic overview. The host no longer builds `view.epicMap` or keeps an epic filter; a tab of `'map'` saved before the
change restores as the default tab (`restoreDispatchState`). The Focus mini-map's own Map / List toggle is a
different thing and unchanged
([decision](../decisions/archive/product.md#epic-map-cards-from-the-posted-model-click-focuses-the-epic-2026-10-06-bw-bhmc10), superseded).
The slot planner (bw-bhmc.9) is built, in its own editor-tab view since bw-ywxu (**Beadweaver: Open Slot Planner**, `beadweaver.openPlanner`; the Dispatch ledger's Start… opens it): slot, batch and held cards, the top-18 candidate table with
Add/Remove, "Finishing this batch frees N beads" and "Held beads that free the most work" under it (bw-1wr.10), and Start N sessions through `DispatchActions.slingBatch` with per-bead reporting.
**It explains itself in words (bw-zbuj):** one sentence under the heading says the job (choose which ready beads start in the free session slots, each in its own agent session);
the count names its unit ("3 of 5 session slots free"); while the batch is unedited a line says Beadweaver suggested it, the top N ready beads by rank, and the active rank mode
(`planner.rankMode`, epic-first or priority-first), and after an Add or Remove it says the user edited it, beside Reset to suggestion; the slot strip and the held strip have headings and every slot card a text
status (Running, In this batch, Free); the held strip says those beads are already dispatched and not in a running session; the table's columns are Rank, Priority, Bead, Epic, Frees (`Candidate.opens`) and In batch;
a full batch or zero free slots says so (and how to make room) in a line the disabled Add buttons reference with `aria-describedby`; an empty batch disables Start with a visible reason; with no ready beads the page says why and names a next action;
batch changes are announced through a polite live region. "Frees" is the only verb for a bead unblocking others; "opens" and "lands" no longer appear on the page
([architecture.md](architecture.md#dispatch-panel-bw-bhmc7),
[decision](../decisions/archive/product.md#slot-planner-in-its-own-webview-panel-reusing-the-dispatch-store-and-view-model-2026-10-09-bw-ywxu)).
**Built (bw-fuzw): Start Epic…** (`beadweaver.startEpic`, an inline action on an epic in the Epics view and in the
command palette, and (bw-acng) on the right-click menu of every epic row in the Dispatch panel -- epic list,
graph lane header -- and of the bead panel header when the bead is an epic) slings every open child of the epic that
is work (not an epic) and not already dispatched, from a fresh `bd list`, blockers first (`epicSlingIds`,
`src/dispatch/epicSling.ts`); a child whose blockers are open is queued behind them ([wait reason
`blocked`](conventions.md#wait-queue-bw-hjrn3)) and the wait queue starts it once they close, so the stack runs wave
by wave with no further sling. Each bead still stops at Ready to merge for the user's Merge, which is what closes it
and frees the next wave. It is Gas Town's convoy stage + launch with the Deacon's feed folded into the wait queue;
there is no auto-merge. The queued bead's reason reads "Queued: waiting for its blockers to close".
When a slot frees the wait queue prefers a queued bead that shares no frequently-conflicting file with running work
(`beadweaver.dispatch.preferNonOverlapping`, bw-yjdk.8); a bead passed over carries `dispatch_wait_reason`
`overlap:<file> with <id>`, shown as its queued reason, and goes next after being skipped 3 times
([rules](conventions.md#wait-queue-bw-hjrn3)).

**What a queued bead waits for (bw-yjdk.5).** `waitingFor(item)` (`src/dispatch/model/dispatch.ts`) turns
`dispatch_wait_reason` into a phrase: "a session slot (3 of 3 in use)" (count when the caller knows it), "bw-x to land",
"pool plan-jbnb-1, held by bw-y (Waiting on you)" (the holder's state as the user sees it: answering a waiting holder
frees the pool), "the usage window, resets 14:20". An Active Beads row's description *starts with* the phrase, then the
wait so far (`a session slot · 3m`). The graph card's word is unchanged (*not built* there).

**Built (bw-vddu): Start on a waiting bead.** Start (`beadweaver.launchBead`) is offered on a bead in state `waiting`
as well as `ready` -- the webview bead menu, the Active Beads and Epics tree menus, **S** on a card and the inspector
(`VERB_TABLE`, `ACTION_CATALOGUE`, both package.json `when` clauses) -- so one bead can be queued behind its blockers
without Start Epic. The launcher already queues it (wait reason `blocked`); the verb keeps its plain name, since the
bead moving to Queued is the feedback (human, 2026-10-23). The page's and the host's pending marks treat `waiting` as
a from-state too (`PENDING_FROM_STATES.sling`), so "Starting…" holds until the bead reads Queued. Not changed: the
ranked Start picker, Start Next and the slot planner stay ready-only (they choose what runs next); a bead `waiting`
only on its parent's blockers is still refused `not-ready` by the launcher (bw-ukrn).
*(Not built:* score breakdown and provenance flags, bw-1wr.14/.15 (after bw-1wr.13); the planner's file-overlap hint, footprints being shelved.)*

**Built (bw-jmqz.1): Start Epic…'s preview.** Clicking Start Epic… no longer slings at once: it opens a preview, in its
own editor tab (`src/views/slingPreview.ts` + `slingPreviewHtml.ts`, `./html.ts`'s plain webview helpers, not the
Dispatch webview), of exactly what the confirm would do -- the epic's customer value (`customerValueOf`, bw-ermd), its
children in start order by blocker tier (`epicSlingIds`/`openBlockers`, `epicSling.ts`), each child's own `[review]`
criterion count and what it still waits on, the concurrent-session cap (`DispatchPrefs.cap`), and an estimate
(`src/dispatch/estimate.ts`) over this project's own merged beads -- median wall-clock, retries, tokens and dollars,
computed from `billOf` (bw-jmqz.3). Confirm calls the existing `DispatchActions.slingEpic` exactly once; Cancel
disposes the tab without ever calling it. *Why the estimate always states its basis:* a median with no stated sample
size invites reading it as a promise; `estimateOf` reports `basisCount` (0 is "no history yet", not a guessed number)
precisely so the page can say "based on N merged beads" instead of implying more certainty than N data points support.
**Built (bw-stxq.6): expected cost in the user's billing unit, and overspend against similar beads.** The preview's
cost row follows `SlingPreview.billingMode`: a plan user reads **Expected use** (a share of the window and week,
`capacityCost.ts`, "no basis yet" without one; with extra usage on, what past the plan costs at list price), an API user
**Expected charge** (list price times `beadweaver.cost.priceMultiplier`), and an unknown mode the plain list-price Cost
row. The peer baseline (`peerBaselineOf`, `estimate.ts`) is the median and the percentile of merged beads' recorded cost
*by issue type*, with its count; below `MIN_PEERS` (10) the figures show and nothing is judged (`outlierOf` returns
undefined, never "not an outlier"). A bead is an outlier only above **both** `beadweaver.cost.outlierMedianMultiple`
times the median (3) **and** the `beadweaver.cost.outlierPercentile`th percentile (90): a heavy-tailed type is not
flagged for its ordinary tail. The Bill shows the multiple of the usual cost (plus the usual charge in API billing); an
outlier with no explanation yet gets "Explain the cost" as a button the user presses, never launched automatically.
The runaway alert (`stall.ts`) follows the same baseline: Over spend limit fires at `beadweaver.cost.runawayMultiple`
(5) times the expected cost, never below `beadweaver.cost.runawayFloorUsd`; `spendAlertUsd` stays a ceiling that binds
only a bead billed in real money (not plain `plan`). With fewer than 10 peers there is no expectation, so only the ceiling
can fire. *Why the alert does not read the week outlook:* a quiet, going-unused week made a runaway look free, and a
runaway that wastes capacity the user would not otherwise use is still a runaway to find out about; capacity is not an
input to the monitor, so the same spend alerts the same.
**Built (bw-pbhb): Confirm queues the whole epic durably, in one write.** `slingEpic` no longer launches each child in
extension-host memory (about 30 s a child, five bd writes each, lost with the host). It enqueues every slingable child
with ONE `bd update id1…idN` (`IssueBackend.updateMany`, `Launcher.enqueueMany`, `src/dispatch/enqueue.ts`): label
`dispatch-queued`, `in_progress`, `dispatch_wait_reason`, `dispatch_sling` and `dispatch_enqueue_set` (the whole write's
ids) land together per child, from the cockpit's in-memory snapshot (`cachedIssues`; a `bd list` first is seconds on a
busy store) and guarded by `--if-status open`. The panel says "Queuing…" at once, and the summary names the count and
ids; the wait queue (which also runs after every activation) starts them as blockers close and slots free. The
store check, the one read it skips, runs while the user reads the preview (`Launcher.preflight`). *Why:* the
requirement was the whole epic enqueued in 1 s and surviving an extension host restart; sessions, worktrees and
`npm ci` are minutes of work that must not sit between Confirm and a durable record. *Residual:* bd applies ids one at a
time, so a death part way leaves some children queued and others untouched; reconciler rule R13 finishes the
rest from the siblings' `dispatch_enqueue_set` (after the grace, inside 24 h), and clears a `dispatch_wait_reason`
left on an open bead with no dispatch label (the bw-pjwd.6 shape). A death before the write leaves the epic untouched
and the preview can simply be confirmed again. Every child gets the wait reason `blocked`; `waitingFor` reads one with no
open blocker as waiting for a slot.
The sidebar strip (under the Views tree), the first-run walkthrough and `repository.path` are built (bw-bhmc.11)
([architecture.md](architecture.md#sidebar-strip-first-run-walkthrough-and-repositorypath-bw-bhmc11)).
**Built (bw-1wr.9):** `computeFixPreview` in `graph.ts`, answering what closing a given bead would do to the
beads waiting on it: **REACH** (its existing `unblocks`, transitive open dependents), **OPENS** (the subset of
REACH — always its *direct* waiters — whose only unmet blocker is this bead, so they become eligible), and
**ADVANCES** (the rest of REACH whose `wait` would actually drop once this bead is gone, but that stay blocked
because another open blocker still dominates). It simulates the close by re-running `computeGraph` with the
bead marked closed, so a dependent dominated by a *different*, still-open blocker lands in neither set. The
selected bead's detail (row expansion or card popover) shows its own OPENS/ADVANCES/REACH counts; each in-flight blocker in its unblock path names its own
fix action with the count it would free, e.g. "Open diff, frees 3" (`src/views/dispatchPanelModel.ts`'s
`fixLabel`).
**Built (bw-uczr.1):** `GraphMetrics.steps` (`graph.ts`), the longest chain of open blockers behind a bead,
uncapped and cycle-guarded like `wait` — unlike `depth`, which this bead's finding (bw-pwtv: the Release
ladder's longest chain is 17) showed was undocumented as the capped-at-2 figure it already was; `depth`'s own
doc comment is corrected to say so and to point at `steps` for the true length, with no change to its
behaviour (the lanes graph's Later column still depends on the cap). Also `GraphMetrics.epicWaits`, the
members of `unmet` that are a whole open epic rather than a concrete blocking bead, threaded onto
`DispatchItem` alongside `steps`. New `src/views/rootCause.ts`: `rootCauses(model, id)` walks a bead's `unmet`
chains to the upstream beads with none of their own, grouped by whose move each is (`you`, `nobody`,
`not-ready`, `system`, `outside` — a judgement-call partition of every `DispatchState`, not a handoff table),
each with its hop count and the first `VERB_TABLE` row offered in its state. An `epicWaits` entry expands to
that epic's own startable beads (no unmet of their own) rather than being a node itself — a blocked member of
the epic is not walked into, so acting on a whole-epic wait means acting on whatever in it can be started now.
A path that revisits a bead already on it is a cycle, reported once by the id that closes the loop rather than
folded into any whose-move group.
**Built (bw-kkqa.1, replacing bw-1wr.8 / bw-reme.6's band-boundary snap):** the epic picker is one flat list in
stack-rank order (`DispatchModel.epics`, [conventions](conventions.md) "Stack rank"); a row still prints its bd
priority, but priority no longer groups or orders it. A move of an epic among epics, or of a bead among the beads
of its epic in the list view, writes **only the moved item's `stack_rank`** and never bd priority. The page names
the item's new neighbours -- `dropNeighbours` for a drop (a row's midpoint decides above or below), `keyNeighbours`
for Alt+Up/Down ([epicReorder.ts](../../src/dispatch/model/epicReorder.ts)) -- and the host's `planMove` ranks it
directly below `before` (else directly above `after`) with `rankBetween`, leaving the neighbours' ranks alone.
Only when the item it must sit below is unranked are the unranked siblings above it seeded first (unranked sort
after ranked). The wire message is `{type:'reorder', id, before?, after?}`: the host (`DispatchPanel.reorder`)
accepts it only if `id` and each neighbour are in the model it last posted, of the same kind, and (beads) in the
same epic; `DispatchActions.reorder` writes, refreshes and reads each rank back. Bead handles appear in the list
view only, and a bead moves among the same-epic beads of its state group. The old `{type:'reorderEpics', id,
priority}` message is gone. The drag handle (bw-reme.8) is a borderless grip of two columns of three dots, drawn by the stylesheet (`.handle .grip`) inside the epic row's own left edge: the row (`li.epic-row`) is the card, with the border, radius and priority stripe, and the handle, title, mini bar and open arrow all sit within that one outline, so the row reads as a single draggable object (full-height strip, at least 22 px wide). It is the drag source; dragging computes the
drop position from the pointer against the rows' rectangles, and a line above or below the row it would sit
beside (not by colour alone) shows where it would land. The epic column has no
button row above the list (bw-tzap.1): its **Reset to suggested** and icon-only **Toggle Ranking Mode** buttons
are gone, to give the column's vertical space to the epics. Toggle Ranking Mode stays in the sidebar's
`view/title` toolbar (`beadweaver.toggleRankingMode`; the panel side is allow-listed in `actionCatalogue.ts`).
`DispatchActions.resetEpicOrder` (undo this session's picker moves back to each epic's priority as first
observed, `DispatchStore.epicBaselineMap`) stays in code, but no UI offers it any more: the human accepted that
on 2026-10-30.
**Lane-head reorder (bw-jxpx).** The Graph's epic lanes are one vertical stack in the same stack-rank order
(`buildLanesView` makes one lane per `DispatchModel.epics` entry, in that order, and `layoutEpicParts` stacks the
boxes top to bottom), so the lane heads reorder epics, ahead of the epic column going (bw-qsau). Three ways, one
write: a **grip** on each epic lane head (the same `.handle .grip` as the epic row; the No epic lane has none),
dragged to another lane (the pointer against the heads' rectangles, `dropNeighbours`); **Alt+Up / Alt+Down** on the
focused head or its grip (the head is a tab stop, `aria-keyshortcuts` says so); and **Move Epic Up / Move Epic Down**
on the epic's context menu (`6_manage`, `beadweaver.moveEpicUp` / `moveEpicDown`, also in the command palette, which
asks which epic). All three name the epic's new neighbours among the *visible* epic lanes (`moveNeighbours` in
[epicReorder.ts](../../src/dispatch/model/epicReorder.ts), which `keyNeighbours` also uses: nothing past the top or
bottom) and send the same `{type:'reorder', id, before?, after?}` message, so only that epic's `stack_rank` is
written, never its bd priority. The control is absent from a "Show in graph" scope (its lanes are a slice, not the
whole order). A collapsed lane's box carries the same grip and keys. The menu entries are panel-only (allow-listed in
`actionCatalogue.ts`: the sidebar Epics tree has no drag-and-drop). Checked in a real window by
`npm run demo:webview-checks` ("Alt+Down on a focused lane head"), which reads the rank back from the store.
**Built (bw-hjrn.2; redesigned bw-rnhf):** the ledger row's two capacity mini-meters
(`DispatchView.capacityMeters`, `buildCapacityMeters`/`paceMeter` in `dispatchPanelModel.ts`, rendered by
`CapacityMeters` in `capacityMeter.tsx`), and the status bar's new text and warning rule (`needsYouModel.ts`'s
`statusBarState`), both read-only off `model.capacity` (bw-hjrn.1) alone — no dispatcher behaviour changes, no
new setting.

**Built (bw-gzbe): a quieter dispatch status bar item.** Two settings, both default `true`, hide a segment
completely: `beadweaver.statusBar.showToolVersion` (the tool-version text, its tooltip line and the guardrail
warning colour) and `beadweaver.statusBar.showMainBehind` (the local-main-behind text, its tooltip line and its
warning colour). A change re-renders the item without a reload. The main-behind bar text is always
`$(warning) N behind main`; the tooltip carries the rest: the commit count, that Update main is blocked and by
how many changed files, and the first three paths then `and N more`. **Superseded (bw-gtxu):** the dispatch and metrics
items are two segments of one status bar item, off by default behind `beadweaver.statusBar.show` and never given a
background or colour; `showDispatchItem`/`showMetricsItem` and the warning colours above are gone, and capacity
(running low, going unused) left the item. See [status-bar.md](status-bar.md). The metrics segment's
snooze is in [delivery-metrics.md](delivery-metrics.md#status-bar-bw-mqwq).

**Built (bw-hjrn.16): the meters moved from the status bar to the sidebar strip.** The status bar's
`Window n% · Week n%` went unnoticed (user, 2026-10-24), and a sidebar-only user could not see capacity without
opening the panel — against the two-complete-surfaces rule (bw-eazq). The sidebar strip now shows the panel's
own two meters (above, "Sidebar strip"), and the status bar text is `$(pulse) n need the user` plus the asks and
tool version. The status bar keeps the "going unused" warning background, since it is an alert and not a
meter, and its tooltip keeps both figures (`Window n% and week n% utilization`, or `—` with "no capacity
reading yet") because they explain that warning; where that signal ends up is bw-hjrn.12's call. Later capacity
signals (bw-hjrn.9's low-fuel warning, bw-hjrn.11's queue asks) must show in the sidebar too.

**Why the projection and threshold are hardcoded, not settings.** The SDK's usage probe (`capacity.ts`)
reports only a window's current `utilization` and `resetsAt`, never when the rolling window itself opened and
no sampled history, so the projection (both the meter's projected mark/segment and the status bar's warning)
is a linear extrapolation that assumes a fixed window length (5 hours; 7 days for week) and a steady burn rate
since the window opened — always labelled "estimated" where it is shown (`projectedUtilization`,
`dispatchPanelModel.ts`), and withheld entirely below `PROJECTION_MIN_ELAPSED` (5% of the period), too early
for one reading to extrapolate from meaningfully. The status bar's "going unused" warning fires once the
window's projection falls 5 points short of full (`UNUSED_WARNING_THRESHOLD_PCT`, `needsYouModel.ts`) and at
least one bead is `ready` (`ledger.byState.ready`). Neither is a setting the dispatcher itself enforces: that
is bw-hjrn.5 (the budget rule). Per `.claude/kit/DECISIONS.md`'s "never a decision" list (a single UI tuning
value), they are plain constants here, revisited when a real setting exists.

**The mini-meter's reserve zone and week pace tick are gone (bw-rnhf).** The pasted pace-projection spec this
bead built from has neither: the projected mark now carries what the pace tick showed (where the current
burn rate is heading), and there is no reserve the dispatcher itself enforces yet to shade (`WINDOW_RESERVE_PCT`/
`WEEK_RESERVE_PCT` and the `.capacity-meter-reserve`/`.capacity-meter-pace` CSS are removed, not just hidden).
Reserve shading can come back once bw-hjrn.5 (the budget rule) or bw-hjrn.4 (pools) gives it something real to
show against, rather than README §6's recommended-default constants standing in for an enforced rule.
Re-planned 2026-10-24: bw-hjrn.5 was never built and README §6's enforced rule is replaced
by warn-and-ask (docs/decisions.md, "Capacity warns and asks; it never silently holds work"):
bw-hjrn.9 brings the reserve zone back behind a low-fuel warning (built, below), bw-hjrn.11 makes the queue
ask before it would run out *(not built)*.

**Built (bw-hjrn.9): the low-fuel light.** While either period's outlook (`capacityOutlook`, bw-hjrn.7) is
`will-run-out` or `in-reserve`, `capacityWarning` (`src/views/capacityWarning.ts`, re-exported by
`needsYouModel.ts`) gives one row in words with times, window first, both joined by " · ": "Window reaches your
15% reserve ~15:40 at this pace; resets 17:10" (into the reserve, not to empty, before reset), "Week runs out ~Wed
14:00 at this pace; resets Thu 09:00" (to empty before reset; the week names its weekday), "Window: in your 15%
reserve, resets 17:10". Under it, what to do: "Nothing is stopped: to keep your reserve for your own Claude use,
sling less until it resets." That one value shows in three places, so their words never differ: the status bar
(`statusBarState`: the warning background plus `$(warning) running low` in the text, so colour is never the
only signal, and the row in the tooltip), the Dispatch panel's ledger row and the sidebar strip (both
`CapacityWarningRow`, `webview/dispatch/capacityMeter.tsx`). It warns whether or not work is ready, and only
warns: nothing in eligibility, the launcher or the wait queue reads it. The reserve settings reach the model as
`DispatchPrefs.capacityReserve` → `DispatchModel.capacityReserve` (display only), so a settings change redraws
through the store's existing refresh. The going-unused warning above stays as it was, except that a window
running low is never also reported as going unused: the outlook's states are exclusive and low fuel wins (a
window on pace for 92% is short of full by more than the going-unused threshold but past a 15% reserve).
**Why its own module:** `dispatchPanelModel.ts` is bundled into the webview, and `needsYouModel.ts` imports
Node-only code (`permissionBroker`'s `net`), so the panel cannot import the function from there.

**Why the Agent SDK is vendored into the VSIX rather than excluded or downloaded (bw-etns).** bw-jeuj made
`capacity.ts`'s `require('@anthropic-ai/claude-agent-sdk')` lazy so a VSIX built with `.vscodeignore`'s blanket
`node_modules/**` exclusion (needed for every other dependency) degrades to "No reading" instead of crashing
activation -- but that meant the meters never got a real reading in any installed build, since the module was
simply never there. The fix is not a runtime download (considered and rejected: the SDK is already a normal,
version-pinned `package.json` dependency with `package-lock.json` integrity checking exactly like everything
else this project installs; a runtime fetch would add a new supply-chain surface and a consent UX for no
real benefit at this audience size, and would reintroduce version drift the lockfile already solves). Instead
`scripts/vendor-sdk/run.js` copies the SDK's exact runtime dependency closure (walked from what `npm ci` already
resolved on disk, not a hand-maintained list) into `vendor/node_modules/` as an `npm run package` step, and
`capacity.ts`'s `makeCapacityQueryOpener` tries that vendored copy before the bare specifier. bw-etns first
copied whichever one of the SDK's per-OS/arch native packages npm resolved on the packaging machine (always
win32-x64), leaving Mac and Linux at "No reading"; the plan to vendor a binary per platform (bw-cenr, bw-dmph)
was dropped when bw-cmys stopped vendoring any native binary: the probe now spawns the user's own installed
`claude` (`claudeExecutable.ts`'s `resolveClaudeExecutable`, passed as `pathToClaudeCodeExecutable`), so one
VSIX serves every platform.

**Built (bw-hjrn.15): finding `claude` on macOS and Linux, and saying when it can't.** On POSIX, `which claude`
comes first; an npm-generated `#!/bin/sh` shim is followed to the binary it execs, and a symlink is followed
only when it lands in npm's `@anthropic-ai/claude-code` package (npm global, nvm, fnm), whose path survives
updates. The native installer's `~/.local/bin/claude` and Homebrew's `bin/claude` link into a versioned
directory an update replaces, so the link itself is kept. When `which` finds nothing -- VS Code launched from
the macOS Dock or Finder inherits launchd's PATH, not the login shell's -- a fixed list of well-known
locations is tried (native installer, `~/.claude/local`, Homebrew's three prefixes, `~/.npm-global`, Volta,
then each nvm/fnm node version, newest first). A Remote/WSL extension host is just a Linux host here: the same
resolution runs where the extension host runs. When nothing is found, `CapacityStore.unavailable()` reports
`claude-not-found` and the meters read "claude not found", with a tooltip giving the next step, instead of a
bare "No reading". Windows resolution is PATH-only, as bw-cmys left it. Checked by fixtures only; a live check
on a real Mac and Linux box belongs to the epic (bw-hjrn).

**Why the meters still read through the Agent SDK, not the bare `claude` CLI (bw-wczf).** A spike checked every
non-SDK route the installed `claude` CLI (2.1.301) offers for the same `five_hour`/`seven_day` utilization and
reset times: no subcommand (`auth status`, `doctor`; `usage`/`status` don't exist), flag, or `--output-format`
field carries it. A static, read-only scan of the installed CLI binary found the right field shapes are also
built for the `statusLine` hook's JSON payload -- but only while a live interactive/background session is
actually rendering a status line, which needs a running `claude` process just like today's probe and carries
the same claude.ai-login-reuse exposure docs/decisions.md's bw-fmrd flagged for dispatched sessions (which that
decision didn't itself cover, being scoped to a dispatched session's own `query()` loop, not this one-shot,
prompt-less control request). See docs/decisions.md's "The capacity-meter SDK probe stays despite bw-fmrd's
login-reuse concern" for the resulting call: keep the probe and the vendored SDK.

**Built (bw-hjrn.8): about 8 days of capacity readings, kept across reloads.** `CapacityStore` (`capacity.ts`)
records each new reading to a `CapacityHistory` (`capacityHistory.ts`), an append-only JSONL file at
`<globalStorageUri>/capacity-history.jsonl` (one writer per VS Code profile), and exposes the kept readings,
oldest first, as `CapacityStore.history()` for pure consumers (bw-hjrn.10's per-bead share, bw-hjrn.13's
reserve suggestion). Readings observed more than 8 days ago are dropped at load and as new ones arrive; a
reading identical to the latest kept one (same window and week utilization and reset time, the probe's time
and random session id aside) is not stored again, so the file holds the changes, not every 2-minute poll —
a consumer reads it as a step function. A corrupt or torn line is skipped and the file rewritten without it;
an unreadable or unwritable file degrades to an in-memory history with a warning on the output channel. The
demo-capacity override (`BW_DEMO_CAPACITY`, bw-tgnf) gets no history at all (`capacityHistoryFor`), so a
recorded take's chosen readings never reach the real file. Nothing reads the history yet.

**Built (bw-uczr.3): the centre toggle grows from Graph/Beads to five views, and a shared dependency
slice.** `Centre` (`src/views/centreView.ts`, new) is now `'graph' | 'dependencies' | 'focus' | 'matrix' |
'list'`; `CENTRE_VIEWS` is the ordered (id, label) list the toggle renders from (`webview/dispatch/
index.tsx`), so the rendered buttons and the model can never disagree. `restoreCentre` is the pure restore
rule: a saved, still-known id is kept, anything else (missing, unknown, malformed) falls back to Graph —
unchanged in spirit from epicColumn.ts's `restoreEpicColumnWidth` pattern. Today's lanes graph (`'graph'`)
and the bead list (`'list'`, labelled Beads) are unchanged; Dependencies is a placeholder until its
own bead lands (bw-uczr.4/.5); Matrix and Focus landed in bw-uczr.10 and bw-uczr.7, below. The shared selection: a plain Enter (no modifiers, a
selection present, focus not already claimed by an input, a button, a link or a graph card — whose own
Enter already opens the bead, rev-4 §3) switches to Focus from any other view (`opensFocusOnEnter`, same
module). `DispatchView` gains `dependencies` (`src/views/dependencyViewModel.ts`, new,
`buildDependencyView`): every open bead once, with its card look (`cardLook`, reused from
`dispatchGraphModel.ts`) and the epic it groups under (a bead with no epic, or whose epic the model does
not carry — e.g. closed — goes in `OTHER_GROUP_ID`/"Other"), plus `lines` (blocker → waiter, same direction
as `GraphEdge`). Each bead is the *whole* `DispatchItem`, spread rather than hand-picked, so a field a later
bead adds to `DispatchItem` (e.g. bw-uczr.1's `steps`/`epicWaits`) reaches the Dependencies/Focus/Matrix
views without an edit here. `npm run demo:dep-views -- --view <v> [--level epics|beads] [--bead <id>]
[--minimap map|list]` (`scripts/demo/run-dep-views-demo.js` parses the CLI itself, since
`demo-workspace.js`'s generic `parseRunArgs` refuses unknown flags; `scripts/demo/capture-dep-views.ts` is
the extest script it drives, light and dark PNGs to `docs/demos/dep-views/screenshots/`) establishes the
CLI and output shape later view beads' `[review]` criteria point at; `--level`/`--bead`/`--minimap` are
accepted now and read by env var (`BW_DEP_LEVEL`/`BW_DEP_BEAD`/`BW_DEP_MINIMAP`) but have no visible effect
on a placeholder view. `--minimap` is wired for Focus once its own mini-map lands (bw-uczr.9, below).

**Built (bw-uczr.10): the matrix (dependency-graph.md option E).** New pure `src/views/matrixModel.ts`,
`buildMatrixView(dependencies: DependencyView): MatrixView`, built from the shared slice (above) rather
than `DispatchModel` directly, so Dependencies/Focus/Matrix can never disagree about which bead belongs to
which epic or which line exists. Every open bead is both a row and a column: epics in a topological sort of
the epic dependency graph (an edge from the blocker's epic to the dependent's epic, for every cross-epic
line and every whole-epic wait; `OTHER_GROUP_ID` is pinned last and never part of the sort, matching
`buildDependencyView`'s own treatment of beads with no epic), then within an epic by `steps` ascending
(uncapped, bw-uczr.1) -- since `steps(dependent) > steps(blocker)` always holds for an acyclic edge, that
ordering alone puts every non-cyclic dependency below the diagonal, cross-epic included, without the matrix
needing its own notion of "position." A dependency the chosen order could not satisfy either way -- almost
always one side of a cycle (dependency-graph.md §3.1, "a cycle is its own reason") -- is reported
`againstOrder: true` rather than hidden or crashing. A whole-epic wait (a bead's `unmet` naming an open epic
directly, not one of its beads -- common here, since a child inherits its parent epic's own blockers,
bw-mmvr) is a separate `MatrixEpicWait` spanning that epic's whole column block, not a single cell.
`webview/dispatch/matrix.tsx`/`matrix.css`: a sticky-header table, one row/column per bead, an epic band
above the columns and a section-header row above each epic's rows (both coloured by the epic's own stripe,
§5); outlined epic blocks (a 2px edge on the square where a row and column share an epic); a within-epic
mark is a filled square, a cross-epic mark a filled circle (shape, not colour, carries the distinction,
§5); a whole-epic wait is the same hatch pattern the ledger's held states use; `againstOrder` adds a dashed
ring to either kind of mark. Selecting a row (click, or Up/Down once a row is selected) highlights its row
and column and opens `BeadWhy` (reused from the Beads list and Peek) in a side panel, so "what it waits on
and what waits on it" reads the same way in every view. Tested against the complex bw-demo scenario
(`scripts/seed-bw-demo-complex.js`, converted to `Issue[]` the same way the elkjs spike does,
`scripts/spike/elk-layout/compare.ts`): every within-epic dependency sits below the diagonal, the cross-epic
and whole-epic-wait counts match an independent count over the same shared slice, and (the complex
scenario's own epic graph being acyclic) nothing in it is flagged against the order; a pair of small
hand-built cyclic fixtures separately pins that `againstOrder` actually triggers, on exactly one side of the
cycle, for both a bead-to-bead and a whole-epic-wait edge (`src/test/suite/views/matrixModel.test.ts`).

**Fixed (bw-uczr.12): the matrix's column widths.** The table is `table-layout: fixed`, which takes column
widths from the first row unless told otherwise -- and the first row is the epic band, whose cells span
several columns, so bead columns came out uneven and the row labels (no wrap, a `max-width` fixed layout
ignores) ran over the cells beside them. `matrix.tsx` now gives the table a `<colgroup>`: one label column
(`--matrix-row-col`, 300px) and one equal column per bead (`--matrix-cell`, 16px), with the table's own width
set to their sum, since fixed layout needs a non-auto width; a long row title wraps inside the label column.
bw-uczr.10's checks covered the model and screenshots only, so the regression went unseen; the layout is now
measured in the rendered webview: `npm run demo:dep-views -- --view matrix` asserts, in light and dark, equal
bead columns, a 300px label column on every row, no label overflowing into a cell, and that a title longer
than the column wraps (`scripts/demo/capture-dep-views.ts`, `MATRIX_LAYOUT`).

**Removed (bw-zcgp; was built by bw-uczr.4): the Dependencies view's epics level.** See "Built (bw-zcgp)" below for what replaced it. As it was: `webview/dispatch/depGraph.tsx` (new) replaces
the Dependencies placeholder: one box per `dependencies.groups` entry (`DepGraph`, laid out by
`dependencyLayout.ts`'s `layoutEpics`), each with its mini state bar (`EpicRow.stateBar`, shared `StateBar`
component), `N open · M done`, its longest open-blocker chain (`Math.max` of `DependencyBead.steps` over
that group's own beads) and, only while its `you` state-bar segment is non-zero, a red border plus a
`bell-dot` flag badge naming the count (icon and number, never colour alone). Other is dashed, never a
state-bar colour. Clicking a box sets a local `level` state to `'beads'`.

**Built (bw-uczr.5): the beads level; its switching to and from the epics level was removed by bw-zcgp.** As it was: The epics-level click, a visible
`Epics | Beads` button pair (always drawn, either level) and a Ctrl+wheel semantic zoom now all drive one
`depViewReducer` (`src/views/dependencyViewState.ts`, pure, no DOM): `{level, scale, selected, focusedGroup}`.
A wheel tick with Ctrl/Cmd held adjusts `scale`; crossing `ZOOM_IN_THRESHOLD` (1.6) from epics or
`ZOOM_OUT_THRESHOLD` (0.7) from beads flips `level` and resets `scale` to 1, so the next gesture starts fresh
rather than already pinned at a threshold. None of the level-changing actions (`switchLevel`, `wheel`,
`openGroup`) touch `selected`, which is the whole point -- a bead selected before a switch is still selected
after it, by construction rather than by a test asserting the component happened not to drop it.

**Built (bw-zcgp): the Dependencies view has one level, the beads level.** `DepGraph` opens at the beads level and has no other:
the `Epics | Beads` button pair, the epics-level canvas, `layoutEpics` (and its `EpicLayout` type and loader entry), the
box's `onOpen` title button and the `ZOOM_IN_THRESHOLD` / `ZOOM_OUT_THRESHOLD` semantic zoom are deleted. `DepViewState` is
`{scale, selected, focusedGroup, seek}`; Ctrl/Cmd+wheel only moves `scale`, clamped to `[ZOOM_MIN, ZOOM_MAX]`, and never switches
anything. A state saved before this change (it carries `level: 'epics'`) goes through `restoreDepViewState`, which drops
`level` and keeps what still applies, so it restores to the beads level. An epic opened from the epic column while
Dependencies shows (`centreForOpenedEpic`, bw-uczr.16) still files the `openGroup` seek request: the group is scrolled into
view at the beads level. `epicBox.tsx` stays (collapsed epics, group headers); the Focus mini-map's Map mode never used
`layoutEpics` (it lays out with `layoutBeads`). **Why:** collapsible epics (bw-tujc) give the overview the epics level gave
-- fold every epic and the page is one box per epic with its summed lines -- inside the same view, with the same selection and
scroll, so a second level that re-laid out the page and lost the scroll position no longer earns its controls.

At the beads level, `dependencyViewModel.ts`'s new `beadLayoutInputs(view)` turns a `DependencyView` into
`layoutBeads`'s own input shape: one `{id, epic}` per open bead (already joined to its group) and every
`view.lines` entry whose *both* ends are concrete open beads. That last filter matters: a whole-epic wait
(a bead blocking directly on an open epic, not one of its beads) is still in `unmet`, so still in
`view.lines` -- only `DispatchItem.epicWaits` flags which `unmet` entries are epic ids, not beads. Passing
such an edge straight to `layoutBeads` makes ELK throw (`Referenced shape does not exist: <epic id>`), since
the epic id names no node it ever lays out; `groupLines` already drops the same edges, for the same reason,
aggregated instead of per-edge. Each bead draws as the Graph view's own card (bw-uczr.13: `graph.tsx`'s
exported `Card`, built from the bead by `laneCardOf`, the same function `buildLanesView` uses -- title, state
icon and word, activity line, motion), and `layoutBeads` lays it out at `CARD_W` x `CARD_H` (416x132 at bw-hgdz's 2x; pinned by
dependencyLayout.test.ts). **Why the full card, not a small chip:** position here shows structure only
(blockers to the left), never state, so the card has to carry the state the Graph's columns otherwise would.
Peek, arrow-key roving and right-click select stay the Graph's own; click selects, hover reveals, and the
context menu (`contextProps`) works as before. A cross-epic stub's far-end label sits outside its group box,
in the gutter (`stubLabelPlacement`, `depGraphEdges.ts`: a from-stub's above its line, a to-stub's below), and
the root's between-layers spacing is 80px (was 44) so a ~10-character id fits there: at card size the group's
10px padding left no room inside the box, and a label drawn from its cut point inward printed over the card.
The bigger cards make the complex fixture's folded layout ~3,500px wide; fitting the beads level to the panel
is bw-uczr.14's (human, 2026-10-22: "Let it be cut off for now"), so the fold test now pins only that folding at
least halves the width.

**The beads level: dependency groups stack, everything else wraps (bw-tzap.4; supersedes bw-uczr.14's aspect-ratio
packing and bw-uczr.18/.19's modes).** `layoutBeads(groups, beads, edges, viewportWidth)` follows one rule.

- A **dependency group** is a connected component of two or more beads over the `blocks` edges, across epics too.
  Dependency groups are **stacked vertically**: each gets its own band, never two on one band. Inside a band a
  blocker still runs left to right of what waits on it, and the beads sit in their epic boxes with the epic header; an
  epic whose beads fall in several groups gets a box in each band (so `Box.id` is not unique in `groups`; `band`
  maps each bead to its band, and `DepBeadEdges` picks the box that holds a line's end).
- **Beads in no dependency group** never share a band with one. They are listed left to right in epic-list order
  then rank (`beads` order) and wrap to the next line when the next card would pass `viewportWidth` (`depGraph.tsx`
  passes the `.dep-graph` pane's width when it lays out; `DEFAULT_VIEWPORT_WIDTH` 1200 otherwise, the mini-map's
  case). They are left-justified at the canvas margin and **never widen the canvas**: `width` is the widest band or
  `viewportWidth`, whichever is larger. Panning or zooming does not re-flow them. They have no epic box, so the
  view names each one's epic in a strip above its card (`.dep-bead-epic`, `LOOSE_TAG_H`).
- **Band order:** dependency groups first, by the epic-list rank of the group's highest-ranked epic, then larger
  groups first; then the ungrouped beads.

A group inside one epic is laid out by ELK as a flat graph. **A group across epics stacks its epic boxes top to bottom,
one per row, never side by side** (human, 2026-10-30: "epics must be on a new row"): `layoutStackedBand` puts a bead in
the column of its depth along every line of the group, other epics' included (a bead with no blocker one before its
earliest dependent, bw-rbdp), and a column sits at one x in every
box, so a blocker is still left of what waits on it; ELK is not used for these, since under `INCLUDE_CHILDREN` it
lays the epics out in layers side by side. Lines between epics are routed over the finished layout by
`routeCrossEdges` (the Graph view's router). `routeEpicEdges` is given `epic@band` as the group so each box of a split
epic is routed on its own. Chain folding and the cross-epic stubs and full paths are unchanged.

**Why not ELK's own packing, and why bands.** One `layered` pass with `INCLUDE_CHILDREN` puts every edgeless bead in
layer 0 and every edgeless group in one root layer, and ignores `elk.separateConnectedComponents` and
`elk.aspectRatio` there (tried, bw-uczr.14): this repo's store came out 3,481 x 20,835px. bw-uczr.14 fixed that by
shelf-packing clusters side by side toward a 1.6 aspect ratio, which made the view about 9,900px wide on this repo,
so it opened zoomed out too far to read. Stacking the groups bounds the width by the widest group, and wrapping the
rest at the pane's width bounds it by the pane, so the view opens readable at 1x. The per-row layouts (spike
bw-uczr.17, `scripts/spike/elk-rows/`) traded width for a row per epic, which separated an epic's work from its
dependencies; the band rule keeps the dependencies together instead.

Each group's header is the epic header control (bw-tzap.6: `epicBox.tsx`'s `EpicBoxView`, the epics-level box itself -- rank,
title, need-you flag, mini state bar, open / done and step counts), drawn with `strip` as the top strip of the
group's boundary (bw-cdjv, rev4 lane header): flush with the boundary's top and sides, no border or radius of
its own, a `--vscode-sideBarSectionHeader-background` fill (the lane title bar), one row `GROUP_HEAD_H` (36px) tall with content inset `GROUP_HEAD_X`; the first card sits `GROUP_PAD_TOP`
(48px, was 122) below the boundary's top. A collapsed epic is still the card-size box (`EPIC_NODE_W` x `EPIC_NODE_H`).
Right-click opens the epic's menu, Other has no menu. The Graph view's lanes use the
same control.

**The group boundary is a container, not an outline (bw-hxhc).** An ordinary epic group (`.dep-bead-group`, and the Graph
view's `.lane`, which follows it) is a solid 1px border from `--vscode-widget-border` (fainter than the dep edges) over a
quiet `--vscode-sideBar-background` fill; high-contrast themes use a solid `--vscode-contrastBorder`. **Why:** dashes
already mean something else in this view (a folded run, a blocked card, the dotted implied line), so a plain epic with a
dashed frame read as one of those states. Dashed now means only "not a real epic / something hidden": **Other** keeps a
dashed border and no fill, so it differs by shape, not colour alone. A collapsed group drops frame and fill. The
Focus minimap's `.mm-group` already drew a solid hairline with a dashed Other, so it is unchanged. **Why fixed, not measured:** the header has one height and ellipsises its title, so the layout reserves
it outright -- every group's box is at least one card + 2 x `GROUP_HEAD_X` wide and its top padding is
`GROUP_PAD_TOP` -- instead of measuring
the text off-screen as bw-uczr.15 did (`headWidth`, `headWidthOf`, now gone). One header control means the three places
that head a group of beads cannot drift apart.

**There is one layout, not three (bw-tzap.4).** The Current / Own epic / Shared toggle (bw-uczr.18/.19, with its
`layoutBeadRows`, `routeBetweenRows` and `crossRoute`) is gone (the row-axis helpers `layoutRowAxis` and `placeRowGrid` stay, for the Graph view's `layoutEpicParts`; bw-zmze's `stack` stays with them), along with the demo of the modes (bw-uczr.21): the
rule above replaced all three on the human's say-so (2026-10-30). `DepGraph` keeps no layout state; the beads level's
head is the Epics|Beads switch alone.

A line whose two beads sit in different groups is drawn darker and
thicker (`.dep-edge.cross`, 1.8px), not just dashed, so the distinction survives without colour.

**Arrowheads, shared stems and direct-only highlight (bw-trds.3).** At the beads level, the lines inside one
group are drawn by the dependency router (`src/views/depRouter.ts`, bw-trds.1) rather than from ELK's points:
`routeEpicEdges` (`dependencyLayout.ts`) routes each group's in-group lines once per layout, over the cards where
the layout put them, and `DepBeadEdges` draws each line's own branch, each fan-in's shared stem and merge rail once,
a junction dot (r 2.2) where the branches meet the stem, and one 8px arrowhead per destination. A line between
groups keeps its stub and its route from the layout (until spike bw-trds.7 decides whether the router takes those
over) and ends in its own arrowhead, so a bead fed from another epic as well has two. Strokes are 1.25px, 1.8px
for a lit or cross-group line, with `vector-effect: non-scaling-stroke`. The router widens a graph whose fan-in
has no room for its stem, which would move lines off the cards, so the layout places bead columns
`COLUMN_GAP` (68px) apart, the 64.5px a stem needs plus slack, and a lone group's packed components 44px apart;
a group the router would still widen is routed unbundled, and failing that drawn from its layout points.

**An in-epic line never crosses the epic header (bw-qvsa).** The strip above an epic box's first row of cards
(box top to box top + `GROUP_PAD_TOP`) carries its title, and used to be free space to the router, so a line from a
blocker two columns back to its dependent climbed over the top row and ran through the title. `routeEpicEdges` now
takes the layout's group boxes and hands the router that band as `keepOut` (`RouterGraph.keepOut`), an obstacle for
every search, rail and stem; the box is found by the group's own cards, since a band's boxes share an epic id. The
line goes under the last row instead. Both views call it, so both get it. The dep-route gallery fixture
`bw-header-band` shows the shape with the band drawn.
Selecting a bead (`state.selected`) lights the bead, its direct blockers and dependents, and the lines to them
(1.8px), including any shared stem or rail one of those lines runs on, and dims every other bead and line
(`directNeighbours`). A shared piece dims only when every line on it does. **Why direct only:** the human's spec
for bw-trds. The whole transitive chain (`pathOf`/`downstreamOf`, bw-uczr.5) lit most of a large cluster, and
with shared stems it no longer said which lines were the bead's own.

**Arc jumps where one edge crosses another (bw-gkqm.7).** Both levels draw their edges through
`depPathsWithJumps` (`src/views/depGraphJumps.ts`, over the lanes graph's `computeJumps`/`pathWithJumps` in
`edgeJumps.ts`, bw-gkqm.3). At every point where a horizontal run of one edge crosses a vertical run of another,
the horizontal run bumps up with a semicircle of radius `JUMP_R` (5px) and the vertical run is drawn unchanged.
Crossings on one run closer than `2*JUMP_R` merge into one wider arc. A crossing within `JUMP_R` of the
horizontal run's own bend or endpoint, or of a stub's tip dot or far-end label (a collapsed epic's count label), is left plain. Unlike the lanes graph, which hands a crowded crossing to the vertical
run (bw-gkqm.9), this view never jumps a vertical run. Jumps are computed only against what is drawn: a
same-group edge's full path, a cross-group edge's two stubs at rest, and its full path once revealed. So
hovering an end adds that edge's jumps and leaving removes them, and nothing jumps over a hidden line. The zoom
is semantic (two levels, nothing drawn scaled), and the jumps never depend on it: `depJumps` takes no scale and
has no screen-size threshold, so a crossing's arc sits in the same place at any zoom (bw-trds.4 removed the
3-screen-px gate, which made crossing locations depend on zoom). **Why the arc:** the human chose it on 2026-10-20 for
the lanes graph ("line jumps" in Visio, "bridges" in yFiles). It is the convention a reader already knows for
"these lines cross, they do not join", and with orthogonal routing a plain right-angle crossing reads like a
T-junction. This view uses the same convention, so the two graphs read alike. Horizontal-only, with a crowded
crossing left plain, is the rule bw-gkqm.7's own description set; the vertical fallback was bw-gkqm.9's later
change for the lanes graph only. The unit tests pin each rule with hand-computed positions (`depGraphEdges.test.ts`, on `crossingFixture` in
`src/test/fixtures/edges/dependencyViewFixture.ts`). The capture is in `docs/demos/bw-gkqm.7/`. Since bw-trds.3
the router-drawn lines inside a group draw no arcs: they carry rounded corners, not ELK polylines, and spike
bw-trds.8 decides how crossings are marked beside arrowheads and junction dots. The arcs still apply among the
cross-group lines and any group left to its layout points.

`buildDependencyView` (`dependencyViewModel.ts`) gained two things used only here so far: `groups` now
excludes an epic with zero open and zero done beads (`e.open + e.done > 0`; on the complex fixture this
drops `demo-a11y` and `demo-telem`, which have no children yet, leaving 9 epics + Other) and a new
`groupLines: GroupLine[]`, one counted line per ordered pair of *different* groups with a concrete
bead-to-bead `blocks` dependency crossing them (`demo-eng` → `demo-i18n` = 2 on the complex fixture: `i18n3`
waits on `eng4`, `i18n6` waits on `eng5`; the `i18n1` → `eng2` edge from the seed script is already met,
since `eng2` is closed). **Why a whole-epic wait (`epicWaits`) is left out of `groupLines`:** `computeGraph`'s
`effective()` inherits a parent epic's own blockers onto every one of its children, so the epic-to-epic
`blocks` edges the seed script declares directly (`ENG -> I18N`, `DOC -> REL`, `CLI -> REL`) would otherwise
be counted once per child of the blocked epic — 7 times for `i18n`'s `ENG -> I18N` wait alone — turning one
epic-level fact into a number with no obvious meaning. `groupLines` only aggregates a `DependencyLine` whose
both ends are concrete beads (present in the bead→group map); dependencyLayout.test.ts's own `scenario()`
helper (bw-uczr.2) already built this aggregation the same way, inline, for its own tests.

**Why elkjs is still loaded lazily, by hand, rather than imported (bw-uczr.4).** bw-uczr.2 built
`dependencyLayout.ts` as its own 3.5 MB webview chunk precisely so no page pays for elkjs unless it actually
opens a dependency view; a plain `import` of it from `depGraph.tsx` would pull it straight into
`dist/webview/dispatch.js` regardless (checked: `grep -c "org.eclipse.elk" dist/webview/dispatch.js` is 0
after this bead's build, `dist/webview/dependencyLayout.js`'s is 19). `depGraph.tsx` instead injects
`<script src="…/dependencyLayout.js">` itself, the first time `DepGraph` renders, reading the chunk's URL off
this page's *own* already-loaded script (same directory, filename swapped) rather than from a value the
host would otherwise have to thread through `dispatchPanel.ts`'s HTML. The page's CSP is `script-src
'nonce-<n>'` with no host allow-list, so a script inserted by JavaScript must carry that same nonce to run;
the nonce *content attribute* is stripped from the DOM once the browser has checked it, but the *IDL
property* (`scriptElement.nonce`) keeps the value for the life of that element, which is what a dynamically
inserted, nonce-authenticated script is for. The captured script element and its chunk-loading promise are
cached at module scope, so a second open of the view does not re-fetch or re-append the `<script>`.

**Built (bw-uczr.6): folding a long chain at the beads level.** New `src/views/chainFold.ts`, pure:
`foldChains(beads, edges, {neverFold, expanded?})` collapses a maximal run of 4 or more beads, within
one epic, into one synthetic node (`id: "chain:<first>..<last>"`, drawn as "N steps · a → b",
`depGraph.tsx`'s new `ChainNodeView`) instead of N boxes wide. A bead is foldable when it has *at
most* one open blocker and *at most* one open dependent *within its own epic* and is not flagged
`neverFold` — zero on either side is a chain's own open end (the Release ladder's `rel07` has no open
blocker, `rel24` nothing waiting on it, and the whole 18-step ladder still folds end to end as one
node); a true branch (two or more same-epic blockers or dependents) or a `neverFold` id is what
actually bounds a run, splitting it exactly there. A whole-epic wait or a cross-epic line (`rel12`
also waiting on `i18n7`, `rel13` on `doc6`, `rel18` on `eng7`) does not stop a bead joining a run —
it is excluded only from the *same-epic* degree count that decides foldability, then carried along
unchanged as its own line into the collapsed node once the fold actually happens, same as any other
edge (`foldChains`'s generic edge-rewrite: an edge whose endpoint fell inside a collapsed chain is
repointed at the chain's id; an edge with both endpoints inside the same chain is dropped as
internal). `depGraph.tsx` runs this in its beads-level effect before handing the result to
`layoutBeads` (bw-uczr.2), with `neverFold: id => id === state.selected || beadAt.get(id)?.group ===
'you'` — a selected bead or one that needs you is exactly the bead a person is there to look at, so
it never disappears into a box — and a new local `expanded` set (chain ids clicked open, back to
their own member beads and edges) in the effect's own dependency list, so expanding or selecting
triggers a fresh ELK layout with the right node set. `chains` (the fold result's own list, whether
expanded or still collapsed) is kept in component state for `ChainNodeView` to read a collapsed
chain's label and for edge `cross`/dim classification to resolve a chain id's group the same way a
real bead's `groupId` would. Unfolding (expanding every chain `foldChains` found back into its own
members) returns the exact original beads and edges — tested directly on `chainFold.ts` rather than
through the component (`src/test/suite/views/chainFold.test.ts`, `BW_TEST_GREP="chainFold"`).

**AC2's "<2,000px" target was lowered to "<2,500px" (2026-10-18, George) — the remaining width is not
a chain.** Unfolded, the complex bw-demo fixture's beads level is ~4,996px wide (the bead's own "about
5,000px" premise, confirmed in `dependencyLayout.test.ts`); folding the Release ladder down to its one
synthetic node cuts that to ~2,398px. The rest is the `eng` → `i18n` → `cli` → `doc` → `rel` epic
chain's own forced ordering (`i18n3` waits on `eng4`, `cli3` on `i18n1`, `doc3` on `cli5`, `rel13` on
`doc6` — real `blocks` edges, not an artifact of this bead) — each of those four epics is a
*branching* DAG (fan-out/fan-in), not a straight run, so `chainFold` correctly finds nothing to
collapse in any of them; their own widths (610/764/302/306px) sum with the folded `rel` box and the
between-group spacing to ~2,398px regardless of how aggressively `rel` itself folds, down to and
including a single zero-width synthetic node. Two fixes were considered and rejected for this bead:
tightening `dependencyLayout.ts`'s own spacing constants (makes every graph denser, not just this
fixture) and reshaping `seed-bw-demo-complex.js` (would help this one test pass rather than any actual
user). The committed test (`dependencyLayout.test.ts`, `BW_TEST_GREP="dependencyLayout"`) asserts the
lowered, now-met bound directly.

**Built (bw-uczr.7): the Focus view (option D).** New `src/views/focusModel.ts`, pure: `buildFocusView(model,
centerId, hops)` walks `unmet` outward from the centre bead, hop by hop, for `waits` (what it is blocked
on) and the inverse (built locally from every item's own `unmet`, the same edges `dependencyViewModel.ts`'s
`lines` carries) for `unlocks`. A blocker that is a whole-epic wait (`DispatchItem.epicWaits`) becomes its
own node (`FocusEpicNode`, the epic's id and title) rather than being expanded into the epic's members —
unlike `rootCause.ts`'s `rootCauses`, built for a different view (the trace panel, bw-uczr.8) — and, carrying
no `unmet` of its own, is never walked past. A node already shown at a nearer hop (a diamond, or a genuine
dependency cycle) is not shown again and is not walked a second time, so a cycle costs nothing beyond not
repeating. `hops` is `clampFocusHops`-clamped to 1, 2 or 3 (`DEFAULT_FOCUS_HOPS` 2); each hop's nodes are
capped at `MAX_NODES_PER_COLUMN` (7), sorted by id, with the rest counted in that column's `more`. A hop with
nothing in it is left off rather than posted empty, so the walk can stop early on either side independently.
`DispatchView` gains `focus: FocusView` (`buildDispatchView`, `dispatchPanelModel.ts`), built from the
already-selected bead at the default hop count — no new host round trip. The page
(`webview/dispatch/focus.tsx`, `focus.css`) draws three bands, waits on / the centre / unlocks, each a row of
hop columns (far hop first on the left, near hop first on the right, so hop 1 always sits nearest the
centre); a node is the same `.row` card look every other view uses (colour never the only signal: an epic
node also gets its own dashed border, icon and "whole epic" word). Clicking a neighbour recentres on it
through the existing shared-selection channel (`onSelect`, bw-uczr.3); the bead left behind is pushed onto a
page-local trail (`pushFocusTrail`) so Backspace returns to it (`popFocusTrail`). Arrow keys move a highlight
across the board without recentring (`moveFocusHighlight`, a small left-to-right/top-to-bottom grid over the
view's own columns); Enter recentres on whatever is highlighted. All four — the walk, the cap, and both
keyboard functions — are pure and unit-tested without a host or a DOM.

**Mini-map keeps your place (bw-mysd.6).** The Map layout effect keys on a string of what the layout reads
(groups, beads, lines, classes), not on the `dependencies`/`minimap` objects, which are new on every post;
and it keeps the last layout drawn while the next computes instead of swapping in "Laying out the map…",
so a focused mark survives a bd refresh. Marks and Focus nodes carry `data-id` for `probeView`.

**Built (bw-uczr.9): the Focus mini-map, Map and List.** New pure `src/views/minimapModel.ts`:
`classifyMinimap(dependencies, centerId)` partitions every bead the shared slice (bw-uczr.3's
`DependencyView`) carries into exactly one of `focus` (the centre) / `upstream` (every bead reachable
by walking blockers, unbounded — unlike Focus's own hop-capped `walkWaits`, the mini-map is a map of
the whole model) / `downstream` (the same walk over dependents) / `other` (everything else); a bead on
both sides of a cycle lands in `upstream`, keeping the four classes a strict partition. `MINIMAP_SHAPES`
gives each class a shape token plus the List mode's own marker glyph (◀ upstream, ▶ downstream, ●
focus; `other` carries none — unmarked is the fourth state, not a fifth glyph never asked for) — colour
never the only signal (§5): upstream reuses the lanes graph's own "on-path" yellow, downstream its
"on-downstream" purple (`--downstream`), and each class also draws its own geometry (circle, the two
CSS-border triangles, square). `buildMinimapView` groups the classified beads by epic (Other last, same
order as `dependencies.groups`) for the List mode; `DispatchView` gains `minimap: MinimapView`
(`buildMinimapView(dependencies, selectedId)`, `dispatchPanelModel.ts`) — classification is host-derived
like Focus/Matrix, so the page never disagrees with them about which bead is which. The Map mode's own
geometry stays a webview concern, the same as `depGraph.tsx`'s own canvas: `layoutBeads`
(`dependencyLayout.ts`, already built by bw-uczr.2 for the Dependencies view's still-unbuilt beads level,
bw-uczr.5) lays out one small node per bead inside its epic's box, with the real cross-group edges,
loaded lazily through the same elkjs chunk both views now share
(`webview/dispatch/dependencyLayoutLoader.ts`, factored out of `depGraph.tsx` so the chunk is fetched and
cached once no matter which view opens first). `webview/dispatch/minimap.tsx`/`minimap.css` draw this at
a small fixed size (`MAP_W`×`MAP_H`) scaled down by a CSS transform, so the Map mode reads as a miniature
of the epics-level view rather than a second full-size graph; the List mode is a plain grouped list of
`.row` cards. `FocusPane` (`focus.tsx`) mounts `<MiniMap>` beside the existing board (`.focus-layout`,
dropping to a stacked column under the board's own 760px breakpoint); clicking a mark or a row recentres
Focus on it through the same shared-selection channel a neighbour column already uses. The Map/List
choice (`MinimapMode`, `restoreMinimapMode`) is page state `index.tsx` persists via `vscode.setState`
beside the centre and epic-column-width choices, not the mini-map component's own, so switching away from
Focus and back does not reset it. `scripts/demo/capture-dep-views.ts` reads `BW_DEP_MINIMAP` for the
Focus view only (`--minimap map|list`, needs `--bead` too — the mini-map, like Focus itself, draws
nothing without a centre) and clicks the mini-map's own toggle before the shot; the output filename gets
a `-map`/`-list` segment so the two runs' screenshots do not overwrite each other.

**Built (bw-uczr.8): the trace panel** (dependency-graph.md §3.1), beside the Focus view.
`src/views/rootCause.ts` gains `buildTraceView(model, centerId): TraceView`, built straight from
`rootCauses` (bw-uczr.1): the selected bead's own step and unlock counts, its root causes grouped
by whose move (unchanged from `rootCauses`), the whole epics it directly waits on
(`DispatchItem.epicWaits`, with titles), and the single fastest root cause to act on — the
lowest-hop cause that carries a verb, ties broken by the whose-move group order (`you`, `nobody`,
`notReady`, `system`, `outside`) then walk order; unset when nothing in the trace has a verb
(every cause is `system`/`outside`, which clear on their own). `DispatchView` carries it as
`trace`, alongside `focus`, from the same `buildDispatchView` call — one host round trip, same as
Focus. `webview/dispatch/trace.tsx`/`trace.css` (new) draw it as a column beside the Focus board
(`focus.tsx`'s `.focus-layout` wrapper, alongside bw-uczr.9's mini-map): the headline ("N steps from starting"), the
fastest cause with its button, each whose-move group as its own list (the group header is the
non-colour channel for whose move it is), the epic waits (the Focus view's dashed "whole epic"
look) and "unlocks N". **Acting in place amends a decision:** a root cause's button posts
`{type:'traceVerb', id}` to the host, which runs the exact command `rootCauses` found for that
bead's own state (`dispatchPanel.ts`'s `traceVerb`, looked up in `view.trace.causes` by id, never
trusting the page beyond the id the model last posted) — the same `VERB_TABLE` row its own context
menu would offer, even though the cause is virtually never the selected bead itself (see
[decision](../decisions.md#root-causes-are-acted-on-where-they-are-listed-2026-10-17-bw-pwtv),
which this amends from Peek's own "no verb buttons" for this panel only).

## 10. Seams (contracts at layer 1)

- **Snapshot → model is pure and total.** `deriveDispatch(snapshot, prefs): DispatchModel`. No
  I/O, no clock (`now` is in the snapshot), deterministic ordering (stable sort keys: rank,
  then id). All of the handoff's "Shared model" table lives behind this one function, so it is
  unit-tested without VS Code.
- **One read per change.** `SnapshotSource` is the only caller of `IssueBackend.list/ready` for
  dispatch surfaces. Existing panels keep their own reads until they are retired.
- **Webview protocol.** Host → page: `{type:'model', view: DispatchViewModel, ui: UiState}`,
  the full snapshot each time (tens to a few hundred beads; measure before diffing). Page → host:
  intents `{type, id?, ...}`. The host acts on an id **only if it is in the model it last
  posted**, and reads every other value (branch, worktree) from the bead (the inbox-panel rule,
  decision bw-wmkt). Nonce CSP, as in the existing panels.
- **Webview rendering.** The page is a separate esbuild entry (`dist/webview/dispatch.js`). It
  holds layout logic only (tile placement from the measured width, béziers, gold path) over
  the view model. Framework is a layer-2 decision. *Leaning:* Preact (small, JSX through the
  existing esbuild, close to the prototype's React-shaped logic) over hand-written DOM
  updates.
- **Writes go through DispatchActions → Launcher / backend**, which keep their read-back and
  serialization guarantees. The model never writes.
- **Backend-neutral sessions.** `SessionRegistry` exposes `liveSessions(): Set<beadId>` and
  events. A Gas City implementation (supervisor event stream) can replace it without touching
  the model.

## 11. Delivery slices

**Filed on 2026-10-05.** The epic is `bw-bhmc`, "Dispatch cockpit". The bead store is
authoritative; the list below is the pre-filing plan.
- Under `bw-zywh` (Lite v0), each blocking the demo `bw-rfyv`: footprint removal `bw-zywh.2`,
  sling record `bw-zywh.3`, `/bead` labelling and merge gate `bw-zywh.4`.
- Under `bw-bhmc`:
  - foundations: refresh `.1` (read-path-agnostic), model `.2`, sessions `.3`; snapshot adapter
    `bw-kyww` (moved in, blocked by spike `bw-gwze`; it no longer blocks `.1`);
  - trees and status: sidebar trees `.4`, needs-you `.5`, epics `.6`;
  - Dispatch panel: shell `.7`, graph `.8`, planner `.9`, epic map `.10` (related to `bw-1wr`),
    strip and walkthrough `.11`;
  - demo `.12`.

Each slice is small and leaves a usable state. 1–4 make the cockpit useful without the webview.

0. **Refresh path fix** (§13, R1–R3), before any new surface: one shared snapshot read, defer
   rather than drop events, fan out only on change, narrow the watch. It fixes today's panels
   too.
1. **Remove the built footprint enforcement** (C1). Without it, nothing can be launched.
2. **Model core.** Graph metrics extracted (queue stays green), `deriveDispatch` with the
   synthetic fixture: states (§4.1), gates (§4.3–4.4), rank, ledger, needs-you.
3. **Sessions + snapshot + store.** Registry extracted with re-association on activation (spike
   on terminal persistence first), `SnapshotSource`, `DispatchStore`.
4. **Sidebar Queue + Sessions trees, Start Next / Start Bead… / Attach.** The first usable
   cockpit. The queue tab is retired here if Q9 = yes.
5. **Needs-you tree + badge + status bar + notifications.** The inbox tab is demoted.
6. **Epics tree, grouped into priority bands, + rank-mode toggle + "Set Epic Priority…" / Focus
   commands.** Moving an epic writes its bd priority.
7. **Dispatch panel shell:** the dispatch bar, slot and parked strips, the bead-panel column, and
   theming / width breakpoints.
8. **Bead graph (skill tree)** with the unblock path. The graph tab is retired here.
9. **Slot planner + batch sling** (per-bead refusal reporting).
10. **Epic map.**
11. **Sidebar dispatch strip** (WebviewView) **+ walkthrough + `repository.path`.**
12. **Demo** (the epic's last child).

## 13. Scale: measurements and design rules

**Line contrast (bw-tzap.3).** Connection lines (`.edge`, `.dep-edge`, arrowheads, junction and end dots), edge labels
and group/lane borders in the Graph and Dependencies views reach 3:1 against the canvas (WCAG 1.4.11). `--edge` is
`color-mix(in srgb, var(--vscode-foreground) 70%, transparent)`, not the handoff's faint `editorIndentGuide-background`
(rev-4's `#c2c2c2` is ~1.7:1), so it holds over both the sidebar-coloured Graph canvas and the editor-coloured
Dependencies canvas; a lit line is `--fg` at 1.8px and the critical path stays orange at 3px. The Graph's `.lane` border
is 2px because that canvas is drawn at 2x and shown scaled down. `npm run demo:dispatch-contrast` samples rendered pixels
in Light Modern and Dark Modern and fails below 3:1 (before: 1.08–1.56; after: 4.40–6.00).

Measured 2026-10-04 on machineTranslate's store (`~\source\jastudy`, bd 1.2.2,
Windows; 908 issues, 295 open work items, 74 open `blocks` edges, 65 bead worktrees under
`.beads/worktrees/`). The 5× and 10× rows clone that store with renamed ids.

| cost | measured | consequence |
|---|---|---|
| any `bd` call (`list`, `list --all`, `ready`, even `show` of one bead) | **0.76–1.06 s** each (0.25 s in this repo). Output size barely matters: `list --all` = 5.6 MB in 0.81 s | the **number of bd invocations per refresh** is the cost, not data volume |
| concurrent `bd list` | 2 → 1.26 s, 4 → 2.55 s, 6 → 3.44 s wall | calls mostly serialize. Our reads also slow the parallel agents' own `bd` calls |
| `JSON.parse` of `list --all` | 19 ms | negligible |
| full derivation (closures, eff priority, rank), prototype algorithm | 0.7 ms (1×), 2.6 ms (5×), 4.7 ms (10×) | negligible on real graphs |
| same, worst case: a 3,000-deep chain | 541–782 ms | per-bead closures are O(n²) on pathological graphs. Real stores are sparse. Guard, don't optimize |
| slim view model (id, title, priority, type, status, labels, parent) | 0.06 MB (1×), 0.64 MB (10×) | one full post per change is fine. Never ship descriptions in it |
| largest graph to draw | "No epic" = 101 open items. The largest real epic is 18 | the per-epic graph is bounded. "No epic" needs grouping or paging |

**What the build did per `.beads` change, with every panel open, before the Dispatch store
consolidation** (verified in code at the time; the Queue and Graph panels it names,
`queuePanel.ts`/`graphPanel.ts`, no longer exist as separate files -- both now share one
`DispatchStore` read, `store.ts`/`snapshot.ts`, and are not re-measured here):
the Issues tree, Issues list and Inbox each call `list` through the provider. The Queue
calls `ready` + `list`, and the Graph calls `list`, both directly on the backend.
Each open bead tab calls `show` ([beadPanel.ts:69](../../src/views/beadPanel.ts)). That is
**7 + (open bead tabs)** `bd` calls, about 4–6 s of serialized wall time at machineTranslate
size. Separately, the provider **drops** file events while one of its reads is in flight and for
1.5 s after (`issuesTree.ts:71-73`, a file since removed by bw-nzzt.3). The decision behind that
accepted "an external write inside the window is missed" when reads were fast
([decisions/product.md](../decisions/archive/product.md), bw-1vx.3). At 0.8 s per read, with agents
writing in parallel, that window is open most of the time. The result is a view that goes stale
until the next event. *Suspected, unverified:* reads made outside the provider (Queue, Graph,
bead tabs, and the stall monitor's `list` every 60 s,
[stallAdapters.ts:74](../../src/dispatch/stallAdapters.ts)) rewrite `embeddeddolt` files without
opening the provider's quiet window. That can trigger extra refresh rounds.

**Superseding note (2026-10-05).** Decision
[bw-eyrh](../decisions/archive/product.md#read-path-embedded-bd-plus-export-snapshot-not-a-dolt-server-2026-10-05-bw-eyrh),
made in parallel with this page, has views read bd's **exported JSONL snapshot** (1.4 ms,
refreshed by bd after its own writes with `export.auto`) instead of spawning `bd list`. Follow-up:
`bw-kyww`. So `SnapshotSource` should be built on that adapter. R1 then costs milliseconds, not
0.8 s. R2's drop window can go, because reading the file does not touch `embeddeddolt`, so our
reads cannot re-trigger the watcher. R4 narrows to watching the snapshot file plus the safety
poll. R3, R5 and R6 stand. The rules below are as first written, against spawned `bd`.

**Second note (later on 2026-10-05).** Spike `bw-gwze` reopens `bw-eyrh`: Phase 0 must support
embedded, local-service and remote-service Dolt, and the read path (spawn, snapshot or pooled
SQL) is its question 5. So R1, R3, R4 and R5 are built now, read-path-agnostic, behind
`SnapshotSource`'s read interface (`bw-bhmc.1`). R2 waits for the read-path decision (`bw-kyww`,
which is blocked by `bw-gwze`).

**Third note (bw-kyww, built).** The read path is settled: the export snapshot when `export.auto`
is on, spawned `bd` otherwise, and R2 is built as defer-not-drop (an event during or just after a
read is never dropped; a confirming read that finds nothing new does not chain). Spec:
[architecture.md](architecture.md#reading-the-export-snapshot-bw-kyww). One departure from the first
note above: the snapshot does not remove the quiet window's reason in every setup, because the
spawned fallback does touch `.beads`.

**Design rules**

- **R1 — One read per change, shared by every surface.** `SnapshotSource` runs a single
  `bd list --all --json` (0.8 s at this size), single-flight: a change during a read schedules
  exactly one trailing read. Detail views read the bead from the snapshot, which already carries
  the full text, instead of calling `show`. The stall monitor takes its running beads from the
  snapshot. No surface calls `bd` for display. Target: **≤ 1 bd call per refresh**, about
  0.8–1 s from change to screen at this size.
- **R2 — Defer, never drop.** Replace the drop window with: events during or just after our own
  read mark the snapshot *possibly stale*. One confirming read runs after the window, and it
  publishes only if the output changed (R3). This stops our own reads from looping, and it no
  longer loses an agent's write. A **slow safety poll** (default 60 s, which replaces the stall
  monitor's separate `list`) catches writes that touch no watched file. `bd label add` and
  `bd dep add` touch none (decision bw-1vx.3). A short spike measures watcher latency and which
  `embeddeddolt` files reads touch versus writes, to set the window from data.
- **R3 — Fan out only on change.** Hash the raw `list` output. If it is unchanged, nothing is
  re-derived or re-rendered. If it changed, derive once, then each surface compares its own
  slice: a tree fires `onDidChangeTreeData` only for changed nodes, and a webview receives a post
  only if it is visible and its view model changed. Hidden webviews re-render from the store when
  shown.
- **R4 — Narrow the watch.** Watch `.beads/*` (top level) and `.beads/embeddeddolt/**`, not
  `.beads/**`. Today the recursive watch includes 65 full worktree checkouts in machineTranslate,
  and every build or test file event in an agent's worktree is delivered to the extension host
  just to be filtered out by a regex ([extension.ts:28-32](../../src/extension.ts)). With 5–10
  parallel agents building, that is the largest avoidable event stream.
- **R5 — Bound the work per frame.** Derivation is pure and runs once per change. Cap closure
  work by using memoized effective priority over a condensed DAG if a store ever trips a 50 ms
  budget (log a warning; don't pre-optimize). The webview draws one epic, or a paged "No epic"
  grouped by type, and the candidate table's top 18. The Queue tree shows the top 50 with "show
  more". Epic children load lazily.
- **R6 — One window, one reader.** Each VS Code window has its own extension host and would run
  its own reads. Two windows on one repo double the load. Accepted for now and stated in the
  docs; revisit if it is common.

Expected effect at machineTranslate size with every surface open: from about 7+N serialized
`bd` calls (4–6 s, plus missed updates) to 1 call (about 0.8 s). Only surfaces whose data
changed re-render.

## 14. Deferred to layer 2

Tile layout algorithm and edge routing; view-model shape per widget; keyboard navigation and
accessibility of the graph; notification policy; Gas City session source; metric sampling store;
performance budget at 1000+ beads. (Epic picker drag-reorder is built: bw-1wr.8, §9.)

**Built (bw-1wr.12): panel state across a window reload.** The Dispatch panel keeps the shared
selection and its tab (Now / Dispatch; the epic focus it once kept was removed in bw-dmsk, and a save that carries one is read back without it); the
Planning panel keeps its tab, Include closed, the sort and the Goal-back target. The host keeps
them in `workspaceState` (`beadweaver.dispatch.viewState`, `beadweaver.planning.viewState`),
not the page's own `vscode.setState`: there is no `WebviewPanelSerializer`, so a reload closes
both panels and the page's state goes with them. The panel saves on every post and on each
page change (`viewState` / `setTab` messages), and reads the copy back once, against the first
model it has: `restoreDispatchState` / `restorePlanningState` (`src/views/panelState.ts`, pure,
unit-tested) check it part by part and drop a bead, epic or target that no longer exists
without a word. The page gets its part as a one-shot `restoreView` before its first model. A
selection or focus the trees already made this session is not overridden. Still page-only
(lasting as long as the panel): the centre view, the mini-map mode, the collapsed epics and zoom.

## 15. Why section: per-call cost evidence (bw-uzkw.2)

The bead panel and the decision screen each render a **Why** section below the Bill (headed **Costs** on screen since bw-xjhp.4; on the decision page the Why section appears only once *Explain the cost* has been pressed there or a `cost_explanation` is stored, and that button is a small control on the Costs heading)
([beadPanelHtml.ts](../../src/views/beadPanelHtml.ts), [decisionHtml.ts](../../src/views/decisionHtml.ts)),
extending rather than replacing it: the Bill stays the self-reported snapshot
(`dispatch_usage`, `docs/design/conventions.md#bill`); the Why section is the reconstructed,
per-call evidence behind that number — cumulative cost, model and thinking split, the top five
tool calls by context added, turns per tool, idle time, how many sessions and retries the bead
ran, and spend before the bead branch's first commit.

**Data source.** `whyOf` ([bill.ts](../../src/dispatch/bill.ts)) is a pure function of two inputs
the view is handed, never read from disk itself: one `CostTimelineResult` per session the bead
ever ran (bw-uzkw.1's `readCostTimeline`, over that session's transcript —
[views/sessionOutput.ts](../../src/views/sessionOutput.ts) `transcriptPath`) and, optionally, the
bead branch's first commit time. Both panels read them on every render since bw-uzkw.4
(`whyReadsOf`, [costExplanation.ts](../../src/dispatch/costExplanation.ts), through
[whyHost.ts](../../src/views/whyHost.ts)): every `.jsonl` in the bead worktree's project
directory, oldest first (the same directory rule `/explain-cost` reads,
[conventions.md](conventions.md#cost-explanation-bw-uzkw3)) **minus the investigation's own
transcript**, which would otherwise count the explaining as part of the bead's cost; and
`first_commit_at` (stamped by the merge queue, so only once a bead has landed). A bead with no
worktree recorded, or no transcript there, still shows "No per-call cost data available."

**Reconstruction rule (AC2).** Each session's `CostTimelineResult.aggregates` carries its own
`reconstructedTotalUsd` (the sum of its priced per-call entries) and, only when its transcript
closed out with a `cost-state` row, a `reportedTotalUsd`. The bead-wide reported total is only
ever shown when *every* session has one; one session still missing its cost-state row (killed,
still running, or from before this epic landed) falls the whole bead back to the reconstructed
total, labeled "reconstructed from calls" — never a total that silently drops a session's
unclosed spend. When both totals are known and differ by more than 5% (relative to the larger of
the two), both are shown side by side rather than picking one silently.

**Version-drift risk.** The transcript format is Claude Code's own and undocumented; a future
build may write an assistant row shape `readCostTimeline` does not recognise. When that happens
for any one of the bead's sessions, `whyOf` reports the whole result `{ kind: 'unreadable',
version }` — never a partial breakdown over the sessions that did parse, since a format a build
cannot read is a reason to say so, not to show numbers that silently omit a session the reader
has no way to know is missing. The Why section then shows "cannot read this transcript version
`<v>`" and nothing else; the Bill section, which reads only bead metadata, is unaffected.

**Every dollar figure (AC3)** in the Why section, like the Bill's, is a list-price estimate; the
section's standing copy also names the 5-hour/7-day capacity window as the actual binding
constraint on a Pro/Max plan, not list price -- the standing rule stated on the bw-uzkw epic
itself (Anthropic's own docs call the session cost "isn't relevant for billing" there; bw-hjrn is
the capacity-meters epic that models the window this section points at).

**The Bill of a plan-only bead (bw-stxq.2).** A bead whose `billing_mode` is `plan` shows no dollar
charge in the Bill, since the user paid none: it shows its **Share of the week** and **Share of the
5-hour window**, its tokens at the rate `capacityCost.ts` learned from the capacity reading history
(split by token share), each with its basis count ("about 4% (based on 5 beads)"). The share is a
guide, not an account (bw-erbt): it is the bead's tokens times a rate, as a share of the period's
maximum (meter points on the 0-100 scale).

*The kept rate.* Whenever `periodCost` learns a rate from `MIN_CAPACITY_COST_SAMPLES` or more beads,
[keptRate.ts](../../src/dispatch/keptRate.ts) keeps it, per period, in `kept-rate.json` in the
extension's global storage beside `capacity-history.jsonl` (per VS Code profile). When the recent
readings give no rate (a new project or machine, a quiet week, the demo workspace, which keeps no
history) the kept one stands in, so the Bill has a figure most of the time. A newer learned rate
always replaces it: that is how a plan or limit change is followed, with no detection of the change
(a rate of zero, the meter not moving, is shown but never kept). A take gets its figure from a
seeded `kept-rate.json`, not from readings.

*The stored share.* At the session end that records `dispatch_usage` (`SessionEndChain.endSession`),
a `plan` or `plan+extra` bead also gets `dispatch_plan_share`: its share of the week and of the
5-hour window at that moment's rate. The Bill shows the stored figure; a later rate (a plan change)
never rewrites a finished bead's. A bead finished before bw-erbt has none stored and is computed from
the current rate when shown. The bead panel, the decision screen and the Scope ask screen show the
same figure (the same `billSection`, with the same resolved rate).

*Calibrating.* With no rate ever learned and none kept, and no stored share, each row reads
"calibrating". "not enough readings" is not a Bill state. The list-price figure survives only here in the Why section, as call
evidence, labelled "at API rates, not what you pay". API and plan + extra usage Bills are unchanged by
this rule (bw-stxq.8 and bw-stxq.4 own theirs). *(Not built: weighing the share against a per-model
weekly window when that is the tighter limit.)*

### 15.1 Explain the cost: the judgment half (bw-uzkw.4)

**Display.** When the bead carries a well-formed `cost_explanation`
([conventions.md](conventions.md#cost-explanation-bw-uzkw3), written only by `/explain-cost`), the
Why section **leads** with it, above the numbers
([costExplanationHtml.ts](../../src/views/costExplanationHtml.ts) `explanationBlock`, shared by
both panels): an **opinion** badge, the text, one line per cause (its summary, turns, tool calls,
tokens and estimate) each with a **View output at turns a-b** link, and what the investigation
itself cost -- its own transcript's `cost-state` total, read with `readCostTimeline` like any
session's ("reconstructed from calls" without one; "its transcript was not found" when it is in
neither the worktree's nor the workspace root's project directory). A cause link opens the
read-only output view ([sessionOutputView.ts](../../src/views/sessionOutputView.ts)) on the
transcript file the cited turn falls in -- `turn_range` counts across `rows_covered` in order, so
turn 9 of 8 + 2 is turn 1 of the second file (`locateTurn`) -- scrolled to that turn's first line
(`lineOfTurn`, the same turn rule as the kit's `countTurns`) instead of following the end. The page
posts only the cause's index; the host resolves it against a fresh read.

**No explanation.** Missing, malformed -- anything `validateCostExplanation` would have rejected,
including a turn past the rows read -- or after a refused launch: one line ("No explanation yet.",
"...could not be read.", or "No explanation: `<refusal>`") and an **Explain the cost** button. The
numbers below are identical in every case; `cost_explanation` is hidden from the bead panel's raw
Metadata table.

**The action.** Explain the cost (the button on both surfaces, and the palette command
`beadweaver.explainCostBead`, any bead) goes `DispatchActions.explainCost` -> `Launcher.explainCost`:
dispatched, manual and merged beads alike, one interactive `claude "/explain-cost <id>"` in a
visible terminal, in the bead's worktree when it still exists, else the workspace root. Refused
with Connect's own reasons -- `session-shown` (Actions) and `session-live` (Launcher, the same
message with "Explain the cost" for "Connect"). It writes nothing; the panels re-render on the
store's change event when the investigation's writer lands the metadata. Nothing in the extension
calls a model.

**Why `connect`, not `open`/`startProcess`.** The bead description named the launcher's
`open`/`startProcess`. Both register the terminal or process as *the bead's own session*: its end
runs the session-end chain (push, verify, retry), and in terminal mode a needs-merge bead's
handoff already being written would end it at once -- an investigation finishing would re-verify
the bead it only read. `connect` is the launcher's existing unregistered visible terminal
(Connect's), whose end triggers nothing. Consequence of the live-session refusal: a terminal-mode
dispatched bead keeps its session alive, hidden, until it lands (bw-eptd.2), so on its decision
screen Explain the cost is refused until then; after the merge, or for a background-mode bead, it
runs.


## Checks view (bw-caxn, renamed and given Open Log in bw-ubrt)

A native tree, **Checks** (formerly Background Runs), below All Beads in the Beadweaver sidebar, lists the test-slot runs no
session owns, under the names the user sees ([checks.md](checks.md#words)): **Build and tests**, **Re-check**,
**Scheduled check** (interval, cron, condition, manual and full-pass runs), **Post-merge check** (shadow and post-merge runs)
and **Main baseline**, plus **Culprit search** (classes other than `session`). **Open Log** (the row's click, and its context
menu) opens the run's full log ([checks.md](checks.md#open-log-bw-ubrt)); every view's overflow menu, the Dispatch view's
icon row and the palette reach it too, asking which check (bw-tcqa). Model `src/views/backgroundRunsModel.ts` (pure), reader `src/dispatch/backgroundRuns.ts`, tree
`src/views/backgroundRunsTree.ts`, polled every 3 s.

- **Running**: kind, bead, tier or command, elapsed. Source: the project's `slot-<n>.lock` files in the machine's test-slot
  directory (`scripts/test-slot.js` now also records `beads` and `command` in a lock/wait file; display only).
- **Waiting**: a `wait-*.json` file; the row names the holders it is behind and the queue rule (`testSlotWaitView`).
- **Finished**: the last six hours of `runs.jsonl` (retention settled here: 6 h, newest first; session runs excluded), with
  result and duration.
- **Failures**: each failing test of a red run is *already red on main* (an open red-main bead's `red_main_test` names it, or
  the previous run of that tier failed it) or *new with this bead*.
- **Notification**: one warning per finished run with a new failure, naming bead and test; none when all are already red.
  The first poll after activation only records what had finished, so opening the window is silent.

Demo: `npm run demo:background-runs` (docs/demos/bw-caxn/).

## Revert… (bw-jktu)

A Done row (a closed bead) in Active Beads offers **Revert…**, as does the command palette; the handler refuses a bead without `merged_commit` (`canRevert`). It asks for a reason (prefilled from the last `review_rejection`), then in one action creates the revert bead for the merge queue and reopens the bead blocked on it, so it is not dispatched before the revert lands. Sidebar-only: the Dispatch panel shows no row for a closed bead. A conflicting revert is reported and nothing is created. Metadata: [conventions](conventions.md#revert-and-its-metadata-bw-jktu).
