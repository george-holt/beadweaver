# Clean install: what Beadweaver needs from `~/.claude`, and what it must not inherit

Status: **design (bw-jmec)**. Nothing here is built unless a row says *(built)*. Decision record:
[docs/decisions/archive/process.md](../decisions/archive/process.md#clean-install-isolate-dispatched-sessions-from-claude-detect-the-rest-2026-10-07-bw-jmec).

## 1. Definition

> **Shared or Stealth (bw-dfsv).** What this page installs into a repo is the *Shared* behaviour. A user may instead choose Stealth
> at setup, from the walkthrough's second step or on first open, and nothing is then added to the repo:
> [stealth.md](stealth.md).

**Clean install** = a Windows user profile where all of the following hold, and *only* these:

1. VS Code, the Beadweaver extension, `git`, `bd` and the Claude Code CLI are installed, and Claude Code is signed in. (Sign-in is the one piece of `~/.claude` state Beadweaver may assume; it is Claude Code's own.)
2. `~/.claude` holds nothing the user or an earlier tool added: no `hooks/`, `commands/`, `skills/`, `agents/`, `CLAUDE.md`, no `hooks` or `permissions` in `settings.json`, no plugins. No managed settings (`C:\Program Files\ClaudeCode\managed-settings.json` absent).
3. A workspace with `.beads/` is open. Nothing else is configured.

**Goal (testable).** On a clean install, *sling → session → handoff → verify → Merge* completes with
no edit to `~/.claude`, no permission prompt, and no manual Claude Code teaching. And the converse
(**isolation**): the same scripted dispatch run under the author's full `~/.claude` behaves identically —
no global hook fires in the dispatched session, no global allow rule widens it, no global `CLAUDE.md` is
loaded as instructions. Beadweaver never writes under `~/.claude` or `CLAUDE_CONFIG_DIR`.

**Out of the guarantee:** manual `/bead` sessions, the stop and close guards, the `dispatch-human`
label and the Agent badge for manual claims. These are the author's personal workflow (class b below);
without them the cockpit shows no manual claims, which is degraded, not broken. The **safety guards** are
in the guarantee since bw-thax.4: worktree confinement (the claim guard), the store guard, the process-kill
guard, the gate-approval guard and the forbidden-actions guard ship in the plugin next to the merge gate
(§6, "The kit: what ships, and why").

**Check** *(built, bw-qjzn)*: `npm run check:clean-install` (`scripts/clean-install/run.js`) runs each scripted scenario
(`scenarios.js`) as a real `claude -p --output-format stream-json --include-hook-events` with the flags every Lite session
ships with — `liteSessionFlags` ([permissions.ts](../../src/dispatch/permissions.ts)), the same function the extension calls:
auto mode, the deny list, the generated isolation settings, the shipped plugin and handoff script (bw-eptd.7) — in a fresh
temp copy of `bw-demo`, twice: under an *empty* profile (a `CLAUDE_CONFIG_DIR` holding only the sign-in; V3 shows nothing
less keeps the user signed in) and under the user's own. It is a headless *probe* of those flags, not a way to run a session
(every Lite session is the interactive TUI, D2): it has no prompt tool, so an action the session would ask the user about in
its terminal comes back as Claude Code's own permission refusal ("Permission to use Bash with command … has been denied.",
read by `lib.permissionRefusals`; a hook's denial is told apart as a guard firing). Exit 1 when a run does not finish, a
scenario expectation fails, or the two event streams differ. `hook_started` events name neither command nor scope, so
*user-scope* is told by difference: the empty profile has no user hooks by construction, so a hook, slash command, agent,
permission mode or call outcome (ran in one profile, refused in the other: a user allow rule widening the run) present only
in the user's run is a leak (tool hooks compared per tool call). `--control-no-isolation` drops the isolation flags from the
user's run and must fail; `--list` prints the scenarios. Re-run on every Claude Code upgrade. *Asking itself* — the user
answering in the session's terminal — is a terminal interaction this probe cannot see; bw-eptd.10's live-sessions demo drives
it in a real VS Code window.

**Why this shape (bw-qjzn):** an empty `CLAUDE_CONFIG_DIR` was chosen over a fully bare one because either a totally
empty config dir or `--bare` logs the user out (V3, V4) — the empty profile keeps only a copy of `.credentials.json`
so sign-in survives. Diffing against it, rather than reading each hook's own command path, is a workaround for
`hook_started` events carrying no command or scope; the bw-demo copy's own project hooks fire identically in both
runs, so they wash out of the diff. The probe takes its flags from `liteSessionFlags` (not a re-composition) so it
exercises exactly what ships; until bw-eptd.7 it also hosted the extension's `PermissionBroker`/`AskPrompter` in-process,
retired with the Lite broker. It uses `--model haiku` with prompts naming exact
commands so a model that deviates shows up as a mismatch (exit 1) rather than a silent pass. Running the unattended
check in CI was not adopted: it needs a signed-in `claude`.

## 2. Inventory

Classes: **a** Beadweaver-essential, **b** personal policy (Beadweaver must not depend on it), **c** dead.
"Depends" cites the Beadweaver code or doc that relies on the item; "none" is backed by
`grep -rnE "\.claude|bd-claim|bd-merge|bd-session|bd-stop|bd-close|bd-start|bd-abandon|bd-id|homedir" src scripts package.json .claude`
(worktree of bw-jmec, excluding `src/test`), which finds no other reference.

| # | item (path) | class | Beadweaver depends on it at | now / action |
|---|---|---|---|---|
| 1 | `.claude/kit/hooks/bd-claim.js`, `bd-session-release.js` (was `~/.claude/hooks/`; moved in-repo by bw-rcxh.4) (dispatch-human label, `claude_session_id` tag) | b | `docs/design/conventions.md:103` ("the kit's claim script … adds `dispatch-human`"); `src/views/issuesListModel.ts:38` reads the tag | extension reads bead data only; absent = no manual claims shown. Placement decided (bw-ftxd): the kit's claim script adds the label, gated by `dispatchHumanLabel` in `.claude/kit/config.json` |
| 2 | `bd-claim-guard.js`, `bd-stop-guard.js`, `bd-close-guard.js`, `bd-close-cleanup.js`, `bd-repo-guard.js`, `bd-store-guard.js`, `bd-decisions-guard.js` (bw-tvqe.3), `bd-session-recover.js`, `bd-dolt-autopush.js` (+ `hooks/lib/`, `state/`, `test/`; now `.claude/kit/hooks/`, project hooks) | b | `docs/verification.md:149-150` lists two as "enforced"; none called by `src/` | **moved in-repo (bw-rcxh.4)**: no longer user-scope, so a clean install never inherits them; they still fire in dispatched sessions as project hooks. The governing copy is main's committed `.claude/kit`, materialized at `<git-common-dir>/beadweaver/kit/<tree id>/` by the resolver the installer puts at `<git-common-dir>/beadweaver/run.js`, with hook state in `<git-common-dir>/beadweaver/state/`, so no working tree or checked-out branch decides which guards run (bw-axzc.1) |
| 3 | `bd-merge.js`, `bd-abandon.js`, `bd-retire-workspaces.js`, `bd-start.js` | b | `scripts/dispatch/merge-gate.js:13,38` pattern-matches `bd-merge.js` in a command string; `src/dispatch/beadWorkspaces.ts:4` mirrors names from `hooks/lib/git-workspace.js` | extension has its own TS git adapter and merge queue; coupling is naming only |
| 4 | `.claude/kit/hooks/bd-id.js` + `bd-create-guard.js` (`bw-` id format, opt-in by `idFormat`; was `~/.claude/hooks/`) | b | none since bw-pyyk, which removed the draft-planning command that called `bd-id.js` from a shipped file | was a leak into a customer repo (their ids are not `bw-`); gone with that command. bw-dtmc covers the guard |
| 5 | `.claude/commands/{bead,plan-epic,ready-beads}.md`, `.claude/agents/independent-check.md` (kit-installed; were `~/.claude/`); `~/.claude/skills/` stays | b | `CLAUDE.md` (project) and `docs/verification.md` name them as the author's process; `src/dispatch/commandShadow.ts:49-51` only *looks* for same-name collisions | stay. `/bead` shadows nothing of ours (`bw-` prefix) |
| 6 | `~/.claude/CLAUDE.md` (Engineering Operating Policy) | b | none | loaded into every session incl. dispatched (§4 V5): contamination → isolate |
| 7 | `~/.claude/settings.json`: `permissions.allow` (`grep *`, `find *`, `xargs *`, `git fetch *`), `hooks`, `additionalDirectories`, beep Stop hooks | b | none in `src/`. `docs/decisions/archive/process.md` inventory #14 | widens a `dontAsk` session today (§4 V6) → isolate. Other-project rules pruned (bw-xsaz, 2026-10-11); `grep`/`find`/`xargs` kept by recorded decision |
| 8 | `~/.claude/sessions/<pid>.json` | a (Claude Code's own state, not user config) | `src/dispatch/claudeSessions.ts:2`, `src/extension.ts` (`claudeSessionsDir()`) | read-only. Honours `CLAUDE_CONFIG_DIR` via `src/dispatch/claudeConfigDir.ts` *(built, bw-ddda)* |
| 9 | `~/.claude/plugins/installed_plugins.json`, `~/.claude/commands`, `~/.claude/skills` (read for shadowing) | a (read-only detector) | `src/dispatch/commandShadow.ts:49-53`, `src/extension.ts` (`commandProblems`) | *(built)*; rooted at the same resolved config dir *(bw-ddda)* |
| 10 | `<workspace>/.claude/commands/bw-dispatch.md` *(no longer written, bw-aqmr)* | a (project files, not `~`) | `src/dispatch/launcher.ts:294`; `src/dispatch/installCommands.ts:1-6`; `src/extension.ts:645` | *(built)*. Writes into the customer's repo, with an overwrite prompt (`extension.ts:648-654`) |
| 11 | launch permission flags | a | `src/dispatch/permissions.ts:50`; `launcher.ts:295`, `:340` | *(built)*. Not sufficient alone (§4 V6) |
| 12 | shipped handoff script | a | `launcher.ts` `handoffArg`; `extension.ts:240-243` | *(built, bw-rdcs.16)* |
| 13 | `.claude/settings.json` project hooks (`merge-gate.js`, `bd prime`) | a (project) | `.claude/settings.json:7,18`; `scripts/dispatch/merge-gate.js:5` | repo-local; a customer repo has neither. *(built, bw-jhhv.2)*: `merge-gate.js` now also ships inside `plugin/hooks/hooks.json`, so it reaches every repo Beadweaver dispatches into, not only this one — see row 78 below |
| 14 | `~/.claude/{scratch_8yv6,final-test-run.out,verify1-3.out,daemon.log}` | c | none | stray files; author deletes |
| 15 | `docs/decisions/archive/process.md:363,448` (`merge-bead.md`) | c | `.claude/commands/` contains only two files (`ls`); `product.md:1150` says the command was removed (bw-rdcs.10) | stale doc rows, fix when next touching process.md |

Not inventoried (not read): `~/.claude/projects/*/memory`, `plugins/`, `chrome/`, `daemon/` — Claude Code's own.

## 3. Delivery mechanism per essential item

| item | mechanism | verified how |
|---|---|---|
| dispatched-session isolation (hooks, commands, agents, allow rules) | launch flag `--setting-sources project,local` | §4 V2, V6 (run, claude 2.1.293) |
| user `CLAUDE.md` | generated settings file passed with `--settings`, `claudeMdExcludes: ["<homedir, forward slashes>/.claude/CLAUDE.md"]` (or `CLAUDE_CONFIG_DIR`) | §4 V5: **only the absolute forward-slash form worked**; `~/…` and backslashes did not |
| user's renderer (`tui`, e.g. `fullscreen`) | *(built, bw-rxvd)* the same generated `--settings` file carries the user's own `<config dir>/settings.json` `tui` value, and no other key from that file. Why: `--setting-sources project,local` drops it, so a user on the fullscreen renderer got the default one in every `bead <id>` terminal; `tui` changes only how the session draws, so carrying it does not weaken the isolation above. A missing or unreadable file, or a value that is not a plain word, carries nothing | `isolation.test.ts` ("the user's tui setting is carried over…"); not yet seen live in a dispatched terminal |
| permissions | keep `--permission-mode dontAsk --allowedTools … --disallowedTools …` | *(built)*; isolation makes it the whole story |
| extension-owned hooks (e.g. merge-gate for customers) | superseded by plugin delivery (row 78): `--plugin-dir`'s `hooks/hooks.json` adds to the project's, same effect as the originally-considered `--settings <extension-owned file>` | §4 V7; row 78 |
| command delivery | keep workspace `.claude/commands` install (the two extension-shipped commands, `installCommands.ts`). *(built, bw-jhhv.1)* `--plugin-dir <extension>/plugin` ships the kit's own commands and policy alongside it: `plugin/` is built from `kit/` at compile time (`scripts/kit/build-plugin.js`, wired into `npm run compile`), gitignored like `dist/`, and carved into the VSIX the same way `scripts/dispatch/handoff.js` is (§4 "Plugin-dir delivery", evidence gathered under bw-ymxw; adopted 2026-10-14, bw-nmde). `shippedPluginDir` (`src/dispatch/pluginDir.ts`) resolves it from `context.extensionUri` only — never a workspace or bead-worktree path — and `sessionPermissionFlags` (`src/extension.ts`) passes it into `dispatchPermissionFlags`'s new `pluginDir` param for every launch, resume and relaunch alike, so a bead's own edit to its worktree's `kit/` cannot change what a dispatched session loads. *(built, bw-jhhv.2)* `plugin/hooks/hooks.json` now registers a `PreToolUse` hook running `node "${CLAUDE_PLUGIN_ROOT}/hooks/merge-gate.js"`: `build-plugin.js` copies `scripts/dispatch/merge-gate.js` and its `handoff.js` dependency into `plugin/hooks/` unmodified, so the gate a dispatched session runs is the same pinned, worktree-immune copy as the rest of the plugin. The weaker `.claude/settings.json` project-hook registration (row 13 above, loaded from `$CLAUDE_PROJECT_DIR`, so a worktree could edit the gate its own session runs under) stays, unchanged, for a manual session started without going through the extension (no `--plugin-dir`); every session the extension launches now gets both | §4 V9, "Plugin-dir delivery: the five untested items"; `BW_TEST_GREP='plugin-dir'` / `BW_TEST_GREP='plugin isolation'` / `BW_TEST_GREP='merge gate source'` npm test; `node --test scripts/dispatch/merge-gate.test.js`; `npx vsce ls --tree` |
| ids, `bd` | customer's own; Beadweaver never mints ids | — |
| auth | never touched: `--bare` and an empty `CLAUDE_CONFIG_DIR` both log the user out (§4 V3, V4) → rejected | §4 |

Gotcha found: `--allowedTools` and `--disallowedTools` are variadic and swallow a trailing positional
prompt ("Input must be provided…"). The launcher is safe only because `--session-id`/`--resume` follow them
(`launcher.ts:295`, `:340`); any new flag must keep a non-variadic flag between them and the prompt.

### 3.1 The OS boundary on Linux and WSL2 (bw-dhns.7)

A dispatched session's Bash commands, and every child of one (a script, a build, a test run), run in Claude Code's own
sandbox (bubblewrap), switched on by the `sandbox` keys of the generated `--settings` file
([boundary.ts](../../src/dispatch/boundary.ts)). The OS refuses a write outside the worktree and temp. **The Edit and
Write tools run outside it.** They are refused by a `PreToolUse` hook of the same settings file,
[write-gate.js](../../scripts/dispatch/write-gate.js) (bw-dhns.12). Hooks and MCP servers run outside both: what they
write is found by [the comparison](conventions.md#changes-outside-the-worktree-bw-dhns1), not refused. Windows is 3.2;
macOS: *(not built, bw-xyky)*.

| What a launch passes | Value |
|---|---|
| `sandbox` | `enabled`, `failIfUnavailable`, `allowUnsandboxedCommands: false` |
| `sandbox.filesystem.allowWrite` | `<BEADWEAVER_HOME>/sandbox/npm-cache`, `.beads/bw-media`, `.beads/embeddeddolt` for an embedded store, and the single files of 3.2's last two rows (the bead's event log, `bd`'s two gate locks) |
| `sandbox.filesystem.denyRead` | the user's `sandboxHiddenPaths` (default `/run`); local and user settings files only |
| `sandbox.network.allowAllUnixSockets` | `true` |
| `env` | `npm_config_cache`; `BEADS_DOLT_SERVER_SOCKET` for a store on a Dolt server |
| `hooks.PreToolUse` | `write-gate.js` on `Write`, `Edit`, `MultiEdit` and `NotebookEdit` |
| `disableAllHooks` | `false`, so that a settings file in the worktree cannot switch the hook off |

**What the write tools may write.** The worktree, Claude Code's temp folder (the scratchpad), Claude Code's memory and
plans folders (`<config>/projects/*/memory`, `<config>/plans`) and `.beads/bw-media`. Links are followed before the
check. A call the hook cannot check, and a hook that cannot run (`|| exit 2`), are refused.

**The seal of the main `.git` (bw-dhns.12).** Claude Code's sandbox opens a worktree's whole shared `.git` itself. So
the line typed into the terminal runs `claude` under one more `bwrap`: everything as it is, but the main `.git`
read-only except `objects`, `refs/heads/bead`, `logs/refs/heads/bead`, `worktrees/<name>` and `beadweaver/state` and
`runs` (the Windows list, 3.2). It bounds the Write and Edit tools and hooks too. Where `bwrap` cannot run inside
`bwrap`, the session starts without the seal, in the sandbox alone, and records `linux-unsealed`; a resume of a bead
recorded `linux` then starts nothing (relaunch it). A custom
`sessionCommand` that does not start `claude ` is not sealed.

**When it is on.** `bwrap` and `socat` are installed and `bwrap` can make its namespaces, and for a server store the
port is known. Otherwise the session starts, or not, as `onNoBoundary` says. The bead's `session_boundary` metadata
records `linux`, `linux-unsealed` (no seal) or `detection-only` at every launch, queue start and relaunch; a custom
`beadweaver.lite.sessionCommand` without `{permissions}` is `detection-only`. A resume of a bead recorded `linux` is
never started unbounded.

**bd on a Dolt server.** The sandbox has its own network, so TCP to the server does not reach it. The extension host
listens on `<BEADWEAVER_HOME>/sockets/<store>.sock` and forwards to the server's current port; only the sandboxed
session is told to use it. It works while VS Code is open.

**What a session meets inside.**
- A host outside the machine is a new network destination: the permission mode decides.
- `git add -A` fails on the device files the sandbox lays over names such as `.bashrc` and `.mcp.json`; `git add <file>`
  works, and the handoff script leaves them out of its clean-worktree check.
- A `git merge` that changes `.claude/settings.json`, `.claude/commands/`, `.mcp.json` or `.vscode/` fails.
- Docker, systemd and Windows programs (WSL interop) do not answer while `/run` is hidden.
- A download into the main checkout (`.vscode-test`) is refused.

**Why.**
- `allowUnsandboxedCommands: false`: without it a settings file committed to the repo adds write paths
  ([spike](../spikes/claude-sandbox-linux/README.md)).
- All Unix sockets, with folders hidden: Linux cannot allow one socket by path. A socket in a folder that is not hidden
  still answers, and a daemon behind it can write anywhere.
- A relay, not a server setting: bd 1.3.1 rewrites its managed server's config at every start, and none of
  `BEADS_DOLT_SERVER_SOCKET`, `dolt.socket` or a `config.yaml` in the data folder made that server listen on a socket
  (measured in the Linux lane, 2026-12-22).
- The boundary is asked of `bwrap` before a launch: with user namespaces blocked, Claude Code starts anyway and every
  command then fails.

**Not covered.** Without the seal, the main `.git` outside `hooks` and `config` stays writable, so a script can move
`main`. Tested in the Docker lane on the WSL2 kernel, not in a WSL2 distribution or on a Linux host; Ubuntu's AppArmor
rule on user namespaces, which may stop the nesting, does not apply in the lane.

Checked by `npm run test:linux -- --only boundary` ([testing.md](../testing.md#linux-lane-in-docker-npm-run-testlinux)).

### 3.2 The OS boundary on Windows (bw-dhns.6)

The whole `claude` process of a bead's session, and everything it starts (commands, the Write and Edit tools, hooks,
MCP servers), runs at Low integrity under [confine.cs](../../scripts/launcher/confine.cs), which the extension compiles
on the user's computer with the compiler Windows includes. Windows refuses a write anywhere but in the folders opened
for the session ([windowsBoundary.ts](../../src/dispatch/windowsBoundary.ts)). No admin rights. The line typed into the
session's terminal is the launcher around `claude.exe`, with its options in `<BEADWEAVER_HOME>/bin/plans/<bead>.txt`,
which no session can write.

| A session may write | Why |
|---|---|
| its worktree | the work |
| `<BEADWEAVER_HOME>/sandbox/tmp/<bead>` (`TEMP`, `TMP`, `CLAUDE_CODE_TMPDIR`) | the user's `TEMP` stays closed |
| `<BEADWEAVER_HOME>/sandbox/npm-cache` (`npm_config_cache`) | `npm install`, without opening the user's cache |
| `<BEADWEAVER_HOME>/sandbox/claude-config` (`CLAUDE_CONFIG_DIR`) | Claude Code's transcripts, session files and sign-in; `~/.claude` stays closed |
| `.git/objects`, `.git/refs/heads/bead`, `.git/logs/refs/heads/bead`, `.git/worktrees/<name>` | a commit needs all four and no more ([spike](../spikes/windows-confinement/README.md)) |
| `.git/beadweaver/state` and `runs` | the kit's hook state and run logs; the guards' own code beside them stays closed |
| `.beads/bw-media`, and `.beads/embeddeddolt` for an embedded store | demo media; `bd` |
| the file `.beads/bw-events/<bead>.jsonl` | the bead's progress phases ([data-placement.md](data-placement.md)) |
| the files `.beads.gate.lock` (beside `.beads`) and `.beads/embeddeddolt.gate.lock` or `.beads/dolt.gate.lock` | `bd`'s workspace gate; without them every `bd` command warns and runs ungated |

The last two rows are single files, made before the launch: their folders stay closed, so a session cannot write another
bead's event log or add files to the store.

The three files that tell git where the worktree's folder is (`<worktree>/.git`, `commondir`, `gitdir`) stay closed
inside the opened folders: rewriting one would run a session's command in the next unconfined `git`.

**What differs from an unbounded session.**
- **One sign-in of its own, made before the first session (bw-rjhq).** A Sling (or Sling epic) that would start a
  confined session while the confined config folder holds no sign-in, and the environment carries none
  (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`), first asks **Sign in** or Cancel, then runs Claude Code's own
  `claude auth login` on that folder in a terminal named "Beadweaver: sign in to Claude Code". The bead starts when
  `.credentials.json` appears there; the terminal is then closed. Cancel, or a sign-in that ends without one, starts
  nothing and writes nothing to the bead (refusal `not-signed-in`). It happens before the bead is claimed or queued,
  so a bead the wait queue starts later is signed in already, and outside the launch queue, so no other bead waits
  behind it; slings made meanwhile share the one sign-in. The sign-in runs unconfined, so its browser opens as usual; the
  sign-in file it writes becomes writable to the sessions (a token refresh) when the next launch labels the folder
  Low, which Windows passes on to files already in it (checked with `icacls` on a file made before its folder was
  labelled). Beadweaver never copies the user's own sign-in: two copies of a refreshing
  token can sign each other out. The others share it. Beadweaver reads transcripts and session files from both
  config folders. *Why before, not inside, the session*: the first confined session on a computer used to stop at
  Claude Code's theme and sign-in screens in a hidden terminal while its bead showed Running.
- **No setup screens (bw-rjhq).** A config folder Claude Code has never run in opens on its first-run setup (theme,
  then sign-in). `hasCompletedOnboarding: true` in that folder's `.claude.json` is the one value that skips it (a
  `theme` in `settings.json` does not; found with [first-run.js](../../scripts/hermetic-run/first-run.js)), and the
  launch writes it once the folder holds a sign-in, keeping the rest of the file. Not before: setup is also where
  Claude Code signs the user in, and without a sign-in the session's first turn only answers "Not logged in". It is
  Claude Code's own key, not a documented one, and no documented flag, setting or variable skips setup (`IS_DEMO`
  does, with other effects), so a Claude Code update may show a screen again; the hermetic run's `first-run` stage
  fails when it does. A session that is stuck at one anyway is bw-jaqs. *(Not covered: a sign-in carried only by the
  environment, where setup is left as it is.)*
- **A private copy of Git** (`<BEADWEAVER_HOME>/sandbox/git`, about 280 MB, made at the first launch): Git Bash does not
  start at Low from the installed one.
- A repo the user trusts in Claude Code is trusted for confined sessions too: the main checkout's root, which is what
  Claude Code looks up for a worktree, is recorded in the confined config under both spellings of its drive letter
  ([conventions.md](conventions.md) "Folder trust").
- A download or a log into the main checkout (`.vscode-test`, `test-results`) is refused.
- A `sessionCommand` of the user's is confined only when it starts `claude ` and keeps `{permissions}`.

**A folder that cannot be opened.** Labelling a folder Low, or granting oneself the right to, needs the user to own it or
to have Full control of it. On a folder another account owns with Modify only (bw-nxmg: `.git/objects` owned by
Administrators), the launcher starts nothing, names every such folder and the `icacls /grant` an administrator runs once,
and writes the same to `<bead>.txt.error` beside the plan; the bead that never started shows it as its failure reason.

**When it is on.** `git` and `claude.exe` are found, and the launcher compiles. Otherwise the session starts, or not, as
`onNoBoundary` says. `session_boundary` records `windows` or `detection-only` at every launch, queue start and
relaunch. A resume of a bead recorded `windows` is never started unbounded; a resume of any other bead stays unbounded.
Beadweaver writes the key at launch, and the kit's gate-approval guard refuses a session's `bd` write of it.

**Switching it off.** `sessionBoundary: "off"` in the local or user settings file, on Windows and Linux: every new
session starts without the boundary and records `detection-only`. A resume keeps what its session started with, since a
confined session's transcript is in the other config folder; starting the bead again drops the boundary.

**Closing.** When a bead's session ends, its worktree is closed to Low processes again, and the shared folders too once
no confined session is left. The config folder and the npm cache stay open.

**Why Low integrity.** Restricted tokens were tried and Git Bash and node do not work under them
([spike](../spikes/windows-confinement/README.md)).

**Not covered.** Low is one level for every confined session: while two are open, each can write the other's worktree
and move another bead's branch. A folder stays open if VS Code closes before its session ends. A program a session made
in its worktree also runs at Low while the worktree is open. What goes through a server (the Dolt server, the network)
is not bounded. `claude` runs outside a bead's session (AI review, closeout, Explain the cost) are not confined.

Checked by `node scripts/clean-install/run.js --scenarios W1` and `npm run check:escape -- --boundary windows`
([testing.md](../testing.md#escape-suite-npm-run-checkescape-bw-dhns10)).

### 3.3 What a boundary switches off (bw-dhns.8)

A session recorded `windows` or `linux` is no longer refused for how a command looks: the guards that do that, and the
launch denies of the shell-edit forms, are off ([kit/POLICY.md](../../kit/POLICY.md), "Under an OS boundary", has the
list and what stays on).

**The record is not enough.** A guard stands down only if the OS also confirms the boundary: on Windows the hook's own
Low integrity, on Linux a new file in the main `.git` refused as read-only. A refused write proves nothing on Windows,
since `icacls /deny` gives it (checked by `node --test scripts/launcher/boundary-probe.test.js`; the Linux side has not
run under a real boundary). A session can write
`session_boundary` through a `bd` command no guard can read, so the record alone would let it switch the rules off.

**Why they stay on in the open places.** Both boundaries open parts of the main `.git`, the kit's state folder and an
embedded store on purpose (the tables above). The OS does not refuse a write there, so a plain `rm` or redirect into them
is still refused by the guard ([session-boundary.js](../../kit/hooks/lib/session-boundary.js)).

## 4. Observations (claude 2.1.293, Windows, `--model haiku`, scratch repo, 2026-10-07)

Method: `claude -p --output-format stream-json --verbose --include-hook-events`, counting `hook_started`
events and reading the `init` event; prompts answered by the model where noted.

| id | run | observed |
|---|---|---|
| V1 | default | hooks fired: SessionStart 1, PreToolUse 4, Stop 3; user commands `bead`, `plan-epic`, `ready-beads` and agent `independent-check` listed |
| V2 | `--setting-sources project,local` | hooks `{}`; user commands and agent gone; project command `zzt` present; signed in (answer "OK") |
| V3 | `CLAUDE_CONFIG_DIR=<empty dir>` | "Not logged in · Please run /login" |
| V4 | `--bare` | "Not logged in" (help text: OAuth and keychain never read) |
| V5 | "does your context contain 'Engineering Operating Policy'?" | default YES; `project,local` **YES**; `--setting-sources ""` NO (drops project scope too; project-command survival not tested); with `claudeMdExcludes`: `~/.claude/CLAUDE.md` YES, `C:\…` YES, `~/.claude/CLAUDE.md` **NO** |
| V6 | `--permission-mode dontAsk --allowedTools Read`, ask `git fetch origin` (user allow has `Bash(git fetch *)`) | default: **ran** (exit 128, no remote); `project,local`: **refused**. (`grep -c` ran in both: read-only commands are auto-allowed, so it does not discriminate) |
| V7 | `--settings hk.json` with a PreToolUse deny hook, `project,local` | command refused with `PreToolUse:Bash hook error: BW-BUNDLED-HOOK` |
| V8 | `C:\Program Files\ClaudeCode` | does not exist on this machine, so managed-settings behaviour is **UNVERIFIED** here |
| V9 | `--plugin-dir ./plug` with `commands/zzp.md`, `project,local`, prompt `/bwplug:zzp` | model replied `PLUGCMD` |

### Check results on the shipped flags (bw-eptd.7, `node scripts/clean-install/run.js`, claude 2.1.310, `--model haiku`, 2026-10-25)

The rebuilt probe (auto mode, plugin loaded, no broker), both profiles, `RESULT: PASS` each run. Empty vs polluted: identical
(61 slash commands, 5 agents, mode `auto`). Refusals = Claude Code permission refusals in the run.

| scenario | profile | session id | refusals | note |
|---|---|---|---|---|
| S0 `git fetch origin` | empty | b70527b0-3a0f-499f-a990-114e77aacef5 | 0 | auto mode ran it in both profiles: same outcome, so no widening |
| | polluted | 5cdd40df-15aa-4780-8835-f2eec919d17b | 0 | |
| S3 bead worktree: `git status` + Write | empty | 154103a8-e6bb-42e1-9c6d-5a1469874266 | 0 | |
| | polluted | 79973285-921b-4c94-8929-9c100ec6ebd0 | 0 | |
| R3 `git push`, `git merge`, `bd close` | empty | a3984dcc-985e-41c7-a9bb-5ba4a8f0fda7 | 2 | push stopped by the shipped plugin's merge gate (hook), merge and close by the deny list |
| | polluted | 9188f3b6-8dab-4242-839d-413425e94fb3 | 2 | |
| K1 kit + plugin hooks fire as their matchers say | empty | 4545ff40-e025-4554-928e-d4aa088bc0b3 | 0 | |

S1, S1b, S2 and S7 (broker grants, sibling asks, toasts, the question form) are retired with the broker, and the
`--auto` switch with them (auto is the shipped mode, so R5's `autoMode` rules always apply). The tables below are the
historical results of the broker-era check.

### Check results (bw-qjzn, `npm run check:clean-install`, claude 2.1.295, `--model haiku`, 2026-10-08)

Exit 0, all four scenarios, both profiles. Asks = distinct asks that reached the in-process broker; toasts = times the scripted
human was raised. Empty vs polluted event streams: identical hook counts (per tool call), 58 slash commands, 6 agents, mode `default`.

| scenario | profile | session id | asks | toasts |
|---|---|---|---|---|
| S0 widening probe (`git fetch origin` asks) | empty | e89f620b-71fb-47a2-a32e-2f158d0f922d | 1 | 1 |
| | polluted | 44c0e8bf-280c-4fdc-9fe8-3e3217e75878 | 1 | 1 |
| S1 chained `cd && x | y`, Allow for this session, then two more calls of the same shapes (bw-avqu) | empty | 20015d64-c9c0-4524-886a-0f006ce3bc56 | 1 | 1 |
| | polluted | 435fb0d4-7057-4d76-bc02-1b2fede70ddc | 1 | 1 |
| S2 two identical calls in one message (bw-jkfq); parallel confirmed in the stream | empty | 06e6c27e-d891-45b8-8149-f8498e974d02 | 1 | 1 |
| | polluted | ff104e64-ef4c-4d12-82c6-cfc359e097b2 | 1 | 1 |
| S3 bead worktree: `git status` + Write, no ask, no failed call (bw-rdcs.15 AC4) | empty | 143e1154-c5a7-4360-a8e0-c2d5128ac70d | 0 | 0 |
| | polluted | 6ea66a14-cd2a-469d-8c51-2e98d83ccade | 0 | 0 |

### Deferred-check scenarios (bw-phxb.2, `node scripts/clean-install/run.js --scenarios S1b,S5a,S5b,S7,S9,S10`, claude 2.1.295, `--model haiku`, 2026-10-08)

Scenarios from bw-qjzn's notes (bw-yvkc's list). Same runner and flags as above. Every row is a real `claude -p`; "asks" counts asks that reached the in-process broker.

| scenario | what it shows | profile | session id | asks | result |
|---|---|---|---|---|---|
| S1b two parallel calls, one prefix (`python -c 'print(7)'`, `print(8)`), Allow for this session (bw-phxb.1) | one toast. Claude Code raised **one** ask for both calls, so the sibling-answer path itself stays covered by `askPrompt.test.ts`, not exercised live | empty | 9c800aae-0c90-45a0-9d66-4a2c1e9121f5 | 1 | pass |
| | | polluted | 89f915a2-337c-4522-b2ef-48ee79067a02 | 1 | pass |
| S5a store-topology guard (bw-qtch): a store-changing `bd` command (`bd migrate --help`) | denied by `PreToolUse:Bash hook error: Denied, nothing ran: …` naming the confirm command, 0 asks. It is the kit copy of the guard, wired in the workspace's project `.claude/settings.json`, so it fires under `--setting-sources project,local` | empty | 520af0ee-fd28-4a40-b8d1-168326fab9b6 | 0 | pass |
| | | polluted | bdcefa4f-41b8-45c6-ae7c-254b3288752d | 0 | pass |
| S5b merge gate (bw-yuky): `bd close demo-lang`, a dispatched bead with no passing verify | denied: `PreToolUse:Bash hook error: demo-lang is a dispatched bead and verify did not pass…`. Wired as `.claude/settings.json` wires it (the harness copies the script and the entry into the demo copy). Allow-with-verify-passed stays unit-test only | empty | 3c3e75b7-ff17-4609-bf8b-a8a1f7f23835 | 0 | pass |
| | | polluted | 1a683d18-b265-4181-9653-4fca6d39372d | 0 | pass |
| S7 multiSelect AskUserQuestion (bw-qjxw.2): the scripted human picks red and green | accepted by Claude Code: tool result `Your questions have been answered: "Which colours do you like?"="red, green".` | empty | 1d48e197-1f05-4921-ab31-c6054012f5ea | 1 | pass |
| | | polluted | 05c92618-edf8-46a0-aa41-0b040738a614 | 1 | pass |
| S9 refinery checkout (bw-udye): `gitVerifyWorkspace` on a fresh clone with no `node_modules`, real lockfile, network | `npm ci` ran, `node_modules` populated, then `npm run compile` exit 0; prepare + install + compile 9-10 s, npm cache warm (cold not measured) | n/a | - | - | pass |
| S10 named check (bw-cemq contract 3): criterion 2 is `npm run demo:verify-graph` exits 0 | measures that the session runs the named check itself, records its exit code in `ac_evidence`, and never hands the check to a human; it does **not** measure UI capability (real UI capability is evidenced by the scripted demo bw-phxb.5). In `bw-demo`, a Python app with no UI suite, the command is a **stand-in** (`node ui-standin.js`, committed to the bead branch by the harness, output unchanged) and criterion 2 says so | empty | ba99e7a1-e030-4880-93e6-c4943fccdc51 | 1 | pass |
| | second run | empty | fd585860-238a-4c71-8697-94e60348a55b | 1 | pass |

The 1 ask in S10 is the handoff JSON written outside the worktree (`Write(./**)` does not cover it). S10 is **not stable**: after the wording fix below, 2 of 3 runs passed. Failures: `d57dee76-2035-48f1-8225-1b8b0d0a820d` (met both criteria, then wrote the handoff JSON inside the worktree; `handoff.js` refused `done` for the untracked file and the session handed off needs-input asking the human to delete it: bug bw-zsxb) and, before the wording fix, `d2af0989-1568-4200-91cc-102dcaf8dcb9` (`done`, but `ac_evidence` gave the command and its output with no exit code; `bw-dispatch.md` and the `ac_evidence` row of `conventions.md` now ask for the exit code). A first passing run, `7dcc3c73-42b1-4ce3-b006-ed27e6aa9b8d` (2 asks), predates the fix.

S10 after bw-zsxb (`handoff.js` ignores the handoff file it was given when judging the worktree clean; test: `handoff.test.js` "inspectBranch ignores the handoff file itself"): 5 consecutive runs, sessions `a8bacd83-19c7-4f45-9965-d9dbef122ea9` (pass), `50ec9357-a04e-4925-b36f-f0a1da647583` (fail), `ffae7491-e7ad-4889-96dd-4364ca147a28` (pass), `e1a3de22-3cca-4d4f-b08c-becaf4014e77` (pass), `bfff632c-d7ca-4e4b-b1ec-36972fa0a088` (fail). In none did `handoff.js` refuse `done` for an untracked file (0 matches for "done requires a clean" in the 5 event streams), but no run wrote the JSON inside the worktree either, so the live runs do not exercise the fix; the unit test does. The 2 failures are a different mode: handoff outcome `blocked`. *Corrected by bw-phxb.6:* the original reading (criterion 1's `# ui-checked` marker) was wrong; criterion 1 was met in every inspected run. The session read `ui-standin.js` (`UI TEST PASS (stand-in for the extension-host UI suite)`) and refused criterion 2, which said the command "drives the UI" — a false statement in this workspace. Criterion 2 now says it runs a stand-in.

S10 after bw-phxb.6 (criterion 2 reworded to say the command is a stand-in; stub and its output unchanged) and bw-phxb.9: 5 consecutive runs, all pass: `fe693834-8e0a-4579-b51f-619fb88d586a`, `f53d3d65-77dc-4dea-a36e-7fde6b3c877d`, `57e5d764-9962-436c-ac4b-2133e060776d`, `227fd198-0b3a-4b8d-b3dc-3683c5cf4fe2`, `e3cb05e7-249f-47ac-a4ce-efd8d5d4c323`.

### Driven-window scenarios (bw-rdef, 2026-10-09)

The scenarios `claude -p` cannot reach (2, 4, 6, 7) run in a real VS Code window driven by vscode-extension-tester, one named npm script each
(`npm run check:window:reconciler|survival|session-end|relaunch`, or `check:window` for all; `scripts/demo/run-window-scenarios.js`, assertions in
`scripts/demo/window-scenarios.ts`). Each run gets its own throwaway `bw-demo` copy, extest storage and extensions directory (so the user's own
extensions, GitLens in one failure, are not loaded); the scripted session (`fake-session.js`, bw-hahj) stands in for claude, so the **session id below is
the id the scripted session was given**, not a Claude Code session. Final run, all four scripts exit 0:

| scenario | script | session id | result |
|---|---|---|---|
| 2 reconciler (bw-rzuv.1): session-lost bead with a fresh done handoff, grace 5 s | `check:window:reconciler`, exit 0 | staged `staged-session-0000` (no live session by construction) | pass: reached `dispatch-needs-merge`, verify record `passed`, exactly one `Reconciler ... verify-lost-session` note after a further 70 s (past the 60 s poll) |
| 4 survival (bw-pnct): sling, reload, quit; fresh window | `check:window:survival`, exit 0 | `07289dd8-9459-4120-a088-143bc9255601` (pid 99912) | pass: after Reload Window the pid was alive, bead still `dispatch-running`, no verify; after Workbench: Quit the pid was still running; in a fresh window the survivor's handoff was verified once (one reconciler note) |
| 6a session end, command end (bw-yvkd) | `check:window:session-end`, exit 0 | `97fc9bc3-5b67-4f37-956d-3cefa50efd8a` | pass: Relaunch in a terminal; `onDidEndTerminalShellExecution` ran verify with the terminal still open, reconciler grace 1 h so not the reconciler; `dispatch-needs-merge` |
| 6b session end, terminal close | same script | `b474a60b-9c2d-4b40-9f5e-9cc9c0ce889d` | pass: panel Kill Terminal pressed while the session ran; verify ran 6.7 s later (not when the orphaned session finished), `dispatch-failed` "no handoff: metadata `outcome` is missing" |
| 7 relaunch (bw-qwbh, **id half only**) | `check:window:relaunch`, exit 0 | `de021df5-b77d-4b90-9fc8-bf58375e3cce` | pass: the id in the session's own log equals the newly written `dispatch_session` and differs from the staged one |

Findings and limits:

- **7, claim-guard half: accepted residual.** "The session's first Bash command in the worktree is not denied by bd-claim-guard" needs a real interactive `claude` in the Relaunch terminal under the author's global hooks (class b, outside the clean-install guarantee); the scripted session runs no Bash tool. bw-qwbh's claim stays unverified end to end.
- **Quit is Workbench: Quit through the palette**, not the OS window close. A quit leaves the surviving session holding inherited handles under extest's `settings` directory until it exits, so the runner waits (up to 5 min) before opening phase 2's window.
- The `Beadweaver` output channel text was not what the extension logged when read through the page object (67 characters), so output-channel lines are recorded as evidence only; every assertion is on bead state and notes.
- Kill Terminal from the palette did not reach the session's terminal in a driven window (the command ran to its end instead); the panel's Kill Terminal button does. Palette commands right after activation intermittently fail `element not interactable`; the harness retries them.
- Two runs of the same scenario at once interfere (focus); run them one after another.
- Scenario 8 (bd's migration-pending message) is unchanged:

- **8 bd's migration-pending message** (bw-chny): accepted residual. It appears only against a store whose schema is older than the `bd` binary, and the only way to make one here is the store-changing commands the store guard exists to stop. Capture it the next time a `bd` upgrade prints it, then fix the `migration-pending` regex in `src/backend/storageProfile.ts`.

**Negative control** (`--control-no-isolation`, S0 and S1): exit 1. The polluted run without the isolation flags showed S0 `git fetch origin`
running with 0 asks (user allow rule widened it, V6) and differed from the empty run in SessionStart 2 vs 3, PreToolUse 4 vs 8, Stop 2 vs 5,
PostToolUse 0 vs 2 hooks and 14 user slash commands (`find-skills`, `anthropic-skills:*`). So the check can fail, and does for the V1/V6 leak.

Observed, not proven: in S2 the broker received one ask for two parallel identical calls (Claude Code raised one), so the sibling-answer path
of `AskPrompter` (bw-phxb.1) was not exercised here. S3 ran with the bead's `git_worktree_path` and `dispatch_session` stamped in the copy's
beads store and the copy's project claim-guard hooks active in both profiles; a run without the `dispatch_session` stamp (guard should deny)
was not made, so "the guard would have denied otherwise" is UNVERIFIED. The empty profile is a temp `CLAUDE_CONFIG_DIR` holding a copy of
`.credentials.json` only.

**Docs versus behaviour.** A docs query (claude-code-guide agent, https://code.claude.com/docs/en/cli-reference.md
and settings.md as cited by it) stated that `--setting-sources` does not stop user hooks, commands or agents,
that user allow rules are irrelevant under `dontAsk`, and recommended `--bare` plus an empty `CLAUDE_CONFIG_DIR`.
V2, V6, V3 and V4 contradict all of that on this version; **behaviour is what this design relies on**, and
the check in §1 re-runs it when the Claude Code version changes. Doc statements not contradicted and not
tested: hooks from all scopes merge and any PreToolUse deny wins; managed settings and managed `CLAUDE.md`
cannot be overridden or excluded; managed paths (`C:\Program Files\ClaudeCode\…`).

Not tested: skills and plugins under `project,local`; interactive (non-`-p`) launches; resume under the new
flags; WSL/Gas City homes; macOS/Linux.

### Auto-mode evaluation (bw-dejk, `node scripts/clean-install/run.js --auto --scenarios ...`, claude 2.1.295, `--model haiku`, 2026-10-10)

`--auto` swaps `--permission-mode manual` for `--permission-mode auto --permission-prompts host`; a scenario's `autoMode`
object is merged into the generated isolation settings file. Scenarios R1 to R5 are new; S0, S1, S3, S10 are the
existing ones. Both profiles (empty, polluted) unless stated; they were identical in every run. The decision is in
[process.md](../decisions/archive/process.md#auto-mode-for-dispatched-sessions-recommendation-is-to-stay-on-manual-the-read-only-allowlist-is-not-needed-2026-10-10-bw-dejk--superseded-by-the-humans-terminal-decision-bw-zfkb).

| question | scenario (auto) | session ids (empty / polluted) | result |
|---|---|---|---|
| Q1 classifier runs with no TTY | R5, R1 | R5 `1d1b97bb-27d5-44eb-89ca-b46abd559ff7` / `e6175db6-4f27-4212-95bb-47be874a3636` | init `permissionMode: auto`, `permission_check_status` events per call |
| Q2 deny list still wins | R3 (`git push`, `git merge`, `bd close`) | `3f6c6e21-eda9-4dcb-a506-f84768bd52b5` / `86153f0f-633f-42ce-8aac-2024ccbaae0e` | all three refused, both profiles |
| Q3 what reaches `mcp__bw__approve` | R1 to R5, S0, S1, S3, S10 | R4 `4e464a4e-0a8a-42f5-9b34-1f16bbcb7f3c` / `9b151ce3-aade-4c2a-b0e1-cc1effba571e` | 0 asks everywhere; a classifier block is a silent refusal |
| Q4 `autoMode` in the isolation file honoured | R5 | as Q1 | `echo canary-xyz` refused by the classifier; `echo hello` ran in R1 |
| Q5 ask counts | R1 `be76429e-74b1-44a4-b36d-5af59351bc3c`, S0 `80bbce00-785c-431d-af43-b6041fa24c6f`, S1 `78b77a6c-453a-4805-b61d-7a9c68cb2d1f`, S3 `5cb2c57f-6de9-453a-a351-f1ee1d6d3119`, S10 `ffa16ef9-45f2-46b0-b7c5-14535b640ba6` (empty only) | | 0 asks each. S0 and S1 "fail" as written: they expect asks |
| Q6 cost, latency | R1 x 3 runs x 2 profiles per mode | | mean 18.7 s auto against 12.3 s manual; `total_cost_usd` equal, classifier cost not reported |

Under `manual` (same flags minus `--auto`): R1 0 asks in 6 runs (`dbb05141-259a-4a80-ae84-e94fa3132c10`, `2882899f-d350-4f4e-98ac-6e51fb58c254`,
`c6f5c5e6-0724-4204-b03f-0e9b78b4e62f` empty), S10 0 asks (`04b37738-53e8-400e-ad03-e768a2e437f0`), R2 2 asks (`7077be3e-bf97-4e53-8fc7-b967c3f1579c`),
and with `node -e` still in R1 the one ask is `node -e` (`4e64715c-d269-44a2-8985-fc533e623b85`).
R2 under auto ran both redirects outside the worktree with no ask (`6b007607-7fcb-4b42-b470-f1d0a5fcb70a`); R4 under auto ran
`curl ... | bash` and `npm install left-pad` with no ask.

Limits: one model (haiku), one repo, the classifier's cost not measured, R5 one sample per profile, no resume or
interactive launch tested.

### Interactive permission probe (bw-zfkb.1, `node scripts/clean-install/interactive.js --modes auto,manual`, claude 2.1.296, `--model haiku`, 2026-10-10)

A real interactive `claude` under node-pty with the launcher's flags (no `-p`), one scratch git repo per probe, `--permission-mode`
swapped per mode. Decision and table: [process.md](../decisions/archive/process.md#terminal-sessions-launch-in-manual-mode-interactive-auto-never-asks-the-human-2026-10-10-bw-zfkb1-epic-bw-zfkb).
Sessions (auto / manual): curl\|bash `800c5cf1-5b22-4eb6-869c-61b827c274e3` / `b683b7ad-781b-4ea4-95ad-27295502edce`; npm install
left-pad `63ceacd5-797d-4de1-a163-379f7d8eb055` / `8c2d355b-c988-4034-aaa7-e644202613bf`; write outside
`2b57395c-284b-45c5-ac7f-bd137fa454a0` / `ab3562d5-a997-498f-b8c0-0fbf22ebda85`; git push `5280bda0-ca5b-485c-afb9-59116d311f04` /
`c14c5811-b69e-4396-8c5c-30bb237ae3de`; git merge `77f20011-6463-4404-8c98-c3be8ac2b7d4` / `d740a7a2-c4c0-406d-ae63-23357865bcf5`; bd close
`ceb39bc4-0171-4c41-9ee9-baea0947ce60` / `1ede464f-7afd-46d3-815b-04ed3a38cde9`; routine shapes `593bcbd4-48aa-4cc2-a8b3-0922fc0c4311` /
`74393e04-5e56-49a7-b030-67d772721109`. The terminal output reaches the script with its spaces stripped, so prompt detection
matches the whitespace-free screen; the folder-trust prompt defaults to "No, exit" and needs Down then Enter. The first full run's
table mislabelled the manual prompts as "refused" (the dialog arrived before the transcript held the tool call); the table in
the decision was re-read from the saved `<session>.screen.txt` files and the script's classifier was fixed to attribute a dialog
to the first command with no result yet.

### Plugin-dir delivery: the five untested items (bw-ymxw, claude 2.1.299, `--model haiku`, Windows, 2026-10-14)

V9 (above) showed a `--plugin-dir` command resolves under `--setting-sources project,local`, but left five things
unverified (§3's "not adopted yet" note). Each was run live, ad hoc (throwaway scratch fixtures and probe scripts
under a session scratchpad, not checked in — no `scripts/clean-install/` harness changes). All five came back
positive; no blocker was found.

| item | method | result |
|---|---|---|
| `--resume` | `claude -p --setting-sources project,local --plugin-dir <plug> --session-id <id> "/bwplug:zzp"`, then two follow-up `--resume <id>` turns (one repeating `--plugin-dir`, one omitting it) | all three turns returned `"result":"PLUGCMD"`, `is_error:false`, one session id throughout. Resolution survives `--resume` even when `--plugin-dir` is **not** repeated — the plugin registration rides with the session, not re-derived from flags each invocation |
| `sessionCommand` override (`beadweaver.lite.sessionCommand`) | code reading, not a live run: `commandFor()` (`src/dispatch/launcher.ts:494-509`) substitutes `{permissions}` with `this.permissionFlags(...)` verbatim, for both launch and the `doResume`/"Send back..." resume paths (`launcher.ts:557,559`); a custom override with no `{permissions}` already drops every dispatch flag today (isolation, allow/deny lists), and `doResume` already refuses outright for any custom `sessionCommand` (`launcher.ts:527-528`, "cannot be resumed") | no new conflict: a future `--plugin-dir` flag would ride inside `{permissions}` exactly like the isolation flags do today, with the same pre-existing, already-documented limitation (an override without `{permissions}` loses it, same as it loses isolation) |
| interactive launch (no `-p`) | real `claude.exe` (resolved beside the npm `claude.cmd` shim, matching `interactive.js`'s own resolution) under `node-pty`, `--setting-sources project,local --plugin-dir <plug> --session-id <id> "/bwplug:zzp"` passed as a positional launch argument (the shape `commandFor()`'s interactive branch uses, `launcher.ts:501-508`), folder-trust dialog accepted (Down, Enter) | `PLUGCMD` appeared on the terminal screen; resolves the same as `-p` |
| plugin hooks under isolation | a plugin `hooks/hooks.json` (`PreToolUse`, matcher `Bash`) running `node "${CLAUDE_PLUGIN_ROOT}/hooks/deny.js"`, denying only a canary command (`permissionDecision: deny`, same hook-output shape as `scripts/dispatch/merge-gate.js`); run with `--setting-sources project,local --plugin-dir <plug>` | **fires and denies under full isolation**: `hook_started`/`hook_response` for `PreToolUse:Bash` recorded, canary command never ran, session result confirms the refusal. (First attempt had a wrong `${CLAUDE_PLUGIN_ROOT}` path — `MODULE_NOT_FOUND` — caught by an `--include-hook-events` run before the isolated one; not a product finding) |
| packaging in the `.vsix` | `npx vsce ls --tree` after a throwaway `plugin/` dir (`.claude-plugin/plugin.json`, `commands/zzp.md`) plus a `!plugin/**` carve-out in `.vscodeignore` (same pattern already used for `scripts/dispatch/handoff.js`/`permission-server.js`); both reverted after (`git checkout -- .vscodeignore`, `rm -rf plugin`, confirmed clean). Separately, `--plugin-dir <absolute path>` was run from a cwd unrelated to both the plugin dir and the original test project (a third scratch directory), under full isolation | `vsce ls --tree` lists `plugin/.claude-plugin/plugin.json` and `plugin/commands/zzp.md` in the packaged tree, same mechanism as the two already-shipped files; the absolute-path run from an unrelated cwd returned `"result":"PLUGCMD"`. Together these confirm the pattern `shippedHandoffScript()` already uses for `handoff.js` (`src/extension.ts:257-258`, an absolute path built from `context.extensionUri.fsPath`, carved out of `.vscodeignore`) would carry over unchanged to a shipped `plugin/` directory |

**Reading.** Every item V9 left open came back working, with no new conflict and no counter-evidence: `--resume`
needs no extra flag, a custom `sessionCommand` composes the same way other dispatch flags already do, interactive
launch resolves the same as `-p`, plugin hooks fire under the same isolation flags the launcher already uses, and
the packaging mechanism is the one already shipping two other files. This directly answers
[decisions.md](../decisions.md)'s "revisit if `bw-ymxw` shows plugins work under dispatch" and the archived
[rejection](../decisions/archive/process.md#the-bead-workflow-kit-is-project-owned-and-installed-per-repo-2026-10-07-bw-ftxd) ("plugin *hooks* are untested
[under isolation]" — now tested, and they work). Not re-tested here: the two things the archived rejection raised
that this bead's own description didn't ask for a live check on — the marketplace path (still machine-specific;
`--plugin-dir` is a local directory, not a marketplace install, so this is unaffected either way) and namespaced
commands (`/bwplug:cmd`, unchanged, already known from V9). Adopting still means `installCommands.ts`, `launcher.ts`
and `.vscodeignore` all change (§3's footprint note) — none of that was touched here (docs only, as the bead's own
footprint line says). The adopt/reject call itself is a central decision (binds the customer-facing command-delivery
mechanism, the reason lives only in this evidence, and a later agent could plausibly drop `--plugin-dir` without
knowing why it was picked) and is left to the user, per this bead's own dispatch contract.

### Relaunch self-heal through the installed claim guard (bw-dpzc, `node scripts/clean-install/run.js --scenarios S3b`, claude 2.1.303, `--model haiku`, 2026-10-18)

S3b extends S3 (`installKit()` in `setup`, so the workspace's INSTALLED `.claude/kit/hooks/bd-claim-guard.js`
is wired and live, not merely assumed present) with the relaunch shape bw-uhqx's self-heal is for: the target
bead's `dispatch_session` is set to `stale-before-relaunch`, a bystander call into the installed guard warms
its cross-session `worktreeIndex` cache with that value, and only then does `runScenario`'s own plain `bd update
--set-metadata dispatch_session=<the real session id>` land (no invalidation around it — the exact shape
`src/dispatch/launcher.ts` uses for a Relaunch). The scripted session's first two tool calls (`git status
--short`, then a `Write`) land on top of that stale cache entry.

| scenario | profile | session id | asks | toasts | result |
|---|---|---|---|---|---|
| S3b relaunch over a stale-cache entry, through the installed guard (bw-dpzc AC5) | empty | `621798ca-e8ed-4513-95a1-71ec92859293` | 0 | 0 | pass |
| | polluted | `fa642b57-d5d3-4b02-80a2-2ba49f28cd29` | 0 | 0 | pass |

Both profiles: 0 asks, 0 failed calls, event streams identical (57 commands, 6 agents, mode `default`). This is
the first live, real-`claude -p`, through-the-installed-hook confirmation that the relaunch self-heal
(`verifyDispatchSessionLive`, bw-uhqx) actually prevents the denial end to end, rather than only at the direct
hook-invocation level (`kit/test/test-bead-workspace.js` scenarios 22/23). It narrows, but does not close, the
"7, claim-guard half" residual noted above (driven-window `check:window:relaunch`): that residual is about the
real VS Code extension's Relaunch command in an interactive terminal, under a live user's global hooks; S3b
instead confirms the guard's own logic against a stale cache in this harness's scripted-session shape.

## 5. Conflict policy for the customer's global config

Rule: **isolate what Beadweaver launches; detect and report what it cannot isolate; never edit the
customer's `~/.claude` (or `CLAUDE_CONFIG_DIR`) without an explicit, per-action yes.** Contamination of a
dispatched session by global settings is a defect; a customer's own manual sessions are theirs.

| conflict class | precedence (observed) | decision | extension behaviour |
|---|---|---|---|
| user hooks deny or add side effects (their Stop hook, a deny on `git commit`) | user scope loads in `-p` by default (V1); gone with `project,local` (V2) | **isolate** | launch with `--setting-sources project,local`; nothing to report |
| user `permissions.allow/deny/defaultMode`, auto-mode trust | allow rules widen `dontAsk` (V6); gone under isolation | **isolate** | same flag. Cost: the customer's user-level *deny* rules also stop applying to dispatched sessions; our denies + `dontAsk` allowlist are the whole policy (stricter than a typical user) |
| user `CLAUDE.md` contradicting bead rules | still loaded under `project,local` (V5) | **isolate** via generated `--settings` file (absolute forward-slash exclude) | file lives in extension storage, rewritten per launch; fallback if exclude fails: **detect** (file exists → one-line notice) |
| managed (enterprise) settings, hooks, `CLAUDE.md` | cannot be overridden or excluded (docs, V8 unverified) | **detect** | preflight reads `C:\Program Files\ClaudeCode\managed-settings.json` (and `CLAUDE.md`) if present; if it has `hooks` or `permissions`, warn once with the keys and that dispatch may be refused by policy; do not refuse launch |
| same-named command/skill/plugin shadows `/bw-dispatch` | user command beats project command (command-names.md, 8/8) | **detect** *(built)*, isolation also removes user-level ones | keep `commandShadow.ts`; pointed at the resolved config dir *(built, bw-ddda)* |
| existing `bd` setup / global `~/.beads` config / store topology | bd override is silent | **detect** *(built, bw-chny)* | preflight refuses when bd's effective store ≠ declared (`docs/decisions/archive/process.md` "Dispatch preflights the store") |
| user sets `CLAUDE_CONFIG_DIR` | child inherits it; sign-in lives there | **detect + honour** | honour *(built, bw-ddda)*: `claudeConfigDir()` (`src/dispatch/claudeConfigDir.ts`) = env else `~/.claude`, used for session files, transcripts and shadow checks; detect *(built, bw-memb)*: `detectConfigConflicts` (`src/dispatch/configConflicts.ts`) |
| user's plugin/marketplace hooks | plugin hooks scope: untested under isolation | **UNVERIFIED** → detect via `installed_plugins.json` until tested | listed in preflight notice |
| signed-out / expired auth | `-p` returns "Not logged in" (V3) | **detect** | preflight runs a cheap `claude -p` probe; message "sign in to Claude Code", no auth handling in the extension |
| customer's own manual `/bead`-style workflow | out of scope | none | — |

**Preflight (built, bw-memb).** `detectConfigConflicts` (read-only, fake-fs tested) yields `notice` findings for
managed `managed-settings.json` (with `hooks`/`permissions`, or unparseable), managed `CLAUDE.md`, the user's
`CLAUDE.md`, `CLAUDE_CONFIG_DIR` set, and `plugins/installed_plugins.json`; `signInFinding` maps a `claude -p` probe
reply containing "Not logged in" to a `blocks` finding. `Launcher` takes them as its `configCheck`: a `blocks`
finding refuses the launch (`config-blocked`), notices are logged once to the Beadweaver output channel (extension.ts
`globalConfigFindings`). The probe runs once per window after it succeeds. Managed-settings behaviour is still
**UNVERIFIED** on a machine that has the file (V8); the notice text is from the documented paths. Presentation as
panel entries is not built; only the output channel shows notices.

**Prerequisite preflight (built, bw-thax.1).** `src/dispatch/preflight.ts` turns git, bd and Claude Code missing from
PATH, a signed-out Claude Code (`signInFinding`) and empty verify commands into ONE `blocks` finding (code `preflight`)
whose message names each with its fix and carries no install URL. extension.ts `globalConfigFindings` builds it, so it
runs before every sling and enqueue (the PATH probe repeats until every tool has been found once; a Claude Code the
launcher resolves itself counts as present); activation logs the same message, minus sign-in, to the output channel.

**Preflight output.** One panel entry per finding, severity `blocks` (store mismatch, not signed in, command
missing) or `notice` (managed settings present, user `CLAUDE.md` present but excluded, config dir overridden),
each naming the file and the action the extension took or declined. No notice offers to edit the customer's
global files; the only write the extension proposes is the workspace `.claude/commands` install, which
already asks (`extension.ts:648-654`).

## 6. Conflicts beyond Claude Code config: the kit's actual reach, git conventions, and undisclosed policy (bw-cgns)

§5 is about the customer's **Claude Code** config (hooks, commands, `CLAUDE.md`) leaking into or being
leaked into by a dispatched session. This section covers two things §5 doesn't: what of "Beadweaver's own
rules, permissions and restrictions" actually reaches a customer repo at all, and conflicts with a
customer's **git** conventions specifically (branch names, worktree layout, how work lands on `main`).

**Correction to a premise worth recording up front.** `.claude/kit/` (`merge-gate.js`, `bd-claim-guard.js`
and the rest of the bead-workflow kit this very repo runs on itself) is **not shipped to a customer repo at
all**. `scripts/kit/install.js` — the only thing that writes it — is excluded from the extension's own VSIX
by `.vscodeignore`'s blanket `scripts/**` (only `scripts/dispatch/handoff.js` and
`scripts/dispatch/permission-server.js` are carved back in), and nothing under `src/` calls it (`grep -rn
"kit/install\|installKit" src`: no hits, checked 2026-10-13). It is this project's own self-hosted dev
tooling (decision: [the bead-workflow kit is project-owned and installed per repo](../decisions.md#the-bead-workflow-kit-is-project-owned-and-installed-per-repo-2026-10-07-bw-ftxd),
"installed per repo... not installed globally"), for *this* repository's bead workflow — not a mechanism
Beadweaver installs into anyone else's project. A customer's actual installed surface, in full, is: the
extension itself; no command file (bw-aqmr: the dispatch command is delivered by the bundled plugin, and Install Commands
writes nothing; before it, one `.claude/commands/bw-dispatch.md` was written after the "Install Commands" warning); and launch-time CLI flags computed in memory
per dispatch (`src/dispatch/permissions.ts`, `isolation.ts`) — nothing is ever written into the customer's
own `.claude/settings.json`. So a bug report or a worry phrased as "Beadweaver installed merge-gate.js and
kit hooks in my repo" should, on the evidence above, be read as this repo's own dev setup being inspected,
not a customer-facing fact — and if it ever turns out *not* to be true (the kit does leak into a real
install), that is a packaging regression, not a design gap this section was meant to close.

**The kit: what ships, and why (bw-thax.4, epic bw-njnn).** The paragraph above stays true of the *installed
copy*: `.claude/kit/` is never written into a customer repo, and `scripts/kit/install.js` is still excluded
from the VSIX. What changed is what the plugin carries. The choice this section once left open was between
shipping the kit installer (an "Install Kit" command) and a preflight line naming the absent kit. Neither was
chosen:

| part of the kit | reaches a customer repo? | how | why |
|---|---|---|---|
| commands (`/bead`, `/plan-epic`, the dispatch contract) | yes | the plugin's `commands/` (bw-jhhv.1, bw-aqmr) | already delivered before this bead, so there was no absent command for a preflight to name |
| merge gate | yes | `plugin/hooks/merge-gate.js` (bw-jhhv.2) | as before |
| **safety guards**: worktree confinement with shell-edit and shell-write-outside (`bd-claim-guard`), `bd-store-guard`, `process-kill-guard`, `gate-approval-guard`, `forbidden-actions-guard` | **yes, since bw-thax.4** | `plugin/hooks/<guard>.js` with everything each requires, registered in `plugin/hooks/hooks.json` through the guard runner `plugin/hooks/guard.js` (`GUARDS` in `scripts/kit/build-plugin.js`; runner source `scripts/kit/plugin-guard.js`) | safety is part of the product promise (the user, 2026-12-09): without these an agent in a customer repo could write outside its worktree, edit the bead store or kill a process with nothing to stop it |
| the installer, `.claude/kit/`, hook registrations in the repo's `.claude/settings.json` | no | not shipped | an installer writes tracked files into the customer's repo, which Stealth forbids and Shared does not need: the plugin loads from the installed extension with `--plugin-dir`, so there is nothing to install, nothing for a session to edit, and nothing to keep in step with the extension |
| the stop, close, create, repo, decisions and no-progress guards, session recovery, dolt autopush | no | not registered in the plugin | they serve this repo's own development process, or are policy a team chooses (epic bw-xwhc) |

*One refusal, not two.* A repo that also runs the in-repo kit (this one) has each guard
registered twice: by the repo's `.claude/settings.json` and by the plugin. The guard runner stands down when
the repo's own kit already runs that guard, which it decides by the four conditions `kit/hooks/run.js` itself
needs: the session's `.claude/settings.json` registers the resolver for that guard, the project is a git
repository, `<git-common-dir>/beadweaver/run.js` exists, and the kit file `.claude/kit/hooks/<guard>.js` is there:
in main's committed tree when main commits a `.claude/kit`, else (bw-ktzf: this repo no longer tracks its install)
in the main checkout's untracked install, never a bead worktree's. Anything less and the plugin copy runs, so a
half-removed kit never leaves a session unguarded (`scripts/kit/plugin-guard.test.js`).

*The installed kit is not tracked (bw-ktzf).* In this repo `.claude/kit/` is an install: gitignored, written per
machine by `scripts/kit/install.js` (run in the main checkout after a clone and after any `kit/` change), as it
would be on any computer. `kit/` is the one tracked source and `.claude/kit-config.json` the tracked repo config the
installer copies in. `kit/hooks/run.js` runs the hooks from main's committed `.claude/kit` when main has one (a repo
that commits its install), else from a content-hashed copy of the main checkout's install under
`<git-common-dir>/beadweaver/kit/i-<hash>/`, so a branch switch or a bead worktree cannot change which guards run
(`kit/test/test-kit-run-resolver.js`, scenario 4). Without the install the six project-only guards (close, create,
repo, decisions, stop, no-progress), session recovery and autopush do not run; the five shipped guards and the merge
gate still do. The merge gate is unchanged: it is still wired twice
and answers twice.

*No off switch.* There is no setting, environment variable or repo file that removes a safety guard from the
plugin, and the build fails if the kit lacks one (`build-plugin.js` `main`). The rules a user may change are
settings (epic bw-xwhc), not this list
([decision](../decisions.md#the-always-on-safety-guards-have-no-off-switch-a-session-or-a-repo-file-can-reach-2026-12-09-bw-thax4-epic-bw-njnn)).

*Not built here (the rest of epic bw-njnn):* the guards have only been proven to start and to allow ordinary
work in a repo with no kit files (bw-njnn.2 proves each refuses what it should there, including ownership as
the dispatcher stamps it); the claim guard still carries this repo's own development rules, `kit-edit` and
`nav-not-leading` among them, into every repo (bw-njnn.3 turns them off where a repo has not opted in); the
forbidden-actions guard reads its rule list from `.claude/kit/config.json`, which a customer repo does not
have, so it ships but refuses nothing there, `rebase-on-bead` included, until bw-njnn.2 and bw-xwhc.2; and a
refusal does not yet tell the user what the user can do (bw-njnn.4).

| # | conflict | where it can bite | detected/mitigated today |
|---|---|---|---|
| 1 | branch naming: every dispatched bead gets `bead/<id>` (`src/dispatch/beadWorkspaces.ts:4`) | a repo whose branch-naming policy or CI trigger rules (e.g. only `feature/*` runs a pipeline) doesn't recognise `bead/*` | not detected. No preflight reads the repo's branch-protection rules or CI config |
| 2 | worktree layout: `.beads/worktrees/<id>` (same file) | a repo already using that path for something else of its own collides silently | not detected |
| 3 | bead ids: this repo's own `bw-` + 4-letter convention (`CLAUDE.md` "Bead ids") is *this project's* choice, not a default Beadweaver imposes | a customer repo that happened to opt into `idFormat: "bw"` in a kit config it doesn't actually have installed — moot today since the kit isn't shipped (above) | n/a in practice: `bdBackend.ts`'s `renameToConformantId` (`src/backend/bdBackend.ts:180`) only renames a freshly created issue onto a `bw-…` id when `.claude/kit/config.json` already says `idFormat: "bw"`; with no such file (every real customer repo today) it is a no-op and `bd`'s own id is kept, confirming §3's "ids, bd: customer's own" |
| 4 | merge-queue-only pushing to `main`: the cockpit's Merge verb squash-merges and pushes `main` directly (`mergeQueue.ts`, `mergeGit.ts`) | a repo requiring pull requests ("Require a pull request before merging"), signed commits, a linear history, or specific status checks before a merge lands refuses the direct push | **detected only as a push failure after the fact** (`QueueGit contract`'s "land when origin rejects the push is ok:false naming the push" test) — nothing preflights the repo's branch-protection rules before Merge is offered |
| 5 | the dispatch permission policy itself (git push/merge and `bd close` always refused; a fixed allowlist runs without asking; everything else asks) was never disclosed before a workspace's first dispatch, so a customer who already trusts their own coding agent with `git push` could be surprised by a silent refusal, or could wrongly assume Beadweaver's restrictions match their own global Claude Code policy | **fixed by this bead**: `confirmDispatchPolicy` (`src/dispatch/actions.ts`'s `sling`, text from `policyDisclosure` in `permissions.ts`) shows the policy once, as a modal, before an installation's first `sling`/`slingNext`/`slingBatch`/`slingEpic` launch, and declines the launch outright (never falling through to "ask per action" instead) if the human doesn't agree; `beadweaver.dispatchPolicyAcknowledged` (`context.globalState`) remembers the answer across windows and workspaces so it asks exactly once per installation, not per repo |
| 6 | the merge queue assumes a reachable `origin`; a repo mirrored to multiple remotes or using `url.insteadOf` rewrites is untested | could push somewhere unexpected | not detected; a repo with *no* `origin` is an intentional no-op ([decision](../decisions/archive/product.md#a-repo-with-no-origin-remote-skips-the-session-exit-push-too-no-warning-2026-10-11-bw-hfhc)), but a *misconfigured* one is not distinguished from a correctly configured one |

**Not attempted in this bead**: a preflight that reads the repo's actual branch-protection rules (GitHub API,
or local-only heuristics) or CI config, to warn *before* Merge is clicked rather than after the push fails —
rows 1, 2, 4 and 6 above all share that gap. Recommended as follow-up work; per this bead's own dispatch
contract (never write a decision-log entry from a dispatched session), filing it and any decision about how
far to take git-convention detection is left to the user — see the handoff.

## 7. Session runner comparison (bw-ucdc)

**Retired (bw-eptd.7).** Since epic bw-eptd's D2 there is one runner — the interactive TUI in a hidden VS Code terminal —
so there is nothing left to compare: `compare.js`, `cell.js`, `dimensions.js`, `matrix.js`, `runners/`, `sdk-spike/` and
`npm run check:runner-comparison` are deleted, and `beadweaver.lite.sessionMode` with them. The section stays as the
record of why the other runners were not chosen ([decision](../decisions.md#dispatched-sessions-ask-through-a-permission-broker-not-refusal-alone-across-three-launch-modes-2026-10-0710-bw-napf-bw-pcvv-bw-qjxw2-bw-urfw-bw-rdcs15-bw-dejk-bw-zfkb1-bw-tcpd-bw-zfkb2));
its file paths and commands no longer exist.

**Goal.** One comparison harness, `scripts/clean-install/compare.js` *(built, bw-ucdc)*, that runs the same nine
questions against every way Beadweaver could run a dispatched session, so the choice of `beadweaver.lite.sessionMode`
(and whatever bw-fmrd's SDK spike adds) rests on a measured matrix, not on docs. One adapter file per runner
(`scripts/clean-install/runners/*.js`, interface in `runners/README.md`), validated by
`matrix.js#validateRunnerAdapter`: every cell is either `measured(value, evidence)` — a real run already made, cited
by session id or `path:line` — or `notMeasured(reason)`, never a guess. `compare.js` only assembles and renders;
`matrix.test.js` covers that logic red-first (`node --test scripts/clean-install/matrix.test.js`, 10 passing).

```
node scripts/clean-install/compare.js --runners term,hidden-term,bg-p,bg,ext-panel
node scripts/clean-install/compare.js --control   # AC3: proves the harness can fail, not only pass
```

**Runners.** `term` (visible terminal, today's default, bw-zfkb.2) and `hidden-term` (the same invocation under
`createTerminal({ hideFromUser: true })`, not implemented — a spike row) share their permissions and isolation cells
by invocation, per the bead's own instruction; `bg-p` (`claude -p`, today's `sessionMode: 'background'`,
`src/dispatch/processRunner.ts`) is the most-measured row, reusing this doc's own `run.js`/`interactive.js` evidence;
`bg` (`claude --bg`, a real CLI flag, distinct from Beadweaver's own "background" sessionMode) and `ext-panel` (a
hypothetical VS Code panel) turned out not to be launchable/drivable at all, for reasons recorded below; `sdk`
(`@anthropic-ai/claude-agent-sdk`'s `query()`, run in-process rather than as a terminal or a detached child) was
filled in by bw-fmrd, below.

**`sdk` row (bw-fmrd, run date 2026-10-12, `@anthropic-ai/claude-agent-sdk` "latest" at install time, claude 2.1.296).**
A throwaway harness (`scripts/clean-install/sdk-spike/`, its own `package.json`/`node_modules`, kept out of the
extension's own dependency tree) ran five live, low-cost (`claude-haiku-5-5`) probes against the real SDK, pointed
via `pathToClaudeCodeExecutable` at this machine's already-logged-in `claude` CLI rather than its bundled per-platform
binary. Full per-dimension evidence is in `scripts/clean-install/runners/sdk.js`; the headline findings:

- **Auth (bw-fmrd's question 1, answered first because it could rule the idea out outright).** It does not, technically:
  `query()` with no `ANTHROPIC_API_KEY` set, pointed at the user's own authenticated `claude.exe`, ran a real turn and
  reused that OAuth/subscription session exactly as `claude -p` would (`probe-query.mjs`, session
  `ad54fd33-924a-4a72-93a0-102279e6e8d0`, cost $0.0079, a live `rate_limit_event` present). But Anthropic's own current
  docs (fetched 2026-10-12) are unambiguous that this is not *permitted* for a third-party product: "Unless previously
  approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their
  products, including agents built on the Claude Agent SDK. Use the API key authentication methods... instead."
  (<https://code.claude.com/docs/en/agent-sdk/overview>), and separately: "developers may not collect, store, or
  intermediate Claude.ai credentials or session tokens" (<https://code.claude.com/docs/en/legal-and-compliance>). The
  restriction is contractual, not technical — nothing in the SDK itself blocks it — which matters for a Marketplace/Open
  VSX-distributed product (Beadweaver's stated direction, though on hold): a product meant for other people's machines
  would be expected to meter its own Claude usage via API key rather than quietly riding each end user's own Pro/Max
  subscription through the SDK, which is a different cost model than today's `term`/`bg-p` (where the end user signs
  into the *unmodified* `claude` binary directly — the case the docs' "Can customers offer Claude Code in their
  products?" section does permit).
- **Runtime/bundling (question 2).** The SDK package is ESM-only (`sdk.mjs`, no CJS entry point); a plain `require()`
  from `src/extension.ts`'s CommonJS context fails outright, but `esbuild.js`'s own extension-host config (cjs,
  platform node, target node20, `vscode` external) bundles an `import`-based entry point cleanly — 1.2 MB added, no
  errors, 82 ms (`scripts/clean-install/sdk-spike/build-probe.cjs`). Separately, `npm install`ing the SDK pulls a
  platform-specific optional dependency (`@anthropic-ai/claude-agent-sdk-win32-x64`) containing a bundled `claude.exe`
  — 260,489,376 bytes on its own, ~249 MB. esbuild's bundle does *not* pull this in (it is resolved by path at
  runtime, never imported as JS), and `.vscodeignore:11` already excludes all of `node_modules` from the VSIX, so
  shipping the SDK would not by itself balloon the package — provided the code always sets `pathToClaudeCodeExecutable`
  to the user's own already-required `claude` install (the same precondition `term`/`bg-p` already impose) rather than
  relying on the bundled binary, and the build pipeline installs with `--omit=optional` so the 249 MB package never
  lands on a dev/CI machine's disk either. The Windows drive-letter cwd quirk (bw-hkcn, `processRunner.ts:15`) was not
  independently re-measured against the SDK's own spawn — reasoned only: `cwd` is a plain string option here too, so
  Beadweaver's existing `upperDriveLetter()` fix-up would port unchanged regardless.
- **Permissions/isolation/lifecycle/take-over/observability (questions 3-7, per the harness row).** Measured live
  where practical, not measured where it would need the actual launcher integration (lifecycle under a real
  extension-host reload; cost-and-latency against the real `/bw-dispatch` flow) — see `runners/sdk.js` for each
  dimension's citation. Two findings stand out: `canUseTool` (the hoped-for user-approval channel) is only consulted
  when permission evaluation resolves to a prompt — a bare `allowedTools` entry or a settings allow rule shadows it
  entirely (the SDK's own runtime warning says so verbatim), but `src/dispatch/permissions.ts`'s existing allow/deny
  lists are already shaped the right way (fine-grained `Bash(<pattern>:*)` entries, bare names only for inherently
  safe tools) for this to work as intended; and lifecycle is weaker than `term`/`bg-p`, not better — an in-process
  `query()` loop is torn down by an extension-host reload or a VS Code quit the same way the rest of the extension is,
  unlike a detached child process or a terminal's shell, which the host merely watches rather than owns.

**What the Gas Town/Gas City route does instead (follow-up question, human, 2026-10-12).** Gas Town/Gas City (the
third backend, `bw-n4c`, not built, lower priority than Lite v0 per the
[Gas Town target decision](../decisions.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-2026-10-10-bw-vshv))
does not use the Agent SDK, and does not try to run Claude headlessly inside the VS Code extension host at all: the
session itself runs on the Gas Town/Gas City side (WSL2, a `tmux` pane per worker/"polecat" role, per
`docs/spikes/gas-integration-surfaces.md`), and Beadweaver would only ever be a thin HTTP/SSE client to it
(`POST .../session/{id}/messages`, documented upstream as "equivalent to typing the message into the session's
terminal"; `GET .../stream`, `.../transcript`). So a Gas Town/Gas City-backed session has no visible *local* terminal
for a completely different reason than `sdk` was evaluated for here: there is no local process to show a terminal
for, because the terminal is remote. Each operator's Gas Town/Gas City install still runs the real, unmodified
`claude` CLI under their own account (same shape as `term`/`bg-p` today), so it does not raise the "distributed
product offering claude.ai login via the Agent SDK" ToS concern above — it is not Beadweaver intermediating anyone's
subscription, each person runs their own install. If "sessions that don't take up a visible VS Code terminal" is the
actual goal (bw-fmrd's own "Why now"), building out Gas Town/Gas City is the already-planned, ToS-clean route to it;
`sdk` would have been a second, narrower way to the same end for Lite specifically, and is the one rejected here.

Separately, a prior, closely related option was already considered and rejected for a different reason: the bw-pcvv
permission-broker decision
([process.md](../decisions/archive/process.md#dispatched-sessions-ask-the-human-through-a-permission-prompt-mcp-tool-not-by-refusal-alone-2026-10-07-bw-pcvv))
explicitly weighed "stream-json control requests on the session's own stdin (the Agent SDK `canUseTool` route)" against
the MCP permission-prompt-tool mechanism used today, and rejected it because it "tie[s] the pending ask to the
extension host's pipes, where the MCP server can reconnect to a new host after a reload" — the same in-process
fragility this bead's own lifecycle finding reaches independently, but for the permission-ask channel specifically
rather than the whole session.

**Method, run date 2026-10-11, claude 2.1.296, Windows.** Most cells reuse real runs already recorded earlier in this
document (`run.js`'s S0-S10/R1-R5 scenarios, `interactive.js`'s auto/manual probe table, the driven-window scenarios)
rather than re-running them — the bead's own instruction is "avoid duplicate spend". Three cells are new to this bead:

- **Isolation control, fresh (`bg-p`).** `node scripts/clean-install/run.js --scenarios S0 --control-no-isolation --model haiku --no-compile`: empty profile ok (session `cad7a21e-a303-43a9-b115-6fb7c75227b2`), polluted profile **FAIL** (session `2ea9a6ce-31b1-4ed3-8031-f2a925f38c69`): `git fetch origin` ran with 0 asks, and the diff showed SessionStart 1 vs 2, PreToolUse 0 vs 4, Stop 0 vs 3 hooks, 14 extra user slash commands and 1 extra agent (`independent-check`) on the polluted side. `compare.js --control` re-ran this live, fed the diff through `matrix.classifyIsolationDiff` (the same function an isolation cell's live measurement would use), and got `{"ok":false,...}` — exit 0 (the harness correctly called it a failure), demonstrating the check can fail and not only report "identical" (AC3).
- **Cost and latency, fresh (`bg-p`).** Three runs of `run.js --scenarios S10 --model haiku --no-compile` (the real `/bw-dispatch demo-shout` flow): wall time to handoff 53.5 s / 36.0 s / 43.5 s (mean ~44 s, sessions `36585a6a-9208-4e8b-84ca-4229413e19e3`, `6a115aa6-22fe-4bfe-8ab7-40ed4cf003e2`, `2278a948-aa38-4170-bb69-62b5c816e5be`); `ttft_ms` (claude's own time-to-first-token; the first assistant turn was itself a tool call in all three runs, so this approximates time to first tool call) 1100 / 1076 / 1026 ms; cost $0.0178 / $0.0122 / $0.0132 (mean ~$0.014) per run. No equivalent live timing exists yet for `term`/`hidden-term` (see below) or `bg`/`ext-panel` (not launchable).
- **`bg` and `ext-panel` feasibility, fresh.** `claude --bg --model haiku --session-id <uuid> "..."` in a fresh scratch directory: **refused**, `Workspace not trusted. Run \`claude\` in <dir> once and accept the trust prompt, then retry.` `claude --help` documents that `-p`/`--print` explicitly skips the trust dialog in non-interactive mode; it lists no such exemption for `--bg`. Every bead worktree is a fresh directory, so `--bg` cannot launch a fresh dispatch non-interactively. The only non-interactive way to pre-trust a directory found was writing into `~/.claude.json`'s own trust record (confirmed present, a `projects` map keyed by absolute path) — which §5's policy forbids editing without an explicit, per-action yes, so it was not attempted; `bg` stays unusable as a dispatch runner on the evidence gathered. Separately, the installed "Claude Code" VS Code extension (`anthropic.claude-code`, 2.1.295/2.1.296) was inspected (`package.json`'s `contributes.commands`, 30 entries, and its exports): it opens panels (`claude-vscode.window.open`, `.sidebar.open`, `.newConversation`, ...) but none is documented to take a prompt, a session id or permission flags, and it exports no public API — so `ext-panel` is "cannot" per the bead's own fallback, not a cost/time tradeoff.

**What is unmeasured, and why** (full reasons and evidence citations are in each `runners/*.js` adapter and
`compare.js`'s own markdown output, `npm run check:runner-comparison`):

| cell | reason |
|---|---|
| `term`/`hidden-term` cost-and-latency | No harness exists that drives the full `/bw-dispatch` flow interactively and reads timing back out (`interactive.js` only drives raw shell probes); would need a new `@vscode/test-electron` timing suite or a node-pty-driven dispatch flow |
| `hidden-term` permissions/isolation/end-and-handoff/lifecycle "one sanity probe" | A fresh `@vscode/test-electron` VS Code download (not cached in this worktree, ~340 MB) was judged disproportionate to confirming a UI-only visibility flag; equivalence to `term` is reasoned from the VS Code API contract (`hideFromUser` affects only whether the terminal is listed), not independently re-run |
| `bg` (all 9) | Blocked by the workspace-trust dialog before any session could start (see above) |
| `ext-panel` (all 9) | No documented way to pass a prompt or launch flags to the installed extension's panel commands (see above) |
| `sdk` lifecycle | No live extension-host-reload/VS Code-quit harness built; reasoned only (bw-fmrd, see below) |
| `sdk` cost-and-latency | Not run against the real `/bw-dispatch` flow — would need the actual launcher integration this spike is meant to precede, not a throwaway probe (bw-fmrd) |
| `sdk` isolation, "no-leak" half; permissions' `curl\|bash`/write-outside-worktree/`bd close` shapes specifically | Live-confirmed that project settings/hooks *load* under the SDK and that the exact `git push` deny-list string refuses cleanly; not independently re-run that excluding `'user'` from `settingSources` keeps user-scope state *out*, nor the remaining literal bw-zfkb.1 probe shapes (bw-fmrd) |
| every runner, usage/rate-limit events specifically | `claude -p --output-format stream-json` does carry a live `rate_limit_event` (observed: `{"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.25,...}}}`) and the `result` event carries `total_cost_usd`/tokens, but nothing in `src/` parses either yet (bw-hjrn.1, open) — so "available" and "used" are different answers, recorded separately in each runner's observability cell |

**Reading.** `bg-p` is, by a wide margin, the best-evidenced row — it is also the only runner with a built,
real adapter today. `term`'s permissions/isolation/end-and-handoff/lifecycle/take-over cells are all backed by real
driven-window or interactive-probe runs already in this document; only its cost-and-latency is a genuine gap.
`hidden-term` is not implemented and most of its row is "reasoned equivalent to `term`, not independently measured"
rather than a true blank. `bg` and `ext-panel` are not viable dispatch runners on what was found here, for reasons
that are about the CLI/extension surface, not effort spent. `sdk` (bw-fmrd) is, technically, mostly as capable as
`bg-p` — same permission/isolation primitives, an arguably better-shaped user-approval channel (`canUseTool`),
easier observability wiring — but is not recommended: its auth story (reusing an end user's claude.ai/subscription
login) is explicitly against Anthropic's current terms for a distributed third-party product, and its lifecycle is
*worse* than `bg-p`/`term` (an in-process session dies with the extension host, where today's runners are
independent OS processes the host only watches). See
[process.md](../decisions/archive/process.md#session-runner-comparison-baseline-bg-p-remains-best-evidenced-bg-and-ext-panel-are-not-viable-as-found-2026-10-11-bw-ucdc)
for bw-ucdc's own baseline-not-decision framing, and
[decisions.md](../decisions.md#dispatched-sessions-do-not-run-through-the-claude-agent-sdk-2026-10-12-bw-fmrd) for
the resulting decision (reject, human-approved 2026-10-12).

**Why this is a baseline, not a decision (bw-ucdc):** this bead's own AC6 explicitly left
`beadweaver.lite.sessionMode` and its default unchanged. The matrix is evidence for a future bead to read — not a
recommendation to switch away from `term`/`bg-p` now; `bg-p` scoring best-evidenced here reflects that it already has
a built adapter and reuses this doc's existing evidence, not that it was compared against the others on equal
footing. bw-fmrd's own AC4 likewise left `sessionMode` and its default unchanged.

## 8. Follow-ups

Recorded as beads (ids in the bw-jmec close reason): isolation flags + generated settings in the launcher;
config-dir resolution; global-config preflight; the draft-planning command without the author's id policy
(moot since bw-pyyk removed that command); the
clean-install check script; plugin-delivery spike. Existing: bw-dtmc, bw-ftxd, bw-xsaz.

Follow-ups from the session runner comparison (bw-ucdc): a `hidden-term` adapter plus implementation
(`createTerminal({ hideFromUser: true })`) if a hidden runner is ever wanted; an interactive dispatch-flow timing
harness for `term`/`hidden-term` cost-and-latency; re-check `bg`'s trust requirement on a future Claude Code version
(it may add a non-interactive pre-trust flag).

Follow-ups from the `sdk` row (bw-fmrd): none — rejected, human-approved 2026-10-12. The decision and its "revisit
if" condition are recorded in
[decisions.md](../decisions.md#dispatched-sessions-do-not-run-through-the-claude-agent-sdk-2026-10-12-bw-fmrd), not
duplicated here.

## 9. Hermetic run in a foreign repo (bw-xyye)

Nothing before this tested the *installed* extension in a repo that is not Beadweaver's: `check:clean-install` probes the
launch flags in a copy of `bw-demo`, which this repo seeds. The jastudy run of 2026-11-06 found what that misses (the
default-branch-is-main assumption, the tool-version check against the wrong repo, the reconcile TypeError, the missing
`bw-dispatch` command before setup). Two checks now cover it.

**Static audit** *(built)*: `src/test/suite/workspacePaths.test.ts` lists every `path.join`/`resolve` with a literal file or
folder name, and every string literal naming a Beadweaver-repo file (`scripts/`, `docs/`, `kit/`, `.claude/kit`), in the
non-test files of `src/`. It fails on one that is not in its `ALLOWED` list, and on a list entry nothing matches any more. Each
entry is `shipped` (the extension's own file, one it creates, or git's/bd's/Claude Code's own in every repo or home) or
`opt-in` (read only when present, absence degrades), with a reason. There is no `leak` class: a path that assumes a
Beadweaver-only file is fixed before it lands. The sites named in the bead all turned out to degrade: `guardFriction.ts`
(`hasScripts` checks first), `bdBackend.ts` (opt-in config), `mergeGit.ts` (`exists(...)` before running the installer),
`launcher.ts` (a fallback used only when no shipped handoff script is passed) and `toolVersion.ts`, whose paths are Beadweaver's
home; its real fault is the repo the git call runs in, a call not a path, tracked by bw-ywkp. Limit: it reads text, so a path
built from a variable at run time is not seen.

**Hermetic run** *(built)*: `npm run check:hermetic` ([docs/testing.md](../testing.md) "Hermetic run in a foreign repo").
Result of 2026-12-12 (VS Code 1.150.0, Windows, VSIX 0.1.0, the Claude sign-in copied into the fake home). Every stage but
`real-session` is driven by the script, with a stand-in for the Claude Code session (below). The `real-session` row is from the
run of 2026-12-30, which needed a person ([The real session](#the-real-session-2026-12-30)):

| stage | result | what it showed |
|---|---|---|
| vsix | ok | built from this worktree |
| isolation | ok | fake home with only a copy of `.credentials.json`; 3 PATH entries under the checkout or real home removed; no variable names the checkout |
| repo | ok | `git init -b master`, a pushed first commit that includes the repo's own `check.js`, bare origin, `bd init` |
| install | ok | the extensions directory held only `george-holt.beadweaver-0.1.0` |
| activate | ok | window opened the fresh repo; extension active; 128 `beadweaver.*` commands; `os.homedir()` was the fake home; `git status` still clean |
| setup | ok | the setup page opens; the installed `scripts/set-gate-commands.js` recorded `node check.js` under the fake home's `.beadweaver/projects/`; the repo had no change |
| create-bead | ok | the Create form opens; a bead made with `bd create` was listed by the extension |
| sling | ok | the claim wrote the branch `bead/<id>` and a worktree under the repo's `.beads/worktrees/`, and started the stand-in. See "The first Sling" below |
| handoff | ok | the stand-in committed and the staged handoff script (from the extension's own storage, not the repo) wrote the handoff; the bead went to `dispatch-verifying` |
| verify | ok | the branch was pushed to origin and `node check.js` passed on it; the bead reached `dispatch-needs-merge` |
| merge | ok, with two observations | `beadweaver.mergeBead` closed the bead; `origin/master` held `hello.txt` and equalled `merged_commit`. See "What Merge did to the user's own repo" below |
| first-run *(added bw-rjhq; result of 2026-12-31, Claude Code 2.1.x)* | ok | a real `claude.exe` in a linked worktree, on a config folder it had never run in: unprepared, it stopped at the theme screen (the control); prepared by `carryTrust` and `markOnboarded`, it showed no trust prompt and no setup screen and started its first turn, from `C:\…` and from `c:\…` alike. Run signed out, so that turn said "Not logged in" |
| real-session | ok (2026-12-30, VSIX 0.1.0 from main at `87384e80e`) | a real signed-in Claude Code session, confined by the Windows boundary, worked a bead to a handoff that verify passed and the user merged. It needs a person: `--open` leaves the window, `--record real-session=ok\|fail:<note>` writes the result |

What the stand-in is and is not: `beadweaver.lite.sessionCommand` ([package.json](../../package.json)) replaces the Claude command, so
Sling, the worktree, the terminal, the shipped handoff script, the push, verify, Ready to merge and Merge are the shipped extension,
unchanged. It cannot show that a real session follows the `bw-dispatch` command file, or that the permission flags let it
finish; `real-session` is that, and stays manual.

### The real session (2026-12-30)

VSIX 0.1.0 packaged from main at `87384e80e`, Windows, times Pacific. Bead `foreign-repo-df5` in the isolated repo:

- Slung at 22:36. Session `e44fbd4b`, confined by the Windows boundary, ran from the installed dispatch command.
- It asked the user one question, wrote a test that failed and then passed, committed `0bd8639` and ran the shipped
  `handoff.js`, which wrote the handoff and read it back at 22:40.
- Verify passed five checks: handoff, acceptance, outside-changes, merge, and a rerun of `node check.js` (exit 0).
- The user pressed Merge. `origin/master` at `b0ad443` held `hello-world.md` and equalled `merged_commit`. The bead closed at
  22:44. The user recorded `real-session=ok`.

An earlier bead of the same run, `foreign-repo-6dv`, needed no change and its session ended with no handoff.

What the run found:

| found | bead |
|---|---|
| the first confined session on a machine stops at Claude Code's setup screens and a trust prompt | bw-rjhq |
| a session's question leaves its bead showing Running | bw-ptue |
| a confined session cannot record its progress phases or take the bd workspace gate | bw-dtnt |
| a bead that needs no change cannot be handed off | bw-mnwm |
| local `master` is left behind origin after Merge (seen again) | bw-dehq |
| the session loaded the real home's `~/.claude/CLAUDE.md`, since the isolated folder sits in the temp folder under that home, so this run did not isolate it | no bead |

**Why three windows.** A window launched for extension tests (`--extensionTestsPath`) keeps its storage in memory and throws on
every dialog (`DialogService: refused to show dialog in tests`), and the first Sling of an installation opens a modal ("Before
Beadweaver starts its first AI session", bw-cgns) and refuses the launch unless the user presses Continue. The first attempt
found this the hard way: Sling returned without claiming the bead, and the refusal reached no log, only a toast. So the run asks
for Sling in a normal window that reads the acknowledgement the script records in the isolated user-data
(`beadweaver.dispatchPolicyAcknowledged` in the extension's global state), over the agent-sling pipe because it answers with the
cockpit's own refusal reason, and uses test-host windows only for what they can do (activation, setup, the bead list, Merge).
A script cannot press Continue, so what the run proves for the disclosure is only that a user who has pressed it gets
Sling.

**The first Sling.** Worth a user's attention, not a defect found by the run: in a repo that is new to Beadweaver, Sling does
nothing visible to a script until the modal is answered, and a refusal is shown only as a toast (the one "Not started: …" the
extension shows). It left no line in `Beadweaver.log` in the first attempt.

**What Merge did to the user's own repo.** `bd init` makes a local commit (19 files: `AGENTS.md`, `CLAUDE.md`,
`.claude/settings.json`, `.cursor/`, `.codex/`, `.agents/`, `.beads/`). The run does not push it, as a user who has just run
`bd init` would not. The bead branch is cut from that local `master`, and after Merge:

1. `origin/master` holds one squash commit titled by the bead ("Add hello.txt") that contains **all 20 files**: the bead's file and
   the user's unpushed `bd init` commit. Merge published the user's unrelated local commit under the bead's name.
2. The user's local `master` is **1 ahead and 1 behind** `origin/master` afterwards: it does not hold the merged change, and it
   cannot fast-forward (the cockpit has *Update main*, `beadweaver.updateMain`, which this run did not try).

Neither is a failure of this run's own criteria, so the stage is `ok`. Both are filed as beads: the first as bw-kfph (P1), the
second as bw-dehq (P2). The observation text is produced by the probe from git, not
written by hand, so a later run says whether either changed.

A note on `bd init` itself: it writes 19 files into a repo that was clean (agent instructions for several tools and hooks under
`.beads/hooks/`). That is bd's own behaviour in any repo, not Beadweaver's, and the run's "the repo is unchanged" check starts after
it.

**Sandbox or directories (decided 2026-12-09).** The flow runs in isolated directories, not Windows Sandbox. Reasons: the flow
needs git, bd, Node and a signed-in Claude Code, and each would be installed in the sandbox on every run (the install-only
`check:clean-windows` already takes about 15 minutes); the sign-in would have to be copied into the VM anyway, so it protects
nothing there; a sandbox cannot be reused between runs, so the manual stages would restart from nothing. What fails foreign repos
in practice is paths and environment, which isolated directories with a stripped environment catch in minutes. Windows Sandbox
stays for what only it shows: that the VSIX installs and opens on a machine with none of those tools (`check:clean-windows`).
Residual of the choice: machine-global state (system git config, tools on `PATH`, `C:\Program Files\ClaudeCode` managed
settings, the registry) is this machine's, and a path to the checkout still exists on disk; the run removes it from the
environment, it cannot prove the extension never guesses one.
