# Agent Instructions

This project uses **bd** (beads) for issue tracking. Run `bd prime` for full workflow context.

> **Architecture in one line:** Issues live in a local Dolt database
> (`.beads/dolt/`); cross-machine sync uses `bd dolt push/pull` (a
> git-compatible protocol), stored under `refs/dolt/data` on your git
> remote — separate from `refs/heads/*` where your code lives.
> `.beads/issues.jsonl` is a passive export, not the wire protocol.
>
> See [SYNC_CONCEPTS.md](https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md)
> for the one-screen overview and anti-patterns (don't treat JSONL as the
> source of truth; don't `bd import` during normal operation; don't
> reach for third-party Dolt hosting before trying the default).

## Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work atomically
bd close <id>         # Complete work
bd dolt push          # Push beads data to remote
```

## Non-Interactive Shell Commands

**ALWAYS use non-interactive flags** with file operations to avoid hanging on confirmation prompts.

Shell commands like `cp`, `mv`, and `rm` may be aliased to include `-i` (interactive) mode on some systems, causing the agent to hang indefinitely waiting for y/n input.

**Use these forms instead:**
```bash
# Force overwrite without prompting
cp -f source dest           # NOT: cp source dest
mv -f source dest           # NOT: mv source dest
rm -f file                  # NOT: rm file

# For recursive operations
rm -rf directory            # NOT: rm -r directory
cp -rf source dest          # NOT: cp -r source dest
```

**Other commands that may prompt:**
- `scp` - use `-o BatchMode=yes` for non-interactive
- `ssh` - use `-o BatchMode=yes` to fail instead of prompting
- `apt-get` - use `-y` flag
- `brew` - use `HOMEBREW_NO_AUTO_UPDATE=1` env var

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

**Active profile: Autonomous-local, with the merge queue as the only path onto `main`.**
The git profile, the forbidden actions, session completion, the bead workflow and the epic rules
for this repo are defined once, in [CLAUDE.md](CLAUDE.md), and apply to every agent, not only
Claude. Read it before working here. In short: agents commit on their own bead branch and end at
Ready to merge (`node scripts/dispatch/handoff.js`, or Submit/`bd-submit.js` for a manual `/bead`
session); they do not merge into `main` or push `main` (the merge queue does, enforced by default
via `BW_QUEUE_ONLY` in `.claude/settings.json`); never force-push or rewrite pushed history;
never change repo visibility or publish the extension unless the user explicitly asks; no outcome
bead type.

Also read first: [docs/design/](docs/design/index.md) (spec),
[docs/decisions.md](docs/decisions.md) (rationale) and
[docs/verification.md](docs/verification.md) (evidence rules).
<!-- END BEADS INTEGRATION -->

<!-- BEGIN BEADS CODEX SETUP: generated by bd setup codex -->
## Beads Issue Tracker

Use Beads (`bd`) for durable task tracking in repositories that include it. Use the `beads` skill at `.agents/skills/beads/SKILL.md` (project install) or `~/.agents/skills/beads/SKILL.md` (global install) for Beads workflow guidance, then use the `bd` CLI for issue operations.

### Quick Reference

```bash
bd ready                # Find available work
bd show <id>            # View issue details
bd update <id> --claim  # Claim work
bd close <id>           # Complete work
bd prime                # Refresh Beads context
```

### Rules

- Use `bd` for all task tracking; do not create markdown TODO lists.
- Run `bd prime` when Beads context is missing or stale. Codex 0.129.0+ can load Beads context automatically through native hooks; use `/hooks` to inspect or toggle them.
- Keep persistent project memory in Beads via `bd remember`; do not create ad hoc memory files.

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.
<!-- END BEADS CODEX SETUP -->
