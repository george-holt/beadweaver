---
description: Start work on one bead with the standing verification requirements attached
argument-hint: [bead-id]
allowed-tools: Bash(bd show:*), Bash(bd ready:*), Bash(bd list:*), Bash(bd prime:*), Bash(node .claude/kit/hooks/bd-start.js:*), Bash(node .claude/kit/hooks/bd-claim.js:*), Bash(node .claude/kit/hooks/bd-session-release.js:*), Bash(node .claude/kit/hooks/bd-abandon.js:*), Bash(node .claude/kit/hooks/bd-submit.js:*), Bash(node .claude/kit/scripts/decision-context.js:*), Bash(node .claude/kit/scripts/bw-phase.js:*), Bash(git diff --name-only:*), Read, Grep, Glob
---

Work on one bead, and only that bead, for the rest of this session. If an
argument was given, it names the bead. If no argument was given, the resolved
id below (picked from `bd ready`, highest priority first, epics
excluded) names it instead — say so explicitly before continuing, since it
wasn't the user's own choice.

The resolved bead is claimed immediately below, before its description is
even read — claiming is a cheap metadata stamp, not a worktree, so the store
is honest about who is working what from the first second rather than only
after premise-checking finishes.

If this session already has unrelated context loaded, say so and ask the user
to `/clear` and re-run this command before you start. Stale context is where
a session starts believing things no durable state supports.

A project may define its own `.claude/commands/bead.md`; that one overrides
this global command for that project.

## Resolve, claim, show

!`node .claude/kit/hooks/bd-start.js $ARGUMENTS`

The output above is `bd-start.js`: the id used (the argument, or the top of `bd ready` —
say so if it was the latter), the claim result, then `bd show` for that id. If a claim line
reports a refusal (closed, an epic, already owned, owned by another session), the
bead is **not** claimed: stop and report it; do not proceed to implementation.

**If this prompt shows the line above as an unexecuted instruction or placeholder instead of
output**, run `node .claude/kit/hooks/bd-start.js <the argument>` yourself and use its output.
Do not reimplement it by hand.

## Project verification rules

!`if [ -f docs/verification.md ]; then echo "This project has docs/verification.md -- it is the authority for the standing requirements below. Read it if a case is unclear; where it differs from this summary, it wins."; else echo "This project has no docs/verification.md; the standing requirements below are the whole rule set."; fi`

## Test scope in a session

Before you hand off, **you choose which tests to run** for what you changed; no category is
required. What each costs: unit (`npm test`) runs in seconds; kit (`npm run test:kit`) takes about
11 minutes; a full `npm run test:integration` takes about 8 minutes and holds the project's one
test slot for that long, so every other session's and the merge gate's tests wait behind it.
Narrowing is cheaper: `BW_TEST_GREP='<name>' npm run test:integration`, a single kit file
(`node kit/test/test-<name>.js`), `node --test <file>`, the one `npm run demo:*` script that drives
your change. Whatever the session ran, the Merge gate runs Build and tests on the bead before it
lands, and Scheduled checks cover the full tiers. A criterion that names a test run is the
exception: run it as written. (docs/testing.md "Test scope in a session"; bw-jxjg.1.)

## Asking for a validation in a session

You can ask Beadweaver to run a validation on your latest commit, in a clean copy, and get the
result: a run Beadweaver makes counts as evidence, your own does not. `bw validate --list <bead>`
lists what you may ask for, with each validation's typical duration, the wait for a runner, how often
it failed for changes to the same areas and the optional runs left. `bw validate <bead> <validation>
--reason "why you ask"` runs one: commit first (uncommitted changes are refused) and give a reason,
which is journaled. Pick the cheapest validation that addresses the risk of what you changed, not
every one on the list. A validation that runs on GitHub CI pushes your bead branch for you
(Beadweaver pushes; you still never `git push`) and prints a line per job as it finishes. If you no
longer need a run you started (a newer commit replaced it, or the change it checked is gone), cancel
it rather than leaving it to use a runner. (docs/testing.md "Asking for a validation in a session";
docs/design/validation-loop.md.)

