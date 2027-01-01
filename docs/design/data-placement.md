# Data placement

Where every piece of data Beadweaver records belongs: **bead**, **journal** or **coordination**.
Built as a table in [`src/dispatch/dataPlacement.ts`](../../src/dispatch/dataPlacement.ts) and held by the
`data placement` test (`src/test/suite/dispatch/dataPlacement.test.ts`), which fails when a `META_*` constant, a handoff
key or an event kind has no row. This page lists the rows; the table is the source. The bead that wrote it (bw-turs,
epic bw-kxaq) **moves no data**: later beads move what the table says (verify_claim, bw-akqa; measurement values,
bw-puau, below; the live store, bw-akng).

## How a journal key is written and read (bw-puau)

The table is also the router. `BdBackend.setMetadata`, `unsetMetadata`, `update` and `updateMany` send every key whose home is
`journal` to `<beads dir>/bw-events/<id>.measures.jsonl` as one `{v, at, key, value}` line (`value: null` records an unset),
and make no bd call for it; an `update` with nothing left for the store makes no bd call at all. `show`, `list` and `ready`
lay the journal over each bead's metadata: the newest record of a key wins, an unset hides the key, and a key the journal
has no record of keeps the bead's own value, so a bead not yet converted (bw-akng) reads as before.

There is one writer, `kit/hooks/lib/local-events.js`, and one reader, `kit/hooks/lib/journal-reader.js`, for events and
measurements alike. The extension types them in `src/backend/journal.ts`; the kit hooks require the writer; the metrics
scripts re-export both in `scripts/metrics/local-events.js` and lay the journal over `bd list` rows (`report.js`, `dora.js`).
No other file spells the `bw-events` directory (a test fails on one that does).

`dispatch_usage` is **not** split: it is one JSON string whose total and per-model breakdown are read together (the Bill,
capacity cost, efficiency), so it stays on the bead whole.

