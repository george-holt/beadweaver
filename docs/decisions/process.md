# Decisions — process, tooling and workflow

Dated entries about how work on Beadweaver is done. Newest at the bottom.
Index: [index.md](index.md). Standing summary:
[../decisions.md](../decisions.md).

## Process docs adopted from an earlier project (2026-10-01, bw-c5g)

The user asked to bring over the general-purpose parts of the process used in
their earlier `jastudy` project (bead prefix `machineTranslate`), and
explicitly **not** its Japanese-translation-specific parts, its
project-specific incident history, or its outcomes layer.

Brought over, adapted:

- [docs/verification.md](../verification.md) — claim kinds, the citation
  requirement, independent-pass trigger classes, drift checks. Dropped: the
  ground-truth trigger class routed through a Japanese-review agent;
  project-specific examples, replaced with extension-shaped ones.
- A **sharded decisions log** — [docs/decisions.md](../decisions.md) as a
  short standing reference, dated entries in `docs/decisions/<area>.md`,
  listed in [index.md](index.md). jastudy started with one file and had to
  split it once it became the most-changed file in the repo, with every
  bead's append colliding at end-of-file; starting sharded avoids that.
- A **design-spec wiki** — [docs/design/](../design/index.md), one page per
  topic instead of one large file, for the same reason.
- CLAUDE.md rules: the git profile, merge/close mechanics, epic rules (below).

Process tooling that is not project-specific (`/bead`, `/ready-beads`,
`/plan-epic`, the `independent-check` agent) goes in the global `~/.claude`
instead, tracked as `bw-fvh`.

## Git profile: Autonomous-local (2026-10-01, bw-c5g)

The user chose Autonomous-local over the conservative default that `bd init`
wrote into CLAUDE.md. Agents commit, merge a finished bead branch into `main`
(`node ~/.claude/hooks/bd-merge.js <bead-id>`: rebase, then `--ff-only`), and
push `main` as a normal part of closing their own work, without asking first.

Why: single-developer repo; in jastudy, "don't commit or push without being
asked" produced the risk it was meant to prevent — finished work sitting
unmerged and unpushed.

Still forbidden, always: force-push to any branch; rewriting pushed history;
deleting a remote branch without first checking its tip is reachable from
`main`; any git write the current user message has withheld. Bead branches
are local and not pushed.

## Repo stays private; nothing is published without an explicit ask (2026-10-01, bw-c5g)

The user first chose "public, MIT" and then reversed it the same day: **the
GitHub repo `george-holt/beadweaver` stays private, and the extension is not
published — VS Code Marketplace, Open VSX or anywhere else — until the user
explicitly asks.** The publishing pipeline (`bw-0mc`) is deferred.
Building a `.vsix` locally for testing is fine. The intended license for an
eventual release remains MIT.

Changing repo visibility or publishing is a trust-base change
([verification.md §3](../verification.md#3-when-an-independent-pass-is-required),
class 3) and needs the user's explicit yes in the current conversation.

## No outcome layer (2026-10-01, bw-c5g)

jastudy added a custom `outcome` bead type above epics. The user said not to
use outcomes here. Only built-in Beads types are used; epics are the top
level. Rules jastudy tied to outcomes (outcome approval labels, `tracks`
edges, the validation WIP cap measured against outcomes) are not adopted.

## Epics end in a demo and close on a human yes (2026-10-01, bw-c5g)

Both adopted from jastudy at the user's choice:

- **The last child of every epic produces a user-point-of-view demo** of the
  user-visible change — screenshots, a short recording or a walkthrough of
  what a user can now do in VS Code that they could not before. A test is not
  a demo. Exempt: epics with no user-visible change (pure tooling) and
  research-only work.
- **Agents close beads freely; an epic closes only on an explicit human
  yes.** Before asking, the agent shows the evidence: each child and its
  close reason, and the demo. Silence is not a yes, and a go-ahead given for
  other work is not a yes for this.

Planning an epic uses `/plan-epic` (global, `bw-fvh`) once it exists:
children with explicit `blocks` edges and a per-bead file footprint.

## Process commands live globally in `~/.claude` (2026-10-01, bw-fvh)

`/bead`, `/ready-beads`, `/plan-epic` and the `independent-check` agent are
global: `~/.claude/commands/`, `~/.claude/agents/`, and
`~/.claude/scripts/ready-beads.js`, versioned in the `~/.claude` git repo
(whose default-deny `.gitignore` now un-ignores those three directories).
Beadweaver has no project-level copies. A project that needs different
behaviour defines its own `.claude/commands/<name>.md`, which overrides the
global one — jastudy keeps its own `/bead` that way.

Ported from jastudy with its Japanese-review routing, its incident-bead
references and its outcome layer removed. Changed in the port:

- `/bead` picks from `bd ready --exclude-type=epic,decision` and defers to
  the project's `docs/verification.md` when one exists. A bead abandoned on a
  contradicted premise before any work uses `bd-abandon.js`.
- `/plan-epic` has no outcome gate. It keeps the footprint and conflict-set
  check, the "same file is not a `blocks` edge" rule, the duplicate warning
  and the demo-artifact last child. It compares footprints against open
  epics directly, because there is no generated contention file here.
- `/ready-beads` drops jastudy's overlap script. Parallel-batch overlap is a
  footprint comparison the agent does itself.

## Extension scaffold: esbuild bundle, mocha in the extension host (2026-10-02, bw-1vx.1)

The skeleton is TypeScript compiled by `tsc` (typecheck, and test output to `out/`) with
`esbuild` producing the shipped bundle `dist/extension.js` (`vscode` external). Tests are mocha
(tdd UI) run inside a real VS Code via `@vscode/test-electron`; the runner is hand-rolled
(`src/test/suite/index.ts`) with no glob dependency. Activation is `onStartupFinished`. The
manifest's `publisher` is a placeholder (`george-holt`) — nothing is published (see the
private-repo decision above). `vscode` engine floor is `^1.90.0`, chosen without evidence of a
real constraint; raise or lower it when a feature demands.

Gotcha recorded so it is not rediscovered: `ELECTRON_RUN_AS_NODE=1` in the environment (set by
VS Code and Claude Code terminals) makes the test host fail with "bad option: --no-sandbox"; the
runner deletes it.

## /bead starts through one tested script, bd-start.js (2026-10-02, bw-yty)

`/bead` (global, `~/.claude/commands/bead.md`) is the most-run command in the process, and its
three shell one-liners (resolve id, claim, show) had nested quoting and no tests. They are now
`~/.claude/hooks/bd-start.js [id]`, with tests in `~/.claude/hooks/test/test-bd-start.js`;
bead.md is a single `!` call plus a fallback line (run the script by hand if the prompt shows
the call unexecuted). It always exits 0 and reports in text, because a non-zero inline command
aborts a slash command and hides the reason.

Finding: `bd-claim.js` does not refuse epics or decisions (it refuses only `outcome`); the
"epic is a container, ask the human" rule lived only as prose in bead.md. `bd-start.js` now
enforces it for ids passed through `/bead`. A direct `bd-claim.js <epic-id>` still succeeds.

Not a defect found: in the VS Code panel Claude runs the listed commands itself, with the
argument substituted for `$1`; that is expected, not a failure of the old command.