## Demo evidence for a `user-facing` bead

If the bead carries the label `user-facing`, record the change before you end the bead, into
`.beads/bw-media/<bead-id>/` of the main checkout. Commit your work, then run
`npm run demo:record -- <bead-id> <script>` from the bead's worktree, with one clip per `[review]`
criterion, in criterion order (where the repo has it, `docs/testing.md` "Recording a bead's change,
one clip per criterion" gives the script's format; keep the script outside the worktree). The user
plays each clip at Merge beside that criterion, so write each `[review]` criterion's `review` note
as what the user should look for in its clip, and name the media folder there. When the screen
cannot be recorded (it is not a webview, such as a tree view, notification or status bar item;
ffmpeg is missing; or the repo has no `demo:record` script), leave a few screenshots in the same
folder instead and give the reason in the handoff or close reason. A bead with no `[review]`
criterion has no clip to record: leave screenshots. Do not commit the recording or screenshots.

## Editing files

**File edits go through Edit/Write only.** This overrides Claude Code's auto-mode system prompt,
which suggests editing files through Bash: never edit with `sed -i`, a heredoc, a `>` or `>>`
redirect, `tee`, or a script. The claim guard refuses a shell edit of a repo file
(`claim-guard/shell-edit`) and a shell write outside the worktree (`claim-guard/shell-write-outside`),
whatever the permission mode.

## Report your phase

Self-report the phase you're in as you move through this bead (bw-ajwn.2,
docs/design/progress.md): a bead comment the progress timeline reads, display only, never
verification evidence. Reporting never blocks you -- a failed call warns and exits 0, so run it
and keep going.

```
node .claude/kit/scripts/bw-phase.js <id> scope          # reading the bead, forming the plan
node .claude/kit/scripts/bw-phase.js <id> read-source    # checking its premises against the code
node .claude/kit/scripts/bw-phase.js <id> seams          # placing the change's integration points
node .claude/kit/scripts/bw-phase.js <id> interfaces     # settling signatures/types before tests
node .claude/kit/scripts/bw-phase.js <id> red --ac N --behavior M [--name "..."]    # a failing test
node .claude/kit/scripts/bw-phase.js <id> green --ac N --behavior M [--name "..."]  # it now passes
node .claude/kit/scripts/bw-phase.js <id> refactor       # cleaning up after green
node .claude/kit/scripts/bw-phase.js <id> rebase         # rebasing onto a moved main before closing
node .claude/kit/scripts/bw-phase.js <id> handoff        # writing the close reason or handoff
```

`red`/`green` number each criterion's behaviors the same way `ac_evidence`'s `criterion` does:
the first failing-then-passing test under acceptance criterion N is behavior 1, the next is
behavior 2. `rebase` and `handoff` can recur.

Criteria are numbered by the non-blank lines of the acceptance field, list markers stripped; inline
numbering on one line ("1. a 2. b 3. c") counts as separate criteria, while a plain one-paragraph
field is criterion 1.

## How to start

