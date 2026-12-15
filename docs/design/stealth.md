# Stealth mode

**Status: partly built (epic bw-dfsv).** The setup choice, the recorded mode, the single mode accessor and the
Stealth `bd init` are built (bw-dfsv.1), and so is the store outside the checkout (bw-dfsv.2). Everything marked *(not built)* below belongs to a later child of the epic.

## What it is

A developer who wants Beadweaver in a team repo that has not adopted Beads should not leave Beads or Beadweaver
in the team's tree, remote or history. Each repository is therefore **Stealth off** or **Stealth on** (stored as
`shared` and `stealth`, renaming them is bw-gmwb), by the user's own recorded choice.

**One store, either way (bw-egej.7).** The choice is only about what shows in the project's history and remote. The
bead store itself is the same in both: on this machine, no Dolt remote, `.beads/` hidden by `.git/info/exclude` and never
committed, no bd git hooks. `initializeBeadStore` (`src/backend/stealth.ts`) makes it for both, so the table's Shared
column describes what *was*: the committed `.beads/`, `refs/dolt/data` and `bd init` hooks are gone. Someone running `bd sync` by hand can still share a store: unsupported. A repo whose store already syncs to its code remote gets a warning, not a block
*(not built: a later child)*. What a Stealth-off merge should leave in the commit for later developers is bw-fhcx. Why the choice is the user's, why it lives outside the repo, and why only local ignore
mechanisms are used: [docs/decisions.md](../decisions.md) ("Stealth is the user's explained choice at setup",
"In Stealth, only local ignore mechanisms", "Stealth lands by pull request").

