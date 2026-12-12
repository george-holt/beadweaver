# Project Instructions for AI Agents

This file provides instructions and context for AI coding agents working on this project.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:6cd5cc61 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

**Active profile: Autonomous-local, with the merge queue as the only path onto `main`**
(bw-c5g, amended bw-rdcs.11 — see
[docs/decisions.md](docs/decisions.md#git-profile-autonomous-local-2026-10-01-bw-c5g)).
Agents commit freely on their own bead branch, in the bead's worktree, without asking first.
**Agents do not merge into `main` and do not push `main`; the user does not push by hand
either.** Finished work ends at **Ready to merge** (`dispatch-needs-merge`) and the merge queue
(`src/dispatch/mergeQueue.ts`, the cockpit's Merge / Merge… verbs) squash-merges, pushes,
records `merged_commit` and closes the bead. This applies to manual `/bead` sessions exactly
as to dispatched ones (Gas Town's rule).

**Forbidden regardless of profile:**
- force-pushing (`git push --force`, `--force-with-lease`, a `+` refspec) to any branch from a Claude
  session. The one exception is the dispatcher's own handoff push of a bead branch, in the extension
  host: a lease pinned to the sha it last pushed
  ([decision](docs/decisions.md#git-profile-autonomous-local-2026-10-01-bw-c5g), refined bw-rkyk;
  [conventions](docs/design/conventions.md#bead-branch-pushes-bw-rkyk))
- rewriting history already pushed to `main`
- deleting a remote branch ref without first confirming, per branch, that its tip commit is
  reachable from `main` (`git merge-base --is-ancestor <branch> main`). The merge queue's one
  exception: it deletes origin's `bead/<id>` when that tip is the local tip it squashed, an ancestor
  of it, or a past tip of the local branch (same decision)
- changing the GitHub repo's visibility (it is public; only the user changes that), or publishing
  the extension anywhere (VS Code Marketplace, Open VSX, a GitHub release). Publishing is done by
  the user running the release command on the user's machine, with tokens from the environment;
  no token is stored in GitHub, and no workflow or agent publishes
  ([decision](docs/decisions.md#the-repo-is-public-only-the-user-changes-its-visibility-and-publishes-by-running-the-release-command-2026-10-01-bw-c5g-amended-2026-12-06-bw-vbsy12-and-bw-egej14-epics-bw-vbsy-and-bw-egej))
- any git write action the user's current message has withheld ("don't push yet," "hold off") —
  a live instruction in this conversation always overrides this default, for this session only

Force-push, rewriting history pushed to `main`, a visibility change and publishing are also
denied outright by the kit's `forbidden-actions-guard.js` (bw-vuuw) for each rule
`forbiddenActions` in `.claude/kit-config.json` names; see
[kit/POLICY.md](kit/POLICY.md) "Forbidden-actions guard". Deleting a remote branch ref and
withheld actions stay prose only.

### Enforcement: `BW_QUEUE_ONLY` (default ON, set in `.claude/settings.json`)

`scripts/dispatch/merge-gate.js` (project `PreToolUse` hook) denies, to any Claude session in
this repo, `git push` that could update `main` (bare, `HEAD`, `main`/`master`, `--all`),
and `bd close` of a bead whose bead branch has commits beyond main or an unclean
worktree (a branch with neither closes directly — nothing for the queue to merge) — on by default now that
[bw-rdcs.19/.20](docs/decisions.md#git-profile-autonomous-local-2026-10-01-bw-c5g) give
manual `/bead` beads their own path to Ready to merge (Submit, `bd-submit.js`) alongside the
dispatcher's. Turned off per-session only via `BW_QUEUE_ONLY=0` in that session's own
`.claude/settings.local.json`. The queue itself runs git in the extension host, not through
Claude hooks, so it is never blocked by this.

### Getting a bead onto `main`

The cockpit's Merge verb (dispatched and manual beads alike, via Submit) is the path for every
bead with a branch. There is no separate path for commits that belong to no bead: create a bead
for them (`bd create`, with acceptance criteria) and send it through the queue like any other
(bw-bzhd retired the old merge-wrapper fallback).

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Commit on the bead branch** (clean worktree) and, if `main` moved, rebase onto it and rerun the gates
4. **Hand off, then stop at Ready to merge**: a dispatched session runs
   `node scripts/dispatch/handoff.js <bead-id> <handoff.json>`; a manual `/bead` session runs
   `node .claude/kit/hooks/bd-submit.js <bead-id> <handoff.json>` (one `ac_evidence` per
   acceptance criterion either way). Do **not** merge, push `main`, or `bd close` a bead that has
   a branch: the queue merges it and closes it. If the work cannot finish, release it with
   `bd-session-release.js`.
5. **Summarize** changes, validation, issue status, and any blocked step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Never `git push` `main`; the queue pushes. A blocked step is reported with the exact command and error.
- Force-push, history rewriting, visibility changes and publishing stay forbidden regardless of profile (see above).

## Read first

- [docs/design/](docs/design/index.md) — the spec, one page per topic: what Beadweaver is and
  how it is meant to work, governed by the v2 technical design kept at
  docs/design/source/. Partly built; each page marks what is *(not built)*.
- [docs/decisions.md](docs/decisions.md) — standing reference: why things are the way they
  are. Dated per-bead entries live under [docs/decisions/](docs/decisions/index.md), one file
  per area; see "Chronological log" in decisions.md for where a new entry goes.
- [docs/verification.md](docs/verification.md) — what must accompany a claim, when an
  independent pass is required, and what is enforced versus residual.
- [docs/testing.md](docs/testing.md) — **which tier verifies a change and how to isolate it**
  (never against `bw-demo`, a real repo, your `~/.claude` or the live bead store), and the manual
  test workspace (`bw-demo`, a sibling directory): what it is, its seeded beads, and how to open it
  with the extension.

Question them when they stop making sense, but read the rationale before reversing anything.

**Name the parties "the user", "agent" and "Beadweaver"** in every question, option, notification, screen and session prompt,
never "I", "you" or "human" ([conventions](docs/design/conventions.md#naming-the-parties-the-user-agent-and-beadweaver-bw-eaey-amended-bw-bztz)).

## Working a bead

Start a bead with `/bead <id>` (a command from the in-repo kit, `.claude/commands/bead.md`) rather than by hand:
it claims the bead, shows it, and restates the standing requirements from
[docs/verification.md](docs/verification.md) — cite `path:line` for factual claims, read back
every write, treat the bead's description as claims to check against the code, and stop rather
than implement around a contradicted premise. `/clear` first if unrelated context is loaded.

**The installed kit is not tracked (bw-ktzf).** `kit/` is the one tracked source. `.claude/kit/` (hooks, scripts,
POLICY.md, the copied `config.json`) is an install, gitignored and written per machine, like on a customer's computer:
after a fresh clone, and after any change to `kit/`, run `node scripts/kit/install.js .` in the **main checkout** (not a
bead worktree; `--check` reports drift). The hooks in `.claude/settings.json` run it through the resolver the installer
puts at `<git-common-dir>/beadweaver/run.js`, which uses that main-checkout install (or main's committed `.claude/kit`
in a repo that commits one), so no branch or bead worktree decides which guards run. This repo's own kit config is the
tracked [.claude/kit-config.json](.claude/kit-config.json); the install copies it to `.claude/kit/config.json`. Edit the
config there and the kit under `kit/`, never the install. The `node .claude/kit/...` commands below run from that
install; policy is [kit/POLICY.md](kit/POLICY.md).

Bead ownership is enforced by the in-repo kit's project hooks (installed to `.claude/kit/`; source `kit/`): claim with
`node .claude/kit/hooks/bd-claim.js <id>`; work only in the worktree it reports; release
interrupted work with `node .claude/kit/hooks/bd-session-release.js <id> --done=... --remaining=...
--verification=... --blocker=...`; abandon a bead whose premise is contradicted before any work
with `node .claude/kit/hooks/bd-abandon.js <id> --reason="..."`. A bead may close only after its
branch is merged into `main` and its worktree is clean (`bd-close-guard.js` denies otherwise).

Put verification evidence in the close reason — commands run and their counts, not "tests pass".
A central decision (binds future work, has a reason not recoverable from the code or spec, and a
capable agent could plausibly undo it without that reason) goes in the decision log, per
[kit/DECISIONS.md](kit/DECISIONS.md)'s test, Kinds and entry format — load only
what the bead touches with `node .claude/kit/scripts/decision-context.js <files>`. Local
rationale and findings expensive to rediscover go in the spec page's own "Why" instead; update
the spec page in `docs/design/` in the same bead as the code it describes.

## Bead ids

Ids are `bw-` + 4 lowercase letters from a–z minus `o`, `l`, `i` (no digits), e.g. `bw-kdnq`;
children are the parent id + `.` + an integer (`bw-kdnq.1`), which bd assigns itself for
`bd create --parent`. Create a bead with
`bd create --id "$(node .claude/kit/hooks/bd-id.js)" ...` (source: `kit/hooks/bd-id.js`); the kit's guard
(`kit/hooks/bd-create-guard.js`, active where `.claude/kit-config.json` sets `"idFormat": "bw"`) denies
`bd create` without a conformant `--id`, and without a non-empty `--acceptance "<criteria>"` (every bead is born with acceptance criteria, bw-jqjb), and also `bd q`, `bd create --file/--graph` and `bd mol pour`, which mint ids without
accepting `--id`. Older ids (`bw-7z1`, `bw-1vx`) are grandfathered.

## Epics

Only built-in Beads types are used — **there is no outcome type or outcome layer** above epics
([decision](docs/decisions/archive/process.md#no-outcome-layer-2026-10-01-bw-c5g)).

- **Plan an epic with `/plan-epic`** (in-repo kit command): children with explicit `blocks` edges and a
  per-bead file footprint, so overlap is caught at planning time rather than at merge time.
- **The last child of every epic produces a user-point-of-view demo** of the user-visible
  change — screenshots, a short recording or a walkthrough of what a user can now do in VS Code
  that they could not before. A test is not a demo. Exempt: epics with no user-visible change.
- **Agents close beads freely. An epic closes only on an explicit user yes.** Before asking,
  show the evidence: each child with its close reason, and the demo. Silence is not a yes; a
  go-ahead given for other work is not a yes for this.

The ready query for picking work excludes containers:
`bd ready --exclude-type=epic`.

## Build & Test

```bash
npm install
npm run compile   # typecheck (tsc --noEmit) + esbuild bundle -> dist/extension.js
npm test          # compile, then the unit tests under plain node (seconds, no VS Code window)
npm run test:integration-host  # the tests that need vscode, in a downloaded VS Code
npm run test:coverage  # every suite, under c8; text summary + coverage/ (html, lcov)
```

`npm run test:integration-host`, `test:all` and `test:coverage` download VS Code into the main checkout's `.vscode-test/` on first run (~340 MB);
bead worktrees share that copy ([docs/testing.md](docs/testing.md), bw-yjqx). It clears
`ELECTRON_RUN_AS_NODE` itself ([src/test/runTest.ts](src/test/runTest.ts)), which VS Code-hosted
terminals set and which otherwise makes the downloaded binary reject its own flags. F5 uses
[.vscode/launch.json](.vscode/launch.json); CI runs `test:coverage` and uploads `coverage/` as a
build artifact ([.github/workflows/ci.yml](.github/workflows/ci.yml)) — see
[docs/decisions/archive/process.md](docs/decisions/archive/process.md#coverage-via-c8-no-enforced-threshold-yet-2026-10-06-bw-cwxg)
for why c8 and why no enforced threshold yet.

## Architecture Overview

Beadweaver lets engineers and PMs delegate work to AI agents without supervising the machinery
([docs/design/product.md](docs/design/product.md): purpose, journey, audience). Built as a VS
Code cockpit (TypeScript) plus a Gas City pack (in this repo, `pack/`), over a *lite* engine
(beads only, the extension launches `/bead` sessions), a *Gas City* engine (WSL 2) and a
secondary *Gas Town* target, sharing one set of bead conventions
([docs/design/conventions.md](docs/design/conventions.md)). Views talk only to a backend
interface; the `bd` CLI adapter (`bd ... --json`) is built and read-only. First release: Lite
v0 on Windows. See [docs/design/architecture.md](docs/design/architecture.md).

## UI review

Claude Desktop can look at a Beadweaver screen on a seeded state and theme through a local MCP
server ([docs/design/ui-review.md](docs/design/ui-review.md), bw-hfum). Install: `npm run compile`,
`npm run compile:tests`, `npm run ui-review:install` (merges `beadweaver-ui-review` into
`%APPDATA%\Claude\claude_desktop_config.json` with a backup; `-- --uninstall` removes it), then
restart Claude Desktop. Tools: `list_screens`, `list_fixtures`, `show(screen, fixture, theme)`,
`act`, `console`, `reset`. To add a screen, add an entry to `SCREENS` in
`scripts/ui-review/mcp-server.js` (command, view type, target, spec page, default fixture) and
fixtures in `scripts/ui-review/fixtures/`; the spec page lists every step. Verify with
`node --test scripts/ui-review/mcp-server.test.js`, `node --test scripts/ui-review/install.test.js`
and `npm run ui-review:mcp-smoke`. The window never touches a real repo, `~/.claude` or the live
bead store.

## Conventions & Patterns

_Add your project-specific conventions here_
