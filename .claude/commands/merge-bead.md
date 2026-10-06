---
description: Merge and close a dispatched bead at dispatch-needs-merge, after an explicit yes (the "ask" merge mode)
argument-hint: <bead-id>
---

The human wants bead **$ARGUMENTS** merged without typing the raw commands themselves — the
`ask` merge mode (`docs/design/conventions.md#merge-mode`). This never bypasses verify: the
project-local `merge-gate.js` hook still denies the merge/close below unless the bead's `verify`
metadata has `passed: true`. Do not try to work around that gate.

1. `bd show $ARGUMENTS --json` and read: `status`, `labels`, and the metadata keys `handoff`,
   `summary`, `ac_evidence`, `verify`, `git_branch`.
2. If `verify` metadata is absent or its `passed` is not `true`, stop without merging:
   - No `verify` key and the bead is still `dispatch-running`: say plainly that the dispatcher
     only verifies a dispatched bead once its terminal session ends, and this one hasn't yet
     (closing that terminal, or waiting for it to exit, is what would trigger it) — not something
     this command can force.
   - `verify.passed === false`: report `verify.reason` (or each failing check in `verify.checks`)
     as why it is not mergeable yet.
   - The bead is not dispatched at all (no `dispatch_sling` metadata, no `dispatch-*` label): say
     so — this command is for dispatcher handoffs, not ad hoc `/bead` work.
3. If it passed: in two or three sentences, restate what the bead's `summary` says was built and
   confirm the verify result (checks, pass counts). Then ask the human directly — merge and close
   **$ARGUMENTS** now? — and wait for an explicit yes or no. A "please do it", "yes", "go ahead" is
   a yes; silence, a different topic, or anything short of a clear yes is a no.
4. On yes: run, in order, stopping if any fails:
   - `node ~/.claude/hooks/bd-merge.js $ARGUMENTS`
   - `bd close $ARGUMENTS --reason="<the bead's own summary/handoff, not a generic phrase>"`
   - `git push`
   Report what happened (the merge commit, the close, the push) in one or two lines.
5. On no: do nothing further; say the bead is left at `dispatch-needs-merge` for later.
