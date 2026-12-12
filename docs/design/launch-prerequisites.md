# Launch prerequisites: verification commands *(built, bw-thax.3)*

A bead is not started while the project has nothing to verify it with. Verify reruns the project's **gate commands** (`gateCommands`,
the `bead.merge-gate` validation) in the bead's worktree; with none, the rerun step fails ("no build/test commands configured") after
the agent's work is done and cannot be fixed from the bead's session. JaStudy's `machineTranslate-i1oa` ran to the end and failed that
way (bw-thax.3), so the check moved to the front.

## The refusal

- **What is checked:** the effective gate list (`gateCommandsOf(validationsOf(project settings))`, `src/extension.ts verifyCommands()`),
  read fresh at each launch. Empty or all blank: refused. Any command: never refused.
- **Where:** the launcher's `verificationMissing` port (`src/dispatch/launcher.ts`, the 21st constructor argument), asked before
  anything is claimed, on every path that starts a session: Sling (`launch`), Sling epic's enqueue (`enqueueMany`), the wait queue's
  start (`startQueued`) and a relaunch (`relaunch`). Reason `no-verification`; the bead keeps its state (a queued bead stays queued).
- **The one action:** the message names it ("Set up verification"), and every toast that reports a refused launch
  (`warnNotStarted` in `src/views/dispatchCommands.ts`) carries it as a button that runs `beadweaver.setUpVerification`. It is also in
  the command palette as *Beadweaver: Set Up Verification*.
- bw-thax.1 (a preflight page) should call the same check (`verificationMissing`), not a second one.

## The setup session

`beadweaver.setUpVerification` opens a visible terminal named *Set up verification* in the **main checkout** and runs
`claude <flags> --plugin-dir <plugin> "/beadweaver-kit:setup-verification <script>"` (`verificationSetupCommand`,
`src/dispatch/verificationSetup.ts`). The shipped prompt is the kit command `kit/commands/setup-verification.md`, carried by the
extension's plugin:

1. read the repo's build and test entry points (justfile, Makefile, package.json scripts, pyproject, CI workflows, CLAUDE.md);
2. run each candidate, with the user's approval, to see that it works and how long it takes;
3. agree the list with the user in conversation (AskUserQuestion; a question back is not a go-ahead);
4. write it through the script and show the read-back.

**What the session may do** (`verificationSetupFlags`, `src/dispatch/permissions.ts`): Read, Glob, Grep, read-only `git`
(`status|diff|log|show|branch|rev-parse|ls-files`) and `node <script>` run unasked; mode is `default`, so every other command,
including a candidate build or test, asks the user in the terminal. Denied outright, each with a PowerShell twin: `git push`,
`git merge`, `bd close`, the plain shell-edit forms, and the `Edit` and `Write` tools. The script is the only writer.

## The writer

`node scripts/set-gate-commands.js [<repo>] -- "<cmd>" "<cmd>"...` (a thin wrapper over `dist/set-gate-commands.js`, built from
`src/settings/setGateCommands.ts`; listed in `.vscodeignore`). The repo defaults to the current directory, which is the main checkout.
It writes `gateCommands` into the project's settings file (`~/.beadweaver/projects/<key>/settings.json`, via `projectSettings`, never
a VS Code setting, other keys kept), reads it back through `readProjectSettings` and prints the list. It **refuses**: an empty list or
a blank command, a command the permission layer's inert filter (`INERT`, `src/dispatch/permissions.ts`) would refuse (a command that
could not run unasked in a session cannot be a gate), and a leading `-`. Exit 0 written and read back, 1 refused, 2 usage.

## Beyond the gate: Set Up Validations... *(bw-smtx)*

After the gate the same session walks the rest of the validations table (gate paths, after-merge tiers, scheduled runs, red-main
response, queue rerun, allowed commands) and writes it with `node scripts/set-gate-commands.js [<repo>] --table '<json>'`; the steps,
defaults and refusals are in [conventions.md "Validations"](conventions.md#validations-one-declared-table-bw-djaj). **Beadweaver: Set
Up Validations...** (`beadweaver.setUpValidations`) runs it again on a configured project, from the saved table. The permission flags
are unchanged: `--table` and `--show` are the same `node <script>` the session may already run.

## Why

- **Refuse at the front, not at verify.** The work is the expensive part; a refusal before the claim costs nothing and leaves the bead
  as it was.
- **A session, not a QuickPick of defaults.** Detected defaults (`npm test`) would have missed JaStudy, whose gates are `just test` and
  `just typecheck`; only a read of the repo, and the user's yes, finds the real ones.
- **No reload.** The refusal reads the settings at each launch, so the next Sling after the script writes goes through.
