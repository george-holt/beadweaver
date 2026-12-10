---
description: Plan one epic — its footprint and conflict set, its children and their ordering — checking duplicates and cross-epic shape before anything is created
argument-hint: [short description of the epic]
allowed-tools: Bash(node scripts/gates/show.js:*), Bash(bd create:*), Bash(bd update:*), Bash(bd show:*), Bash(bd list:*), Bash(bd dep add:*), Bash(bd dep list:*), Bash(bd children:*), Bash(bd find-duplicates:*), Bash(bd search:*), Bash(bd types:*), Read, Grep, Glob
---

Plan one epic. What happens between proposing and creating depends on the
**Plan gate**, read first (below): by default **nothing is created until the whole
plan has been shown and confirmed** — this command gathers, checks and proposes,
then asks once.

## The Plan gate

Run, and read the one word it prints:

```bash
node scripts/gates/show.js plan
```

It asks the built `bw` for the effective Plan gate (`docs/design/gates.md`; needs
`npm run compile`). Each mode changes only Step 7:

- **human-before** (the default, today's behaviour): show the plan, **ask once**, create only on a yes.
- **human-after**: show the plan, then **create without asking**, and file the plan for the user to read
  afterwards: label the epic `plan-review` (`bd update <epic-id> --add-label plan-review`) and say in the
  report that it awaits review. A Review surface that lists these is *not built*; until it is, the label
  is the entry.
- **automatic**: show the plan and **create without asking**; no review entry.
- **sampled**, any other output, or a non-zero exit: treat as **human-before** and say so — an unreadable
  gate never loosens itself.

Everything else in this command (duplicate check, judgments, footprints, the demo bead) applies in every mode.

Execution is **trunk-based**: bead worktrees branch from the integration
branch (the repo's main branch: `origin/HEAD`'s target, else `main`, else `master`) and merge back to it one at a time. There are
no epic feature branches, so an epic is a reporting and scheduling grouping —
nothing here creates a branch.

If the project documents its own planning rules (a contention or footprint
file, an epic convention in CLAUDE.md or docs/), read them first; where they
are stricter than this command, they win. Where a project has **shelved**
footprints and say so (see `docs/design/conventions.md` "Footprints (shelved)",
which bw-mafk amends), skip the footprint and
conflict-set asks below (Step 1's file question and comparison, Step 3's
per-child footprint and `metadata.footprint`) and say in the proposal that they were skipped; the
customer-value framing and Step 2's untracked-paths question still apply.
**Shelving does not skip the hotspot ask (bw-cjcj).** Step 3 still asks, for each child, which
*hotspot files* it will likely edit (a short list, not a full footprint), records them on a
`Hotspots: <paths>` line in the description, and labels every group of children that
share one with a size-1 `pool:plan-<epic>-<n>` (Step 3 item 2). It never writes `metadata.footprint`
and never gates launch: the pool label is scheduling advice only (bw-mafk).

## Current state

!`echo "--- open epics ---"; bd list --type epic --json 2>/dev/null | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{for(const e of JSON.parse(d||'[]'))console.log(e.id+'  '+e.title)}catch(e){console.log('(could not list epics)')}})"`

## Step 1 — Customer framing, footprint and conflict set

Before footprint: ask **who is this epic for, and what can they not do today
that it fixes?** Record the answer in the epic's description, as its
**first paragraph**, under a fixed, parseable label — the same way
`Untracked paths:` is recorded in Step 2, but first so `customerValueOf()`
(`src/dispatch/conventions.ts`), and anything built on it (the sling preview,
the decision screen), can read it without scanning the whole description:

```
Customer value: <who it's for, and what they can't do today that this fixes>
```

If this epic genuinely has no customer-facing problem (internal tooling,
dispatcher mechanics, a process change with no end-user-visible effect),
still open the description with the label, but say why there is none —
not a bare assertion:

```
Customer value: none -- <why there is no customer-facing problem here>.
```

Do not ask for the epic's judgments (value, flywheel, size) yet: they are asked
**after the children are planned**, in Step 7 (bw-hkvs), so the user judges with
the plan in front of them.

Then ask which files and directories the epic will touch. Be concrete —
module paths, not areas.

Compare that footprint against the other open epics above (their
descriptions and their children's recorded footprints). Report the new
epic's conflict set: for each overlap, name the file and the epic.

**Overlap does not block creation.** It is scheduling information, not a
correctness problem — two overlapping epics simply should not run at the
same time. State it plainly so the user sees the throughput cost, and move
on.

**Never express contention as a `blocks` edge** — see step 3.

Caveat to state where relevant: an epic or bead showing an empty conflict
set may be **unspecified** rather than clear, if it names no files.

## Step 2 — Paths git cannot see

Footprints derived from tracked files **cannot see** untracked or
out-of-repo state — local config, generated data, anything gitignored.
Concurrent edits to those produce **no git conflict and a real semantic
one**.

So ask outright: **does this epic write any untracked or out-of-repo file?**
Record the answer in the epic's description under an `Untracked paths:`
line, even when the answer is none — a recorded "none" is checkable later,
an omission is not.

## Step 3 — Children, ordering and intra-epic overlap

Propose the child beads. For each: title, one-paragraph description, **its
own file footprint**, and acceptance criteria.

**Record each child's footprint twice** (Step 7 has the exact form): as a
`Footprint: <paths>` line in its description, for the user, and as
`metadata.footprint`, a JSON array of repo-relative paths/globs
(e.g. `["src/dispatch/foo.ts","src/dispatch/**"]`), so `footprintOf` (bw-mafk.2)
reads a structured value instead of parsing prose.

**Write each acceptance criterion as one line: what is true first, how it is
checked second** (`docs/design/criteria-language.md`; decision "Acceptance criteria are
written for the human reader first", bw-cwtp). The person approving at Merge reads the
claim, so it comes first, in plain words about what a user sees or does (a screen, a
button, a message, a command, a state a bead reaches). The check follows after
" Checked by:":

```
<what a user sees or does, in plain words>. Checked by: <test, command or evidence>.
```

It stays **one line**, never wrapped and never a second line for the check: the criterion
number is the count of non-blank lines (`criteriaOf`), and handoff evidence, review approvals
and the decision page all key on it. Keep file paths and code names in the check, not the
claim; a claim about an internal structure names the user-visible consequence next to it.
Before showing the plan, read each criterion with only the title beside it and ask the five
questions in the rubric (`docs/design/criteria-language.md` "The rubric"); rewrite any that
fail.

**Every acceptance criterion names the command, test or harness scenario that
checks it** (e.g. `npm test -- --grep "..."`, a `bd` query and its expected
output, a named harness scenario), in its "Checked by:" part. A dispatched session works with no user at
the keyboard and cannot click, so a criterion like "in a real window ..." or
"a user clicks ..." is not checkable by it. Such wording is allowed **only**
on a criterion that starts with `[review]` (a prefix, after the number). If a
criterion cannot name its check, rewrite it until it can, or mark it `[review]`.

**Do not write the routine rules into a criterion.** "No new failures compared with main",
"the kit is reinstalled" and "the spec page is updated" apply to every bead and are stated once,
in the done section of `.claude/kit/POLICY.md` ("Routine rules for every bead"). Write a
criterion for what is specific to this bead. Where a bead's own claim is that a suite passes
(its purpose, not the routine), write "no new failures compared with main", never
"`npm test` exits 0": a test already red on `main` is not the bead's to fix, and the merge
queue's main baseline (`src/dispatch/mainBaseline.ts`, bw-eptd.9) parks a bead whose only
failures are `main`'s own (bw-jbnb.6).

**Titles, descriptions and handoff evidence say it plainly too.** A title names what a user can
now do or see, not the files or functions changed. A description opens with the problem for the
user in a sentence or two, then the detail. A handoff `ac_evidence` entry's `evidence` is one
plain sentence stating the verdict, and its `points` are short sentences, one fact each, each
naming the command and exit code or the `path:line` it rests on.

**`[review]` means a user JUDGES the result, not that a user drives the run.**
A `[review]` criterion is one only a user can judge (watch a recording, approve
a result). It may sit on **any bead whose session can produce the evidence by a
named command before merge**, and it is **judged at Merge**: the user's Merge
is the approval. Producing the run, the screenshots and the recording is
scripted work the bead's session does itself, by a **named command** (an npm
script in the style of `npm run demo:ask` / `npm run demo:capture`, which
drive a real VS Code instance and screenshot it). Never
word it so the session must sit at a window ("a user has viewed
it in a real window") -- that reads as "the session cannot do this" and gets
the bead released.

**A `[review]` criterion asks one yes/no question and says what yes and no look like**, on
one line:

```
N. [review] <one yes/no question>? Yes if <what yes looks like>. No if <what no looks like>. Evidence: <`command`> produces <artifact>.
```

The question is one the user can answer by looking at the evidence, not "does it look right".
Yes and no name what the user sees in it. Worked example (bw-uvke.24 #3):

- Before: `[review] The Review row is clear and the flow makes sense` (no question, no yes, no
  no: the approver rebuilds the intent from the code).
- After: `[review] Can the user tell from the Review row alone whether a bead is waiting on the user? Yes if the row says "Waiting on the user" with an action button for a bead that needs the user, and shows neither for one that does not. No if two beads in different states look the same, or the row needs the bead panel to be understood. Evidence: npm run demo:capture produces the screenshots.`

Name the parties "the user", "agent" and "Beadweaver" in the question, never "you"
(`docs/design/conventions.md` "Naming the parties").

**Order of checks: automate first, then `[review]`, then `[after-merge]`.**
Try to automate a check first (a named UI scenario via `createDemoRun`/extest, an
`npm run demo:*` script, or an integration test). Only a check a person must
judge before merge becomes `[review]`; only a check that cannot run before the
merge (it needs the merged result) becomes `[after-merge]`. A tagged criterion needs
no confirmation to write: the person reviews it at the end. **A check possible only after merge is an
`[after-merge]` criterion on the child bead** (the merge queue keeps the bead
open in Review until the user says Done or Didn't work); it no longer goes on
the epic. A check possible only after *release* (publishing, which this repo
does not do without an explicit ask) still goes on the epic (Step 4).

**Every child gets a time estimate, in minutes** (`bd create --estimate <minutes>`,
stored as `estimated_minutes`), so anything sizing work against the time left can
tell a quick bead from a long one. Show it with the child and **say how you
arrived at it**: one line naming the basis (e.g. "similar to bw-xxxx, which took
~40 min", "two files, one new test: ~30 min wall-clock"). It is wall-clock minutes
for a dispatched session, not effort-days. Never default it or write 0: if you
cannot ground an estimate, ask the user rather than guess.

Then two checks, both reported:

**1. Ordering — `blocks` edges for correctness constraints only.**

```bash
bd dep add <later-bead> <earlier-bead> --type blocks
```

A `blocks` edge means *B cannot be correctly built or measured until A
lands*. A preference, a priority, or "it would be easier afterwards" is not
that.

> **Refuse an edge whose justification is "these touch the same file", and
> say why.** Same-file is a merge-time scheduling fact, not a correctness
> dependency. Encoding it as `blocks` makes workable beads unclaimable and
> makes `bd ready` lie about what is startable.

The bar is high: most prose that reads like ordering ("do X, then Y") turns
out to be preference, not a real dependency.

**Hotspot files (footprints shelved).** Where footprints are shelved, name for each child only
its likely *hotspot files*: files `git log` shows are conflict-prone, every spec page under
`docs/design/`, and shared code the epic's other children also touch (for the Checks view:
`backgroundRunsModel.ts`, `backgroundRunsTree.ts`, `extension.ts`, `dispatch.ts`, `store.ts`,
`dispatchGraphModel.ts`). Put them on a `Hotspots: <paths>` line in the child's description
(the line may say `Hotspots: none` — a recorded "none" is checkable). Do not set `metadata.footprint`.
Item 2 below then runs on these lists instead of footprints.

**2. Intra-epic overlap.** List every pair of children sharing a file (a hotspot file, when
footprints are shelved). These
conflict at merge even when correctly ordered. Report them as a dispatch
note — they are enforced by a size-1 plan pool (below), **not** by adding
edges. Serial merging alone does not prevent the rebase conflict. Where two children are genuinely the same work, propose merging the
beads instead; where they are changes running in opposite directions (one
adding, one removing), keep them separate.

For each overlapping group not already ordered by a `blocks` edge, label
every child in that group with a shared `pool:plan-<epic>-<n>` label (`<n>`
numbering the groups within this epic, e.g. `pool:plan-ajwn-1`). This makes a
size-1 pool: the beads that carry it run one at a time — the pool is held from
start until the bead lands on main (`poolOccupancy`,
`src/dispatch/eligibility.ts`), so the next one starts from a main that
contains it — and the overlap that
can't be expressed as a correctness dependency is still enforced at launch
instead of only surfacing at merge. No matching entry in `beadweaver.pools`
is needed — an undeclared `pool:plan-*` name defaults to size 1 (`readPools`,
`src/dispatch/preferences.ts`, bw-sstr.1); add one yourself only when a group
needs a larger pool than 1. A child that shares no hotspot with a sibling gets no pool label
and runs alongside the others. The label is advice for scheduling, never an eligibility gate
(bw-mafk): nothing is added to `eligibility.ts`.

## Step 4 — The demo artifact

**The last child is a bead producing a user-point-of-view demo of the
user-visible change** — a script, screenshots, a short recording, or a
walkthrough showing what a user can now do that they could not before. A
test is not a demo; a metric is not a demo; **a demo that only shows the UI
working, with no stated customer problem it resolves, does not satisfy this
rule.** The demo bead's own acceptance criterion names the customer problem
it shows solved — the one recorded in the epic's `Customer value:` line
(Step 1), not a new or vaguer restatement of it. It is blocked by the
children whose work it demonstrates.

**Exemption:** an epic with no user-visible change (internal tooling). When
exempt, **record the exemption on the epic** in its description, stating why
there is no customer-facing problem being solved — not just "internal
tooling" with no reasoning:

```
Demo-artifact rule: EXEMPT -- <why there is no customer-facing problem here, not just "internal tooling">.
```

This normally restates or extends the epic's own `Customer value: none --
<reason>` line from Step 1, rather than inventing a different reason, so a
user closing the epic later sees why no demo bead exists rather than
assuming one was forgotten.

## Decisions for this epic

Read `.claude/kit/DECISIONS.md` (source `kit/DECISIONS.md`). Apply its test and Kind list to
the epic and propose the epic's central decisions, in its entry format, to be written with the
epic. Usually a few, often none. Child beads do not write decisions; they stop and ask. The
epic's close reconciles the entries.

## Step 5 — Cross-epic dependencies: ask about shape first

If the plan needs this epic to depend on a bead in another epic, do not just
add the edge. Ask:

> This needs `<other-epic>`'s `<bead>`. Before adding a cross-epic edge:
> does that prerequisite actually belong in a different epic from where it
> sits — or would a small foundation epic holding it, running first and
> blocking both, be the better shape?

Add the edge only if the user declines both, and record their one-sentence
reason in the epic's description. Check whether a proposed edge is a real
dependency or an artifact of where beads happened to be filed.

## Step 6 — Duplicate check before creating anything

**Before creating the epic or any child**, check each proposed title against
existing beads:

```bash
bd find-duplicates 2>/dev/null | head -40
bd search "<key words from the title>"
```

**Warn, never hard-block.** Print the likely matches with ids and titles, and
ask for an explicit go-ahead. Do not refuse the create — similarity scoring
false-positives, and a guard that cries wolf gets worked around.

## Step 7 — Judge, show the plan, confirm, create

**First the epic's three judgments** (bw-1wr.13, bw-hkvs; keys and scale in
`docs/design/conventions.md` "Judgment keys"), now that the children, their
estimates and the demo bead are planned. Children inherit the epic's judgments
unless a child carries its own. If the epic already exists and is being re-planned,
and its stored `judged_children` no longer matches its children, say its judgment
is stale and offer a re-judge.

- **Value** (`rank_value`, 1-5): how much it is worth to its end user. Asked of
  the user; **never fill in value yourself**.
- **Flywheel** (`rank_flywheel`, 1-5): how much it speeds up future work. Asked of
  the user; **never fill in flywheel yourself**.
- **Size** (`rank_size`, 1-5; 5 is the biggest): **you propose it**, from the
  summed time estimates of the children just planned, and the user accepts or
  changes it. Bands for the sum, in minutes: up to 60 is 1; over 60 to 150 is 2;
  over 150 to 300 is 3; over 300 to 600 is 4; over 600 is 5. Give a one-line reason
  with the number, e.g. "Size 3: five children summing to 210 min." Ask the user
  to accept it or give their own 1-5.

What is stored for size: if the user **accepts** the proposal, write it as
`rank_size`; if the user **changes** it, write their number as `rank_size` (the
same key either way, no marker); if the user **does not know**, leave `rank_size`
unset so the measured default applies. In **human-after** and **automatic**
nobody is asked, so write no judgment at all: `rank_value`, `rank_flywheel` and
`rank_size` stay unset (unjudged; size takes the measured default), and say so in
the report. "Don't know" on value or flywheel likewise leaves that key unset: never write a guess or a 3.

Show in one block, with the three judgments (each a number 1-5 or "unjudged",
size with its reason) next to the children so the user can decide whether to run the epic now or wait; the
footprint, conflict set and untracked paths; every
child with footprint, acceptance criteria and time estimate (with its basis); every proposed `blocks` edge
with its correctness justification; the demo bead or the recorded exemption;
duplicate-check results. In **human-before**, ask once; in **human-after** and **automatic**, go on to create.

Only then (after the yes in human-before; straight away otherwise) create — epic, then children, then edges:

```bash
bd create --type epic --title "<name>" --description "<...>" --metadata '{"rank_value":<1-5>,"rank_flywheel":<1-5>,"rank_size":<1-5>,"judged_at":"<ISO-8601 UTC now>"}'
#   --metadata writes rank_value, rank_flywheel, rank_size and judged_at (judged_at only if at least one
#   was judged). Leave out any key the user did not know: unset reads as unjudged.
bd create --type task --parent <epic-id> --title "..." --description "..." --acceptance "..." --estimate <minutes> --metadata '{"footprint":["<path-or-glob>","..."]}'
#   ... one per child, demo bead last. --metadata sets metadata.footprint; the description also carries "Footprint: <paths>" ...
#   Footprints shelved: leave --metadata out, put "Hotspots: <paths>" in the description, and add
#   --labels pool:plan-<epic>-<n> to each child in a group sharing a hotspot (none for the rest).
bd dep add <later> <earlier> --type blocks
# once the children exist, record which children the judgment saw (sorted, comma-joined ids),
# so a later change to them flags the judgment stale:
bd update <epic-id> --set-metadata judged_children=<child-id>,<child-id>,...
```

Read back (`bd children <epic-id>`, `bd dep list <id>` for each edge) and
report the ids.

Closing the epic itself is not part of this command: agents close child
beads, but whether an epic closes is the user's call.
