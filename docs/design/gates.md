# Gates: where work is checked on its way to `main`

*(Today's behaviour is documented below and is built. Everything under "Vocabulary" that has no
"today" counterpart, and every later section this epic adds, is **(not built)**; epic
bw-uvke builds it one child at a time. Written by bw-uvke.17, the epic's G0.)*

This page is the one place that answers: **between "plan" and "closed", where is a bead's work
checked, who decides, and can I change it?** It states what the code and spec do *today* before
anything is drawn or made configurable, so the gates the rest of the epic adds are measured
against a fixed baseline. Per [verification.md §1](../verification.md#what-the-claim-is-about-is-a-second-axis),
a table here proves what the cited sites say; it does not prove the system behaves that way.
Every row cites `path:line`; a line range is the span read.

## Vocabulary

The words the rest of the epic uses. Each is a definition, not yet a feature.

- **gate**: a point in a bead's life (a checkpoint below) where a set of checks decides whether the
  work may proceed. A gate holds entries `{validation type, mode, when}`. Today no gate is
  declared as such; each checkpoint is hard-coded across the code sites in the table. The word
  "gate" is also used on screen and in code for other things (the merge guard `merge-gate.js`,
  `gateCommands`, `beadweaver.dispatch.gateLabels`, the capacity gate): those are *parts* of
  checkpoints, and bw-uvke.15 gives them their own words.
- **mode**: how strictly a gate's entry checks, i.e. who must say yes and when. Four values:
  *human-before* (a user approves and the work waits), *human-after* (the work proceeds, then a
  user reviews it later), *sampled* (a user reviews 1 in N), *automatic* (a deterministic or AI
  check decides alone). Today's modes: Ready to merge is human-before; every deterministic check
  is automatic; the Merge gate also supports human-after (bw-uvke.9) and sampled (bw-uvke.7).
- **validation type**: what kind of check an entry runs. Four values: *deterministic check* (a
  command from the existing [validations table](conventions.md#validations-one-declared-table-bw-djaj),
  never a second list), *user judgment* (`[review]` criteria, screenshots, demos), *AI review* (an
  independent Claude pass), *decision review* (a user reads a decision-log entry). Today only
  the first two exist.
- **area**: a named part of the product, defined as a set of path globs and/or labels, so a gate
  can say "bugs in docs" or "anything under `kit/hooks`". Today the nearest thing is the kit's
  `components` list (`.claude/kit/config.json:11-29`), which maps paths to a spec page and gates
  nothing.
- **layer**: where a setting lives, resolved most-specific-wins: user, then project (checked
  in), then local, then bead metadata, with the project layer able to lock a minimum. The three
  settings layers are named as Claude Code names its own (user, project, local; bw-egej.4). Today the
  layers are VS Code user and workspace settings plus the per-project file outside the repo
  (`src/settings/projectSettings.ts:21-69`); no gate setting exists in any of them.

### Names the user sees (bw-htgz)

The Gates diagram ("Inside the gates: what is checked, and when") names each gate and check. Use these
names in every screen, notification, question and report to the user, and in docs written for the user.
The internal names on the right stay in code, settings keys and the event log. Do not show them to the user.

| Name the user sees | What it is | Checkpoint | Internal name |
|---|---|---|---|
| **Plan gate** | The user approves the bead before work starts. | C1 | `bd-create-guard` (id, criteria) |
| **Launch gate** | Beadweaver makes the bead branch and starts the session. | C2 | sling, eligibility, capacity gate |
| **Session** | The agent does the work and decides which checks to run before handing off. | C3, C4 | session, handoff |
| **Merge gate** | One gate holding a chain of checks. The examples below are one setup. | C4 to C7 | — |
| ↳ **Build and tests** | Beadweaver runs the merge checks on the bead merged onto the target. | C4, C5 | verify (`src/dispatch/verify.ts`), the rerun step, `gateCommands` |
| ↳ **AI review** | A different agent reviews the work. | C5 | `src/dispatch/aiReview.ts` |
| ↳ **Approval** | The user decides. Optional. | C6 | Ready to merge, the human-before mode |
| ↳ **Re-check** | Beadweaver checks again on the latest target, then merges. | C7 | the merge queue's re-verify (`src/dispatch/mergeQueue.ts`), `queueRerun`. It also [compares what is outside the worktree again](conventions.md#changes-outside-the-worktree-bw-dhns1), which lists and never refuses |
| **Approval** (after merge) | The user reviews work that already landed. Optional. | C8 | the human-after mode (bw-uvke.9) |
| **Close** | The bead closes. | C9 | close guards |
| **Scheduled checks** | Checks on the target branch, on a timer or after several changes, so one run covers several beads. | C8 | on a timer: `cooldown`/`cron`/`condition` validations, `intervalCommands` (`src/dispatch/intervalChecks.ts`); after several changes: `pass` validations, the "full pass" (`src/dispatch/fullPass.ts`) |

A failing Scheduled check files a red-main bead. Under `onPostMergeFailure: revert`, the revert landing
re-opens the bead that caused it (`applyRevertReturn`, `src/dispatch/reconcile.ts`). Under `fixForward`, the
red-main bead becomes the fix bead instead.

Words to keep away from the user: "full pass", "interval checks", "shadow runs", "re-verify", "rerun" and
"post-merge gate". Each one names something in the table above.

## Today

### The lifecycle, with its checkpoints

Ten checkpoints (C1-C10); the dotted edges are where work is sent back rather than forward.

```mermaid
flowchart LR
  C1["C1 Plan<br/>user approves in chat<br/>create-guard: id, AC"]
  C2["C2 Launch<br/>eligibility, pools, cap,<br/>capacity ask"]
  C3["C3 Session<br/>permission rules, hooks,<br/>asks"]
  C4["C4 Handoff<br/>handoff validated,<br/>evidence per criterion"]
  C5["C5 Verify<br/>merge, rerun, test integrity"]
  C6["C6 Ready to merge<br/>user: Merge / Reject"]
  C7["C7 Merge<br/>queue re-verify, squash,<br/>landed-tree check"]
  C8["C8 Done<br/>post-merge and interval<br/>validations, red main"]
  C9["C9 Closed<br/>close guards"]
  C10["C10 Epic close<br/>user types confirm"]

  C1 --> C2 --> C3 --> C4 --> C5 --> C6 --> C7 --> C8 --> C9 --> C10
  C5 -. "failed: back to session<br/>(verifyRetries), else Waiting on you" .-> C3
  C6 -. "Reject with reason" .-> C3
  C7 -. "conflict / tests fail<br/>(mergeFixRetries)" .-> C3
  C7 -. "main red the same way" .-> P["Parked"]
  P -. "main moved" .-> C7
  C8 -. "red main: revert or<br/>fix-forward bead" .-> C1
```

### The checkpoints

Columns: **what is checked** (deterministic validations and their trigger, `[review]` criteria,
demos, decisions, permission asks, guards); **who decides** (user / agent / automatic); **when**
(before or after the work proceeds past that point); **enforced** (cockpit routing, merge queue,
launch permission rules, kit hook, or prose only); **configured today** (the settings key, or
"fixed").

| # | checkpoint | what is checked | who decides | when | enforced | configured today | cites |
|---|---|---|---|---|---|---|---|
| C1 | **Plan** (`/plan-epic`, planning chat, `bd create`) | 1. The plan is shown whole, then confirmed once: duplicates, cross-epic shape, footprint and conflict set are checked by the command before anything is created. 2. `bd create` is denied without a conformant `--id` and a non-empty `--acceptance`. 3. There is no draft step: the user's yes in the planning chat is the only approval, and a leftover `draft` label still holds a bead. | 1, 3: user. 2: automatic. | Before any bead exists (1, 2); before any session starts (3). | 1, 3: prose (the command's wording; the chat). 2: kit hook (`bd-create-guard`). | 2: `idFormat` in `.claude/kit/config.json` turns the id check on; the acceptance check has no switch. 1, 3: fixed. | `kit/commands/plan-epic.md:2`, `:5-8`; `kit/hooks/bd-create-guard.js:70-83`; `docs/decisions.md:435-440` |
| C2 | **Launch** (Start, Start & show, Start Epic, the wait queue) | 1. Eligibility: no `human-only` / `dispatch-*` / retired `draft` label, every `pool:*` label has a free unit, the bead has acceptance criteria (without them it is flagged for the user, not launched). 2. Session cap and other launch refusals (`cap`, `not-ready`, `store-unsafe`, `config-blocked`, `branch-checked-out`, `command-shadowed`). 3. Held-out labels from `gateLabels` (`needs-design`, `needs-decision`). 4. Capacity gate: a *queued* bead is not started if it would push the 5-hour window or week past its reserve; one Needs You row asks Continue / Continue just this one / Hold until reset, and no answer means hold. 5. Dependencies in the worktree are repaired before the session starts. | 1-3, 5: automatic. 4: user, when asked. | Before the session exists. | Extension host (`Launcher`, wait queue); `bd ready` query for blocked beads. | `beadweaver.lite.maxSessions` (8), `beadweaver.pools`, `beadweaver.dispatch.gateLabels`, `beadweaver.capacity.windowReservePercent` / `weekReservePercent`. The eligibility rules themselves: fixed. A bead slung directly with a free slot skips 4. | `src/dispatch/eligibility.ts:130-152`; `src/dispatch/launcher.ts:90`, `:399-420`; `package.json:493-508`, `:539-552`, `:558-567`; `src/dispatch/waitQueue.ts:280`; `src/dispatch/capacityGate.ts:105-111`; `docs/design/conventions.md:487-575` |
| C3 | **Session** (the agent working) | 1. Launch-scoped permission rules: `git push`, `git merge` are denied (a deny beats any allow), `bd close` asks or runs per [the Close gate](#the-close-gate-bw-kcwr), and the merge gate and close guard ask the user, naming the close reason and the work left behind, before a close that would leave unmerged commits or uncommitted changes (bw-kmdx); read-only git, `git add`/`commit`, `bd show/list/ready`, the handoff script, `npm`, `node --test` and the configured verify/allowed commands run without asking; edits are allowed only inside the bead's worktree; anything else *asks the user* in the session's terminal. 2. `PreToolUse` hooks on every Claude session in the repo: merge guard (queue-only), close guard, create guard, process-kill guard, forbidden-actions guard (force-push, rewrite-pushed, visibility, publish, rebase-on-bead), repo/store/claim guards, no-progress backoff. 3. Stop is blocked while the session owns an open bead. 4. Decision-log edits: each new entry must carry Rule, Why, Rejected, Kind, Applies to, Revisit if. 5. A candidate decision the bead does not name, a contradicted premise, scope the bead did not cover: the session must ask the user and wait. The user decides, agent drafts, Merge approves: an entry the bead names is written without asking, and an asked one is written once answered. | 1-4: automatic (the user answers an ask). 5: agent decides whether a question applies, user answers. | During the work; each check refuses the action before it happens. | 1: launch permission rules. 2-4: kit hooks. 5: prose only (the `bw-dispatch` command text). | `beadweaver.lite.allowedCommands` and `verifyCommands` (migrated into the project settings file) widen 1. `forbiddenActions` in `.claude/kit/config.json` chooses which of 2's forbidden-actions rules are on. `BW_QUEUE_ONLY` (on) in `.claude/settings.json`. The rest: fixed. | `src/dispatch/permissions.ts:14`, `:23`; `docs/design/conventions.md:1556-1603`; `.claude/settings.json:1-110`; `.claude/kit/config.json:5`; `kit/POLICY.md:203-241`; `kit/hooks/bd-stop-guard.js:4-25`; `kit/hooks/bd-decisions-guard.js:4-20`; `.claude/commands/bw-dispatch.md:63-80`, `:132-145` |
| C4 | **Handoff** (`handoff.js`; `bd-submit.js` for a manual `/bead` session) | The handoff JSON is validated before anything is written: `outcome`, `summary`, `tests_touched` (each with a reason), one `ac_evidence` entry per acceptance criterion, a `check {command, exit}` on any criterion that names a command in backticks, a `review` pointer on every `[review]` criterion (and on no other), and no `decision` on a `done` handoff. A `done` handoff is refused unless the worktree is clean and the branch has a commit beyond `main`. Rejected, nothing is written. A `[review]` criterion needs the pointer to exist, not to be true. | Automatic (the agent supplies the evidence; the script judges its shape). | Before the bead leaves the session (the write moves it to Verifying). | Handoff scripts (`kit/hooks/lib/handoff.js` is the one implementation both use). | Fixed. Manual sessions opt in to Submit with `submit` in `.claude/kit/config.json`. | `kit/hooks/lib/handoff.js:131-192`; `kit/hooks/bd-submit.js:84-92`; `docs/design/conventions.md:870-956` |
| C5 | **Verify** (after the handoff, before Ready to merge) | Run by the dispatcher in a temporary checkout of the integration ref with the branch merged in, never in the session's worktree: 1. `handoff` present and `done`. 2. `acceptance`: an `ac_evidence` entry per criterion, none not met (`[review]` criteria are only *counted* as awaiting review). 3. `merge`: the branch merges onto the ref without conflict. 4. `rerun`: the project's configured build and test commands (empty means verify fails). 5. `test-integrity`: no deleted tests, no new skip/only markers, no `tests_touched` without a reason. 6. `stealth-leaks` (Stealth repos only). | Automatic. | After the session's handoff, before the bead can reach Ready to merge: no bead reaches `dispatch-needs-merge` until it passes. | Extension host (`verifyBead` / `checkBead`; the reconciler's `verifyOwed` is the trigger). | `beadweaver.lite.verifyCommands` (migrated to the project's `gateCommands`, or a `validations` entry with `on: bead.merge-gate`); `beadweaver.lite.verifyRetries` (1; 0 turns the send-back off). The five checks themselves: fixed. | `src/dispatch/verify.ts:763-840`, `:590`, `:693`, `:821`; `src/dispatch/reconcile.ts:219`; `src/dispatch/retry.ts:153`; `package.json:515-520`, `:683-689`; `docs/design/conventions.md:957-976` |
| C6 | **Ready to merge** (`dispatch-needs-merge`) | The user reads the handoff summary, each criterion with its `ac_evidence`, the verify result, the `[review]` table with each criterion's review pointer, the demo media under `docs/demos/<id>/`, and the diff (a separate verb). They choose **Merge**, **Merge…** (panel plus confirm), **Reject with reason…** (recorded as `review_rejection`, session brought forward), or **Accept and defer** (a `[review]` criterion becomes a follow-up bead). Merge writes `review_approval` for the `[review]` criteria and reads it back before queueing. A bead whose verify failed with `checks-failed` can be queued by **Merge with override** only after naming the failed checks and a reason (`verify_override`); `handoff` and `merge` failures cannot be overridden. | User. | Before the merge queue touches the bead. | Cockpit routing (`BEAD_MENU`, `package.json` menus, `DispatchActions`). | Fixed. No setting makes a merge automatic: the `auto` merge mode is designed and not built. | `src/dispatch/actions.ts:468-481`, `:495-525`, `:531-542`, `:566`, `:607`; `docs/design/conventions.md:1176-1227`, `:1714-1733`; `src/dispatch/demoMedia.ts:25-30`; `package.json:908-912` |
| C7 | **Merge** (the merge queue) | One bead at a time, in order: 1. every `[review]` criterion is in `review_approval`, else Stuck; 2. origin's copy of the branch holds nothing the local branch never had; 3. in Stealth, a pull request can be opened; 4. the verify checks run again against a freshly fetched `origin/main`, except each required validation that already passed on the exact merged code (see "Re-check reuses a validation's kept result"); 5. if the only failures are tests that already fail on `main`, the bead is **parked** until `main` moves; 6. a merge conflict or post-merge test failure goes back to the bead's own session, and a changed diff returns to Ready to merge for re-approval; 7. squash, push (never forced), kit reinstall when `kit/` changed; 8. the squash's tree must equal the tree that was tested, else Stuck with the commit kept. | Automatic. The user is asked only when the bead goes Stuck / Waiting on you. | Before the commit reaches `main` (1-7); just after the push, before the close (8). | Merge queue (extension host); `merge-gate.js` denies the same routes to any agent. | `queueRerun` (`whenChanged` skips the rerun on an identical tree, and each required validation that already passed on the merged code; `always` runs everything), `mergePath` (`queue` or `pr`) in the project settings file; `beadweaver.lite.mergeFixRetries` (2), `mergeLandRetries` (3), `mergeBatchSize` (1). Steps 1, 2, 4-8: fixed. | `src/dispatch/mergeQueue.ts:687-691`, `:704-717`, `:719-732`, `:734-759`, `:765-801`; `src/dispatch/mainBaseline.ts:56`; `src/settings/projectSettings.ts:29`, `:45-47`; `package.json:521-538`; `docs/design/conventions.md:1759-1904` |
| C8 | **Done** (after the push) | Validations triggered by the landing run against `main`: `event: bead.merged` entries (non-blocking, only when the merged changes touch their `paths`), plus `cooldown`, `cron`, `condition` and `manual` entries against `main`'s tip in a clean checkout, never inside a `quietWindows` window. A red run files one `Red main: <test>` bead per failing test, bisects to the culprit and responds per `onPostMergeFailure`: `revert` (default; the revert is an ordinary bead through the merge queue's gate) or `fixForward`. In Stealth, the merge watcher follows the pull request to `MERGED`. No user reviews what landed. | Automatic. | After the work is on `main`. | Extension host (`Validations`, `ShadowRuns`, interval checks, `respondToRedMain`). | The `validations` table, `quietWindows` and `onPostMergeFailure` in the project settings file (empty table: only the gate runs); the three older keys are read as table entries. | `docs/design/conventions.md:2299-2349`; `src/dispatch/validations.ts:255`; `src/dispatch/shadowRuns.ts:56`; `src/dispatch/intervalChecks.ts:130`; `src/dispatch/autoRevert.ts:246`; `src/extension.ts:1634`; `src/settings/projectSettings.ts:44` |
| C9 | **Closed** (`bd close`, the queue's own close) | For a bead with a branch: the branch is merged (or a recorded `merged_commit` is on the integration branch), the worktree is clean, the bead is not already closed. For a dispatched bead: `verify` passed and every `[review]` criterion is in `review_approval`. With `BW_QUEUE_ONLY` on, an agent may not close a bead with branch work at all (only the queue does), nor push `main`. A bead with no branch work closes directly. What the close reason says (commands run, counts) is **prose only**. | Automatic for agents' attempts; the queue closes after its own landing and the tree check. | Before the close happens. | Kit hooks (`bd-close-guard`, `merge-gate.js`) for agents; the queue is not subject to hooks. | `BW_QUEUE_ONLY` in the session's `.claude/settings.local.json` (default on). Otherwise fixed. | `kit/hooks/bd-close-guard.js:142-147`, `:183-224`, `:240-268`; `scripts/dispatch/merge-gate.js:87-122`, `:124-129`, `:190-209`; `CLAUDE.md:64-75`; `docs/design/conventions.md:1738-1757` |
| C10 | **Epic close** | An epic closes only when the user, in this session, types `confirm epic <id>` on its own as a chat message; the guard denies `bd close <epic>` otherwise. That the user was first shown each child's close reason and the demo is prose only, as is the rule that an epic's last child is a user-point-of-view demo. | User. | Before the epic closes. | Kit hook (`bd-close-guard`, confirmation recorded per session) for the yes; prose for the evidence and the demo. | Fixed. | `kit/hooks/bd-close-guard.js:275-300`; `kit/hooks/bd-epic-close-confirm.js:1-33`; `CLAUDE.md:153-166` |

### Not checked today

- **No AI review.** Nothing runs an independent Claude pass over a diff, a handoff or the evidence.
  The spec names a later `bead-reviewed` step as the intended strengthening
  (`docs/design/conventions.md:974-976`); it is not built.
- **No review after landing.** Everything at C8 runs commands; no state or queue asks a user to
  look at work that has already merged. There is no human-after or sampled mode.
- **Decisions are never reviewed.** The decision-log guard checks an entry's *format* when it is
  written (`kit/hooks/bd-decisions-guard.js:4-20`). Whether a change meets the criteria for a
  decision is the session's call, asked of the user only by prose
  (`.claude/commands/bw-dispatch.md:73-75`), and a decision written by a shell command is not
  caught (same file, residual note).
- **The evidence is the agent's own claim.** Verify checks that an `ac_evidence` entry exists and
  is not "not met" (`src/dispatch/verify.ts:590`), and that a named command was recorded; it does
  not check that a criterion no test captures was met. Those rest on the session's evidence plus
  the user at Merge (`docs/design/conventions.md:974-976`).
- **Test quality beyond deletion and skips.** `test-integrity` flags deleted tests, new
  skip/only markers and unexplained `tests_touched` (`src/dispatch/verify.ts:693`); a weak or
  vacuous new test passes.
- **Demos are not validated.** The decision screen lists the media found under
  `docs/demos/<id>/` (`src/dispatch/demoMedia.ts:25-30`); that a `user-facing` bead carries a
  recording, and what it shows, is prose in `.claude/commands/bw-dispatch.md:139-145`.
- **The plan's approval leaves no record.** The yes in the planning chat is the gate
  (`docs/decisions.md:435-440`); the create guard checks that a bead has an id and acceptance
  criteria, not that anyone approved the plan it came from.
- **No gate varies by area, label, size or risk.** Every bead passes the same checkpoints with
  the same strictness; the only per-bead differences are the facts above (`[review]` criteria
  present, branch work present, Stealth). There is no setting to say "this part of the product
  merges on its own" or "this part needs me before it starts".
- **Prose rules are not checked.** That a session asks instead of guessing, shows epic evidence
  before asking for a close, or names its verification in the close reason depends on the
  agent following the text; only the shapes listed in the table are enforced.
- **Guard gaps the policy admits.** Another interpreter running git, a git alias, or a command in
  a variable are not caught by the forbidden-actions guard (`kit/POLICY.md:203-241`).

## The Gates page (read-only)

*(Built by bw-uvke.1.)* `Beadweaver: Show Gates` (`beadweaver.showGates`) is run from the Command Palette, from the
settings icon in the Dispatch view's title bar, or from the … menu of any Beadweaver sidebar view *(the icon and menu:
bw-spud.7)*. It opens a webview of the path of a bead that
ships code, today: a vertical timeline of eight stages (Plan, Launch, Session, Verify, Ready to merge, Merge,
Done, Closed). Each stage carries its checkpoints (C1-C10 from "Today", every one on exactly one stage, in the
model and its test; the numbers are not shown on screen) and a plain sentence on what is checked, then the gate
entries that check it, grouped as gate sub-cards: Plan (approval: the planning conversation), Launch (automatic:
ready, pools, capacity), Ready to merge (approval: the Merge verb, `[review]` criteria), Merge (the
`bead.merge-gate` entries of the validations table, each with the commands it runs, automatic; the PR review when
`mergePath` is `pr`), Done (the `bead.merged` entries, automatic, and the `onPostMergeFailure` response; the explainer dry runs are
three of them, [conventions.md](conventions.md#validations-one-declared-table-bw-djaj)) and
Closed (bead: automatic on merge; epic: approval). Session, Verify and Merge also list their **built-in checks**:
the fixed automatic checks no setting changes (Session: permission rules, guards, stop guard, decision-log format,
and the questions the agent must ask you; Handoff: the handoff check; Verify: the six checks; Merge: the queue's
eight steps), one per numbered item in the checkpoint's "what is checked" cell above, in plain words. Two tests
(`gates: lifecycle model`) read the table above: one fails if the model's checkpoints differ from its rows, the
other if the built-in check counts differ from the table's numbered items.

- **Every stage has the same weight.** An automatic stage matters as much as an approval, so nothing is
  emphasised by who checks.
- **Who checks is the signal on every row**, an icon plus a word that differ in shape and border style, never
  colour alone, so the page has no key: a person (*Approval*), a command (*Automatic*, a dashed ring) and an AI
  agent (*AI review*, a sparkle). Only the first two occur today; the third is drawn for the agentic gates the
  validation types (`ai-review`, `decision-review`) already name. The icon is who checks; the word is the entry's
  mode, so a command at `human-before` reads *Approval* with the dashed ring, never *Automatic* (bw-kdec).
- **Forward only, by choice for now.** The spec's send-backs (verify failure, Reject, a merge conflict or
  post-merge test failure all return the bead to its own session, with retry budgets; Done can start a revert or
  fix-forward bead) are not drawn; they are failure handling, not gates. The page also does not show bead states
  (Running, Waiting on you, ...), which say what a bead is doing now, not where it is checked, and Waiting on you
  can occur at any stage.
- **One path.** Epics (no branch; closing needs your confirm), beads with no branch work (close directly), manual
  `/bead` sessions (no Launch; Submit instead of the handoff) and Stealth / `mergePath: pr` differ; only the
  settings-driven parts of the Merge gate vary on this page.
- **Effective policy and its provenance** *(bw-uvke.5)*. The Plan, Launch, Merge and Done gate cards each end with an
  *Effective policy* block drawn from `effectiveGates`, not from fixed modes: every entry says who checks, the mode in
  words (approval before, review after, sampled 1 in N, automatic) and a chip for the layer it came from (*user*,
  *project*, *local*, *bead*, or *built-in default*). A value the project settings have locked carries a **Locked**
  chip with a padlock, and the gate says no layer can go below the floor. A local or bead value looser than the value
  beneath it carries a **Loosened** chip with a down arrow, naming that value ("Loosened from project’s approval
  before"). Words and icons carry all of it, never colour alone.
  The chip's **shape** (icon and border) and its **word** both follow the entry's *effective mode* (bw-hagt), so they
  never disagree: a dashed ring means the entry decides alone (Automatic), a solid person means approval before, an
  outlined person review after, a dotted outlined person sampled review, whatever the entry's type. A check held at
  approval before therefore reads as a person with "Approval", not as a command. What kind of entry it is (a check, a
  person) is the step name beside the chip, and AI review keeps its sparkle and dotted border.
- **Layers not used** *(bw-qzkv)*. A layer the page could not read or had to ignore is reported once, in a
  *Some settings are not used* block directly under the page header, above the lifecycle, never under one gate. It
  lists each `EffectiveGates.warnings` line (a settings file that is not valid JSON, a `gates` or `areas` section of
  the wrong shape) and each gate's `ignored[]` value with its layer, gate and reason (a lock broken, a missing user
  record, an unknown mode). With every layer usable the block is absent. `Lifecycle.notices` carries them
  (`buildLifecycle`); `noticesBlock` in `src/views/gatesHtml.ts` draws them. *(bw-dxfu)* Every line follows one
  pattern, "The <what> is ignored because <why in display words>." (one sentence, no colon, no raw parser message);
  `noticeOfWarning` turns a reader warning into that shape, and the raw parser message sits behind a *Details*
  control on the line. `bw settings show` still prints the readers' raw warnings.
- **Scope picker.** A select at the top chooses what the policy is for: *the whole project*, one *area*
  (that area alone, so its `when.areas` rules apply) or one *bead* (its type, labels, `[review]` criteria,
  `gate_override`, and the areas its footprint falls in). The whole-project view shows each gate's effective policy
  for a bead with no facts (so no area rule applies to it) and, beneath it, *Rules for particular areas*: every
  well-formed entry any settings layer limits with `when.areas`, as written and not resolved, each with an "in area X"
  chip and its layer chip (bw-yswa). It is a list of what is configured, not of what wins, so two layers' rules for
  one area both appear, and the area and bead views do not repeat it (their rules already apply). `src/gates/scope.ts` (`scopeChoices`, `effectiveForScope`) is
  the pure part; an unknown area or bead falls back to the whole project. The page is still read-only: its only
  script posts the chosen scope back to the extension, which draws the page again (nonce-only `script-src`). The page
  has a script only when the picker is drawn (`renderGatesPage` with `scopes`).
- **Judgment history** *(bw-uvke.14)*. The Merge gate's *Review criteria* row (the one user entry with a record
  today) says how often you judged it, with approvals and rejections, counted from `review_approval` and
  `review_rejection` the way bw-dqpn's `scripts/metrics/review-history.js` does (one judgment per criterion listed; a
  deferred criterion is a rejection). With 3 or more judgments and no variation it carries a **Never varied** chip
  (dashed, with words) naming it a candidate for sampled review or an automatic check; with both outcomes it says only
  the counts; with fewer than 3 it says *Too few judgments*. The flag is evidence, not a change. The flag points
  at the gate editor ("Edit this gate…", below). `gate_approval` has no writer yet, so no other entry has a
  history. Code: `reviewCriteriaHistory`, `historyOf` in `lifecycleModel.ts`; test `gates: history`.
- Capture for it: `npm run demo:capture -- gates` (scenario in `scripts/demo/capture-scenarios.js`) seeds three layers in
  a scratch `BEADWEAVER_HOME` and writes `docs/demos/bw-uvke.5/01-project-view.png` and `02-area-view.png`.
- Code: `src/gates/lifecycleModel.ts` (pure), `src/views/gatesHtml.ts`, `src/views/gatesPanel.ts`. Settings
  come from the project file through `validationsOf`, `mergePath` and `onPostMergeFailure`; the policy block's from the gate layers (`effectiveGates`). Editing is below (bw-uvke.6).
- Capture: `npm run demo:capture-gates` writes `docs/demos/bw-uvke.1/01-gates-page.png` (zoomed out so the whole
  page is in one image).

![The gates page's project view](images/gates-project-view.png)

![The gates page, zoomed out to one image](images/gates-page.png)

## Gate policy: schema and precedence

*(Built by bw-uvke.2 as a pure resolver, `src/gates/policy.ts`, and read by bw-uvke.4 through
`effectiveGates` in `src/gates/readPolicy.ts` (below). The cockpit, queue and kit consumers are later
children. Decisions:
[D1, precedence](../decisions.md#gate-policy-resolves-bead--local--repo--global--default-with-a-repo-lock-as-a-floor-2026-11-03-bw-uvke-d1)
and [D2, only a user loosens a gate](../decisions.md#only-a-human-loosens-a-gate-2026-11-03-bw-uvke-d2).)*

### Schema

A settings key `gates` (areas, under `areas`, are G3's). Per gate (`plan`, `launch`, `merge`,
`afterMerge`, `close`) one value:

```jsonc
{
  "gates": {
    "merge": {
      "entries": [
        { "type": "human", "mode": "human-before", "when": { "labels": ["kit"] } },
        { "type": "human", "mode": "sampled", "sample": 5, "when": { "type": "bug" } },
        { "type": "check", "check": "unit", "mode": "automatic" }
      ],
      "lock": { "minimum": "human-before" }   // project layer only
    }
  }
}
```

- **type**: `check` (names an entry of the `validations` table in `check`), `human`, `ai-review`,
  `decision-review`.
- **mode**, strictest first: `human-before`, `human-after`, `sampled` (needs `sample`, an integer
  of at least 1: review 1 in N), `automatic`.
- **when** (all given conditions must hold): `type` (a bead type or a list), `labels` (any),
  `hasReview` (the bead has `[review]` criteria or not), `areas` (any). No `when` always matches.
- **lock**: `{minimum: <mode>}`, honoured in the project layer only; in any other layer it is ignored.
- **by / at**: on a bead-layer value, the user record that lets it loosen (below).

### Precedence

`resolveGatePolicy(layers {user, project, local, bead}, beadFacts)` returns, per gate, `mode` (the
strictest effective mode), `entries`, `lock` and `ignored`. (In the code these two layers keep
older identifiers; every name shown to a reader goes through `layerName` in `src/gates/policy.ts`.) Each entry carries `layer` (where it
came from), `locked` (the gate has a project lock) and `loosened` (a local or bead value is looser
than the value beneath it).

1. **Most specific wins**: bead, then local, then project, then user, then the built-in default. A
   layer's entries **replace** the value beneath them as a whole (they are not merged), and only
   entries whose `when` matches the bead count: a layer with no matching entry is skipped, so a
   rule for docs leaves every other bead on the layer beneath.
2. **Default is today's behaviour**: `human-before` at Plan and Merge, an `automatic` check at
   Launch and After merge. With no layers the result is exactly the table above.
3. **Strictest among matching**: entries for the same validation (type and `check`) that match
   together collapse to the strictest mode; entries for different validations all apply.
4. **Lock is a floor**: if a project `lock.minimum` exists, any layer whose matching entries include
   a looser mode is ignored whole, with a reason (`looser than the project lock`), and resolution
   continues beneath it. A default looser than the floor is raised to it.
5. **Only a user loosens at bead level**: a bead value is a loosening when a validation stated
   beneath it is missing or less strict in it. Without a `by` (non-empty) and an `at` (a parseable
   date) it is ignored, with a reason (`loosens the gate without a user by/at record`). A
   tightening needs none. Local and project values need no record: they are the person's and the
   project's own files, and the project layer is trusted only once landed.
6. **Malformed entries** (unknown type or mode, `sampled` without `sample`) are ignored one by one
   with a reason; the gate still resolves.

The resolver only checks that a record is *present*; that it was written by a user and not a
session is the kit guard's job (bw-uvke.8).

### Reading it: `effectiveGates`

`effectiveGates(source, bead?, files?)` in `src/gates/readPolicy.ts` is the one function every consumer
(the Gates page, queue routing, eligibility, the plan-epic script) calls; no other module reads the `gates`
settings key. It reads the layers through `readRawLayers` in `src/settings/settingsLayers.ts`: user
`~/.beadweaver/settings.json`, project `.beadweaver/settings.json` **from the landed tree**
(`refs/beadweaver/<main>`, never a working tree or a bead branch, so a bead cannot change the policy it
lands under), local `~/.beadweaver/projects/<name>.json`, and the bead's `gate_override` metadata (an object
or JSON text of one, shaped like `gates`, with `by`/`at` where it loosens). It returns the resolver's policy,
the configured `areas` with the layer of each, the areas this bead is in, and `warnings` for anything it
could not read. It never throws: an unreadable layer is a warning and no layer.

`areas` is a map from a name to path prefixes (`"src/dispatch/"`) or exact paths. The same name in several
layers is taken from the most specific (local, project, user); a bead is in an area when any of `files` (its
changed paths) falls under one of the area's paths, and `when.areas` matches on that. *(G3 has not landed an
area resolver; this is the minimal shape the reader needs, to be replaced or confirmed by G3.)*

`bw gates show <gate> [--bead <id>]` prints one gate's effective mode alone on a line, and
`node scripts/gates/show.js <gate> [--bead <id>]` (bw-uvke.13) wraps it for the kit (path to the bundle: `BW_BIN`,
default `dist/bw.js`). **`/plan-epic` runs `show.js plan`**: `human-before` shows the plan and asks once (today);
`human-after` creates without asking and labels the epic `plan-review` for a user to read afterwards (the Review
surface that lists it is *not built*; the Merge gate's own `human-after`, below, is built); `automatic` creates without asking; `sampled` or an unreadable gate is
treated as `human-before`.

`bw settings show` prints each gate entry (`gates.merge  human sampled 1 in 5  (project)`), each project lock and
each area with the layer it came from, and a line for anything ignored.

### Loop settings (bw-tfwx.8)

A gate value may hold `loop`: how long an agent may keep trying there. Fields, each optional:
`failedRounds` (integer >= 0, default 3), `stopOn` (any of `repeated-cause`, `rounds-spent`, `budget-used`;
default `repeated-cause`), `cancelOn` (any of `new-push`, `bead-closed`, `superseded`; default `new-push`),
`runsAtOnce` (integer >= 1, default 2) and `optionalRuns` (integer >= 0, the optional-run budget, default 6).
Resolved by `resolveGateLoop` (`src/gates/policy.ts`) through the same layers as the gate, but **per field**: the most
specific layer with a usable value answers each field. A malformed field is ignored with a reason and the layer
beneath answers, so the gate still resolves. `loop.lock: true` in the project layer holds the fields the project sets:
the same field from the local or bead layer is ignored with a reason (a lock elsewhere is ignored).
`bw gates show <gate> --loop` prints each setting with its layer (`loop.failedRounds  5  (project, locked)`) and a
warning line per ignored value. `bw validate` enforces `failedRounds`, `stopOn: repeated-cause` and `optionalRuns` from the
Merge gate's settings ([validation-loop.md](validation-loop.md), bw-tfwx.9); `cancelOn` and `runsAtOnce` are read by later beads.

**On the Gates page (bw-tfwx.16).** Each gate's effective-policy block is followed by *How the loop runs*: the failed
rounds, what stops the loop and asks the user, the optional-run budget, runs at once and what cancels runs, each in a
sentence with the layer it came from and *Locked* where the project holds it (`loopBlock`, `src/views/gatesHtml.ts`;
the model is `GateView.loop`, `src/gates/lifecycleModel.ts`). The **Merge** gate also lists *Validations*
(`GateView.validations`): every entry of the project's table with where it runs (`whereItRuns`), *Required* (it is an
`event` validation on `bead.merge-gate`, so it runs at the gate unasked) or *Optional*, and *An agent may ask for it*
or *may not* (`agentMayRequest`). Tests: `gates page: validation pool`, `gates page: loop settings`.

**Re-check reuses a validation's kept result (bw-tfwx.12).** Under `queueRerun: whenChanged` (the default) the merge
queue's Re-check no longer runs a *required* validation (an `event` validation on `bead.merge-gate`) whose result is
already kept as a pass on the exact code it is about to land (`validation-results`, bw-tfwx.2), **whoever asked for it**:
the agent through `bw validate`, the user, or the queue. A local validation counts when it passed on the *merged* tree
(the branch merged onto the target; if main moved, the tree differs and it runs again). A GitHub CI validation (a
`githubCi` entry with `trigger: event`, `on: bead.merge-gate`) counts when it passed on the *bead branch's current tip*,
because GitHub ran the branch, not the branch merged with the target; the queue never runs it. A failed, cancelled or
stopped result, a pass on other code, and a CI result recorded as a local run never count. Each reused validation is listed
in the Re-check row (`reused, already passed on this code: build (passed on the merged tree 1a2b…, asked by agent)`),
and only the commands of the validations not reused run. With every required validation reused the bead lands with no run
and the row says `skipped: every required validation already passed on this code, so nothing was run: …`, which also
means it needs no test slot (`needsGate`). `queueRerun: always` runs everything, as before; `never` is unchanged. A command
two validations share runs unless every validation holding it was reused. Code: `src/dispatch/validationReuse.ts`
(`decideReuse`), `checkBead` in `src/dispatch/verify.ts`, `MergeQueueDeps.validationReuse`, wired in `src/extension.ts`.
Tests: `queue: reuse per validation`, `queue: nothing to run` (real git, `src/test/integration/mergeQueue.test.ts`),
`queue: ci on the tip`, `queue: rerun always` (`src/test/suite/dispatch/mergeQueue.test.ts`).

**Handoff reuses it too (bw-tfwx.10).** Verify at handoff (`verifyFinishedSession`, and Verify now, `recheckBead`) makes the
same per-validation decision (`decideReuse`, wired as `SessionEndChainDeps.validationReuse` in `src/extension.ts`): a
required validation that already passed on the bead's merged code is not run again, one with no passing result is run, and
a result stops counting once the target moves and changes the merged code (the tree differs). The `rerun` check keeps
`reusedResults` (name, who asked, where it passed, commit, log). The Merge form shows each as a passed row, `reused, passed
on the merged tree …, run by Beadweaver at the agent's request`, with Open Log pointing at the run that did it
(`mergeChecksOf`, `src/views/mergeChecksModel.ts`). Tests: `verify: reuse a result`, `verify: fill the gap`,
`verify: stale result` (real git, `src/test/integration/verifyReuse.test.ts`), `merge checks: reused result`
(`src/test/suite/views/decisionHtml.test.ts`).

**Required GitHub CI is awaited at handoff (bw-tfwx.11).** A `githubCi` validation the gate requires (`trigger: event`,
`on: bead.merge-gate`) is a check of handoff verify, named `ci`, run after the local rerun and only while every earlier check
is green (a bead already failing is not pushed). Verify pushes the bead's own branch (Beadweaver's plain fast-forward push,
the one `bw validate` makes; the session still cannot push), then **the bead stays Verifying** with a `ci` step on its card for
as long as the run takes, reading GitHub once per poll (`CI_POLL_MS`). The outcome:

- *green*: the check passes and the bead reaches Ready to merge as any verified bead does; the result is kept for the tip's
  tree (`where: github-ci`, `requestedBy: verify`) so the merge queue's Re-check reuses it (bw-tfwx.12).
- *red with new failures*: the check fails with the failing tests and the failed job's log path in its detail, and
  `VerifyResult.logPath` is that log, so the ordinary send-back (`verifyRetries`, bw-xncg.3) resumes the bead's own session with
  both. A failure already red on the target's latest run is not the bead's (bw-tfwx.6), so a run whose failures are all inherited
  passes.
- *a pass already kept for this tip*, whoever asked (typically the agent through `bw validate`): reused, nothing pushed, GitHub
  not read; the row says `reused, already passed on this code: ci (…, asked by agent)`. A failed or local result for the tree is
  no pass, so the run starts.
- *GitHub cannot answer* (gh missing or signed out, no run within two minutes, the run cancelled, no origin): the check fails
  with `ciUnavailable`, which verify does **not** send back, since a session cannot fix it; the bead waits on the user
  (`checks-failed`).

**Leaving.** The wait asks `leaving()` before the push and at every poll: true when the bead is closed, held (set aside) or
no longer `dispatch-verifying` (the user rejected it). The runs going on the commit are then cancelled (`gh run cancel`,
`CiHost.cancel`) and verify returns `leftWhileWaiting` and **writes nothing**: whoever moved the bead owns its labels, and no
`verify` event is recorded. **Idle.** Nothing polls GitHub for this: the wait is the only reader, it reads while it waits and
stops when the run ends or the bead leaves, and a verify with no required GitHub CI validation never reads at all (the
Checks view's `CiWatcher` is unchanged and still reads only when asked or while a run is unfinished).

Code: `src/dispatch/verifyCi.ts` (`requiredCi`, `checkRequiredCi`; it reads GitHub and the disk, so `verify.ts`, which webviews
bundle, knows only the `RequiredCi` interface), `runOnGithubCi`'s `leaving` port and `left` outcome in
`src/dispatch/validateGithubCi.ts`, `checkBead` and `verifyBead` in `src/dispatch/verify.ts`, `SessionEndChainDeps.requiredCi`
wired in `src/extension.ts`. The merge queue's own re-check does not set `requiredCi`: it never runs CI. Tests: `verify: required ci`,
`verify: ci send-back`, `verify: ci reuse` (real git, `src/test/integration/verifyCi.test.ts`), `verify: ci cancel on leaving`,
`github ci idle` (`src/test/suite/dispatch/verifyCi.test.ts`).

**Editing the loop.** *Edit this gate…* shows the five settings with their effective values and posts **only the ones
changed**, to the layer chosen as for entries. `writeLoopLayer` (user and local files) validates each field with the
resolver's own rule (`loopFieldProblem`), merges into the layer's existing `loop` keeping every other field and key, and
reads it back. A field the project locks is refused below the project layer with the reason and the project layer
offered, as a gate lock is. The project layer goes through `teamGateEdit` (`loop`), one bead changing only
`.beadweaver/settings.json`. Saving a gate's entries keeps the layer's existing `loop` (`withGate`). Test: `gates: write loop`.
Capture: `npm run demo:capture -- gates-loop` writes the screenshots to `.beads/bw-media/bw-tfwx.16/` (not committed).

### Why

- Loosening is judged against the *accepted* value beneath (after locks and records), not the raw
  one, so an ignored layer cannot make a later one look like a tightening.
- Replace rather than merge: a merge could never remove a check, so a person could not say "this
  part needs only X"; the cost is that dropping a validation is itself a loosening, which is what
  rule 5 counts.

## Areas

*(Built by bw-uvke.3 as a pure function, `areasOf` in `src/gates/areas.ts`; `effectiveGates` above still
uses its own prefix matcher until it is switched over.)*

`areas` is a settings key: `{name: {paths?: globs, labels?: string[]}}`. `areasOf(bead, files, areas)`
returns the names of the areas a bead is in, in declaration order. A bead is in an area when it carries
one of the area's labels **or** any of `files` matches one of its globs; a bead in two areas reports both.

`files` is whatever `footprintOf` (`src/dispatch/footprintSource.ts`) returns: before work exists, the
declared footprint; at Merge, the **measured diff**, which `footprintOf` prefers over the declared one. So
a bead cannot escape an area's gate by declaring a narrow footprint: a declared `docs/**` with a measured
change to `kit/hooks/x.js` is in the `kit-hooks` area.

Matching reuses `globsOverlap` (`src/dispatch/footprint.ts`) rather than a second matcher. It fits because
`files` may be globs (a declared footprint) as well as plain paths, and "could some path be matched by both"
is the question for each. Same syntax as footprints: `*`, `?`, `**`, case-insensitive, a plain last segment
covers everything beneath it.

## The Launch gate

*(Built by bw-uvke.12. The Needs You row is built (`launchApprovalRows`) but not yet fed into the live Active Beads tree; see the handoff.)*

`checkEligibility(ready, pools?, launchHold?)` takes an optional hold function; the extension's launcher passes
`launchHoldReader` (`src/gates/launchGate.ts`), which resolves `effectiveGates(source, bead, footprintOf(bead)).policy.launch`
for each bead. Beads are matched by the **declared** footprint, since no measured diff exists before launch.

- **automatic** (the default): nothing is held, so eligibility is exactly what it was.
- **human-before**: the bead is not eligible (rule `launch-gate`, waiting reason `launch-approval`) until
  `gate_approval {gate: "launch", by, at}` is on it. An approval with an empty `by` or an unparseable `at` does not count.
  **Approve launch** (`beadweaver.approveLaunchBead`, `DispatchActions.approveLaunch`) writes it and reads it back; it does
  not start the bead, Start does.
- **sampled** (1 in N): `stablePick(id, N)` (FNV-1a of the bead id, modulo N) picks the beads held, the same ones every
  time; the rest start without asking. G7 (the Merge gate) is to use the same pick.
- **human-after** at launch is refused by the schema (`modeProblem` in `policy.ts`): the entry is ignored with the reason
  "a launch cannot be reviewed after it ran without the after-merge gate".

A held bead is refused by Start with the reason, and shows in Needs You as *Waiting on you · Launch approval*.

## The Close gate (bw-kcwr)

*(Built: `src/gates/closeGate.ts`, the `close` entry of `GATE_NAMES`/`DEFAULT_GATES` in `src/gates/policy.ts`, read at each launch
in `src/extension.ts` `sessionPermissionFlags`. Tests: `close gate (bw-kcwr)`, `dispatchPermissionFlags (bw-napf)`, the
bw-kcwr cases in `scripts/dispatch/merge-gate.test.js` and scenarios 21-22 of `kit/test/test-close-guard.js`.)*

Decides who approves an **agent session's own `bd close`**, for a bead that needs no change (already fixed, a duplicate): such a
bead has no commit to hand off, so before this gate a dispatched session had no way to end it (`bd close` was denied outright).
Edited from the Gates page like any gate (**Edit this gate…** on Close).

- **human-before** (default): the session's `bd close` is not on the launch's allow list, and `merge-gate.js` answers
  every agent close with an ask (rule `close-needs-signoff`), so the user answers it in the session's terminal. The hook's
  ask is what makes this hold in auto mode, where an unlisted command alone is not always put to the user (bw-kmdx).
- **automatic**: the user has signed off in advance; a close that leaves nothing behind runs without an ask.
- `human-after` and `sampled` are refused (`modeProblem`): a close is either asked first or allowed.

`merge-gate.js` reads the gate itself on every close, by running the built `bw` (`bw gates show close --bead <id>`,
`closeGateAutomatic`), the same `effectiveGates` the launcher reads. So a manual session, which has no launcher, follows the
gate too, and a change to the gate applies to the next close. No `bw` bundle, a failed run or an unexpected word asks.

The gate never loosens what the hooks hold back (bw-kmdx: they ask the user, they no longer refuse). `merge-gate.js` and
`bd-close-guard.js` ask before a close of a bead with unmerged commits, a dirty worktree, or a dispatched bead whose verify did
not pass or whose `[review]` criteria are unapproved, in either mode, naming the close reason and what the close leaves behind;
an already-closed bead and an unconfirmed epic are still refused. A bead with a branch normally ends at Ready to merge and the
queue closes it. The close guard counts a branch as merged when its tip is on
the local main, `origin/<main>` or `refs/beadweaver/<main>`, so a local main that lags origin no longer reports a landed branch
unmerged. An unreadable gate asks.

## The Merge gate

*(Built by bw-uvke.7.)* Where verify passes, `verifyBead` (`src/dispatch/verify.ts`) asks the gate reader it is given
(`mergeGateReader`, `src/gates/mergeGate.ts`; the extension passes it through `SessionEndChain`'s `mergeGate` dep) for
`effectiveGates(source, bead, measured diff).policy.merge`, matching areas by the **measured** diff (`ws.changedFiles()`).
The decision reads the gate's `human` entries; `check` entries are the validations table's `bead.merge-gate` runs and
stay verify's own.

- **human-before** (the default): the bead lands at Ready to merge (`dispatch-needs-merge`), exactly as before.
- **automatic**: the bead lands `dispatch-merging`, queued for the merge queue with no user verb. The `verify`
  record still says it passed (`label: dispatch-needs-merge`). A bead with `[review]` criteria is never queued this way,
  since Merge is what approves them: it is held, and the rule says why.
- **sampled** (1 in N): `stablePick(id, N)` (the same FNV-1a pick as the Launch gate) holds the picked beads at Ready to
  merge and queues the rest.
- **human-after** (bw-uvke.9): queued with no user, like automatic (`MergeGateDecision.queue` true, `mode` `human-after`).
  `verify.ts` writes it to `gate_decision`, except that a bead the gate then held (a `[review]` criterion, an AI finding) is
  recorded as `human-before`, since a user merges it. When the merge queue lands a bead whose `gate_decision.mode` is
  `human-after` (`humanAfterDecisionOf`, `mergeQueue.ts finish()`), it does what bw-uvke.19 does for an `[after-merge]`
  bead: records `merged_commit`, swaps `dispatch-merging` for `dispatch-review`, does not close, keeps the worktree. The
  bead shows in Needs You as Review; its row says to review the diff, the handoff summary and the evidence, and its tooltip
  names the rule and carries the summary (`DispatchItem.gateReview`). Done and Didn't work… are bw-uvke.20's verbs.

**AI review** (bw-uvke.10): a merge-gate entry `{type: "ai-review", mode, effort, holdAt}` (`effort` default `medium`,
`holdAt` one of `low`/`medium`/`high`, default `high`) makes verify run an independent `claude -p` review of the bead's
diff against main, in the bead's worktree with read-only tools (`src/dispatch/aiReviewRun.ts`; the prompt asks for a JSON
list of findings, each with a severity). The record `ai_review {findings, cost, at, effort, holdAt[, error]}` is written
whatever the `human` mode, and the "AI review" section lists the findings and the cost in the bead panel and on the
Merge screen (`src/views/decisionHtml.ts`, bw-tras: before it, the Merge screen never read `ai_review`), so a user merging
under `human-before` sees them first. Under `automatic` or a sampled bead that would be queued, a finding at or above
`holdAt` holds the bead instead: `dispatch-waiting` with `waiting_reason: ai-review` (shown "AI review found a problem"),
the `Merge gate` rule saying why. A review that cannot run (no `claude`, a timeout, unreadable output) is recorded with
`error`, has no findings and never holds the bead: a missing reviewer is not a finding. The step event is `AI review`.
The `mode` of an `ai-review` entry is required by the schema but does not change what it does.

**Decision review** (bw-uvke.11): a merge-gate entry `{type: "decision-review", mode}` makes verify find the decision
entries the bead's diff adds or edits (`detectDecisionEntries`, `src/gates/decisionReview.ts`): a `## <Title>` section with
a `**Rule.**` line, in `docs/decisions.md` or a file under `docs/decisions/` (format per `.claude/kit/DECISIONS.md`),
new or with changed text against the merge base (`VerifyWorkspace.decisionFiles`). Their titles are written to
`gate_decision.decisions` with `decisionMode`. `human-before` holds a bead the gate would queue (the rule says why),
and the decision screen lists them under "Merging approves N decisions" (`mergeConfirmText`, `src/views/mergeReview.ts`):
Merge is the approval. `human-after` leaves the merge to the gate and, once the bead lands, puts it in Needs You → Review
(`humanAfterDecisionOf` also accepts `decisionMode: human-after` with decisions), the tooltip listing the decisions; Done
and Didn't work… are bw-uvke.20's verbs. A bead whose diff adds no decision entry is unaffected. `sampled` and
`automatic` modes on this entry are not read.

Each outcome writes `gate_decision {gate: "merge", mode, layer, rule[, decisions, decisionMode]}` on the bead, and a `Merge gate` step event
(outcome `queued` or `held`), so why a bead merged without a user is traceable. Only a verify that runs through the
extension's session end or Verify now consults the gate; the `bw` CLI's verify passes no reader and holds everything.

### Where each check runs: the user's computer or GitHub CI (bw-skty)

*(Built by bw-skty.)* The project settings file's `githubCi: true` (local layer only, like `requireChecks`; absent, the
default, changes nothing) makes the **full suite's** verdict come from GitHub Actions on the bead branch instead of from
the user's computer, and keeps the quick gate local. Using `main`'s CI run in place of the after-merge full run, and CI on
the landed branch, are epic bw-hwyy's, not built here. Watching `main`'s CI for a red run is built, and independent of
`githubCi` (next section).

#### Main's CI is watched (bw-pwhm)

*(Built by bw-pwhm; `src/dispatch/mainCiWatch.ts`.)* Whether or not `githubCi` is on, Beadweaver reads the GitHub CI run(s) of
`main`'s tip through the same `gh` host as the Checks view (by commit, bw-gnmj): after the merge queue lands a bead, and then
once a minute while the tip has runs not yet finished (no `gh` call at all once the tip is settled, until `main` moves).
- **Red.** A finished failed run files one Red main bead **per failing job**, titled `Red main: GitHub CI: <workflow> / <job>`,
  through the same `fileRedMain` the local checks use: `red_main_test` is that title, `red_main_tier` is `github-ci`,
  `red_main_run` / `red_main_log` name the run and the job's failed log (kept under the extension's `main-ci-logs`), and
  `red_main_since` is the last green CI tip. A job already tracked by an open bead moves that bead to the new commit; it is
  never filed twice. A workflow that failed with no failing job to name files one bead for the workflow.
- **Response.** The project's `onPostMergeFailure` applies as for a local red main. There is no local command to bisect with,
  so the culprit is named only when the range since the last green tip holds exactly one merge (`recordSoleCulprit`); with
  `fixForward` the bead then becomes the fix bead of that merge, ready to dispatch. With several merges it is simply a ready bead.
- **Green.** A finished green run closes the open `github-ci` red-main beads whose job passed in it (`closeFixedRedMain`).
- **Never red:** a cancelled run (a superseded run, bw-gevp) and a run still going file and close nothing.
- **No runner is not red (bw-fkms).** A run that is red only because GitHub had no runner for some jobs
  ([checks](checks.md#github-ci-bw-uwjy)) files no bead and does not count as green: the last green tip stays where it was.
  Jobs that passed still close their red-main beads. The tip is read again every five minutes until `main` moves, so a rerun
  is seen.
- **gh missing or signed out.** Nothing is filed, merges are unaffected, and the Checks view shows one notice, "Main's CI is not
  being watched (...)", asking `gh` again no more than every five minutes.

| check | `githubCi` off (default) | `githubCi` on |
|---|---|---|
| The quick gate (`gateCommands`: compile and the unit tests; C5 Verify, and the queue's re-check at C7) | the user's computer | the user's computer (unchanged: it is what decides whether a bead may reach Ready to merge, and it must answer in seconds) |
| The full suite on a bead (extension host, scripts, kit tiers) | not run before merge | GitHub CI on the bead branch's tip; **Merge is queued only when that run is green** (`mergeCiGate`, `src/dispatch/ciGate.ts`). Red, still running, not started (no run on that exact commit) and unreadable GitHub (no `gh`, signed out) each refuse with a message naming which |
| The after-merge checks (interval, `cron`, `condition`, `manual`, shadow runs, the full pass; C8) | the user's computer | the user's computer, unchanged (moving the after-merge full run to `main`'s CI run is bw-hwyy); `main`'s CI is watched either way, see below |

**Why.** The repo is public and GitHub runs CI at no charge, while the user's computer is the bottleneck: a full suite
run there competes with every agent session for the same CPU and test slots. Moving the full suite to a runner frees the
computer, and the CI workflow's jobs (`extension-tests`, `script-tests`, `kit-tests`, `latency-bench`,
`.github/workflows/ci.yml`) run side by side, so the wait is the slowest job, not the sum. A project with no free CI keeps
today's behaviour: the setting is absent by default, and with it absent `mergeCiGate` is never consulted and Merge is
offered as before.

#### A required GitHub CI job: the Linux unit run (bw-fqhc)

*(Built by bw-fqhc.)* The user's computer is Windows, so `npm test` is otherwise only proven on Windows before a bead reaches
GitHub; path and line-ending assumptions then fail on Linux after the merge. `.github/workflows/ci.yml` has one job,
`unit-linux`, that runs exactly `npm test` on `ubuntu-latest` and nothing else (no VS Code download, no `bd`; not a matrix, so the
job keeps that exact name). It is the fastest job in the workflow.

A project makes any single GitHub CI job a Merge requirement with one `validations` entry (the table of
[conventions.md](conventions.md) "Validations", `runsOn: githubCi` from bw-tfwx.1):

```json
{ "name": "unit-linux", "runsOn": "githubCi", "workflow": "ci.yml", "job": "unit-linux", "trigger": "event", "on": "bead.merge-gate" }
```

`mergeCiGate` reads the requirement from the table (`requiredCiJobs`, `requiredCiJobsVerdict` in `src/dispatch/ciGate.ts`), so it
holds **whether or not `githubCi` is on**: with the switch off and nothing else required, only this job is waited for, and with
it on the whole-workflow check also applies. The job must have passed in the newest run of that workflow on the bead branch's
exact local tip. Red (or stopped), still running or queued, missing (no run on that commit, or the run has no job by that
name) and unreadable GitHub each refuse Merge, and the message names the job; green offers Merge. `workflow` is the file
(`ci.yml`, with or without the folder) or the workflow's name. The queue's Re-check still skips this validation when it passed on
the branch tip (bw-tfwx.12, "Re-check reuses a validation's kept result" above), as before. A required validation naming a whole workflow rather than a job is not read
here. Merge with override is not gated, as for the whole-workflow check.

**Merge, not Verify.** The gate sits on the Merge verb (`DispatchActions.merge`), because CI on a branch only starts after the
branch is pushed, which is after verify has passed; holding verify for a 12-minute run would keep every bead out of Ready to
merge for that long. The bead shows Ready to merge as before; Merge refuses with the reason until CI is green. **Merge with
override** (a failed verify check) is not gated by CI.

**Not decided here.** Windows and macOS jobs: the first release is Windows and CI is Linux only; nothing has run the suite on
a Mac, so a first macOS run is expected to be red. A flaky test is a red run: re-run the failed job on GitHub, then Merge
(whether Beadweaver should rerun once before refusing is open).
The gate reads CI on the bead branch's *current local tip*, exactly, so a green run on an older tip does not count: if the
branch has moved since (a merge of `main` into it, a fix), Merge waits for CI on the new tip. That wait is the cost of testing
exactly what is merged; this bead does not shorten it (a rebase is refused on a bead branch, so there is no cheaper path).
The branch must have been pushed for CI to run on it (the dispatcher's handoff push does this).

#### Stopping superseded runs (bw-gevp)

*(Built by bw-gevp.)* A run nothing will read is stopped, by GitHub or by Beadweaver, so it does not sit queued and hold runners
(three OS legs per job make a backlog likely):

| when | who stops it | how |
|---|---|---|
| A new push to a branch or pull request | GitHub | `ci.yml`'s `concurrency` group is keyed on `github.ref` with `cancel-in-progress` true, so the ref's older runs show as cancelled instead of queued |
| A new push to `main` | GitHub, queued runs only | `cancel-in-progress` is false on `refs/heads/main`: the running run is kept (the after-merge check reads main's tip) and a newer push replaces the one waiting behind it, so only the newest waiting run is kept |
| A bead lands (Merge) | Beadweaver, the merge queue | once the commit is on main and recorded, the bead branch's queued and running runs are cancelled (`cancelMergedBranchRuns`, `src/dispatch/githubCi.ts`, through `CiHost.cancel`). Each is journaled as a `cancel` event, `by: beadweaver`, `why: superseded` |
| A validate request waits on a bead branch | Beadweaver | runs on an older commit of the branch are cancelled (`supersededRuns`, `validateGithubCi.ts`, bw-tfwx.5) |

The merge-time cancel is best effort: no `gh`, signed out, an unreadable list or a refused cancel leaves the runs going and the
merge unaffected, and a merge that does not land (a failed check, a refused push) cancels nothing. The GitHub-side block cannot
cover a merged branch whose last run was already running or queued when it merged, and a branch that is never pushed again;
the queue's cancel covers both. A batch land (`MergeBatch`, `mergeBatchSize` above 1, off by default) does not cancel yet.

## Editing gates

*(Built by bw-uvke.6. Code: `src/gates/writePolicy.ts` (pure of `vscode`), `src/gates/gitPort.ts`, `src/views/gatesEditHost.ts`,
the editor in `src/views/gatesHtml.ts`. Tests: `gates: write`, `gates: team edit`, `gates: bead override`, and the real-git half
`gates: team edit (real git)` in the integration tier.)*

Each effective-policy block on the Gates page has **Edit this gate…**, and the page has **Edit areas…**. The editor lists the
gate's entries (who checks, mode, `sample`, a `check` picked **by name from the validations table**, and rules: type, label,
`[review]` criteria, area) and asks **who the change is for**, one choice with its consequence written beside it:

- **Local: just this user, on this project** and **User: just this user, on every project**: written at once to
  `~/.beadweaver/projects/<name>.json` or `~/.beadweaver/settings.json`, keeping every other key, then **read back**; a mismatch
  throws (`writeGateLayer`, `writeAreasLayer`).
- **Project: everyone on this project**: the project layer is read only from the landed tree, so it is never written in place.
  `teamGateEdit` creates a bead (labelled `gates-team-edit`, with acceptance criteria) and the branch `bead/<id>` whose one
  commit changes only `.beadweaver/settings.json` (the landed file with this gate or the areas replaced, every other key
  kept). Git plumbing through a temporary index (`realGitPort`): no checkout, working tree or `refs/beadweaver/main` is
  touched, and an existing branch of that name is never moved. It reaches `main` through the merge queue like any change, and
  the live policy is unchanged until it lands (the reader looks at the landed ref, not the branch). With no landed ref the
  edit is refused and no bead is made.
- **A project lock is a floor**: an edit from the local or user layer or a bead that goes below the project `lock.minimum` is **refused with
  the reason** ("The merge gate is locked by the project settings … use the project layer instead"), naming the layer to offer (`offer:
  'team'`, an internal identifier), instead of being left for the resolver to ignore silently. A gate that is locked opens its editor with *Locked by the
  project settings* and the project layer preselected.

**Time limits (bw-nfrt).** The Verify stage has a **Time limits** section: each gate command, each test tier
(`kit`, `integration`) and any other `gateTimeouts` key, with its effective minutes and whether they are built in or from
a settings layer. **Edit time limits…** has one box per row (empty keeps the built-in limit) and the same three layer
choices. Saving replaces that layer's whole `gateTimeouts` (`writeTimeoutsLayer`, or `teamGateEdit` for the project); all
boxes empty removes the key. Layers are not merged per command, so a local list hides the project's
([conventions](conventions.md#time-limits-per-command-bw-nfrt)). Tests: `gates page: time limits`, `gates: write time limits`.

**Gates for this bead…** is a button in the bead panel's *Gates* row (the same row lists the bead's `gate_override` with
who set it and when). It asks which gate and how strictly, then `setBeadOverride` writes `gate_override` (JSON of
`{<gate>: {entries, by, at}}`, other gates kept) and reads it back; `by` and `at` are what lets the resolver accept a loosening
(D2). A blank person is refused. That the writer is a user and not a session is still bw-uvke.8's guard.

Epic demo *(bw-uvke.16)*: `npm run demo:capture -- gates-demo` (`scripts/demo/run-gates-demo.js`, driver
`src/test/demo/gatesDemo.demo.ts`) sets a project policy (bugs in `docs/**` merge automatically, `kit/hooks/**` needs a person before
launch and merge, decisions reviewed after merge), dispatches three scripted beads and writes `docs/demos/bw-uvke/` (README,
screenshots, recording): one merges with no user, one is held at launch until Approve launch, one lands and waits in Review.

Capture: `npm run demo:capture -- gates-edit` writes `docs/demos/bw-uvke.6/` (the editor, the lock, the bead-panel verb).

### Points for the reviewer (of "Today", above)

Places where the sources disagree or where the page makes a judgement call; check these first.

- **Is Merge offered on a failed bead?** The decision screen section says a failed bead offers
  Show Session and Set aside "never *Merge*" (`docs/design/conventions.md:1205-1207`), and the
  Merge verbs section says Merge is offered in Ready to merge only (`:1178-1180`). But
  `DispatchActions.merge` also queues a bead waiting after a failure whose recorded verify
  passed (`src/dispatch/actions.ts:472-478`), `mergeOverride` queues a `checks-failed` bead
  (`:495-525`), and the bead-panel menu offers `mergeBead` for `needs-input` and `failed`
  states (`package.json:908-912`). The table row for C6 follows the code.
- **`permission` as a waiting reason** is listed by the lifecycle but "not written yet"
  (`docs/design/conventions.md:92`); the table treats a permission ask as a live prompt in the
  session's terminal, not as a lifecycle state.
- **C8 includes the Stealth merge watcher** (`docs/design/conventions.md:96`) because it is how a
  pull-request landing becomes a close; for the default `queue` merge path it does not run.
- **Configuration column:** "fixed" means no setting or file key changes the check; it does not
  mean the code could not be edited. The `validations` table is the only place a project adds a
  check of its own.