| | Shared (today's behaviour) | Stealth |
|---|---|---|
| Working tree | `.beads/` and the tools are committed | nothing added; `.beads/` hidden by `.git/info/exclude` |
| Remote | `bead/*` branches, `refs/dolt/data` | nothing *(not built: bw-dfsv.5)* |
| History | bead ids in commit subjects | none *(not built: bw-dfsv.6)* |
| Landing | the queue squashes and pushes `main` | the queue opens a pull request (built, bw-dfsv.6: [Landing by pull request](#landing-by-pull-request-bw-dfsv6); the bead following its PR to Merged is *not built*: bw-dfsv.7), or, by the `landing` choice, squashes onto the local target branch and pushes nothing ([Landing locally](#landing-locally-bw-perw)) |
| Git hooks and config | `bd init` may set `core.hooksPath` | none installed, no git config written |
| Backup | may sync to a remote | local only |

An unset repo behaves as Shared. Whether the repo tracks `.beads/` only **pre-selects** the recommendation
(tracked: Shared; untracked: Stealth); nothing is applied until the user presses Save.

**A folder with no git (bw-dmyj):** setup will create the repo, so no mode is pre-selected and none is marked
suggested (human decision 2026-11-12); the recommendation rule above is unchanged for an existing repo. The page also
asks only for what the folder lacks (`src/views/setupNeeds.ts`, facts read by `src/backend/folderFacts.ts`): the
branch name (no git; default `init.defaultBranch`, else `main`), git `user.name` / `user.email` (when the effective
config lacks them) and the bead id prefix (always; derived from the folder name the way `bd init` does, refused when
bd would refuse it). This bead only asks and validates; later beads (bw-pwys, bw-yqgh) act on the answers.

**The page opens at once and git fills in after (bw-whwv):** Choose Setup… draws the tab from what needs no git (the
mode cards, the help text, the bead id prefix) and runs no git before the first paint. `src/views/setupGit.ts` then reads
git off the host thread: `ls-files` for tracked `.beads/` (`beadsTrackedAsync`), one `for-each-ref` over `refs/heads` and
`refs/remotes/origin` for the branch list and the ref check, one `symbolic-ref` for `origin/HEAD`, the default branch from
the pure `pickMainBranch` (kit/hooks/lib/main-branch.js) over those refs, and `readFolderFacts` for git, identity and
`init.defaultBranch`. The host posts a `details` message that fills in the suggested badge and its explanation line, the
tracked-beads warning, the missing identity and branch fields, the default branch and the branch list. The page tells the
host each pick (`picked`) and applies the late details only while no card is checked, so a pick made first is never
overridden. Save waits for the read, then uses the same facts. Choose Setup… is timed like the other forms
(`openSetupCommand`, view `setup`, `FormLatency`): from the command to the page being drawn. Still blocking, and
converted by bw-ntkg: the Save path (`beadsTracked` in `setupSave.ts` when the read failed, `setTargetBranch`).

**The page reads in one pass (bw-bafa):** the two mode cards sit in a CSS grid (`repeat(auto-fit, minmax(280px, 1fr))`)
that stacks them when the tab is narrow, and each card's two lists are closed `<details>`. Each section shows one line of
help (`class="help"`); the rest is under a closed *More*. The target branch is one input with a `<datalist>` of the
local branches (the late `details` message refills its options). *What this folder needs* is a hidden section unless git
or an identity is missing, and is the last section before the footer so revealing it moves nothing visible; the bead id
prefix has its own *Bead id prefix* row. Backup is one line with *Back up the bead store...*, which posts `backupStore`
and the host runs `beadweaver.backupStore` (the page stays open). Save choice and Cancel (`cancel` closes the tab and
records nothing) sit in a sticky footer with the approval plan just above them and the one `#status` line.
`#why` and `#status` reserve a line of height so late git details do not shift the page.

## Where the text lives

One source: `MODE_OPTIONS` and `STORE_OPTIONS` in `src/backend/stealth.ts`. The setup page
(`src/views/setupHtml.ts`) renders cards from it. The Get started walkthrough does not repeat the comparison: its
first step (`media/walkthrough/setup.md`) defines a bead and opens the page (bw-zdaz).

The page opens with a header row, *Bead store: `<folder>` [Change...]* (bw-huzd). Change... runs
`selectRepository`, so the choice is saved where it always was: `.vscode/settings.json` in Shared, the
`~/.beadweaver/projects/<name>.json` file (`repositoryPath`) in Stealth, never the repo. The page keeps one `repoRoot`,
so after a saved change it closes and `reopen` (the `beadweaver.chooseSetup` command) shows it again with fresh deps; a
cancelled pick changes nothing. *Select Bead Repository...* stays in the Command Palette.

## Setup flow

1. **Walkthrough.** `beadweaver.firstRun` has the step *Choose how Beadweaver lives in this repo* second, after
   choosing the repository. Its button runs `beadweaver.chooseSetup`. It completes on the context key
   `beadweaver.modeChosen` (set when a choice is recorded, and at activation when one already is): the choice is
   not a VS Code setting, so `onSettingChanged` cannot see it.
2. **First open.** On activation, a workspace with a `.beads` folder and no recorded choice opens the same page
   (setting `beadweaver.setup.promptOnOpen`, default on; never under the extension-host tests).
3. **The page** (`src/views/setupPage.ts`): the two modes side by side with what changes for the user and what a
   teammate would see; for Stealth, where the store lives (in the checkout, excluded: the page warns that
   `git clean -fdx` deletes it; or under `~/.beadweaver/stores/<project>/`, see [Store outside the checkout](#store-outside-the-checkout)). Choosing
   Stealth where `.beads/` is already tracked shows an explained warning (`TRACKED_BEADS_WARNING`): hiding does not
   un-commit. Below the mode choice, an optional *Target branch* field (bw-rjqy) with a list of the repo's local
   branches to pick from (picking fills the field; an origin-only branch is typed): the branch beads land on when it is
   not the default (empty = the default branch; a branch that exists neither locally nor on origin refuses the whole
   save). The walkthrough has a matching optional step after this one, and *Beadweaver: Set Target Branch* changes
   it later ([conventions.md, Target branch](conventions.md#target-branch-bw-rjqy)).
   **Usage figures** (bw-egej.2): bd 1.3.1 and Dolt each send anonymous usage figures to their makers by default (bd:
   command names, version, OS to gastownhall-eventsapi.com; Dolt: doltremoteapi.dolthub.com). The page says so
   (`USAGE_METRICS_STATEMENT`) and offers one checkbox that turns both off (`bd metrics off`, `dolt config --global
   --set metrics.disabled true`); unticking turns both on. The box starts at the real state, read when the page opens
   (`src/backend/usageMetrics.ts`), and Save sends it only when the user changed it: not choosing changes nothing. Both
   settings are user-global, so tests run with an isolated home (`src/test/integration/usageMetrics.test.ts`).
4. **Save choice** (`saveChoice`, `src/views/setupSave.ts`, bw-mmxu) runs these in order; nothing is changed or
   recorded before step 2 is answered, and any failure keeps the page open with the reason in its status line:
   1. **Reconcile** (`reconcile`, `src/backend/setupReconcile.ts`). Compare the repo with the chosen mode and list each
      mismatch with the change that fixes it, what it touches, and whether teammates will see it. Both modes keep the
      same kind of store (bw-egej.7), so the checks do not depend on the mode; only where the store lives does. The
      mismatches, in the order their fixes run: `.beads/` is tracked (fix: `git rm -r --cached` and one commit
      "Stop tracking .beads/" on the current branch, **teammates see it**; refused when the user already has other
      changes staged, and the index is put back if the commit fails); `.git/info/exclude` lacks `.beads/` or
      `test-results/` (fix: add the lines); the store is still in the checkout though Stealth on chose the home folder
      (fix: move it); no store exists (fix: `bd init --stealth --non-interactive --skip-hooks --skip-agents --prefix <the
      id prefix from the page>`, `initializeBeadStore`, the one `bd init` for both modes: no Shared variant that commits
      `.beads/` exists, and the probe that chose these flags is under [`bd init` in Stealth](#bd-init-in-stealth-verified-on-bd-131);
      the save adds no commit, and the cockpit reads the new store at once, `source.invalidate()` in the setup `onChosen`
      and in *Initialize Beads*, because the file watcher only watches the checkout's `.beads/`, bw-yqgh);
      the store has `sync.remote` set (fix: `bd config unset sync.remote`; skipped when the user chose *Keep syncing* for
      it, bw-uang, which then stays as a warning). A folder with no git repository lists one mismatch, `noGit` (bw-pwys,
      `src/backend/folderInit.ts`): `git init -b <branch>` with the branch from the page, `user.name` / `user.email` set
      **repo-local only** when the page asked for them (the global git config is never touched; the "folder init git"
      integration test compares a temp `GIT_CONFIG_GLOBAL` byte for byte), then `git commit --allow-empty -m "Initial
      commit"`, so the merge queue and worktrees have a main branch with a commit. Nothing else can be read without a
      repository: once it exists, Save lists the rest (exclude, store) for approval in a second round.
   2. **Approval.** When anything is listed, the page shows each change and asks. *Approve* sends the same choice with the
      ids shown (`approve`); only a message that lists every current id applies anything. *Decline* leaves the repo and
      `~/.beadweaver/projects/<name>.json` byte-identical and the page open. A missing dependency (3) is shown in
      the same place and hides *Approve*: nothing is applied while a tool is missing.
   3. **Dependencies** (`checkDependencies`, `src/views/setupChecks.ts`): git; bd at 1.3.1 or newer (`MIN_BD_VERSION`, the
      version the adapter is verified on); the `claude` CLI on PATH (`resolveClaudeExecutableAsync`); Beadweaver's commands
      when `installCommandsOffered` (none are shipped today); and `gh`, installed and signed in, only when Stealth on lands
      by pull request (the chosen landing, else a GitHub origin). Each missing item is listed with a command to run or
      where to get it; Beadweaver installs none of them itself.
   4. **Apply and read back** (`applyMismatches`). The approved changes run in order and are read back: each must be gone.
      The first failure stops the save, with nothing recorded (earlier changes stay; saving again finds them done).
   5. **Record** the choice in `~/.beadweaver/projects/<name>.json` as `mode` (and `storeLocation` for Stealth) by
      `writeProjectMode`, which keeps every other key in the file (`targetBranch`, when set, by `writeProjectTargetBranch`, the
      same way). The usage-figures switch is applied here, not before. Beyond the reconcile fixes above, nothing is written into the repo.
   6. **Verify, then close.** Re-read `repoMode` and the reconcile; only when both hold does the page **close**
      (bw-hzqw) and the outcome appear as a VS Code notification: warning level when one remains (`TRACKED_BEADS_WARNING`,
      or a store the user kept syncing to the code remote), information otherwise. The page can be reopened with
      *Beadweaver: Choose Setup* (a fresh panel) and the choice changed.

   Why approval comes before everything: un-committing `.beads/` is a commit teammates see, so it is offered, never done
   silently; and a refused save must leave nothing half-recorded, so the mode is the last write.
5. **Read** through `repoMode(home, repoRoot)` / `isStealth(...)` in `src/backend/stealth.ts`, the one accessor
   every later child consults.

## `bd init` in Stealth (verified on bd 1.3.1)

*Beadweaver: Initialize Beads Here* in Stealth runs `bd init --stealth --non-interactive --skip-hooks
--skip-agents` (`STEALTH_INIT_ARGS`, plus `--prefix <p>` when the page chose one) after adding `.beads/` to the common
`.git/info/exclude`. **Shared no longer has its own `bd init` (bw-egej.7, bw-yqgh):** the first table row is the probe of
what Shared's plain `bd init --prefix zz --non-interactive --skip-hooks --skip-agents` did, a commit of `.beads/`, which
a store that belongs to one person must not make. Setup therefore runs the `--stealth` row in both modes
(`initializeBeadStore`); its tests are the integration suite "folder init beads" (`src/test/integration/folderInitBeads.test.ts`):
no new commit, nothing tracked, the chosen prefix, the new store read at once.

What each variant of `bd init` did, run on 2026-11-01 in a throwaway git repo with a one-commit history, a temp
`HOME`/`USERPROFILE` and a temp `GIT_CONFIG_GLOBAL` (`GIT_CONFIG_NOSYSTEM=1`):

| Command | `git status --porcelain` | Commits | Global git config | `core.hooksPath` |
|---|---|---|---|---|
| `bd init --prefix zz --non-interactive --skip-hooks --skip-agents` | clean (a store was committed) | **+1** (`bd init: initialize beads issue tracking`) | unchanged | unset |
| same, repo with a tracked `.gitignore` and `.beads/` pre-excluded | ` M .gitignore` | 0 | unchanged | unset |
| same plus `--setup-exclude` | `?? .gitignore` (new file) or ` M .gitignore` | 0 | unchanged | unset |
| `bd init --stealth --prefix zz --non-interactive --skip-hooks --skip-agents` | **empty** | 0 | **byte-identical** | unset |

`--stealth` was the only variant that touched nothing in the repo. Its writes, as observed:

- `.git/info/exclude`: appends `.beads/`, `.claude/settings.local.json` and the Dolt patterns (`.dolt/`, `*.db`,
  `.beads-credential-key`, `.beads/proxieddb/`, `*.gate.lock*`) under a `# Beads stealth mode (added by bd init
  --stealth)` comment.
- The help text says `--stealth` edits *global gitignore and gitattributes*. On 1.3.1 it wrote **neither** (no
  `~/.config/git/ignore`, no attributes file, global git config byte-identical).
- **It does rewrite bd's own user-level `~/.beads/config.yaml`** (content seen: `no-git-ops: true`,
  `export.auto: true`, `dolt.shared-server: false`), found through the OS account: setting `HOME`, `USERPROFILE`
  and `HOMEDRIVE`/`HOMEPATH` did **not** redirect it on Windows, and making the file read-only did not stop the
  rewrite. A global `no-git-ops` would change bd's behaviour in every other repo of the user's, which the second
  Stealth decision forbids.

So `initializeBeadsStealth` snapshots that file before `bd init --stealth` and writes the bytes back if they
changed. bd cannot be stopped from rewriting it, only undone; the modification time still moves. The test-env
leak check (`scripts/test-env.js`) cannot check the restore: it compares `~/.beads/config.yaml` for presence only
(bw-vafg: session-start hooks rewrite it during a run), so the restore is asserted by
`src/test/integration/stealth.test.ts` ("stealth init"), which checks the whole row above plus: `.beads/` listed in
`.git/info/exclude`, no new commit, and the bytes of bd's user config as they were.

**Revisit** when bd offers a way to run `init --stealth` without its user-level write (then drop the restore), or
when a bd upgrade starts writing the global gitignore or attributes (the test asserts it does not).

## Store outside the checkout

Choosing *In your home folder* records `storeLocation: home`; the store is then `~/.beadweaver/stores/<project>/.beads`
(`outsideBeadsDir`, `src/backend/repositoryPath.ts`), nothing in the tree, and it survives `git clean -fdx`.
`<project>` is the project key, `<folder name>-<code>` ([conventions](conventions.md#settings-layers)), so same-named clones keep separate
stores (bw-egej.5). An old `stores/<folder name>` is renamed to the key once at startup (`migrateLegacyStore`, rename only, never over an
existing store; the first same-named clone opened takes it), and adopting a moved repo's settings moves its store too.

**Mechanism: `BEADS_DIR`** (bd 1.3.1; `bd`'s own error text says "set BEADS_DIR to point to your .beads directory").
Verified 2026-11-02 in a scratch git repo with a temp HOME: `BEADS_DIR=<store>/.beads bd init --prefix zz ...` created
the store there and left the repo with only `.git` (no `.beads`, no `.gitignore`); `bd list` from a linked worktree
with the same variable saw that store; with the variable unset, bd from the same repo said "no beads database found".
So every bd must be given the variable; there is no discovery from the checkout. `storeEnv(home, repoRoot)`
(`src/backend/stealth.ts`) is the one place it is built, empty unless the repo is Stealth with `home`:

| Who runs bd | How it gets the store |
|---|---|
| The extension backend | `workspaceEnv` (`storageProfile.ts`) adds `BEADS_DIR` to every spawn; `BdBackend` accepts the outside store as its workspace |
| Store preflight (`checkStore`, `ensureReady`) | `withEnv(execBd, workspaceEnv(...))`; `profileFor` reads `metadata.json` and the database directory from the outside `.beads` (`StorageProfile.beadsDir`), so declared and effective stores compare equal |
| Launched sessions | the terminal is created with `env: storeEnv(...)` (`extension.ts`) |
| A bead worktree | `pinWorktreeStore` writes its `.beads/redirect` at the outside `.beads` (the worktree sits under the excluded `.beads/worktrees/`), so bd there finds the store even without the variable |
| `Initialize Beads Here` | `initializeBeadsStealth(..., { storeDir })` runs the Stealth `bd init` with `BEADS_DIR` set |

Tests: `stealth outside store` (`src/test/integration/stealth.test.ts`, real bd and git, temp home) and
`stealth store choice` (`src/test/suite/views/setupChoice.test.ts`).

Not covered: the `bw` command-line tool (`src/cli/bw.ts`) builds its backend without an env, so it does not find an
outside store; and a bd run by hand in the checkout needs `BEADS_DIR` exported.

## Snapshot prompt

On activation, when bd's `export.auto` is off, Beadweaver offers to turn it on (reads become much faster). Code:
`src/backend/snapshotPrompt.ts` (pure) and `learnExportConfig` in `src/extension.ts`.

- **Wording follows the mode.** Where `.beads/` is tracked the text says the change reaches teammates; where it is not
  (Stealth) it says the change stays on this machine.
- **Stealth over a tracked `.beads/` is never prompted**: enabling it would edit a tracked file, and the setup page
  already warns about that combination.
- **"Don't ask again" asks who the answer is for.**

  | Answer | Stored | Offered in |
  |---|---|---|
  | Just this user | `snapshotPromptDismissed` in `~/.beadweaver/projects/<name>.json`, keyed by repo | Shared and Stealth |
  | Everyone on this repo | workspace setting `beadweaver.snapshot.promptOnOpen` = `false` in `.vscode/settings.json`, committed | Shared only |

  A Stealth repo commits nothing, so it is only ever offered "Just this user". The earlier per-workspace dismissal (VS Code
  storage) is still honoured.

## Leak inventory

Where the extension (or a dispatched session, at the dispatch contract's insistence) puts Beads or Beadweaver into
the team's tree, remote or history, and which child of epic bw-dfsv owns closing each. Source: a code read on
2026-10-30, with line numbers from then.

| # | Leak | Where | Owner |
|---|---|---|---|
| 1 | `.claude/commands/bw-dispatch.md` written into the repo | `src/dispatch/installCommands.ts:42` | **bw-dfsv.3 (built: Stealth launches `/beadweaver-kit:bw-dispatch-stealth` from the shipped plugin; Install Commands is not offered); since bw-aqmr Shared launches the plugin's `bw-dispatch` too and Install Commands writes nothing anywhere** |
| 2 | `.vscode/settings.json` keys | `src/views/selectRepository.ts:53`, `src/views/dispatchCommands.ts:711` | **bw-dfsv.3 (built: in Stealth `repositoryPath` and `rankMode` live in `~/.beadweaver/projects/<name>.json`)** |
| 3a | The snapshot-reads prompt told Stealth users `.beads/config.yaml` was tracked, and its "Don't ask again" lived in VS Code storage | `src/extension.ts` `learnExportConfig` | **bw-dfsv.1 (built: [snapshot prompt](#snapshot-prompt))** |
| 3b | `.beads/config.yaml` export toggle write | `src/backend/snapshotFile.ts:222` | bw-dfsv.2 (built for the outside store: the config is under `~/.beadweaver/stores/`; the checkout-store choice still writes it, excluded) |
| 4 | `bd init` commits, edits `.gitignore`, sets `core.hooksPath` | `bd init` | **bw-dfsv.1 (built: Stealth init above)** |
| 5 | The dispatch contract forces committing every untracked file in the worktree | `kit/hooks/lib/handoff.js:209` | **bw-dfsv.4 (built: [leak check](#leak-check-at-verify))** |
| 6 | `bd-merge.js` (retired, bw-bzhd) auto-committed `.beads/interactions.jsonl` | `kit/hooks/bd-merge.js:105` (removed) | bw-dfsv.4 (the check catches the path; Stealth lands by pull request, not `bd-merge.js`) |
| 7 | `bw-dispatch.md` requires committed `docs/demos/<id>/` evidence | `plugin/commands/bw-dispatch.md` | **bw-dfsv.4 (built: Stealth contract variant)** |
| 8 | `refs/dolt/data` via `sync.remote` | bd sync | **bw-dfsv.5 (built: [Nothing reaches the remote](#nothing-reaches-the-remote))** |
| 9 | `bead/<id>` branches pushed to origin | `src/dispatch/branchPush.ts` | **bw-dfsv.5 (built: same section)** |
| 10 | Squash subject `<title> (<id>)` and its self-heal lookup | `src/dispatch/mergeQueue.ts:470`, `:517` | bw-dfsv.6, bw-dfsv.7 |
| 11 | The queue pushes `main` | `src/dispatch/mergeGit.ts:276` | bw-dfsv.6 |

Already safe: `.beads/worktrees/` via `info/exclude` (bw-rggx), isolation and plugin files in extension storage,
no git config writes.

## Leak check at verify

*(built, bw-dfsv.4)* The dispatch contract makes a session commit every untracked file, so any path we failed to
ignore gets committed. In a Stealth repo only, verify adds a `stealth-leaks` check (`src/dispatch/stealthLeaks.ts`,
run by `checkBead` when `VerifyOptions.stealth` is set, which `SessionEndChain` sets per verify from the recorded
mode). Against the base of the rebased checkout, the branch must not add or change: anything under `.beads/`,
Beadweaver's files under `.claude/` (`kit/`, the shipped commands), `docs/demos/<bead-id>/`; a decision-log entry
(`docs/decisions.md`, `docs/decisions/`) citing a bead id; and no commit message may contain a bead id. A failure
names each path or commit and goes back to the session through the usual verify send-back. Shared repos are never
checked. The queue's own re-check does not run it: a branch reaches the queue only through verify.

Stealth sessions run `/beadweaver-kit:bw-dispatch-stealth`, the contract derived from `bw-dispatch.md` at plugin
build (`scripts/kit/stealth-contract.js`): evidence goes on the bead (`bd comments add`), the decision-log and
`docs/demos/` instructions are replaced, and bead ids in commit messages are forbidden.

## Nothing reaches the remote (bw-dfsv.5)

- **No bead branch push.** `gitBeadWorkspaces(...).push` (`src/dispatch/beadWorkspaces.ts`) returns without calling
  `pushBeadBranch` when the repo is Stealth (the mode is read at each push). The only branch Stealth ever pushes is the
  neutral PR branch of [landing by pull request](#landing-by-pull-request-bw-dfsv6).
- **No `refs/dolt/data`.** Stealth init sets no `sync.remote`. A store that has one equal to the repo's `origin`
  (`git+https://…`, `git@…:` and plain URLs compare as one remote, `remoteIdentity`) gets the one sync notice
  (`syncNoticeForRepo`, `src/backend/syncNotice.ts`, bw-uang), at activation and when a mode is chosen. The notice is
  the same for Shared and Stealth and for a backup destination that is the code remote: it says the push is an
  off-machine copy, that anyone with access to the remote can read the beads, and that a store serves one person
  (unsupported otherwise, not a measured failure). Choices: **Move to a backup** (asks for a destination, backs up,
  and runs `bd config unset sync.remote` only after that backup succeeded) and **Keep syncing** (remembered per repo and
  remote in the extension's global state, so the notice does not return). It informs and never refuses.
  Seen in a real VS Code on a scratch workspace: [the notice](../demos/bw-uang/01-notice.png),
  [the destination box](../demos/bw-uang/02-destination.png), [the result](../demos/bw-uang/03-moved.png).
- **The kit's `bd-dolt-autopush.js` must respect the mode if the kit is ever shipped to customers.** It is not today
  (clean-install.md); if bw-thax.4 ships it, it must skip the push in a Stealth repo, or it recreates leak 8.

## Landing by pull request (bw-dfsv.6)

In a Stealth repo the merge queue (`src/dispatch/mergeQueue.ts`, `landByPullRequest`) does not call `QueueGit.land`.

**Nothing to land comes first (bw-wsfx).** Before the Stealth/Shared split in `one()`, and so before step 1's preflight,
a bead whose branch tip is already on the target (`QueueGit.branchMergedTip`) with a clean worktree, such as a spike with
no code changes, closes as merged: its close reason says the branch added nothing. No `PrHost` call, no push and no
`pr_branch`. A bead with commits goes on to the steps below.

After the same re-check it:

1. **Refuses** before anything is pushed, back at Ready to merge with a reason, when `gh` is missing, not signed in,
   or `origin` is not a GitHub remote (`PrHost.preflight`, `src/dispatch/prLanding.ts`).
2. **Names** one branch: a slug of the bead title, numbered when taken (`pickPrBranch`), and records it as `pr_branch`
   *before* the push.
3. **Pushes** only that branch: the bead branch squashed onto freshly fetched origin main in a temporary worktree
   (`pushPrBranch`, `mergeGit.ts`). Main is never pushed or moved. The commit subject is the bead title with every bead id
   stripped (`stripBeadIds`); the PR body is the handoff summary plus each acceptance criterion with its evidence, ids stripped.
4. **Opens** the PR with `gh pr create` and records `pr_url`, then swaps `dispatch-merging` for `dispatch-pr-open` in one
   write. The queue's outcome is `pr-opened`; the bead keeps its branch and is not closed ([bw-dfsv.7](#following-the-pull-request-bw-dfsv7)).

**Target branch (bw-rjqy).** "Origin main" above is the repo's *target branch*: the default branch unless the user
recorded another. The setting is `targetBranch` in `~/.beadweaver/projects/<name>.json`, beside `mode` and
`storeLocation`, so nothing is written into the team's tree. With one recorded, step 3 squashes onto the freshly fetched
`origin/<target>` and step 4 runs `gh pr create --base <target>`; the PR branch holds only the bead's change on top of
that tip, and neither the target nor the default branch is pushed. A target that exists neither locally nor on origin
refuses the merge, naming it. Resolver order and the rest of the behaviour:
[conventions.md, Target branch](conventions.md#target-branch-bw-rjqy).

**Retry.** The old self-heal looked for a commit on main by subject, which no longer carries the id. Here `pr_branch` is the
key: a retry asks the host for a PR on that branch (`PrHost.find`) and uses it; if none exists but the branch is on origin it
opens the missing PR for the branch as pushed (no re-squash); only with neither does it squash and push again. A land
interrupted at any point therefore opens at most one PR.

**Batches.** A Stealth repo's beads are never batched (`pass`): one PR each.

## Landing locally (bw-perw)

A Stealth repo can land a bead on the user's **local target branch** and push nothing: the user opens the work item and
the pull request themselves (an Azure DevOps origin, say, where `gh` has nowhere to go).

**The choice.** `landing` in `~/.beadweaver/projects/<name>.json`, beside `mode` and `targetBranch`: `pullRequest` or
`local`. The setup page's *How should finished beads land?* field sets it (Stealth only; "Decide from origin" clears it).
With none recorded, `stealthLanding` (`src/backend/stealth.ts`) decides from origin: a GitHub origin keeps pull-request
landing, anything else (an ADO or other host, or no origin) lands locally. Read fresh at each pass, so a change applies
from the next Merge.

**What Merge does** (`MergeQueue.landLocally`, `QueueGit.landLocal`, `mergeGit.ts`), after the same re-check and the same
"nothing to land" shortcut as above, and with no `PrHost` call (no `gh`, no GitHub remote needed):

1. **Refuses first**, back at Ready to merge with a reason and nothing changed (`localLandProblem`), when the target branch
   is missing, is checked out in a worktree other than the main checkout, or is checked out in the main checkout with
   uncommitted changes.
2. **Squashes** the bead branch onto the local target branch with the bead title as subject, every bead id stripped (as in
   a pull-request land). When the main checkout holds the target it is committed there (the checkout moves with the
   branch); when nothing holds it the squash is built in a temporary worktree and the branch ref moves by compare-and-swap.
   Nothing is fetched or pushed; the integration ref (`refs/beadweaver/<target>`) is not moved.
3. **Closes** the bead with `merged_commit` = the squash, stamped before the close so a retry never squashes twice.

A squash that conflicts leaves the branch and the checkout exactly as they were and puts the bead in Waiting on the user
with the reason: the integration ref the queue merges into a bead branch is not the local target, so it cannot resolve this.

**Reading it back.** `isOnMain` and `branchMergedTip` also accept a commit on the local target branch when the repo lands
locally, so the reconciler sees a locally landed bead as merged although its sha differs from the bead branch's.

**Residual.** If the user later rebases or rewrites the local target so the squash is no longer on it, the reconciler no
longer finds `merged_commit` on the target and leaves that closed bead's worktree and branch alone (the safe answer); it
does not reopen it. Delete them by hand once the work has landed.

## Following the pull request (bw-dfsv.7)

A bead in **PR open** (`dispatch-pr-open`, [conventions.md](conventions.md) lifecycle table) follows its PR, not its branch:
the squash on the PR's branch has a different sha and name from the bead branch, so the merge watcher's branch-reached-main
check can never see it. Each watcher pass (snapshot change or the safety poll) asks `PrHost.state(pr_url)`
(`gh pr view <url> --json state,mergeCommit`, `src/dispatch/prLanding.ts`):

| GitHub says | The bead |
|---|---|
| `MERGED` with a merge commit | closes with `merged_commit` = that commit; `dispatch-cleanup-pending` is added so the reconciler's R3 removes the worktree and local branches, as after a queue merge |
| `CLOSED`, not merged | Waiting on you (`checks-failed`) with `failure_reason` naming the PR URL |
| `OPEN`, or `gh` fails, or `MERGED` without a merge commit | unchanged; the next pass asks again (a `gh` failure is reported once as a merge-check error) |

The sidebar row and the Dispatch panel (row and bead column) show *PR open* and the PR URL. PR open sits in the Active Beads
**Merging** node: it is the system's move, not the user's.

**Residual.** Merge on a bead whose PR was closed reuses the recorded `pr_url` (and `PrHost.find` uses `--state all`), so it
returns to PR open and then to Waiting on you again; reopen the PR on GitHub, or Set aside the bead.

The `gh` calls sit behind `PrHost`; tests shim it. Table rows 10 and 11 above are done by this bead for the queue's own path;
`mergeBatch.ts` is not reachable in Stealth because of the one-at-a-time rule.
