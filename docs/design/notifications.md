# Notifications: persistent alerts (bw-cbxp)

Most Beadweaver notifications are passing: a warning or info toast that fades after a few seconds
(`showWarningMessage`, `showInformationMessage`). That is right for "done" and for "FYI", and wrong for a
condition the user must not miss while they are looking at something else. This page says which conditions
are **persistent alerts**, and how one is raised.

## Which conditions raise a persistent alert

| Condition | Alert | Buttons | Why it is one |
|---|---|---|---|
| Claude capacity about to run out (either period on pace to run out, or into the user's reserve: the same condition as the low-fuel warning, `capacityWarning`) | "Claude capacity is about to run out. *Window runs out ~14:00 at this pace; resets 19:20*" | **Open Active Beads** | Beads queue or stall with no other sign, and the user can still act (start fewer beads) only while it is ahead of them |
| Backup paused (a push was rejected because the destination holds changes this store did not write) | the standing notice text | **Choose another destination**, **Stop backing up** | Nothing is backed up until the user decides, and Beadweaver never forces the push |
| The merge queue's target branch fails a build or check (bw-ycay): GitHub's checks failed on the head the queue last landed, or an open Red main bead names that commit (`red_main_commit`) | "GitHub's checks failed on *feature/report*, the branch Beadweaver merges into. Failed on commit *a1b2c3d4e5f6*: *build, e2e (timed out)*. *1 other check was cancelled.* Beadweaver's own check failed too: *Red main: …* (*bw-xxxx*)." With only the Red main source: "Beadweaver's own check failed on *feature/report*, the branch Beadweaver merges into: *Red main: …* (*bw-xxxx*)." (wording: bw-nqnp) | **Open the failing check** (`gh browse <sha>`), **Open the Red main bead**: whichever sources fired | Every merge is blocked until it is fixed |

The target is the branch Set Target Branch recorded, else the default (`resolveMainRefAsync`); the head is the integration ref
(`refs/beadweaver/<branch>`), a local ref. GitHub is asked with `gh api` (`ghChecksHost`, the merge gate's reader) **once per
head commit**, again only every 2 minutes while that head's checks are still running (and twice for "nothing reported"),
never on a settled head; the 30-second poll and each bead refresh only re-read local refs and the beads in memory. With no
CI, no GitHub remote, a repo that lands locally, or `gh` missing or signed out, the CI source says nothing (no error, no
retry for that head) and the Red main source still speaks. Code: `src/views/targetBranchAlert.ts`; tests:
`src/test/suite/views/targetBranchAlert.test.ts` (unit: re-raise, call counts) and
`src/test/integration/targetBranchAlert.test.ts` (a real repo, the recorded target, a scripted `ChecksHost`).

**A cancelled check is not a failure (bw-nqnp).** A check run GitHub reports as `cancelled` (stopped by a person, a newer
push or a timeout of the workflow's own) says nothing about the code, the rule main's CI watch already holds
(`mainCiWatch.ts`). `foldChecks` lists cancelled runs apart from failed ones: with nothing failed the state is `cancelled` and
**no alert is raised**; next to a real failure they are counted in the alert ("1 other check was cancelled"), not named. A
head whose checks were only cancelled is asked about again every 2 minutes, at most 10 times (`MAX_CANCELLED_REREADS`), so a
rerun that fails still raises the alert; after that it is left alone until the head moves. Why: the user saw "The merge
target main is failing … latency-bench (macos-latest) (cancelled)" on a commit where nothing had failed and the rerun was
green. The alert names the branch in plain words ("the branch Beadweaver merges into") instead of "merge target", and a
failed check by its bare name; only another conclusion is spelled out ("e2e (timed out)").

Not alerts, on purpose:

- **A check that was only cancelled** (above).
- **Capacity going unused.** Nothing is lost by looking later; it shows in the Active Beads tooltip (bw-gtxu).
- **A backup that failed but will retry**, a stalled bead, a finished session: they are in the Needs You list and the
  badge, and a passing warning is enough to point at them.
- **Anything with no button.** A persistent alert exists to be acted on.

## Why error severity

VS Code keeps a notification on screen until it is dismissed only when it has buttons **and** `Error` severity, or
has live progress. A warning or info notification with buttons still fades (checked in the VS Code 1.149.1
workbench source, `workbench.desktop.main.js`). An extension cannot set the sticky flag itself (the message service
sets it only for the two built-in authentication extensions). A `withProgress` notification held open was
rejected: it closes itself, but its only button is Cancel and it looks like work in progress. So a persistent alert
is `showErrorMessage(message, ...buttons)`; the red icon is the cost, and why the list above is short.

## Once per occurrence

`PersistentAlerts` (`src/views/persistentAlerts.ts`) is the one helper; each consumer gives it the condition's
current value whenever it may have changed.

- An alert is raised **once per occurrence**, dismissed or not. It is raised again only after its condition has
  cleared and then returned.
- The extension API cannot close a `showErrorMessage` notification. If the condition clears before the user
  dismisses it, the notification stays until dismissed. So **pressing a button after the condition cleared says
  "That problem is gone, so nothing was changed." and does nothing else.**
- Dismissing (the x, or Clear All) does nothing and says nothing.

## Built

Capacity and Backup paused (bw-cbxp). Tests: `src/test/suite/views/persistentAlerts.test.ts` (unit, the helper),
`src/test/integration/persistentAlerts.test.ts` (the real capacity outlook and a real `StoreBackup`), and the
extest scenario `npm run demo:persistent-alert` (`scripts/demo/capture-bw-cbxp.ts`: the alert still showing 25 s
later in a real window, then dismissed and not raised again).
