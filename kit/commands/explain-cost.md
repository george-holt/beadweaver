---
description: Write why a bead's session(s) cost what they did, as the bead's own cost_explanation metadata
argument-hint: [bead-id]
allowed-tools: Bash(bd show:*), Read, Grep, Glob, Bash(node kit/scripts/explain-cost-write.js:*), Bash(node .claude/kit/scripts/explain-cost-write.js:*)
---

Investigate bead `$ARGUMENTS`'s own session transcript(s) and write the judgment a user reading it
forms today by hand -- which stretches were expensive and why -- as that bead's
`cost_explanation` metadata. This command only ever writes that one metadata key (via
`explain-cost-write.js`, the only writer); it never changes the bead's title, status,
description, or any other metadata, and never calls a model other than this session's own
judgment.

Contract: `docs/design/conventions.md` ("Cost explanation", bw-uzkw.3).

## 1. Find the bead's own transcript(s)

`bd show $ARGUMENTS --json` for `metadata.git_worktree_path`.

The transcript directory is `<CLAUDE_CONFIG_DIR, or ~/.claude>/projects/<the worktree path with
every non-alphanumeric character replaced by '-'>/` (the same rule `sessionOutput.ts`
`transcriptPath` uses for *View output*). List every `*.jsonl` file there with Glob -- that
directory holds one file per Claude Code session ever run with that worktree as its cwd, so it
already covers every session of this bead, retries included, with no separate history field to
look up: a retry resumed with `--resume <session>` keeps writing the *same* file, but a bead
that was taken over, held, or re-slung as a fresh session leaves a second file behind, and this
is where to find it.

Order the files chronologically by each one's first row's `timestamp` (Read the first few lines
of each). This order matters: turn numbers in what you write next are counted globally across
these files in this order (file 1's turns, then file 2's, ...), so the order you pass them to
the write script below is the order a reader must use to find turn N again.

## 2. Read and judge

Read each transcript (Read, or Grep for specific patterns -- tool names, `is_error`, repeated
commands -- in a long one). Form the same judgment a reader forms by hand: which stretches were
expensive, and why -- for example a wrong hypothesis followed for many turns, a stale premise
the session never checked, a test rerun without reading the previous failure's output, a long
permission wait, or context bloat from a large tool result. For each such stretch, note:

- a one- or two-sentence **judgment**, stated as a judgment with its evidence, not a bare label
  ("spent turns 14-22 reasoning from a theory about X that turn 9's own test output had already
  ruled out" -- not just "wrong hypothesis")
- the **turn range** `[start, end]` (1-based, inclusive) in the global numbering from step 1
- the **tool calls** issued in that range (a count)
- the **tokens** spent in that range (a count; approximate from each row's own usage field when
  present, exact where you can read it)
- a rough **usd_estimate** for that range (approximate; this is an estimate, not a bill)

These are opinions with citations: they never change a number anywhere else on the bead. Do not
touch `dispatch_usage`, `handoff_at`, or any other metadata, and do not re-grade whether
acceptance criteria were met -- that is this command's one rule, enforced by the write script
only ever touching `cost_explanation`.

## 3. Write the draft

Write a JSON file (your scratchpad) shaped exactly `{text, causes}`:

```json
{
  "text": "one short paragraph: the overall judgment of why this bead cost what it did",
  "causes": [
    {
      "summary": "the judgment for this stretch, with its evidence stated inline",
      "turn_range": [14, 22],
      "tool_calls": 11,
      "tokens": 48000,
      "usd_estimate": 1.20
    }
  ]
}
```

Nothing else goes in this file -- `session_id`, `written_at` and `rows_covered` are stamped by
the write script from the real session id and the transcript files you actually hand it, never
from what you claim here.

## 4. Write it, through the script only

```
node .claude/kit/scripts/explain-cost-write.js $ARGUMENTS <draft.json> <transcript-1> [<transcript-2> ...]
```

(If `.claude/kit/scripts/explain-cost-write.js` is missing, use `kit/scripts/explain-cost-write.js`
from the repo root -- only the Beadweaver repo itself has that path.)

List every transcript file from step 1, in the chronological order you settled on. The script:
validates the draft's shape; rejects it outright if any cause's `turn_range` cites a turn beyond
what these exact files actually contain; stamps `session_id` (this session's own, from
`CLAUDE_CODE_SESSION_ID`), `written_at`, and `rows_covered`; if the bead already carries a
`cost_explanation`, appends it as a note (`bd note`) before overwriting it, so a second run never
silently loses the first one's judgment; and writes the single `cost_explanation` metadata key,
nothing else.

If it rejects the write, fix the draft (a turn range that doesn't exist, a missing field) and
run it again -- do not write around it with `bd update` directly.

## 5. Report

Say what you wrote in one or two lines: how many causes, the turn ranges, and that it is now on
the bead as `cost_explanation`. Do not summarize the whole transcript back to the user.
