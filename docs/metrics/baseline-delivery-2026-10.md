Reproduce: `npm run metrics -- --baseline .`

# Baseline: delivery metrics (bw-zttx), 2026-10

## manual-only (until 2026-10-06T02:02:33.170Z)

cycle time: 0.09h (n=73, manual-only)
  definition: median hours from claim (started_at) to close, over beads closed that week
  gap: 9 closed bead(s) this week have no started_at; cycle time unknown, not zero

claim to first commit: no data (n=0, manual-only)
  definition: median hours from claim (started_at) to the bead branch's first commit, over beads closed that week
  gap: 82 closed bead(s) this week have no first_commit_at (pre-bw-bnak or not recorded); no sample, not zero

throughput: 82 (n=82, manual-only)
  definition: beads closed (merged) that week

rework: 0 (n=82, manual-only)
  definition: verify retries (failed verify attempts) over beads closed that week
  gap: reopens are not counted: bd records no reopen event or status history, so this is verify retries only, not a full rework count

wait at Ready to merge: no data (n=0, manual-only)
  definition: median hours from handoff (Ready to merge) to close, over beads closed that week
  gap: 82 closed bead(s) this week have no handoff_at; wait time unknown, not zero

deploy frequency: 0.0 (n=0, manual-only)
  definition: deploy-log entries (any source) per week

change failure rate: no data (n=0, manual-only)
  definition: deploys that are a change failure (rollback, or a caused_by bug first shipping in them) / all deploys
  gap: 20 unattributed bug(s) excluded
  gap: 132 attributed bug(s) with no known shipped deploy excluded

lead time for changes: no data (n=0, manual-only)
  definition: median hours, first commit (or claim time, a gap) to the first deploy reaching the bead's merged_commit
  gap: 351 bead(s) with no merged_commit excluded
  gap: 221 bead(s) on claim-time fallback
  gap: 0 bead(s) merged before the deploy log's first entry

time to restore: no data (n=0, manual-only)
  definition: median hours, a change-failure deploy to its restore (the rollback, or the deploy reaching its fix)
  gap: 0 change failure(s) not yet restored, excluded (in progress, not zero)

## early dispatch (2026-10-06T02:02:33.170Z – 2026-10-08T05:15:54Z)

land rate: 100% (n=20, early dispatch)
  definition: landed dispatched beads of the week / all dispatched beads of the week
  gap: the manual path tracks every started bead to completion, so it has no land rate
  threshold: >= 70 -- Baseline (docs/metrics/baseline-delivery-2026-10.md, bw-urbg): the merge-queue regime lands 93% of dispatched beads overall (n=244), with the most recent complete week at 91%. 70% leaves headroom for ordinary week-to-week noise on a small weekly n while still catching a real collapse (half or more of dispatched work failing to land).

h to closed: 6.8 (n=20, early dispatch)
  definition: median hours from sling (or claim) to bead close, over landed dispatched beads with a known start
  gap: a landed bead with no transcript window and no sling/started_at timestamp contributes no sample
  threshold: <= 24 -- Baseline (docs/metrics/baseline-delivery-2026-10.md, bw-urbg): median h-to-closed in the merge-queue regime is 1.7h (n=227); even the slower early-dispatch regime, before the queue, was 6.8h. 24h is a generous multiple of both -- it will not fire on ordinary variance, but will catch a bead or the queue itself stalling for the better part of a day.

cycle time: 0.4h (n=63, early dispatch)
  definition: median hours from claim (started_at) to close, over beads closed that week
  gap: 6 closed bead(s) this week have no started_at; cycle time unknown, not zero

claim to first commit: no data (n=0, early dispatch)
  definition: median hours from claim (started_at) to the bead branch's first commit, over beads closed that week
  gap: 69 closed bead(s) this week have no first_commit_at (pre-bw-bnak or not recorded); no sample, not zero

throughput: 69 (n=69, early dispatch)
  definition: beads closed (merged) that week

rework: 0 (n=69, early dispatch)
  definition: verify retries (failed verify attempts) over beads closed that week
  gap: reopens are not counted: bd records no reopen event or status history, so this is verify retries only, not a full rework count

wait at Ready to merge: no data (n=0, early dispatch)
  definition: median hours from handoff (Ready to merge) to close, over beads closed that week
  gap: 69 closed bead(s) this week have no handoff_at; wait time unknown, not zero

deploy frequency: 0.0 (n=0, early dispatch)
  definition: deploy-log entries (any source) per week

