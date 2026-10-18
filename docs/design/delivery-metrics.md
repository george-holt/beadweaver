# Delivery metrics

Epic bw-zttx: the developer running Beadweaver cannot tell where delivery is slow or breaking,
and nothing warns when the process regresses. Dogfood first; a product view for other users is a
later epic. This page gathers the epic's agreed definitions and their Why, per child bead, as
each one lands.

*(partly built)* Sections below are filled in by the child bead named in their heading as it
merges; an unfilled section means that bead has not landed yet.

## Honesty layer (bw-mjrs)

Every delivery metric prints through a shared frame
([scripts/metrics/frame.js](../../scripts/metrics/frame.js)) so a number is never read without the
context that makes it trustworthy:

- **A row carries its value, sample size (`n`), window, a one-line definition and its data
  gaps.** The definition and gaps sit directly beside the value because a developer deciding
  whether to trust a number should not have to go find out what it means or what it misses.
- **A metric with a speed/quality counterpart renders directly beside it** (a row's `pairKey`
  names the other row). Speed numbers read differently next to the quality they cost, and vice
  versa — lead time beside change failure rate, for example, once bw-ypgw wires DORA through the
  frame.
- **n < 5 renders a raw count, not a percentage.** "50%" from one bead out of two reads as a rate;
  "1/2" reads as what it is. Below five samples the frame prints the count form instead of
  computing a rate at all.
