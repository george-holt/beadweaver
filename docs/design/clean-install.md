# Clean install: what Beadweaver needs from `~/.claude`, and what it must not inherit

Status: **design (bw-jmec)**. Nothing here is built unless a row says *(built)*. Decision record:
[docs/decisions/process.md](../decisions/process.md#clean-install-isolate-dispatched-sessions-from-claude-detect-the-rest-2026-10-07-bw-jmec).

## 1. Definition

**Clean install** = a Windows user profile where all of the following hold, and *only* these:

1. VS Code, the Beadweaver extension, `git`, `bd` and the Claude Code CLI are installed, and Claude Code is signed in. (Sign-in is the one piece of `~/.claude` state Beadweaver may assume; it is Claude Code's own.)
2. `~/.claude` holds nothing the user or an earlier tool added: no `hooks/`, `commands/`, `skills/`, `agents/`, `CLAUDE.md`, no `hooks` or `permissions` in `settings.json`, no plugins. No managed settings (`C:\Program Files\ClaudeCode\managed-settings.json` absent).
3. A workspace with `.beads/` is open. Nothing else is configured.

**Goal (testable).** On a clean install, *sling → headless session → handoff → verify → Merge* completes with
no edit to `~/.claude`, no permission prompt, and no manual Claude Code teaching. And the converse
(**isolation**): the same scripted dispatch run under the author's full `~/.claude` behaves identically —
no global hook fires in the dispatched session, no global allow rule widens it, no global `CLAUDE.md` is
loaded as instructions. Beadweaver never writes under `~/.claude` or `CLAUDE_CONFIG_DIR`.

**Out of the guarantee:** manual `/bead` sessions, the claim/stop/close guards, the `dispatch-human`
label and the Agent badge for manual claims. These are the author's personal workflow (class b below);
without them the cockpit shows no manual claims, which is degraded, not broken.

**Check** (to be built, bead *clean-install check*): `scripts/clean-install/run.js` runs the demo dispatch
([scripts/demo/](../../scripts/demo/)) twice — once with `--setting-sources` unrestricted against a
throwaway profile with an empty config, once against the author's profile — and diffs the event stream
(`--output-format stream-json --include-hook-events`): hook-start events, permission denials, loaded
commands. Pass = zero hook events from user scope in both, identical outcomes. Until it exists the
evidence is §4 below plus the grep in §2.

## 2. Inventory

Classes: **a** Beadweaver-essential, **b** personal policy (Beadweaver must not depend on it), **c** dead.
"Depends" cites the Beadweaver code or doc that relies on the item; "none" is backed by
`grep -rnE "\.claude|bd-claim|bd-merge|bd-session|bd-stop|bd-close|bd-start|bd-abandon|bd-id|homedir" src scripts package.json .claude`
(worktree of bw-jmec, excluding `src/test`), which finds no other reference.

| # | item (path) | class | Beadweaver depends on it at | now / action |
|---|---|---|---|---|
| 1 | `~/.claude/hooks/bd-claim.js`, `bd-session-release.js` (dispatch-human label, `claude_session_id` tag) | b | `docs/design/conventions.md:103` ("the global claim script … adds `dispatch-human`"); `src/dispatch/store.ts:89`, `src/views/issuesListModel.ts:38` read the tag | extension reads bead data only; absent = no manual claims shown. Placement open: bw-ftxd |
| 2 | `bd-claim-guard.js`, `bd-stop-guard.js`, `bd-close-guard.js`, `bd-close-cleanup.js`, `bd-repo-guard.js`, `bd-store-guard.js`, `bd-session-recover.js`, `bd-dolt-autopush.js` (+ `hooks/lib/`, `state/`, `test/`) | b | `docs/verification.md:149-150` lists two as "enforced"; none called by `src/` | stay. They are the hazard, not a dependency: they fire inside dispatched sessions today (§4 V1) |
| 3 | `bd-merge.js`, `bd-abandon.js`, `bd-retire-workspaces.js`, `bd-start.js` | b | `scripts/dispatch/merge-gate.js:13,38` pattern-matches `bd-merge.js` in a command string; `src/dispatch/beadWorkspaces.ts:4` mirrors names from `hooks/lib/git-workspace.js` | extension has its own TS git adapter and merge queue; coupling is naming only |
| 4 | `~/.claude/hooks/bd-id.js` + `bd-create-guard.js` (`bw-` id format) | b, but **leaks into a**: shipped command depends on it | `.claude/commands/bw-plan-epic-draft.md:4` (allowed-tools) and `:149-150` (`bd create --id "$(node ~/.claude/hooks/bd-id.js)"`) | **breaks on a clean install and is wrong for a customer repo** (their ids are not `bw-`). Fix: bead *plan-epic-draft without author id policy*; bw-dtmc covers the guard |
| 5 | `~/.claude/commands/bead.md`, `plan-epic.md`, `ready-beads.md`; `agents/independent-check.md`; `skills/` | b | `CLAUDE.md` (project) and `docs/verification.md` name them as the author's process; `src/dispatch/commandShadow.ts:49-51` only *looks* for same-name collisions | stay. `/bead` shadows nothing of ours (`bw-` prefix) |
| 6 | `~/.claude/CLAUDE.md` (Engineering Operating Policy) | b | none | loaded into every session incl. dispatched (§4 V5): contamination → isolate |
| 7 | `~/.claude/settings.json`: `permissions.allow` (other projects' rules, `grep *`, `find *`, `xargs *`, `git fetch *`), `hooks`, `additionalDirectories`, beep Stop hooks | b | none in `src/`. `docs/decisions/process.md` inventory #14 | widens a `dontAsk` session today (§4 V6) → isolate. Prune: bw-xsaz |
| 8 | `~/.claude/sessions/<pid>.json` | a (Claude Code's own state, not user config) | `src/dispatch/claudeSessions.ts:2`, `src/extension.ts:285` (`path.join(os.homedir(), '.claude', 'sessions')`) | read-only. Hardcoded home: ignores `CLAUDE_CONFIG_DIR` → bead *honour CLAUDE_CONFIG_DIR* |
| 9 | `~/.claude/plugins/installed_plugins.json`, `~/.claude/commands`, `~/.claude/skills` (read for shadowing) | a (read-only detector) | `src/dispatch/commandShadow.ts:49-53`, `src/extension.ts:237` | *(built)*, same `CLAUDE_CONFIG_DIR` gap |
| 10 | `<workspace>/.claude/commands/bw-dispatch.md`, `bw-plan-epic-draft.md` | a (project files, not `~`) | `src/dispatch/launcher.ts:294`; `src/dispatch/installCommands.ts:1-6`; `src/extension.ts:645` | *(built)*. Writes into the customer's repo, with an overwrite prompt (`extension.ts:648-654`) |
| 11 | launch permission flags | a | `src/dispatch/permissions.ts:50`; `launcher.ts:295`, `:340` | *(built)*. Not sufficient alone (§4 V6) |
| 12 | shipped handoff script | a | `launcher.ts` `handoffArg`; `extension.ts:240-243` | *(built, bw-rdcs.16)* |
| 13 | `.claude/settings.json` project hooks (`merge-gate.js`, `bd prime`) | a (project) | `.claude/settings.json:7,18`; `scripts/dispatch/merge-gate.js:5` | repo-local; a customer repo has neither → bead *ship merge-gate with the extension* only if the gate is still wanted for customers (see decision) |
| 14 | `~/.claude/{scratch_8yv6,final-test-run.out,verify1-3.out,daemon.log}` | c | none | stray files; author deletes |
| 15 | `docs/decisions/process.md:363,448` (`merge-bead.md`) | c | `.claude/commands/` contains only two files (`ls`); `product.md:1150` says the command was removed (bw-rdcs.10) | stale doc rows, fix when next touching process.md |

Not inventoried (not read): `~/.claude/projects/*/memory`, `plugins/`, `chrome/`, `daemon/` — Claude Code's own.

## 3. Delivery mechanism per essential item

| item | mechanism | verified how |
|---|---|---|
| dispatched-session isolation (hooks, commands, agents, allow rules) | launch flag `--setting-sources project,local` | §4 V2, V6 (run, claude 2.1.293) |
| user `CLAUDE.md` | generated settings file passed with `--settings`, `claudeMdExcludes: ["<homedir, forward slashes>/.claude/CLAUDE.md"]` (or `CLAUDE_CONFIG_DIR`) | §4 V5: **only the absolute forward-slash form worked**; `~/…` and backslashes did not |
| permissions | keep `--permission-mode dontAsk --allowedTools … --disallowedTools …` | *(built)*; isolation makes it the whole story |
| extension-owned hooks (e.g. merge-gate for customers) | `--settings <extension-owned file>`; its hooks add to project's | §4 V7 |
| command delivery | keep workspace `.claude/commands` install. Alternative `--plugin-dir <extension>/plugin` resolves as `/bwplug:cmd` under isolation (§4 V9), which would end same-name shadowing and stop writing into the customer's repo — **not adopted yet**: unverified for resume, `sessionCommand` override and the interactive path. Spike bead | §4 V9 |
| ids, `bd` | customer's own; Beadweaver never mints ids | — |
| auth | never touched: `--bare` and an empty `CLAUDE_CONFIG_DIR` both log the user out (§4 V3, V4) → rejected | §4 |

Gotcha found: `--allowedTools` and `--disallowedTools` are variadic and swallow a trailing positional
prompt ("Input must be provided…"). The launcher is safe only because `--session-id`/`--resume` follow them
(`launcher.ts:295`, `:340`); any new flag must keep a non-variadic flag between them and the prompt.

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

**Docs versus behaviour.** A docs query (claude-code-guide agent, https://code.claude.com/docs/en/cli-reference.md
and settings.md as cited by it) stated that `--setting-sources` does not stop user hooks, commands or agents,
that user allow rules are irrelevant under `dontAsk`, and recommended `--bare` plus an empty `CLAUDE_CONFIG_DIR`.
V2, V6, V3 and V4 contradict all of that on this version; **behaviour is what this design relies on**, and
the check in §1 re-runs it when the Claude Code version changes. Doc statements not contradicted and not
tested: hooks from all scopes merge and any PreToolUse deny wins; managed settings and managed `CLAUDE.md`
cannot be overridden or excluded; managed paths (`C:\Program Files\ClaudeCode\…`).

Not tested: skills and plugins under `project,local`; interactive (non-`-p`) launches; resume under the new
flags; WSL/Gas City homes; macOS/Linux.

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
| same-named command/skill/plugin shadows `/bw-dispatch` | user command beats project command (command-names.md, 8/8) | **detect** *(built)*, isolation also removes user-level ones | keep `commandShadow.ts`; point it at the resolved config dir |
| existing `bd` setup / global `~/.beads` config / store topology | bd override is silent | **detect** *(built, bw-chny)* | preflight refuses when bd's effective store ≠ declared (`docs/decisions/process.md` "Dispatch preflights the store") |
| user sets `CLAUDE_CONFIG_DIR` | child inherits it; sign-in lives there | **detect + honour** | resolve config dir = env else `~/.claude`; use it for sessions and shadow checks (`extension.ts:237,285`) |
| user's plugin/marketplace hooks | plugin hooks scope: untested under isolation | **UNVERIFIED** → detect via `installed_plugins.json` until tested | listed in preflight notice |
| signed-out / expired auth | `-p` returns "Not logged in" (V3) | **detect** | preflight runs a cheap `claude -p` probe; message "sign in to Claude Code", no auth handling in the extension |
| customer's own manual `/bead`-style workflow | out of scope | none | — |

**Preflight output.** One panel entry per finding, severity `blocks` (store mismatch, not signed in, command
missing) or `notice` (managed settings present, user `CLAUDE.md` present but excluded, config dir overridden),
each naming the file and the action the extension took or declined. No notice offers to edit the customer's
global files; the only write the extension proposes is the workspace `.claude/commands` install, which
already asks (`extension.ts:648-654`).

## 6. Follow-ups

Recorded as beads (ids in the bw-jmec close reason): isolation flags + generated settings in the launcher;
config-dir resolution; global-config preflight; `bw-plan-epic-draft` without the author's id policy; the
clean-install check script; plugin-delivery spike. Existing: bw-dtmc, bw-ftxd, bw-xsaz.
