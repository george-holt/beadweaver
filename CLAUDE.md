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

**Active profile: Autonomous-local** (adopted 2026-10-01, bw-c5g, replacing the
Conservative default `bd init` wrote here — see
[docs/decisions/archive/process.md](docs/decisions/archive/process.md#git-profile-autonomous-local-2026-10-01-bw-c5g)).
Agents commit, merge a finished bead branch into `main`, and push `main` as a normal part of
closing out their own work, without stopping to ask first.

**Forbidden regardless of profile, no exception, ever:**
- force-pushing (`git push --force`, `--force-with-lease`) to any branch
- rewriting history already pushed to `main`
- deleting a remote branch ref without first confirming, per branch, that its tip commit is
  reachable from `main` (`git merge-base --is-ancestor <branch> main`). For a squash-merged
  branch the tip is never reachable: delete only after the bead's recorded merge commit
  (`merged_commit` metadata) is confirmed on `main` (`git merge-base --is-ancestor <merged_commit> main`)
- changing the GitHub repo's visibility, or publishing the extension anywhere (VS Code
  Marketplace, Open VSX, a GitHub release), unless the user explicitly asks in the current
  conversation — the repo stays private
- any git write action the current user message has withheld ("don't push yet," "hold off") —
  a live instruction in this conversation always overrides this default, for this session only

### Merging a bead branch

```bash
node .claude/kit/hooks/bd-merge.js <bead-id>
```

Run it with cwd where `bd` queries work (this repo or the bead's worktree). It rebases the
bead's branch onto `main`, then fast-forwards `main` (`--ff-only`, failing loudly if the branch
has diverged rather than manufacturing a merge commit), and reports which conflict to resolve if
the rebase fails. Don't run the rebase/merge as raw git commands: the claim guard denies commands
in the main checkout while a bead is claimed. Retiring the bead's branch and worktree afterwards
is automatic — the next `bd-claim.js` run sweeps closed, merged, clean bead workspaces.

### Pushing

Push `main` after it advances (a bead merge, a decisions entry), the same as any other commit —
don't batch pushes to the end of a session. Bead branches are local, ephemeral workspaces and are
not pushed. If a push is rejected as non-fast-forward because another session pushed first:
`git fetch origin main`, re-run the merge procedure against the current `main`, push again. Never
force-push to resolve it.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync under the active profile**:
   ```bash
   # Autonomous-local (default): merge (rebase, then --ff-only) and push main.
   node .claude/kit/hooks/bd-merge.js <bead-id>
   git push
   git status

   # Unless the current user message has withheld commit/push for this session --
   # then report status and proposed commands instead, and wait.
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- If a required sync or push is blocked, stop and report the exact command and error.
- Force-push, history rewriting, visibility changes and publishing stay forbidden regardless of profile (see above).
<!-- END BEADS INTEGRATION -->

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

## Working a bead

Start a bead with `/bead <id>` (a command from the in-repo kit, `.claude/commands/bead.md`) rather than by hand:
it claims the bead, shows it, and restates the standing requirements from
[docs/verification.md](docs/verification.md) — cite `path:line` for factual claims, read back
every write, treat the bead's description as claims to check against the code, and stop rather
than implement around a contradicted premise. `/clear` first if unrelated context is loaded.

Bead ownership is enforced by the in-repo kit's project hooks (`.claude/kit/`, policy in [.claude/kit/POLICY.md](.claude/kit/POLICY.md); source `kit/`): claim with
`node .claude/kit/hooks/bd-claim.js <id>`; work only in the worktree it reports; release
interrupted work with `node .claude/kit/hooks/bd-session-release.js <id> --done=... --remaining=...
--verification=... --blocker=...`; abandon a bead whose premise is contradicted before any work
with `node .claude/kit/hooks/bd-abandon.js <id> --reason="..."`. A bead may close only after its
branch is merged into `main` and its worktree is clean (`bd-close-guard.js` denies otherwise).

Put verification evidence in the close reason — commands run and their counts, not "tests pass".
A central decision (binds future work, has a reason not recoverable from the code or spec, and a
capable agent could plausibly undo it without that reason) goes in the decision log, per
[.claude/kit/DECISIONS.md](.claude/kit/DECISIONS.md)'s test, Kinds and entry format — load only
what the bead touches with `node .claude/kit/scripts/decision-context.js <files>`. Local
rationale and findings expensive to rediscover go in the spec page's own "Why" instead; update
the spec page in `docs/design/` in the same bead as the code it describes.

## Bead ids

Ids are `bw-` + 4 lowercase letters from a–z minus `o`, `l`, `i` (no digits), e.g. `bw-kdnq`;
children are the parent id + `.` + an integer (`bw-kdnq.1`), which bd assigns itself for
`bd create --parent`. Create a bead with
`bd create --id "$(node .claude/kit/hooks/bd-id.js)" ...` (source: `kit/hooks/bd-id.js`); the kit's guard
(`kit/hooks/bd-create-guard.js`, active where `.claude/kit/config.json` sets `"idFormat": "bw"`) denies
`bd create` without a conformant `--id`, and also `bd q`, `bd create --file/--graph` and `bd mol pour`, which mint ids without
accepting `--id`. Older ids (`bw-7z1`, `bw-1vx`) are grandfathered.

## Epics

Only built-in Beads types are used — **there is no outcome type or outcome layer** above epics
([decision](docs/decisions/archive/process.md#no-outcome-layer-2026-10-01-bw-c5g)).

- **Plan an epic with `/plan-epic`** (in-repo kit command): children with explicit `blocks` edges and a
  per-bead file footprint, so overlap is caught at planning time rather than at merge time.
- **The last child of every epic produces a user-point-of-view demo** of the user-visible
  change — screenshots, a short recording or a walkthrough of what a user can now do in VS Code
  that they could not before. A test is not a demo. Exempt: epics with no user-visible change.
- **Agents close beads freely. An epic closes only on an explicit human yes.** Before asking,
  show the evidence: each child with its close reason, and the demo. Silence is not a yes; a
  go-ahead given for other work is not a yes for this.

The ready query for picking work excludes containers:
`bd ready --exclude-type=epic,decision`.

## Build & Test

```bash
npm install
npm run compile   # typecheck (tsc --noEmit) + esbuild bundle -> dist/extension.js
npm test          # compile, then run the extension-host suite in a downloaded VS Code
npm run test:coverage  # same suite, under c8; text summary + coverage/ (html, lcov)
```

`npm test` downloads VS Code into `.vscode-test/` on first run (~340 MB). It clears
`ELECTRON_RUN_AS_NODE` itself ([src/test/runTest.ts](src/test/runTest.ts)), which VS Code-hosted
terminals set and which otherwise makes the downloaded binary reject its own flags. F5 uses
[.vscode/launch.json](.vscode/launch.json); CI runs `test:coverage` and uploads `coverage/` as a
build artifact ([.github/workflows/ci.yml](.github/workflows/ci.yml)) — see
[docs/decisions/archive/process.md](docs/decisions/archive/process.md#coverage-via-c8-no-enforced-threshold-yet-2026-10-06-bw-cwxg)
for why c8 and why no enforced threshold yet.

## Architecture Overview

A dispatcher for running beads concurrently with AI agents: a VS Code cockpit (TypeScript) plus
a Gas City pack (in this repo, `pack/`), over a *lite* backend (beads only, the extension
launches `/bead` sessions), a *Gas City* backend (WSL 2) and a turn-key *Gas Town* backend,
sharing one set of bead conventions
([docs/design/conventions.md](docs/design/conventions.md)). Views talk only to a backend
interface; the `bd` CLI adapter (`bd ... --json`) is built and read-only. First release: Lite
v0 on Windows. See [docs/design/architecture.md](docs/design/architecture.md).

## Conventions & Patterns

_Add your project-specific conventions here_