- **A completed ISO week is frozen once and never recomputed.** `frame.freezeWeek()` writes
  completed weeks to `~/.beadweaver/metrics/delivery-weekly.jsonl` (or `BEADWEAVER_HOME`'s) under a
  `definition_version`; a later call for the same week+metric — even with a changed definition or a
  different value — is a no-op. A past week's number cannot drift silently because a formula
  changed; a definition change shows up going forward, not retroactively.
- **Storage is local working files plus a git checkpoint** (human decision, 2026-10-18, epic
  bw-zttx): the frozen snapshot lives under `~/.beadweaver` like the rest of this epic's local
  state, and `npm run metrics -- --checkpoint` copies whatever is frozen there into
  `docs/metrics/delivery-weeks.jsonl`, appending only what that file is missing and never rewriting
  a line already committed — so if a frozen number is ever found wrong and the snapshot is edited
  by hand, the fix shows up as an ordinary git diff against history, not an invisible rewrite.

The existing AI-agent rows (`npm run metrics`, epic bw-vayz) and the guard-friction rows (epic
bw-vzgs) are the frame's first consumers: `land rate` (quality) and `h to closed` (speed) carry
through `scripts/metrics/report.js`'s `aiFrameRows()` unchanged from what the report already
prints — the frame's n < 5 rule is new infrastructure for metrics built on it going forward, not a
retroactive change to a report that predates it.

## Deploy log (bw-rnja)

**A deploy is a new installed build of the extension starting to run**: activation, in production
mode, whose build commit differs from the deploy log's last entry. `npm run promote` and
`--rollback` are deploys too — installing a build and starting VS Code on it has the same effect
either way.

**Why the commit hash, not the version:** `package.json`'s `version` has stayed `0.0.1` since the
scaffold (`a2b21da`) — nothing bumps it per release. The commit a build was made from is the only
identity that actually changes build to build, so `esbuild.js` bakes the commit hash and a dirty
flag into `dist/extension.js` at build time (`define: { __BW_BUILD__: ... }`), and
[src/metrics/deployLog.ts](../../src/metrics/deployLog.ts)'s `buildIdentity()` reads it back at
activation.

**The log:** `<home>/deploys.jsonl` (`BEADWEAVER_HOME`, else `~/.beadweaver`), append-only, one
JSON object per line:

- **Activation** (`deployLog.ts`'s `recordActivation`): `{at, commit, dirty, source:
  "activation"}`, written only in production mode, and only when `commit` differs from the log's
  last line — a reload or a second window on the same build logs nothing. `dirty` is the build's
  own working-tree state at build time, carried through so a deploy made from an uncommitted
  change is visible as such later, never silently counted the same as a clean one.
- **Promote / rollback** ([scripts/promote/lib.js](../../scripts/promote/lib.js)'s `promoteTo`):
  `{at, commit, replaces, source: "promote" | "rollback"}`. `replaces` is the commit this deploy
  supersedes (`tool.json`'s own `previousCommit`, the same value); there is no `dirty` here
  because `promoteTo` always builds from a clean temporary checkout of a commit on `origin/main`,
  never the working tree.

**Why a local file, not a bead:** a deploy is a fact about one developer's machine, not about any
bead — unlike [progress.md](progress.md)'s phase/step events, which exist to sync through Dolt so
every backend and machine sees the same bead timeline. Delivery metrics read from this machine's
own `~/.beadweaver`, same as `tool.json` and the project settings beside it.

## Flow metrics (bw-knbh)

*(definitions only — not yet built)* Measures of how work moves through the queue, independent of
deploys:

- **Cycle time** — claim to merge, per bead.
- **Throughput** — beads merged per week.
- **WIP** — beads in any non-terminal dispatch state at a point in time.
- **Wait at Ready to merge** — how long a bead sits `dispatch-needs-merge` before a human merges
  it; this is the queue's own latency, separate from how long the agent took.
- **Merged-not-deployed** — beads whose `merged_commit` is on `main` but not yet reachable from
  any deploy-log commit; the backlog of value that has landed but not shipped.

**Why flow is separate from DORA:** the DORA four (below) describe whether changes reaching
production are frequent, fast and safe; flow describes whether the queue itself is moving work
through at all. A project can be fast and safe on every deploy while beads sit for days at Ready
to merge — flow is what catches that.

## DORA four (bw-ypgw)

*(definitions only — not yet built)* Google's _Accelerate_ research ties four measures to delivery
performance; this project narrows each to what the deploy log and the merge queue can actually
derive, rather than adopting them unexamined:

- **Deploy frequency** — a count of deploy-log entries (any `source`) per week.
- **Lead time for changes** — from a bead branch's first commit (`first_commit_at`, not yet
  recorded — bw-bnak — by the merge queue before it squashes) to the first deploy whose commit is
  reachable from that bead's `merged_commit`. Reported beside merge-to-main time (first commit to
  the squash landing on `main`) so a slow number can be told apart as "slow to land" versus
  "landed fast, deployed slowly." A bead older than bw-bnak has no `first_commit_at`; it falls
  back to claim time instead, and that substitution is itself tracked as a data gap (see the
  Honesty layer, above) rather than silently blended in.
- **Change failure rate** — of all deploys in a period, the share that are a change failure
  (defined next).
- **Time to restore** — from a failing deploy to its restore (defined next).

**Why these four and not more:** they are the published, externally-validated set, so a number
here means the same thing it would in any other write-up about delivery performance — the
alternative, inventing project-specific variants, would make every comparison a re-derivation
exercise.

### `caused_by`

A bug bead may carry `caused_by:<bead>` metadata, naming the bead whose change introduced it. This
is how a change failure (below) is told apart from a bug that was always there, or one some other
change caused: without an explicit link, every bug would have to be assumed either attributable or
not by guesswork, which would make the change-failure rate a story about how carefully bugs happen
to get filed rather than about delivery. A bug with no `caused_by` is **unattributed** — it counts
as a data gap, not as a non-failure; a report that silently dropped it would read as healthier than
the project actually is.

### Change failure, and restore

A deploy is a **change failure** when either:

- it is superseded by a `rollback` deploy, or
- a bug with `caused_by:<bead>` exists whose named bead's work first shipped in that deploy — the
  bug's **found-in deploy** is derived from its `created_at` (the first deploy at or before that
  time).

**Restore** is the deploy that ends a change failure: the next `rollback` deploy, or the next
deploy whose commit is reachable from a fix bead closed against the `caused_by` bug. **Time to
restore** is the gap between the failing deploy and that restore. A change failure with no restore
yet (still open) has no time-to-restore value — it is in progress, not zero and not missing.

## Experience rating (bw-gmcr)

*(not yet landed on this branch)*

## Thresholds and breaches (bw-bfgh)

*(not yet landed on this branch)*
