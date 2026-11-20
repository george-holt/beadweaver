# Readable acceptance criteria

*(built: rubric, rewrite format, measure; epic bw-cwtp, bw-cwtp.1)*

An acceptance criterion is read by the person deciding to merge, not only by the agent that writes the
code. This page is the one yardstick the sample evaluation (bw-cwtp.2) and the template fix use: a written
test for "readable", the format a rewrite takes, and a script that measures the language.

## The rubric

Ask these about one criterion, in order. Anyone can answer them without reading the code; a "no" is a
finding, not a verdict on the work.

1. **Can someone outside the code say what to verify?** They can restate it as "check that ...". A criterion
   that needs a file, function or constant name to be understood fails.
2. **Does the claim name something a user sees or does?** A screen, a button, a message, a command someone
   types, a state a bead reaches. A claim about an internal structure ("`criteriaOf` splits on lines") fails
   unless its user-visible consequence is named next to it.
3. **Does a `[review]` criterion say what yes and no look like?** It is a yes/no question with a "Yes if" and a
   "No if" a reader can apply to the evidence. "Looks right" fails.
4. **Does it say how it is checked?** A test, a command with its exit code, or the review evidence on the
   branch ("Checked by: ..."). A criterion with no check cannot be met or missed.
5. **Do the criteria, together, match what the title promises?** Read the title, then only the criteria: if
   all of them pass, is the title's promise kept? A missing criterion is the commonest failure.

## The two error kinds

When a bead's criteria score badly, the cost depends on what was built. Name which kind it is.

- **Hard to read, work was right.** The criteria fail the rubric but the work does what the author meant.
  The cost is the reader's time and a merge decision made on trust. Fix: rewrite the criterion; nothing is rebuilt.
- **Unclear, work missed what was meant.** The criteria were ambiguous or incomplete and the agent met the
  letter of them while the author's intent went unmet. The cost is a wrong merge or a rework bead. Fix: rewrite
  the criterion *and* the work.

The sample evaluation tells them apart by reading the built result against the title's promise, never against
the criteria alone: a result that kept the promise is the first kind, one that did not is the second.

## The rewrite format

One line per criterion, because `criteriaOf` (`src/dispatch/verify.ts:315`, shared with
`kit/hooks/lib/handoff.js`) counts every non-blank line as a criterion, and handoff evidence, review
approvals (`review_approval.criteria`) and the decision page all number criteria by that count. A second line
shifts every number after it.

- **Plain claim:** `<what a user sees or does, in plain words>. Checked by: <test, command or evidence>.`
- **`[review]`:** `[review] <yes/no question>? Yes if <what yes looks like>. No if <what no looks like>.`

A list marker, a `[review]` / `[after-merge]` tag and inline numbering keep their existing meaning. Do not wrap
a criterion over several lines and do not use a blank line inside one. `criteriaOf` is tested with a rewritten
criterion counting as one (`src/test/suite/dispatch/verify.test.ts`, "bw-cwtp.1") and so is the measure
(`scripts/metrics/criteria-language.test.js`).

## Where agents are told this (bw-cwtp.4)

The format is in the templates agents follow, not only on this page: `kit/commands/plan-epic.md` (Step 3: one-line
claim then " Checked by:", the `[review]` question template with a worked before/after, plain titles, descriptions and
`ac_evidence`) and `kit/commands/bead.md` (the same format, plus the rule that on claim a criterion failing the rubric is
rewritten before work starts). The rules every bead meets (no new failures compared with main, kit reinstalled, spec page
updated) are stated once in the done section of `kit/POLICY.md`, so criteria no longer restate them. The decision is in
`docs/decisions.md` ("Acceptance criteria are written for the human reader first").

## Where the create guard enforces it (bw-cwtp.5)

`kit/hooks/bd-create-guard.js` reads the `--acceptance` of `bd create` and `bd update` (where the repo's kit config
says `idFormat: bw`), with the rules in `kit/hooks/lib/manual-criteria.js`:

- **Refused** (`create-guard/review-shape`): a `[review]` criterion with no `?` or no "Yes if". The message shows
  `[review] <yes/no question>? Yes if <what yes looks like>. No if <what no looks like>.`
- **Warned, create goes ahead** (`create-guard/hard-to-read-claim`, as hook `additionalContext`): a plain
  criterion whose claim (the part before " Checked by:") is over 25 words, names a file path or names a code
  identifier. The path and identifier patterns are the measure's (`scripts/metrics/criteria-language.js`). A
  `[review]` or `[after-merge]` criterion is not warned about wording.
- A criterion with a " Checked by:" part is still one criterion: `criteriaOf` splits on lines and inline numbering
  only (tests in `kit/test/test-manual-criteria.js` and `scripts/dispatch/handoff.test.js`).

## The measure

`node scripts/metrics/criteria-language.js [--last N] [--until YYYY-MM-DD] [--file issues.jsonl] [--json]`
reads the newest N beads (default 100, by `created_at`, ties by id), splits their acceptance criteria with
`criteriaOf` and reports: criteria, median words per criterion, how many name a **file path**, how many name a
**code identifier** (camelCase, snake_case or a backticked name, outside paths), and how many make a
**user-facing claim** (a person as the subject of something seen or done, or what is on their screen).

The counts are fixed, simple heuristics: they measure change over time, not the truth about one criterion (the
rubric does that). The same beads give the same numbers; `--until` pins the set so a later run reproduces an
earlier one, because the newest 100 moves as beads are created.

### Baseline

Beads created on or before 2026-11-07, `node scripts/metrics/criteria-language.js --last 100 --until 2026-11-07`:

> 100 beads, 350 criteria, median 23 words; 146 name a file path, 47 a code identifier, 6 say what a user sees or does.

Run on 2026-11-20 without `--until` (`--last 100`, the newest 100 then):

> 100 beads, 320 criteria, median 21 words; 105 name a file path, 47 a code identifier, 4 say what a user sees or does.

The planning figures for the same bead set (317 criteria, median 21 words, 64 paths, 50 identifiers, 8
user-facing) came from a hand count with a different path and claim rule; the script's rule above is the one
to compare against from here on.

## Why

- The measure is a script and the rubric is prose on purpose: words and paths are countable, "can someone
  outside the code say what to verify" is a judgment, and the sample evaluation needs both to see whether a
  rewrite moved the numbers *and* read better.
- One line is the format's only hard constraint because the criterion number is a key in stored data; the rest
  of the format is advice.
