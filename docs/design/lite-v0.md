# Lite v0 — the first release

[Spec index](index.md) · Source:
[v2 §Execution backends](source/technical-design-v2.md#execution-backends),
[§Cockpit](source/technical-design-v2.md#cockpit); rollout phase 1 in
[product.md](product.md#rollout)

*(partly built — each row says which)*

The cockpit on the **lite backend**, on native Windows: beads only, sessions launched by the
extension in VS Code terminals. **Gate:** a week of parallel beads launched from the cockpit
with no collisions.

| capability | lite implementation | status |
|---|---|---|
| Read beads | `bd ... --json` through the backend interface | built — [architecture.md](architecture.md) |
| Bead list with status, filters, "claimed by a session" badge | Issues tree and Issues list | built (bw-1vx.3, .8, .9) |
| Shared labels and metadata | [conventions.md](conventions.md) | not built |
| Draft gate | `draft` label; the project command `/plan-epic-draft` creates every bead with it; Drafts view (`beadweaver.openDrafts`) lists open `draft` beads and Approve removes the label, reading the bead back ([decision](../decisions/process.md#draft-gate-the-planning-variant-is-plan-epic-draft-not-a-same-named-override-2026-10-04-bw-mxyh)) | built (bw-mxyh): [draftsPanel.ts](../../src/views/draftsPanel.ts), [draftsApprove.ts](../../src/views/draftsApprove.ts), [plan-epic-draft.md](../../.claude/commands/plan-epic-draft.md) |
| Eligibility check | `checkEligibility`: not `draft`/`dispatch-*`, has acceptance criteria; no footprint rule (shelved, [conventions.md](conventions.md#footprints-shelved)) | built; run by the launcher and the queue |
| Launch | `beadweaver.launchBead`: re-checks eligibility, sets `dispatch-running`, opens a terminal `bead <id>` running `claude "/dispatch <id>"` ([conventions.md](conventions.md#launch-and-takeover)) | built (bw-phfp); no UI trigger beyond the command yet |
| Concurrency cap | `beadweaver.lite.maxSessions` (default 2): beads labelled `dispatch-running` | built (bw-phfp) |
| Stall detection | timer, only while VS Code is open | built (bw-exnc, bw-grbz): `StallMonitor` ([src/dispatch/stall.ts](../../src/dispatch/stall.ts)) with real adapters ([stallAdapters.ts](../../src/dispatch/stallAdapters.ts): newest mtime under the bead's `git_worktree_path`, skipping `.git`/`node_modules`, capped at 20k entries), started in `activate`; `buildInbox` takes its stalled ids. Setting `beadweaver.lite.stallMinutes` |
| Verify | the extension reruns build/tests in the worktree and checks handoff, per-AC evidence and test integrity before `dispatch-needs-merge` ([conventions.md](conventions.md#verify)) | built (bw-jdrv decision; bw-yvkd git adapter and session-end trigger) |
| Merge watcher | detect a bead's merge on `main`; close, release, clean up — only if it was verified; otherwise flag it | `watchMerges` ([src/dispatch/mergeWatcher.ts](../../src/dispatch/mergeWatcher.ts)) and the real git adapter `gitMergeGit` ([src/dispatch/mergeGit.ts](../../src/dispatch/mergeGit.ts), bw-zywh.1) built; not yet wired to a poll/event or the inbox |
| Takeover | `beadweaver.takeOverBead`: focus the session's terminal; swap the bead's `dispatch-*` label for `dispatch-human` | built (bw-phfp) |
| Graph | `beadweaver.openGraph`: open beads as a layered dependency graph, nodes coloured (and labelled) by dispatch state ([architecture.md](architecture.md#graph-bw-mewp)) | built (bw-mewp) |
| Bead panel (rung 1: status, handoff, verify) | [architecture.md](architecture.md#bead-panel-bw-1vx5); verify results await the verify step | built (bw-1vx.5) |
| Attention inbox | [architecture.md](architecture.md#attention-inbox-bw-dzsp): model, HTML and answer write (bw-dzsp); panel and `beadweaver.openInbox` command with answer box and open-diff (bw-wmkt) | built |
| Queue | `beadweaver.openQueue`: eligible beads in rank order with why-this-bead, ineligible ones with reasons ([architecture.md](architecture.md#queue-bw-1vx4)) | built (bw-1vx.4) |
| Merge queue | view from [v2 §Cockpit](source/technical-design-v2.md#cockpit) | not built |

Not in lite: scheduling, the cache refinery, advisors (on-demand calls at most), unattended work.

This table states scope; the bead store is authoritative for which bead delivers each row and
its status — check `bd show` before relying on it.