change failure rate: no data (n=0, early dispatch)
  definition: deploys that are a change failure (rollback, or a caused_by bug first shipping in them) / all deploys
  gap: 20 unattributed bug(s) excluded
  gap: 132 attributed bug(s) with no known shipped deploy excluded

lead time for changes: no data (n=0, early dispatch)
  definition: median hours, first commit (or claim time, a gap) to the first deploy reaching the bead's merged_commit
  gap: 351 bead(s) with no merged_commit excluded
  gap: 221 bead(s) on claim-time fallback
  gap: 0 bead(s) merged before the deploy log's first entry

time to restore: no data (n=0, early dispatch)
  definition: median hours, a change-failure deploy to its restore (the rollback, or the deploy reaching its fix)
  gap: 0 change failure(s) not yet restored, excluded (in progress, not zero)

## merge queue (2026-10-08T05:15:54Z – now)

land rate: 93% (n=244, merge queue)
  definition: landed dispatched beads of the week / all dispatched beads of the week
  gap: the manual path tracks every started bead to completion, so it has no land rate
  threshold: >= 70 -- Baseline (docs/metrics/baseline-delivery-2026-10.md, bw-urbg): the merge-queue regime lands 93% of dispatched beads overall (n=244), with the most recent complete week at 91%. 70% leaves headroom for ordinary week-to-week noise on a small weekly n while still catching a real collapse (half or more of dispatched work failing to land).

h to closed: 1.7 (n=227, merge queue)
  definition: median hours from sling (or claim) to bead close, over landed dispatched beads with a known start
  gap: a landed bead with no transcript window and no sling/started_at timestamp contributes no sample
  threshold: <= 24 -- Baseline (docs/metrics/baseline-delivery-2026-10.md, bw-urbg): median h-to-closed in the merge-queue regime is 1.7h (n=227); even the slower early-dispatch regime, before the queue, was 6.8h. 24h is a generous multiple of both -- it will not fire on ordinary variance, but will catch a bead or the queue itself stalling for the better part of a day.

cycle time: 0.88h (n=389, merge queue)
  definition: median hours from claim (started_at) to close, over beads closed that week
  gap: 32 closed bead(s) this week have no started_at; cycle time unknown, not zero

claim to first commit: no data (n=0, merge queue)
  definition: median hours from claim (started_at) to the bead branch's first commit, over beads closed that week
  gap: 421 closed bead(s) this week have no first_commit_at (pre-bw-bnak or not recorded); no sample, not zero

throughput: 421 (n=421, merge queue)
  definition: beads closed (merged) that week

rework: 139 (n=421, merge queue)
  definition: verify retries (failed verify attempts) over beads closed that week
  gap: reopens are not counted: bd records no reopen event or status history, so this is verify retries only, not a full rework count

wait at Ready to merge: 0.33h (n=234, merge queue)
  definition: median hours from handoff (Ready to merge) to close, over beads closed that week
  gap: 187 closed bead(s) this week have no handoff_at; wait time unknown, not zero

deploy frequency: 3.0 (n=6, merge queue)
  definition: deploy-log entries (any source) per week
  gap: 2 deploy(s) in this regime are reconstructed from transcripts (bw-fukq), not live telemetry

change failure rate: 17% (n=6, merge queue)
  definition: deploys that are a change failure (rollback, or a caused_by bug first shipping in them) / all deploys
  gap: 20 unattributed bug(s) excluded
  gap: 120 attributed bug(s) with no known shipped deploy excluded
  gap: 2 deploy(s) in this regime are reconstructed from transcripts (bw-fukq), not live telemetry
  gap: 132 bug(s) use bw-fukq's reconstructed (reviewed) attribution, not live caused_by metadata -- pending the human-run check-attribution.js --apply to the live store

lead time for changes: 18h (n=98, merge queue)
  definition: median hours, first commit (or claim time, a gap) to the first deploy reaching the bead's merged_commit
  gap: 351 bead(s) with no merged_commit excluded
  gap: 221 bead(s) on claim-time fallback
  gap: 28 bead(s) merged before the deploy log's first entry
  gap: 2 deploy(s) in this regime are reconstructed from transcripts (bw-fukq), not live telemetry

time to restore: 1h (n=1, merge queue)
  definition: median hours, a change-failure deploy to its restore (the rollback, or the deploy reaching its fix)
  gap: 0 change failure(s) not yet restored, excluded (in progress, not zero)
  gap: 2 deploy(s) in this regime are reconstructed from transcripts (bw-fukq), not live telemetry

