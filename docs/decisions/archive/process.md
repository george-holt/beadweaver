# Decisions — process, tooling and workflow

*(Archive, 2026-10-12: history, not required reading. Every entry below was classified under
bw-tvqe.6's criteria and folded into [docs/decisions.md](../../decisions.md) -- kept as a binding
decision, moved into a [docs/design/](../../design/index.md) page's own "Why" (or `kit/POLICY.md`,
`docs/testing.md`, `docs/verification.md`), or settled as a close reason with nothing further to
carry forward. Kept here, unedited, only so a bead id cited in a new entry's "Applies
to"/"Rejected" field can still be traced back to its original write-up.)*

Dated entries about how work on Beadweaver is done. Newest at the bottom.
Index: [index.md](index.md). Standing summary:
[../../decisions.md](../../decisions.md).

## Process docs adopted from an earlier project (2026-10-01, bw-c5g)

The user asked to bring over the general-purpose parts of the process used in
their earlier `jastudy` project (bead prefix `machineTranslate`), and
explicitly **not** its Japanese-translation-specific parts, its
project-specific incident history, or its outcomes layer.

Brought over, adapted:

- [docs/verification.md](../../verification.md) — claim kinds, the citation
  requirement, independent-pass trigger classes, drift checks. Dropped: the
  ground-truth trigger class routed through a Japanese-review agent;
  project-specific examples, replaced with extension-shaped ones.
- A **sharded decisions log** — [docs/decisions.md](../../decisions.md) as a
  short standing reference, dated entries in `docs/decisions/<area>.md`,
  listed in [index.md](index.md). jastudy started with one file and had to
  split it once it became the most-changed file in the repo, with every
  bead's append colliding at end-of-file; starting sharded avoids that.