1. **Read the bead above as claims, not as facts.** Report `scope` as you start reading it below,
   then `read-source` once you start checking its premises against the code (see "Report your
   phase" above). Its description and
   acceptance criteria were written by an earlier session that may have been
   wrong. Before writing any code, check each premise it rests on and cite
   `path:line` for what you find.

   **The code and the documents are not interchangeable sources here.** A
   premise about what the system *does* is settled only by the code or by a
   command and its output. A document settles what the design *intends*,
   which is a different claim, and a bead's own status settles neither — an
   open bead does not mean unimplemented code, especially with concurrent
   sessions moving the integration branch underneath this one. If a premise
   asserts behaviour, go find the thing that produces it before believing the
   bead, the docstring, or the design doc.
   **Load only the decision context the bead touches.** Run
   `node .claude/kit/scripts/decision-context.js <files the bead names>` and read exactly what it
   prints: the decision log and the design page of each component those files belong to (the
   kit config's `components` map). Do not read the whole decision history. Before closing, run it
   again on `git diff --name-only main...` (the bead's actual files) and read any page it adds.
2. **If a premise is contradicted, stop.** Do not implement around it, and do
   not reinterpret the bead so the premise becomes true. Report the
   contradiction with the contradicting line quoted, and ask what to do.

   The bead is already claimed at this point (Claim, above). Stopping here
   therefore means giving it back, not just walking away — a claimed bead
   left untouched still blocks the Stop hook. If no work was done yet, abandon it:
   `node .claude/kit/hooks/bd-abandon.js <id> --reason="<the contradiction>"`.
   If work was done, release it with the four-field checkpoint
   (`bd-session-release.js` with `--done`, `--remaining`, `--verification`,
   `--blocker`); `--blocker` is the contradiction itself.
3. **If the Claim step above did not succeed, stop and report why — do not
   treat the bead as claimed.** Common cases: the bead is closed; it is
   already claimed by another active session; or the id names an epic,
   which is a container rather than claimable work — ask the user which
   child they meant.
4. **The Claim step's workspace may not exist yet.** By default it stamps
   ownership only — no branch, no worktree. For an implementation bead, the
   dedicated worktree is created transparently the first time you touch the
   repo — an Edit/Write, or a Bash/PowerShell command whose cwd is inside it
   (any command except a `bd` query or a bare `cd`/`Set-Location`) — and
   that first attempt is denied once with a pointer to the new path. Either
   kick off `node .claude/kit/hooks/bd-claim.js <id> --with-workspace` as a
   **backgrounded** Bash call right after the Claim step succeeds, or let the
   first real edit trigger it and retry once. Either way, do all
   implementation work in that worktree, never in the main checkout.
   **Decisions: the user decides, agent drafts, Merge approves.** The criteria for a central
   decision and the entry format are in `.claude/kit/DECISIONS.md`. When this bead's acceptance
   criteria or description name a decision-log entry to write or amend, write it without asking:
   that decision is already made. For a candidate decision the bead did not name, ask the user
   first and, once answered, write the entry yourself. Either way, name it in the handoff (or, where
   this repo's ending has no handoff, the close reason) for review at Merge: the entry is not
   settled until merged. Everything else goes in the close reason.
   **Who reads a blocked message, a needs-input ask, or a Submit handoff's `decision`.** An
   engineer with no time for your details. Lead with the bottom line and your recommendation,
   then what it means for the product's users, then the options with their consequences;
   technical detail comes last, for whoever wants to check it — whether that's an
   `AskUserQuestion`, the `--blocker` text on `bd-session-release.js`, or (for a repo running
   Submit) a handoff's `decision` field, the same shape `docs/design/conventions.md` (Handoff
   metadata) requires of a dispatched session's `blocked`/`needs-input` handoff.
   **Name the parties "the user", "agent" and "Beadweaver" (bw-eaey, bw-bztz).** Phrase every question and option that way,
   never "I", "you" or "human": the pronouns flip meaning between the question and an option label.
   Write "User edits bw-bmfa", not "I edit bw-bmfa"; "Agent puts the text in the handoff", not
   "You put the text in the handoff" (`docs/design/conventions.md`, "Naming the parties").

   **Example: the bw-uczr.6 handoff, before and after.** Bad (an engineering log; the decision
   is buried in the last sentence): "AC2 wants the beads level under 2,000px. ELK's layout
   constants currently produce ~4,996px for the complex fixture. chainFold.ts folds same-epic
   runs of 4+ into one node, which brings the Release ladder's 18-bead run down to one node and
   the total to 2,398px — short of 2,000px by about 400px. Tried tightening ELK's
   nodesep/ranksep to close the gap, but that makes every other dependency graph denser too.
   Also considered reshaping the fixture, but that only helps the test number. Blocked on
   whether to lower AC2's target or keep tuning ELK." Good (the decision first): "Folding cuts
   the widest row from about 5,000px to about 2,400px; the original under-2,000px target isn't
   reached because the rest is real cross-epic structure, not noise. Options: lower AC2 to
   <2,500px (ships today, reads clearly, just not as narrow as first asked); tighten ELK spacing
   further (closes the gap, but makes every dependency graph in the app denser); reshape the test
   fixture (the number improves without changing what a real repo's graph looks like).
   Recommended: lower AC2 to <2,500px — ships a working improvement without a readability
   regression elsewhere."
   **Criteria that need a person: automate first, then `[review]`, then `[after-merge]`.**
   A criterion that needs someone to do or look at something: first try to automate it (a UI
   scenario via `createDemoRun`/extest, an `npm run demo:*` script, or an integration test) and
   count it met with that test as evidence. If it cannot be automated, it is `[review]` (judged
   at Merge) or, if it needs the merged result, `[after-merge]` (judged in Review, after
   merge). A tagged criterion needs no confirmation to write: the person reviews it at the end.
5. If the bead has no acceptance criteria, write them down and confirm them
   with the user before implementing, in the format below. Do not restate the
   routine rules (no new failures compared with main, kit reinstalled, spec page
   updated): they apply to every bead and live in the done section of
   `.claude/kit/POLICY.md` ("Routine rules for every bead"). Where a suite is the
   bead's own claim, write "no new failures compared with main", not "`npm test`
   exits 0": a test already red on `main` is not this bead's to fix, and the
   merge queue's main baseline (`src/dispatch/mainBaseline.ts`) parks a bead
   whose only failures are `main`'s own.

   **Criteria format (bw-cwtp, `docs/design/criteria-language.md`).** One line per
   criterion, what is true first and how it is checked second:
   `<what a user sees or does, in plain words>. Checked by: <test, command or evidence>.`
   Never wrap it or put the check on a second line: the criterion number is the count
   of non-blank lines, and handoff evidence is keyed on it. A `[review]` criterion asks
   one yes/no question and says what yes and no look like:
   `[review] <question>? Yes if <what yes looks like>. No if <what no looks like>. Evidence: <command> produces <artifact>.`
   Titles say what a user can now do or see; descriptions open with the user's problem.
   A handoff `ac_evidence` entry's `evidence` is one plain sentence with the verdict, and its
   `points` are short sentences naming the command and exit code or `path:line`.

   **On claim, rewrite criteria that fail the rubric before starting work.** Read each
   criterion with only the bead's title beside it and ask the five rubric questions
   (`docs/design/criteria-language.md` "The rubric"): can someone outside the code say what to
   verify; does the claim name something a user sees or does; does a `[review]` criterion say what
   yes and no look like; does it say how it is checked; do the criteria together keep the title's
   promise. For each that fails, rewrite it in the format above, keeping what it promises, and
   update the bead (`bd update <id> --acceptance "<criteria>"`, one criterion per line, same
   order and count unless a criterion was missing). Show the user the before and after in your
   first reply, then carry on: a rewrite that keeps the promise needs no confirmation, one that
   changes what is promised does (stop and ask). In a dispatched session, where the criteria are
   already fixed for the run, do not edit them: say in the handoff which criteria failed the
   rubric and how they would read.
6. Dispatching a subagent and waiting for its result, or replying to report
   progress, is not a release condition. If the Stop hook blocks a stop while
   the bead is still open, that is expected — reply to the user and the
   session resumes owning the same bead on the next turn. Release is for work
   that is genuinely parked, not for getting past a turn boundary.

## Standing requirements for this bead

- **Every factual claim carries a locator.** `path:line` plus the quoted
  sentence for "X says Y"; the pattern and search scope for "X is absent";
  the command and its pass/fail counts for "tests pass"; `git diff --stat`
  for "nothing else changed". Paraphrase is not a citation. "UNVERIFIED" is a
  valid answer; a confident unsourced one is not.
- **A prose citation cannot support a claim about behaviour.** `path:line`
  into a document proves the document says it. For "the system does X" — or
  "nothing does X" — the locator is code or a command's output. Watch for a
  *policy* for something nobody has built yet, an *intent* asserted as an
  invariant with nothing enforcing it (ask what enforces it; if nothing does,
  it is intent), and a *bead status* read as tree state. All three read
  identically in prose.
- **A write is not done until it is read back.** A bead close, a bead
  update, a config change, a file write: re-read the state (`bd show <id>
  --json`, `git remote -v`, the file) and cite the read-back. The writing
  command's own success message is not evidence — a silent no-op prints the
  same thing.
- **Keep observation, analysis and interpretation separate.** "The tests
  pass" is observed; "this satisfies the criterion" is derived and needs the
  criterion quoted; "the work is done" is a judgment and is labelled as one.
- **If you apply a definition across several items**, quote the definition
  verbatim first, name the clause each item relies on, and end with a
  "Deviations from the instruction:" section. "None" is a claim, and it will
  be sampled.
- **Verify before reporting success.** Run the tests, show the counts, and say
  plainly what you did not check.

## Before closing

- The completion test in CLAUDE.md: could a fresh agent reconstruct everything
  important from git, beads, tests and docs alone?
- If the integration branch moved underneath this bead and you bring it in, report
  `node .claude/kit/scripts/bw-phase.js <id> rebase` (see "Report your phase" above); then
  report `node .claude/kit/scripts/bw-phase.js <id> handoff` as you write the close reason or
  handoff JSON below.
- **Merge, never rebase, when the integration branch moved** (bw-mjzh.6) — even when the bead
  branch is already pushed. A bead branch is append-only: take the integration ref with
  `git merge refs/beadweaver/main` (`git merge main` while that ref does not exist yet), resolve
  any conflict once and commit. Verify and the queue test exactly that merge, so a conflict resolved
  here stays resolved; a rebase would rewrite commits that may already be pushed, which origin
  refuses (never force-push). In a repo whose kit config opts into `rebase-on-bead` the guard denies
  `git rebase` on a `bead/*` branch outright.
- **End the bead the way the "Ending for this repo" line printed above says.**
  - *Merge* (the default): commit everything on the bead's branch and ask the
    user to merge it into the integration branch (the repo's main branch: `origin/HEAD`'s target, else `main`, else `master`);
    `bd-close-guard.js` denies a close whose branch has not reached it — then
    close.
  - *Submit* (a repo whose `.claude/kit/config.json` sets `"submit": true`):
    do not merge, push or close. Commit everything, write the handoff JSON
    outside the worktree (the shape `docs/design/conventions.md` calls
    Handoff metadata, outcome `done`), and run
    `node .claude/kit/hooks/bd-submit.js <id> <handoff.json>` from the bead's
    worktree as your last command. It only writes the handoff: your claim
    already made the bead Running in Beadweaver (`dispatch-running`), and
    Beadweaver verifies the fresh handoff and queues the bead for the user's
    merge. A bead with no branch commits (a spike
    with no repo change) cannot be submitted: close it directly. A blocked
    bead is released, not submitted.
- Put the verification evidence in the close reason: the commands run and
  their counts, not the words "tests pass".
- **Write the Submit handoff for the person deciding to merge (bw-qhzm).** They read it on the
  decision page. Write each `ac_evidence` entry's `points` as an array of short plain sentences,
  one fact each, and have each point name the command and its exit code or the file it rests on
  (`npm test, exit 0, 1045 passing`; `path:line`); the page renders `points` as a list and shows
  `evidence` only when there are none. `evidence` stays required (one plain sentence: the verdict
  and the main command or file), and `check` stays required where the criterion names a command.
  Write `handoff` for the same reader: what was found, what the user was asked and what they
  answered, any place the bead text was wrong, and what is next — not a log of what you ran.
- **Does this bead hit an independent-pass trigger class?** Closing on a
  premise rather than delivered work; applying a definition across many
  items; changing ground truth (reference data the rest of the system is
  checked against); changing the trust base (hooks, remotes, credentials,
  cache identity); a decision entry that reverses an earlier decision. If so
  (or if the project's docs/verification.md names other triggers), spawn the
  `independent-check` agent with the named claims — and nothing about why
  you believe them — before closing. Ordinary implementation beads are
  trusted to their tests.

If the work cannot be finished this session, do not close it and do not stop
silently. Release it with a checkpoint:
`node .claude/kit/hooks/bd-session-release.js <full-bead-id> --done=... --remaining=... --verification=... --blocker=...`
(the release script needs the full id, not the short form).
