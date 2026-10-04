# Bead conventions (the shared contract)

[Spec index](index.md) · Rationale:
[decisions/product.md](../decisions/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)
· Source: [v2 §Bead lifecycle](source/technical-design-v2.md#bead-lifecycle),
[§Contention](source/technical-design-v2.md#contention-footprints-and-pools),
[§Polecat formulas](source/technical-design-v2.md#polecat-formulas)

*(partly built — `src/dispatch/conventions.ts` names the labels and keys and
`src/dispatch/footprint.ts` parses and compares footprints; `src/dispatch/eligibility.ts` checks
eligibility; `src/dispatch/launcher.ts` launches and takes over; `scripts/dispatch/handoff.js` writes
the handoff metadata; stall, verify and merge-watch do not exist yet)*

Both backends read and write the same bead state, so moving from lite to Gas City changes
nothing in the data. **These conventions are the contract; backends differ only in what
executes them.** Everything here lives in `bd` (status, labels, metadata) — no side database.

## Lifecycle

Every dispatched bead carries exactly one `dispatch-*` label, set only by the dispatcher (lite:
the extension and its project hooks; Gas City: the pack's orders and formula steps).

| state | bd status | label | footprint held | eligible | leaves by |
|---|---|---|---|---|---|
| Draft | open | `draft` | no | no | human removes the label |
| Eligible | open | — | no | yes | dispatcher launches it |
| Running | in_progress | `dispatch-running` | yes | no | session finishes, stalls, times out, or is cancelled |
| Needs input | in_progress | `dispatch-needs-input` | yes | no | human answers (resume) or takes over |
| Failed | in_progress | `dispatch-failed` | yes | no | human rewrites the bead and clears the label, or takes over |
| Awaiting merge | in_progress | `dispatch-needs-merge` | yes | no | merge detected on `main` |
| Human-owned | in_progress | `dispatch-human` | yes | no | human finishes or hands back |
| Merged | closed | — | released | no | terminal |

Invariants:

- The dispatcher only considers beads with no `draft` and no `dispatch-*` label, whatever
  `bd ready` returns.
- A failed bead re-enters the queue on its own only if retry allows it (default: no retry), and
  releases its footprint only when the human abandons it or clears the label.
- When the bead's merge commit is detected on `main`, the dispatcher closes the bead citing that
  commit, releases the footprint and removes the worktree — **only if the bead was
  `dispatch-needs-merge` (verify passed) when merged**. A merge of a bead in any other state is
  not closed; it is flagged in the attention inbox as "merged, acceptance criteria not confirmed"
  ([verify](#verify)).

## Inbox inputs

Metadata the attention inbox reads ([architecture.md](architecture.md#attention-inbox-bw-dzsp)),
written by the dispatcher, never by the session: `failure_reason` — why the bead went
`dispatch-failed`; `merged_unverified` — the merge commit, set by the merge watcher when a bead's
branch reached `main` without having been `dispatch-needs-merge`. `question` is the handoff key
above. The human's answer to a `question` is appended to the bead's notes.

## Eligibility

All must hold ([v2 §Selection](source/technical-design-v2.md#selection-and-ranking)):

1. returned by `bd ready --json` (open, no open blockers);
2. no `draft` or `dispatch-*` label;
3. declares a footprint, and it overlaps no bead in a held state;
4. its resource pools (`pool:*` labels) have a free slot;
5. has acceptance criteria — a bead without them is flagged for the human, not launched.

Built: `checkEligibility(ready, held)` in `src/dispatch/eligibility.ts` — pure, rules 2, 3 and 5
(rule 1 is the caller's `bd ready` query; rule 4 is omitted, v0 has no pools). It returns
`eligible` beads and, for each ineligible bead, *every* failed rule as a reason (`labelled`,
`footprint`, `overlap`, `acceptance`); an `overlap` reason names the held bead and the two globs.
Missing acceptance criteria also sets `flagged`, so the queue can surface the bead instead of
dropping it. A held bead with no valid footprint blocks nothing (nothing to compare). It does not
compare ready beads with each other: once one launches it becomes held and the next check sees it.

## Launch and takeover

Built: `Launcher` in `src/dispatch/launcher.ts` (wired in `src/extension.ts`).

- **Launch** (`beadweaver.launchBead`), in this order: re-read `bd ready` and `bd list`; refuse
  `not-ready` if the bead is not in `bd ready`; run `checkEligibility` against the held beads
  (refuse `ineligible`, naming every reason); refuse `cap` if the beads labelled `dispatch-running`
  number `beadweaver.lite.maxSessions` (default 2) or more; write `dispatch-running`; open the
  terminal. If opening the terminal throws, the label is removed again.
- **Race guard:** launches run one at a time per extension host, and the re-read happens inside
  that queue immediately before the label write, so a second launch sees the first's label (held
  state, cap count, footprint) and is refused. Limit: two VS Code windows on one repo can still
  race between read and write; `bd` has no compare-and-set on labels.
- **Takeover** (`beadweaver.takeOverBead`): needs a dispatch-* label and a live session terminal
  (the extension only knows terminals it opened this window); focuses it, adds `dispatch-human`,
  then removes the other `dispatch-*` labels. Only `dispatch-running` counts towards the cap, so a
  taken-over bead frees its slot.

## Footprints

- A set of path globs in the bead's metadata. **No footprint, no launch.**
- No reservation table: held footprints are found by querying beads in held states.
- Overlap with a held footprint refuses the launch; paths marked as hotspots serialize.
- After verify, drift widens the footprint to the files actually changed.
- `/plan-epic` already writes a per-bead footprint, but as prose in the description. Lite v0
  needs it machine-readable — the format below.

**Format** (answers v2's footprint-format open question; code: `src/dispatch/footprint.ts`,
names: `src/dispatch/conventions.ts`):

- `metadata.footprint` is a **JSON array of path globs** relative to the repo root, e.g.
  `["src/dispatch/**", "docs/design/conventions.md"]`. Absent, empty, malformed, absolute,
  `..`-escaping or unsupported-syntax entries are refused with a reason — no footprint, no launch.
- Syntax: `/`-separated segments; `*` and `?` within a segment; a whole-segment `**` matches zero
  or more segments. No braces, classes or negation. A glob whose last segment is a plain name
  also covers everything beneath it (`src/dispatch` is the directory); a wildcard last segment
  names files only. Case-insensitive; `\` is read as `/`.
- Two footprints **overlap** if some path could match both (pure check, unit-tested for
  identical, nested and disjoint globs). **v0: any overlap refuses the launch.** The
  `contention.yaml` hotspot schema is deferred, not answered: v2 resolves footprints against
  it and serializes hotspots, v0 has no hotspots.

## Handoff metadata

Written to the bead by the session's last step, for every outcome:

| key | content |
|---|---|
| `outcome` | `done`, `blocked` or `needs-input` |
| `summary` | what was built, a few sentences |
| `question` | required when `needs-input` |
| `tests_touched` | existing tests changed, skipped or removed, each with a reason |
| `handoff` | what was tried, where it got stuck, what's next |
| `ac_evidence` | one entry per acceptance criterion: the test, or the command and its result, that shows it met — or `not met` with why |

**Written by** `scripts/dispatch/handoff.js <bead-id> <file.json|->` (run by the project-local
`/dispatch` command, `.claude/commands/dispatch.md`). It validates, writes nothing unless the whole
handoff is valid, then reads the keys back. Stored as `bd` metadata strings; `tests_touched` and
`ac_evidence` are JSON arrays: `tests_touched` = `[{"test","reason"}]` (reason required),
`ac_evidence` = `[{"criterion": N, "met": true|false, "evidence": "..."}]`. Criteria are the
non-blank lines of the bead's acceptance criteria (list markers stripped; a one-paragraph field is
one criterion) and `criterion` is the 1-based line number; every criterion needs exactly one entry,
and `outcome: done` requires all `met: true`. A bead with no acceptance criteria cannot be handed off.

## Verify

*Refinement of v2: v2's verify is a Gas City formula step; lite gets the same step*
([decision](../decisions/product.md#no-bead-reaches-needs-merge-or-closes-without-verify-2026-10-03-bw-napq)). The session's claim is an input, not a verdict. No bead reaches
`dispatch-needs-merge` — in either backend or merge mode — until verify passes:

1. **Handoff** present and well-formed; `outcome` is `done`.
2. **Acceptance criteria:** `ac_evidence` has an entry for every criterion, none `not met`.
3. **Rerun:** the project's configured build and test commands, run by the dispatcher (not the
   session) in the worktree; pass/fail counts recorded on the bead.
4. **Test integrity:** diff against the base for deleted tests, new skip/only markers, and
   `tests_touched` entries without a reason.
5. **Footprint drift:** changed files vs the declared footprint (warning, widens the footprint).

Any failure sets `dispatch-failed` with the reason on the bead. Limit, stated plainly: a
criterion no test captures rests on the session's evidence plus the human's review at merge;
v2's later `bead-reviewed` formula and disposition advisor are meant to strengthen that.

Built: `verifyBead(id, backend, workspace, {commands})` in `src/dispatch/verify.ts` — the decision
and the recording — and, in `src/dispatch/verifyWorkspace.ts`, the real `VerifyWorkspace`
(`gitVerifyWorkspace`) and the trigger (`verifyFinishedSession`, wired in `src/extension.ts`).

- Adapter: "against the base" is `git merge-base HEAD main` compared with the working tree, so
  committed work, uncommitted edits and untracked files count and `main` moving on does not.
  `run` executes each command through the shell in the bead's worktree
  (`metadata.git_worktree_path`) with a 10-minute limit; on timeout the whole process tree is
  killed and the run fails.
- Trigger: the extension reports a launched session ended when its terminal's command finishes
  (`onDidEndTerminalShellExecution`, needs VS Code shell integration) or its terminal closes,
  once per launch. Verify then runs **only if the bead is still `dispatch-running`** — a takeover
  (`dispatch-human`) or an already-labelled bead is left alone. A bead with no
  `git_worktree_path` raises an error message and keeps its label. Limit: without shell
  integration, a session that exits into an open shell prompt is not seen until the terminal is
  closed, and sessions are only watched while VS Code is open. Closing a terminal on a live
  session verifies a handoff-less bead as `dispatch-failed`.

- Order: the handoff check first. `outcome: needs-input` with a `question` sets
  `dispatch-needs-input` (the question is the reason); any other non-`done` outcome, or a handoff
  that does not parse, sets `dispatch-failed` — and nothing is rerun for a session that did not
  finish. On `done`, checks 2–5 all run and every failure is reported, not just the first.
- Rerun commands come from `beadweaver.lite.verifyCommands` (default empty). **No commands
  configured fails the rerun check**: nothing was rerun, so nothing is verified. Pass/fail counts
  are read from `N passing` / `N failing` (mocha-style) in the output when present; the exit code
  is what decides.
- Test integrity: a deleted `*.test.*`/`*.spec.*` file, or an added `.skip`/`xit`-style marker, fails
  unless `tests_touched` names that file (path or path suffix) with a reason; `.only`/`fit` always
  fails; a `tests_touched` entry with no reason fails.
- Drift never fails; it widens `metadata.footprint` with the exact paths that fell outside.
- Recording: metadata `verify` is JSON `{passed, label, reason?, checks[], at}` (each check has
  `ok`, `detail`, and for rerun the per-command exit code and counts). The new label is added
  before the old `dispatch-*` label is removed, so the footprint stays held throughout, and the
  bead is re-read: a result, label set or widened footprint that did not stick throws.

## Merge mode

*Refinement of v2* ([decision](../decisions/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)).
A setting, per project with a per-bead override; values:

- **`human`** (default). The session stops at `dispatch-needs-merge`: no merge, close, push, or
  edits to other beads. The human merges; the dispatcher detects the merge on `main` and closes
  the bead only if it was `dispatch-needs-merge` (verify passed) — see
  [Lifecycle](#lifecycle). This answers v2's open question "is auto-closing acceptable?":
  yes, behind that condition (user, 2026-10-03).
- **`auto`**. The bead is merged and closed without the human, but only after the same
  [verify](#verify) passes — enforced by a project-local hook, since the global close guard only
  checks that the branch is merged. (Today `/bead` in this repo merges and closes on the
  session's own judgment; dispatched beads do not.) Later, v2's narrow automated refinery (green, in footprint, no
  test changes) decides per bead.

Built: `scripts/dispatch/merge-gate.js`, a project-local `PreToolUse` hook (`.claude/settings.json`)
that denies `bd close <id>` and `bd-merge.js <id>` for a bead carrying any `dispatch-*` label unless
its `verify` metadata has `passed: true`. It gates the mechanism, not the `auto` setting: a human
merging by hand is unaffected, and a bead never dispatched is not gated. It fails open when the
bead cannot be read.

Both use the same labels; switching changes behaviour, not data.

## Hooks and the existing claim conventions

The author's global Claude Code hooks (`~/.claude/hooks/`) already stamp and enforce their own
state: status `in_progress` plus `metadata.claude_session_id` on claim, `git_workspaces` /
`git_branch` for the bead's worktree, a stop guard, a merged-before-close guard, and automatic
worktree cleanup. They serve other projects too and **are not changed** for Beadweaver.

- Dispatch behaviour is implemented as **project-local** hooks and scripts in this repo, wired
  through the project `.claude/settings.json`.
- Claude Code merges global and project hooks: local hooks add, they cannot switch globals off.
  Known interaction: the global stop guard blocks a session that still owns an open bead, which
  a `human`-mode session at needs-merge does. Planned answer: the session hands off with
  `bd-session-release.js`, which releases ownership and records done / remaining /
  verification. The global close guard (merged before close) agrees with v2.
- Any further conflict gets a narrow opt-out in the global hook keyed on project config, as its
  own bead.
- **The extension reads bead data only** — labels and metadata — and never assumes which hooks
  wrote them. The existing Agent badge (`claude_session_id`, see
  [architecture.md](architecture.md)) is the one place it reads a global-hook key today.
