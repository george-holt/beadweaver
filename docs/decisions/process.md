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

## Manual test workspace: bw-demo replaces jastudy (2026-10-04, bw-dphy)

Manual testing and the `bw-rfyv` dispatch demo had been pointed at `jastudy`, an unrelated,
pre-existing personal project, just because it was a convenient real folder with real beads.
Borrowed history and purpose, and a dependency beadweaver's own repo shouldn't have.

Replaced with **`bw-demo`**: a sibling directory (`~\source\bw-demo`, not nested in
this repo's git tree), its own git repo, its own `bd` database (prefix `demo`), seeded with a
trivial CLI (`greet.py`) and beads spanning open/in_progress/blocked/closed, an epic with two
children, and a footprint overlap (`bw-dedd.3`, `bw-kaut`, `bw-tzpc` all declare
`["greet.py"]`). Full inventory and open-instructions: [testing.md](../testing.md).

Mechanical finding worth recording: this repo's global Beads hooks (`~/.claude/hooks/`) assume
one claimed Bead works inside one pre-existing project with a matching id prefix. Standing up a
*brand-new* sibling project from inside a claimed Bead's session hit two separate conflicts —

- `bd init` refuses whenever its process cwd has any `.beads` ancestor, which is always true
  under worktree confinement (every bead worktree lives at `<repo>/.beads/worktrees/<id>`), and
  `bd`'s own `-C`/`--directory` flag doesn't dodge this (it checks real cwd before applying
  `-C`). Fix used: release the Bead (confinement only applies while a Bead is claimed — the
  mechanism, not a workaround), run `bd init` unconfined, reclaim.
- `bd-create-guard.js` (global) derives "is this a `bw-` workspace" from the PreToolUse hook's
  own `input.cwd`, which stays pinned to the session's primary repo regardless of an in-command
  `cd` — so every `bd create` against the new project was judged as if it were beadweaver's own
  `bw-` workspace, demanding a `bw-xxxx` id. Fix used: generate ids with the pointed-to
  `bd-id.js` generator and pass `bd create --force` (`bd`'s own mismatched-prefix guard, distinct
  from the Claude Code hooks) to accept them — so `bw-demo`'s seed beads carry cosmetically
  `bw-`-shaped ids despite the project's real `demo` prefix. Harmless for disposable seed data;
  worth fixing properly (the hook reading real `-C`/actual-execution cwd, not a stale
  `input.cwd`) if a second bead ever needs to bootstrap a fresh sibling repo.
- Also hit: `bd init`'s own `git add .` silently committed the already-created-by-confinement
  nested bead worktree (`.beads/worktrees/bw-dphy`) into `bw-demo`'s main branch as a gitlink —
  fixed with `git rm --cached` and a follow-up commit. Worktrees are deliberately never
  gitignored ([multi-repo section](../../CLAUDE.md), via `~/.claude/CLAUDE.md`) so they stay
  untracked-but-visible, not tracked.

## F5 opens bw-demo, not beadweaver itself (2026-10-04, bw-jstz)

We're not self-hosting beadweaver on itself yet, so the user asked for F5 to launch the
Extension Development Host already open on [testing.md](../testing.md)'s `bw-demo`, not on
beadweaver's own folder — no manual File → Open Folder step.

[.vscode/launch.json](../../.vscode/launch.json)'s `Run Extension` config now passes `bw-demo`'s
absolute path (`~\source\bw-demo`) as a second launch argument, alongside the
existing `--extensionDevelopmentPath=${workspaceFolder}` (still beadweaver — that's the extension
under test, unaffected by which folder the host window opens on). Hardcoded, not
`${workspaceFolder}/../bw-demo` or similar: VS Code resolves launch-config variables against the
*host* window's workspace at the time it's substituted, and this absolute path is simpler and
no less portable than the single-developer assumption the rest of this profile already makes
([Autonomous-local](#git-profile-autonomous-local-2026-10-01-bw-c5g)). Revisit when either
beadweaver starts self-hosting or a second developer's machine needs a different path.

## Draft gate: the planning variant is `/plan-epic-draft`, not a same-named override (2026-10-04, bw-mxyh)

The draft-labelling `/plan-epic` variant lives at
[.claude/commands/bw-plan-epic-draft.md](../../.claude/commands/bw-plan-epic-draft.md) under its own
name. *(Corrected by bw-gmak, 2026-10-05: this entry first said precedence for commands was
undocumented and untested, quoting a docs lookup that was never verified — "Enterprise over personal,
and personal over project" for skills, and a description of command files as "an older artifact form
with the same behavior". Those quotes are withdrawn as unconfirmed. Observed instead, in Claude Code
2.1.195: a project command loses to a same-named user command, so a project `plan-epic.md` would have
lost to the global one and silently planned non-draft beads — the entry's conclusion stands, now on
evidence: [command-names.md](../design/command-names.md). The name is now `/bw-plan-epic-draft`.)*

The gate itself: the variant creates the epic and every child with `--labels draft`; the Drafts view
([src/views/draftsPanel.ts](../../src/views/draftsPanel.ts)) lists open beads carrying `draft` and
**Approve** removes that label (`removeLabel`, then `show` to confirm it is gone — rejects with
`bad-output` otherwise). The dispatcher already skips `draft` beads
([eligibility.ts](../../src/dispatch/eligibility.ts)).

## Manual claims carry `dispatch-human`; the merge gate keys on the sling record (2026-10-05, bw-zywh.4)

The global `bd-claim.js` now adds `dispatch-human` on a claim and `bd-session-release.js` removes it
(config key `dispatch.human_label`, default on; contract in
[conventions.md](../design/conventions.md#dispatch-human-on-manual-claims-bw-zywh4)). This changes the
earlier stance that the global hooks "are not changed for Beadweaver": the dispatcher must see a
human's in-progress claims, and the claim script is the only place every claim passes through. The
change is generic (other projects get the label too, one `bd config set` turns it off).

The merge gate (`scripts/dispatch/merge-gate.js`) could no longer treat any `dispatch-*` label as
"dispatched", or `/bead` could not close its own bead. It now gates a bead with a `dispatch_sling`
record (bw-zywh.3) or any `dispatch-*` label other than `dispatch-human`. The sling record, not the
label, is what survives a takeover: the takeover swaps the label to `dispatch-human`, so a label-only
rule would let a taken-over bead skip verify. Limit: a bead dispatched before bw-zywh.3 has no sling
record, so a takeover of such a bead is no longer gated.

## Command names are `bw`-prefixed and checked before launch (2026-10-05, bw-gmak)

Context: Claude Code resolves a slash command by bare name. A same-name test (Claude Code 2.1.195,
table in [command-names.md](../design/command-names.md)) showed a project command is the weakest
definition: user commands, user skills and project skills all beat it, and a plugin's bare name beat
it in some runs and not others with identical setup. So `/dispatch` and `/plan-epic-draft` could be
replaced silently by anything a user had under that name — for the draft gate, silently dropping the gate.

Decision: (1) rename the shipped commands to `/bw-dispatch` and `/bw-plan-epic-draft` (constants in
conventions.ts); no name can be made unshadowable, so the prefix lowers the odds and (2) a filesystem
check (`findCommandProblems`) refuses a launch whose command is missing or has a competitor at user
level, project skill level or in a registered plugin, and warns once at activation for both commands.
Rejected: namespacing through a plugin (adds an install step and plugin bare-name precedence was
nondeterministic); an interactive-mode probe (cannot be done non-interactively, so no detection that
runs the command). Residual risk and untested cases are listed in command-names.md. The global
`/bead` command's "a project .claude/commands/bead.md overrides this one" is contradicted for commands
(user level won 8/8) and lives outside this repo; flagged to the user, not edited.

## bw-demo is reset by script, destructively, to a tagged baseline (2026-10-05, bw-fqzx)

The seeded beads `testing.md` described had vanished from `bw-demo` (other sessions' work
replaced them), so the demo could not be reproduced. `scripts/seed-bw-demo.js` is now the single
way to restore it: it deletes *all* beads, removes bead branches/worktrees and hard-resets `main`
to the `seed-baseline` tag, then recreates four beads with fixed ids (`demo-shout`, `demo-bye`,
`demo-lang`, `demo-readme`). Rejected: resetting beads only — a worked-and-merged `demo-shout`
would leave `--shout` already in `greet.py`, so the next demo would have nothing to do. Guarded by
a refusal on any workspace whose bd prefix is not `demo`; local only. Two mechanics worth knowing:
bd is a `.cmd` shim on Windows that cannot be spawned shell-free, and a shell mangles quoted
titles/acceptance text, so the script runs the real `bd.exe` the shim wraps; and `bd init` commits
`.beads/`, so the baseline tag must come *after* init or a reset removes the bd config.

## bw-demo gets a second, structural seed: `--scenario complex` (2026-10-06, bw-hywc)

The four-bead seed cannot show ordering, epics or cross-epic dependencies. `--scenario complex`
loads ~70 fixture beads (24-step ordered chain, cross-epic child edges, epic-to-epic edges incl. a
diamond and a fan-in, mixed states/labels), shaped after the machineTranslate beads in `jastudy`
(there: chains up to 11, 189 cross-epic vs 222 within-epic blocks edges). Findings that shaped it:
bd refuses task↔epic `blocks` but allows epic↔epic; `bd create` cannot combine `--id` with
`--parent`; and `bd ready` treats the children of a blocked epic as blocked, so the whole release
ladder is out of `bd ready` while its epic is blocked — kept deliberately, since the cockpit's
readiness view has to cope with it. Loaded with one `bd import` of JSONL: per-bead `bd` calls took
~145s, the import ~6s. The basic scenario remains the default and the one to dispatch.

## Complex seed extended: all dependency types, slingable work, planning work (2026-10-06, bw-twve)

bw-hywc's graph was inert and used four edge types. Added: every bd dependency type (bd's import
accepts `conditional-blocks`, `waits-for`, `duplicates` and `parent` beyond the ten `bd dep add -t`
lists; only `blocks` and `conditional-blocks` hold a bead out of `bd ready`); nesting; an unblocked
`demo-play` epic of real one-module-plus-test beads (distinct files, so concurrent slings never
conflict, plus a four-bead chain); and planning-ready work (an epic of drafts, childless epics, a
`decision` bead, `needs-design`/`needs-decision` beads). Constraint found: a (bead, depends-on)
pair carries one edge type only, so a second link between the same two beads must be avoided.
Known wart: ready fixture beads with acceptance criteria are also eligible to the queue; only the
`play*` beads have anything real to do.

## Coverage via c8, no enforced threshold yet (2026-10-06, bw-cwxg)

Before this bead, the Mocha suite (`npm test`, [src/test/runTest.ts](../../src/test/runTest.ts))
ran with no coverage instrumentation: no nyc/istanbul/c8, no coverage scripts or devDependencies
in `package.json`, no CI coverage step.

Chose **c8** over `nyc`/`istanbul`: c8 reads V8's built-in coverage via `NODE_V8_COVERAGE` rather
than instrumenting source at require-time, so it needs no Babel/ts-node hookup and works
unmodified against the suite's existing `tsc`-compiled `out/*.js` plus source maps
([tsconfig.json:9](../../tsconfig.json#L9) already has `sourceMap: true`). `nyc` requires an
instrumentation hook that would have to run inside the Electron extension host, not just the
parent `node ./out/test/runTest.js` process.

Added `npm run test:coverage` (`c8 node ./out/test/runTest.js`, preceded by `pretest`'s compile
step explicitly, since `pretest` only auto-runs before the literal `test` script) and a
`.c8rc.json` excluding `out/test/**`, `**/*.test.js`, `webview/**`, `esbuild.js`, `scripts/**`.
Confirmed coverage is actually collected inside the downloaded VS Code test host, not just the
launcher process: `NODE_V8_COVERAGE` propagates through `@vscode/test-electron`'s child-process
spawn to the Electron extension host, which is itself a Node context, so c8 reports per-file
coverage for `src/**` even though the instrumented code runs in a spawned subprocess, not the
`node` process c8 wraps directly.

CI ([.github/workflows/ci.yml](../../.github/workflows/ci.yml)) now runs `npm run test:coverage`
in place of `npm test` and uploads `coverage/` as a build artifact on every run (`if: always()`),
giving visibility without gating. **No enforced minimum-coverage threshold**: the bead's "ideally
a CI step/threshold" was read as optional, and there is no evidence yet (a regression that
slipped through, a flaky-coverage incident) that a hard gate is worth the false-positive risk of
blocking merges on it. Revisit if coverage visibly regresses without anyone noticing from the
artifact alone.

## Dispatcher merge mode gains `ask`: confirm, but the agent types the commands (2026-10-06, bw-xbqu)

The user, mid-session, finished a `/bw-dispatch` run on bw-1wr.2 under merge mode `human`
(default): the dispatched session correctly refused to merge, and asked the human to run
`bd-merge.js`/`bd close`/`git push` themselves. The user's reaction: tired of copy-pasting those
commands, and asked for a policy where the agent still needs explicit permission, but the human
doesn't have to make the change manually.

Options considered: (a) switch the default to `auto` — rejected, it removes the per-bead
checkpoint the user still wants, not just the typing; (b) have the dispatched session itself ask
and then merge in the same run — rejected after checking `src/dispatch/verifyWorkspace.ts`'s
trigger: verify only runs when the dispatcher sees that session's terminal end
([Verify](../design/conventions.md#verify), "Trigger"), so a still-running session can never see
`verify.passed` turn true for its own bead — asking mid-session and then trying to merge would
just hit `merge-gate.js`'s deny every time, a real example of this found live when the user asked
a long-running `/bw-dispatch` session to merge its own bead directly and it had to decline.

Chose (c): a third mode, `ask`
([docs/design/conventions.md#merge-mode](../design/conventions.md#merge-mode)). The dispatched
session's contract is untouched — still `human`-shaped, never merges/closes/pushes itself. What
changes is the human side of the handoff: a new project-local command,
`/merge-bead <id>` (`.claude/commands/merge-bead.md`), lets any *attended* session (one the human
is actually talking to, after the dispatched one has exited and verify has run) restate the
handoff and verify result, ask for an explicit yes, and run the three commands itself on yes.
`merge-gate.js`'s `verify.passed` gate is untouched — `ask` changes who types the commands, not
what is allowed to run. The pre-existing "verify only fires on session end" limitation is called
out directly in both the command and the convention, so it reads as a known constraint rather
than a failure of the new mode.

No code changes: `merge-gate.js`, `bd-merge.js` and the global claim/stop hooks are reused as-is.
Revisit if a human regularly wants to merge a bead whose dispatched session is still open (that
would need exposing `verifyBead` as something callable outside the extension process, not just a
new merge mode).
