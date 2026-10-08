---
description: Work one dispatched bead to a handoff, in human merge mode (never merge, close or push)
argument-hint: <bead-id> [handoff-script-path]
---

<!-- bw-handoff-contract: 1 -->
You were launched by the Beadweaver dispatcher to work bead **$1** and only that bead. Your arguments are `<bead-id> <handoff-script>`: `$1` is the
bead id and `$2`, when present, is the absolute path of the handoff script shipped with the extension.
Contract: `docs/design/conventions.md` (handoff metadata, verify, merge mode `human`). The
dispatcher owns every `dispatch-*` label — you never set or clear one.

## Rules (merge mode: human)

- **Never** merge, close, push, or edit any other bead. The human merges; the dispatcher detects
  the merge and closes the bead. Do not run `bd close`, `bd-merge.js`, `git push`, or `git merge`.
- These prohibitions are also enforced, not only asked: the launcher starts you with launch-scoped
  permission rules (`src/dispatch/permissions.ts`: `git push`, `git merge`, `bd close` denied,
  edits only inside this worktree, everything unlisted refused). If a tool call is
  refused by the permission layer, do not look for a way around it: stop and hand off `needs-input` whose
  `question` names the refused action (the exact command or file) and why you needed it. For a refused
  command, say that adding it to the `beadweaver.lite.allowedCommands` setting would allow it.
- Treat the bead's description as claims to check against the code, not facts. If a premise is
  contradicted, stop and hand off `blocked` with the contradiction quoted.

## Steps

1. **Orient.** The dispatcher already claimed the bead (`in_progress`), created its branch
   `bead/$1` and worktree, recorded this session's id on it, and started you inside that
   worktree, headless (`claude -p`). Never run `bd-claim.js` or `bd-session-release.js`: the
   dispatcher owns the bead from sling to merge. Run `bd show $1`; work only in the
   current directory. No acceptance criteria → hand off `needs-input` asking for them; do not guess.
2. **Work** the bead: tests first (red, then green), smallest change that meets each criterion.
   Commit on the bead's branch.
   **Commit everything before handing off `done`**: no uncommitted or untracked files, at least
   one commit beyond `main`. `handoff.js` refuses a `done` handoff otherwise (run it from the
   worktree). `blocked` and `needs-input` are not checked.
3. **Write the handoff** — for *every* outcome, including `blocked` and `needs-input`. Write a
   JSON file in your scratchpad, then:

   ```
   node $2 $1 <file.json>
   ```

   If `$2` is empty (a launch that passed no path), use `scripts/dispatch/handoff.js` from the
   worktree; only the Beadweaver repo has it, so if it is missing too, stop and say the path was
   not passed. Fields: `outcome` (`done`|`blocked`|`needs-input`), `summary` (what was built), `handoff` (what
   you tried, where you stuck, what's next), `tests_touched` (`[{"test","reason"}]` for existing
   tests changed, skipped or removed; `[]` if none), `ac_evidence`
   (`[{"criterion": N, "met": true|false, "evidence": "..."}]`), and `question` when
   `needs-input`. `criterion` is the 1-based number of the acceptance criterion (non-blank lines
   of the criteria field; a one-paragraph field is criterion 1) and **every** criterion needs one
   entry: the test, or the command and its result. `done` requires every entry `met: true`; use
   `blocked` with `met: false` and the reason otherwise. If the script rejects the handoff
   nothing was written — fix the JSON and rerun until it prints "read back".
4. Stop. If a Stop hook says this session still owns the bead, that is the dispatcher's ownership: do not release it. Report the outcome in one or two lines; the bead is the record.
