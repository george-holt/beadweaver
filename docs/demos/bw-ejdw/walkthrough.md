# Demo: an aged store behaves like a new one (bw-ejdw)

Reproduce: `npm run demo:store` (generated 2026-11-18).

**The problem this epic solves (bw-kxaq):** a project run for weeks made its bead store grow to gigabytes of history, so the
integrity check before the backup push timed out, the backup stopped being updated, and every write got slower. After the
conversion the same project behaves like a new one: the store holds the current work, the journal holds what happened,
and the backup push succeeds.

## 1. The figures, before and after

Every figure below names the command that produced it. **Before** is this repo's live store (`Z:\beadweaver\.beads\dolt\beadweaver`), read
only. **After** is a scratch copy of the same project converted by `scripts/store/convert.js --rehearse`: the live
store itself is converted by the user, not by this demo (store guard; no push from a session).

| Figure | Before | Command | After | Command |
|---|---|---|---|---|
| Commits in the store | unknown | `cd Z:\beadweaver\.beads\dolt\beadweaver && dolt log --oneline  (scripts/metrics/store.js collect)` | 77 | `cd <scratch>/after-project/.beads/embeddeddolt/<db> && dolt log --oneline` |
| Store size on disk (MB) | 2689.9 | `node scripts/metrics/report.js --store Z:/beadweaver  (bytes under Z:\beadweaver\.beads\dolt\beadweaver)` | 7.5 | `a byte walk of <scratch>/after-project/.beads/embeddeddolt/<db> after node scripts/store/convert.js --rehearse (scripts/metrics/disk.js walkBytes)` |
| Integrity-check seconds | 212.5 | `cd Z:\beadweaver\.beads\dolt\beadweaver && dolt fsck  (wall clock)` | 0.2 | `cd <scratch>/after-project/.beads/embeddeddolt/<db> && dolt fsck  (wall clock)` |
| Backup push | FAILED (last automatic push failed: Error: pre-push integrity check timed out: fsck did not complete within the configured timeout; the push was aborted without checking integrity (the store is not necessarily corrupt); large stores can be shrunk with `dolt gc` (or `CALL DOLT_GC()` on a running sql-server); the timeout can be raised via the BEADS_FSCK_TIMEOUT environment variable) | `read Z:\beadweaver\.claude\kit\hooks\state\dolt-push-181ebaafe35b1860.json  (written by kit/hooks/bd-dolt-autopush.js after each automatic bd dolt push)` | succeeded in 0.5 s (integrity check 0.2 s, then push 0.3 s to a scratch remote) | `dolt fsck, then dolt push scratch main, in the converted store (a scratch file:// remote, never GitHub)` |
| bd writes per landed bead | 11 | `lifecycleBdCalls() recorded on e581d95f (scripts/metrics/fixtures/bd-writes-lifecycle-baseline.json), counted by scripts/metrics/bdWrites.js` | 7 | `lifecycleBdCalls() on this branch (src/test/fakes/lifecycleScenario.ts), counted by scripts/metrics/bdWrites.js` |

- Conversion duration, bead count and difference count are in the report in section 2. "After" commits, size and integrity-check seconds are measured on the converted scratch copy, not on the live store: the live conversion is the user's step (bw-akng AC6).
- The scratch copy is built by `bd init` + `bd import` of the live export, so it starts without the live store's audit table history; the conversion archives whatever audit rows it does carry (see the report).
- Gap: dolt log did not finish within 900s
- For the commit count, bw-vctn measured 69,280 commits on a copy of this store with `dolt log` (recorded in its bead notes, 2026-11-17); this run could not repeat it.

## 2. The conversion, as it reported itself

Printed by `node scripts/store/convert.js --rehearse <scratch copy>` on the scratch copy of the live project:

```
archived 2205 audit rows to ~\AppData\Local\Temp\bw-store-demo-mskol3\after-project\.beads\store-archive-2026-11-18T09-38-15-851Z\audit-events.jsonl
Store conversion (rehearse): 1739 beads -> 1739 beads
  journal records written: 2142
  audit table archived: 2205 rows -> ~\AppData\Local\Temp\bw-store-demo-mskol3\after-project\.beads\store-archive-2026-11-18T09-38-15-851Z\audit-events.jsonl
  store size: 411.4 MB before, 7.5 MB after
  duration: 69.3 s
  differences between the old and new exports (apart from the moved keys): 0
  a live run would refuse (17 blocker(s)):
    bw-kbcm: a session is running (dispatch-running)
    bw-kbcm: worktree z:/beadweaver/.beads/worktrees/bw-kbcm is unclean
    bw-cnsw: a session is running (dispatch-waiting)
    bw-ftzn: a session is running (dispatch-running)
    bw-ftzn: worktree z:/beadweaver/.beads/worktrees/bw-ftzn is unclean
    bw-gmgj: a session is running (dispatch-running)
    bw-ejdw: a session is running (dispatch-running)
    bw-ejdw: worktree z:/beadweaver/.beads/worktrees/bw-ejdw is unclean
    bw-drcw: a session is running (dispatch-running)
    bw-drcw: worktree z:/beadweaver/.beads/worktrees/bw-drcw is unclean
    bw-besp: a session is running (dispatch-running)
    bw-qsau: a session is running (dispatch-waiting)
    bw-qsau: worktree z:/beadweaver/.beads/worktrees/bw-qsau is unclean
    bw-bpmv: a session is running (dispatch-waiting)
    bw-afmf: a session is running (dispatch-waiting)
    bw-qtry: a session is running (dispatch-waiting)
    bw-bafz: a session is running (dispatch-waiting)
  old store archived at ~\AppData\Local\Temp\bw-store-demo-mskol3\after-project\.beads\store-archive-2026-11-18T09-38-15-851Z\old-store
  to put the old store back:
  remove .beads/embeddeddolt, then move ~\AppData\Local\Temp\bw-store-demo-mskol3\after-project\.beads\store-archive-2026-11-18T09-38-15-851Z\old-store\embeddeddolt back to ~\AppData\Local\Temp\bw-store-demo-mskol3\after-project\.beads\embeddeddolt
```

Zero differences means every bead, date, label, dependency and comment in the old export is in the new one, apart from the
keys the data-placement table moved to the journal (docs/design/data-placement.md).

## 3. A bead that predates the conversion

`demo-aged` was created and worked **before** the conversion, with 17 events in its comment history and a
rating, a note and two measurements stored on the bead. The demo then ran `node scripts/store/convert.js --rehearse`
on its workspace, opened VS Code on the converted store, and opened the bead panel. Its Timeline (9 rows) is
drawn from the 17 comment events that came through the re-import; each of the demo's phases and steps is there
(its events are stamped three weeks back; the comments' own dates are the demo run's, because the demo wrote them just
now).

![The bead panel's Timeline for a bead that predates the conversion](screenshots/01-old-bead-timeline.png)

The values the conversion moved off the bead, read back after it (`measurementsOf` in kit/hooks/lib/journal-reader.js, and
`bd show demo-aged --json`): journal holds dx_note=Quick and clear, dx_rating=4, first_commit_at=2026-10-28T10:04:28.868Z, branch_commit_count=3; still stored on the bead: none. The panel does not display these four values, so they are shown here, not in the
screenshot.
