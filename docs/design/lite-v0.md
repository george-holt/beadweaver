# Lite v0 — the first release

[Spec index](index.md) · Source:
[v2 §Execution backends](source/technical-design-v2.md#execution-backends),
[§Cockpit](source/technical-design-v2.md#cockpit); rollout phase 1 in
[product.md](product.md#rollout)

*(partly built — each row says which)*

The cockpit on the **lite backend**, on native Windows: beads only, sessions launched by the
extension in VS Code terminals. **Gate:** a week of parallel beads launched from the cockpit
with no collisions.

| capability | lite implementation | status |
|---|---|---|
| Read beads | `bd ... --json` through the backend interface | built — [architecture.md](architecture.md) |
| Bead list with status, filters, "claimed by a session" badge | Issues tree and Issues list | built (bw-1vx.3, .8, .9) |
| Shared labels and metadata | [conventions.md](conventions.md) | not built |
| Eligibility check | `checkEligibility`: not `dispatch-*` or `human-only` (nor a leftover `draft` label, a retired hold: the Draft state, Drafts view and Approve were removed in bw-qktp, [conventions.md](conventions.md#lifecycle)), has acceptance criteria; no footprint rule (shelved, [conventions.md](conventions.md#footprints-shelved)) | built; run by the launcher and the queue |
| Launch | `beadweaver.launchBead`: re-checks eligibility and that `/bw-dispatch` is not shadowed ([command-names.md](command-names.md)), creates `bead/<id>` and `.beads/worktrees/<id>`, sets `dispatch-running` and `in_progress`, records `git_branch`, `git_worktree_path` and the chosen `dispatch_session`, and runs `claude <permission flags> --session-id <uuid> "/bw-dispatch <id> <handoff>"` — the interactive TUI — in a hidden `bead <id>` terminal ([conventions.md](conventions.md#launch-and-takeover)); its handoff triggers push and verify, and the session stays alive until the bead lands or is set aside | built (bw-phfp; dispatcher-owned launch bw-rdcs.2; hidden terminal bw-eptd.2; `claude -p` background launch and `processRunner.ts` removed bw-eptd.7: [launcher.ts](../../src/dispatch/launcher.ts), [beadWorkspaces.ts](../../src/dispatch/beadWorkspaces.ts), [sessionExit.ts](../../src/dispatch/sessionExit.ts)) |
| Concurrency cap | the `beadweaver.lite.maxSessions` setting (VS Code Settings, user scope only; default 8, bw-jbnb.7; the project file's `sessionCap` of bw-zeev is gone, bw-yava): beads labelled `dispatch-running` | built (bw-phfp) |
| Editing project settings | **Beadweaver: Open Project Settings** (`beadweaver.projectSettings`) opens, creating `{}` if absent, `~/.beadweaver/projects/<name>.json`; `schemas/project-settings.schema.json` (and `machine-settings.schema.json` for `~/.beadweaver/machine.json`, empty until a setting is read from it) is registered through `jsonValidation` for autocomplete and validation. A test fails when `readProjectSettings` reads a key the schema lacks: a bead that adds a setting adds it to the schema | built (bw-unfy.4) |
| Stall detection | timer, only while VS Code is open | built (bw-exnc, bw-grbz): `StallMonitor` ([src/dispatch/stall.ts](../../src/dispatch/stall.ts)) with real adapters ([stallAdapters.ts](../../src/dispatch/stallAdapters.ts): newest mtime under the bead's `git_worktree_path`, skipping `.git`/`node_modules`/`.vscode-test` and never stating a `*.asar` entry (bw-ajmk: Electron's patched `fs` locks one for the process's lifetime on stat), capped at 20k entries), started in `activate`; `buildInbox` takes its stalled ids. Setting `beadweaver.lite.stallMinutes` |
| Verify | the extension reruns build/tests in the worktree and checks handoff, per-AC evidence and test integrity before `dispatch-needs-merge` ([conventions.md](conventions.md#verify)) | built (bw-jdrv decision; bw-yvkd git adapter and session-end trigger) |
| Launch permissions | the dispatched session runs under launch-scoped rules (`--permission-mode dontAsk`, deny `git push`, ask for `bd close`, `git merge` only with a bead branch checked out (bw-cjbv), edits only in its worktree, build commands allowed), on launch and on retry; a refusal ends as a `needs-input` handoff ([conventions.md](conventions.md#permissions-bw-napf)) | built (bw-napf; [permissions.ts](../../src/dispatch/permissions.ts)) |
| Verify retry | a failed verify goes back to the same session once (typed into it while it is live, else `claude --resume <dispatch_session>` in a hidden terminal, bw-eptd.4; the failure details; `beadweaver.lite.verifyRetries`, default 1) before the bead waits on you; a handoff `blocked` or `needs-input` never retries; `dispatch_retry_count` is reset on sling ([conventions.md](conventions.md#retry-bw-rdcs5)) | built (bw-rdcs.5) |
| Show Session, and the five verbs | Every bead waiting on you offers *Show Session* (bring its own session forward, or resume it in its terminal; its next handoff is verified), *Verify now*, *Merge*, *Set aside…* and *Hold*; offered on the Dispatch panel, Sessions view, dispatch bar and Needs You; Relaunch is for a session-lost bead or a stopped session, which also offers Set aside… ([conventions.md](conventions.md#resume-and-connect-bw-rdcs8)) | built (bw-eptd.7; replaces bw-rdcs.8's *Answer questions…*, *Send back…* and *Connect…*) |
| Merge watcher | detect a bead's merge on `main`; close, release, clean up — only if it was verified; otherwise flag it | `watchMerges` ([src/dispatch/mergeWatcher.ts](../../src/dispatch/mergeWatcher.ts)) and the real git adapter `gitMergeGit` ([src/dispatch/mergeGit.ts](../../src/dispatch/mergeGit.ts), bw-zywh.1) built; queue merges are recognised by `merged_commit` on main (bw-rdcs.6); wired (bw-qzaq): `MergeWatch` runs on every snapshot change (`.beads` watcher + safety poll), closes merged `dispatch-needs-merge` beads, stamps `merged_unverified` on the rest (the inbox reads it) and warns once per flag/error |
| Session registry | `SessionRegistry` ([src/dispatch/sessions.ts](../../src/dispatch/sessions.ts), bw-bhmc.3): opens, focuses, shows, hides and lists `bead <id>` terminals (`liveSessions()`; background processes, `startProcess`, removed bw-eptd.7), emits change and session-ended events, and re-associates existing `bead <id>` terminals by name on activation (`adopt()`). A relaunch of a bead that records `git_worktree_path` opens its terminal there | built; see [session persistence](#session-persistence-across-reload-bw-bhmc3) |
| Takeover | Removed (bw-eptd.6): every bead follows one lifecycle whoever started its session. *Start & show* (`beadweaver.startSessionBead`) slings an Eligible bead with its session shown; *Show session* reaches a live one; out: Set Aside… ([conventions.md](conventions.md#ownership-verbs-start--show-stop-set-aside-bw-rdcs9-bw-vbvr-bw-eptd6)) | built (bw-phfp, bw-rdcs.9); replaced (bw-eptd.6) |
| Graph | the bead graph in the Dispatch panel's centre column: tiers by blocker depth, the unblock path of the selected bead ([architecture.md](architecture.md#bead-graph-bw-bhmc8)); the standalone `beadweaver.openGraph` tab (bw-mewp) is retired | built (bw-bhmc.8) |
| Bead panel (rung 1: status, handoff, verify) | [architecture.md](architecture.md#bead-panel-bw-1vx5); verify results await the verify step | built (bw-1vx.5) |
| Attention inbox | [architecture.md](architecture.md#attention-inbox-bw-dzsp-retired-bw-aujf): model, HTML and answer write (bw-dzsp); panel and `beadweaver.openInbox` command with answer box and open-diff (bw-wmkt) | built, later retired into `model.needsYou` (bw-aujf) |
| Queue and Sessions trees | sidebar trees over the dispatch model: the queue in rank order, held and unmanaged beads with their §4.1 state; commands Start Next, Start Bead…, Start & Show, Relaunch, Set Aside…, Show Bead…, Refresh, each with a ranked QuickPick ([architecture.md](architecture.md#queue-and-sessions-trees-bw-bhmc4-first-built-as-the-queue-tab-bw-1vx4)). Replaces the Queue tab | built (bw-bhmc.4) |
| Capacity gate | `decideGate` ([src/dispatch/capacityGate.ts](../../src/dispatch/capacityGate.ts), bw-yjdk.4), applied by the wait queue before it starts a queued bead: if starting it would push the window or week past its reserve before reset, the pass starts nothing more, holds the waiting beads with `window:`/`week:<resetISO>` and raises one Needs You ask (Continue / Continue just this one / Hold until reset); no answer holds, held beads start by themselves after the reset ([conventions.md](conventions.md#the-capacity-gate-the-queue-asks-before-it-would-run-out-bw-yjdk4)). A bead slung directly is not gated | built (bw-yjdk.4) |
| Merge queue | `MergeQueue` ([src/dispatch/mergeQueue.ts](../../src/dispatch/mergeQueue.ts), git side `gitQueueGit` in [mergeGit.ts](../../src/dispatch/mergeGit.ts), bw-rdcs.6): processes `dispatch-merging` beads one at a time — re-check on current main, squash with the handoff summary, push `main`, record `merged_commit`, close, delete `bead/<id>` locally and on origin, remove the worktree; failure goes to Stuck with `main` untouched ([conventions.md](conventions.md#merge-queue-bw-rdcs6)). | built (bw-rdcs.6) |
| Merge and Merge… | `DispatchActions.merge`, the review in `mergeReview.ts` (removed by bw-nqer: Merge now reviews on the decision screen, [dispatch-views.md](dispatch-views.md)), `mergeBead` / `mergeReviewBead` on Ready-to-merge beads in the Dispatch panel, Sessions and Needs You; replace `/merge-bead` and merge mode `ask` ([conventions.md](conventions.md#merge-verbs-bw-rdcs10)) | built (bw-rdcs.10) |

Not in lite: scheduling, the cache refinery, advisors (on-demand calls at most), unattended work.

This table states scope; the bead store is authoritative for which bead delivers each row and
its status — check `bd show` before relying on it.

## Session persistence across reload (bw-bhmc.3)

**What is built.** On activation `adopt()` registers every terminal in the window named exactly
`bead <id>`, and reports it live only if its shell pid equals the one `open()` recorded in
workspaceState (bw-avdy; tested with a fake window:
[sessions.test.ts](../../src/test/suite/dispatch/sessions.test.ts)). A revived terminal has a new
shell pid, so it is registered (focusable) but ended. It still cannot see that a command finished
while no window was listening, so a surviving shell whose `claude` exited in that gap reads as live
until its terminal closes.

**Spike: does `claude` survive a window reload on Windows? — ANSWERED in a test instance: no; CONTRADICTED in a real window (bw-gjbv,
2026-10-06/07, VS Code 1.140.0).** A user at a real window turned out not to be the only way to
answer this: an agent cannot reload the window it runs in, but it can launch a *separate* VS
Code instance via `@vscode/test-electron` and reload or quit **that** one instead, then check the
recorded terminal pid from outside it at the OS level (`tasklist`). That sidesteps the limitation
rather than contradicting it.

Result (`npm run spike:reload`, driver: [scripts/spike/run-reload-spike.js](../../scripts/spike/run-reload-spike.js), specs:
[reload.spike.ts](../../src/test/spike/reload.spike.ts), [quitReopenCheck.spike.ts](../../src/test/spike/quitReopenCheck.spike.ts),
[quitReopenCreate.spike.ts](../../src/test/spike/quitReopenCreate.spike.ts)):

- **Reload**: a `bead <id>` terminal's shell pid does **not** survive `Developer: Reload Window`
  — the pid recorded before the reload no longer exists afterward (`tasklist` confirms it).
  Triggering the reload also ends the whole test-electron run; nothing inside that process
  resumes to observe a "phase 2".
- **Full quit + reopen**: relaunching the same profile/workspace does not bring the terminal tab
  back at all (`terminalPresentAfterReopen: false`), let alone with the same pid.

Both scenarios ran with `terminal.integrated.enablePersistentSessions` at its default (true), but in a
**fresh profile in a test-electron instance**, which is not a normal window.

**Measured in a normal window (2026-10-08, bw-avdy), superseding the test-electron result above.**
A throwaway probe extension in a normal VS Code 1.141.0 window (not test-electron; fresh
user-data-dir, default `enablePersistentSessions`) opened a terminal named `bead bw-probe` running a
no-token `node` sleeper that logs its own pid, then triggered the reload and the quit from a trigger
file. Reload: the terminal's shell pid (66252) and the sleeper (78788, a single `start` line) were
both unchanged and alive, and the terminal was in `window.terminals` at activation. Full quit +
reopen: both pids were dead, and the terminal came back as `bead bw-probe` with a **new shell pid**
(101544) and no new sleeper start (the command is not re-run). So a reload keeps the same session; a
quit leaves only a revived shell. `adopt()` therefore compares the terminal's shell pid with the one
recorded at `open()`
([src/dispatch/sessions.ts](../../src/dispatch/sessions.ts), tested in
[sessions.test.ts](../../src/test/suite/dispatch/sessions.test.ts)). Limit: the process was a sleeper,
not a real `claude`; the 2026-10-07 user observation of Claude Code panes returning is consistent
with this but was not pid-compared.

## Do background sessions survive a reload? (bw-pnct)

*Historical (bw-eptd.7): Lite no longer runs background `claude -p` sessions; every session is a terminal. Kept as the
record of what was measured.*

The test above is about interactive terminals. A dispatched session is different: the launcher
spawns `claude -p` with stdio ignored and `shell: true`
([processRunner.ts](../../src/dispatch/processRunner.ts)), no terminal, tracked only in memory
(`SessionRegistry.processes`). Nobody has measured whether that process outlives *Developer:
Reload Window* or a quit. The tooling in [scripts/survival/sleeper.js](../../scripts/survival/sleeper.js) makes it
one procedure, with a sleeper that takes no tokens but goes through the same spawn path.

**Procedure** (Windows; repo root; `npm run` scripts take extra arguments after `--`):

1. Settings: `"beadweaver.lite.sessionCommand": "node <repo>/scripts/survival/sleeper.js {id} 10"`.
   The sleeper sleeps 10 minutes, prints nothing, writes a `blocked` handoff through
   [handoff.js](../../scripts/dispatch/handoff.js) and exits 0. Do the whole procedure inside the
   10 minutes (pass a larger number to allow longer).
2. Start a throwaway ready bead (Start Bead…). Its `dispatch-running` label appears.
3. `npm run survival:snapshot -- --label before`. Lists every process whose command line contains
   `sleeper.js` or `--session-id` (override with `--match a,b`) with pid, parent pid and start
   time, and appends to `.survival/snapshots.json`. Expect the `node` sleeper under a `cmd.exe`
   under the extension host. Your own shell command lines can match too; ignore those.
4. *Developer: Reload Window*. Wait for the extension to activate.
5. `npm run survival:snapshot -- --label after`, then `npm run survival:diff`. It prints, for the
   last two snapshots: **survived** (same pid and same start time), **died**, **new**, and
   **re-parented** (a survivor whose parent pid changed). A reused pid with a different start
   time reads as died plus new.
6. `bd show <id>`: the `dispatch-*` label and whether a `verify` key was written. If the sleeper
   outlives its 10 minutes, a `handoff` metadata key appears and the dispatcher should verify it.
7. Record a row in the table below. Repeat with a full VS Code quit and reopen (snapshot before
   quitting and after reopening), and once more for an interactive terminal session (clear
   `sessionCommand`; `beadweaver.launchBead`; snapshot with `--match claude`).

**Reading the outcome.**

| Diff and bead state | Meaning |
|---|---|
| Sleeper pids under **died** (or never reappear) | The process dies with the window. A reload loses every background session: the reconciler (bw-rzuv.1) must treat a `dispatch-running` bead with no live process after activation as stuck, and `adopt()` must not present anything as live. |
| Sleeper pids **survived**, but no `verify` key and the label stays `dispatch-running` after the sleeper has exited | The process outlives the window but the extension, having lost its in-memory registry, never notices the exit. The reconciler must re-attach by `dispatch_session` / process start time or time out; `adopt()` alone is not enough. |
| Sleeper pids **survived** and `verify` fires after it exits | Background sessions are fine across this event; no reconciler change is needed for it. Note whether the parent was **re-parented**: if so, ownership by parent pid is not a usable test. |

**Results** (fill in from a real window; one row per run):

| VS Code version | Date | Event (reload / quit / terminal) | Process survived (Y/N) | Same pid (Y/N) | Verify fired (Y/N) | Label after |
|---|---|---|---|---|---|---|
| 1.140.0 | 2026-10-08 | reload (background sleeper, bw-demo demo-bye) | Y: the real sleeper (leaf node pid 75540) and the Volta shim above it survived; only the tracked outer `cmd.exe` (62632) died | Y | N | `dispatch-running`, `handoff`/`outcome` written, no `verify`; Sessions view: session-lost |
| 1.140.0 | 2026-10-08 | quit (full File > Exit, reopened from an external terminal; demo-lang) | Y: same shape, leaf pid 25452 survived, tracked `cmd.exe` (91812) died | Y | N | `dispatch-running`, `handoff`/`outcome` written, no `verify`; Sessions view: session-lost |
| 1.141.0 | 2026-10-08 | terminal, reload (probe extension, normal window, sleeper in `bead bw-probe`) | Y: shell 66252 and sleeper 78788 alive after reload | Y | n/a | `adopt()` now live iff recorded pid matches (bw-avdy) |
| 1.141.0 | 2026-10-08 | terminal, quit + reopen (same run) | N: shell and sleeper both dead; terminal revived with new shell 101544 | N | n/a | `adopt()` ends it (bw-avdy) |

**What the two background rows mean (2026-10-08, bw-pnct).** On this machine `node` on PATH is the
Volta shim, so a sling spawns `cmd.exe` (the pid the extension tracks) -> shim `node` -> `cmd.exe /C` ->
the real `node`; a real `claude -p` has the same shape wherever `claude` is a shim. Reload and quit both
kill only the tracked outer `cmd.exe` (a child of the extension host) and leave the rest running: the
session finishes, writes its handoff, and nothing verifies it. The second row of the outcome table
above applies: the reconciler (bw-rzuv.1) must verify a `dispatch-running` bead that has a handoff and
no `verify` on activation, and must match a still-running session by its command line (`--session-id`,
or the sleeper's bead id), never by parent pid, because the tracked pid is gone before the session is.
The two beads were left in that state on purpose as live specimens (bw-demo `demo-bye`, `demo-lang`).

Decision consequences of each outcome: [decisions/process.md](../decisions/archive/process.md#background-session-survival-test-what-each-result-means-2026-10-08-bw-pnct).
