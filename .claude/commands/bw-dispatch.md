---
description: Work one dispatched bead to a handoff, in human merge mode (never merge, close or push)
argument-hint: <bead-id>
---

You were launched by the Beadweaver dispatcher to work bead **$ARGUMENTS** and only that bead.
Contract: `docs/design/conventions.md` (handoff metadata, verify, merge mode `human`). The
dispatcher owns every `dispatch-*` label — you never set or clear one.

## Rules (merge mode: human)

- **Never** merge, close, push, or edit any other bead. The human merges; the dispatcher detects
  the merge and closes the bead. Do not run `bd close`, `bd-merge.js`, `git push`, or `git merge`.
- Treat the bead's description as claims to check against the code, not facts. If a premise is
  contradicted, stop and hand off `blocked` with the contradiction quoted.

## Steps

1. **Claim.** `node ~/.claude/hooks/bd-claim.js $ARGUMENTS --with-workspace`, then `bd show
   $ARGUMENTS`. Work only in the worktree it reports. No acceptance criteria → hand off
   `needs-input` asking for them; do not guess.
2. **Work** the bead: tests first (red, then green), smallest change that meets each criterion.
   Commit on the bead's branch.
   **Commit everything before handing off `done`**: no uncommitted or untracked files, at least
   one commit beyond `main`. `handoff.js` refuses a `done` handoff otherwise (run it from the
   worktree). `blocked` and `needs-input` are not checked.
3. **Write the handoff** — for *every* outcome, including `blocked` and `needs-input`. Write a
   JSON file in your scratchpad, then:

   ```
   node scripts/dispatch/handoff.js $ARGUMENTS <file.json>
   ```

   Fields: `outcome` (`done`|`blocked`|`needs-input`), `summary` (what was built), `handoff` (what
   you tried, where you stuck, what's next), `tests_touched` (`[{"test","reason"}]` for existing
   tests changed, skipped or removed; `[]` if none), `ac_evidence`
   (`[{"criterion": N, "met": true|false, "evidence": "..."}]`), and `question` when
   `needs-input`. `criterion` is the 1-based number of the acceptance criterion (non-blank lines
   of the criteria field; a one-paragraph field is criterion 1) and **every** criterion needs one
   entry: the test, or the command and its result. `done` requires every entry `met: true`; use
   `blocked` with `met: false` and the reason otherwise. If the script rejects the handoff
   nothing was written — fix the JSON and rerun until it prints "read back".
4. **Release.** The global stop guard blocks a session that still owns the bead, so hand
   ownership back:

   ```
   node ~/.claude/hooks/bd-session-release.js $ARGUMENTS --done=... --remaining=... \
     --verification=... --blocker=...
   ```

   `--blocker` for a `done` handoff is "awaiting human merge (dispatch-needs-merge)".
5. Stop. Report the outcome in one or two lines; the bead is the record.
