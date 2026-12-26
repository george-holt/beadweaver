# bw-tjcn: how long a real merge takes, from the Merge press to merged

Measurement only, no production code. Window: 2026-11-19 00:00 to 2026-12-25 15:27 Pacific, this repo.
The logs and the store's export were read in place; nothing was written to the store.

```
node scripts/metrics/merge-times.js Z:/beadweaver/.beads/bw-events --issues Z:/beadweaver/.beads/issues.jsonl --since 2026-11-19T00:00:00-08:00 --ref main --ref refs/beadweaver/main
```

The run is over a live store, so a later run counts later merges too.

## The answer

A typical merge takes about 2 minutes and 1 in 20 takes more than 14. For merges the queue lands one
at a time, the longest step is the queue's **rerun of build and tests**. Merges landed in a batch take
far longer (median 5.4 minutes), and the logs cannot say which of their steps is slow.

| From the Merge press to merged | Merges | Median | p95 | Longest |
| --- | --- | --- | --- | --- |
| All timed merges | 385 | 2.1 min | 14.4 min | 29 min |
| Landed one at a time | 305 | 45 s | 14.1 min | 29 min |
| Landed in a batch | 80 | 5.4 min | 16.6 min | 26 min |

These run from the press that led to the merge. Counted from the bead's **first** press (since its
previous push), so including attempts that failed or sent the bead back: median 2.6 min, p95 54 min,
longest 25 hours. That includes the time the user and the session took between attempts.

## Where the time goes (305 merges landed one at a time)

"Longest in" is the number of merges where the step was the biggest one. "When over 1 s" leaves out
the merges where the step did nothing.

| Step | Share of all time | Median | p95 | Longest in | When over 1 s: count, median, p95 |
| --- | --- | --- | --- | --- | --- |
| Check: rerun (build and tests) | 62% | 0 s | 12.3 min | 100 | 119, 2.4 min, 15.6 min |
| Waiting in the queue | 23% | 10 s | 2.9 min | 167 | 305, 10 s, 2.9 min |
| Push (with kit reinstall) | 4% | 5.5 s | 12 s | 22 | 305, 5.5 s, 12 s |
| Checks: preparation | 4% | 2.0 s | 11 s | 6 | 272, 2.1 s, 13 s |
| Check: merge (trial merge of main) | 4% | 4.8 s | 17 s | 7 | 305, 4.8 s, 17 s |
| Merge itself (squash commit) | 2% | 2.8 s | 7.5 s | 0 | 295, 3.1 s, 7.6 s |
| Close the bead | 1% | 1.7 s | 4.9 s | 3 | 275, 1.8 s, 5.1 s |
| Between steps | 0.5% | 0.3 s | 3.5 s | 0 | 59, 2.2 s, 4.5 s |
| Check: test-integrity | 0.3% | 0.3 s | 1.2 s | 0 | 22, 1.5 s, 5.4 s |
| Checks: media, handoff, acceptance, reinstall-kit | under 0.1% | 0 s | under 0.2 s | 0 | 1 merge |

- **The rerun is the step to fix first.** It is instant in most merges (an earlier result on the same
  tree is reused), and it is most of seven of the ten slowest merges. The other three (bw-jxjg.2,
  bw-ufnv, bw-zvbd) are mostly queue wait.
- **Queue wait is usually the biggest step only because the whole merge is short.** It is press to the
  queue's first check, so it covers the wait for a test slot and whatever the queue did before.
- Percentiles are per step and do not add up to the total's.

## Merges that could not be timed: 39 of 424

| Why | Count |
| --- | --- |
| No Merge press or Merge gate queueing is recorded between the last time the bead was with its session and the land | 36 |
| No push is recorded around the commit, and the bead was not closed by the batch queue | 3 |

- The 36: the queue's checks and land are recorded, but not what put the bead in the queue. Why was not
  determined. From the queue's first check to merged they took: median 2.7 min, p95 11.9 min (not in
  any figure above, since it is not from the press).
- The 3: bw-rrde, bw-uang, bw-jxua. Why was not determined.
- One commit on `main` in the window names no bead and is not counted as a merge.

The script's output lists every id.

## Method, and what it rests on

- **A merge** is a commit on `main` or `refs/beadweaver/main` whose subject ends in a bead id (kit
  reinstall commits excluded).
- **Pressed** is the `request` event of the confirmed Merge, else the `verb` (`merge`, `merge-review`,
  `merge-override`, `accept-and-defer`). The decision screen's Merge writes `merge-review`, so counting
  `merge` alone, as the bead's description did, misses most presses. No timed merge was queued by the
  Merge gate on its own.
- **Merged** is the `close` step ending, or the push ending for the 22 beads kept open for review.
- **A press is void** if the bead was handed off again, or held by the Merge gate, before the land.
- **The push** is not timed by the logs alone: the `squash` step ends only after the push returns
  (`src/dispatch/mergeQueue.ts`, `landWithRecovery`). The split uses the squash commit's own committer
  time, which git records in whole seconds, so each of the two is within 1 s.
- **Batch merges** (`beadweaver.lite.mergeBatchSize`, 4 on this machine) write no step events at all
  (`src/dispatch/mergeBatch.ts`). Their total is the press in the log to the bead's `closed_at` in
  `.beads/issues.jsonl`; their steps cannot be split, and none is estimated.
- A merge that crossed a window reload or a stopped queue counts its whole wait.

## Found on the way

- **The batch queue records no steps**, so the slowest group of merges is the one that cannot be
  diagnosed.
- **The batch queue closes beads that have `[after-merge]` criteria** instead of keeping them for
  review: `mergeBatch.ts` `finish` has no such check, where `mergeQueue.ts` `finish` does. bw-zmxc was
  handed off with one after-merge criterion and closed by the batch queue.