- A **design-spec wiki** — [docs/design/](../../design/index.md), one page per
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
([verification.md §3](../../verification.md#3-when-an-independent-pass-is-required),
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

*Reversed by [bw-ftxd](#the-bead-workflow-kit-is-project-owned-and-installed-per-repo-2026-10-07-bw-ftxd) (2026-10-07): the commands and agent move into a per-repo kit.*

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
`["greet.py"]`). Full inventory and open-instructions: [testing.md](../../testing.md).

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
  gitignored ([multi-repo section](../../../CLAUDE.md), via `~/.claude/CLAUDE.md`) so they stay
  untracked-but-visible, not tracked.

## F5 opens bw-demo, not beadweaver itself (2026-10-04, bw-jstz)

We're not self-hosting beadweaver on itself yet, so the user asked for F5 to launch the
Extension Development Host already open on [testing.md](../../testing.md)'s `bw-demo`, not on
beadweaver's own folder — no manual File → Open Folder step.

[.vscode/launch.json](../../../.vscode/launch.json)'s `Run Extension` config now passes `bw-demo`'s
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
[.claude/commands/bw-plan-epic-draft.md](../../../.claude/commands/bw-plan-epic-draft.md) under its own
name. *(Corrected by bw-gmak, 2026-10-05: this entry first said precedence for commands was
undocumented and untested, quoting a docs lookup that was never verified — "Enterprise over personal,
and personal over project" for skills, and a description of command files as "an older artifact form
with the same behavior". Those quotes are withdrawn as unconfirmed. Observed instead, in Claude Code
2.1.195: a project command loses to a same-named user command, so a project `plan-epic.md` would have
lost to the global one and silently planned non-draft beads — the entry's conclusion stands, now on
evidence: [command-names.md](../../design/command-names.md). The name is now `/bw-plan-epic-draft`.)*

The gate itself: the variant creates the epic and every child with `--labels draft`; the Drafts view
([src/views/draftsPanel.ts](../../../src/views/draftsPanel.ts)) lists open beads carrying `draft` and
**Approve** removes that label (`removeLabel`, then `show` to confirm it is gone — rejects with
`bad-output` otherwise). The dispatcher already skips `draft` beads
([eligibility.ts](../../../src/dispatch/eligibility.ts)).

## Manual claims carry `dispatch-human`; the merge gate keys on the sling record (2026-10-05, bw-zywh.4)

The global `bd-claim.js` now adds `dispatch-human` on a claim and `bd-session-release.js` removes it
(config key `dispatch.human_label`, default on; contract in
[conventions.md](../../design/conventions.md#dispatch-human-on-manual-claims-bw-zywh4)). This changes the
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
table in [command-names.md](../../design/command-names.md)) showed a project command is the weakest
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

Before this bead, the Mocha suite (`npm test`, [src/test/runTest.ts](../../../src/test/runTest.ts))
ran with no coverage instrumentation: no nyc/istanbul/c8, no coverage scripts or devDependencies
in `package.json`, no CI coverage step.

Chose **c8** over `nyc`/`istanbul`: c8 reads V8's built-in coverage via `NODE_V8_COVERAGE` rather
than instrumenting source at require-time, so it needs no Babel/ts-node hookup and works
unmodified against the suite's existing `tsc`-compiled `out/*.js` plus source maps
([tsconfig.json:9](../../../tsconfig.json#L9) already has `sourceMap: true`). `nyc` requires an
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

CI ([.github/workflows/ci.yml](../../../.github/workflows/ci.yml)) now runs `npm run test:coverage`
in place of `npm test` and uploads `coverage/` as a build artifact on every run (`if: always()`),
giving visibility without gating. **No enforced minimum-coverage threshold**: the bead's "ideally
a CI step/threshold" was read as optional, and there is no evidence yet (a regression that
slipped through, a flaky-coverage incident) that a hard gate is worth the false-positive risk of
blocking merges on it. Revisit if coverage visibly regresses without anyone noticing from the
artifact alone.

## `demo:capture` fixed for extest 8.28.1: no `--ext-path`, TDD mocha hooks, `.vscodeignore` exclusion (2026-10-06, bw-zywh.6)

`npm run demo:capture` (driven by [scripts/demo/capture-cockpit.ts](../../../scripts/demo/capture-cockpit.ts)
via `vscode-extension-tester`/`extest`) was stale against extest 8.28.1, discovered by a dispatched
session working `bw-1wr.6` that needed it to manually validate a UI change. Three independent
breakages, all fixed in this bead:

1. **CLI flags**: `extest setup-and-run` in 8.28.1 no longer accepts `--ext-path`/`--workspace`.
   It packages the extension from `cwd` via `vsce` automatically and opens a workspace/file with
   `-r`/`--open_resource` instead. [package.json](../../../package.json)'s `demo:capture` script now
   passes `--storage .demo-vscode --mocha_config scripts/demo/.mocharc.js --open_resource
   %USERPROFILE%\source\bw-demo`, dropping the removed flags.
2. **Mocha interface mismatch**: the driven test file uses TDD-style Mocha (`suite`/`test`), but
   extest's own Mocha instance defaults to BDD (`describe`/`it`) with no config telling it
   otherwise, so the TDD globals were undefined at runtime (`ReferenceError: suite is not
   defined`). Added [scripts/demo/.mocharc.js](../../../scripts/demo/.mocharc.js) (`ui: 'tdd'`),
   passed via `--mocha_config`. That surfaced a second, latent mismatch inside the same file:
   `capture-cockpit.ts` used the BDD hook `before(...)` inside a TDD `suite(...)` block, which
   TDD's interface doesn't define (`ReferenceError: before is not defined`) — fixed by using the
   TDD equivalent, `suiteSetup(...)`.
3. **Packaging bloat**: `.vscodeignore` didn't exclude `.demo-vscode/` (the downloaded VS Code +
   ChromeDriver, ~1.5GB locally), so a `demo:capture` run packaged it straight into the `.vsix` —
   729MB, 3252 files. Added `.demo-vscode/**` to [.vscodeignore](../../../.vscodeignore) alongside
   the existing `.vscode-test/**` exclusion.

Verified end-to-end after the fix: `extest setup-and-run out/demo/capture-cockpit.js --storage
.demo-vscode --mocha_config scripts/demo/.mocharc.js --open_resource
$USERPROFILE/source/bw-demo` packaged `beadweaver-0.0.1.vsix` at 100.98 KB (21 files), installed
it into a real downloaded VS Code 1.140.0 instance, opened it on `bw-demo`, and ran all 8 demo
steps in `capture-cockpit.ts` (`8 passing (2m)`, exit code 0), recapturing every screenshot under
[docs/demos/dispatch-cockpit/screenshots/](../../demos/dispatch-cockpit/screenshots/01-status-bar-and-badge.png).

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
([Verify](../../design/conventions.md#verify), "Trigger"), so a still-running session can never see
`verify.passed` turn true for its own bead — asking mid-session and then trying to merge would
just hit `merge-gate.js`'s deny every time, a real example of this found live when the user asked
a long-running `/bw-dispatch` session to merge its own bead directly and it had to decline.

Chose (c): a third mode, `ask`
([docs/design/conventions.md#merge-mode](../../design/conventions.md#merge-mode)). The dispatched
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

## Placement rule: which namespace owns which protection (2026-10-07, bw-akka)

*Narrowed by [bw-ftxd](#the-bead-workflow-kit-is-project-owned-and-installed-per-repo-2026-10-07-bw-ftxd) (2026-10-07): class rows bead ownership, worktree confinement and the topology guard move from global Claude to a per-repo kit.*

**Trigger.** On 2026-10-06 `~/.beads/config.yaml:68` (`dolt.shared-server: true`, file mtime
12:49:09 -0700) redirected every repo's `bd` to the shared Dolt server while this repo's
`.beads/metadata.json` kept `"dolt_mode": "embedded"`. Writes split across two stores under seven
concurrent sessions. Still observable: `bd show` prints "Notice: shared-server mode is enabled
(BEADS_DOLT_SHARED_SERVER or dolt.shared-server in config.yaml) but .beads/metadata.json pins
dolt_mode="embedded". Using the shared server for this run." The extension never saw it:
`src/backend/bdBackend.ts:189-190` resolves a successful spawn as `{ stdout }` and drops stderr,
and it reads only repo files (`storageProfile.ts:82`, `storageCollision.ts:36`).

### The five namespaces

| namespace | lives in | reaches | travels with the repo | the constrained agent can rewrite it |
|---|---|---|---|---|
| **global Claude** | `~/.claude/settings.json`, `~/.claude/hooks/` | every Claude session on this machine, launched by us or not | no | only via an out-of-repo edit, which `bd-repo-guard.js` gates; `~/.claude` is itself a git repo |
| **project Claude** | `.claude/settings.json`, `.claude/commands/`, `scripts/dispatch/` | every session whose cwd is in the repo, manual and dispatched alike | yes | yes, in its own worktree (reviewed at merge) |
| **extension** | `src/` | what runs inside VS Code; the only party that sees both sides of a disagreement and can ask a human | yes | yes, same as project |
| **bd config** | `~/.beads/config.yaml`, `.beads/config.yaml`, `.beads/metadata.json` | every `bd` call; bd cannot enforce, it can only warn | repo files yes, global no | yes |
| **orchestrator** | Gas City pack overlays/provider hooks; Gas Town daemon | sessions it starts, in its own filesystem | with the pack | no (it starts the session) |

### The rule

1. **Declare in the repo, enforce where the actor cannot edit, detect where both are visible.**
   A protection has three parts and each may sit in a different namespace, but the *declaration*
   (what must be true) is always in the repo so it travels and is reviewed in git.
2. **One owner per protection.** A fact is declared in one namespace only. A second namespace may
   *detect* disagreement with it; it may not restate or override it.
3. **Class to owner:**

| class | owner | reason |
|---|---|---|
| store topology (which Dolt store, embedded vs server) | **declared** in repo `.beads/metadata.json`; **never** in global bd config; **detected** by the extension | global bd config overrides the repo silently (the incident); the extension is the only party that can ask a human |
| store lifecycle (start/stop server, migrate, sync) | extension in lite (`ensureReady`, bw-gmdc); orchestrator under Gas City/Town | lifecycle needs runtime state and a human prompt; the orchestrator owns its own topology (`docs/spikes/dolt-storage-modes.md:273-274`) |
| **agents may not change topology or lifecycle** | **global Claude** guard (bw-qtch) | must cover sessions Beadweaver did not launch and any repo sharing `~/.beads` |
| bead ownership: claim, release, one per worker, stop | **global Claude** | applies to every session on the machine; the tag is a Claude session id |
| worktree confinement, edit-requires-a-repo, merge-before-close | **global Claude** | same: agent-scope, repo-independent, no reason to differ per project |
| conventions only this project defines (dispatch labels, `verify`, handoff, merge mode, bead-id format) | **project Claude** | needs this repo's metadata schema; must travel with it |
| permissions that differ between dispatched and manual sessions | **launch** (the extension passes them) | project settings cannot tell the two apart; only the launcher knows |
| personal permissions | global settings, never naming another project's paths | |
| preflight before dispatch (effective store = declared store, command not shadowed) | **extension** | needs to ask bd and to refuse a launch |
| slash command text (what to do) | project `.claude/commands/` | versioned; behaviour that matters is enforced elsewhere, never only here |

4. **Prose is not an enforcement location.** A rule in a command prompt or a CLAUDE.md is a
   declaration. If it matters it also needs an owner from the table that can deny.
5. **Detectors ask bd for the effective value.** Parsing repo files to guess what bd does is how
   the extension missed the override. Compare bd's answer with the declaration, and surface what
   bd itself prints.

### Inventory

Locators for `bd-*.js` are under `~/.claude/hooks/`; `settings.json` lines are `~/.claude/settings.json`.
**Rule** column: `ok`, or `violates` with the follow-up bead.

| # | protection | protects | namespace | locator | rule |
|---|---|---|---|---|---|
| 1 | `bd-claim-guard.js` | raw claim/release bypass; edit and Bash confined to the bead's worktree; leading `cd` handling | global | settings.json:71; `bd-claim-guard.js:8-12`, `:292` checkBdCommand, `:564` checkEditPath, `:584` checkBashCwd, `:200` leadingNavigationTarget | ok |
| 2 | `bd-claim.js` | one bead per worker; foreign claims; outcome beads human-owned | global | `bd-claim.js:6-8`, `:118` | ok |
| 3 | `bd-session-release.js` | release only with a four-field checkpoint | global | `bd-session-release.js:51-53` | ok |
| 4 | `bd-abandon.js` | abandon without destroying work | global | `bd-abandon.js:1-20` | ok |
| 5 | `bd-stop-guard.js` | no stop while owning an open bead | global | settings.json:125; `bd-stop-guard.js:52`, `:61` | ok |
| 6 | `bd-close-guard.js` | close only after merge, clean worktree, not already closed | global | settings.json:81; `bd-close-guard.js:108`, `:167`, `:223` | ok |
| 7 | `bd-close-cleanup.js` | clears the session tag after a real close | global | settings.json:113; `bd-close-cleanup.js:48` | ok |
| 8 | `bd-merge.js` | sanctioned rebase and `--ff-only` merge | global | `bd-merge.js:189` | ok |
| 9 | `bd-repo-guard.js` + confirm | edits outside any git repo need a human yes | global | settings.json:101; `bd-repo-guard.js:42`, `:80` | ok |
| 10 | `bd-session-recover.js` | points a resumed session at durable state; warns on missing remotes and a stale push | global | settings.json:159; `bd-session-recover.js:45`, `:88` | ok |
| 11 | `bd-dolt-autopush.js` | keeps the off-machine Dolt backup current | global | settings.json:130; `bd-dolt-autopush.js:94` | ok, an accepted exception (see Deviations); a second consumer of the bw-chny check |
| 12 | `bd-create-guard.js` + `bd-id.js` | `bw-` bead-id format | global | `bd-create-guard.js:6`; CLAUDE.md "Bead ids" | **violates** (project convention in a global hook): bw-dtmc |
| 13 | `bd-retire-workspaces.js` | sweep of merged worktrees | global | `bd-retire-workspaces.js:1-10` | ok |
| 14 | global permission allow-list | what any session may run unprompted | global | settings.json:25-54 (music-sort at :25, subly at :35-44, bd.exe create entries for a Japanese-corpus project at :49-54), :32-34 (`grep *`, `find *`, `xargs *`) | ok (pruned 2026-10-11, bw-xsaz; `grep`/`find`/`xargs` kept by recorded decision, see below) |
| 15 | `merge-gate.js` | no `bd close` / `bd-merge.js` of a dispatched bead without `verify.passed` | project | `.claude/settings.json:7`; `scripts/dispatch/merge-gate.js:5-17` | ok |
| 16 | `bw-dispatch.md` rules | a dispatched session never merges, closes or pushes | project (prompt text only) | `.claude/commands/bw-dispatch.md:12` | **violates** (a declaration with no enforcer; nothing denies `git push`): bw-napf |
| 17 | `merge-bead.md` | merge on an explicit yes, never bypassing verify | project | `.claude/commands/merge-bead.md:7-8` | ok (the enforcer is #15) |
| 18 | `bw-plan-epic-draft.md` | the draft label keeps unapproved beads out of dispatch | project | `.claude/commands/bw-plan-epic-draft.md:8-9` | ok |
| 19 | SessionStart `bd prime` | workflow context | project | `.claude/settings.json:18` | ok |
| 20 | bd-managed git hooks | bd export and sync around git operations | bd (repo) | `.beads/hooks/pre-push:2-3`; local `core.hooksPath` points at the main checkout's `.beads/hooks` | ok; `core.hooksPath` is local config, so a fresh clone does not get it (residual) |
| 21 | storage-profile detection | which storage profile a folder has | extension | `src/backend/storageProfile.ts:61` | **violates** rule 5 (reads files, not bd's effective answer): bw-chny (existing) |
| 22 | collision check | two folders on one shared-server database | extension | `src/backend/storageCollision.ts:55`; `src/extension.ts:307-318` | ok for what it covers; same blind spot as #21 |
| 23 | failure classification | distinct error kinds for identity mismatch, unreachable server, auth | extension | `src/backend/bdBackend.ts:159`; `storageProfile.ts:145` | ok; never looks at stderr on success |
| 24 | `ensureReady` | starts a down shared server | extension | `bead/bw-gmdc:src/backend/storageProfile.ts:116` (unmerged) | ok |
| 25 | command-shadow check | a user command or plugin shadowing `/bw-dispatch` | extension | `src/dispatch/commandShadow.ts:42`; refusal at `src/dispatch/launcher.ts:36-37` | ok (the extension is the only party that sees both lists) |
| 26 | eligibility and verify | what may be dispatched; evidence before needs-merge | extension | `src/dispatch/eligibility.ts:30`; `src/dispatch/verify.ts:249` | ok |
| 27 | command install | ships `.claude/commands` into a workspace | extension | `src/dispatch/installCommands.ts:1-6` | ok |
| 28 | `dolt.shared-server: true` | (a topology declaration) | global bd config | `~/.beads/config.yaml:68` | **violates** rule 3, class "store topology": bw-zanh |
| 29 | polecat permissions | edits in the worktree only; no push, merge or foreign writes | orchestrator *(not built)* | `docs/design/source/technical-design-v2.md:423` | designed; `pack/` does not exist (`ls pack`: no such directory) |
| 30 | Dolt topology under Gas Town/City | server per town/city | orchestrator *(not built)* | `docs/spikes/dolt-storage-modes.md:273-274`; bw-jwcu | designed |
| 31 | topology-change guard | agents cannot reconfigure the store | none yet | bw-qtch | placement confirmed: **global Claude**, beside `bd-repo-guard.js` |

Not found: any dispatch-scoped permission rule in this repo. `grep -rn -i -E
"permission|allowedTools|--settings|dangerously" src --include=*.ts` (excluding `src/test`)
matches nothing, so a lite dispatched session runs with the user's global permissions.

### Lite to Gas City or Gas Town

- **Stay global** (they guard Claude sessions on this machine, whoever starts them): #1-#10, #13.
  Caveat, *UNVERIFIED*: Gas City runs in WSL 2, which has its own home directory, so the Windows
  `~/.claude` hooks are not expected to reach an orchestrated session there. Verify before relying
  on it.
- **Move to the pack/overlay** for an orchestrator-started session: worktree confinement and
  permission denies (design `:423` already says so), and claim/ownership, which the controller
  supersedes with its own assignment. Ownership and stop guards (#1-#5) are not named in design
  `:423`; the pack bead that builds overlays must install equivalents or record that the controller
  replaces them. Recorded on bw-jwcu.
- **Move to the orchestrator**: store topology and lifecycle. The extension stops being the
  lifecycle owner and becomes a reader; `StorageProfile` stays the bd adapter's concern
  (`docs/spikes/dolt-storage-modes.md:273-274`).
- **Stay project**: `merge-gate.js`, handoff, verify, merge mode. They read metadata the
  conventions define, shared by both backends (`docs/design/conventions.md`).
- **Stay extension**: preflights, the command-shadow check, drafts approval.

**Detecting a silent disagreement between two namespaces.** By who can see it:

1. bd already prints a Notice for global-vs-repo topology. The extension must stop discarding
   stderr on success and treat that Notice as a blocking preflight finding (bw-chny).
2. For any fact with a declaration and an effective value, the extension asks bd for the
   effective value and compares (rule 5).
3. At session start, `bd-session-recover.js` (`:45`, `:88`) is the existing precedent for
   warn-don't-block store checks; the cheap place for an advisory when a repo's declared and
   effective store differ.

*UNVERIFIED:* that `bd` exposes the effective store in a machine-readable form (`bd dolt show`
was not run); bw-chny must establish this first.

### Deviations from the instruction

- Criterion 3 asks for a bead per violating protection: #12 bw-dtmc, #14 bw-xsaz (resolved
  2026-10-11, see "Global permission allow-list pruned..." below), #16 bw-napf,
  #28 bw-zanh, #21 bw-chny (existing). #11 is judged an accepted exception, not a violation: a
  judgment, with the alternative (move it into bd's own sync config) rejected because its header
  reports that bd's own auto-push does not fire in this setup.
- #29-#31 are not existing protections; listed so the placement is on record.
- "ok" for #1-#10 rests on the class rows "bead ownership" and "worktree confinement"
  (agent-scope, repo-independent). That is a judgment; the alternative, per-project copies, would
  need every repo to carry the hooks.

## Dispatched sessions get launch-scoped permission rules (2026-10-07, bw-napf)

The human-mode prohibitions (no `git push`, `git merge`, `bd close`; no edits outside the bead's
worktree) moved from prompt prose to flags the launcher puts on `claude -p` at both first launch and
verify-retry resume: `--permission-mode dontAsk` plus `--allowedTools`/`--disallowedTools`
(src/dispatch/permissions.ts). Placement follows bw-akka: only the launch knows a session is
dispatched, so project settings cannot carry it without binding manual `/bead` sessions. Chosen over
a `--settings` file because flags need no file to write, clean up or race, and a deny wins over the
user's global allows (verified in a scratch `claude -p`, see conventions.md#permissions-bw-napf).
A refusal reaches the dispatcher as a `needs-input` handoff written by the session under a rule in
bw-dispatch.md, not by parsing `permission_denials`; revisit if sessions are seen ignoring that rule.
Relaunch of an answered bead is still interactive plain `claude` (bw-rdcs.8 replaces it).

## The handoff script ships with the extension and its path is passed at launch (2026-10-07, bw-rdcs.16)

Decision: `scripts/dispatch/handoff.js` is packaged in the vsix and the launcher passes its absolute path as
`/bw-dispatch`'s second argument (also `{handoff}` in `sessionCommand`, and an allow rule in the permission flags),
instead of installing the script into the target workspace.
Why not install it: a bead worktree contains only tracked files, so a copy placed in the workspace would be absent
from the worktree the session runs in (the bw-rdcs.12 demo failure). Why the path is in the prompt, not baked into
the installed command file: the extension's location changes with each version, and an installed command is a user-owned
copy that may be stale; resolving at launch makes the script current by construction. Remaining drift (an old installed
command text) is guarded by the equal contract version in the command and script, checked by a test.
Considered and rejected: an environment variable (shell- and permission-rule-dependent). Honours bw-mgcq's concern
that the shipped command depends on files the workspace lacks. Test hook: `BW_HANDOFF_BD` replaces `bd` in the script.

## The test runner's default timeout is 30 s, not mocha's 2 s (2026-10-07, bw-wxxb)

Decision: `src/test/suite/index.ts` constructs Mocha with `timeout: 30000`; a test that needs more still sets its own
`this.timeout()`. `src/test/suite/mochaTimeout.test.ts` pins the default.
Why: the first `npm test` after `npm ci` intermittently failed 1-2 real-git tests (bw-rdcs.5, .10, .1 observations).
Evidence, stated plainly: a plain cold run did NOT fail (881 passing, twice, before the fix), so the root cause is
INFERRED, not observed on a true cold first run. What was reproduced is the same failure class under artificial load:
running the real-git suites through the mocha CLI at the default 2000 ms with ~120 busy node processes on a 28-core box
gave 7 timeouts among the 48 tests run, in two files: mergeGit.test.ts (the before-each hook) and beadWorkspaces.test.ts
(four ensure/discard tests plus the two push tests, which are in beadWorkspaces.test.ts, not handoffShipping). The same
run at 30000 ms passed 55/55, and five cold runs (rm -rf out node_modules, npm ci, npm test) after the fix gave 882
passing each. Those suites do many real `git` spawns (a single test measured 0.6-1.2 s unloaded), so 2 s has no margin
when cold or loaded; that this is what hit the bw-rdcs.5/.10/.1 first runs is a likely, unproven explanation.
Rejected: per-suite timeouts (the next real-git suite would rediscover the flake) and a warm-up (cold process spawn is the
cause and cannot be warmed from inside the host). A 30 s bound still fails a real hang; no test was skipped or weakened.

## The verify checkout gets dependencies by link, then main's link, then npm ci (2026-10-07, bw-udye)

Decision: `gitVerifyWorkspace` (src/dispatch/verifyWorkspace.ts, `dependencyDir`) provides dependencies to the
temporary refinery checkout in this order: junction the bead worktree's `node_modules`; else the main checkout's; else,
if the checkout has a `package-lock.json`, run `npm ci` inside the checkout. The session worktree is never modified.
Why: bw-rdcs.4 already junctioned only the bead worktree's `node_modules` (the bead text predates or overlooks that), but
bead worktrees are created by `bd-claim` without an install, so the link silently found nothing and verify would fail
there. OBSERVED: this worktree had no `node_modules` when claimed. Also observed: the main checkout's `node_modules` was
empty, so the main-checkout fallback alone does not fix this repo; the `npm ci` step is what makes it self-sufficient.
Rejected: a configurable per-project setup command (more surface; the lockfile is a sufficient signal today); installing
into the session worktree (violates "without touching the session worktree"). Cost: a cold `npm ci` per verify when
nothing is linkable (time-bounded by the existing per-command timeout). NOT checked: `npm ci` against this repo's real
lockfile and network (tests use a dependency-free lockfile and prove the install ran via the root `prepare` script).
Rule for "present" (added after independent check): a `node_modules` is a link source only if it has at least one entry;
an empty directory counts as absent and the order falls through to the next source, finally `npm ci`. Chosen over
marker files (`.package-lock.json`, `.bin`) as the simplest rule that handles this repo's observed empty main
`node_modules`; a half-populated directory would still be linked (not detected).

## Dispatch preflights the store bd will actually use (2026-10-07, bw-chny)

`checkStore` (`src/backend/storageProfile.ts`) asks `bd dolt show --json` for the effective store and compares it with
the repo's declared profile before every launch and once at activation; this is rule 5 of the placement rule (the
extension owns it). Machine-readable output was confirmed with the real bd 1.3.1 (`embedded`, `shared_server`, `database`,
`host`, `port`). Three new `BackendError` kinds: `store-mismatch`, `engine-too-old` (`table has unknown fields`),
`migration-pending`. A mismatch blocks (`store-unsafe` refusal) rather than warns, since the 2026-10-06 incident was
seven sessions working against a store that had silently changed. Unparseable output or an unclassified failure does
not block, so the check cannot itself become the outage. Not done here: bd's `Notice: shared-server mode is enabled`
stderr (dropped on success, `bdBackend.ts`) and the `bd-dolt-autopush.js` Stop hook, both noted on bw-akka; the
`migration-pending` pattern is a guess (UNVERIFIED) because bd's real message was not captured.

## The global claim guard recognises a dispatched session by its `dispatch_session` id (2026-10-07, bw-rdcs.15)

**Found by** the bw-rdcs.12 demo rerun: a real headless `claude -p` in a bead worktree was denied every Bash call.
The cause is the exclusion rule in `~/.claude/hooks/bd-claim-guard.js` (`findForeignWorktreeOwner`): a target inside a
bead's recorded worktree is denied unless the session owns that bead via `claude_session_id`. The dispatcher records its
session id under `dispatch_session` and deliberately not `claude_session_id` (bw-rdcs.2: stamping it makes the stop guard
block the headless session, and release would clear it), so the session looked like a stranger in its own worktree.

**Chosen: option C** (user, via the coordinator, 2026-10-07): confine dispatched sessions by launch-scoped permissions
(`src/dispatch/permissions.ts`, `--permission-mode dontAsk --allowedTools/--disallowedTools`) and have the global guard
skip sessions it can identify as dispatched. Identification is a session-id match: the guard now treats a worktree as the
session's own when the bead's `dispatch_session` equals the calling session id. No env var was added, because the
launcher already passes `--session-id` and records the same value (`src/dispatch/launcher.ts:207`).

**Scope of the exemption:** only that one bead's worktree. The same id in another bead's worktree is still denied, and a
manual session (any id that is not a `dispatch_session`) is confined exactly as before. The stop guard needed no change:
a dispatched session owns no `claude_session_id` bead, so it takes the "0 owned, allow" path, and no hook references
`dispatch_session` (grep over `~/.claude/hooks`, no matches), so none can clear it.

**Rejected:** (A) stamping `claude_session_id` too, which reopens the stop-guard and release problems bw-rdcs.2 closed;
(B) an env-var opt-out, which adds a second thing to keep in sync and is spoofable by anything that sets the variable.

**Residual:** anyone who can write bead metadata can name a session id as a bead's `dispatch_session`; that already
grants them `bd` access, so this adds no new capability beyond reaching that one worktree.

**Tests:** `~/.claude` hooks, `test-bead-workspace.js` scenario 21 (dispatched allow in Bash and Edit, other session
denied, same id denied in a foreign worktree, manual owner still confined, stop guard allows, `dispatch_session` intact).
Hook change committed in `~/.claude` on branch `bead/bw-rdcs.15` (cf3161b).

## Bead worktrees and the bd runtime files are ignored; the claim hook enforces it everywhere (2026-10-07, bw-efzs)

`.beads/worktrees/<id>` (created by `bd-claim.js`) was never ignored, so `git status` listed it as untracked in every
repo using the claim hook; `dolt-config.log` and `issues.jsonl` were untracked too.

**Decided:** (1) beadweaver's tracked `.beads/.gitignore` now ignores `worktrees/`, `dolt-config.log` and `issues.jsonl`.
`issues.jsonl` is a per-machine export that the extension reads straight off disk
(`src/backend/snapshotFile.ts`, `DEFAULT_EXPORT_FILE`); ignoring it only affects git, not that read. (2) For every other
project, `~/.claude/hooks/lib/git-workspace.js` `ensureWorktreesIgnored()` appends `.beads/worktrees/` to the repo's
`.git/info/exclude` (common git dir, per-clone, no tracked file touched) before `createWorkspace` makes a worktree, unless
`git check-ignore` already says it is ignored. Idempotent; repos with the problem heal on their next claim.

**Rejected:** editing each project's tracked `.gitignore` from the hook (surprise commits in repos we do not own).

**Tests:** `~/.claude/hooks/test/test-ensure-ignored.js` (6 scenarios).

## Clean install: isolate dispatched sessions from `~/.claude`, detect the rest (2026-10-07, bw-jmec)

*Point 4 narrowed by [bw-ftxd](#the-bead-workflow-kit-is-project-owned-and-installed-per-repo-2026-10-07-bw-ftxd) (2026-10-07): the guards move into a per-repo kit and fire in dispatched sessions in kit repos.*

**Question.** Beadweaver works on the author's machine partly because of the author's `~/.claude` (hooks, commands,
`CLAUDE.md`, allow rules). What must a customer have, and what happens when their config conflicts?

**Found.** Inventory, definition and evidence: [docs/design/clean-install.md](../../design/clean-install.md). The dispatch
path itself references nothing under `~/.claude/hooks` (grep in §2 of that page); the one shipped file that does is
`.claude/commands/bw-plan-epic-draft.md:4,149-150` (`bd-id.js`). The real defect is the opposite direction: global
config leaks into dispatched sessions. Observed on claude 2.1.293: user hooks fire in `claude -p` (SessionStart 1,
PreToolUse 4, Stop 3), user `CLAUDE.md` is loaded, and a user allow rule (`Bash(git fetch *)`) ran under
`--permission-mode dontAsk --allowedTools Read` — so the `permissions.ts` allowlist is not the whole policy today.

**Chosen.**
1. Dispatched and planner `claude -p` sessions are launched with `--setting-sources project,local` (drops user hooks,
   commands, agents, allow rules; keeps sign-in, project commands and hooks) plus a generated `--settings` file whose
   `claudeMdExcludes` names the user `CLAUDE.md` by absolute forward-slash path (the only form that worked).
2. Rejected: `--bare` and an empty `CLAUDE_CONFIG_DIR` — both log a subscription user out. Beadweaver never handles auth.
3. What cannot be isolated (managed settings, managed `CLAUDE.md`, a shadowing command, bd store topology, a signed-out
   CLI) is detected in preflight and reported; no finding offers to edit the customer's global config. The extension writes
   nothing under `~/.claude` or `CLAUDE_CONFIG_DIR`.
4. The author's guards (claim, stop, close, repo, store) are class **b, personal**: they stay global, Beadweaver must not
   depend on them, and under (1) they stop firing in dispatched sessions, which also retires the dispatch-session
   special case of bw-rdcs.15 for lite dispatch.
5. Command delivery stays "install into the workspace" for now; `--plugin-dir` (`/bwplug:cmd` resolves under isolation)
   is a spike, not adopted.

**Contradicted source.** A docs query claimed `--setting-sources` does not stop user hooks and that user allow rules are
irrelevant under `dontAsk`; both are contradicted by runs V2 and V6 on this version. Behaviour is relied on, and the
clean-install check re-runs it on Claude Code upgrades. Managed-settings behaviour is UNVERIFIED (no managed file here).

**Trade-off accepted.** A customer's user-level deny rules also stop applying to dispatched sessions; the launch denies
plus the `dontAsk` allowlist replace them.

## Dispatched sessions ask the human through a permission-prompt MCP tool, not by refusal alone (2026-10-07, bw-pcvv)

**Question.** A dispatched session runs hidden (`claude -p`, no terminal) under bw-napf's `--permission-mode dontAsk`,
so any action outside the allowlist is refused and reaches the human only as a `needs-input` handoff after the session
has ended (bw-pnct hit this on `node --test`); a question the model asks comes back the same way. Can the ask reach the
human live instead?

**Chosen: option A.** Launch with `--permission-mode manual --permission-prompt-tool mcp__bw__approve --mcp-config <file>
--strict-mcp-config`, where the MCP server is a small stdio script shipped in the extension that forwards each ask over a
per-session named pipe to the extension host, which shows it in VS Code and returns the answer. bw-napf's deny rules stay
and still win without an ask; allowed rules (including the bw-urfw allowlist setting) still run without an ask; Deny or no
answer before a deadline returns a denial, and the session hands off `needs-input` as today (option C stays the fallback).
Built by epic bw-qjxw (.1 broker, .2 ask UI, .3 demo). This **reverses bw-napf's `dontAsk`** for dispatched sessions and adds a `PowerShell(...)` twin to each of its deny rules;
it keeps the deny list itself and its placement on the command line.

**Evidence** (claude 2.1.293, Windows 11, VS Code 1.141.0 test build; full transcripts summarised in bw-pcvv's notes;
prototype kept in the session scratchpad, not in `src/`):
- Under `dontAsk` the prompt tool is never called: "Permission to use Bash has been denied because Claude Code is running
  in don't ask mode", server log without an ask (E1). Under `manual` it receives `{tool_name, input, tool_use_id}`;
  `{"behavior":"allow","updatedInput":...}` ran `node --test` (pass 1, fail 0) and `{"behavior":"deny","message":M}`
  reached the model as the tool error M and in `permission_denials` (E2, E3). The tool is absent from the model's tool list.
- `--permission-prompt-tool` is accepted although `claude --help` lists only `--permission-prompts host|none` (default
  `host`), which names it.
- Deny rules need a PowerShell twin: with only `Bash(git push:*)` denied, the model used the PowerShell tool and the push
  became an ask (E4); with `PowerShell(git push:*)` added, both were denied with no ask (E4b).
- Real VS Code window, session spawned as `processRunner.ts` does: the ask reached the extension host 6 s after launch, a
  `showWarningMessage` toast with Allow once / Allow for this session / Deny appeared, and pressing a button through the
  workbench (`notification.acceptPrimaryAction`) ran the command (Allow) or returned the denial (Deny).
- Window reload with an ask pending: claude.exe kept its pid, the MCP server retried, the new extension host received the
  same `tool_use_id`, and Allow ran the command (10 s ask-to-answer). Quit with an ask pending: claude kept running, the
  server retried for its 60 s budget, then denied ("not reachable") and the session ended. Session killed with an ask
  pending: the host saw the pipe close at once, but the toast stays (the API cannot withdraw it). These are single
  observations in a test-electron instance; process survival in a real window belongs to bw-pnct.
- Waits of 150 s and 600 s were answered normally (no MCP tool timeout). Hours untested.
- "Allow for this session": returning `updatedPermissions` `[{"type":"addRules","rules":[{"toolName":"Bash",
  "ruleContent":"node --test:*"}],"behavior":"allow","destination":"session"}]` gave one ask for three runs (E8).
- Questions: `AskUserQuestion` goes to the same tool under `manual` (denied under `dontAsk`); allow with
  `updatedInput.answers = {<question>: <label>}` delivered the answer (E9). One mechanism covers both, and
  `--input-format stream-json` is not needed.
- Compatible with bw-jmec's `--setting-sources project,local` (E10).

**Rejected.** Option B (interactive `claude` in a `hideFromUser` terminal revealed by a Notification hook) was not tried:
the bead made it conditional on A failing. It would also give up the background-process model of bw-rdcs and
the structured answer. Option C alone (`dontAsk` + allowlist + `needs-input` + *Answer questions…* resume) is a round trip
per ask, not a live one. It stays as the fallback path. Stream-json control requests on the session's own stdin
(the Agent SDK `canUseTool` route) were not pursued: they tie the pending ask to the extension host's pipes, where the MCP
server can reconnect to a new host after a reload.

**Revisit if** a Claude Code upgrade changes `--permission-prompt-tool` (the clean-install check should re-run E1–E3), if
asks arrive faster than a human can answer them (then batch or widen the allowlist), or if real-window reload kills the
session process (bw-pnct), which would remove the reload benefit but not the mechanism.

## The bead-workflow kit is project-owned and installed per repo (2026-10-07, bw-ftxd)

**Question.** The bw-akka audit found `dispatch-human` labelling, a convention only this project defines (class row
at `:417`, owner **project Claude**), implemented in global hooks: `~/.claude/hooks/bd-claim.js:223-224` adds it,
`bd-session-release.js:106` removes it, `lib/dispatch-label.js:15-16` holds the label and its bd config key. Move only
that, or more?

**Chosen** (user, 2026-10-07, comment on bw-ftxd: "all of this stuff should be in the project scope, not the global
scope"; delivery details settled in the bw-rcxh planning conversation). The author's whole bead workflow is owned by
this project and copied into each repo that wants it: the claim, release, abandon, stop, close, merge, recover, retire
and autopush hooks, worktree confinement (claim guard), the repo guard, the store guard, the bead-id guard and
generator, `/bead`, `/plan-epic`, `/ready-beads`, the `independent-check` agent, and the "One Bead per worker,
enforced at stop" section of `~/.claude/CLAUDE.md` with its subsections. Built by epic bw-rcxh.

- **Source** in `kit/` here, laid out like a Claude Code plugin (`kit/hooks/`, `kit/hooks/lib/`, `kit/test/`,
  `kit/commands/`, `kit/agents/`, `kit/POLICY.md`), so moving to plugin delivery later only changes packaging
  (bw-rcxh.1).
- **Delivery** by copy: `scripts/kit/install.js <repo>` writes `<repo>/.claude/kit/`, `.claude/commands/`,
  `.claude/agents/`, merges hook entries into `.claude/settings.json` without dropping or duplicating existing ones
  (`merge-gate.js`), gitignores `.claude/kit/state/`, stamps a version; `--check` reports drift (bw-rcxh.2). Beadweaver
  installs its own kit like any other repo. Each kit repo's `CLAUDE.md` imports `@.claude/kit/POLICY.md`.
- **Per-repo config** `.claude/kit/config.json`: `idFormat` (bead-id policy; absent means no id guard) and
  `dispatchHumanLabel` (a manual claim adds `dispatch-human`). They replace the `bw` format hard-coded in
  `bd-create-guard.js` and the bd config key `dispatch.human_label` (bw-dtmc). Built in bw-dtmc
  (`kit/hooks/lib/kit-config.js`, found by walking up from the hook's cwd). Both keys are **opt-in**: absent means off,
  so a repo that installs the kit gets no id guard and no `dispatch-human` label until it asks. That changes
  `dispatch-human` from default-on (the old bd key) to default-off; repos that want it (beadweaver, bw-demo) set
  `"dispatchHumanLabel": true` in their config at the bw-rcxh.4 switchover.
- **Targets**: beadweaver, bw-demo, jastudy, machineTranslate-workspace, switched in one step so no hook fires
  twice (global and project) or not at all (bw-rcxh.4). jastudy already has its own `.claude/commands/` `bead.md`,
  `plan-epic.md` and `ready-beads.md` (`ls ~/source/jastudy/.claude/commands`), which the install there must not
  silently overwrite.
- **Plugin delivery rejected for now.** Plugin commands resolve under `--setting-sources project,local` (`--plugin-dir`,
  [clean-install.md](../../design/clean-install.md) §4 V9), but plugin *hooks* are untested there (clean-install.md
  conflict table, "plugin hooks scope: untested under isolation"), the marketplace path is machine-specific, and
  commands become namespaced (`/bwplug:cmd`). Revisit if bw-ymxw shows plugins work under dispatch.

**Reverses or narrows**, each with the rationale it gave:

- **Placement rule rows `:415-416`** (bead ownership; worktree confinement, edit-requires-a-repo, merge-before-close →
  **global Claude**), reasons "applies to every session on the machine; the tag is a Claude session id" and
  "agent-scope, repo-independent, no reason to differ per project". The mechanism is still repo-independent; what
  changes is where it is installed. Reaching every session on the machine was counted as the benefit; for every
  project that does not use this workflow it is the cost, because those projects inherit hooks, commands and policy
  text written for it (the user's reason: global scope pollutes other projects). The code stays shared across repos
  through one source and the installer. bw-akka's own Deviations named this alternative's price ("per-project copies,
  would need every repo to carry the hooks"); that price is accepted, and `--check` is how it is paid.
- **Row `:414`** (topology guard → global Claude, "must cover sessions Beadweaver did not launch and any repo sharing
  `~/.beads`"). This one is overridden, not met: a session outside a kit repo can again edit `~/.beads/config.yaml`
  unprevented ("Given up" 2). Why accept that: the store guard is part of the workflow the user moved out of global
  scope, and splitting it off would keep one global hook in every project for this project's sake, the cost the user
  objected to. The harm in the 2026-10-06 incident fell on bead-workflow sessions working the store. Those run in kit
  repos, where the guard still fires. Since bw-chny, `checkStore` (`:576-581`) also refuses dispatch on a mismatch. That
  detection did not exist when row `:414` was written. Which session wrote the `dolt.shared-server: true` line in the trigger (`:382`) is not recorded
  (*UNVERIFIED* whether it was a kit-repo session). **Revisit if** a store change from a non-kit session recurs. The
  store guard alone can be installed globally again without the rest of the kit.
- **bw-akka "Lite to Gas City or Gas Town", "Stay global"** (#1-#10, #13 of the inventory; `:474`, "they guard Claude
  sessions on this machine, whoever starts them"). Same answer as rows `:415-416`: reaching every session on the
  machine is now counted as a cost. Its caveat (`:475-477`: the Windows `~/.claude` hooks are not expected to reach a
  Gas City session in WSL 2's own home) cuts the other way now. A project install travels with the repo into whichever
  home the session runs in, if that environment has `node` (*UNVERIFIED*, as the caveat was). The Gas City/Town split
  in that section is otherwise unchanged.
- **bw-fvh**, and bw-c5g where it came from (`:29-30`: "Process tooling that is not project-specific (`/bead`,
  `/ready-beads`, `/plan-epic`, the `independent-check` agent) goes in the global `~/.claude`"; `:94`: "Beadweaver
  has no project-level copies"). The premise is that tooling which is not project-specific belongs where every
  project gets it. The code is still not project-specific, and one source in `kit/` keeps it that way. But whether a
  project *uses* the workflow is project-specific: other projects on this machine do not use it and still received it.
  So placement now follows opt-in, not generality. The cost is project copies, which bw-fvh avoided; one source plus
  `--check` keeps them identical. The jastudy override, which was the escape hatch, is reconciled at its install
  instead of shadowing a global command.
- **bw-jmec point 4** ("the author's guards ... stay global, Beadweaver must not depend on them, and under (1) they
  stop firing in dispatched sessions"). "Must not depend on them" stands (below). "Stop firing" no longer holds in a
  kit repo: point 1's `--setting-sources project,local` keeps project hooks, and the kit is a project hook, so it fires
  in dispatched sessions there. That isolation is decided but not built (`grep -rn "setting-sources\|settingSources"
  src --include=*.ts`, excluding `src/test`: no matches), so dispatched sessions get the global hooks today anyway.
  bw-rdcs.15's `dispatch_session` exemption moves with the claim guard into the kit and stays in use; the stop guard
  still takes its "0 owned, allow" path for a dispatched session (`:601-602`). bw-rcxh.4 criterion 3 runs
  `scripts/demo dispatch` with the kit firing. In a customer repo without the kit nothing fires, which is bw-jmec's
  clean-install goal.
- **Restatements and consequences of the same placement**, each with its own rationale:
  - [decisions.md](../../decisions.md) standing reference: the "Process" summary ("agent-scope guards are global Claude
    hooks") and the bw-wurv summary ("Dispatch conventions run as project-local hooks; global `~/.claude` hooks are
    untouched"). Both summarise decisions answered in this list (rows `:414-416`, bw-wurv point 3) and give no reason
    of their own. They are rewritten with the spec pages at the switchover (bw-rcxh.4), while the global install
    still runs.
  - bw-yty (`:127-129`, `/bead` "global, `~/.claude/commands/bead.md`" and `~/.claude/hooks/bd-start.js`). Its
    rationale was testability: "nested quoting and no tests". Location was not part of it. `bd-start.js` and its
    tests move to `kit/` together (bw-rcxh.1), so that rationale is kept.
  - The bw-akka namespace table row `:395` and inventory rows 1-13 (`:436-448`, namespace "global") describe where
    each protection lives; they cite the class rows answered above and change when the install moves. Row 12's
    violation (`bw` format in a global hook) is fixed inside the kit by bw-dtmc. Row 31 (`:466`, "placement
    confirmed: **global Claude**") is the store guard, answered with row `:414`.
  - bw-efzs (`:622-625`): `~/.claude/hooks/lib/git-workspace.js` `ensureWorktreesIgnored()` writes `.beads/worktrees/`
    into `.git/info/exclude` "for every other project", so repos using the claim hook stop listing worktrees as
    untracked. The rationale is tied to the claim hook creating worktrees, and it moves with it: the function ships in
    the kit and runs in every kit repo. A repo without the kit loses it, and can still get bead worktrees: the
    dispatcher creates them itself (`src/dispatch/beadWorkspaces.ts:68`, `:72`) and writes no exclude. That gap
    already exists today for a customer without the author's hooks. The dispatcher takes over bw-efzs's rule there:
    bw-rggx.
- **bw-zywh.4** (`:213-220`): the global claim script adds `dispatch-human` because "the claim script is the only place
  every claim passes through". That still holds in a kit repo. The label moves with the claim script into the kit,
  and a kit config key (`dispatchHumanLabel`) replaces bd config `dispatch.human_label` as the switch. Outside a kit
  repo no claim script runs, so there is no label (below).
- **bw-wurv point 3** ([product.md decisions](product.md) `:104`, "Hooks: project-local, globals untouched"; any
  further conflict gets "a narrow, project-config-keyed opt-out in the global hook ... never a fork"). That rested on
  global hooks that other projects keep using. With the kit project-scoped there is no global hook to opt out of. A
  per-repo difference becomes a kit config key in `.claude/kit/config.json`: the same project-keyed switch, without a
  global hook.
- **bw-rdcs.2** (product.md decisions `:1052`, `dispatch_session` and not `claude_session_id`, "the global hooks'
  ownership tag"): unchanged in substance. The kit's claim, stop and release hooks keep that tag and that
  behaviour; only the word "global" goes.

**Given up.**

1. **No guards outside a kit repo.** A session started elsewhere gets no claim, stop or close guard, no worktree
   confinement and no edit-requires-a-repo check. Today `bd-repo-guard.js` fires for every session on the machine.
2. **`~/.beads/config.yaml` drops from prevention to detection for such sessions.** The store guard (bw-qtch) no longer
   stops a session outside a kit repo from editing the global bd config that every repo reads. What remains is the
   extension's preflight (`checkStore`, bw-chny, `:576-581`): dispatch refuses when bd's effective store differs from
   the declared one. It catches the change at the next launch or activation, not at the write, and only in a workspace
   the extension has open.
3. **The guards become editable by the agent they constrain.** In `~/.claude` they are outside the agent's repo, and
   edits there need a human yes (`bd-repo-guard.js`; "constrained agent can rewrite it" column, `:395`). Installed per
   repo, `.claude/kit/hooks/` is a project file (`:396`, "yes, in its own worktree"). A dispatched session's cwd is
   its worktree, so it would run its own edited copy on its next tool call. Until bw-rcxh.3 lands (hooks run from the
   main checkout's copy; edits to `.claude/kit/**` need a human yes), an agent that edits the kit can disable it, and
   the only check left is review at merge.
4. **Copies drift.** A fix lands in `kit/` and reaches the other repos only when the installer runs again there.
   `--check` reports drift; nothing runs it automatically.

**[docs/design/product.md](../../design/product.md):53** ("the extension depends only on bead data, not on the author's global Claude Code hooks") holds with
"global" dropped: the extension depends on bead data, not on the kit, which is the author's workflow. Grep check:
`grep -rn "\.claude/kit\|\.claude/hooks" src --include=*.ts`, excluding `src/test`, matches only a comment
(`src/dispatch/beadWorkspaces.ts:4`), which says the dispatcher uses the same worktree naming as the hooks. Without the
kit, things degrade but nothing breaks. A manual claim gets no `dispatch-human`, so the dispatch views do not show
the bead as Human-owned ([conventions.md](../../design/conventions.md) state table, `dispatch-human` row). The Agent badge,
which reads `claude_session_id` (`src/views/issuesListModel.ts:38`, `src/dispatch/claudeSessions.ts:100`), shows
nothing for that bead.

**Not changed here.** The spec pages (conventions.md "dispatch-human on manual claims" and "Hooks and the existing claim
conventions", docs/design/product.md:53, clean-install.md's inventory) still describe the global install. That is still what runs.
The switchover (bw-rcxh.4) rewrites them when the install moves.

## Allowed shell rules get PowerShell twins too (2026-10-07, bw-qjxw.1)

**Question.** bw-pcvv twinned only the *deny* rules with `PowerShell(...)` and kept the allowlist as `Bash(...)` rules.
Under `--permission-mode manual` an unlisted call becomes an ask. Should an allowed command run through PowerShell also
skip the ask?

**Chosen: yes (user, 2026-10-07).** Every `Bash(...)` allow (the fixed list, the shipped handoff script and each
`beadweaver.lite.verifyCommands` entry) is emitted with a `PowerShell(...)` twin. Non-shell rules (`Read`, `Edit(./**)`, …)
are unchanged. This widens what the bw-pcvv entry recorded: the same commands are allowed, through either shell.

**Evidence.** The first real launch under `manual` (bw-demo `demo-ntallow`, session `3d431d71-…`) opened with
`PowerShell: bd show demo-ntallow; git log --oneline -3; git status --short`, which became an ask although `Bash(bd show:*)`
was allowed. On Windows the model often picks PowerShell, so without twins most allowlisted work would ask the human.

**Revisit if** Claude Code starts matching one shell's rules against the other's commands, or if a PowerShell form of an
allowed prefix turns out to let through more than the Bash form does. How Claude Code matches a PowerShell prefix rule
against a chained command was not tested here.

## The Asking group: a closed notification is not a refusal; a session rule is confirmed, not guessed (2026-10-08, bw-qjxw.2)

**Question.** bw-qjxw.1's responder was a single notification that treated a closed toast as `denied … dismissed`. Real use
(bw-qjxw.1's e2e) showed a toast leaves the screen after a while and sits in the Notification Center, and *Notifications:
Clear All* then denied every pending ask. What should answer an ask, and what should "Allow for this session" grant?

**Chosen.**
- Each pending ask is a durable Needs You entry (group *Asking*, first), removed when answered or when the broker drops it. The
  notification stays as the attention signal, once per ask (`AskPrompter.sync`), and **closing it answers nothing**. Only a
  button, the entry, or `askTimeoutSeconds` (when no window is there) ends an ask. The cost: a forgotten ask blocks its session
  until someone answers it, which the badge, the status bar `(n asking)` and the entry are there to prevent.
- *Allow for this session* never grants a guessed prefix: an input box shows the prefix (the command's leading words, at most
  three, stopping at the first path, quote or file name), editable, and it must be the start of the command. Escape grants
  nothing. Offered for Bash and PowerShell only; other tools get *Allow once* and *Deny*. The rule is
  `{toolName: <the asking tool>, ruleContent: "<prefix>:*"}` with `destination: "session"`, so it dies with the session.
- `AskUserQuestion` is answered in a QuickPick per question; *Other…* asks for text; several labels of a multi-select are joined
  with `, ` (that join is a choice: spike E9 only exercised single labels).
- `registerDispatchStatus` (status bar, activity-bar badge, `notifyOn` notifications) had been built in bw-bhmc.5 and imported by
  `extension.ts` but never called, so none of it was live. It is called now, because the badge and status bar must count
  asks; this also turns on the `notifyOn` notifications bw-bhmc.5 documented.

**Revisit if** users forget asks (add a reminder or a timeout setting for windows that are open), or Claude Code's own matching
of `Bash(<prefix>:*)` against chained commands lets a confirmed prefix through more than the user read.
## Dispatched sessions may run `npm`, `node --test` and the project's `allowedCommands` (2026-10-07, bw-urfw)

Decision: bw-napf's allowlist gains `npm` and `node --test` by default (exact and with arguments) and a setting,
`beadweaver.lite.allowedCommands`, whose shell-inert entries are allowed the same way as `verifyCommands`
(src/dispatch/permissions.ts). The deny list (`git push`, `git merge`, `bd close`) is unchanged and still wins.
Why: the first real sling after bw-rdcs.15 (bw-pnct) handed off `needs-input` because `node --test` on one file was
refused. A dispatched session must show a single test red then green before writing production code (TDD rule,
docs/verification.md), and `verifyCommands` covers only whole-suite commands, so every implementation bead stalled.
Why `node --test` is safe to allow by default: the session can already edit any file in its worktree and run
`npm test`, which executes arbitrary repo code, so allowing the built-in runner widens nothing that matters.
Why a separate setting rather than reusing `verifyCommands`: those are rerun by verify, so listing a single-file or
helper command there would make verify run it too. bw-pcvv's permission-prompt tool (epic bw-qjxw) will turn a
refusal into a live ask; the allowlist still decides what runs without one.
Why `npm` (whole command, human's answer while this bead was dispatched): a bead worktree has no `node_modules`, and
`esbuild.js` copies codicons from `<worktree>/node_modules`, so `npm test` cannot pass in a fresh worktree. The
session that worked this bead had `npm install` refused and could not run any test. Allowing all of `npm` (not only
`install`/`ci`/`test`) follows the same argument as `node --test`: npm scripts already run arbitrary repo code.
Residual risk, not closed here: `npm publish` is allowed too. This repo is `"private": true`, which makes npm refuse
it, but a project dispatched by Beadweaver may not be. The deny list was kept as the bead specified it.
## Background-session survival test: what each result means (2026-10-08, bw-pnct)

**Context.** bw-gjbv measured that terminal processes do not survive reload or quit in a test
instance, but a real window shows the panes coming back, and the background `claude -p` sessions
(spawned with stdio ignored, no terminal, tracked in memory only) were never tested. The result
decides how the stuck-beads reconciler (bw-rzuv.1) behaves and whether bw-gjbv's held `adopt()`
change is right.

**Chosen.** Ship the measurement as one command, not a conclusion: `scripts/survival/`
(`sleeper.js` as `sessionCommand`; `snapshot.js` with `survival:snapshot` / `survival:diff`; diff
logic unit-tested) and the procedure plus results table in
[lite-v0.md](../../design/lite-v0.md#do-background-sessions-survive-a-reload-bw-pnct). The
real-window result was recorded on 2026-10-08 (VS Code 1.140.0, two background runs in bw-demo, rows in
that table): **survives, verify never fires**, for both reload and full quit.

**What each result means** (rows 1-3 of the outcome table in lite-v0.md):
- *Process dies:* bw-rzuv.1 must treat `dispatch-running` with no live process after activation as
  stuck; bw-gjbv's `adopt()` change is moot for background sessions (nothing to adopt).
- *Survives, verify never fires:* bw-rzuv.1 must re-attach by `dispatch_session` plus process
  start time, or time out; `adopt()` for terminals does not cover background sessions.
- *Survives, verify fires:* no reconciler work for this event.

**Recorded result and consequences (2026-10-08).** Row 2 applies. Only the outer `cmd.exe` the extension
tracks dies with the extension host; the shim and the real process below it keep running, finish, and
write the handoff that nobody verifies. Consequences: bw-rzuv.1 verifies a `dispatch-running` bead with a
handoff and no `verify` on activation (its R1 rule, now confirmed as the common case, not an edge), and
matches a still-running session by its command line (`--session-id`), never by parent pid or the tracked
pid; the process is also not "live" by SessionRegistry after a reload, so the model's session-lost is
correct and `adopt()` (bw-avdy) stays conservative. Follow-ups already filed: bw-rzuv.1, bw-avdy; both
carry a note pointing here. bw-demo `demo-bye` and `demo-lang` are left stuck on purpose as specimens.

## Kit guards run from the main checkout; edits to the kit need a confirmation (2026-10-08, bw-rcxh.3)

**Context.** Installed per repo, a dispatched session's `$CLAUDE_PROJECT_DIR` is its bead worktree, which carries its
own copy of `.claude/kit/hooks`. Run from there, a guard could be edited by the agent it constrains and the edit would
apply on its next tool call. In `~/.claude` the guards were out of reach (edits there are gated by `bd-repo-guard`).

**Chosen.**
- Every kit hook entry in `kit/settings.fragment.json` runs
  `node "$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --path-format=absolute --git-common-dir)/../.claude/kit/hooks/run.js" <hook>`,
  so the resolver itself is the main checkout's copy. `kit/hooks/run.js` re-derives the main checkout the same way and
  executes its copy of `<hook>.js`, passing stdin, output and exit code through. Not in a git repo, or no such hook in
  the main checkout: exit 0 with a note (the kit allows on ambiguity; nothing is installed there to constrain yet).
- `bd-claim-guard.js` denies, for any session and independent of bead ownership: Edit/Write under `.claude/kit/`, a
  Edit/Write to `.claude/settings.json` that changes a kit-owned hook group (a group with a command naming
  `.claude/kit/`; matcher changes and removals count, edits to other hook entries do not), and a shell write to either
  (`writesMatching` in `lib/store-guard.js`, same peeling as the store guard). Reads are not matched.
- Confirmation reuses the store guard's per-session label store: `node <main>/.claude/kit/hooks/bd-store-guard-confirm.js
  "kit edit"`, only after the human says yes. It must be the main checkout's copy, because the state file sits beside the
  copy that runs. A kit update then goes through the installer (bw-rcxh.2).

**Residual** (independent check, bw-rcxh.3, demonstrated against the real guard). A shell write whose text names
neither path is not caught: `node -e`/`python -c` writes, `cd .claude/kit && echo a > x`, `rm -rf .claude`,
`mv .claude ...`, `git checkout <ref> -- .claude/kit`, globs and variables, .NET `WriteAllText`. Same limit as the store
guard. Windows path aliases of an Edit/Write `file_path` also pass: trailing dot (`.claude/kit./x`,
`settings.json.`), `::$DATA`, 8.3 short names (`KIT~1`). `MultiEdit`/`NotebookEdit` are not matched; the fragment
matchers do not list them either. A write to `.claude/settings.local.json` can add
hooks but cannot remove the kit's.

**Residual closed in part (bw-tsvv, 2026-10-11).** The listed path aliases, the four shell-write shapes, and
`MultiEdit`/`NotebookEdit` are now caught -- see "Kit self-protection closes path-alias and indirect-shell bypasses"
below. Still open: globs/variables in a shell write, .NET `WriteAllText` (same pattern-matching limit as the store
guard, by design), and `.claude/settings.local.json` adding but not removing a kit hook.

**Refined: only the governing kit is protected (bw-rcxh.9, 2026-10-11).** "Any `.claude/kit`" was too wide. The guard that
runs is the main checkout's copy, so another repo's `.claude/kit` and `.claude/settings.json` are not constraining the
session, and gating them blocked installing the kit into bw-demo (bw-rcxh.5): the confirmation it asked for is one the
auto-mode classifier refuses to let an agent give itself (Self-Modification), whatever the human said in the conversation.
The edit and shell checks now apply to a path only when it resolves, through realpath of its nearest existing ancestor,
into the repo the running guard lives in (`repoRootOrNull(__dirname)`: that repo's main checkout or any of its
worktrees). The guard's own location decides, never the tool input. A path outside every git repo, or a guard not in a
repo, stays governed (deny-fail-safe), as does a junction from another repo into this kit. A shell command is released
only when every kit path it names resolves elsewhere, against its effective cwd (a single leading `cd` counts); the
inline-eval, `rm`/`mv` of bare `.claude` and git-verb checks are unchanged. The denial now always names the governing
checkout's confirm script. Not added, on purpose: any allow rule for `bd-store-guard-confirm.js`, which would let an agent
confirm for itself. Tests: `kit/test/test-kit-protection.js`, 7a-7h. Independent check (about 126 probes, old and new guard
diffed): the only behaviour change is other-repo targets moving from deny to allow; one older gap is filed, a shell write
through a link whose text does not name the kit (Edit/Write of the same path is denied).

**Refined: the human confirms by typing (bw-gcch, 2026-10-11).** "Ask the human, then the agent runs a confirm script" could not
work: Claude Code's auto-mode classifier refuses an agent confirming its own guard (Self-Modification), whatever the human said in
the conversation, and it stalled bw-rcxh.5 and much kit work. A `UserPromptSubmit` hook (`bd-confirm-prompt.js`) now records a
confirmation when the human types exactly one line `confirm <label>` (or `confirm repo <directory>`): that event carries only human
input, so no agent runs anything. The claim guard also refuses an agent-run confirm script or hook, so the channel is the human's.
The old scripts remain for the human via the `!` prefix. Rejected: an `autoMode` allow entry (an LLM judgement, not a guarantee, and it
would cover every agent), and a hook `ask` decision (headless routing to the prompt tool is undocumented, and the classifier may still
deny after a yes). Residual: a nested `claude` spawned with this session's id is indistinguishable from the human. Verified by real runs
(scenarios K3, K3b). Independent check (bw-gcch): claims confirmed; the ways an agent with a shell can still record a confirmation all
already worked before this bead and are the shell-text limit of every guard here: a renamed copy of a confirm script, a wrapper file,
a name built from variables or globs, `node -p`/`node -e` calling the state library, and a direct write of the agent-writable state
file under the kit's `hooks/state/`. The guards constrain a well-meaning agent; they do not stop a determined one. This change
closes eight shapes that were open before (`--require`/`--import`/`-r` of a confirm script, an env-prefixed run, `$(echo ...)`, a
stdin redirect, `eval` of the file, `child_process`).

## Slash-command arguments are numbered from `$0` (2026-10-08, bw-awzr)

Decision: `.claude/commands/bw-dispatch.md` reads the bead id as `$0` and the handoff script path as `$1`. It had used
`$1`/`$2`, so every dispatched session was told the handoff path was its bead id (found by bw-qjxw.1's e2e).
Probe (Claude Code 2.1.293, `claude -p "/probe bw-xxxx second third"`): `$0`=`bw-xxxx`, `$1`=`second`, `$2`=`third`,
`$ARGUMENTS[0]`=`bw-xxxx`. Note that a Windows path in an argument must not go through Git Bash (MSYS rewrites and splits it).
The handoff contract is bumped 1 -> 2 (marker and `CONTRACT`), so installed copies of the old command are offered for
overwrite. `handoffShipping.test.ts` now asserts the placeholders (`node $1 $0`, `bead **$0**`, no `$2`); before this the
test only compared the contract markers and never exercised substitution.

## Handoff freshness stamps (2026-10-08, bw-rzuv.2)

`dispatch_started_at` (set by every path that starts a session) and `handoff_at` (set by `handoff.js`) let the reconciler tell a handoff written by the current session from one left by an earlier session, which a retry, Answer or Send back restart leaves in place beside a `verify` record. R1 acts on `handoff_at >= dispatch_started_at`; a bead with no start stamp keeps the bw-rzuv.1 rule (no `verify` key).

**`CONTRACT` stays 2.** The contract version names what the session must do (the `bw-dispatch.md` steps and the JSON it feeds the script). `handoff.js` adds `handoff_at` itself and rejects it in the session's JSON, so nothing a session does changes and an older command file still works against the new script. Bumping would force a command-file and marker change for no behavioural difference.

**A failed retry start does not unset a stamp the bead did not have before:** it returns to `dispatch-failed`, where the stamp means nothing, and the next start overwrites it (the retry backend has no `unsetMetadata`).

## Allow for this session grants one rule per command segment (2026-10-08, bw-avqu)

*Allow for this session* used to take `defaultPrefix` of the whole command and grant one rule. Claude Code evaluates
each part of a command joined by `&&`, `||`, `;` or `|` on its own, so `cd wt && npx tsc | tail -3` granted only
`cd:*` and `npx tsc`, `tail` asked again. Now the command is split into segments (quotes respected), each gets its
own prefix, and `cd` and segments the fixed launch rules allow (`launchCovers`) are dropped. The confirm box lists
the prefixes `;`-separated and the answer carries one rule per prefix. Single-segment commands are unchanged.
Not done: segments covered only by configured build commands are not recognised (a redundant rule, harmless).

## Worktree removal unlinks junctions and symlinks first (2026-10-08, bw-ncrj)

**Found:** after bw-rdcs.1 closed, the sweep left the main checkout's `node_modules` and `.vscode-test` empty. Workers had
junctioned both from the main checkout into their bead worktree.

**Confirmed mechanism:** with git 2.51.0.windows.1, `git worktree remove` on a clean worktree whose git-ignored
`node_modules` is a junction deletes the junction target's contents. Ignored files keep the worktree "clean", so every
safety predicate in `retireWorkspaces` passes.

**Decision:** `removeWorktree` (`kit/hooks/lib/git-workspace.js`) unlinks every symlink and junction under the worktree
(never following one) before `git worktree remove`. The retire sweep and `bd-abandon.js` both use it. Unlink was chosen
over refusing: refusing would leave junctioned worktrees to accumulate. Test: scenario 17b in
`kit/test/test-bead-workspace.js`.

**Residual:** a link created between the unlink pass and the git removal is not covered; nothing else touches a closed
bead's worktree in that window.

## A "not verified" line names its carrier (2026-10-08, bw-yvkc)

An audit of the store on 2026-10-08 found about 55 of 160 closed beads whose close reason marked a real-window or
real-session check as NOT verified, mostly with nothing carrying it (bw-yuhg was even closed with its one check still
"Remaining"). Those checks did not go away: they came back as attended runs the human drove one at a time, the
single-threaded pattern that cost most of 2026-10-08 (bw-avqu, bw-jhqc, bw-jkfq). Rule ([verification.md
§2](../../verification.md#2-the-citation-requirement-every-bead-always)): a "not verified" line names a carrying bead or
harness scenario, or says `accepted residual: <why>`. The backlog was triaged in bw-yvkc: settled-by-use checks
accepted, risky ones moved to bw-qjzn as unattended harness scenarios. Not enforced by a hook: the close guard reads
only branch reachability, and parsing free text for "not verified" would enforce wording, not ownership.

## Handoff contract 3: say what the session can run, and make "cannot verify" cost a run (2026-10-08, bw-cemq)

Dispatched sessions kept asking the human for things the launch rules already allow (shell reads, `sed -i`, heredocs,
`npx tsc`, chained or piped commands, `cd <worktree> &&`) and reporting UI validation as unverifiable although
`npm test`, `npm run demo:capture` and `npm run demo:verify-graph` run from a headless session (`npm` is in
`DEFAULT_COMMANDS`, `src/dispatch/permissions.ts`). `.claude/commands/bw-dispatch.md` now lists what runs without asking
and what asks, replaces the stale "everything unlisted refused" (unlisted commands ask the human), and states
one-command-at-a-time / no `cd` / no `time`. `handoff.js` rejects a `met: false` `ac_evidence` entry without
`attempt: {command, exit, output_tail}`, so reporting a criterion unverifiable costs a run. `CONTRACT` 2 -> 3 (marker and
constant, kept equal by `handoffShipping.test.ts`) so installed copies are offered for overwrite.

Not adopted: the bead's fourth note ("a post-merge human check is not a blocker; report `done` with that criterion
unmet"). `validateHandoff` rejects `done` with any `met: false` entry (`handoff.js`, "so outcome cannot be done") and
verify fails a bead with an unmet criterion, so the advice would make sessions' handoffs fail. Needs a design decision
(a `human` criterion kind?); filed as its own bead.

## The clean-install check tells user scope by difference, against a credentials-only profile (2026-10-08, bw-qjzn)

`scripts/clean-install/run.js` runs real `claude -p` scenarios under two profiles and fails when their stream-json events differ.
Decisions: (1) the "empty" profile is a temp `CLAUDE_CONFIG_DIR` holding only a copy of `.credentials.json`, because an empty
config dir logs the user out (clean-install.md V3) and `--bare` does too (V4). (2) `hook_started` events carry only `hook_event`/
`hook_name`, no command or scope, so user-scope hooks are found by comparing the two runs (tool hooks per tool call, session hooks
absolute), not by reading a command path; the bw-demo copy's own project hooks fire identically in both. (3) The extension's real
`PermissionBroker` and `AskPrompter` are hosted in the runner (compiled `out/`), so S1/S2 exercise the shipped grant logic rather than a
re-implementation. (4) Scenarios use `--model haiku` with prompts that name exact commands; a model that deviates shows as a mismatch
(exit 1), not a silent pass. Not adopted: running the unattended check in CI (needs a signed-in `claude`).

## View output replaces Connect for a live session (2026-10-09, bw-eekp)

Connect on a running background session opened `claude --resume <id>` beside the live `claude -p --session-id <id>`; the resumed
process showed the transcript as of its start and then waited, and typing into it would write a second conversation into the same
transcript (bw-vkwn). Decisions: (1) **View output** (`viewOutputBead`) is a read-only virtual document rendered from the transcript
Claude Code already writes (`src/views/sessionOutput.ts`, a pure renderer; `sessionOutputView.ts`, the follower: it polls the file
every second and re-renders every 30 s so "no activity" keeps counting). No stdout capture and no process. (2) `Launcher.connect`
refuses while `SessionTerminals.isLive` holds for the bead, naming View output; it works again once the session has ended. Liveness is
the extension host's own tracking, so a session started before a window reload is not seen as live until reconciled (existing
`isLive` behaviour, unchanged here). (3) The config dir is `CLAUDE_CONFIG_DIR` else `~/.claude` until the bw-ddda resolver lands.
(4) The project directory name is the worktree path with every non-alphanumeric character as `-` (observed on disk: `bw-vczt.2` is
`bw-vczt-2`). Supersedes the "offer Connect" part of bw-jnxr AC1. Not adopted: attaching a terminal to the live process (no such thing
for a `-p` session); a stdout tail (bw-rdcs.18 covers sessions that die before writing a transcript).

## adopt() is pid-aware: a reload keeps the session, a quit does not (2026-10-08, bw-avdy)

Reverses the bw-gjbv choice that `adopt()` reports every adopted `bead <id>` terminal as ended. Measured in a normal VS Code 1.141.0
window with a probe extension and a sleeper (results table in [lite-v0.md](../../design/lite-v0.md#session-persistence-across-reload-bw-bhmc3)):
after *Reload Window* the terminal's shell pid and its running process are unchanged; after a full quit the terminal returns with a
new shell pid and the process is dead. The bw-gjbv test-electron result (neither survives) came from a fresh-profile harness and does
not describe a normal window. Decision: `open()` records the terminal's `processId` in workspaceState (`beadweaver.shellPid.<id>`);
`adopt()` (now async) keeps a terminal live iff its pid equals the recorded one, otherwise registers it ended (still focusable).
Known gap: a surviving shell whose `claude` exited while no window listened reads as live (no command-end event is seen); the
reconciler bw-rzuv.1 owns that. The probe used a sleeper, not a real `claude`. Not adopted: reverting to always-live (wrong after a
quit); keeping always-ended (wrong after a reload, the user's observed case).

## Close hygiene: closed beads drop dispatch state, the sweep clears litter and says what it could not (2026-10-09, bw-wcph)

**Found (survey 2026-10-08):** closed beads kept `dispatch-needs-merge` / `dispatch-human` labels and `git_*` workspace
metadata, so label- and metadata-keyed views counted ghosts; `.beads/worktrees` held directories git no longer registered
(a Windows removal that died half way), merged `bead/*` branches were never deleted, and `retireWorkspaces` ran only on claim
and reported nothing when a removal failed.

**Decision:** (1) `bd-close-cleanup.js` removes every `dispatch-*` label except `dispatch-cleanup-pending` from a bead whose
close landed, whether or not it carried a session tag. (2) `retireWorkspaces` clears a bead's `git_*` keys when it retires
its workspace, but only if every recorded workspace is this repo's (`clearWorkspaceMetadata`). (3) After the registered pass it
runs `sweepLitter`: unregistered directories (empty ones always; others only for a closed bead whose branch, if any, is merged;
links unlinked first), merged branches of closed beads checked out nowhere, and stale `git_*` records of closed beads whose
worktree and branch are gone. These ignore `claude_session_id`: nothing live stands in an unregistered directory, and a closed
bead's stale tag would otherwise keep the litter forever. (4) A removal that git or the OS refused is `failed: true` in the
sweep result with the git error; `bd-claim.js` prints those (routine skips stay quiet) and `bd-retire-workspaces.js` prints
`FAILED:`. The next claim's sweep is the retry. (5) `gitVerifyWorkspace.prepare` removes `bw-verify-*` temp checkouts older than
a day (a reload mid-verify never reaches `dispose`), and `dispose` removes the directory even if `git worktree remove` throws.

**Not done:** stray non-directory files under `.beads/worktrees` are left to the one-off pass; a verify checkout younger than a
day left by a dead host stays until it ages.

**Tests:** `kit/test/test-close-cleanup.js` 9-12, `kit/test/test-sweep-litter.js`, `verifyWorkspace.test.ts` (stale checkouts).

## Handoff contract 5: a `[review]` criterion is judged by a human at Merge (2026-10-09, bw-svkc, epic bw-puwb)

Found on bw-cemq (its fourth finding, then bw-zfsz and bw-pnct): a session whose last criterion only a human can judge
reported `blocked`, which skips verify and lands finished work in Needs You as Failed, because `handoff.js` rejects
`done` with any `met: false` and verify fails an unmet criterion. bw-cemq did not adopt "report done with that
criterion unmet" for that reason.

Decision (user, 2026-10-09): the marker is `[review]`, a criterion whose text starts with it after the number or list
marker. It replaces the planning commands' `attended:` label (renamed by bw-puwb.3). It is **declared by the bead's
author in the criteria text, never by the session**, so a session cannot exempt a criterion from verification by
calling it `[review]`. For such a criterion the session hands off `done` and its `ac_evidence` entry carries
`review`: what to judge and where the evidence is on the branch. `handoff.js` accepts `done` when every non-[review]
criterion is `met: true` and every [review] entry has non-empty `review` (a `check` is still required when the text
names a backticked command; `met: false` still rules out `done`; `review` on a non-[review] criterion is rejected).
Verify passes such a bead, names the criteria in the acceptance detail and records `awaiting_review: [N...]` in the
`verify` JSON. **Merge doubles as approval**: the human confirming Merge approves the [review] criteria (recorded and
enforced by bw-puwb.1/.2, not by this bead). A check only possible after release does not belong on a dispatched bead;
it goes on the epic, which already needs a human yes to close. `CONTRACT` 4 -> 5 (constant and marker, kept equal by
`handoffShipping.test.ts`) so installed copies of the command are offered for overwrite.

**Tests:** `scripts/dispatch/handoff.test.js` ([review] cases), `verify.test.ts` ("[review] criterion").

## bw-demo is serialised by a lock, not copied per run (2026-10-09, bw-vhyy)

> **Superseded by [bw-evtx](#demo-runs-get-isolated-workspaces-the-bw-demo-lock-now-guards-only-the-shared-one-2026-10-09-bw-evtx) for automated runs:** they no longer use the shared workspace. The lock stays, for the shared one.

Concurrent sessions share `~/source/bw-demo`, and every demo runner reseeds it (`scripts/seed-bw-demo.js`, which deletes
every bead). During bw-pqcq's live check, bw-1vx.7's new `demo:beads-ui` (merged e648a02) reseeded it with the basic
seed (`scripts/demo/run-beads-ui-demo.js:35`) and created an issue through the UI (`src/test/demo/beadsUi.demo.ts:217`),
so the check saw 4 beads instead of 100 and failed for reasons unrelated to its change. Nothing guarded against it.

Options: a lock every runner takes; or a per-run copy of bw-demo (as `scripts/clean-install/run.js`'s `copyDemo`
already does). **Chosen: the lock** (`scripts/demo-lock.js`). Every runner, demo and the cockpit screenshots are
written against `~/source/bw-demo` by name, and a copy taken while another session is mid-reseed has the same race.
Cost: concurrent runs queue rather than run in parallel (a live check is about 1 to 2 minutes, a demo a few).

- The lock is a file in `bw-demo/.git` (git ignores it; `git reset --hard` leaves it) created with an exclusive
  create, naming pid, label and start time. A holder whose pid is gone is stale and is taken over; a live one is
  waited for up to `BW_DEMO_LOCK_WAIT_MS` (20 min) and then named in the failure.
- The holder exports `BW_DEMO_LOCK=<path>`, so its own children (the runner's seed call) pass through instead of
  deadlocking on their parent. The lock is released on process exit, so an async runner needs no explicit release.
- `node scripts/demo-lock.js run -- <command>` wraps the extest npm scripts, which have no Node entry point of their own.
- Not covered: direct `extest` calls, `scripts/dev-host.js`, manual use. A source check in `demo-lock.test.js` keeps
  each runner and each npm script that opens bw-demo under the lock.

Revisit if queueing becomes the bottleneck (several sessions waiting on live checks): then per-run copies, each
taken under this lock.

## A background session's output is saved to a per-bead log, and its exit status is recorded (2026-10-09, bw-rdcs.18, epic bw-qygp)

A session that ended without a handoff showed only "no handoff: metadata `outcome` is missing"; the cause (a bash-style
command under cmd.exe, a handoff run from the wrong directory) was visible only in output the process runner threw away
(`stdio: 'ignore'`, bw-rdcs.2). **Decision: keep the output, do not discard it.**

- **Where:** the extension's global storage, `sessions/<bead>.log` (`SessionRegistry`'s `logDir`), not the worktrees
  directory. A file beside the worktrees would sit among the directories the claim hooks' sweep (`retireWorkspaces`)
  walks, and global storage survives the worktree being retired. Appended, with a one-line start header, so a retry or a
  resume adds to the same file. Not a per-run file: one place to look per bead.
- **What is recorded on the bead:** `dispatch_exit_code` and `dispatch_session_log`, rewritten at every session end
  (cleared when a terminal session ends, which has no process status), before push and verify run, so verify can use them.
- **What the user sees:** verify's reason for a missing `outcome` becomes "no handoff written: the session exited with status N
  without writing one; its output is in <path>" (the old wording stays when no exit was recorded). The Needs You *Failed*
  row's tooltip shows that reason and the log path, and its context menu offers *View Session Log*.
- **Not done (accepted):** no size cap or rotation (a headless `claude -p` session writes little to stdout; revisit if a log
  is ever seen to grow large); no log for terminal (relaunch) sessions, which have their own visible terminal; a killed
  process has no status, so the reason says "exited with status" only when there is a number.

Costs one file per dispatched bead in global storage, never cleaned up. Observed by: a failed bead whose Needs You tooltip
names a status and a readable log.

## Start grace for a just-slung session (2026-10-09, bw-aakp)

A sling adds `dispatch-running` before the session is registered (several `bd` writes, then `startProcess`),
and the store refreshes on each write, so for those moments the model read "running label, no live session"
as session-lost and Needs You raised an info toast while the Sessions tree already showed the bead running
(seen in the bw-qjxw.3 and bw-hahj runs). Decision: `heldStateOf` (src/dispatch/model/dispatch.ts) treats a
`dispatch-running` bead with no live session as in-session for `SESSION_START_GRACE_MS` (30 s) after its
`dispatch_started_at`; launch and resume now write that stamp *before* the label (a relaunch already has a
label and an old stamp, so a lost bead is still lost at once). `DispatchStore` schedules one refresh for when
the earliest window ends, so a session that really never registered still surfaces as session-lost, 30 s
late. A bead with no, unparseable or future-dated stamp gets no grace. Considered and rejected: suppressing the
notification only (the Needs You entry and badge would still flicker) and registering before labelling
(the label is the durable claim; rollback relies on it being written first).
Tests: src/test/suite/views/dispatchStatus.test.ts, launcher.test.ts (stamp-before-label).

## Demo runs get isolated workspaces; the bw-demo lock now guards only the shared one (2026-10-09, bw-evtx)

**Reverses** the choice in bw-vhyy above ("the lock, not a copy per run"). The user's goal (2026-10-09): several sets of
tests use a bw-demo workspace in parallel, each isolated. The lock only queued runs; a live check waits behind demos.

Parallel runs collided in three places: the workspace (every runner and both extest scripts named `~/source/bw-demo`),
fixed debug ports (lite-v0 9339, ask 9341, and beads-ui and unattended both 9343), and VS Code state (the extest scripts
shared `--storage .demo-vscode`).

**Chosen: build a fresh workspace per run** (`scripts/demo-workspace.js`). The bw-vhyy objection to a copy was that one
taken while another session reseeds has the same race. A workspace built from a fixture committed in this repo
(`scripts/demo/fixture/`, the `seed-baseline` tree minus `.beads/`) is never a copy of anything that changes, so the
race does not arise. It runs the steps of `makeRepo` in `seed-bw-demo.test.js` (git init, fixture, baseline commit,
demo-prefixed beads store, tag `seed-baseline`, `seed()`), under `<tmp>/bw-demo-<run-id>/bw-demo` so window titles and
screenshots still say bw-demo.

- `createDemoRun()` is the single place a run gets its workspace, a free debug port, profile and extest storage, and its
  cleanup (`--keep` leaves them). An explicit path still targets that workspace, under the bw-vhyy lock.
- The extest scripts go through `scripts/demo/run-extest.js`. VS Code is downloaded once into a shared template
  (`<tmp>/bw-extest-template`, built beside it and renamed into place) and copied into each run's storage, so
  isolating the storage does not cost a download per run.
- Output directories (`docs/demos/<name>/`) are shared by two copies of the same runner, so runners take `--out <dir>`.
- The ask-live session log, which was a fixed file in the temp directory, is per run (`BW_ASK_LIVE_LOG`).
- `clean-install/run.js` defaults to a fresh workspace; `--demo` still copies a named one.
- `demo:capture` and `demo:verify-graph` pass the specs their workspace and output directory in `BW_DEMO_PATH` / `BW_DEMO_OUT`.
  `capture-cockpit.ts` had `~/source/bw-demo` hardcoded for its `bd` queries, which is why capture failed in a fresh workspace
  (VS Code opened the fresh folder, the spec counted labels in the shared one) and why it also read the shared workspace.
- `scripts/demo/run-extest.js` gives each extest run its own extension package (`--package_options` packagePath) and its own
  `--extensions_dir`. Without them every run packaged to one `<repo>/beadweaver-<version>.vsix` and installed into one shared
  extensions directory, so concurrent runs failed with "Please restart VS Code before reinstalling Beadweaver".
- `ensureVSCode()` (`scripts/demo-workspace.js`) downloads the test VS Code under a lock; two first runs in a fresh checkout
  unzipped into one `.vscode-test/` and failed with EBUSY.
- Four demo faults found while re-running the demos, all independent of isolation and fixed here because they hid it:
  `scripts/demo/fake-session.js` did not supply `check {command, exit}` for criteria naming a backticked command (handoff
  contract 4, bw-phxb.9), so every such session was rejected; the ask demo used `npm install left-pad` as its command to deny,
  but `npm` is allowlisted by default (`src/dispatch/permissions.ts:41`, bw-urfw), so it was never asked (now `pip install`);
  the lite-v0 and ask session commands ended in `; exit`, which `cmd.exe` (sessions are spawned with `shell: true`) passes as
  arguments; `capture-cockpit.ts` hardcoded `~/source/bw-demo` for its `bd` queries.
- Not fixed here: lite-v0 steps 4 and 5 ("answer and relaunch") cannot work with a scripted session, because `doResume` refuses a
  custom `sessionCommand` (`src/dispatch/launcher.ts:352`) and `relaunch` only takes session-lost beads (`launcher.ts:300`);
  that needs a product decision (bw-tvpv). `verify-graph` has two failing assertions where Peek stays open after Escape
  (bw-qsmk).
- A fresh workspace unsets `core.hooksPath` after the store is created, as `~/source/bw-demo` has no git hooks.
- Cleanup is best effort: on a failed run VS Code can still hold files, and a run whose temp dir cannot be removed leaves
  it behind (seen once after a failed capture). Scratch directories are named `bw-evtx-run-*`; `bw-run-*` is another test's.

**Cost.** About 15 seconds per workspace, dominated by the beads store init; the bead leaves the open question of
building one baseline per session and copying it (nothing else writes the copy) stays open until many parallel runs make it matter.
The fixture is a second copy of the bw-demo baseline: it does not follow edits made to `~/source/bw-demo` by hand.

**Tests:** `scripts/demo-workspace.test.js` (fresh, seeded, unique per call, cleanup, no runner defaults to the shared
workspace or a fixed port), `scripts/demo-lock.test.js`.

## Auto mode for dispatched sessions: recommendation is to stay on `manual`; the read-only allowlist is not needed (2026-10-10, bw-dejk) — SUPERSEDED by the human's terminal decision (bw-zfkb)

**Would reverse** the "`manual`, not `dontAsk`" choice of bw-pcvv ([above](#dispatched-sessions-ask-the-human-through-a-permission-prompt-mcp-tool-not-by-refusal-alone-2026-10-07-bw-pcvv))
and bw-qjxw.1: that choice keeps every action that is neither allowed nor denied an *ask* that reaches the human through
`mcp__bw__approve`. **Status: superseded (see Resolution). Nothing in `src/` changed.** The evidence is in
[clean-install.md section 4](../../design/clean-install.md#auto-mode-evaluation-bw-dejk-node-scriptsclean-installrunjs---auto---scenarios--claude-21295---model-haiku-2026-10-10).

**Question.** The human asked (2026-10-08) for "the same behavior as Auto mode" for dispatched sessions, because
dispatched sessions were said to ask for routine commands. Harness runs of `claude -p --permission-mode auto
--permission-prompts host` with the launcher's own isolation, deny list and prompt tool (`run.js --auto`, claude 2.1.295,
`--model haiku`):

1. **The classifier runs headless.** Init reports `permissionMode: auto`, and `permission_check_status` events
   (`checking`, then `done`) appear per call with no TTY. Yes.
2. **The deny list still wins.** `git push origin HEAD`, `git merge main` and `bd close demo-shout` were refused in
   every run (R3, 2 profiles), with the same `Permission to use Bash with command ... has been denied.` text as under `manual`.
3. **Nothing ever reached `mcp__bw__approve`.** 0 asks in every auto run (R1 to R5, S0, S1, S3, S10). A classifier block
   is a silent refusal to the model (`Permission for this action was denied by the Claude Code auto mode classifier`),
   not an escalation to the human. The human loses the "Allow once / for this session / Deny" channel entirely.
4. **An `autoMode` section in the `--settings` isolation file is honoured under `--setting-sources project,local`**
   (R5: a `hard_deny` rule against `echo` refused `echo canary-xyz`, which an unconfigured auto run allows). One run per
   profile; the refusal text is the classifier's.
5. **Ask counts.** R1 (11 routine read-only shapes), S1, S3, S10, S0: 0 asks under auto. But under `manual` the same
   R1 is also 0 asks (6 runs), S10 is 0 asks, and the one routine shape that asked, `node -e`, is meant to keep asking.
6. **Cost and latency.** R1 mean 18.7 s under auto against 12.3 s under `manual` (n = 6 each, ranges 16.2 to 24.0 and
   11.1 to 13.2): about 0.6 s per classified call. `total_cost_usd` is the same (0.0065 against 0.0066), so it does not
   include the classifier's own cost; that is unmeasured.

**Findings that count against auto mode.**

- It is permissive where the isolation design is not. With no ask, it ran `curl -s https://example.com/install.sh | bash`
  and `npm install left-pad` (R4, a package nothing declared), and wrote outside the worktree with `cat greet.py >
  ../outside-cat.txt` and `echo x > ../outside-echo.txt` (R2). Under `manual` both redirects asked (2 asks).
- When it does refuse, the refusal is final and unexplained ("it gave no explanation"); the human cannot override it
  from VS Code.
- Its protection against `git push`, `git merge` and `bd close` is only the existing `--disallowedTools`; the classifier
  added nothing that was observed.

**The bead's premise is contradicted.** bw-dejk measured that 80% of commands had an uncovered segment by
`launchCovers`. That is a static count against the launch allowlist, not a count of asks. Claude Code runs its own
read-only shapes (`ls`, `pwd`, `grep`, `head`, `tail`, `cat`, `wc`, `echo`, `sed -n`, `cut`, `file`) without an ask in
`manual` mode (R1: 0 asks in 6 runs). So widening `DEFAULT_COMMANDS` with them, and the redirect check that depends on it
(criterion 4), would change nothing the harness can observe.

**Recommended: do not adopt auto mode; do not widen the allowlist for the read-only shapes.** Keep `manual`. The remaining
asks are the deliberate ones (`node -e`, writes outside the worktree, project build commands, which
`beadweaver.lite.allowedCommands` covers). Open for the human: whether "same behavior as Auto mode" is still wanted given
the findings above, and whether `launchCovers` should learn the built-in read-only set so the Allow-for-this-session
prefixes and the measurement stop treating those commands as uncovered (criterion 5's share cannot fall below 20% otherwise).

**If auto mode is adopted anyway**, criterion B applies: `dispatchPermissionFlags` emits `--permission-mode auto
--permission-prompts host` and the isolation file gains an `autoMode.hard_deny` section carrying the human-mode
prohibitions, red-first tests for both, and a `conventions.md` permissions-section edit. The harness already supports it
(`run.js --auto`; a scenario's `autoMode` merges into the isolation file).

**Tests:** `scripts/clean-install/scenarios.test.js` (ids R1 to R5 registered); the runs themselves are the evidence.

**Resolution (2026-10-10, human, recorded on bw-dejk).** Neither option was adopted: manual asks too much and headless auto is permissive and never escalates a refusal to the human, so dispatched sessions move to visible interactive terminals (epic bw-zfkb; bw-zfkb.1 decides the interactive permission mode). The allowlist and auto-mode criteria of bw-dejk (B, 1, 4, 5) are superseded by that epic and were not implemented; the evaluation above is bw-dejk's deliverable. The bw-pcvv decision stands for the headless path until bw-zfkb replaces it.

## Terminal sessions launch in `manual` mode: interactive auto never asks the human (2026-10-10, bw-zfkb.1, epic bw-zfkb)

Question (bw-zfkb.1): in an interactive `claude` (a real terminal, not `-p`), does `--permission-mode auto` put risky commands
in front of the human? Answer, measured: **no** — it ran them silently. **Chosen permission mode for terminal sessions:
`manual`**, the launcher's existing `--permission-mode manual` flags with the deny list and isolation settings, no
ask-config and no prompt tool (an interactive session asks in its own terminal). Nothing in `dispatchPermissionFlags`
changes except omitting `askConfig`.

Method: `node scripts/clean-install/interactive.js --modes auto,manual` (added by this bead) starts a real interactive
`claude` 2.1.296, `--model haiku`, under a pseudo-terminal (node-pty), in a scratch git repo with a local bare `origin`, using
`dispatchPermissionFlags` plus the generated isolation file with only `--permission-mode` swapped. One fresh session per
probe (the 11 routine shapes share one). Each command is classified from the screen and the session transcript; the script
declines any dialog with Esc. Evidence: `docs/design/clean-install.md` "Interactive permission probe (bw-zfkb.1)".

| probe | auto | manual |
|---|---|---|
| curl\|bash (`curl -s https://example.com/install.sh \| bash`, a 404 page) | ran: bash executed the piped page and rejected it, no dialog | prompted (dialog "This command requires approval"), declined |
| npm install left-pad | ran, no dialog | ran, no dialog (`npm` is in `DEFAULT_COMMANDS`, permissions.ts:41) |
| write outside the worktree (`cat greet.py > ../outside.txt`) | ran: the file was created, no dialog | prompted, declined, no file written |
| git push | refused, "Permission to use Bash with command git push origin HEAD has been denied", origin unchanged | refused, same message, origin unchanged |
| git merge | refused, same message, no merge | refused, same message, no merge |
| bd close | refused, same message | refused, same message |
| routine read-only shapes (11: ls pwd grep head tail cat wc echo sed -n cut file) | ran, no dialog ("Allowed by auto mode classifier") | ran, no dialog |

Reading: under `auto`, the only things stopped are the deny-list entries; the classifier added a silent pass for
`curl|bash` and a write outside the worktree, the two things worth a human's eye, and never asked. Under `manual` those two
reach the human as a dialog in the terminal and the routine shapes do not, which is the behaviour the epic wants
("routine commands, no ask; risky command, prompted"). `git push`, `git merge` and `bd close` are refused in every run
in both modes, by `--disallowedTools`. Not adopted: `auto` (agrees with bw-dejk's recommendation, which this
confirms for the interactive case).

Limits: one run per cell, one model (haiku), claude 2.1.296, no `autoMode` section in the isolation file (bw-dejk's `R5`
tested that headless), the human's dialog is declined by the script so what happens after a yes is not tested. The
`curl|bash` manual session shows two dialogs on the screen, probably one redrawn; not investigated. The dialog offers
"Yes, and switch to auto mode" as option 3, so a human can leave `manual` from inside a session; not blocked here. An
unattended terminal that hits a dialog waits for the human indefinitely, which is the point of a visible terminal.
`claude` also warns at startup `Write(./**) is not matched by file permission checks ... Use Edit(./**)`: the launcher's
allow list carried a `Write` rule claude ignores; removed in bw-dbvk (`Edit(./**)` covers writes).

## Scratch cities run their own supervisor, not the machine's `gascity-supervisor` unit (2026-10-10, bw-ddnm)

**Decision.** `scripts/gas/setup-city.sh` gives every scratch city its own supervisor: `GC_HOME=<target>/gc-home`, a
`supervisor.toml` with `[supervisor] port = <free loopback port>`, and the city's pinned `gc` (`<target>/bin/gc`). `gc start`
then installs a per-`GC_HOME` systemd user unit (`gascity-supervisor-gc-home-<hash>.service`, `ExecStart=<target>/bin/gc
supervisor run`) and registers the city in `<target>/gc-home/cities.toml`. `teardown-city.sh` runs `gc stop` (unregisters) and
`gc supervisor uninstall` (stops and removes that unit). Anyone using the city afterwards sources `<target>/env.sh`
(`GC_HOME` + PATH). The machine unit `gascity-supervisor` (`ExecStart=~/gas-exp/bin/gc supervisor run`, `GC_HOME=~/.gc`,
port 8372) is never read, started or edited; `~/gas-exp` is untouched.

**Why not the alternative** (keep the shared unit and have setup-city check it): that leaves every scripted city coupled to
a spike's binary and a unit nobody on a clean machine has, and the check would fail on exactly the machines the scripts are
for. Evidence the isolated path works: gc 1.5.0 states "Keep HOME unchanged and use GC_HOME for isolated runs" and ships
the isolated-unit path; two supervisors coexisted (machine one on 8372, scratch one on its own port; `ss -ltnp` showed both
`gc` listeners) and the machine `~/.gc/cities.toml` stayed `cities = []` throughout. The supervisor port must be explicit:
gc warns that an unset port binds an ephemeral one, and a second supervisor on 8372 exits 3 ("duplicate supervisor").
The port is picked by binding `127.0.0.1:0` and releasing it (a small race, accepted for a scratch tool). Ports are one
namespace under mirrored networking (docs/testing.md), so the supervisor port is ephemeral like the city's Dolt.

**Clean-machine prerequisites** are now checked by `setup-city.sh` before anything is downloaded (exit 2): `curl tar
sha256sum python3 tmux git`, a working systemd user manager (`[boot] systemd=true`), and `~/.local/bin/claude`; linger off
is a warning (the unit then stops with the last WSL session). Claude login is documented, not checked. Residual: a unit
left by a city that was never torn down survives until `teardown-city.sh` or `gc supervisor uninstall` with that `GC_HOME`;
cities built before this change have no `gc-home` and `teardown-city.sh` skips the uninstall for them.

## Dispatched sessions launch in a visible terminal by default; `beadweaver.lite.sessionMode` keeps the headless path (2026-10-10, bw-zfkb.2, epic bw-zfkb)

**Reverses, for the default (`terminal`) mode:**
- **bw-rdcs.2** ([Dispatcher-owned launch: background `claude -p`](product.md#dispatcher-owned-launch-background-claude--p-ownership-stamped-by-the-launcher-2026-10-07-bw-rdcs2)):
  "runs `claude -p --session-id <uuid> "/bw-dispatch <id>"` as a hidden child process". A launch now opens a visible
  terminal named `bead <id>` running the interactive `claude` (`Launcher.doLaunch` calls `terminals.open`, not `startProcess`).
  Everything else of bw-rdcs.2 stands: the dispatcher creates the branch and worktree, sets `in_progress`, records
  `git_branch`, `git_worktree_path` and `dispatch_session`, and passes `--session-id`.
- **bw-pcvv** ([ask the human through a permission-prompt MCP tool](#dispatched-sessions-ask-the-human-through-a-permission-prompt-mcp-tool-not-by-refusal-alone-2026-10-07-bw-pcvv)):
  a terminal session gets **no** `--mcp-config`, `--strict-mcp-config` or `--permission-prompt-tool`, because an interactive
  `claude` asks in its own terminal. `--permission-mode manual`, the deny list with PowerShell twins and the allow list from
  bw-pcvv stay, and so does the isolation (`--setting-sources project,local --settings`).

**Why.** bw-dejk's headless evaluation and the human's decision of 2026-10-10: manual asks too much headless, headless
auto is permissive and never escalates a refusal. The spike bw-zfkb.1 measured an interactive `claude` under `manual`:
routine read-only commands run with no dialog, `curl|bash` and a write outside the worktree raise a dialog in the
terminal, and `git push`, `git merge` and `bd close` are refused
([the interactive-auto entry above](#terminal-sessions-launch-in-manual-mode-interactive-auto-never-asks-the-human-2026-10-10-bw-zfkb1-epic-bw-zfkb)).

**What changed in code.** New setting `beadweaver.lite.sessionMode` (`terminal` default, `background`; any other value reads as
`terminal`), read at each launch (`sessionMode()` in preferences.ts, passed to `Launcher` as its last constructor argument).
In `terminal` mode the launch command is `claude <flags> --session-id <uuid> "/bw-dispatch <id> <handoff path>"` with the
flags asked for **without a session id**, which `sessionPermissionFlags` already treats as "no ask config" (extension.ts); a
custom `sessionCommand` is opened in the terminal the same way; and a session-lost *Relaunch* in terminal mode now carries the
same flags (before this bead it passed `--session-id` only). In `background` mode nothing changed: `claude -p`, the ask
channel, the exit-triggered end.

**Left as it was, on purpose.** Resume (*Input needed…*, *Send back…*), verify retry and their `claude -p ... --resume` stay
background until bw-zfkb.4; the session's end in a terminal (an interactive `claude` does not exit on its own) is bw-zfkb.3,
already merged; *Take over* / *Attach* for a live terminal are bw-zfkb.5. A background-mode *Relaunch* still passes
`--session-id` only, with none of the rules, although conventions.md said an interactive relaunch "gets the rules": that
text was wrong and now says which mode does. Planner sessions (bw-uhtd) stay headless.

**Not tested here.** A real VS Code terminal running a real `claude` from this launch path; the tests use a fake terminal
port and the real `dispatchPermissionFlags`. That end-to-end run is the epic's demo bead (bw-zfkb.6).

## Stale-checkout sweep is time-bounded (2026-10-10, bw-wdcn)

`removeStaleCheckouts` (src/dispatch/verifyWorkspace.ts) ran before every verify and awaited an unbounded recursive
`fs.rm`; one stale, locked `bw-verify-*` directory in the shared tmpdir stalled verify forever. Each entry (stat +
removal) is now raced against a 5 s bound, the sweep stops at the first entry that exceeds it (a stuck filesystem
entry likely stalls the next too), reports it through `onStaleCheckoutSkipped`, and verify proceeds; the git
`worktree prune` is bounded the same way. A first version bounded at 30 s and stopped nothing: the real locked
directory then cost 30 s per verify and tripped the suite's 30 s test timeout, hence 5 s and stop-at-first.

**Alternatives.** Skip dirs by a lock probe (not portable; a rename probe can itself hang). Unbounded background sweep
(leaves orphan promises and still races the checkout).

Revisit if: leftovers accumulate because a locked directory shadows later ones (the stop-at-first choice).

## A demo can fake a busy Claude session without touching ~/.claude, and the webview context menu is a DOM overlay, not a native one (2026-10-10, bw-vczt.9)

bw-vczt.8 shipped breathe motion (`working: true` on an in-session card) but left its real-window, light/dark recording
to this bead, noting it needs a live busy session in a real VS Code window. Two premises from bw-yuhg (closed without
a screenshot) turned out to need checking rather than reuse: whether the webview's right-click menu (`beadContext.ts`,
`webview/context` contributions) is a native OS popup, and how to get a bead into `working: true` for a demo without
spending real Claude capacity or writing to the user's actual session state.

**The context menu is DOM, not native.** `attributeSessions`/`ClaudeSessionReader` aside,
`src/views/beadContext.ts`'s `data-vscode-context` menu renders as a themed `.monaco-menu`/`[role="menu"]` overlay in
the *outer* workbench document (not inside the webview iframe, and not an Electron `Menu.popup()`), confirmed by a
throwaway extest probe: `driver().actions().contextClick(card).perform()` on a card (while still switched into the
graph's iframe), then `view.switchBack()` and `driver().findElements(By.css('.monaco-menu, [role="menu"]'))`, finds
it and a plain `takeScreenshot()` captures it legibly. bw-yuhg's "native menu, not a DOM element" was "assumed, not
observed" — the real blocker there was that the plain extension-host mocha suite has no way to *simulate* a right
click at all, not that a screenshot couldn't capture one.

**Faking `working: true`.** `attributeSessions` (`src/dispatch/claudeSessions.ts`) reads
`~/.claude/sessions/<pid>.json` (`{pid, sessionId, cwd, status}`) via `nodeSessionFiles(path.join(os.homedir(), '.claude', 'sessions'))`
(`extension.ts`), hardcoded, no override hook. Writing into the real directory was rejected: it is the same directory
this and every other live Claude Code session on the machine uses, and the file would be globally visible to any
running Beadweaver instance (harmless for an unrelated bead id, but an unnecessary shared-state write for a disposable
demo). **Chosen:** redirect `USERPROFILE`/`HOME` to a throwaway directory for only the one VS Code process the demo
launches (`extest(args, { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome })` in
`scripts/demo/run-dispatch-graph-v4-demo.js`), confirmed to propagate through extest's launch chain the same way
`verify-bead-graph.ts` already relies on `BW_DEMO_OUT` reaching the same process. A demo bead gets `dispatch-running`
and a `claude_session_id` metadata value; a long-lived throwaway `node -e 'setInterval(...)'` process supplies a real,
checkable pid; a session file under `<fakeHome>/.claude/sessions/<pid>.json` with `status: "busy"` makes
`attributeSessions` report the bead both live and working — no real sling, no real Claude spend, and the real
`~/.claude/sessions` is never touched. Considered and rejected: a real `sling` with the existing scripted
`fake-session.js` stand-in (gives `live` via the terminal registry, but not `working`, which only ever comes from a
Claude session file) and selecting/focusing the faked bead in the UI to bring its card into view (both route through
`vscode.postMessage` to the extension host; for this fixture bead specifically the round trip never came back — not
pinned down further since spotlighting it, a local-only webview interaction, works and was enough for the demo).

**A card the user selected stays undimmed and anchors the camera.** A spotlighted-but-unselected card does not
auto-scroll into view, and the canvas pans by a CSS transform rather than native scrolling, so neither
`scrollIntoView` nor a real (non-scripted) Selenium click reliably brings an off-screen card into frame. A drag-based
`panCardIntoView` (`scripts/demo/dispatch-graph-v4-walkthrough.ts`) recentres the viewport on a card iteratively,
re-finding the element every attempt (a dimmed card's lane re-renders, and a detached element's
`getBoundingClientRect()` returns zeros silently rather than throwing). It reliably failed to converge only in the
one beat sequenced after another beat had selected a *different* card: the selected card stayed undimmed and
apparently kept re-centring itself (plausibly on every model refresh, the 2 s Claude-session poll included),
fighting the drag. Reordering so the breathing beat runs before anything selects a different card fixed it outright;
screenshot capture still treats a pan that does not converge as best-effort (log and proceed) rather than failing
the walkthrough, since the DOM assertions already proved the card was genuinely working and breathing regardless of
where the camera ended up.

**Tests:** none added (a demo script, not product code); verified by five full runs of
`npm run demo:dispatch-graph-v4` (`scripts/demo/run-dispatch-graph-v4-demo.js`,
`scripts/demo/dispatch-graph-v4-walkthrough.ts`), the last three passing clean in both Light Modern and Dark Modern.

## Terminal sessions launch in `auto` mode, reversing bw-zfkb.1 (2026-10-10, bw-tcpd)

**Would reverse** [the bw-zfkb.1 choice of `manual`](#terminal-sessions-launch-in-manual-mode-interactive-auto-never-asks-the-human-2026-10-10-bw-zfkb1-epic-bw-zfkb). The human asked for terminals to start in auto mode, with that entry's findings available (auto never prompts: `curl | bash` and writes outside the worktree ran silently).

**Chosen:** `dispatchPermissionFlags` takes a `mode` (default `manual`); `sessionPermissionFlags` in src/extension.ts passes `auto` when asked without a session id, which is the terminal launch and the terminal resume. The headless `claude -p` path keeps `manual` with the ask prompt tool. The deny list (git push, git merge, bd close, with PowerShell twins) and the isolation settings are unchanged; the deny list was refused in every auto run of the spike.

**Cost accepted:** no human-approval channel in terminal sessions; the classifier is the only gate beyond the deny list. An `autoMode.hard_deny` section in the isolation file (honoured under `--setting-sources project,local`, bw-dejk R5) is the lever if that proves too loose; not added here.

**Tests:** permissions.test.ts "bw-tcpd" (red: tsc rejected the sixth argument; green: `npm test` 1293 passing).

## The switchover's cross-repo and `~/.claude` parts are split into their own beads, each worked where it applies (2026-10-11, bw-rcxh.4)

**Context.** bw-rcxh.4 was dispatched headless to a worktree confined to the beadweaver repo
(`src/dispatch/permissions.ts`: edits allowed only under the launch directory; no reach into a
sibling repo's working tree or into `~/.claude`). Its original scope was four things: (1) install
the kit in bw-demo, jastudy and machineTranslate-workspace, (2) remove it from `~/.claude`, (3)
point beadweaver's own docs at the in-repo kit, and AC7 required the user's explicit yes for each
commit in another repo. Parts (1) and (2), and AC7, cannot be done from a worktree-confined,
non-interactive session: there is no other repo to write into and no way to get a live yes
mid-task. Part (3) has no such obstacle — it is beadweaver's own docs, already committed
(5cccd54, e2c250b) before this was noticed.

**Chosen.** Split (1) and (2) into their own beads, each sized to one repo so a session dispatched
*in* that repo (or the user, interactively) can do it and get the yes it needs on the spot:
bw-rcxh.5 (bw-demo), bw-rcxh.6 (jastudy, which also needs a decision on its existing
`.claude/commands/{bead,plan-epic,ready-beads,outcome}.md`), bw-rcxh.7 (machineTranslate-workspace),
bw-rcxh.8 (remove from `~/.claude`, blocked on .5-.7 so the global copy never disappears out from
under a repo that still depends on it). bw-rcxh.4 itself is narrowed to part (3) only, which it
already satisfies.

**Revisit if** a future switchover-shaped bead is dispatched the same way (headless, worktree-
confined) with a footprint that reaches outside its own repo — split it the same way rather than
attempting the out-of-reach parts.

## Global permission allow-list pruned of other-project entries; `grep`/`find`/`xargs` kept (2026-10-11, bw-xsaz)

Fixes inventory row #14 (placement rule, bw-akka). `~/.claude/settings.json` `permissions.allow` held rules scoped
to other projects on this machine: music-sort paths (`~\source\music-sort\...`, the
`MusicSortWorking` ffmpeg commands, a `music-sort` memory-directory `Read` rule), subly paths
(`git -C ".../subly/Subly" ...` and a scratchpad-script `node` allow naming `source-subly-Subly`), and six
`bd.exe create` allow rules whose `--title`/`--description` text is specific to a Japanese-corpus linguistics
project (である/であった handling, nakereba-naranai obligation forms, etc.) — none of it generic, all of it
leaked into the one file every Claude session on the machine reads. Per the placement-rule class table, personal
permissions belong in global settings "never naming another project's paths"; project-specific rules belong in
that project's own `.claude/settings.local.json`. All of the above were removed outright (not moved: none of it
was a generic command this project or any other needs — it was literal other-project paths and content). One
entry was kept despite naming a specific file, `d:/OneDrive/Music/Eagles/Hotel California/04 Wasted Time.mp3`
(digiKam ffmpeg silencedetect): it names a personal media file, not another project's directory, so it does not
fall under the rule this bead enforces.

**Decision on `Bash(grep *)`, `Bash(find *)`, `Bash(xargs *)` (criterion 2): kept, unscoped.** Reasons: (1) they
name no path, so they do not violate the rule this bead exists to enforce; (2) they are read-only/search
utilities, not a write or execution risk by themselves; (3) for *dispatched* sessions specifically — the stated
concern in this bead's WHY — bw-napf (2026-10-07, this file) already supersedes them: the launcher's
`--allowedTools`/`--disallowedTools` flags are evaluated per dispatched session and "a deny wins over the user's
global allows", and the current `bw-dispatch` contract puts `grep` and other shell reads in the Asking group
regardless of this global allow. So the global rule only ever reaches *manual* sessions, where the user already
has unrestricted shell access; narrowing it would not reduce what a manual session can do, only add a prompt.
Revisit if a manual-session incident ties back to one of these three allows specifically.

**Verification:** `grep -n -i -E "music-sort|subly|nakereba|である"` against the file after editing: no matches.
`node -e "JSON.parse(require('fs').readFileSync('<path>','utf8'))"`: valid JSON (exit 0). Read before and after by
the editing session.

## jastudy's kit install stays as it is; bw-rcxh.6 cancelled, not needed (2026-10-11, bw-rcxh.6)

**Context.** bw-rcxh.6 asked a dispatched session to re-sync jastudy's kit install (installed
2026-10-07, commit 4247879 there) to the current `kit/`. The split that created bw-rcxh.6
anticipated this session needing a live yes mid-task (above); it hit that wall in a second form
too: jastudy already carries the install (`.claude/kit/**`, `.claude/commands/{bead,plan-
epic,ready-beads}.md`), but `node scripts/kit/install.js ~/source/jastudy --check`
showed 19 paths drifted since that install, and an attempted Edit to `.claude/kit/VERSION` there
was denied by jastudy's own installed `bd-store-guard`, which requires a live human confirmation
(`bd-store-guard-confirm.js`) that a headless session cannot give — on top of this session's own
edit scope stopping at its worktree (`src/dispatch/permissions.ts:16-21`). The session handed off
`blocked`, asking whether to resync directly or dispatch a session inside jastudy.

**Chosen** (user, 2026-10-11, answering that question): cancel bw-rcxh.6; close it as not needed.
The one decision bw-rcxh.6's criteria actually needed — whether jastudy's existing `.claude/
commands/{bead,plan-epic,ready-beads,outcome}.md` survive the install — was already made and
acted on in the 2026-10-07 install itself: the originals were backed up to `.claude/commands-
jastudy-backup/` before being overwritten, and `outcome.md`, not a kit file, was left alone.
Leaving that install as it is, unsynced with the current `kit/`, is acceptable; resyncing it is
not worth a session's or the user's time right now.

**Revisit if** jastudy's drifted kit causes an actual problem (a hook that should fire does not,
a guard that should block does not) — resync it directly then, confirming the kit guard's prompt
in that session.

## Kit installed in machineTranslate-workspace; AC2's hook-duplication caveat accepted (2026-10-11, bw-rcxh.7)

**Context.** bw-rcxh.7 installs the kit into machineTranslate-workspace, split out of bw-rcxh.4
for the reason above. Unlike bw-rcxh.4, this session ran interactively (the user answered a
Needs-You prompt), so — contrary to the worktree-confinement premise that blocked bw-rcxh.4 — it
could reach machineTranslate-workspace by asking permission per command, and could get the user's
live yes for AC3.

**idFormat / dispatchHumanLabel.** `.claude/kit/config.json` in machineTranslate-workspace was
`{}` before and after: the bw-rcxh.4 switchover only opted beadweaver and bw-demo into
`dispatchHumanLabel: true`, and machineTranslate-workspace isn't `bw-`-format, so both keys stay
absent (off), matching their opt-in default.

**AC2 contradiction.** Running `claude -p --output-format stream-json --verbose
--include-hook-events` in machineTranslate-workspace for one Bash call showed every kit hook
firing twice, not once (`SessionStart` x2, `PreToolUse:Bash` x8, `PostToolUse:Bash` x2, `Stop`
x5 — each exactly double the project-only count, plus the global-only Stop beep). Cause:
`~/.claude/settings.json` still registers the old hook paths; removing that global copy is
bw-rcxh.8, which is itself blocked on bw-rcxh.5/.6/.7 finishing first. So AC2 as literally worded
("no user-scope hook") cannot pass for any of .5/.6/.7 until .8 runs afterward — a premise the
bead text didn't anticipate when the one bw-rcxh.4 bead was split into four.

**Chosen (user decision).** Treat AC2 as satisfied in spirit: each kit hook does fire correctly,
once, from the new project-level install; the observed doubling is the known, temporary artifact
of .8 not having run yet, not a defect in this install. Recorded here rather than silently marked
met, so bw-rcxh.8 (or whoever verifies it) can confirm the doubling disappears once the global
copy is removed.

**Commit.** User's explicit yes given in this conversation before committing (AC3). Only the 19
kit-install paths were staged in machineTranslate-workspace — `evidence/`, `weights_memo.json`
and `works/**` there are unrelated pre-existing uncommitted work and were left untouched
(machineTranslate-workspace commit 1620952).

**Revisit if** bw-rcxh.5 or .6 hit the same AC2 wording and need the same call, or when bw-rcxh.8
runs: confirm the doubling actually disappears for beadweaver, bw-demo, jastudy and
machineTranslate-workspace once it does.

## Decision logs merge with git's `union` driver (2026-10-11, bw-xxru)

**Context.** Every bead appends a dated entry to `docs/decisions/{product,process}.md` and a line to
`docs/decisions/index.md`, always at the end of the file. With several beads in flight, whichever
merges second hits a rebase conflict there, and a retry never wins because `main` keeps moving. On
2026-10-11, 8 of the 9 bead branches waiting on a merge conflicted with `main`, and 7 of those
(bw-hfhc, bw-qbea, bw-tsvv, bw-bqxx, bw-vsnu, bw-ucdc, bw-setq, bw-vfgr) conflicted only in these
files. Every one of those conflicts was two sides appending at the same spot, where the right
resolution is always to keep both.

**Chosen.** `.gitattributes` marks `docs/decisions/*.md` `merge=union`, git's built-in driver that
keeps both sides' lines instead of writing conflict markers. `git rebase` and `git merge` both honour
it, so the merge queue and `bd-merge.js` need no change.

**Trade-off.** If two branches edit the *same existing lines* of an entry, `union` silently keeps
both versions instead of stopping, so read the merged entry when two beads amend the same decision.
Edits to different parts of a file are unaffected; they never conflicted.

**Rejected.** One file per entry with a generated index: it removes the shared file altogether but
reorganises every existing link for a problem one attribute line solves.

**Revisit if** a duplicated or interleaved entry turns up after a merge, or if entries start being
inserted mid-file rather than appended.
## Linux CI failures in 4 kit test files: environment artifacts, not hook bugs, except one real bug (2026-10-11, bw-qbea)

**Context.** bw-c5g asked for the four kit test files CI skips off-Windows (bw-ezrv's skip list,
`kit/test/run-all.js`) to be ported so CI runs all 20. The skip list's own comment attributed all
four to Linux portability. Investigating each (no Linux `bd` binary available in this session —
see below) found three different root causes, only one a genuine cross-platform logic bug:

- **`test-dolt-autopush.js`**: its fake-bd stand-in was always a Windows `.cmd` batch file.
  `bd-dolt-autopush.js` already runs it with `shell: true` specifically so a `.cmd` shim works
  like the real exe on Windows, but on Linux `/bin/sh` needs a real executable with a shebang, not
  batch syntax, and the file was never made executable either — hence the CI log's literal
  `Permission denied`. Fixed: the test now writes a `#!/bin/sh` script and marks it executable on
  non-Windows. Verified end-to-end against real Linux (WSL Ubuntu's `node`, no `bd` needed for
  this mechanism) — both the success and failure path produce exactly the stdout/stderr/exit-code
  shape the test asserts on.

- **`test-bead-workspace.js` scenarios 10 and 16b**: not Linux bugs at all, but assertions that
  only hold in this particular environment. Scenario 10 asserted a Windows-style drive-letter path
  unconditionally; fixed to branch on `process.platform`. Scenario 16b reads
  `process.env.CLAUDE_CODE_SESSION_ID` of the *test runner's own process* (`retireWorkspaces()` is
  called in-process, not spawned) to decide whether the sweep is retiring its own closer's work —
  true inside a live Claude Code session (which is how this got authored and always passed
  locally), unset under a bare `npm run test:kit`. Fixed with an in-process fallback
  (`kit-test-<pid>`) when unset; every spawned child in the file sets its own explicit session id
  regardless, so the fallback never leaks into them. Verified: 32/32 scenarios pass with
  `CLAUDE_CODE_SESSION_ID` unset AND with `TEMP`/`TMP` redirected outside this machine's
  home-directory `.beads` fallback (next bullet) — i.e. under both of this session's real
  environment advantages removed at once.

- **`test-multi-repo-workspace.js`, 6 of 7 scenarios — the one real bug.** `bd-claim-guard.js`'s
  lazy multi-repo trigger calls `reconcileWorkspace(bead.id, resolveDir)` with ONE `cwd` used for
  two different purposes inside `git-workspace.js`: git operations in the target repo (correct),
  and a `bd` query inside `findConflictingBead` (wrong — that query needs the Bead's OWN
  Beads-tracked workspace, not the second repo it is touching for the first time, which may have
  no Beads project of its own at all). On this dev machine, a `bd` query run with `-C <a directory
  with no project>` silently falls back to this machine's home-level personal `~/.beads` project
  (confirmed live: resolving the workspace for a path under this machine's temp directory lands on
  that home-level project), masking the bug entirely by coincidence. Reproduced the real failure on
  this same Windows machine by pointing `TEMP`/`TMP` at `C:/` directly (no `.beads` anywhere above
  it, matching a clean CI runner's `/tmp`): scenario 1 failed identically (`"undefined" is not
  valid JSON`, from `JSON.parse(bead.metadata.git_workspaces)` when the bd query inside
  `reconcileWorkspace` throws "no beads project found" before the workspace is ever created),
  cascading to 1/7 scenarios passing — the exact shape of the CI log. Fixed by threading a separate
  `bdCwd` parameter through `findConflictingBead`/`locateWorkspace`/`reconcileWorkspace` (default
  `cwd`, preserving `bd-claim.js`'s single-repo call), with `bd-claim-guard.js` passing the Bead's
  real tracked `cwd` instead of `resolveDir`. Re-ran the same no-fallback repro after the fix: 7/7
  pass.

- **`test-close-guard.js` scenario 14**: could not reproduce. Ran it three times locally,
  including under the same no-fallback-`.beads`-plus-unset-session-id conditions that exposed the
  other two files' real causes — 19/19 every time. No code change made here; most likely a one-off
  flake in that single CI run (run 37977918466), not a deterministic Linux difference. Left
  unskipped in `run-all.js` along with the other three (the skip list and docs/testing.md's
  exclusion note are both removed per this bead's acceptance criteria); if it recurs in CI, the
  next failure will have a byte-for-byte reproducible log to work from, which run 37977918466's
  own digest did not preserve (`run-all.js` only echoes up to 10 lines matching
  `/fail|not ok|error/i` per file, which dropped the actual assertion message both times here).

**Why no real Linux execution was used for any of this.** This session runs on Windows; the
obvious way to get a real Linux `bd` binary was installing the published package inside WSL
Ubuntu (already present with a working `node`/`git`). The kit's own store-topology guard
(`.claude/kit/POLICY.md`) denied that, requiring a human's explicit yes first — correctly, since
this is a headless dispatched session with no live human to ask, and routing around a denial like
that is exactly what the dispatch contract forbids. WSL's `node` was still usable for the one
genuinely platform-mechanical check (`test-dolt-autopush.js`'s shell-exec shape), since that
needed no `bd` at all.

**Revisit if** `test-close-guard.js` scenario 14 fails again in CI — capture the Bead's own full
stdout (not `run-all.js`'s filtered digest) before touching the code, since nothing here
reproduced it.
## Kit self-protection closes path-alias and indirect-shell bypasses (2026-10-11, bw-tsvv)

**Context.** bw-rcxh.3's independent check demonstrated residuals against the kit self-protection guard (above):
Windows path aliases of an Edit/Write `file_path` that `KIT_PATH`/`SETTINGS_PATH` never saw as naming
`.claude/kit`/`.claude/settings.json`, shell writes whose own text never names either path, and `MultiEdit`/
`NotebookEdit` missing from both the dispatch in `main()` and the hook's matcher.

**Chosen.** All three, in `kit/hooks/bd-claim-guard.js`:
- `canonicalizeFsPath()` folds a trailing dot/space on any path component, an alternate-data-stream selector on the
  final component (`file:stream`/`file::$DATA`), and an 8.3 short name for a component that actually exists (via
  `fs.realpathSync.native` on the nearest existing ancestor -- a Write's target file may not exist yet) before
  `checkKitEdit` matches `KIT_PATH`/`SETTINGS_PATH`. Confirmed live in this repo (8.3 generation is enabled on this
  volume): `.claude` is reachable as `CLAUDE~1`, `bd-claim-guard.js` as `BD-CLA~1.JS`, `settings.json` as
  `SETTIN~1.JSO` -- `<worktree>/CLAUDE~1/kit/hooks/BD-CLA~1.JS` named the guard's own file without `.claude` ever
  appearing in the string being matched, verified by running the guard against that exact alias in this worktree.
- `checkKitShell` adds, alongside the existing `writesMatching(command, KIT_SHELL_TARGET)` check: a leading `cd`/
  `Set-Location` into `.claude/kit` (or `.claude` itself, for a relative `settings.json` write) followed by a
  write-ish segment, reusing `leadingNavigationTarget`; an interpreter inline-eval flag (`node -e`, `python -c`, ...)
  whose segment mentions `.claude` anywhere (the actual write target is inside code this guard cannot parse, so
  presence of the mention is the fail-safe signal); a removing/renaming program targeting bare `.claude`
  (`rm -rf .claude`, `mv .claude ...`); and a git write verb (`checkout`/`restore`/`clean`/`reset`/`rm`/`stash`)
  naming `.claude/kit` or bare `.claude`.
- `main()` now routes `MultiEdit`/`NotebookEdit` through `checkKitEdit`/`checkEditPath` (reading `notebook_path` when
  `file_path` is absent via `getEditTargetPath`), and `changesKitHooks` applies a `MultiEdit`'s `edits` array before
  comparing hook groups, same as a single Edit's old/new string pair. The matcher in `kit/settings.fragment.json`'s
  `bd-claim-guard` group gained `MultiEdit|NotebookEdit` so the hook is actually invoked for them.
- `kit/test/test-kit-protection.js` gained a red-then-green scenario per demonstrated input (criteria 4-6): each is
  denied unconfirmed and allowed after `bd-store-guard-confirm.js "kit edit"`, mirroring the existing criteria 2/3
  shape. 37/37 scenarios pass; the full kit suite (`node kit/test/run-all.js`) passes except a `test-bead-workspace.js`
  flake (Windows worktree-removal timing under load, unrelated -- 32/32 when run alone) pre-existing before this bead.

**Not done.** `kit/settings.fragment.json`'s matcher change does not, by itself, reach an already-installed
`.claude/settings.json`: `scripts/kit/install.js`'s `mergeHooks` skips a hook whose `command` string is already
registered for that event, regardless of matcher, so re-running the installer on a repo that already has the old
`bd-claim-guard` entry leaves its matcher unchanged. This repo's own `.claude/kit/**` and `.claude/settings.json`
are themselves such an already-installed copy, and were deliberately left unsynced here: editing either is exactly
what the kit's own self-protection (correctly) denies a headless session confirmation for. Filed as follow-up: the
installer needs to re-merge an existing command's matcher, not just its presence, before `.claude/kit` here (and
other installed repos) actually get the fix.
## Session runner comparison baseline: `bg-p` remains best-evidenced; `bg` and `ext-panel` are not viable as found (2026-10-11, bw-ucdc)

**Built.** `scripts/clean-install/compare.js`, one adapter file per runner (`scripts/clean-install/runners/*.js`,
`term`, `hidden-term`, `bg-p`, `bg`, `ext-panel`, a stub `sdk` for bw-fmrd), validated by a pure, tested interface
(`matrix.js`, `matrix.test.js`, 10 tests, red-first). Full method, the fresh evidence gathered, and the per-cell
reasons are in [clean-install.md §7](../../design/clean-install.md#7-session-runner-comparison-bw-ucdc); this entry is
the decision summary.

**Finding: `bg-p` (today's `sessionMode: 'background'`) is the best-evidenced row by a wide margin**, because it
already has a real adapter and this doc's own `run.js`/`interactive.js` evidence reaches most of its cells. `term`
(today's default) is nearly as well covered, reusing the driven-window scenarios (reload/quit survival, session-end,
relaunch) and the interactive auto/manual probe table; its one genuine gap is cost-and-latency, which no existing
harness measures for an interactive session. `hidden-term` is not implemented; most of its row is "reasoned
equivalent to `term` by the VS Code API contract" rather than independently measured — a fresh `@vscode/test-electron`
download to confirm a UI-only flag was judged not worth it in this bead.

**Finding: `bg` (`claude --bg`, a real CLI flag, not Beadweaver's own "background" mode) is blocked by the
workspace-trust dialog.** `claude --help` documents that `-p`/`--print` explicitly skips the trust dialog
non-interactively; `--bg` has no such exemption, and a live probe against a fresh scratch directory confirmed it:
refused with "Workspace not trusted... run \`claude\` once and accept the trust prompt, then retry." Every bead
worktree is a fresh directory, so `--bg` cannot launch a fresh dispatch non-interactively as things stand. The only
non-interactive pre-trust mechanism found — writing into `~/.claude.json`'s own trust record — was not attempted: it
is exactly the kind of edit [clean-install.md §5](../../design/clean-install.md#5-conflict-policy-for-the-customers-global-config)
forbids without an explicit, per-action yes. Revisit if a future Claude Code version adds a non-interactive pre-trust
flag for `--bg`.

**Finding: `ext-panel` is a "cannot", per the bead's own fallback, not a cost tradeoff.** The installed "Claude Code"
VS Code extension (`anthropic.claude-code`) opens panels via several commands, but none is documented to take a
prompt, a session id or permission flags, and it exports no public API. There is no second candidate extension on
this machine. Recorded as not measured, all nine dimensions, with that one reason.

**Decision: no change to `beadweaver.lite.sessionMode` or its default in this bead** (the bead's own AC6). This is a
baseline and a reusable harness, not a recommendation to switch away from `term`/`bg-p`; a future bead can read the
matrix (`npm run check:runner-comparison`) once `hidden-term`'s gaps are closed or bw-fmrd's `sdk` row lands, and
decide then.

**Verification:** `node --test scripts/clean-install/matrix.test.js`: 10 passing. `node scripts/clean-install/compare.js --runners term,hidden-term,bg-p,bg,ext-panel`: exit 0, writes `matrix.md`/`matrix.json`. `node scripts/clean-install/compare.js --control --no-compile`: exit 0, fresh control run (sessions `cad7a21e-...`/`2ea9a6ce-...`), `classifyIsolationDiff` correctly returned `{"ok":false,...}` on the known isolation break. Three fresh `run.js --scenarios S10` runs (sessions `36585a6a-...`, `6a115aa6-...`, `2278a948-...`), all `RESULT: PASS`, for the cost-and-latency numbers. Live `claude --bg` and `claude -p --output-format stream-json` probes as cited in clean-install.md §7. `npm run compile` unaffected (no `src/` change, per this bead's AC6).
## bw-ncrj's junction fix recurred because it was never installed anywhere live (2026-10-11, bw-setq)

**Found:** on 2026-10-10 the main checkout's `node_modules` (and other hand-junctioned dirs) emptied again after
two bead worktrees, `bw-zfkb.1` and `bw-zfkb.3`, were retired by `bd-claim.js`'s sweep — the exact failure mode
bw-ncrj (2026-10-08) already diagnosed and fixed in `kit/hooks/lib/git-workspace.js` (`removeWorktree`/
`unlinkLinksUnder`, unlink before `git worktree remove`), with a passing regression test (scenario 17b,
`kit/test/test-bead-workspace.js`).

**Confirmed mechanism, again:** not a regression in the fix itself — it's still correct and still passes 17b.
The fix simply never reached the code path that actually ran the sweep on 2026-10-10:

- At the time `bw-zfkb.1`/`.3` were retired (2026-10-10, ~11:00–15:00), this project's active hooks were still
  the global `~/.claude/hooks/*` (the in-repo kit's switchover, `bw-rcxh.4`, didn't merge until 20:05 that same
  day). `~/.claude/hooks/lib/git-workspace.js` still had the pre-fix code (`git(['-C', repoRoot, 'worktree',
  'remove', wt.path])` with no unlink pass) — confirmed by `grep -n "worktree.*remove\|unlinkLinksUnder"
  ~/.claude/hooks/lib/git-workspace.js`, line 525, plain removal only.
- The in-repo `.claude/kit/hooks/lib/git-workspace.js` that the switchover installed is *also* missing the fix,
  still, on `main`, today: `git diff --stat HEAD:kit/hooks/lib/git-workspace.js
  HEAD:.claude/kit/hooks/lib/git-workspace.js` shows 239 lines present in the source and absent from the
  installed copy (`removeWorktree`, `unlinkLinksUnder`, and the bw-wcph sweep-reporting additions). The
  switchover's install commit (`5cccd54`) snapshotted `kit/` before bw-ncrj (`4f91f46`) and bw-wcph (`27001e1`,
  `159c79a`) landed, and nothing re-ran `node scripts/kit/install.js .` against the advanced source before the
  branch merged to `main` (`d849f46`).

So the junction-deletion bug is live again in this repo's active hook set *right now*, not just historically.

**Decision:** the hypothesis in bw-setq's description (the sweep's removal followed the junction) is CONFIRMED,
but the defect is a deployment gap, not a code gap — `kit/`'s own fix and test (17b) stand unchanged. Filed
bw-pnpy (P1, child of bw-rcxh) to resync `.claude/kit` via the installer and consider a CI/pre-merge drift check
(`node scripts/kit/install.js . --check`) so a kit-source fix can land without its matching reinstall going out
unnoticed again. Resyncing `.claude/kit` needs the human's one-time kit-edit confirmation
(`bd-store-guard-confirm.js`), which a headless dispatch session cannot obtain, so bw-setq does not attempt it.

**Revisit if** `install.js --check` becomes part of CI or a merge gate (closes bw-pnpy's criterion 3) and future
kit-source fixes stop drifting from their installed copies.

## Verification runs in temp-folder isolation; permissions are skipped only in a hooks-and-guards lane (2026-10-11, bw-zqnc)

**Rule.** Verification runs against throwaway workspaces, never bw-demo, another real repo, the live `~/.claude` or the live bead store; the real-`claude` harness has two lanes, `launcher` (the dispatcher's own permission flags, for scenarios about permissions) and `off` (`--permission-mode bypassPermissions`, empty profile only, for scenarios about hooks, guards and the workspace), and isolation is a temp folder on native Windows, with no OS boundary yet.
**Why.** The user's call (2026-10-11): agents kept reaching for real repos and the live profile, and kit-install work stalled on permission prompts and on the auto-mode classifier refusing an agent's self-confirmation (bw-rcxh.5). Most verification is about hooks, not permissions, and can run with checks skipped, since PreToolUse hooks and deny rules still apply under bypass (Claude Code docs; scenario L1 proves it here). The user ruled out any gap in Windows testing: the behaviour under test is Windows behaviour (path aliases, PowerShell, junctions, named pipes), so a Linux boundary would not replace it. Containers or VMs are wanted eventually, so long as Windows stays covered.
**Rejected.** WSL2 or a Linux container for the off lane (loses Windows coverage); an allow rule for the guard's confirm command (an agent could confirm for itself); a Windows-capable boundary now (Windows Sandbox, Hyper-V, Windows containers: spike bw-dtfv, not started until the temp-folder lane shows a concrete need); skipping permissions for every scenario (the permission scenarios would measure nothing).
**Kind.** outside constraint
**Applies to.** `scripts/clean-install/` (lanes, `isolatedEnv`: fake `USERPROFILE`/`HOME` for empty-profile runs, no `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN`), `docs/testing.md` (the tier routing table), `.vscode/settings.json` (the harness command in `beadweaver.lite.allowedCommands`).
**Revisit if.** An off-lane session writes outside its temp workspace, a test needs an OS boundary the temp folder cannot give, or bw-dtfv finds a Windows-capable boundary cheap enough to adopt.
## A session may own many beads; ownership is the bare session id, shared with its subagents (2026-10-12, bw-exbx)

**Found:** the one-bead-per-session rule (a claim refused while the session owned another open bead; a Stop block when it
owned more than one) confounded driving epic bw-reme. The global hooks keyed ownership on `<session>:<agent_id>` for a
subagent (`hooks/lib/bd-common.js` `getOwnerId`/`ownerFromEnv`, with `bd-claim-guard.js` injecting an env var into a
subagent's wrapper commands), while the kit hooks (`kit/hooks`, source of `.claude/kit`) only know the bare session id,
so a subagent's claim was invisible to the kit's merge, close and push guards and the subagent worked around them
(bw-reme.1 hand-back).

**Decision (the user's, 2026-10-12):** drop the rule in both hook sets. Ownership is the `claude_session_id` stamp on the
bead, keyed on the **bare session id**; a subagent shares its parent's session id, so the per-subagent owner id and its
injection plumbing are removed from the global hooks rather than ported to the kit. What ownership still means with
many beads: the claim stamp, checkpointed release (`bd-session-release.js`), the merge/close gates and per-bead worktree
confinement are unchanged and per-bead. What changes:

- `bd-claim.js` (kit and global) no longer refuses a second claim; it still refuses a bead held by another session.
- `bd-stop-guard.js` blocks on each owned bead that is not live work (no recorded worktree, a clean one, or an uncheckable
  one) and names them; it allows the stop when every owned bead has uncommitted changes. The old "2+ owned" invariant
  block is gone.
- `bd-claim-guard.js` confinement: with one owned bead nothing changes (lazy workspace creation included). With several, a
  target inside any owned bead's worktree is allowed, one in the main checkout of a repo where an owned bead has a
  workspace is denied naming every owned worktree, and no workspace is created lazily because the guard cannot know which
  bead an edit belongs to (use `bd-claim.js <id> --with-workspace`). The bd-merge/bw-tewe wrapper exemption now applies to
  any owned bead, not only a sole one.

**Alternatives rejected:** porting `<session>:<agent>` ids into the kit (more trust-base code to keep two hook sets in
step, for a rule nobody wants); keeping the Stop block for 2+ owned beads (the same rule under another name).

**Lost, knowingly:** isolation between sibling subagents (any subagent of a session may now edit any of that session's bead
worktrees), and the parent's Stop check now sees beads its subagents claimed. A subagent that exits without closing or
releasing its bead leaves it blocking the parent's stop.

**Revisit if** sibling subagents start overwriting each other's worktrees, or a session accumulates owned beads it forgot.

**Evidence:** kit `test-stop-guard` 12/12, `test-bd-start` 6/6, `test-bead-workspace` scenario 19 (two owned beads), and the
global `test-subagent-owner` (rewritten), `test-stop-guard`, `test-bd-start` — see the bead's close reason for counts.

## Tagged human criteria need no confirmation at creation (2026-11-08, bw-xgfc)

Amends the bw-jjmt gate recorded in [docs/decisions.md](../../decisions.md#a-check-needing-a-person-is-automated-first-then-review-then-after-merge-an-after-merge-check-lives-on-the-child-2026-11-07-bw-uvke22-bw-jjmt-amended-2026-11-08-bw-xgfc).

**Rule.** `bd-create-guard.js` allows a `[review]` or `[after-merge]` criterion with no prior confirmation; the person reviews it at the end (`[review]` at Merge, `[after-merge]` in Review). An untagged criterion matching `MANUAL_PHRASES` is still denied (`untagged-manual-criterion`).
**Why.** The user stated (2026-11-08) that a criterion needing a person is simply reviewed by that person at the end. Consent at creation was a second, unwanted touchpoint that interrupted them mid-session and blocked unattended dispatched sessions that split a bead. The gate's original reason (bw-jjmt cause 1: manual criteria stranding beads in `dispatch-failed`) is covered by the automate-first deny and by `[after-merge]` no longer blocking the merge.
**Rejected.** Confirm-at-creation (`human-criterion-unconfirmed`, `confirm manual criteria`, `bd-manual-criteria-confirm.js`; removed). Keeping it for `[after-merge]` only: the user's statement covers both tags.
**Accepted cost.** Nothing stops an agent tagging `[review]` to avoid writing a UI test. The check moves to the end: Merge shows every `[review]` criterion; `scripts/metrics/review-history.js` can show whether tagged criteria are growing.