**Why a table.** A Dolt commit is permanent, and every bd write adds about 12 KB to the store for good (1.5 GB after
47 days; the backup push's integrity check then times out). bw-kszn moved the high-frequency events out; without a
standing rule the next key or event would be written to the bead by default. See the
[decision](../decisions.md#high-frequency-bw-events-live-in-a-local-per-bead-file-not-in-the-dolt-store-2026-11-17-bw-kszn).

## Converting the existing store (bw-akng)

`scripts/store/convert.js` moves a store written before the table to the new shape in one pass: it exports the beads,
archives the bd `events` audit table (not carried by an export), writes one journal record per journal-home value
(stamped with the bead's `updated_at`), drops those keys from the export, moves the old store directory into
`.beads/store-archive-<time>/old-store` (never deletes it; the report prints how to put it back), runs `bd init` and
`bd import`, collects garbage, exports again and compares the two exports field by field (every date, label, dependency,
comment and the metadata that stayed). `--rehearse <copy>` is the agent's run, on a copy of the repo directory; a
rehearsal reports what a live run would refuse. `--live` refuses while any bead carries a `dispatch-running`,
`dispatch-waiting` or `dispatch-verifying` label or an open bead's worktree is unclean, and is the user's to run; it
pushes nothing. Overwriting `refs/dolt/data` on the remote is the user's step, then `bd dolt push`.

## The rule for choosing

| home | holds | test |
|---|---|---|
| `bead` | current state and durable outcomes: handoff, evidence, verify result, merged commit, branch, worktree, cost total, the user's decisions | Another machine, the pack or a later session reads it after the fact, and it is written once per lifecycle transition |
| `journal` | what happened, and every measurement: `<beads dir>/bw-events/<id>.jsonl`, on this machine, never committed or synced | Display, telemetry or a value rewritten at every attempt; nothing on another machine needs it |
| `coordination` | machine-local leases: `<beads dir>/bw-coord/` | Only processes on this machine read it, and it is refreshed while it is held |
| `media` | a bead's demo output, text and media: `.beads/bw-media/<bead-id>/` in the main checkout, on this machine, ignored by git and excluded from search (bw-vbsy.1) | Large, binary or machine-specific, and shown to the user at Merge and after it; it must not enter the repo's history |

`media` is a fourth, machine-local class beside the journal, and is not a metadata home: no bead key holds a file. One
folder serves every worktree of the checkout: a session resolves it from its worktree through git's common dir
(`node scripts/demo/media-dir.js <id>` creates and prints it), the evidence readers (`demoMediaOf` and
`sharedDemoMediaOf` in `src/dispatch/demoMedia.ts`: the decision screen and the close-out bundle) read it by path, and
`handoff.js` records the folder in the bead's `demo_media` metadata when it holds a file. The folder outlives the bead's
worktree, so the demo still shows after the merge; a demo made on another machine is not here. A bead demoed before
bw-vbsy.1 has its demo committed under `docs/demos/<id>/`, which the readers fall back to when the shared folder is
empty. Film takes keep their own ignored folders under `docs/demos/`.

Check a key's readers before choosing: if the pack, another clone, or a view that must survive a lost local disk reads
it, it is a `bead` key. The pack reads `git_branch`, `git_worktree_path` and the handoff keys, so they stay on the bead.

## Bead metadata keys

### `bead`

`waiting_reason`, `hold_at`, `dispatch_wait_reason`, `dispatch_enqueue_set`, `dispatch_backend`, `dispatch_sling`,
`dispatch_session`, `claude_session_id`, `dispatch_started_at`, `dispatch_retry_count`, `merge_fix_count`, `merge_fix_target`, `merge_fix_total`, `parked_on`,
`billing_mode`, `session_boundary` (lifecycle state and ownership; the retry and merge-fix counts decide a budget, `dispatch_started_at`
is compared with `handoff_at`; `session_boundary` is read by the guards and shown at Merge).

`git_branch`, `git_worktree_path`, `git_repo_root`, `git_workspaces`, `git_declared_repos` (branch and worktree; the
pack reads the first two).

`outcome`, `summary`, `question`, `decision`, `tests_touched`, `handoff`, `ac_evidence`, `handoff_at` (the handoff; the
pack reads them).

`verify`, `failure_reason`, `verify_override`, `review_approval`, `merge_unwatched`, `review_rejection`, `review_done`, `review_failed`,
`ai_review`, `gate_approval`, `gate_decision`, `gate_override` (verify, review and approval: the user's recorded
judgments and the check result).

`merged_commit`, `merged_unverified`, `push_pending`, `pr_url`, `pr_branch`, `cleanup_terminal` (landing).

`red_main_test`, `red_main_commit`, `red_main_since`, `red_main_tier`, `red_main_seen_at`, `culprit_commit`, `culprit_bead`, `red_main_run`, `red_main_log`, `culprit_runs`, `culprit_logs`, `reverts_commit`, `revert_bead`,
`revert_conflict`, `reverted_by`, `revert_reason` (red main and revert).

`stack_rank`, `rank_value`, `rank_flywheel`, `rank_size`, `judged_at`, `judged_children`, `footprint`,
`closeout_report`, `cost_explanation` (planning and durable reports).

`dispatch_usage` (the cost total and its per-model breakdown, one JSON string kept whole; see "How a journal key is written and read"), `dispatch_plan_share` (a finished plan bead's share of the week and window, one JSON string fixed at session end, bw-erbt).

`validation_summary` (a bead's validation loop in one JSON line, written when verify lands it at Ready to merge, bw-tfwx.15).

`gas_city_bead`, `bw_origin`, `gc.work_outcome`, `gc.session_id`, `gc.claimed_at`, `gc.routed_to` (the Gas City
bridge; the pack owns them).

### `journal`

`dispatch_exit_code`, `dispatch_session_log` (rewritten at every session end), `first_commit_at`, `branch_commit_count`
(taken once at merge), `dx_rating`, `dx_note` (the user's rating of one merge).

### `coordination`

`verify_claim` (a lease: only a second window on this machine reads it).

## Event kinds

| kind | home | note |
|---|---|---|
| `verify` | `bead` | one attempt; a low-frequency outcome |
| `conflict` | `bead` | a low-frequency outcome |
| `conflict-resolved` | `bead` | read only, never written |
| `state` | `journal`, except to `needs-merge`, `needs-input`, `failed`, `merged` or `parked`, which are `bead` | durable outcomes another machine or a later session needs |
| `verb` | `journal` | |
| `sling` | `journal` | |
| `reconcile` | `journal` | |
| `dependency-repair` | `journal` | |
| `phase` | `journal` | |
| `step` | `journal` | |
| `session` | `journal` | |
| `decision-pick` | `journal` | |
| `decision-detail` | `journal` | |
| `decision-discuss` | `journal` | |
| `request` | `journal` | the user confirmed an action; a request with no later `result` is a pending action, restored at activation (bw-gyke.5) |
| `result` | `journal` | what came of a request, done or failed with the reason |
| `validation` | `journal` | an agent's `bw validate` request and its result (bw-tfwx.3); the durable result is the validation-results store |

The event routing is `isLocalEvent` (`src/backend/localEvents.ts`); the test checks it agrees with this table.

## Adding a key or an event kind

Add its row to `src/dispatch/dataPlacement.ts` and to the matching list on this page, choosing the home by the rule
above. The test names the one you missed.
