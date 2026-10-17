# bw-buqh walkthrough: recovering a merge-queue crash between land() and the merged_commit stamp

This bead has no visual surface worth screenshotting (a context-menu item plus a stock VS Code
confirm/QuickPick dialog); this walkthrough plus the cited test output is the evidence for the
`[review]` criterion (3).

## 1. Reproducing the stuck state

`src/dispatch/mergeQueue.ts`'s `one()` calls `git.land(branch, message)` (pushes the squash to
`main`) and only on the next line stamps `merged_commit`. Simulating the crash in
`src/test/suite/dispatch/mergeQueue.test.ts` ("bw-buqh: a crash between land() landing the squash
and the merged_commit write..."): land the branch by hand with the exact message `one()` would
have used, leaving the bead's `merged_commit` metadata unset, then run a fresh `process()` pass.

Before the fix in this bead, that pass's `land()` retry correctly reports `"<branch> adds nothing
to main"` (the content is already there) and `one()` reported that as a plain failure — the bead
went `dispatch-failed` with a misleading reason, exactly as bw-hs8.16 did on 2026-10-16 per this
bead's description, even though the content was already safely on `main`.

## 2. Automatic recovery (AC1)

`one()` now treats "adds nothing to main" + no recorded `merged_commit` as a signal to search:
`git.findCommitsByMessage(subject)` (new `QueueGit` method) looks on `main` for a commit whose
message's first line exactly matches the subject this land would have used
(`"<title> (<id>)"`). Exactly one match self-heals (stamps `merged_commit`, closes, cleans up,
same as a normal merge); zero or several matches falls through to the pre-existing `stuck()` path
unchanged, so a coincidence (identical content landed under an unrelated commit) is never
silently mis-attributed.

Verified: `BW_TEST_GREP='bw-buqh' npm test` — both the recovery test and its negative companion
("a land that adds nothing to main for an unrelated reason... still reports stuck") pass, plus
the two new `QueueGit` contract scenarios (`findCommitsByMessage ...`) pass against both the
in-memory fake and the real git adapter (`queueGit.fake.test.ts` / `queueGit.real.test.ts`).

## 3. Manual escape hatch (AC2)

For the case the automatic recovery cannot confidently resolve (zero or several matching
commits), `DispatchActions.confirmAlreadyMerged` (`src/dispatch/actions.ts`) is reachable as
**Confirm Already Merged…** from:
- the Needs You tree, right-click on a `dispatch-failed`/blocked row (`needsyou.failed`,
  `needsyou.blocked`), and
- the Sessions tree, right-click on a `dispatch-human` row (`session.yours`,
  `session.yours-manual`).

(`package.json` `view/item/context`, group `2_act@6.9`; command `beadweaver.confirmAlreadyMergedBead`.)

It runs the same `findCommitsByMessage` search; with no match it refuses outright
(`not-found`, the human is never asked — a wrong premise is not something to override). With one
match it asks for a plain confirm ("Mark `<id>` merged in `<sha>`?"); with several it offers a
QuickPick of the candidates for the human to pick the right one. Either way it stamps
`merged_commit`, closes the bead with a note, and removes whichever of `dispatch-failed` /
`dispatch-human` it carried — no `bd` CLI, no hand-edited metadata.

Verified: `BW_TEST_GREP='DispatchActions.confirmAlreadyMerged' npm test` (not-eligible, not-found,
single-match confirm, dispatch-human label removal, ambiguous multi-match pick, cancel, and no-git
configured) and the package.json wiring test in `beadContext.test.ts` ("Confirm Already Merged…
is reachable from a dispatch-failed/blocked Needs You row and a dispatch-human Sessions row,
nowhere else").
