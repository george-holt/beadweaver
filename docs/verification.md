# Verification discipline

What a session must produce alongside a claim, when a claim needs a second
pair of eyes that shares no context with the first, and which parts of this
are enforced by the system versus accepted as residual risk.

Adapted on 2026-10-01 from the verification discipline of an earlier project
of the same developer, where four errors on one day were each caught by a
different session reading the same material cold, never by the session that
made it. A self-check in the same session would not have caught any of them,
because the check would have run on the same context that produced the error.
The point of independence is not a second opinion; it is a second *context*.

Constraint that shapes every rule here: one developer, no reviewers. A
discipline that doubles every task will be abandoned, so the expensive part
(an independent pass) is reserved for a small, named set of trigger classes,
and everything else costs seconds.

## 1. Three claim kinds, three evidence bars

| claim kind | example | what must accompany it |
|---|---|---|
| **observed** — a fact about durable state | "the spec says X", "the tree view registers 3 commands", "the bead is closed" | a locator: `path:line`, or bead id plus field name, or the command and its output |
| **derived** — a rule applied to observed facts | "this bead is P1 under the tier definitions", "tests pass", "this covers all bd subcommands we call" | the rule quoted verbatim, the inputs cited as observed facts, and the mechanical result (a test count, a query output, a diff stat) |
| **interpreted** — a judgment | "this UI is clearer", "this is the right priority", "the work is done" | labelled as a judgment, with the alternative it was chosen over |

A claim without its accompanying evidence is not wrong; it is *unverified*,
and it is written as such. "UNVERIFIED" is a valid and expected value. What is
never valid is flattening one kind into another: an interpretation presented
as an observation.

### What the claim is *about* is a second axis

"The spec says X" is a legitimate observed claim, and a `path:line` locator
settles it. It settles *that the document says X*. It says nothing about
whether the extension does X.

| the claim is about | example | locator that settles it |
|---|---|---|
| **a document** | "the spec says the tree view refreshes on file change" | `path:line` plus the quoted sentence |
| **the system** | "the tree view refreshes on file change" | a code locator, or a command / test and its output |

A prose citation supports "the design intends X" and never "the system does
X". This is worse than an uncited claim, because an uncited claim is visibly
unverified, while a correctly-cited claim about the wrong proposition looks
rigorous.

**Three shapes this takes.** They read identically in prose, which is why they
are listed rather than left to judgment:

- **Policy versus implementation** — a rule nobody violates because nobody has
  built the thing it governs. A reservation in the spec is not yet a
  constraint on code.
- **Intent versus invariant** — "by construction" asserted where nothing
  enforces it. **The test is "what enforces this?" If the answer is nothing,
  it is intent.**
- **Status versus state** — bead metadata, close reasons and TODOs read as
  proxies for code. An open bead does not mean unimplemented code, and a
  closed one does not mean reachable code. Worktrees share one `.git`, so
  `main` moves under a session that is not watching it.

The common shape is **a rationale read as a status report**. Good
documentation gets cited, and that is exactly what makes it dangerous. For a
claim about behaviour, go find the code that does it.

## 2. The citation requirement (every bead, always)

Every factual claim in a close reason, a checkpoint note, a decisions entry or
a report back to the user carries a locator. Specific shapes, because a
generic "cite your sources" gets rationalized:

- **"X says Y"** → `path:line` and the sentence quoted, or bead id and field
  (`description`, `notes`, `close_reason`). Paraphrase is not a citation.
- **"X is absent"** → the search that established absence: the pattern and
  the scope (`grep -rn registerCommand src/` and its result). An absence claim
  with no search scope is an interpretation.
- **"X was written"** (bd close, bd update, a file write, a config change) →
  the read-back after the write: `bd show <id> --json`, `git remote -v`, the
  file re-read. The writing command's own success message is not evidence; a
  silent no-op prints the same message.
- **"Tests pass"** → the command and the pass/fail counts, in the close
  reason or notes, not the words "tests pass".
- **"Nothing else changed"** → `git diff --stat` against the branch point.
- **"This is blocked / superseded / won't do because P"** → P is an observed
  claim and needs a locator like any other.
- **"X is built"** (a bead adds or changes a capability) → the production
  call path that reaches it: from the extension's `activate()` / a
  contributed command or view in `package.json` down to the new code — not a
  test that calls it directly, since passing proves the code runs, not that
  anything reaches it. If no such path exists yet, that is a legitimate
  state, but it must be named in the close reason *and* filed as its own bead
  before closing.
