# Lite v0 — the first release

[Spec index](index.md) · Source:
[v2 §Execution backends](source/technical-design-v2.md#execution-backends),
[§Cockpit](source/technical-design-v2.md#cockpit); rollout phase 1 in
[product.md](product.md#rollout)

*(not built, except where a row says otherwise)*

The cockpit on the **lite backend**, on native Windows: beads only, sessions launched by the
extension in VS Code terminals. **Gate:** a week of parallel beads launched from the cockpit
with no collisions.

| capability | lite implementation | status |
|---|---|---|
| Read beads | `bd ... --json` through the backend interface | built — [architecture.md](architecture.md) |
| Bead list with status, filters, "claimed by a session" badge | Issues tree and Issues list | built (bw-1vx.3, .8, .9) |
| Shared labels and metadata | [conventions.md](conventions.md) | not built |
| Draft gate | `draft` label; `/plan-epic` output lands as draft; Drafts view to approve | not built |
| Eligibility and footprint check | the extension runs it before launch | not built |
| Launch | `/bead` session in a VS Code terminal, in the bead's worktree | not built |
| Concurrency cap | counter in the extension (start at 2) | not built |
| Stall detection | timer, only while VS Code is open | not built |
| Verify | the extension reruns build/tests in the worktree and checks handoff, per-AC evidence and test integrity before `dispatch-needs-merge` ([conventions.md](conventions.md#verify)) | not built |
| Merge watcher | detect a bead's merge on `main`; close, release, clean up — only if it was verified; otherwise flag it | not built |
| Takeover | focus the session's terminal; mark the bead `dispatch-human` | not built |
| Graph | state colours, footprint conflicts | not built |
| Bead panel (rung 1: status, handoff, footprint) | [architecture.md](architecture.md#bead-panel-bw-1vx5); verify results await the verify step | built (bw-1vx.5) |
| Attention inbox, queue, merge queue | views from [v2 §Cockpit](source/technical-design-v2.md#cockpit) | not built |

Not in lite: scheduling, the cache refinery, advisors (on-demand calls at most), unattended work.

This table states scope; the bead store is authoritative for which bead delivers each row and
its status — check `bd show` before relying on it.