- **"X was not verified"** (a close reason says a check was NOT run, NOT
  checked, or left for a real window, a real session or a user) → the same
  line names where that check now lives: a bead id that carries it (an open
  bead, or a harness scenario in bw-qjzn), or `accepted residual: <why>`.
  A bare "NOT verified" is a check nobody owns. It resurfaces later as an
  attended run the user has to drive. About 55 of 160 closed beads carried
  one when this was audited ([bw-yvkc](decisions/archive/process.md#a-not-verified-line-names-its-carrier-2026-10-08-bw-yvkc)).
  This stays prose-only on purpose: the close guard reads only branch
  reachability, and teaching a hook to parse free text for "not verified"
  would enforce particular wording, not the actual ownership this rule is
  after.

Cost: seconds per claim. This is the part that is always on.

## 3. When an independent pass is required

An independent pass is a session or subagent that shares no conversational
context with the author, receives only durable state (the repo, the bead
store, the docs) plus the specific claims, and is asked to **falsify** them,
citing or reporting UNVERIFIED. It is not a review of the whole bead; it
checks named claims.

Required for these trigger classes and no others:

1. **Closing a bead on a premise rather than on delivered work** — closed as
   blocked, superseded, won't-do, or "already done elsewhere". The claim
   checked is the premise.
2. **Applying a stated definition across many items** — reprioritizing the
   store, re-tiering, surveys, any "for each of N, decide". The claim checked
   is a *sample*: five items re-derived from the quoted definition alone,
   compared against the pass's placements.
3. **Changes to the trust base** — git or Dolt remote configuration, hooks,
   CI secrets, release/publishing configuration, anything whose failure is
   silent by construction. The claim checked is the read-back, from a fresh
   shell.
4. **A decisions entry that reverses or narrows an earlier decision.** The
   claim checked is that the earlier rationale was read and answered, not
   merely overridden.

Not required for ordinary implementation beads whose acceptance criteria are
tests. There the test suite *is* the independent pass: it shares no context
with the session's reasoning, and it either passes or it does not.

**One automated use, outside these classes (bw-xrxu).** Verify's test-integrity check sends a test removed
from a surviving test file, that no `tests_touched` entry matches by name or path, to a read-only
independent model instead of failing it on the naming technicality. It is a narrow, mechanical
delegation, not a new trigger class: the model is shown the removed and added lines, the acceptance
criteria and the handoff, and passes the removal only with a reason and a citation (a criterion that
requires it, or the replacement test). Skip/`.only` markers and deleted test files are never delegated,
and an unavailable or unsure judge fails the removal as before. The verdict and citation are recorded on
the bead's `verify` record. Residual: the judge can be wrong in the way the author was
([conventions](design/conventions.md#verify), "Independent judge of an unmatched removal").

The pass is spawned as the `independent-check` agent, or run by a fresh
session given the same brief. Expect minutes, on perhaps one bead in five.

## 4. Catching drift from an instruction

Drift is the hardest case: the output is plausible, internally consistent,
and wrong relative to the instruction it was given. The session that drifted
will, if asked, produce a summary that rationalizes the drift rather than
reporting it.

- **Quote, then apply.** Any output that applies a definition carries the
  definition verbatim at the top, and each application names the clause it
  relies on.
- **Make the mechanical parts mechanical.** Every clause a query can check is
  checked by a query, not by reading. Only the genuinely interpretive clauses
  are left to judgment.
- **A deviations section that is itself a claim.** Every derived-class output
  ends with "Deviations from the instruction: …". "None" is a testable claim,
  and the independent pass (trigger class 2) tests it by sampling.

## 5. Enforced, enforceable, residual

| discipline | mechanism | state |
|---|---|---|
| one open bead per session; no silent stop | kit `bd-stop-guard.js`, `bd-claim-guard.js` (`.claude/kit/hooks/`, project hooks) | enforced |
| edits only in the bead's own worktree | kit `bd-claim-guard.js` | enforced |
| close only after merge to `main`, with a clean worktree | kit `bd-close-guard.js` | enforced |
| release only with a written checkpoint | kit `bd-session-release.js` refuses missing fields | enforced |
| no force-push, no rewrite of history pushed to `main`, no visibility change, no publishing (CLAUDE.md "Forbidden regardless of profile") | kit `forbidden-actions-guard.js`, opted in by `forbiddenActions` in `.claude/kit/config.json` | enforced for each rule the config names; deleting a remote branch ref without a reachability check stays prose only |
| an AI turn never spends tokens polling an empty wait; a stuck poll backs off and gives up at 30 min | kit `bd-no-progress-guard.js` (`.claude/kit/hooks/`, project hooks) | enforced |
| citation requirement stated at bead start | `/bead <id>` shows the bead and restates §1, §2, §4 and the trigger classes | enforced when the command is used; a session that starts a bead by hand gets nothing |
| reachability citation before closing a capability bead | §2, "X is built" | prose only; residual |
| a "not verified" line names its carrier or says accepted residual | §2, "X was not verified" | prose only; residual |
| independent pass has a fixed output shape | `independent-check` agent template | enforced by the template's required output |
| independent pass *happens* on trigger classes | — | not gated; a gate on a `verified-by` field would enforce the field, not the verification |
| the pass is *correct* | — | residual |
| an ordinary bead has a wrong premise no test exercises | — | residual |

**Residual risk accepted.** The pass can be wrong in the same way the author
was; a second cold reading lowers correlated error, it does not eliminate it.
Ordinary implementation beads are trusted to their tests. These are accepted
because the alternative, auditing everything, is the doubling that gets
abandoned, and an abandoned discipline protects nothing.

## 6. Shape of an independent pass

The `independent-check` agent takes a list of claims and returns, per claim,
one of:

- `CONFIRMED` with `path:line` or command-plus-output;
- `CONTRADICTED` with the same, and the contradicting text quoted;
- `UNVERIFIED` when nothing was found either way, with the search performed.

It reports evidence, not recommendations, and does not edit. The author's own
reasoning is not among its inputs; the brief names the claims and the paths,
nothing about why the author believes them.
