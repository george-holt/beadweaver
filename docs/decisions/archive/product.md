# Decisions — product and architecture

*(Archive, 2026-10-12: history, not required reading. Every entry below was classified under
bw-tvqe.6's criteria and folded into [docs/decisions.md](../../decisions.md) -- kept as a binding
decision, moved into a [docs/design/](../../design/index.md) page's own "Why", or settled as a
close reason with nothing further to carry forward. Kept here, unedited, only so a bead id cited
in a new entry's "Applies to"/"Rejected" field can still be traced back to its original write-up.)*

Dated entries about what Beadweaver is for and how it is shaped. Newest at the
bottom. Index: [index.md](index.md). Standing summary:
[../../decisions.md](../../decisions.md).

## Audience, jobs and MVP (2026-10-01, bw-c5g)

Decided by the user in a Q&A on 2026-10-01, recorded here because it existed
only in conversation and Beads memories until now.

- **Audience: Beads users broadly.** Options offered were "just me", "Beads
  users broadly" and "my team / company". Chosen: broadly. Consequence: the
  extension should behave well for strangers — onboarding when `bd` is
  missing or no `.beads/` workspace exists, clear errors, docs.
- **Jobs: all four are in scope long-term.** (1) a human-friendly UI for
  `bd` — browse, filter, create, edit, close; (2) supervising AI agents —
  who has claimed what, progress, stale claims, steering; (3) planning
  views — dependencies, epics, ready work, board/graph; (4) code ↔ issue
  linking — branches, worktrees, commits, files.
- **MVP: job (1).** Chosen over leading with agent supervision (more
  differentiated) because (1) is the foundation every other job builds on.
  This is the `bw-1vx` epic.
- **Distribution target: VS Code Marketplace and Open VSX** (so Cursor,
  Windsurf and VSCodium users get it), MIT license — but publishing is on
  hold; see [process.md](process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-bw-c5g).

Revisit if: the MVP ships and real users ask for a different job first.

## Gas Town and Gas City shape the backend interface now (2026-10-01, bw-c5g)

Options offered: "nice-to-have later", "shapes architecture now", "eventual
main goal". The user chose **shapes architecture now**.

Consequence: views never call `bd` directly. They talk to a backend/provider
interface, and the `bd` CLI adapter (`bw-1vx.2`) is its first
implementation. Gas Town and Gas City backends are *not* built now
(`bw-n4c`, `bw-hs8`, P3). Before the interface is designed,
the research spike `bw-7hi` should establish what Gas Town and Gas
City actually expose, so the interface rests on facts rather than guesses.

This is **intent**, not yet an invariant: nothing enforces it until the
interface exists in code. When it does, record here what enforces it.

## bd adapter: .beads/ check first, shell on Windows (2026-10-02, bw-1vx.2)

Two facts found against the real `bd` 1.2.2 shaped the adapter. Outside a
workspace `bd list --json` exits 0 with `[]`, so no-workspace is detected by
the `.beads/` directory before spawning. And on Windows `bd` resolves to an npm
`bd.cmd` shim: `execFile('bd')` fails with ENOENT, so the runner uses a shell
there and issue ids are validated against `[A-Za-z0-9._-]` to keep that safe.

Update to the entry above: the backend interface now exists in code
(`IssueBackend`, [src/backend/types.ts](../../../src/backend/types.ts)). Nothing
yet *enforces* that views avoid `bd` -- no views exist; the rule is still
convention until the first view lands. The interface is deliberately limited to
`list`/`show`/`ready`, per the "designed from evidence" rule; `bw-7hi` has not
run.

## Issues tree view: refresh by watching `.beads/**`, ignoring our own reads (2026-10-02, bw-1vx.3)

The Issues tree ([src/views/issuesTree.ts](../../../src/views/issuesTree.ts)) groups
`IssueBackend.list()` by status and refreshes on a manual command and on file
changes under `.beads/`. Answers the "how do views learn about outside changes"
open question in [architecture.md](../../design/architecture.md) for this view.

Facts found against real `bd` 1.2.2 on Windows (a throwaway `bd init` workspace):

- **No single `.beads` file signals every write.** `bd create` and `bd update`
  touch `.beads/last-touched`; one `bd close` touched only `interactions.jsonl`
  and a second touched neither; `bd dep add` and `bd label add` touched neither.
  So the watcher covers `.beads/**`, minus `.beads/worktrees/` (bead workspaces).
- **Read commands touch `.beads/embeddeddolt/**`.** `bd list`/`bd ready` rewrite
  dolt `noms` files, so a naive watcher refreshes forever. The provider ignores
  file events while a read is in flight and for 1.5 s after it ends, and debounces
  real events by 300 ms.
- **Accepted cost:** an external write landing inside that 1.5 s window is missed
  until the next event or a manual refresh. Chosen over polling or diffing
  payloads; revisit if it bites.
- First workspace folder only; multi-root is still an open question.

## BeadWeaver v2 technical design is the governing spec (2026-10-03, bw-wurv)

The user supplied *BeadWeaver — Technical Design (v2)* (authored 2026-10-02), kept verbatim at
[design/source/technical-design-v2.md](../../design/source/technical-design-v2.md). It reframes
the product: a **dispatcher** made of a VS Code cockpit plus a Gas City pack, over two backends
— **lite** (beads only, any OS including native Windows) and **Gas City** (WSL 2) — sharing one
set of bead conventions (`dispatch-*` labels, `draft`, `formula:*`, footprint and handoff
metadata). The first release is **Lite v0 on Windows**. A comparison against the repo on
2026-10-03 found the built code (backend interface, `bd` adapter, Issues tree and list) reusable
but none of v2's dispatch behaviour present, and five conflicts with existing decisions. The
user's answers, same day:

1. **Audience.** Beads users broadly becomes a *lower priority*, not dropped. It supersedes the
   "audience is Beads users broadly" emphasis of
   [Audience, jobs and MVP](#audience-jobs-and-mvp-2026-10-01-bw-c5g) and its "MVP is job 1":
   the first release is now Lite v0 (job 2, agent supervision, made concrete). Onboarding for
   strangers, create/edit/close, multi-root and other editors move to backlog.
2. **Merge mode: support both.** A setting with values `human` (default; v2's "George merges")
   and `auto` (agent merges and closes, as `/bead` does today; later v2's narrow automated
   refinery). In `human` mode a session stops at `dispatch-needs-merge` and never merges or
   closes; something that watches `main` closes the bead after the human's merge. Both modes
   use the same labels, so switching changes behaviour, not data.
3. **Hooks: project-local, globals untouched.** Dispatch conventions are implemented as scripts
   in this repo wired through the project `.claude/settings.json`, so other projects using the
   global `~/.claude` hooks are not disturbed. Caveat recorded: Claude Code *merges* global and
   project hooks — local hooks add, they cannot disable globals. Known interaction: the global
   stop guard blocks a session that still owns an open bead, which a `human`-mode session at
   needs-merge does; the planned answer is that the session hands off via
   `bd-session-release.js` (its done/remaining/verification fields approximate v2's handoff
   metadata). The global close guard (merged before close) matches v2. Any further conflict gets
   a narrow, project-config-keyed opt-out in the global hook as its own bead, never a fork. The
   extension depends only on bead data, never on which hooks wrote it, so a user with no hooks
   still gets lite mode.
4. **Backlog review** — approved; proposed by this bead and applied after user approval.
5. **Gas Town keeps its own backend and epic, and must be turn-key.** Per Gas City's "Coming
   from Gas Town" doc, Gas City is the platform Gas Town's machinery was extracted into, Gas
   Town now runs as a pack on it, and both share the beads data model (`gt` maps to `gc` +
   `bd`). The agent proposed folding Gas Town into the Gas City backend on that basis; **the
   user rejected it**: someone already running Gas Town should not have to know or configure
   any Gas City particulars, so Gas Town support is a separate, turn-key backend (epic
   `bw-n4c`), even if it shares implementation with the Gas City backend underneath. Both stay
   behind Lite v0 in priority. The research spike `bw-7hi` narrows to v2's still-open questions
   for both.
6. **The pack lives in this repo** (under `pack/` when it exists), so one bead can change a
   convention in both the extension and the pack. Split later only if needed.
7. **The WSL 2 migration is tracked in this repo**, as its own epic, lower priority than Lite v0
   and ahead of the Gas City backend that depends on it (rollout phase 2).

Unchanged: the backend interface rule (views never call `bd` directly), the private-repo /
no-publishing rule, no outcome layer, and the Autonomous-local git profile *for this repo's own
development* — merge mode (2) governs beads the cockpit dispatches.

Revisit if: lite v0's gate (a week of parallel beads launched from the cockpit with no
collisions) fails for a reason the conventions cannot fix, or the WSL 2 move is abandoned.

## No bead reaches needs-merge or closes without verify (2026-10-03, bw-napq)

The user's concern on reviewing the v2 adoption: "we may not verify." Two gaps were real. v2's
verify step lives in the Gas City formula, and [lite-v0.md](../../design/lite-v0.md) had no
equivalent, so a lite bead would reach `dispatch-needs-merge` on the session's word alone. And
the merge watcher was specified (as an inference, "to confirm") to close any bead whose merge it
detected — but a merge does not show the acceptance criteria were met.

Agreed with the user, same day: lite gets the same verify step as v2 (the dispatcher reruns
build and tests, checks the handoff and test integrity); the handoff gains `ac_evidence`, one
entry per acceptance criterion, and verify fails on a missing or not-met one; the merge watcher
closes only beads that were `dispatch-needs-merge` when merged and flags any other merge; `auto`
merge mode goes through the same gate via a project-local hook. Spec:
[conventions.md](../../design/conventions.md#verify).

Revisit if: per-AC evidence proves too noisy to be useful, or a criterion class keeps passing
verify and failing review — that is the signal to bring `bead-reviewed` forward.

## Footprint format: JSON array of globs, any overlap refuses (2026-10-03, bw-ctfp)

v2 left the footprint's metadata format open and resolves footprints against a
`contention.yaml` of hotspots. Lite v0 needs a machine-readable footprint now, and
`/plan-epic` only wrote prose.

Decided: `metadata.footprint` is a JSON array of repo-relative path globs (`*`, `?`, `**`; no
braces, classes or negation), compared by a dependency-free pure check in
`src/dispatch/footprint.ts` — two footprints overlap if some path could match both, and in v0
any overlap refuses the launch. `contention.yaml` hotspots are deferred. No glob library: the
syntax is small and the check must answer "could both match", which matchers (path → bool) do
not. A glob ending in a plain name also covers what is beneath it, so `src/dispatch` is the
directory; a wildcard last segment names files only. Spec:
[conventions.md](../../design/conventions.md#footprints-shelved).

Revisit if: refusing every overlap serializes too much work (the signal to build hotspots), or
authors need syntax the check rejects.

## Backend writes: free text on stdin, inert args, response read-back (2026-10-03, bw-rmar)

Decided: the five backend writes confirm against bd's own JSON response (a disagreeing echo is
`bad-output`, bd's exit-0 `[]` for an unknown id is `command-failed`); the close reason travels on
stdin rather than argv; argv-borne values must match an inert character set. Why: `execBd` uses a
Windows shell, so quoting free text on the command line is unsafe, and bd exits 0 for several
failure shapes, so exit codes alone prove nothing. Spec:
[architecture.md](../../design/architecture.md#the-bd-adapter).

Revisit if: bd starts exiting non-zero for unknown ids. (The metadata-value trigger fired in
bw-nwcg: `verifyBead`'s JSON record was rejected by the inert check, so `setMetadata` now sends
non-inert values via `--metadata @file`; checked against real bd 2026-10-05 — it merges, and a
JSON-looking string reads back as the identical string.)

## Launches are serialized per host; the dispatch-running label is the cap counter (2026-10-03, bw-phfp)

Decided: `Launcher` queues launches in-process and re-reads `bd ready`/`bd list` inside the
queue, right before writing `dispatch-running`; the cap counts beads carrying that label (durable,
shared with other windows) rather than terminals. Why: the label is the held state every later
check reads, so serialization plus a fresh read makes "two launches both win" impossible within one
host without a side database. Takeover requires a live terminal and swaps labels add-first so a
live session is never unlabelled. Spec: [conventions.md](../../design/conventions.md#launch-and-takeover).

Revisit if: parallel windows on one repo are used (needs a bd-side compare-and-set or a lock), or a
stale `dispatch-running` label after a VS Code restart starts eating cap slots (the stall timer,
bw-exnc, is the intended fix).

## Inbox: answers go to bead notes; stall = idle `dispatch-running` (2026-10-03, bw-dzsp)

Decided: a human's answer to a needs-input question is appended to the bead's notes via
`bd note --stdin` (new `IssueBackend.appendNotes`), then read back. A bead is *stalled* when it is
`dispatch-running` and its `updated_at` is older than 30 minutes (a constant; no timer or setting
yet). Two metadata keys the inbox reads, `failure_reason` and `merged_unverified`, are named in
[conventions.md](../../design/conventions.md#inbox-inputs); their writers (verify, merge watcher) are
not built. Why notes: the bead says so, and a fresh relaunched session sees them with `bd show`.
Why `updated_at` for stall: the only activity signal bd keeps; a session that works long without
touching its bead reads as stalled, so the threshold is a tunable guess, not a measurement.

Revisit if: the stall timer bead measures real session gaps, or the verify/merge-watcher beads pick
different key names.


## Merge detection: reflog tells "merged" from "fresh" (2026-10-04, bw-zywh.1)

Decided: `gitMergeGit` ([src/dispatch/mergeGit.ts](../../../src/dispatch/mergeGit.ts)) returns the
first-parent merge commit on `main` that pulls the branch tip in through a non-first parent, or,
when the tip sits on `main` itself (fast-forward), the tip — but only if the branch's reflog has a
`commit...` entry, i.e. the branch ever carried work of its own. Why: a fresh bead branch's tip is an
ancestor of `main`, and a fast-forward-merged branch has the same graph shape; only the reflog
differs, and it survives a rebase onto a moved `main` (that adds only `rebase...` entries). git runs
via `execFile` without a shell, so a branch name is never interpreted.

Residual: reflogs are local and expire (default 90 days unreachable / 30 reachable), so a
fast-forward-merged branch whose reflog is gone reads as not merged — the safe direction, since a
false "merged" closes a bead. Merge detection is unavailable when `main` is only a remote ref.

Revisit if: bead branches stop being created and committed in the same clone (e.g. a remote
backend), or stalled "merged but never closed" beads show up from expired reflogs.

## Inbox panel: the page is untrusted input; diff is a text document (2026-10-03, bw-wmkt)

Decided: the inbox webview runs one nonce-tagged script, and every message it posts is checked
against the inbox the host last rendered: an answer is accepted only for a needs-input id in that
list, and a diff reads the branch recorded on the bead, never one the page sends. Open diff shows
`git diff main...<branch>` in an untitled `diff` editor rather than a custom diff view or the Git
extension's API; the branch name is rejected unless it matches `^[A-Za-z0-9][A-Za-z0-9._/-]*$` so it
cannot be read as a git option. Unsent answers are kept in the webview's saved state because any
bd change re-renders the page and would otherwise wipe what is being typed.

Revisit if: a side-by-side per-file diff is wanted (the bead panel already lists changed files), or
the inbox needs more actions than answer and diff.
## Queue ranks on graph inputs from `blocks` edges, age from created_at (2026-10-04, bw-1vx.4)

The lite queue ranks by effective priority, then unblock count, then age, then id. Only `blocks`
dependencies feed the graph inputs; `parent-child` and other types do not, so an epic's priority
does not leak onto its children. Age uses `created_at` because bd records no "became eligible"
time. Ineligible beads are shown, not hidden, so the human sees why a ready bead will not launch.
Alternatives: counting parent-child edges (rejected: an open epic would make every child
inherit its priority and "unblock" the epic); a weighted score (v2's formula needs planner
judgments, which lite does not have).

Revisit if: bd gains other blocking dependency types, or an eligible-since timestamp.

## Read path: embedded bd plus export snapshot, not a Dolt server (2026-10-05, bw-eyrh)

Context: the adapter spawns one `bd ... --json` per read (~425 ms p50 embedded, 500 beads). The
spike ([findings](../../spikes/dolt-server-reliability.md)) measured the alternatives on native
Windows: server mode with per-call `bd` ~250 ms, pooled SQL 2.6 ms, reading the exported JSONL
snapshot 1.4 ms (`bd config set export.auto true` makes `bd` refresh it after its own writes).

Options: (1) stay on per-call spawn; (2) Dolt server + pooled SQL; (3) embedded + export
snapshot. Chosen: **(3) for the views' reads**, with writes and anything the snapshot lacks
staying on spawned `bd`. Server mode recovered well (auto-restart after `kill -9`, stale pid
ignored, no acknowledged write lost) so it was not rejected on reliability — it was rejected on
cost for no extra read speed: a separate `dolt` binary the user must install (embedded needs
none), one persistent 90–340 MB process per project that nothing stops when the editor closes,
and an unrecoverable-by-the-user version-skew failure (a backup made by bd's embedded engine
cannot be opened by dolt 1.83.1, only by 2.4.1). Server mode also changes ports on every start
(not 3307), so a direct-SQL client must re-read `.beads/dolt-server.port` each time.

Follow-up: bw-kyww (adapter snapshot read path). Gas Town needs server mode regardless; a
snapshot-reading adapter keeps working under it.

Revisit if: dispatched runs show write queueing (embedded: 8 concurrent writers had a 10.4 s
worst case vs 1.9 s on a server); a view needs sub-second freshness for writes made outside
`bd`; or the snapshot grows too large. Unverified in the spike: sleep/resume, editor-close
behaviour with the extension host, a fresh-machine `dolt` install.

## Footprints are shelved: no file-contention concept or enforcement for now (2026-10-05, bw-mafk)

Context: the dispatch-views design review ([dispatch-views.md](../../design/dispatch-views.md)) found
that no bead in this repo carries `metadata.footprint` (0 of 62, 2026-10-04). Under "no
footprint, no launch" ([bw-ctfp](#footprint-format-json-array-of-globs-any-overlap-refuses-2026-10-03-bw-ctfp))
that makes every bead ineligible. Gas Town and Gas City have no footprint concept either: Gas Town
catches collisions after the fact, in its Refinery merge queue.

Decided (user, 2026-10-05): Beadweaver does not have footprints or file-contention checks for
now. It neither introduces the concept in new views nor enforces it. This **reverses bw-ctfp**
and departs from v2 principle 8 ("footprints … held from sling to merge") and v2 eligibility
rule 3. The idea is kept as backlog bead `bw-mafk`. The code already built for it (eligibility
rule 3, verify's footprint-drift check, graph conflicts, the bead panel's footprint section,
the `/dispatch` prompt line) is removed or disconnected under its own bead. Until that lands, the
spec pages still describe the built behaviour.

Revisit if: parallel sessions actually collide on files in practice. That is the evidence that
would justify reviving `bw-mafk`.

## One shared snapshot read behind a read interface (2026-10-05, bw-bhmc.1)

Context: with every panel open, one `.beads` change cost 7 + (open bead tabs) `bd` calls, each
about 0.8 s at machineTranslate size, and the calls mostly serialize
([dispatch-views.md §13](../../design/dispatch-views.md)). The read path is undecided until bw-gwze.

Decided: all display reads go through `SnapshotSource` ([architecture.md](../../design/architecture.md#one-shared-read-bw-bhmc1)),
behind `SnapshotReader`. Departures from the bead's text, each deliberate:
- The read stays `bd list --json` (non-closed), not `bd list --all --json` as the bead
  description says; `--all` would add every closed bead to the tree, queue and graph inputs, which
  is a product change belonging to the model slice. Consequence: `show` of a closed bead (a tab
  left open on a bead that closes) falls back to `bd show`.
- `ready` is read lazily per snapshot rather than with every list, so a change costs one spawn
  unless the Queue is open (then two). The design wants `ready` derived from the list instead
  (dispatch-views.md, "does not call `bd ready` on every refresh"); that is a later slice.
- Launch, takeover and verify keep fresh reads: they act on what they read.
- The own-read quiet window stays (moved into the source); replacing it is bw-kyww.

Revisit if: the read path changes (bw-gwze), or a surface needs a read the snapshot cannot serve.

Measured 2026-10-05 (bw-bhmc.1, acceptance criterion 5) on machineTranslate's store (`jastudy`, 350
non-closed beads, bd on Windows, 3 runs). Data-ready time after a change, i.e. bd spawn wall time;
render time is not included. **Before:** the seven concurrent calls the panels made (6 × `list`,
1 × `ready`) took 3657, 3271, 3377 ms. **After:** one `list` took 702, 683, 806 ms; `list` +
`ready` (Queue open) 1022, 1030, 1068 ms. Reproduce by timing those `bd` invocations with
`Promise.all`. Not measured: open bead tabs (each was one more `show` before, now none) and
time-to-pixels in VS Code.

## The dispatch model derives readiness and held states from the list snapshot (2026-10-05, bw-bhmc.2)

Context: `deriveDispatch` ([dispatch-views.md §9](../../design/dispatch-views.md)) is the pure core
every cockpit surface renders. The design leaves several rules open; these are the choices built.

Decided (code: `src/dispatch/model/graph.ts`, `src/dispatch/model/dispatch.ts`):
- **The snapshot has no `ready` set.** It is `{issues (including closed), liveSessions, now}`.
  Readiness is computed per §4.3: not held, not deferred, no open `blocks` blocker. §8's diagram
  still shows `ready` in the snapshot; that is superseded by §4.3.
- **A blocker is any non-closed bead, whatever its type**, as `bd ready` treats it (and as the
  queue did); the handoff's "open *work item*" is not followed, so an open epic that is
  `blocks`-depended on does hold its waiter.
- **Held** = a known `dispatch-*` label, or status `in_progress` without one ("outside the
  dispatcher"). A label wins over status. An unknown `dispatch-*` label does not make a bead held
  (it still fails the label gate). `deferred` is its own state, not `waiting`.
- **State precedence for an open bead:** deferred, then `draft` (even if blocked), then `waiting`
  (unmet blockers), then `gated` (label or criteria gate fails), else `ready`.
- **Gates** are deps, label, criteria, all reported, first failing one named. Label and criteria
  reuse `checkEligibility`; `gateLabels` is added to the label gate. A held bead has no gates.
- **Stale** uses `updated_at`, falling back to `created_at`: the snapshot has no `started_at`, and "untouched
  for N days" is what the human cares about. It applies to the hatched states only, not "outside".
- **Needs you** = session lost, failed, needs input, awaiting merge (§4.1), plus a stale
  `dispatch-human` bead and a non-held, non-draft bead carrying a gate label. Missing criteria is a
  count (`ledger.noCriteria`), not a list entry. Each bead appears once.
- **Rank** covers ready beads only, in both modes. Epic order is (epic bd priority, created_at,
  id); a bead with no epic sorts after every epic. Ties after the first two keys: more unblocked
  beads, then older, then id (the queue's order). No score until phase 6.
- **Suggested batch** = the first `cap − slotsUsed` ids of the active order (no footprints to
  filter on).
- A derivation over 50 ms logs a warning (`deriveDispatch`'s `warn`, default `console.warn`);
  nothing else is done about slowness yet (§13: memoize over a condensed DAG if a store trips it).

Revisit if: the pinned test against `bd ready` output (§4.3) shows the readiness rule drifting, or
a store's derivation trips the 50 ms warning.

## Storage modes: the snapshot read path stands, the "not a server" scope is narrowed (2026-10-05, bw-gwze)

Context: bw-eyrh chose embedded `bd` plus the `export.auto` snapshot with only embedded and one
per-project server in view. Phase 0 must now support three storage setups (embedded, a local Dolt
service, a remote Dolt service). Spike [findings](../../spikes/dolt-storage-modes.md) ran all of them
on native Windows (the remote simulated on loopback).

Decided: **(1) The read path stands**: views read the exported snapshot, writes and gaps go through
spawned `bd`, in every mode (the snapshot was written identically in embedded, per-repo server,
shared server and remote; in the three local setups, bead worktrees share the main
checkout's one file — not tested on remote). **(2) This
narrows bw-eyrh's "not a Dolt server":** local and remote services are supported modes, not
rejected ones; embedded + snapshot stays the lowest-cost default. **(3)
Amendments to the read path:** set `export.interval` low (the default 60 s throttle left the
snapshot behind by every write inside the window); in remote or any multi-client setup add a
spawned reconcile, because another client's write does not reach the local snapshot. **(4)
Storage mode is detected, not configured (proposed, unbuilt):** an adapter-level `StorageProfile` read from
`.beads/metadata.json` and `config.yaml`, with the password only ever in the per-workspace spawn
environment (shape: findings, Q5).

Why not reverse to pooled SQL: no measured need (bw-eyrh: snapshot 1.4 ms vs SQL 2.6 ms, loopback), it adds
a driver, and its remote numbers are unmeasured.

Hazards the extension must handle, each observed: a prefix collision on a shared server locks the
*first* project out (`PROJECT IDENTITY MISMATCH`) while the second adopts its data, with no warning
at init; the shared server is not auto-started (per-repo is) and is a fixed-port singleton; a
globally exported `BEADS_DOLT_PASSWORD` reaches every project's `bd`; `bd dolt show` can report
healthy while reads fail; `SSL_CERT_FILE` is ignored on Windows, so a self-signed server cert is
rejected.

Revisit if: a remote server is used over a real network (latency and drop behaviour are
unmeasured); a trusted-CA TLS setup contradicts the findings; or snapshot reconcile cost on remote
proves too high.

### Multi-root collision preflight (2026-10-05, bw-qscg)

Built the cheap detection the Dolt storage spike asked for (findings Q3). `src/backend/storageCollision.ts`
reads each workspace folder's `.beads/metadata.json` and `config.yaml` (no `bd` spawn) and warns, once per
distinct collision, when two folders resolve to the same (server, database) under different `project_id`s.
Server identity is `shared` when `dolt.shared-server: true` (flat or nested key), else `host:port` from
metadata; embedded folders and per-repo servers have none, because their data dirs are separate. The same
`project_id` in two folders is one project and does not warn. `PROJECT IDENTITY MISMATCH` on a bd read now
maps to the `identity-mismatch` `BackendError` kind instead of `command-failed`.

Not built: the other distinct error kinds the spike proposed (`database not found`, `Dolt server
unreachable`, `Access denied`, `x509`); only the identity mismatch was in scope. Unverified, as in the
spike: `aa-` vs `AA-` near-collisions and a data-less first project. The views still read only the first
workspace folder, so this warns about the others rather than supporting them.

### Built (bw-srza, 2026-10-05)

`StorageProfile` detection, per-workspace spawn env and the distinct error kinds are built as the
spike's Q5 proposed, with these choices: detection is a plain function over the two files (no YAML
dependency; one config key is matched as a top-level line); "remote" means a persisted
`dolt_server_host` (a managed per-repo server writes none, checked on bd 1.2.2), so a loopback
external server is still remote; the password reaches only a remote profile and only the spawn
env of that workspace's `bd`. `ensureReady`, `snapshotAuthority`, cross-folder collision warnings
and the password-entry command are not built.

### Queue and Sessions trees: relaunch and hand back semantics (2026-10-05, bw-bhmc.4)

Slice 4 of [dispatch-views.md](../../design/dispatch-views.md) built the first cockpit that works without a
webview. Choices the design left open, and the places the build departs from its text:

- **Relaunch is a Launcher method, not a second `launch`.** `launch` requires the bead to be in `bd ready`
  (open), which a held bead never is. `Launcher.relaunch` accepts only session-lost (`dispatch-running`, no
  live terminal) and answered (`dispatch-needs-input`) beads, refuses while a terminal is live, writes no new
  sling record (the first launch's rank stays), and for `needs-input` swaps the label add-before-remove and
  cap-checks, restoring the label if the terminal cannot open. The launcher learns liveness through a new
  `SessionTerminals.isLive`. Answering (`answerQuestion`) does not change the label, so every `needs-input`
  bead is offered for relaunch, answered or not.
- **Hand back does not reopen the bead.** The design (§4.6) says removing the label "returns the bead to
  eligible". A held bead is `in_progress`, and `bd ready` lists only open beads, so after a hand back the
  bead shows as "in progress outside the dispatcher" until a human reopens it. The acceptance criterion (remove
  the label, and `failure_reason` for a failed bead; read it back) is what was built. Whether hand back
  should also set status open, and what that does to the bead's worktree and `claude_session_id`, is a
  follow-up bead. `IssueBackend.unsetMetadata` was added for `failure_reason` (bd's echo must no longer carry
  the key).
- **Sling records rank only.** The model has no score until phase 6 (§4.8), so the sling record carries the
  bead's 1-based position in the shown queue and no score components.
- **`buildQueue` is retired with the tab.** The tree shows the model's `queue`, so the two cannot disagree
  (§4.8). The tab's ineligible list and "why this bead" line went with it.
- **Esc on the hand-back note cancels the hand back; an empty note is no note.** The confirmation comes first.

Revisit if: a user expects Hand Back to put the bead back in the queue (the follow-up bead).

### Epics tree: bands, the description symbols, Focus and the rank toggle (2026-10-06, bw-bhmc.6)

Slice 6 of [dispatch-views.md](../../design/dispatch-views.md) (Q2, Q11). Choices the bead left open:

- **Bands list only epics that exist.** The tree shows P0..P4 headings only for a priority that holds an open
  epic; five mostly-empty headings are noise. Order inside a band is `model.epics`' (priority, created_at, id),
  so the tree and the queue's epic rank cannot disagree.
- **Description `●a ◌b · n eligible`.** The bead gave the format but not the symbols' meaning. Built:
  `●` = open beads of the epic that are held (in a session, session lost, needs input, failed, awaiting merge,
  yours, outside), `◌` = open beads that are not held, `n eligible` = the ready ones. Closed beads are not
  counted here.
- **Set Epic Priority is `bd update --priority`, read back twice.** `IssueBackend.setPriority` checks bd's
  echo (`bad-output` if it disagrees; a priority outside 0..4 is refused before bd is called);
  `DispatchActions.setEpicPriority` refuses a non-epic, refreshes so the queue re-ranks, then re-reads the bead
  and throws if its priority is not the one asked for. Two epics in one band still cannot be hand-ordered (Q11).
- **Toggle Ranking Mode writes `beadweaver.ranking.epicMode`** at the narrowest scope where it is already set
  (folder, workspace, else user), so the write is not shadowed by an override. The existing configuration-change
  listener re-derives the store; the Queue tree follows through the store, not through the command.
- **Focus Epic sets `DispatchStore.focusEpicId`** and reveals/expands the epic in the Epics tree (target icon).
  It filters nothing yet; the Dispatch panel's graph (bw-bhmc.8) is its consumer.

Revisit if: users want empty bands shown as drop targets, or `●` should count only live sessions.

### Needs-you tree, badge, status bar and notifications (2026-10-06, bw-bhmc.5)

Slice 5 of [dispatch-views.md](../../design/dispatch-views.md). Choices the design and the bead left open:

- **The tree is `model.needsYou`, nothing more.** Acceptance criteria 1 and 2 tie the groups and the badge to the
  model's list. That list has no *stalled* (the StallMonitor's answer, not in the snapshot) or *merged, criteria not
  confirmed* (a metadata key the model does not read), which the bead's description also lists. They stay in the
  Inbox tab, which is why the tab is kept ("until the tree covers everything"). Folding them into the model is a
  follow-up bead.
- **"Held" in the status bar** is the hatched states (session lost, needs input, failed, awaiting merge, yours):
  held with no live session, the design's "in flight, no session" (§4.1). `n` in `n/cap` is the slot count (the
  `dispatch-running` labels, §4.2). The warning shows when `free > 0` and the queue is non-empty.
- **Notifications fire on entries that newly join the list** (same bead and kind), only for kinds in
  `notifications.notifyOn` (default: session lost, failed, needs input, awaiting merge; the others only badge). The
  first model after activation is a baseline, so reopening VS Code does not re-announce what already waited.
- **Status bar click** focuses the Queue tree (`beadweaver.queue.focus`) until the Dispatch panel exists (bw-bhmc.7).
- **Answering does not relaunch**, as in the Inbox: it appends to notes and reads back; the Relaunch inline action
  sits beside it on the tree row.

### Fold stalled and merged-unverified into Needs you; retire the Inbox tab (2026-10-06, bw-aujf)

bw-bhmc.5 left two Inbox categories out of `model.needsYou` — *stalled* (the StallMonitor's answer,
not on the snapshot) and *merged, criteria not confirmed* (`META_MERGED_UNVERIFIED`, a metadata key the
model did not read) — and kept the Inbox tab open for them
([decision](#needs-you-tree-badge-status-bar-and-notifications-2026-10-06-bw-bhmc5)). Both are now on
`DispatchItem` (`stalled`, `mergedUnverified`) and `NeedsYouKind` ([dispatch.ts](../../../src/dispatch/model/dispatch.ts)),
and the Inbox tab, which had nothing left to show that the Needs-you tree didn't, is retired:

- **`DispatchSnapshot.stalledIds`** carries the StallMonitor's answer in (`DispatchStore`'s constructor takes
  a `stalledIds` accessor, read fresh each refresh, same pattern as `prefs`); `extension.ts` now builds the
  `StallMonitor` before the `DispatchStore` so it can pass `() => new Set(stallMonitor.stalled())`. `stalled`
  is true only for `in-session` items — a `dispatch-running` bead whose session is already gone is
  `session-lost`, a different kind, not stalled.
- **`mergedUnverified` takes priority over every other `needsYou` kind** for a bead, mirroring the old Inbox
  `classify`'s "checked first": a bead's branch reaching `main` unverified is the thing to act on regardless
  of what dispatch label it still carries.
- **New kinds are in `NEEDS_YOU_KINDS` (so `notifyOn` accepts them) but not in `DEFAULT_NOTIFY_ON`**, matching
  `stale` and `gate-label`: badge and tree always show them, notifications are opt-in.
- **The Inbox tab's own features were already redundant.** `beadweaver.answerQuestion` and
  `beadweaver.diffBead` (generic, per-id commands the Needs-you tree's `needsyou.needs-input` /
  `needsyou.awaiting-merge` rows already ran) do everything `InboxPanel`'s answer box and Open diff button
  did. The Dispatch panel's "Open diff" action, which used to open the whole Inbox tab
  (`{ command: 'beadweaver.openInbox', withId: false }`) because the diff flow "lived only" there, now runs
  `beadweaver.diffBead` with the bead id directly. `gitBranchDiff` moved from `inboxPanel.ts` to
  `beadMenuActions.ts` (where `diffIfAwaitingMerge`, its only other caller, already lived).
  `beadweaver.openInbox`, `InboxPanel`, `inboxModel.ts`, `inboxHtml.ts` and their tests are deleted;
  `inboxAnswer.ts` stays (still `answerQuestion`'s home).

Revisit if: a future category needs an action the generic row commands cannot express (the Inbox's answer
box and diff button both turned out to already have a command-based equivalent; a new kind should check for
one before growing a bespoke UI again).

## Snapshot file reads with a spawned bd fallback (2026-10-05, bw-kyww)

Context: bw-eyrh measured a spawned `bd list --json` at ~425 ms against ~1.4 ms to read the exported
snapshot; bw-gwze kept the snapshot read path for all three storage modes and asked for a low
`export.interval` and, for remote stores, a spawned reconcile.

Decided (code: `src/backend/snapshotFile.ts`, wiring in `src/extension.ts`; spec:
[architecture.md](../../design/architecture.md#reading-the-export-snapshot-bw-kyww)):
- **The snapshot is read only when `export.auto` is on, and is never enabled silently.** `bd config set`
  rewrites `.beads/config.yaml`, which is tracked (found when a test run of it dirtied this repo's own
  config). A one-time prompt and the command `beadweaver.enableSnapshotReads` do it on request; until then
  reads are spawned as before.
- **Freshness is mtime against our own last write**, not against bd's internals. A write by another
  process is seen when bd re-exports; `export.interval` is set to 1 s on enabling to shrink that window.
  Verified against real bd (scratch workspace, interval 1 s): a write followed at once by a read returned
  the new state each time, from the snapshot when bd had re-exported inside the write, and via the
  spawned fallback (`fallback:stale`) when the export was throttled; 4 writes, 4 correct reads.
- **Any doubt falls back to the spawned bd**: missing, stale, unparseable, a row without id/title/status,
  a `blocks` edge to a bead not in the file, or (remote service) the 30 s reconcile.
- **Defer, not drop (carried from bw-bhmc planning).** `SnapshotSource.requestRefresh` no longer drops
  events inside a read or its quiet window: one during a read is the trailing read; one in the window gets
  a confirming read after it. A confirming read that changes nothing does not chain, so a spawned read's own
  `.beads` footprint cannot loop.
- **Departures:** `ready` is derived from `blocks` edges, so `waits-for` and `conditional-blocks` are
  ignored; it matched `bd ready` on this repo's 98 beads. `show` stays on bd (the export lacks comment
  bodies and `bd show` is what the bead panel already uses).

Measured 2026-10-05 on this repo (32 non-closed of 98 beads, Windows, bd 1.2.2): spawned
`bd list --json` p50 471 ms / p95 674 ms (12 runs) against the snapshot read p50 0.9 ms / p95 1.8 ms
(200 runs), both through the adapter's own `list()`. That is the data-ready cost of the tree refresh's read;
render time is not included. Reproduce: time `BdBackend.list()` against `SnapshotFileReader.list()` over
a `bd export` file.

Revisit if: bd changes the export row shape, a store relies on dependency types other than `blocks` for
readiness, or users report a view lagging behind a write made outside VS Code by more than the interval.

### Snapshot `ready` now models `waits-for`/`conditional-blocks`; live comparison blocked by this machine's Dolt server (2026-10-06, bw-hhfj)

Context: bw-hhfj asked to check bw-kyww's "ready is derived from `blocks` edges only" departure against a
store using `waits-for`/`conditional-blocks`, and to exercise the remote-service reconcile against a real
remote Dolt service rather than bw-gwze's loopback simulation.

Decided (code: `src/backend/snapshotFile.ts`; tests:
`src/test/suite/backend/snapshotFile.test.ts`; spec:
[architecture.md](../../design/architecture.md#reading-the-export-snapshot-bw-kyww)):
- **`ready` now treats `conditional-blocks` the same as `blocks`** (bd's unblocking rule is uniform —
  "ready when ALL blocking dependencies are closed" — regardless of *why* B is blocking-dependent on A;
  [upstream docs](https://beads.gascity.com/core-concepts/dependencies)), and **treats `waits-for` as
  gating on every `parent-child` child of the target**, not the target itself ("B waits for all of A's
  children" — fan-out aggregation). Both were previously ignored entirely, so a snapshot-derived `ready`
  could show a bead as ready that `bd ready` would not. TDD: 3 new tests written red against the
  pre-fix code (confirmed failing), green after the fix; full suite 667 passing, 0 failing (one
  `gitMergeGit` timeout seen on an earlier run reproduced as a pass on rerun — pre-existing flake,
  unrelated to this change).
- **Not verified against a live `bd ready`** on a store actually built with these edge types, and the
  remote-reconcile criterion was not exercised against a real remote Dolt service. Both require a working
  `bd` here, and this repo's shared Dolt server was unreachable for the entire session: `bd doctor`
  reported "database not found: beadweaver" at the server `bd dolt status` showed running on; `bd
  bootstrap` (the documented recovery path) then failed with "table has unknown fields" — a schema-skew
  error, i.e. the server's `beadweaver` database is on a different bd schema version than this client's
  1.2.2. Not fixed here: `--ignore-schema-skew` or re-running bootstrap destructively would touch shared,
  multi-session state (the dispatcher may have other bead workers reading the same shared server
  concurrently) for a problem outside bw-hhfj's code scope. Filed as its own bead rather than worked
  around.
- The `conditional-blocks`/`waits-for` semantics above come from beads' own hosted docs
  (`beads.gascity.com`), not from reading this machine's `bd` source or running it against real data,
  because neither was possible. If bd's actual schema differs from that documentation, this divergence
  is unverified in the strongest sense: no local reproduction was possible at all, not merely skipped.

Revisit when: the shared Dolt server here is restored (resolve the bead filed for it, then run `bd dep add
<a> <b> --type waits-for` / `--type conditional-blocks` against a real store and diff against this
reader's output), or bd's own source/changelog can be read directly instead of via its hosted docs.

### Dispatch panel: Preact, one posted model, ids checked against it (2026-10-05, bw-bhmc.7)

Slice 7 of [dispatch-views.md](../../design/dispatch-views.md) built the Dispatch editor tab. Choices the
design left open:

- **Framework: Preact (`preact` 11, a runtime dependency).** The page is a few hundred lines of
  state-to-markup over one view model, which the existing esbuild bundles through its automatic JSX
  transform; the graph slice (bw-bhmc.8) will want incremental rendering and measured layout, and
  hand-written DOM updates would have been rewritten then. Cost: one dependency (~4 KB gzipped) and a
  second esbuild entry (`webview/dispatch/index.tsx` to `dist/webview/dispatch.{js,css}`). The page has
  its own `webview/tsconfig.json` (DOM lib, Preact JSX), run by `npm run compile`; it imports only *types*
  and two constants from the pure `src/views/dispatchPanelModel.ts`, never `vscode`.
- **Protocol.** The page posts `{type:'ready'}` once; the host then posts the full
  `{type:'model', view}` (or `{type:'message', text}` while there is no model) on every store change. The
  page posts intents only: `select`, `openDetails`, `action`. The host acts on a bead id **only if it is in
  the model it last posted** (`view.ids`), and an `action` additionally only if its `kind` is one the
  selected bead's column offered, for that bead. Branch, worktree and everything else is read from the bead
  by the commands the intent runs, never from the page (the inbox-panel rule, bw-wmkt).
- **Selection and epic focus are the store's.** A row click posts `select`; the host calls `store.select` and
  reveals the bead in whichever tree lists it. A tree selection already calls `store.select`, which re-posts
  the model with the new selected column. Choosing an epic posts `focusEpic`, which sets
  `DispatchStore.focusEpicId` (the one bw-bhmc.6's Focus Epic… sets, so the picker and the command agree);
  the host accepts only an epic of the model last posted, or no id for all epics. The page keeps no state
  of its own.
- **Actions run the existing commands** (`launchBead`, `takeOverBead`, `relaunchBead`, `handBackBead`,
  `openBead`, `openDrafts`) with the bead id, so their confirmations, per-bead refusal messages and
  refresh come for free. **Answer** runs `answerQuestion` (bw-bhmc.5's InputBox); **Open diff** runs
  `beadweaver.diffBead` directly with the bead id (bw-aujf: it ran `beadweaver.openInbox` before the
  Inbox tab was retired). **Yours** offers "Open terminal", which is
  Attach: it focuses the terminal if one is live and says so if not.
- **Bar.** In session = the ledger's `in-session`; held with no session = the sum of the §4.1 hatched
  states (session lost, needs input, failed, awaiting merge, yours), so "in progress outside the
  dispatcher" is in the held strip but not a bar segment; eligible, gated = the ledger; blocked 1 and 2+
  split `waiting` by how many blockers are unmet (`unmet.length`). Draft and deferred beads are in no
  segment. The slot strip has `max(cap, slots in use)` cells, so a bead using a slot is never hidden.
- **Unblock path** is the transitive closure of unmet blockers, grouped Start now (eligible), In flight
  (held), Gated, Also blocked. It is a list here; the drawn path is bw-bhmc.8's.
- **Layout.** Three columns (epics | beads | bead column); at 1200 px or less two, with the epic list
  replaced by a dropdown; at 800 px or less one. The centre is a state-grouped list; the skill tree
  replaces it in bw-bhmc.8. Colours are `--vscode-*` variables only, enforced by a test over
  `webview/dispatch/**`.

Revisit if: the page's logic outgrows one model-to-markup function (then split state out of the
components), or a second webview wants the same components (extract a shared `webview/` library, with
the sidebar strip, bw-bhmc.11, as the first consumer).

### Bead graph: tiers from the model, No epic paged, the Graph tab retired (2026-10-06, bw-bhmc.8)

Slice 8 of [dispatch-views.md](../../design/dispatch-views.md). Choices the design left open:

- **Tiers are `DispatchItem.tier`, not recomputed.** The old Graph tab layered by longest blocker chain; the
  skill tree uses the model's `min(3, 1 + wait)` (held → 0), the rule the bar's blocked-1 / 2+ split already
  reads, so the two cannot drift. A tier with nothing in it is not drawn.
- **Badge = direct unmet blockers** (`unmet.length`), the number the bar splits on, not the transitive
  `blockerCount`. The transitive set is what highlighting shows.
- **Unblock path is computed in the host model** (`buildGraphView`, a closure over `unmet` that skips closed
  beads and survives cycles), so the page highlights and derives nothing.
- **Outside blockers** are drawn for the epic's direct blockers and for the selected bead's whole path, not for
  every transitive blocker of every bead, which would pull other epics' chains onto the screen.
- **No epic = "All epics" focus.** The picker has no separate "No epic" entry; with no epic focused the graph
  shows the beads that belong to no epic, by type, 24 per page, no edges. Selected and on-path beads are never
  paged out. Revisit if users want an all-epics graph or a "No epic" entry in the picker.
- **Colours** only from `--vscode-*` variables, as the page's existing rule (`dispatchWebview.test.ts`); the path is
  the idle/stale yellow (`--vscode-charts-yellow`), the handoff's gold.
- **Retired:** `src/views/graph{Model,Html,Panel}.ts`, their tests and `beadweaver.openGraph`. Nothing else
  imported them. The static script-free SVG page is gone; the graph needs a webview with script now.
- **Not drawn:** per-tile idle days on "no session" tiles (the model has no held-since), keyboard navigation.

### Epic map: cards from the posted model; click focuses the epic (2026-10-06, bw-bhmc.10)

- **Cards are model data.** `buildDispatchView` adds `epicMap` (`EpicCard[]`), so the page derives nothing and
  the counts are the model's (`EpicSummary` for done, open and eligible; item states for the rest).
- **Bar.** done, in session, held (the §4.1 hatched states), eligible, gated, blocked (`waiting`). Draft,
  deferred and "outside the dispatcher" beads are open but in no segment, as on the dispatch bar.
- **Cross-epic edges** are the unmet `blocks` edges (`DispatchItem.unmet`) from an open bead in one open epic to
  an open bead in a different open epic. "Needs" and "unblocks" list those epics in epic order. Beads outside any
  epic, and closed blockers, make no edge.
- **Filters.** In flight = at least one bead in session or held; Has eligible = at least one eligible bead.
- **Click opens the epic in the bead graph.** It sets the shared epic focus (`focusEpic`, validated against the
  posted model like the picker), selects the Graph centre view and returns to the Dispatch tab.

Revisit if: the graph needs an epic focus separate from the bead list's.

### Sidebar strip, walkthrough and repository.path (2026-10-06, bw-bhmc.11)

- **The strip is built from the panel's own view.** `buildStripView` calls `buildDispatchView` and
  keeps its `bar` and `slots`, so "same counts as the panel's dispatch bar" holds by construction, and
  a test compares them. The strip has its own page and stylesheet rather than importing the panel's:
  the panel's CSS is a full-page layout, and the strip needs a handful of segment rules.
- **Sling #1 sends no id.** The page posts `sling` and the host runs `beadweaver.slingNext`, which
  launches `queue[0]`. The button's label names the bead the strip last showed; if the queue moved
  between that paint and the click, the click launches the new #1, as the palette command would.
- **`repository.path` takes a `.beads` folder but accepts the project directory.** bd is run in the
  directory that holds `.beads`, so `resolveBeadsRoot` returns the parent of a `.beads` path. A path
  not ending in `.beads` is used as the project directory rather than rejected, because pointing at
  either is an easy mistake. Select Bead Repository… always saves the `.beads` folder.
- **Scope: one backend.** The setting answers the open question in architecture.md by naming which
  folder the single backend reads, not by running one backend per folder. Only the first workspace
  folder's setting is read; multi-root with several backends stays unbuilt.
- **The strip is the second view, under Views.** The handoff puts it at the very top, but bw-bjxn's
  `viewsTree.test.ts` makes the Views tree the first view of the container; the strip sits directly
  beneath it rather than reversing that.
- **The walkthrough opens once, by `globalState`, not by a per-workspace flag**, so a user with many
  projects is not re-welcomed in each; it stays reachable from *Welcome: Open Walkthrough…*.

Revisit if: multi-root workspaces need a backend per folder (then `beadsFolder()` becomes a list), or
the walkthrough should re-open for a workspace with no `.beads`.

## Ctrl+wheel zoom: one shared snippet, CSS zoom on the page root (2026-10-06, bw-xdgy)

VS Code's `editor.mouseWheelZoom` does not apply to webviews and `window.zoomLevel` scales all of VS
Code, so every Beadweaver webview panel zooms itself. [src/views/zoom.ts](../../../src/views/zoom.ts)
holds one self-contained `installZoom` (Ctrl+wheel in/out in 10% steps, Ctrl+0 resets, CSS `zoom` on
`<html>`, clamped 50-200%) and `keepZoom`. The string-built pages (bead panel, Issues, Inbox, Drafts)
inject both with `.toString()` via `ZOOM_SOURCE` in html.ts; the Preact Dispatch page (Queue and Graph
live there) imports them.

- **Zoom lives in webview state under `zoom`.** Pages that save their own state wrap it in
  `keepZoom` so a save never reverts the zoom. It survives re-renders and hide/show
  (`retainContextWhenHidden`). Closing a panel and opening a new one starts at 100%: no
  `WebviewPanelSerializer` exists, and persisting across that would need the page to message the host.
- **The bead panel gets a script, and stays untrusted.** It was script-free; it now has `enableScripts`
  and one nonce-tagged script that posts nothing (tested: no `postMessage`/network in the script).
- **Not built:** zoom around the cursor with pan (bw-bhmc.8's graph). The sidebar strip is not a panel and is
  not zoomed. Whether VS Code lets Ctrl+0 through to the page was not checked in a running VS Code.

Revisit if: users want zoom to persist across closed panels (host-side `globalState`, per panel type).

## Session liveness and activity come from Claude Code's session files (2026-10-06, bw-bxru)

**Spike: the status vocabulary.** `~/.claude/sessions/<pid>.json` carries `status`. Observed in the
files on disk: `idle` (sessions at a prompt) and `busy` (three sessions in the middle of a turn, one of them the session that ran this spike).
The complete set is in Claude Code's own bundle (extension 2.1.289, `extension.js`):
`var Gg0=["busy","shell","idle","waiting"]`, mapped to its session list as
`busy→running, waiting→waiting, default→idle` (`shell`, a running shell command, shows as idle
there). `waiting` and `shell` were not observed in a file during the spike; their meaning is read
from that mapping, not seen.

**Decision.**
- `src/dispatch/claudeSessions.ts` (pure, port-style like `SessionRegistry`) parses those files,
  drops dead pids, and attributes a session to an open bead by `metadata.claude_session_id` ==
  `sessionId`, else `metadata.git_worktree_path` == `cwd`. The bead's text said cwd only; the
  session id is added because a session claiming a bead usually runs in the main checkout (the
  worktree is created on first edit), so cwd alone misses it. `nodeSessionFiles` is the real
  directory, polled every 2 s (a status flip rewrites the file; no watcher, so no missed events on
  Windows).
- **Only `busy` is "working"**, matching Claude Code's own mapping. `waiting`, `shell`, `idle`, an
  unknown value and a missing one are live but not working.
- **Live = terminals ∪ session files.** Anything unparseable is skipped, so with no readable files
  the cockpit behaves exactly as before. Terminal liveness is not removed: it is the only signal
  for a launched terminal whose `claude` has not yet written its file.
- `DispatchItem.working` is true only for `in-session` beads; slot cells carry it and pulse (static
  under `prefers-reduced-motion`). A manually started session on an `outside` bead (no
  `dispatch-running` label) is still `outside`: the state model is label-driven and this bead does
  not change that.

Revisit if: Claude Code changes the file format (the `version` field is not checked, only the shape),
or pid reuse produces a false live session (the file's `procStart` could disambiguate; not used).

## Right-click menus on beads in webviews: native `webview/context`, no messages (2026-10-06, bw-jxcp)

Every bead row, tile or header in a Beadweaver webview carries `data-vscode-context` =
`{webviewSection:'bead', id, beadState, preventDefaultContextMenuItems:true}`
([beadContext.ts](../../../src/views/beadContext.ts)); package.json contributes eight `webview/context`
items whose `when` clauses test `webviewId =~ /^beadweaver\./ && webviewSection == 'bead' && beadState =~ /^(…)$/`
(originally `webview =~`, a key VS Code never sets -- see the bw-wnss correction below).
VS Code runs the chosen command with that object as its argument, so the commands read `.id` (the
existing `idOf`) and the page posts nothing.

- **One table, mirrored.** `BEAD_MENU` lists each item and the states it shows in; a test parses
  package.json and fails if the `when` clauses drift from it. The states follow the bead panel's
  named-fix actions (`actionsOf`) and the Needs-you / Sessions tree menus, with one deliberate
  difference: Relaunch also shows for `needs-input` (the trees do; `actionsOf` offers Answer there,
  which stays a tree/inbox flow with its input box).
- **State comes from the cockpit's model, not from the page's own data.** Server-rendered pages get a
  `stateOf(id)` (extension.ts, indexed once per model); a bead the model does not track (closed) carries
  `beadState: ''` and is offered only Open Bead and Copy ID. Drafts rows are always `draft`. Pages that
  show the menu also re-render when the store re-derives, since it lags the snapshot.
- **Acting on a stale menu is refused twice.** `pick` compares the `beadState` the page drew with the
  model's current state (`staleReason`) and refuses with both named; then each action re-reads the bead
  itself (launcher/actions for sling, attach, relaunch, hand back; `approveIfDraft` and
  `diffIfAwaitingMerge` for the two new ones).
- **Two new commands, not page messages.** Approve and Open Diff existed only as page→host messages in
  the Drafts and Inbox panels; as menu items they are `beadweaver.approveDraft` and `beadweaver.diffBead`
  (named `diffBead`, not `openBeadDiff`: the Views-tree test requires every `beadweaver.open*` command
  to be a Views entry). Both gained palette candidates (`diff`, `approve`). The Inbox and Drafts panels'
  own buttons and message handlers are unchanged.
- **Menu titles carry the "Beadweaver:" prefix**, as every command title does; no `shortTitle` is used.

**Correction (2026-10-05, bw-vpwn; its diagnosis was wrong, see bw-wnss below): the menus never showed.** For a `WebviewPanel` VS Code sets the `webview` context key to
`mainThreadWebview-<viewType>`, not the bare view type, so `webview =~ /^beadweaver\./` matched nothing and every
item stayed hidden. Clauses are now `/^(mainThreadWebview-)?beadweaver\./` (the optional prefix also covers the sidebar
strip, a webview *view* with its bare id); a test runs each clause's regex against both key shapes. Same bead: the tree
views' right-click menu had only Copy Bead ID because the other actions were `inline` group (icons only), so they now
also appear as right-click entries, and `openBead` reads its bead through `idOf` so it works on an Issues tree node.

**Correction (2026-10-07, bw-wnss): the key is `webviewId`, and there is no `webview` key.** bw-vpwn's prefix fix
still matched nothing, because no `webview` context key exists for these menus. In the installed VS Code 1.140.0 and
1.141.0 (`resources/app/out/vs/workbench/workbench.desktop.main.js`), the webview element's `did-context-menu` handler
builds the menu's context as `createOverlay([...Object.entries(g.context), [pls, this.providedViewType]])` with
`var pls="webviewId"`, and passes the command `getActionsContext:()=>({...g.context, webview:this.providedViewType})`
-- so `webview` is a property of the command's *argument* (which `idOf` ignores, reading `.id`), never a context key.
`providedViewType` is bare: `$createWebviewPanel` calls `openWebview({providedViewType:i, …},
this.webviewPanelViewType.fromExternal(i), …)`, and only the second argument, the editor input's view type, carries
`mainThreadWebview-` (`fromExternal(o){return this.prefix+o}`; VS Code's own editor ids such as
`mainThreadWebview-simpleBrowser.view` show that shape, and it is the shape bw-vpwn mistook for this key). Even
`activeWebviewPanelId` is bare: `getWebviewId` returns `t?.webview.providedViewType`. A webview view passes
`providedViewType:this.id`. All six Beadweaver ids are bare `beadweaver.*` (`VIEW_TYPE` in `src/views/*Panel.ts`,
`DISPATCH_STRIP_VIEW_ID`). The page side was also checked: `pre/index.html`'s `contextmenu` listener returns early only
if `e.defaultPrevented`, and no Beadweaver page listens for `contextmenu`. Clauses are now `webviewId =~ /^beadweaver\./`;
`beadContext.test.ts` fails if a clause tests any key other than `webviewId`, `webviewSection` and `beadState`, or if
its regex misses one of the six ids. The lesson for the next one: read the key from the code that sets it, not from a
similar-looking name elsewhere in VS Code.

Not verified here: the native menu itself. The extension-host suite cannot open a webview context menu,
so what is tested is the attribute on each page, the table-to-package.json mirror, and the commands'
refusals. Right-click each view in a real window before relying on it.

Revisit if: the planner and epic map from bw-bhmc add bead elements (they must spread `contextProps` or
emit `contextAttr`; `beadContextWebview.test.ts` counts the Preact sites and will need its numbers
raised), or a view needs items beyond the eight.

## Session cap default raised to 30 (2026-10-05, bw-dfub)

The user wants to run up to at least 30 dispatched sessions at once. `beadweaver.lite.maxSessions` keeps its
meaning (count of `dispatch-running` beads, minimum 1, set in VS Code Settings) and has no upper bound; only the
default moved from 2 (v2's `start at 2`) to 30, in `package.json` and `DEFAULT_MAX_SESSIONS`. An invalid value
now falls back to 30.

### Hand back reopens the bead (2026-10-06, bw-yrru)

bw-bhmc.4 left this open (see its entry above, "Hand back does not reopen the bead"): removing the
`dispatch-*` label alone leaves the bead `in_progress`, so `bd ready` still skips it and the Queue tree
shows it as `outside` rather than `ready` — contradicting dispatch-views.md §4.6 ("returns the bead to
eligible"). **Decision: yes, hand back also reopens the bead.** `DispatchActions.handBack` now, after
removing the labels and `failure_reason`, also:

- clears `claude_session_id` when present. Left stamped, it would trip the global claim hooks'
  one-bead-per-worker check for whichever session held the bead: `bd-claim.js` treats any open bead
  carrying a session's id as owned by it, so a reopened-but-still-tagged bead would block that session
  from claiming anything else the next time it ran `bd-claim.js`, with no message pointing at why.
- sets status to `open` (`IssueBackend.setStatus`, already built for other writers).
- leaves `git_worktree_path`/`git_branch` untouched, so a relaunch can still find the worktree
  (acceptance criterion 2's "without losing the worktree link"); hand back never touches those keys.

The read-back check gained two more clauses (status `open`, `claude_session_id` absent) alongside the
existing label/`failure_reason`/note checks, so a silent no-op on either new write still throws instead of
reporting success. Tested in `actions.test.ts`: writes include `status open` and, when the bead carries a
session id, `unset claude_session_id`; the worktree metadata survives; and a handed-back bead's state in
`deriveDispatch` becomes `ready` (not `outside`) and it appears in `queue`.

Not revisited: whether hand back should also warn or confirm differently when a live session still owns
the bead (Attach, not hand back, is the escape hatch for that; §4.6).

Revisit if: 30 parallel sessions collide on files or exhaust Claude capacity in practice; lower the default again.

### Shared-server lifecycle: `ensureReady` starts a down server; nothing stops it on editor close (2026-10-06, bw-gmdc)

The spike (bw-gwze Q1) left two things open: bd auto-starts a per-repo server but not the shared
one, and what stops a shared server when the editor closes was UNVERIFIED (no extension host had
run one). Built: `ensureReady(profile, run)` in
[storageProfile.ts](../../../src/backend/storageProfile.ts) — a no-op for `embedded`, `per-repo` and
`remote-service` (bd auto-starts per-repo; the extension never auto-starts a remote server); for
`shared`, it runs `bd dolt status` and, when the output matches `/not running/i` or the command
itself throws (a down server also fails `status` outright per the spike), runs `bd dolt start`.
Wired into `extension.ts`'s `spawnedBackend()`, fired once per workspace root (a `Set`, not
awaited) rather than on every call, so the common embedded/per-repo path — which `ensureReady`
resolves without spawning anything — is never stalled waiting on it.

**Editor-close verified** (repo-local experiment, same bd 1.2.2 as the spike, isolated
`USERPROFILE`/`HOME` under a scratch dir, never touching the real `~/.beads/shared-server`):
`bd dolt start` returns once it has launched `dolt.exe` as its own detached process — not a child
of the `bd` process that invoked it, and so not a child of the extension host either. Confirmed
directly: the scratch server (PID 71488, then PID 103444 after an unrelated restart) kept running,
queryable (`bd dolt show --json` → `connection_ok: true`), across multiple separate process
invocations with no parent in common, and had to be stopped with `taskkill` — nothing stopped it
on its own. **Decision: `ensureReady`/the extension never stops the shared server, on editor close
or otherwise.** Two reasons: by the time `bd dolt start` resolves the server is already detached,
so there is no process-tree hook to stop it from even if desired; and it is a machine-wide
singleton (spike Q1's port-3308 hazard) that other open projects or VS Code windows may still be
using, so one window closing must not kill it out from under them. This matches `bd dolt stop`'s
own documented scope in the spike ("stopped the one server for every shared project") — stopping
is already an all-or-nothing, cross-project action, not a per-window one.

Not built: `snapshotAuthority`, the remaining distinct error kinds beyond `unreachable`
(`database-not-found`, etc. — already built by bw-srza), and a UI surface for the brief window
where reads fail while a shared server is starting (the existing `unreachable` `BackendError`
already classifies that failure; a retry affordance is unscoped here).

Revisit if: a user reports Dolt processes accumulating across many closed windows (evidence the
singleton assumption, or bd's own dedup, doesn't hold); or bd changes `dolt status`'s wording
across versions, since the down-detection is a text match on 1.2.2's output.
### Dispatch slot and held tiles: one needs-attention split, not per-state marks (2026-10-06, bw-fnjd)

Reported from a screenshot: hovering a Dispatch strip slot block showed only `${id}: ${title}`, not what
its colour/pattern meant. Triage found a deeper gap: dispatch-views.md §4.1 proposed per-state marks (a
gold border for session-lost, a red mark for failed) that were never implemented — every held state with
no session rendered with the identical plain dashed hatch (`.cell.hatch`,
`webview/dispatch/dispatch.css:170`), in both the bead panel (`components.tsx`) and the slot planner
(`planner.tsx`). That lumps session-lost/needs-input/failed/awaiting-merge/stale-`yours` (need the user
now) together with fresh-`yours`/outside (an expected, quiet wait) with no visual difference.

**Options considered:** (1) implement the table's original per-state marks (gold/red/etc, one per state);
(2) derive a single "needs attention" boolean from the existing `needsYouOf` rule
(`src/dispatch/model/dispatch.ts:386`) and give it one consistent mark, distinct from the two colours
already in use (yellow = idle/stale, pulse = working session mid-turn).

**Decision: (2).** The per-state marks in the original table were never read by any downstream logic —
nothing distinguished "gold" from "red" except a human looking at it — so they would have been five
one-off styles encoding the same yes/no the Needs-you tree already computes. `needsAttention` (new,
`src/views/dispatchPanelModel.ts`) mirrors `needsYouOf` exactly for a held cell: session-lost,
needs-input, failed and awaiting-merge always need attention; `yours` only once stale; outside never
does. The visual is a solid border in the gated/red colour (`.cell.hatch.attention`) replacing the plain
dashed hatch border — a shape change as well as a colour change, so it does not rely on hue alone, and it
reuses no colour already claimed by idle/stale (yellow) or a working session (pulse). Every tile's tooltip
also gained the state's label and a one-line meaning (`STATE_LABEL`/`STATE_MEANING`), covering the
original screenshot report on its own.

The sidebar strip's slot cells needed the tooltip fix only: they only ever render
`dispatch-running` beads (`usesSlot`), so a hatched strip block is always session-lost today, which
already reads distinctly from the solid in-session block and the dashed idle block.

Not revisited: whether `.cell.hatch.stale`'s yellow border (`dispatch.css:175`) should stop meaning
"stale" so yellow means only "idle" (every stale held bead is also an attention bead under this rule, so
the attention border already wins visually); a distinct glyph for failed vs session-lost vs needs-input
within the "needs attention" group, if a user ever needs to tell those apart at a glance rather than from
the tooltip or the Needs-you tree.

Revisit if: a user reports that a single attention mark is not enough to act on without opening the bead
or the Needs-you tree.

## Lite dispatch v2: the system runs the work, the human handles exceptions (2026-10-07, bw-dafz, bw-rdcs.1)

Records the decision bead **bw-dafz** (`bd show bw-dafz`; the user's decisions of 2026-10-06, its notes carry
the full reasoning). As built, the lite cockpit made the human trigger almost every transition; the intent is
"a bunch of things run, and if they get stuck they ask for help" (v2's human-as-mayor framing). Decided:

- A bead is in the Queue, with the system (running, verifying, retrying, merging), waiting on the human
  (question, stuck, ready to merge, taken over) or Done (merged; cleanup pending or done).
- Sessions run in the background (`claude -p`), with no window until the user connects; connecting does not
  take ownership, and a taken-over bead can be passed back to the system.
- Happy path: sling, the session comes back validated, the user reads it and uses Merge / Merge… or sends it
  back for re-work. A failed check is stuck, but is first sent back to the same session: 1 retry,
  configurable; a session that reports itself blocked goes straight to the human.
- The dispatcher owns the bead from sling to merge; sessions never claim or release. Checks run in a fresh
  checkout on current `main`, before Ready to merge and always again in the merge queue; Merge = approve and
  enqueue; SQUASH merge; bead branches are pushed and deleted by the queue after the squash; only the queue
  advances `main`. Giving up needs a decision (*Set aside…*): later is `deferred`, never wanted is closed as
  won't do. The worktree and branch are removed when the bead merges; "cleanup pending" shows when that does
  not happen. Only running sessions count towards the cap.

**This bead's slice, the shared contract**, so the other `bw-rdcs` children build to one set of names: bd
status per place (open, in_progress from sling to merge, deferred, closed); one `dispatch-*` label per held
state, adding `dispatch-queued`, `dispatch-retrying`, `dispatch-merging` and `dispatch-cleanup-pending`;
metadata `claude_session_id` (nothing clears it before close), `dispatch_retry_count`, `merged_commit`.
Table and rules: [conventions.md](../../design/conventions.md#lifecycle). Resolutions of bw-dafz's open
questions: **bd status while held** is the recommended coarse option (`in_progress`, detail in the label),
not custom statuses; beads waiting on the human hold **no slot**; the retry budget is **1**; cleanup runs
**at the bead's merge**.

Choices made in the model (`src/dispatch/model/dispatch.ts`): `queued`, `retrying`, `merging` and
`cleanup-pending` are new `DispatchState`s derived from label and status alone; `retrying` uses a slot,
`queued` and `merging` do not; `cleanup-pending` is the only state on a closed bead (the model includes such a
bead, gives it no graph metrics, and leaves it out of its epic's open count) and the only new Needs You kind.
The other `bw-rdcs` beads own richer presentation; the panel and graph views got only the labels and captions
their exhaustive switches needed to compile.

Not decided here, left to their beads: the squash-aware "is merged" checks in the global close guard and
sweep (bw-rdcs.7); whether the Autonomous-local profile in CLAUDE.md changes (only the queue advances
`main`); commits that belong to no bead; the staging branch (bw-bqxx).

Revisit if: a held state needs a distinct bd status for `bd ready` or reporting to be correct (option C).
## Epic picker reorder: band-boundary-only, no epic_rank metadata (2026-10-06, bw-1wr.8)

The bead's text implied a full, arbitrary-order reorder ("up/down, drag and the command produce
identical stored order"), but epic order has no stored rank (Q11: priority, created_at, id; "no
epic_rank metadata"), and bw-bhmc.6 already decided two epics in one band cannot be hand-ordered.
Asked the user: keep priority as the only knob (band-boundary moves only), or add a new
epic_rank-style field for a true arbitrary order. **Decided: band-boundary-only, no new
metadata** — consistent with the project's "invent as little as possible" principle and Gas
City's own order (no human rank beyond priority).

- **Semantics.** A reorder moves one epic across a priority-band boundary: it snaps to the
  priority of whichever epic it now sits beside on the side it just passed (`computeEpicReorder`,
  [epicReorder.ts](../../../src/dispatch/model/epicReorder.ts)). A move that stays inside one band
  writes nothing. The wire message (`{type:'reorderEpics', id, order}`) carries the moved epic's
  id plus the full requested order; the host accepts it only if `order` is a permutation of the
  epics it last posted and `id` is one of them (AC1's validator, `isEpicPermutation`), never
  inferred from diffing two arrays — that is ambiguous for a plain adjacent swap (removing either
  swapped element from both arrays makes the rest match), so every caller (up/down, drag) already
  knows which epic it is moving and says so explicitly.
- **One write path.** `DispatchActions.reorderEpic` and the new `resetEpicOrder` both end in
  `setEpicPriority`, the same write `beadweaver.setEpicPriority` uses, so a drag and the command
  can never disagree.
- **"Reset to suggested" has no computed ideal to reset to.** There is no "suggested order"
  concept anywhere in the code. Asked the user; decided it undoes *this session's* picker moves:
  `DispatchStore.epicBaselineMap()` captures each epic's priority the first time it is seen (per
  `DispatchStore` instance, so a window reload resets the baseline to bd's current priorities),
  and Reset writes back only the epics that still differ from it. A priority set outside the
  picker (bd create, the CLI, Set Epic Priority…) is never touched unless that epic was also
  moved via the picker this session.
- **Order survives reload and matches the Epics tree** for free: both the Dispatch panel and the
  Epics tree read `DispatchStore.model.epics`, the same derived order, and a priority write
  refreshes the one shared store.

Revisit if: a demonstrated need for hand-ordering two same-band epics shows up (open a new bead
rather than reopening this one).
## Create / update / close issues: a --graph plan file for create, warn-and-confirm for a live session (2026-10-06, bw-1vx.6)

**`bd create`'s title has no safe route onto the command line.** Unlike description/design/notes
(`--body-file`/`--design-file`/stdin), `bd create --title`/the positional title has no file or
stdin alternative, and measured directly: Node's `execFile(..., { shell: true })` on Windows does
**not** safely quote array args for cmd.exe — a title containing `&` or `"` corrupted or split the
command (confirmed by running it against a real workspace, not just read in docs). `bd create
--graph <file>` takes a JSON plan (`{"nodes":[{"key","title","type","priority","description"}]}`)
read from an inert file path instead, so title and description carry any text untouched; confirmed
against `bw-demo` with `&`, `%`, `"` and a newline in both fields, read back unchanged via `bd show
--json`. `BdBackend.create` writes this plan to a temp file (cleaned up in a `finally`), runs `bd
create --graph`, and resolves with `show(id)` as its read-back. The plan's own failure mode:
`bd create --graph` exits non-zero even for a validation error (e.g. an unknown `type`), with the
real reason only in its JSON stdout (`{"error": "..."}`), not stderr — `BdBackend` captures stdout
on a runner rejection too (`execBd` already had `stderr`) and prefers that message over the generic
exit-code mapping.

**Scope guard for a bead a live Claude session still owns (`claude_session_id` metadata, not
closed): warn and confirm, not refuse.** Consistent with the existing Hand Back confirmation
(`dispatch/actions.ts`'s `handBack`) — a human may legitimately need to override a stuck or
misbehaving session (wrong priority, a status that needs correcting before the session notices) —
refusing outright would block that with no escape hatch. `IssueActions.write` (shared by
`setStatus`/`setPriority`/`close`) checks `claudeSessionOf` and asks
`vscode.window.showWarningMessage(..., { modal: true }, 'Continue')`; declining cancels without
writing or refreshing. Create has no equivalent check (nothing exists yet to claim).

**Layering**: `views/issueActions.ts` (`IssueActions`, `collectCreateIssueInput`) is the
backend-and-UI-port-injected writer, framework-free and unit-tested directly (mirrors
`dispatch/actions.ts`'s `DispatchActions`); `views/issueCommands.ts` is the thin `vscode` wiring
(prompts, QuickPicks, command registration), mirroring `dispatchCommands.ts` and left untested at
the command-registration layer the same way that file is.

Revisit if: `bd create` gains a title-file/stdin flag (the `--graph` route could then be dropped
for the simpler one), or a scope guard is wanted for *create* once something can claim a
not-yet-created bead (it cannot today).


## Dispatcher-owned launch: background `claude -p`, ownership stamped by the launcher (2026-10-07, bw-rdcs.2)

Sling now does what `gt sling` does: the launcher creates `bead/<id>` and `.beads/worktrees/<id>` (the global
claim hooks' names, via `git worktree add`), sets `in_progress`, records `git_branch`, `git_worktree_path` and
`dispatch_session` (a UUID it generates and passes as `claude --session-id`), and runs
`claude -p --session-id <uuid> "/bw-dispatch <id>"` as a hidden child process. `/bw-dispatch` no longer runs
`bd-claim.js` / `bd-session-release.js`. The process exit (any code) is the session-ended event that feeds
the existing verify trigger, preceded by a plain `git push -u origin bead/<id>` (failure warns, never skips
verify). Relaunch stays interactive until bw-rdcs.8.

**Session id key (resolved in review):** the id is stored under its own key `dispatch_session`, not
`claude_session_id`. That key is the global hooks' ownership tag: `bd-stop-guard.js` blocks a Stop for a session
whose id equals a non-closed bead's tag (clean worktree, no opt-out) and `bd-session-release.js` clears it, which
would loop the headless session and destroy the id resume needs. A dispatched session therefore never carries the
tag, manual `/bead` sessions and the Agent badge are untouched, and nothing clears `dispatch_session` before
close. Still open: headless `-p` cannot answer permission prompts, so unattended sessions need the permission
rules of bw-napf before they can run Bash/Edit unattended.

Revisit if: a consumer needs the dispatched session in the Agent badge (it matches by `claude_session_id`, falling back to worktree cwd).

## Merge queue lands work from a temporary worktree and moves local main only after the push (2026-10-07, bw-rdcs.6)

The queue never touches the main checkout's working tree to squash: it builds the squash commit in a temporary
detached worktree of `main`, pushes `<sha>:refs/heads/main` from there (never forced), and only then moves local
`main` (`merge --ff-only` through the checkout when `main` is checked out, else `update-ref`). So a conflict, an
empty squash or a rejected push leaves local and remote `main` untouched, which is what "on failure main is untouched"
needs without a rollback path. The check is `checkBead`, extracted from `verifyBead` (same four checks, no label or
metadata side effects), so the queue and verify cannot drift. A bead whose `merged_commit` is already on `main` is
closed and cleaned up, never squashed twice (crash recovery); the merge watcher does the same close if the queue is
not running. A repo with no `origin` skips the push. Cleanup (worktree, then local and remote branch, `-D` because a
squashed branch is unreachable) runs only after the squash commit is confirmed on `main` and the bead closed; failure
labels the closed bead `dispatch-cleanup-pending`.

Revisit if: the queue must batch several beads per check (bw-bqxx staging branch), or a protected `main` rejects direct pushes.

**Red evidence (bw-rdcs.6).** The queue tests were written beside the code, so each was afterwards made to fail by
breaking the one behaviour it covers (broken code never committed, restored, then green). `npx mocha -g <test>`:

| test | breaking change | observed failure |
|---|---|---|
| squash-merged, pushed, recorded, closed, cleaned up | skip the push | `main pushed` |
| same | merge with `--no-ff` instead of `--squash` | `one new commit on main, however many the branch had` |
| same | skip recording `merged_commit` (both places) | `merged_commit` strictEqual mismatch |
| same | skip `removeBranch` | `local branch deleted` |
| same | skip `removeWorktree` | deepStrictEqual on the cleanup/labels state |
| failing check leaves main untouched | proceed on a failed check | strictEqual (outcome kind) |
| check reruns against current main | skip the re-check | strictEqual (outcome kind) |
| branch conflicting with main is stuck | skip the re-check | strictEqual (reason no longer names the rebase conflict) |
| rejected push | ignore the push failure | strictEqual (outcome kind) |
| one at a time, oldest first | run the beads concurrently | deepStrictEqual (event order) |
| same | drop the oldest-first sort | deepStrictEqual (event order; the test lists the older bead second) |
| cleanup failure -> cleanup-pending | swallow the cleanup failure | strictEqual (outcome kind) |
| recorded commit already on main | drop the recovery shortcut | strictEqual (second squash attempted) |
| beads without dispatch-merging left alone | drop the label filter | deepStrictEqual (bead processed) |

The ordering test was vacuous (input order equalled age order) until its timestamps were swapped.

## A failed verify resumes the same session once before the bead is Stuck (2026-10-07, bw-rdcs.5)

Decision (bw-dafz #7 and its answered open question): a failed verify counts as stuck, but the failure goes back to the same
session first, `beadweaver.lite.verifyRetries` times (default 1, `0` disables), then the bead stays `dispatch-failed` (Needs You).

- Resume command: `claude -p --resume <dispatch_session> "<failure>"` in the bead's worktree, using the id the launcher recorded
  (bw-rdcs.2). `claude --help` (2026-10-07) lists `-p, --print` and `-r, --resume [value]` "Resume a conversation by session ID".
- Never retried: a handoff `outcome` of `blocked` or `needs-input` (the session said it cannot proceed or asked), a bead with no
  recorded session or worktree, and a custom `beadweaver.lite.sessionCommand` (not known to be resumable). The failure text is
  sanitised to a plain character set because the command runs through a shell.
- The count lives on the bead (`dispatch_retry_count`) and sling resets it, so a re-slung bead has a full budget. The retry
  is applied to the session-end verify only; the merge queue's failed re-check is unchanged.
- Considered and rejected: a retry for a handoff-less failed bead is allowed (the session may simply have exited early), which is
  why only the two explicit outcomes are excluded.

## Answer, Send back and Connect resume the bead's own session (2026-10-07, bw-rdcs.8)

Decision (bw-dafz #3, #6, #9): the human reaches a session only through three verbs on the bead and session entities, and none of them
takes ownership away from the system except by an explicit takeover.

- *Answer questions…* (needs-input, or a failed verify) and *Send back…* (ready to merge) resume the recorded `dispatch_session` in the
  background (`claude -p <permission flags> --resume <id> "<prompt>"`, the retry mechanism) and move the bead to `dispatch-running`, so the
  normal exit path (push, verify, retry) applies again. *Connect…* opens `claude --resume <id>` in a visible terminal and writes nothing.
- The separate *Relaunch* of an answered bead is superseded and removed; *Relaunch* stays for session-lost beads (a fresh `/bw-dispatch`
  session, since no answer exists to resume with).
- User text is reduced to retry.ts's inert character set before it enters the command line; the exact text is kept in the bead's notes. A
  consequence: apostrophes, quotes and newlines in an answer are dropped from the prompt the session sees.
- Considered and rejected: passing the text through a file or stdin (a larger change to the process runner, with no current need); resetting
  the retry budget on a human answer (kept as is, so a bead the human sends back and that fails again is Stuck after the normal retry).
- Connect is a plain terminal named `connect <id>`, not a registered session, so closing it triggers no push or verify even while the
  background session of the same bead is live.


## Ownership verbs: Take over, Hand back to system and Set aside… replace Hand Back (2026-10-07, bw-rdcs.9)

Decided in bw-dafz; built here.

- **Hand back-to-queue is removed**, superseding [Hand back reopens the bead](#hand-back-reopens-the-bead-2026-10-06-bw-yrru): it set
  the bead `open`, so a bead the human no longer wanted re-entered the queue and could be slung again. Nothing now returns a held bead
  to the queue; the human decides.
- **Take over works without a terminal** for the three states that wait on the human (needs input, failed, awaiting merge), since their
  `claude -p` session has already ended; a running bead still needs a live terminal. Queued, retrying, merging and cleanup-pending beads are
  refused (`not-takeable`): the system still has them. Connect… never changes ownership (bw-rdcs.8).
- **Hand back to system** adds `dispatch-running`, removes `dispatch-human`, then calls the same session-end path as a finished session
  (branch push, then `verifyFinishedSession` with its retry). That path only acts on `dispatch-running`/`dispatch-retrying`, so reusing it is
  what closes the gap where a taken-over bead could never finish, and `merge-gate.js` needed no change: a taken-over bead keeps its sling
  record and stays gated until verify passes. Refused for a bead with no `dispatch-human`, no sling record/`dispatch_session` (a manual `/bead`
  claim), or no `git_worktree_path`. No confirmation: the verb has no ellipsis, so it acts at once.
- **Set aside…** forces a choice. *Later*: `bd defer` (status `deferred`, optional `--until`; only an ISO date or `+N[dhw]` is accepted, because
  bd runs through a shell on Windows). *Never wanted*: `bd close` with `Won't do: <reason>`, reason required. Dispatch labels,
  `failure_reason` and `claude_session_id` are removed and a note is appended; `dispatch_session` is kept for resume. Not offered on a live session or
  a system-held state.
- **Branch and worktree are never deleted by Set aside.** They may hold unmerged work, and the merged-and-clean sweep only retires merged workspaces, so a
  won't-do bead's branch stays until the human deletes it; the bead's note names the branch and worktree. Considered and rejected: deleting them on
  never-wanted (silent loss of unmerged work) and a `dispatch-cleanup-pending` label on the closed bead (that label means merged-but-not-cleaned).
- Residual: a bead set aside *later* keeps its stale `dispatch_sling`; when it is slung again the launcher rewrites it as for any sling.

## Merge and Merge… replace /merge-bead and merge mode `ask` (2026-10-07, bw-rdcs.10)

Decided in bw-dafz; built here.

- **Merge** (acts at once) and **Merge…** (review first) are the human's half of the handoff, on bead and session entities in the Dispatch
  panel, Sessions view and Needs You, in Ready to merge only. Merge moves the bead from `dispatch-needs-merge` to `dispatch-merging`
  (add before remove) and the merge queue does the rest; both re-read the bead at the click and refuse one that is no longer Ready to merge.
- **The queue's label is `dispatch-merging`, not `dispatch-queued`.** The brief for this bead said `dispatch-queued`, but the queue
  (`mergeQueue.ts`) takes `dispatch-merging` and `dispatch-queued` already means "slung, waiting for a session slot", so using it would put a
  merge-ready bead back in line for a slot. The contract in conventions.md already names `dispatch-merging` as "the human pressed Merge".
- **Merge… is a text document plus a modal confirm, not a new webview.** It shows the handoff summary, each acceptance criterion with its
  `ac_evidence` entry (or "No evidence"), the `verify` result and `git diff main...<branch>` in one markdown editor tab, then asks; only the
  "Merge" button queues. Considered and rejected: a bespoke review panel (a new surface for four read-only sections), and the bead panel plus a
  separate diff tab (two places to look, nothing to anchor the confirm to).
- **`ask` mode and `/merge-bead` are removed.** They existed so an attended agent would type the merge commands after a yes; the verbs do the
  asking and the queue does the merging, so the agent adds nothing. `merge-gate.js` stays: it still denies a manual `bd close` / `bd-merge.js` of
  a dispatched bead until verify passed. The 2026-10-06 `ask` entry above is history and is left as written.
- **The dispatch bar has no bead entities** (capacity only), so the verbs are not on it, matching how bw-rdcs.8 treated its verbs. "Only the
  queue advances main" enforcement is bw-rdcs.11, untouched here.

## Metadata typing, and a failed sling rolls back what it made (2026-10-07, bw-rdcs.14)

- **bd types `--set-metadata` values; the adapter keeps strings as strings.** The demo found every real Sling failing: `setMetadata(id, 'dispatch_retry_count', '0')` was echoed back as the number `0` and the strict `=== value` read-back rejected it. Fixed at the backend: a value that looks like a number or boolean goes through the `--metadata @file` route (a string stays a string, so `1e5` and a hex-looking commit are not mangled), and the read-back additionally accepts a number or boolean echo by its string form. Strings are still compared exactly. Considered and rejected: loosening the comparison alone (it would store `1e5` as `100000`, losing the value) and string-ifying in the launcher (the defect belongs to the adapter, which every writer shares).
- **Readers tolerate numbers.** `retry.ts`'s `text(...)` now reads a number or boolean as its text; before, a numeric retry count read as empty, i.e. 0, and the budget was never spent. `mergeQueue.ts` and `verify.ts` keep their string-only `text(...)`: their numeric-capable fields (`merged_commit`) are now written as strings.
- **A failed sling undoes exactly what it did.** `BeadWorkspaces.ensure` reports what it created (`created.branch`, `created.worktree`) and `discard` removes only that; the launcher records the label, status and metadata keys it wrote and restores them (prior value, or removed) on any failure up to the process start. A reused branch or worktree, or metadata the bead already had, is never removed. A rollback step that fails does not mask the original error; it is appended to it.
- **A long failure toast offers the whole message.** VS Code cuts a long toast with no way to read the rest. Action failures now show a short toast (200 characters of the message) with a *Show full message* button that opens the full text in the review document (`src/views/failureToast.ts`).

## One dispatch-* label per bead survives overlapping verify and retry (2026-10-07, bw-rdcs.17)

- **Cause.** `verifyBead` computed which `dispatch-*` labels to remove from the `show` it took *before* the checks, which run for minutes. If an overlapping verify (a duplicate session-end event) and its retry relabelled the bead meanwhile (`failed` then `retrying`), the stale snapshot said "no `failed` yet", so verify added `dispatch-failed` and removed only the `running` it remembered: the bead ended with `dispatch-retrying` and `dispatch-failed`. The sequential fail -> retry -> fail path was already correct (checked against real bd). The overlap was reproduced with a fake backend that relabels mid-checks; I did not find which production event produces the overlap, so it is a verified hole, not a proven origin of the demo's bead.
- **Fix.** `verify.ts` re-reads the labels immediately before writing them and removes every other `dispatch-*` label from that fresh set (add before remove is kept). `retry.ts` also removes any stray `dispatch-*` label it finds, not only `dispatch-failed`. The read-back that throws on a wrong label set is unchanged. Not done: serialising verifies per bead (would also stop the duplicate work; a separate bead if the overlap is seen again).
- **The model tolerates but flags.** `heldStateOf` already picks one state deterministically (running, else the first label in `LABEL_STATE` order). `DispatchItem.labelConflict` now lists the labels when a bead carries more than one `dispatch-*` label, so a violation is visible instead of silently displayed as one state.

## Dispatch graph v4: design handoff rev 4 is the input, and its open questions are settled (2026-10-07, bw-vczt.1)

Decided with the user on 2026-10-07 while planning epic bw-vczt. The handoff is kept verbatim in
[source/dispatch-views-rev4/](../../design/source/dispatch-views-rev4/README.md) (sections 1-4 are the epic's scope; 5-7 are
capacity and planning, bw-hjrn and bw-uhtd). It supersedes revision 2 as the current input to [dispatch-views.md](../../design/dispatch-views.md).
The prototype `Dispatch Graph v4.dc.html` needs an HTTP server (it `fetch`es `data/scenario-v3.json`; a `file://` open blocks that), e.g. `python -m http.server` in that folder (checked: the page, `support.js` and the scenario JSON all return 200 that way).

- **The verify step gets its own label, `dispatch-verifying`.** The handoff shows verification as a distinct system move; the user's decision; the reason recorded here is the planning session's, that a bead being checked should not look like one that is coding.
- **Waiting for capacity is `dispatch-queued` plus metadata `dispatch_wait_reason`; no new label.** This is the handoff's own stated alternative (README section 5 "Alternative"), and `dispatch-queued` already means "slung, waiting for a slot". Values: `pool:<name>`, `window:<resetISO>`, `week:<resetISO>`, `heavy:<resetISO>`, `api:month`. The handoff's `dispatch-waiting` label is not adopted.
- **Connect... keeps its name and never takes ownership.** Take over is the ownership verb; Connect only attaches to the session.
- **Input needed... replaces Answer questions...** and covers both a question and a verify failure, so one verb answers whatever the system is waiting on.
- **Send back... is offered only on Ready to merge.** Rev 4's own table also offers it on stalled and failed; the user dropped it there.
- **The slot and held strips are removed.** Legend chips plus a Sessions count replace them.
- **Every existing graph feature stays:** pan/zoom, Fit, show done, critical path, keyboard navigation, epic reorder.
- **The hue rule for critical path and downstream is deferred** to the evaluation bead bw-zbrq (blocked by bw-vczt.4); until then those two keep their current treatment.

**Verb contract per state** (the single source for the right-click menu and the inspector buttons):

| Verb | Offered on |
|---|---|
| Plan | epic, gated, draft |
| Approve | draft |
| Sling | ready |
| Connect... | running, retrying, stalled, needs input, failed, awaiting merge, session lost |
| Take over | running, stalled, needs input, failed, awaiting merge |
| Input needed... | needs input, failed |
| Send back... | awaiting merge |
| Merge, Merge..., Open diff | awaiting merge |
| Open handoff | failed |
| Relaunch | session lost |
| Set aside... | needs input, failed, awaiting merge, session lost, yours |
| Hand back to system | yours |
| Open terminal | yours |
| Always | Open bead, Peek, Spotlight epic, Spotlight state, Copy bead ID; Copy session ID when a session exists |

Considered and rejected: adding `dispatch-waiting` (a further lifecycle label for what one metadata key expresses), and keeping Send Back on stalled and failed as rev 4's table has it.

## Codicons ship in dist/webview; rev-4 tokens are plain CSS variables over --vscode-* (2026-10-07, bw-vczt.3)

- **Font.** `@vscode/codicons` is a runtime dependency; `esbuild.js` copies `codicon.css` and `codicon.ttf` from it into `dist/webview/` (the stylesheet's `@font-face` is relative, so both must sit together). The dispatch panel and strip HTML link `codicon.css` and add `font-src ${web.cspSource}` to the CSP. The Planning panel is not wired (not in this bead's footprint); add the same two lines when it first uses an icon.
- **Tokens.** `dispatch.css` and `strip.css` each define the README's roles (`--bg --canvas --surface --raised --fg --mut --bd --bd2 --edge --blue --red --green --yellow --grey --button --button-secondary --button-secondary-fg`) as `var(--vscode-*)` per its table, plus type (`--fs-*`, `--fw-*`), radii (`--r-*`) and spacing (`--gap-card`, `--gutter-*`, `--pad-panel`). Duplicated across the two sheets, as the existing `--in-session` etc. already are; the old names remain until the v4 layout bead replaces their users. `dispatchWebview.test.ts` pins the mapping.
- **Not yet shown.** No component uses a codicon yet, so the rendered-icon screenshot in both themes belongs with bw-vczt.4, the first consumer.

## Session processes get an upper-case drive letter in their cwd (2026-10-08, bw-hkcn)

**Finding.** A dispatched session in a repo whose `.claude/commands/bw-dispatch.md` was installed but not
committed answered `/bw-dispatch` with `unknown_command_fallback`. Probed in a scratch repo (untracked
`.claude/commands/probe.md`, committed `.claude/settings.json`, linked worktree), `node spawn('claude -p "/probe"')`:

| cwd form | shell | result |
|---|---|---|
| `C:\…` / `C:/…` | cmd.exe, Git Bash | `PROBE-OK` |
| `c:/…` | cmd.exe | "`/probe` isn't available in this session" |
| `c:\…` | cmd.exe | "`/probe` isn't available in this session" |

Only the **case of the drive letter** decides it; separator and shell do not (the Git Bash row for `c:/` is
muddled by MSYS rewriting `/probe` as a path, so it is not evidence). Committed commands are unaffected, which
is why the beadweaver repo's own dispatches worked.

**Decision.** `shellProcessRunner` upper-cases a leading drive letter of the cwd it spawns in
(`upperDriveLetter`, `src/dispatch/processRunner.ts`). Nothing else is changed: no copying commands into
worktrees, no refusal. Verified end to end: the built runner with a `c:/…` cwd printed `PROBE-OK`.

**Not covered.** `terminals.open` (interactive Relaunch, Connect) uses a VS Code terminal cwd, not this runner;
if those show the same symptom the fix belongs there too. Why `claude` cares about the case is not established.

## Reconcile from durable facts: auto-verify a lost session, with a grace and a setting (2026-10-08, bw-rzuv.1)

- **Problem.** A window reload or quit kills only the tracked `cmd.exe`; the session below it keeps going, finishes
  and writes its handoff, and nothing verifies it (bw-pnct). The bead sits at `dispatch-running` with a finished
  handoff until a human notices (bw-gjbv was exactly this).
- **Decision.** The extension re-derives each bead's next step from its durable facts on activation, on store
  changes and every 60 s ([Reconcile (lite)](../../design/conventions.md#reconcile-lite-bw-rzuv1)). Two rules are
  **auto**: R1 runs the existing session-end path (push, verify) for a lost session whose handoff has no verify
  record, and R2 sets `in_progress` on an `open` bead carrying a dispatcher-owned label. Everything that needs a
  judgment (no handoff, an existing verify record) is **skipped with a logged reason** now and becomes an **offer**
  in later children (bw-rzuv.2, .3).
- **Why auto for R1.** The evidence is strong and the action is what would have happened had the host stayed up:
  an `outcome` was written by the session's last step, the session is gone, and verify only reads the committed
  worktree and records a result. A human would press the same button. The user chose auto-verify on strong
  evidence (bw-rzuv notes).
- **Grace is a setting, not a constant.** `beadweaver.lite.reconcileGraceSeconds`, default 120. The bead text said
  a constant; the user's recorded decision (bw-rzuv notes) is a setting, and that wins. It guards against acting
  on a session that is merely not yet adopted or between turns.
- **Not an event journal, not a Verify button.** A journal needs every producer to write it and misses the very
  case here (the host was not running). The facts are already in `bd`. A Verify button (bw-tsjs) makes the human
  do what the system can see is due; it is superseded.
- **Failure.** A failed apply backs off per bead (1 min doubling to 30 min, reset when the bead changes) instead of
  retrying every tick; the failure is in the output channel. Retry-then-Needs-You for a failed verify is the
  existing verify retry, unchanged.

## SnapshotSource.get() waits for the first snapshot, not for the read loop to drain (2026-10-08, bw-rzuv.1)

- **Problem.** `get()` before any state existed awaited `inflight`, the whole single-flight loop (read, then a trailing
  read for every request that landed during it). A `bd` read touches `.beads`; in a repo without `export.auto` the
  watcher's event for that touch lands during the next read and sets the trailing flag again, so the loop never drains
  (measured on `bw-demo`: `bd list --all --json` about every 0.7 s, continuously). Every consumer that called `get()`
  once data existed was fine; the reconciler's activation-time call (no state yet) never returned, so it logged and
  did nothing.
- **Decision.** `get()` with no state now awaits `firstState()`: it resolves on the first `onDidChange` (a read landed)
  or when the loop ends, whichever comes first. The loop itself is unchanged, so one change is still one read and the
  concurrent-first-pull test still sees one read.
- **Not done.** The endless loop is not broken here (the event-during-read self-trigger the `confirmedNothing` guard
  only covers outside a read). It costs one `bd` spawn per second per such repo; enabling `export.auto` (the prompt the
  extension shows) removes it. Left alone because the cockpit's freshness depends on that loop and the fix belongs to
  its own bead.
- **Footprint.** `src/dispatch/snapshot.ts` and its test joined this bead's footprint because the reconciler cannot
  start without it.

## Relaunch stays interactive but owns a session id (2026-10-08, bw-qwbh)

- **Problem.** A relaunch ran `claude "/bw-dispatch <id>"` with no `--session-id`, so the new session's id never matched
  `dispatch_session` and the claim guard denied every command in the bead's worktree (found on bw-jhqc).
- **Decision.** Minimal fix: the relaunch generates the id, writes `dispatch_session` and reads it back before the terminal
  opens (a failed write or read-back throws and starts nothing), and passes `--session-id`. It stays interactive.
- **Rejected for now.** Moving relaunch to `-p` like the other verbs (bw-rdcs.8 is the planned move off interactive); that
  is also where an ask config for relaunch belongs, so asks still do not reach the toast from a relaunch.

## Dispatch model: attention, group, depth, dispatch-verifying, one verb table (2026-10-09, bw-vczt.2)

- **`attention`/`group`/`depth` on `DispatchItem`** (rev-4 §1-2): a `Record<DispatchState, {attention, group}>`
  table in `src/dispatch/model/dispatch.ts`, with the three overrides (`merged-unverified`, `in-session`+stalled,
  `yours`+stale) all resolving to act/you, matching the handoff's "stale yours moves out of Yours and into Needs
  you, so it is counted once." `depth` is `GraphMetrics.depth` (`src/dispatch/model/graph.ts`): 0 for a held bead
  or one with no unmet blocker, else `1 + max(depth(blocker))` capped at 2, with a 20-step cycle guard (same number
  the handoff names for the graph's own routing). Pinned against a converted copy of the handoff's own 62-bead
  scenario (`src/test/fixtures/scenario-v3.*.json`, made once by `scripts/dev/convert-scenario-v3.js`).
- **Two states have no rev-4 table entry; judgment calls, not the handoff's.** `outside` (glance/yours: a human
  already has the bead by hand, same as `yours`) and `deferred` (ignore/blocked: parked, same as a blocked bead).
  Revisit if a later rev-4 child's fidelity pass disagrees.
- **`dispatch-verifying`** (new label): `verifyFinishedSession` (`src/dispatch/verifyWorkspace.ts`) adds it and
  removes `dispatch-running`/`dispatch-retrying` before the refinery checks run (add before remove); `verifyBead`'s
  existing generic swap (add the result label, remove every other `dispatch-*` label) needed no change to retire it.
  Added to `SYSTEM_OWNED` (`src/dispatch/actions.ts`, guards *Set aside…*) and `OWNED_LABELS`
  (`src/dispatch/reconcile.ts`, R2's status check) — both outside this bead's stated footprint, but a one-line,
  low-risk addition to an existing list; leaving them out would have meant a verifying bead could be set aside
  mid-check, or fail R2 while `in_progress`.
- **One verb table.** `VERB_TABLE` (`src/views/beadContext.ts`) is the single source for `BEAD_MENU` and the
  inspector's lifecycle buttons (`verbsOf` in `src/views/dispatchPanelModel.ts`); its declaration order is the
  inspector's button order (first button primary, per the handoff), which does not match `BEAD_MENU`'s old,
  unprincipled order — `BEAD_MENU`'s order changed to match (tests updated). Not shared: `beadweaver.approveDraft`
  (the menu approves at once; the inspector's draft button deliberately opens Drafts for the bulk-review flow) and
  the always-on `openBead`/`copyBeadId`.
- **Answer questions… renamed Input needed…**, offered on Needs input and Failed (unchanged); it already showed
  the session's question or the verify failure (`DispatchActions.question`, predates this bead). *Send back…*
  was already awaiting-merge-only in the code (the handoff's §3 table listing it on Failed too was superseded by
  the epic's own decision log, which this bead's description already carried forward).
- **bw-dkrz folded in and closed.** `HATCHED`/`HELD` (`src/views/dispatchPanelModel.ts`) gained `queued`,
  `verifying`, `merging`, `cleanup-pending`, so every v2 state now lands in exactly one bar segment or the held
  strip. `dispatchGraphModel.ts`'s caption no longer marks Queued with the live-session dot. `components.tsx`'s
  slot cell (outside this bead's footprint, but the minimal fix to actually close the bug): retrying reuses the
  `in-session` look instead of `hatch` (it has a live, resumed process), and a session-lost slot cell gets the
  same `attention` class the held strip already used (`needsAttention`, reused rather than duplicated).

### SnapshotSource read loop drains when idle (2026-10-09, bw-qrwj)

- **Problem.** The `confirmedNothing` guard only covered events outside a read; in a repo without `export.auto`, a
  `bd list`'s own `.beads` touch landed during the next read, set `trailing`, and the loop never ended (about one
  spawn per 0.7 s; bw-rzuv.1 left it).
- **Decision.** A trailing pass requested only by file events (no explicit `refresh()`) is a confirming read. If that
  read finds nothing new, events that arrived during it are its own footprint and are dropped. An explicit `refresh()`
  during a read still always schedules a trailing read, and a real change still flows through the debounce path.
- **Evidence.** Red test: 167 reads in 5 s idle; after the fix the same test passes (<= 3 reads), and a real change
  after the quiet period refreshes within 2 s.

## Graph v4 canvas: lanes and columns from the model, ledger chips, capstone box retired (2026-10-09, bw-vczt.4)

Built per the rev-4 design handoff (README §2). Choices the README leaves open or that this bead made:

- **Layout is one pure function.** `layoutLanes` returns every card position and lane/band rectangle from per-lane id lists;
  the README's geometry table is its unit test. `buildLanesView` decides lane order, column and in-column order from the
  model's `group`, `attention` and `depth` (bw-vczt.2). The webview derives nothing.
- **Deferred beads go in Later**, not Next: they wait on nothing, so "blocked by 1 step" would be false.
- **Show done** appends closed beads to the end of In flight; the prototype has no done cards, so this is ours.
- **The capstone box is retired** (and bw-hshj's two-line clamp with it): the lane header carries name, id, priority and
  counts; the epic description remains in the inspector. The inspector is hidden below 1400 px per the README, before Peek
  (bw-vczt.7) exists, so between those beads a pane under 1400 px has no inspector (the context menu still works).
- **Row click still focuses the epic** until spotlight (bw-vczt.6) takes the row click; the arrow button does the same
  today. No-epic paging is removed: every open bead is drawn once.
- **Removed model fields:** `DispatchView.headline`, `heldLine` and `gatedBreakdown`, and the tier graph
  (`buildGraphView`, `layoutGraph`). Kept, because the planner, host and sidebar strip still read them: `bar`, `slots`, `held`.
- **Sling…** in the ledger scrolls to the slot planner; it does not sling by itself.

## In-session rows offer neither Attach nor Connect… (2026-10-09, bw-jnxr)

The launcher runs a dispatched session as a background process with no terminal (`startProcess`,
src/dispatch/launcher.ts), so *Attach to session* on an In-session bead could only refuse ("no
session terminal is open") or, after a reload adopted a terminal named `bead <id>`, flip
`dispatch-running` to `dispatch-human` on a session the user did not mean to take over. *Connect…*
refuses a live session (bw-eekp). Decided by the human 2026-10-08: In session offers neither;
*View output* (read-only) is its verb. Removed `in-session` from the `takeOverBead` and `connectBead`
rows of `VERB_TABLE`, the tree candidates, `package.json` menus; the inspector's first button for an
In-session bead is now *View output*.

Consequence, not handled here: a session opened in a terminal by *Relaunch* of a session-lost bead
is also In session and loses *Attach* (its terminal is visible in VS Code). Offering Attach only when
a terminal is registered needs the terminal set carried into the model; tracked as bw-srhs.

## In-session Take over and Attach return, but only with a registered session terminal (2026-10-10, bw-zfkb.5)

**Reverses** the bw-jnxr decision above ("In session offers neither Attach nor Connect…"). Its premise, that a
dispatched session is a background process with no terminal, no longer holds by default: since bw-zfkb.2 the
default `beadweaver.lite.sessionMode` is `terminal`, and the launcher registers a `bead <id>` terminal
(`SessionRegistry.byBead`). *Take over* (`takeOverBead`) is therefore offered for In session, labelled *Attach* in the
inspector, when and only when a terminal is registered: `SessionRegistry.terminalSessions()` →
`DispatchSnapshot.terminalSessions` → `DispatchItem.terminal` (true only for `in-session`). It focuses the terminal and
adds `dispatch-human` (`Launcher.doTakeover` already required `focus` to succeed for a running bead). A
`background`-mode In-session bead has no terminal, so it is still offered *View output* alone. *Connect…* stays
absent from In session (it refuses a live session, bw-eekp). The state-keyed surfaces gained a terminal-aware variant:
`VERB_TABLE.terminalStates`, the webview context key `beadTerminal`, and the Sessions-tree `contextValue`
`session.in-session-terminal`. Not covered: the Needs You rows (a stalled In-session bead still lists View output only).
Closes bw-srhs, whose Relaunch-opens-a-terminal case is the same condition.

## The inspector column is gone: the list expands the selected row, the graph shows a popover without buttons (2026-10-09, bw-pqcq)

The rev-4 cockpit had three columns, `232px minmax(0, 1024px) minmax(0, 1fr)` (webview/dispatch/dispatch.css,
before this bead): the centre stopped at 1024 px and the inspector took every pixel left, so on a wide window it
was ~1300 px across with three gate pills stretched to fill it (`.gate { flex: 1 }`). Below 1400 px it was hidden.

Options shown to the human (2026-10-09): cap the inspector's width; compact its content; a slide-in drawer over
the centre; expand the selected row in place; drop it and rely on Peek. **Chosen (human): expand in place.** For
the graph, which has no rows, the human chose a popover beside the selected card and said the buttons are not
needed there: the card's `webview/context` menu already offers the same verbs per state (`VERB_TABLE`,
src/views/beadContext.ts, plus `approveDraft` and `openBead`). The two inspector-only buttons lose nothing:
"Resolve: label" / "Write acceptance criteria" open details (= *Open Bead*), and "Open <blocker>" selects the
blocker, which the canvas already draws as the unblock path.

- **Grid:** `232px minmax(0, 1fr)`; the centre takes the freed width. The 1400 px breakpoint is gone; 1100 px
  (epic list becomes a dropdown) stays.
- **List:** the selected row gets `aria-expanded`, and `BeadWhy` (type, epic, raised priority, gates, reason,
  unblock path, Opens/Advances/Reach) plus the verbs and *Open details* sit directly under it, scrolled into view.
  The row already shows title, id, priority and state, so the detail does not repeat them.
- **Graph:** `BeadWhy` in a 300 px popover, placed in viewport px by `popoverAt` (src/views/dispatchGraphModel.ts):
  right of the card, else left, else the roomier side, clamped inside the viewport, so it stays legible at any zoom.
  Escape anywhere in the graph, its close button or a click on empty canvas dismisses it; clicking the card brings
  it back. With a popover open, the first Escape closes it and the second blurs the card (was: Escape blurs).

Revisit if Peek (bw-vczt.7) lands and the popover duplicates it, or if users want verbs in the popover after all.

## Edge routing: a pure router in src/views, a steep S for the 14 px gutter (2026-10-09, bw-vczt.5)

- **The router lives in `src/views/dispatchEdges.ts`, not `webview/dispatch/edges.ts`** as the bead's footprint said: the
  tests compile under `tsconfig.json` with `rootDir: src`, which cannot import from `webview/`. The webview already imports
  `src/views/dispatchGraphModel.ts`, so the router sits beside it; it is pure (no DOM).
- **The README rule alone cannot guarantee "never crosses a card".** The Ready to In flight gutter is 14 px (224 to 238); with
  the 4 px margin only 6 px is free, and a standard cubic dropping several rows is still off the target's mid-height inside it
  (test found `r0>n0 inside f0`). `routeEdge` samples each hop against every card and replaces a clipping cubic with a steep S
  confined to the middle 6 px of the gutter. Unclipped hops are exactly the README cubic.
- **Backward edges are out of scope** (README is silent): none exist in the converted scenario fixture; they can only arise
  from Needs planning cards, which sit in any column. Follow-up bead recorded.
- Routes are computed in a `useMemo` over `lanes` and `showDone`, not per pan/zoom frame.

## Peek replaces the graph popover; the bead menu in four groups; S, Space, Enter and Esc on the hovered card (2026-10-09, bw-vczt.7)

**Superseded in part (2026-10-17, bw-pwtv).** "No verb buttons" still holds for Peek, but not for the Focus view's
trace panel, which gives each root cause its verb as a button: see
[Root causes are acted on where they are listed](../../decisions.md#root-causes-are-acted-on-where-they-are-listed-2026-10-17-bw-pwtv).

**Peek replaces bw-pqcq's popover (human, 2026-10-09).** The rev-4 README's Peek is a second popover beside a card with
nearly the content bw-pqcq's selection popover already had, plus verb buttons. Options shown: Peek replaces the popover
without verb buttons; the same with verb buttons (reversing bw-pqcq's "buttons not needed"); keep both. **Chosen: replace,
no verb buttons.** One popover, opened by a click on a card (which selects it), Space, a double-click or *Peek* in the
context menu; closed by Space, Esc, its close button or a click outside (on empty canvas, or anywhere outside the graph).
A selection made elsewhere (a tree, the list) no longer opens it, and a right-click selects without opening it: the
native menu would otherwise open on top of a fresh Peek. The right-click select listens to the right-button
`pointerdown`, not the menu event, so bw-jxcp's "no page listens for the menu" holds (its source-text test is unchanged). Content per the README: state icon and word, attention level
(Act now / Glance / Ignore) and close; title (15/600); `bw-id · Epic · P2`; the reason; the session line (`Session` and
the first 8 characters of the id, `· live` when in session); *Waiting on* (its unmet blockers) and *Unblocks* (what it
opens, then what it advances), each with state and title; the hint. `BeadWhy` stays in the Beads list's expanded row.
`popoverAt` and its tests are removed.

- **Placement.** `peekPlacement` (`src/views/dispatchPeek.ts`, pure, unit-tested) is the README rule in canvas px:
  x = card.x + 216 when card.x < 560, else card.x - 348; y = card.y - 8; clamped. `peekOnScreen` draws it at 340
  viewport px, sending only the edge that faces the card through the camera, so it stays beside its card and legible at
  any zoom (bw-pqcq's reason for viewport placement). The page clamps to the larger of the laid-out canvas and what the
  viewport shows past it: the layout is 1024 px wide, and clamping a Next-column card's Peek (x 740 to 1080) to 1024
  would push it back over its own card.
- **Menu groups.** `BEAD_MENU` carries a `group`: `1_state` (state verbs), `2_peek` (Peek, Open bead), `3_spotlight`
  (Spotlight epic, Spotlight state), `4_copy` (Copy bead ID, Copy session ID). package.json's `webview/context` entries
  are in `BEAD_MENU` order as `group@n` (tested). Before, Open and Copy came first and the `2_act@n` numbers put Take over
  ahead of Input needed... and Hand back to system, so the primary verb did not lead; now each state's first verb is the
  inspector's first button (tested per state).
- **"The epic's verb table" is `VERB_TABLE` as built (human).** The epic's contract also lists Plan (bw-uhtd), Open
  handoff and Open terminal (bw-gdyv), which have no commands; bw-jnxr and bw-eekp have since changed what a live session
  offers. The per-state test pins `VERB_TABLE` plus the bespoke View output and Approve.
- **Copy session ID.** `DispatchItem.session` is the bead's `dispatch_session`, else `claude_session_id` (a manual
  `/bead` session), unset when neither. A card, Peek and the selected column put `beadSession: true` in their
  `data-vscode-context` only then, and the menu entry's `when` tests it. The command re-reads the session from the model.
- **Peek and Spotlight from the menu** work from any Beadweaver webview: the command selects the bead (Peek) or reads
  its epic or legend group from the model now (`spotlightFor`, `src/views/beadMenuActions.ts`), opens the Dispatch
  panel and posts a one-shot `peek` / `spotlight` nudge, queued until the page is ready (`DispatchPanel.peek/spotlight`).
  An epic spotlight leaves a single-epic focus first, since spotlighting an epic is for the all-epics graph. None of the
  three check staleness: they change nothing.
- **Keys** (`cardKeyAction`, pure, unit-tested) act on the hovered card, else the focused one: S slings a ready bead,
  Space toggles Peek (selecting the card first), Enter selects and opens the bead's tab, Esc closes Peek (or, with
  nothing open, blurs the card, as before). All are inert while focus is in an input, select or contenteditable, and with
  Ctrl, Alt or Meta held, so Ctrl+S stays Save; Space and Enter on another focused button (Fit, a link or the close
  button in Peek) belong to that button. S posts a `sling` message: the host runs Sling only for a bead its last posted
  model shows ready, passing `beadState: 'ready'` so the command's staleness check applies.
- **Not checked unattended:** the native menu's look and order in a real window, and that Space on a focused card does
  not also click it. Both belong to the epic's demo, bw-vczt.9.

## Breathe: a per-card layer decided by a pure predicate; the slot-cell pulse is removed (2026-10-09, bw-vczt.8)

- `breathes` / `cardSpins` (`src/views/dispatchGraphModel.ts`) decide which cards move, as pure functions over
  `state`, `stalled` and `working`; `LaneCard` carries `breathing` and `spinning`, so the webview holds no rule. The
  set is unit-tested over every `STATES` value.
- The shared phase is a module-level `-(Date.now() % 5000)ms` delay in `graph.tsx`, which is once per page load; cards that
  mount later still align because the delay is relative to the epoch, not to mount time.
- The `.slot.working` pulse is deleted: the planner's slot cells never set that class (`planner.tsx`), so it was dead CSS.
- `retrying+working` is in the predicate per the bead but cannot be true yet: `working` is derived for `in-session` only
  (`dispatch.ts`, existing test "a bead that is not in-session is never working" pins it). Left alone; widening it is its own change.
- Not checked unattended: the light/dark recording the bead asks for; it belongs to the epic's demo, bw-vczt.9.

## Slot planner in its own webview panel, reusing the Dispatch store and view model (2026-10-09, bw-ywxu)

- **Kind of view: a separate editor-tab webview panel** (`PlannerPanel`, `beadweaver.openPlanner`), the same kind as Dispatch,
  Planning and Drafts. A sidebar tree/webview was rejected: the planner is a wide table plus card strips, and the Views tree
  (Slot Planner item) and the overflow menu (`views@5`) already give it a sidebar entry point.
- **Model: reuses `buildDispatchView`**, not a new one. The planner needs `planner`, `slots`, `held`, `epics` and `selected`,
  all already on `DispatchView`; a second model would duplicate them and could disagree with the ledger's slot count.
  Both panels subscribe to the one `DispatchStore`.
- Moved, not copied: `slingBatch` (with its candidate/free-slot validation) and `planSelect` now live only in `PlannerPanel`;
  `DispatchPanel` handles `openPlanner` instead and ignores the two. `planner.tsx`/`planner.css` stay in `webview/dispatch/`
  and a new entry `webview/planner/index.tsx` renders them, importing `dispatch.css` for the shared card styles.
- Not done: the planner's page-local batch edit is not kept across a reload (it was not before).


## Phase 2 is a working Gas City setup; moving development to WSL is decided later, on evidence (2026-10-09, bw-gesb.1)

Narrows a row of the governing spec ([technical-design-v2.md](../../design/source/technical-design-v2.md),
"v1 scope and rollout", row 2): "**Migrate to WSL 2.** Follow the migration plan through its Gas
City bring-up phase. Gate: one bead landed through stock Gas City." Reshaped by the user on
2026-10-09 (epic bw-gesb).

**The earlier rationale, read.** The design says "Gas City needs Linux, so this design depends on
the move to WSL 2" (technical-design-v2.md:16), and fixes the placement: "WSL 2 with Ubuntu, repos
under `~/src`, VS Code attached through its WSL extension" (:88), with the extension host inside
WSL (:385). The row therefore treated migrating development as the way to get a working Gas City,
ahead of any experiment.

**Answer.** The premise (Gas City needs Linux) holds; the inference (so development must move first)
does not. The bw-nfjx spike ([gas-install-findings.md](../../spikes/gas-install-findings.md),
Recommendation) found "Stock Gas City and Gas Town both install and start in WSL without moving
development there", that "bw-gesb (WSL migration) is not a prerequisite for experiments", and that
the original gate was "met in miniature: one bead landed through stock Gas City in WSL". A Linux
runtime is needed; relocating the repos and editor is not, for that purpose.

**Chosen.** Rollout row 2 becomes a working Gas City setup in WSL: a reproducible scratch city,
live supervisor responses including from Windows (where the cockpit runs, bw-rgyq), and one bead
landed. Whether development itself moves to WSL becomes a separate decision, taken from bw-qygp.1
question 6 (can a city work on a repo on the Windows filesystem) and recorded by a child of
bw-gesb. The gate is unchanged. The design source is not edited; this entry and the
[product.md](../../design/product.md#rollout) row carry the change.

Revisit if: the Windows-filesystem question shows a city cannot work on a Windows repo
acceptably (then the migration returns as a real step), or the cockpit needs its extension host
inside WSL (:385).

## Model readiness inherits the parent's blockers (2026-10-09, bw-mmvr)

Verified on bd 1.3.1 against the complex bw-demo seed: `bd ready` omits a bead whose open
parent has an open `blocks` blocker (demo-doc1 under demo-doc, which waits on demo-eng), while the
model gated it deps-ok, so the planner offered a bead the launcher then refused. Decision:
`computeGraph` takes effective blockers as own open `blocks` blockers plus the open parent's,
transitively (cycle-guarded); the bd-ready pin gained the `bd-ready-complex` fixture. The
launcher's `bd ready` re-read stays the authority ([dispatch-views.md §4.3](../../design/dispatch-views.md)).
Revisit if: a later bd stops excluding children of blocked parents (the pin fails).

## Gas City cancel: stop is the soft cancel (that it interrupts a running turn is not established), abandoning means closing the session and the bead; the cockpit calls the supervisor directly from Windows (2026-10-09, bw-rgyq)

**Context.** bw-7hi read the cancel/nudge routes from source; bw-rgyq called them against a live
scratch city (evidence in [gas-integration-surfaces.md](../../spikes/gas-integration-surfaces.md#5-live-verification-bw-rgyq-2026-10-09)).

**Chosen.** For a Gas City bead: the soft cancel is `POST .../stop` (session and bead untouched; whether it interrupts an in-flight turn is not established, see open items). "Cancel
dispatch / abandon" is `POST .../close` on the session, then `gc.work_outcome=abandoned` and closing the
bead; closing the session alone, or `kill`, only causes the reconciler to re-dispatch the still-routed bead
(`gc.routed_to`), to the same or a new session. The cockpit never offers `kill` as a cancel. The Gas City backend
talks to `127.0.0.1:8372` straight from Windows; no `.wslconfig` change was needed on this machine.

**Evidence strength.** `stop`, the `kill` restart and `close` session are observed on one city over two runs (bw-rgyq 2026-10-09 and the bw-gesb.4 re-run 2026-10-10; kill three times, close twice). The abandon recipe (set `gc.work_outcome=abandoned`, close the bead) was observed in one run. Windows reachability matched the WSL status codes and bodies apart from ids and cursors; kill and close from Windows were not re-captured in full.

**Open items (not established).** (1) Real load: one worker, haiku/low, a few beads. (2) A successful `respond`: only the 409 no-pending and 422 error paths were seen; no session with a real pending interaction. (3) Whether `stop` interrupts an in-flight turn: not isolated (run 1 in-turn resumed within seconds, run 2 idle). (4) The kill divergence: two runs restarted the same session with the bead untouched, one released the bead and started a new session; the cause is unknown, so "kill never cancels" holds but "kill always yields the same outcome" does not. (5) Why an empty worker spawns after the bead is closed (earlier called demand lag; cause not established). (6) Other WSL networking modes.

**Alternatives.** Treat kill as cancel (rejected: in all three kill runs the work was resumed or re-dispatched, though by different routes). Shell `gc` for everything
(rejected: no CLI soft cancel, bw-7hi).

Revisit if: a Gas City upgrade changes reconciler release timing or `stop` semantics, WSL networking moves off
localhost forwarding, or the product wants abandoned beads reopened unrouted rather than closed.

## The reconciler's weak-evidence case is an offer in Needs You, not an auto-verify (2026-10-09, bw-rzuv.3)

**Context.** R1 auto-verifies a lost session only on strong evidence (a fresh handoff). With no fresh handoff the bead is
merely not live, and a background `claude -p` started by an earlier extension host may still be running unseen
(whether `claude -p` writes `~/.claude/sessions` files is unverified; every file seen on 2026-10-07 was `interactive`).
Auto-verifying it would start a retry that resumes one session id twice. Until now that case was only logged, a dead
`dispatch-retrying` bead was invisible, and `labelConflict` was computed but not shown.

**Chosen.** The case is `mode: 'offer'` (`reconcile.ts`). The runner keeps the offered ids and tells the store when
they change; the store passes them to the model as snapshot data (`reconcileOffers`), so `deriveDispatch` stays pure.
Needs You gets `ended-no-handoff` (replacing *Session lost* for that bead; new for a dead retrying one) and
`label-conflict`. *Verify now* is a `VERB_TABLE` row offered only to an ended bead (`endedStates`), runs the same
in-flight-guarded `endSession` as every other session end, and refuses a bead the model does not currently offer. Set
aside is allowed for a dead retrying bead (the model flag lifts the `system-owned` refusal for `dispatch-retrying` only).
`ended-no-handoff` joined `notifyOn`'s default so the move from *Session lost* does not silence a default notification.

**Alternatives.** Auto-verify after a longer grace (rejected: the double-resume hazard has no safe timeout). A new
`DispatchState` for "ended" (rejected: ten exhaustive per-state tables for one flag). Adding Verify now to the
webview context menu (not done: that menu is keyed on state alone, and `retrying` is also a live state; the inspector,
Needs You and the palette have it).

Revisit if: `claude -p` is shown to write session files (the reconciler could then treat not-live as strong), or a
dead retrying bead needs Relaunch.

## System-owned dead ends are reconciled: cleanup retried, the queue re-run each tick (2026-10-09, bw-rzuv.4)

**Context.** `dispatch-cleanup-pending` was only ever added (`mergeQueue.finish`), never removed, and had no verb:
Needs You listed it forever. A `dispatch-merging` bead whose pass threw kept its label and was retried only when the
snapshot hash changed or at activation, because the 60 s poll fires only on a changed hash and the merge-watch poll does
not call the queue.

**Chosen.** Rule R3 `retry-cleanup` (auto) in `reconcile.ts`, facts gathered by the runner for cleanup-pending beads
only. It calls `MergeQueue.retryCleanup`, which runs the same private `cleanup` as `finish` (one implementation), then
drops the label. Skipped, with the reason logged once, when the worktree is dirty (`removeWorktree` is `--force`; new
`QueueGit.worktreeDirty` is `git status --porcelain --untracked-files=all`, and an unreadable status counts as dirty), when
`merged_commit` is missing or not on `main`, and while a queue pass runs (checked by the rule and again in
`retryCleanup`). The reconciler tick also calls `MergeQueue.process` when any `dispatch-merging` bead exists; the queue's
serialisation and `merged_commit` recovery make that safe. Outcomes log once per change; the queue's `Merge queue:` popup
is deduplicated per message in `extension.ts`.

**Alternatives.** A panel action for cleanup-pending (rejected: nothing for the human to decide; a dirty worktree is the
one case needing them and it is logged). Making the 60 s poll fire on an unchanged hash (rejected: touches every view
for one consumer).

**Residual (unverified).** Inferred from `mergeQueue.ts` `one()`: a host that dies after `git.land` but before
`merged_commit` is written makes the next pass re-run the check and `land` the branch again. What `git.land` does with an
already squash-merged branch (it returns "adds nothing" only if the squash is empty) was not checked, and this change
makes such a retry more likely (every tick instead of at a snapshot change). A permanently failing pass also now retries
every 60 s, logged only when the message changes.

Revisit if: the double-land is shown to produce a second commit, or a retry loop on one bead costs real time.

## A verify cut off mid-run is resumed by the reconciler (2026-10-09, bw-rzuv.5)

**Context.** `verifyFinishedSession` adds `dispatch-verifying` before removing running/retrying, and the checks take
minutes. A host that reloads or crashes in that window left the bead `dispatch-verifying` with nothing to finish it, and
`verifyFinishedSession` itself returned undefined for it (it required running/retrying), so even *Hand back to system* did nothing.

**Chosen.** Rule R4 `resume-verify` (auto) in `reconcile.ts`: `dispatch-verifying` alone, no verify in flight in this window
(the shared `InFlightGuard`), no live session, first seen verifying by this window at least the grace ago (the runner's
`notLiveSince` map now also records verifying beads, live or not; activation counts as the first sighting), and
`git_worktree_path` set. It runs the same `endSession` path, and `verifyFinishedSession` now accepts an already-verifying
bead: it skips the label add/remove and calls `verifyBead`, whose own swap replaces `dispatch-verifying` with the outcome.
An apply that leaves `dispatch-verifying` (or running) backs off like R1.

**Alternatives.** A second guarded entry point beside `verifyFinishedSession` (rejected: one path). Running verify without
the grace (rejected: it would race a verify started by another window's still-living host).

**Residual (unverified, needs a live window).** Another VS Code window on the same store with a verify genuinely in
flight is invisible to this host's in-flight set; the grace narrows but cannot close that. Verify is repeatable, so the
worst case is a duplicate run whose label swap is last-writer-wins.

**Tests:** `reconcile.test.ts` (R4 suite), `reconciler.test.ts` (R4 runner suite), `verifyWorkspace.test.ts` (resumed verify).

## Who owns the dispatch lifecycle: keep the Lite reconciler, Gas City runs sessions only (PROPOSED, 2026-10-09, bw-qygp.1)

**Status: proposed, for the human to decide.** Recorded by the spike bw-qygp.1; nothing is built or changed by this entry.

**Context.** Lite keeps losing lifecycle transitions because each step after sling hangs off an in-memory event in the
VS Code host (bw-rzuv). Gas City's controller restarts killed sessions, so the question was whether Gas City (or a small
daemon) should own the lifecycle instead of the Lite reconciler built in bw-rzuv.1-.5. Evidence and commands are in
[gas-lifecycle.md](../../spikes/gas-lifecycle.md).

**Findings that decide it.**
- Gas City re-picks a killed or exited session within about 10-25 s (kill -9: asleep at 10 s, bead reopened and re-claimed
  by 30 s; SIGTERM exit: re-claimed by 20 s). That is the session half of the lifecycle.
- It does not own the bead half: an agent that stops without closing is invisible (idle session `active` for 7 min, no
  event, no flag); a failing configured check did not stop a landing (`pr-5a0`, commit `67d8dd4`); two concurrent edits
  of one line ended with one silently overwritten and both beads closed, one of them 2.5 min before its commit reached
  origin; every problem went to a `human` mailbox. No stock verify-before-close gate exists (the in-repo equivalent is
  `scripts/dispatch/merge-gate.js`).
- No supported ask-the-human permission mode: `permission_mode` accepts only `unrestricted` and `plan`.
- Gas City is unsupported on native Windows, the first release. A rig on `/mnt/c` works (`wi-nf7` landed); this repo's
  shared store was not tried (bd prime incident).
- Lite's real gap is narrower than "sessions die": background sessions survive reload and quit (bw-pnct), and what is
  lost is the verify step while no window is open. R1 and R4 repair it on the next activation.

**Proposed.**
1. Do not adopt Gas City as lifecycle owner for Lite.
2. Keep the in-host reconciler. bw-rzuv.3, .4 and .5 are unaffected: their rules read backend-neutral bead labels and
   metadata, and the cases they handle (ended without a handoff, verify gate, escalation) do not exist in stock Gas City.
3. For the Gas backend (bw-hs8), use Gas City as the session runner (restart, re-pick) and keep Beadweaver's verify gate,
   merge queue and Needs You rules as the arbiter of terminal state; the gate must be controller-side.
4. A small out-of-process owner for Lite (a detached Node process running the existing `Reconciler` with Node ports, one
   instance per store by lock file) is the smallest way to make verify and merge progress with VS Code closed. Build it
   only if the human wants that; filed as bw-pswy (gated on this decision).

**Effect on other beads.** bw-rzuv.3-.5: none (already built). bw-dafz ("the system runs the work, the human handles
exceptions", background `claude -p`): the model stands; this entry answers who "the system" is, namely the Beadweaver
reconciler (in the host now, optionally out of process), not Gas City's mailbox. bw-gesb.3: Q6 shows a rig on the Windows
filesystem works with its own store, so Gas City alone does not force moving development; sharing this repo's store is
unverified. bw-qygp.2 (demo) and the epic's other children: none.

**Alternatives.** Gas City as owner for all backends (rejected: Windows, and the missing gates). A daemon that replaces the
host reconciler entirely (rejected for now: no shown need yet for progress with the window closed). Doing nothing about the
closed-window gap (acceptable until the human says otherwise).

**Open question for the human.** Does Lite's first release need verify and merge to progress with VS Code closed? Also
unrun: `wsl --shutdown` with a bead in flight (denied by the auto-mode classifier in the spike session).

**Unverified.** Whole-host loss; a cap on city-wide sessions or spend; dropping `--dangerously-skip-permissions` by
overriding the provider command; retry limit for an exited session; whether `verify.ts`/`mergeQueue.ts` run without `vscode`.

Revisit if: Gas City supports native Windows; the human wants a closed-window owner; or stock Gas City gains a gate and
an escalation view.

## Show Bead… lands on the bead's card in the Dispatch graph, not its record (2026-10-10, bw-twjg)

**Context.** Show Bead… (`beadweaver.showBead`) selected the bead, revealed it in its tree and opened its record
(`BeadPanel`). The record has no verbs: its page never posts to the host because everything on it is bead-store data
(`beadPanelHtml.ts`), and its header's context menu was the only, undiscoverable, way to act. The human: "I really want
the search to navigate to the bead on the graph, instead of opening the bead as a document" (2026-10-10).

**Chosen.** Show Bead… selects the bead, reveals it in its tree and opens Dispatch on the graph with its card scrolled
into view and focused (`showBeadOnGraph`, `DispatchPanel.reveal`). Peek stays closed (human, 2026-10-10): the selected
card and its context menu carry the verbs, Space opens Peek, Enter opens the record. A graph focused on another epic moves
to the bead's epic, or to every epic for a bead in the No epic lane (`graphFocusFor`), else the card is not drawn. The
page gets a one-shot, counted `reveal` nudge (`revealDue`) because selection alone does not re-scroll to a bead already
selected after the human panned away; the counter lives in the page root so a re-mounted graph does not replay it.

**Alternatives.** A second QuickPick step listing the bead's verbs (not chosen: the human preferred the graph, where the
verbs and the bead's neighbours are both visible). Verbs in the record's editor title bar (not built; still possible,
independent of this). Opening Peek on arrival (declined by the human for now).

Revisit if: the human wants Peek opened on arrival, or the record gains verbs of its own.

## WSL networking is mirrored (2026-10-10, bw-gesb.7)

**Context.** bw-gesb.6 found WSL in NAT mode could not reach this repo's shared Dolt (`127.0.0.1:3308`, Windows loopback only).
The human decided on 2026-10-10 to change the networking mode rather than rebind Dolt.

**Chosen.** `%USERPROFILE%\.wslconfig` is `[wsl2]` / `networkingMode=mirrored` (nothing else). Loopback is now shared between
Windows and WSL: WSL reaches Windows' `127.0.0.1:3308` (verified by a read-only SQL query), Windows reaches the WSL
supervisor at `127.0.0.1:8372`. Consequences: a fixed port is one namespace, so a listener on either side blocks the same port
on the other (keep scratch cities on ephemeral ports; `setup-city.sh` refuses 3308); the unauthenticated shared Dolt is still
bound to loopback only, so it is not exposed to the LAN; `wsl --shutdown` was needed once and stops the supervisor and other
user units until WSL restarts. Evidence, and the unverified half (writes through `bd`/`gc` to the shared store: no workspace
can be created without a guarded `.beads/metadata.json` write), are in docs/spikes/gas-lifecycle.md section 6.

**Rollback.** Delete `%USERPROFILE%\.wslconfig`, run `wsl --shutdown`.

**Alternatives.** Rebinding Dolt to a non-loopback address (store configuration; exposes an unauthenticated store; rejected).

Revisit if: mirrored mode breaks VPN or Docker networking on this machine, or bw-gesb.3 decides development stays on Windows and
WSL needs no store access.

## Development stays on Windows; the Gas City city lives in WSL with its own stores (2026-10-10, bw-gesb.3)

Decided by the user on 2026-10-10 in the session that worked bw-gesb.3 (option A of three). Closes the question bw-gesb.1 deferred
([entry](#phase-2-is-a-working-gas-city-setup-moving-development-to-wsl-is-decided-later-on-evidence-2026-10-09-bw-gesb1)):
"Whether development itself moves to WSL becomes a separate decision, taken from bw-qygp.1 question 6".

**Chosen.** Development (repo, editor, this repo's Dolt store, `~/.claude` hooks, the demo and test harness) stays on Windows. The Gas
City city runs in WSL with its **own** stores, which is Gas City's normal multi-store shape (per-city Dolt server, a city database
plus one per rig, prefix routing; docs/spikes/gas-integration-surfaces.md:110-111 names the topology as bw-jwcu's question and it is
untested here, see below). The Beadweaver cockpit, on Windows, reads across both the user's store and the city's stores through the
Gas City backend (bw-hs8). A rig on `/mnt/c` is allowed and has its own store. No migration epic is created.

**Evidence, from bw-qygp.1 question 6 and its follow-ups (all in docs/spikes/gas-lifecycle.md).**
- A city can work on a repo on the Windows filesystem with that rig's own store. Observed (:146-152): the mount is `9p`
  (:146); `gc rig add /mnt/c/...` printed a different-filesystem warning, then `Rig added.` with prefix `wi`; bead `wi-nf7` slung to
  `winrig/claude` was claimed within about 30 s and closed within about 45 s and `win.txt` appeared in the Windows repo. Costs seen
  (:152-153): a bd `.beads has permissions 0777` warning on every call, and the rig add modified the repo (`M .beads/config.yaml`,
  `M .gitignore`, `?? .claude/`, `?? .gc/`, a beads-initialisation commit). Conclusion at :159-160: "a rig on `/mnt/c`
  works without moving development".
- Mirrored networking is in place (bw-gesb.7; :185-203): `wslinfo --networking-mode` -> `mirrored`; WSL reaches the Windows Dolt at
  `127.0.0.1:3308` (read-only SQL listed `bw-gesb*`); Windows reaches the WSL supervisor (`curl.exe http://127.0.0.1:8372/v0/cities`).
  Decision entry: [WSL networking is mirrored](#wsl-networking-is-mirrored-2026-10-10-bw-gesb7).
- WSL `bd` read **and wrote** this repo's shared store (bw-gesb.8; :213-225): `bd --readonly list` from a WSL scratch workspace returned
  334 beads (= Windows); WSL filed throwaway `bw-emkz`, Windows saw it open then closed.
- `gc` against the shared store is **UNVERIFIED**: not run (:227-230), follow-up bw-gesb.9 (open, P4). Only `gc init --help` was read,
  which lists `--beads-target external` and `--dolt-host/--dolt-port/--dolt-database`.
- Cross-store sling is refused: docs/spikes/gas-install-findings.md:74-75, "`gc sling` refuses a **cross-store route** (a bead filed in a
  rig store cannot go to a city-scoped agent)". This is why the two-store shape needs a bridge design (bw-puhq), not a hope.
- Gas Town is not evidence for either option: it was not landed (gas-install-findings.md:78) and its Dolt topology is bw-jwcu's
  (gas-integration-surfaces.md:110-111).

**Why not B (city uses this repo's live shared store).** It can be reached and bd can write it, but gc working against it is unverified
(bw-gesb.9); it would couple the live store to whatever a Gas City worker claims (the spike's own concern: "a city worker pulls ready
work from its store, so a haiku worker could claim real beads of other sessions", gas-lifecycle.md:227-230); it runs against the grain
of Gas City's own per-city store model; and it is the path of the bd prime incident (gas-install-findings.md, "Incident": a WSL bd with
cwd in the repo started a stray Dolt in `.beads`). **Why not C (move development into WSL).** The spike showed it is not required (above);
it is costly and hard to reverse and would need a migration epic (repo, Dolt store, `~/.claude` hooks, demo and test harness) and gives
up Windows-first Lite v0.

**Consequences.** (1) The cockpit must bridge two stores: ids, status and closure between the user's `bw-` beads and the city's beads.
Not designed; filed as bw-puhq, which bw-hs8 now depends on, related to bw-jwcu (the topology and prefix-routing facts it builds on).
(2) Dispatch to a city worker goes through a city-store bead, never a user-store bead (the sling refusal). (3) The
mirrored-networking setting stays useful (cockpit-to-supervisor, WSL-to-Dolt reads) but sharing the live store is no longer a goal.
(4) The [rollout row 2](../../design/product.md#rollout) text ("migrating development to WSL 2 is conditional") now has its answer; updated there.

**Not measured.** Performance of a `/mnt/c` (9p) rig: no timing of builds, git or bd on it was taken (a search of both spike docs for
slow/latency/perf/benchmark finds nothing); the one landing took about 45 s end to end and says nothing about large repos. Whole-host
loss and `wsl --shutdown` with a bead in flight (bw-qygp.1 open question). Gas Town routing to a Windows-hosted store (bw-jwcu).

**What would change this decision.** Any of: bw-jwcu shows Gas Town/City routing cannot bridge to a Windows-hosted store, or bw-puhq
finds the two-store bridge unworkable; bw-gesb.9 passes and there is a concrete reason to want one store; `/mnt/c` rig slowness is
measured and is a problem; a dependency turns out to be WSL-only (a tool the cockpit or the dispatch path needs that does not run on
Windows); Gas City drops support for rigs on `/mnt/c`. Moving development would then need its own migration epic.

## Gas Town backend target: the Gastown pack on Gas City first; a standalone-`gt` adapter is deferred (2026-10-10, bw-vshv)

**Decision (user, 2026-10-10, bw-vshv).** *Pack first.* Beadweaver supports the **Gastown pack on Gas City** first: the Gas City
backend (bw-hs8) plus a pack-aware agent-naming layer, on the verified supervisor API. A **standalone `gt` CLI adapter is deferred**
until there is evidence of demand and until bw-n4c.2's upstream reports and shim decisions land. **Rejected for now:**
*standalone-first* and *both at once*. This narrows the "turn-key for people already running Gas Town" wording of
[bw-wurv point 5](#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv) (`:116-121`, "someone already running Gas Town
should not have to know or configure any Gas City particulars"): **until the standalone adapter exists, standalone-`gt` users are not
served**, and the user acknowledged that departure. Which installs are supported: (1) Gastown pack on Gas City, yes, first; (2)
standalone `gt` (gastownhall/gastown, own CLI, tmux roles, no supervisor), not yet.

**Why (evidence).**
- The two installs are different things. Standalone `gt` has "no supervisor and no OpenAPI"
  (docs/spikes/gas-integration-surfaces.md:89); the pack is "the same roles re-expressed as Gas City configuration" whose users "already
  have the supervisor API of section 1" (:85-87). Spike conclusion: "These are two backends, not one with two settings" (:116).
  The pack route is "the Gas City backend with a pack-aware agent naming layer" (:115-116).
- The pack route reuses what is being built and verified: the supervisor routes are "verified live" (:120); a standalone adapter
  would be a new CLI-parsing backend that "cannot share the Gas City HTTP client" (:114-115), and `gt` JSON shapes were never
  captured (:123, "only flag existence").
- Standalone is not turn-key today. bw-ftff landed one bead with gt 1.2.1 + bd 1.0.4 only after workarounds: a `bd` shim that unsets
  `BEADS_DOLT_DATA_DIR` for `mol` commands (docs/spikes/gas-install-findings.md:158; the causation rests on a loop that
  was "live output only"), accepting claude's folder-trust dialog by key presses (:173-178), and `.repo.git/info/exclude` entries so
  `gt done` succeeds (:180-183); plus a bd prefix rename, "a required step after every `gt rig add`" (:195-196). The spike's own
  verdict: "workable for a landing but not turn-key" (:222).
- Standalone is stuck on bd 1.0.4: `gt install` fails with bd 1.3.1 and 1.2.2, tracked upstream as gastown#4789
  (gas-install-findings.md:17-19), while Gas City tests 1.3.1 (:16).
- Upstream signals a successor: "Gas Town is being succeeded by Gas City" (gas-integration-surfaces.md:81-82, citing gastown
  `docs/agent-provider-integration.md:541`); last gastown commit in the clone 2026-07-23 (:82-83).

**Consequences.** (1) bw-n4c's scope is amended (see its description): pack first; standalone adapter deferred with the triggers
below. (2) The pack route inherits bw-hs8's dependencies (bw-puhq cross-store bridge, bw-gesb). (3) The pack-aware agent-naming layer
is filed as its own bead under bw-n4c rather than folded into bw-hs8, since it is Gastown-pack-specific. (4) bw-n4c.2
(upstream issues and shim/pre-trust decisions) stays open but now serves the deferred standalone adapter. (5) The docs/design pages
that said Gas Town "must be turn-key for existing Gas Town users" now say so only for the pack until the adapter exists.

**Not established.** Nobody has run the Gastown pack on a Gas City in this project: the install spikes covered standalone `gt` and
stock Gas City only. Whether a Gastown-pack city is distinguishable from a plain city by API is "not read"
(gas-integration-surfaces.md:125-126). So "pack first" rests on the supervisor API being verified for stock Gas City, not on a pack
run; the naming-layer bead must start there.

**What would change this decision (revisit triggers).** Any of: (a) upstream fixes land (gastown#4789, the `mol bond` data-dir
bug, prefix handling, trust and `gt done` issues, as tracked by bw-n4c.2); (b) standalone-`gt` users turn out to be most of the
intended audience; (c) a gt release makes bd 1.3.1 workable. Any of these reopens a standalone adapter (a CLI adapter over `gt`
JSON where it exists, plus `bd` reads through the town's Dolt, per gas-integration-surfaces.md:113-114).

## Gas City bridge: the user bead stays canonical, the city bead is a work order (2026-10-10, bw-puhq)

Design only; nothing is built. Full reasoning and per-claim evidence: [docs/design/gas-city-bridge.md](../../design/gas-city-bridge.md).
Builds on the two-store shape of [bw-gesb.3](#development-stays-on-windows-the-gas-city-city-lives-in-wsl-with-its-own-stores-2026-10-10-bw-gesb3).

**Chosen.** (1) Identity: the user's `bw-` bead `U` owns identity, spec, acceptance, dependencies, every `dispatch-*` label,
verify and terminal state. At sling the bridge **copies** `U` once into a city-store bead `C` (the work order) and links both ways
(`U.gas_city_bead`, `C.bw_origin`); no mirroring, no shared store. Needed because `gc sling` refuses a cross-store route
(gas-install-findings.md:74-75). (2) Status: only the bridge, in the Windows host, writes `U`'s labels; it derives them from `C`
and the session list, ignores a `C` that Gas City re-picks after a kill, and copies the worker's handoff keys from `C` to `U`
(read back) before verify runs. (3) Closure: `C` closing means the run ended; `U` closes only through verify, human merge and the
merge queue. `merge-gate.js` stays on `U`; nothing in the city can close `U`. (4) Failure: `U` is the recovery point; `U` wins
spec and terminal state, `C` wins execution facts; the bridge is level-triggered; orphans are found by `bw_origin`. (5) Read
path: a separate read-mostly city store (supervisor HTTP plus `wsl.exe ... gc bd --json`), joined at the dispatch model, with its own
read time and a `city-unreachable` error kind; the existing `detectStorageProfile` must not be pointed at a city directory
(it classifies `proxied-server` as `embedded`, src/backend/storageProfile.ts:70).

**Supersedes** v2's "extension host runs inside WSL" and single-store assumption (technical-design-v2.md:385) for this backend.

**Depends on, not settled.** The [lifecycle entry](#who-owns-the-dispatch-lifecycle-keep-the-lite-reconciler-gas-city-runs-sessions-only-proposed-2026-10-09-bw-qygp1)
(item 3, controller-side gate) is still PROPOSED; point (3) stands or falls with it. bw-jwcu is **pending** (open): whether
`routes.jsonl` can bridge to a Windows-hosted store is not needed by this design; observed route format is prefix to directory
(`~/gas-exp/city1/.beads/routes.jsonl`).

**Not established.** `gc rig add` on a repo that already has a `.beads`; which branch the worker's commits land on and whether
Windows verify can see them; `handoff.js` against the city store; `wsl.exe gc bd` latency; concurrent-cockpit locking.

**Revisit if** bw-jwcu shows routing bridges cleanly (a shared store may then be simpler), the lifecycle entry is rejected, or the
rig-add spike shows the work cannot reach a branch Windows can verify.

## The Dispatch graph is as tall as its content: the wheel scrolls the pane to its end under a frozen header, Ctrl+wheel zooms (2026-10-10, bw-gptn)

**Context.** The graph sat in a fixed-height, `overflow: hidden` viewport where a plain wheel zoomed the camera and
only a drag on empty canvas panned (`webview/dispatch/graph.tsx` `onWheel`, before this bead). The spec had chosen that
on purpose: fit the width, read the tall canvas "by panning". In practice the human could not scroll down to the end of
the graph: "moving the mousewheel zooms, instead of scrolling down" (2026-10-10). They asked for the graph to fit the
width by default and extend vertically to fit all its content, with zoom kept but as the lower priority. Offered a box
that fills the pane and scrolls inside, a box as tall as the whole graph, or no change, they chose the full-height box,
"but the toolbar is frozen to the top of the pane, so that it never scrolls out of view" (2026-10-10).

**Chosen.** The graph box is as tall as the whole scaled canvas plus an 8 px margin (`scrollContent`). The Dispatch page
is the pane's height: the ledger row and tabs stay put and `.page-scroll` scrolls what is under them, with the graph's
header (Beads / Graph, Critical path, Show done, Fit) sticky at its top. Fit is unchanged (width, never past 1x, floor
0.3) and also returns to the top. A plain wheel or trackpad scroll is left to the browser. Ctrl+wheel (and a trackpad
pinch, which arrives as one) zooms the graph at the pointer (`zoomAt`: re-place the canvas, then scroll the pane and,
zoomed past the width, the box sideways so the point under the pointer stays put). The event stops at the graph, so the
page-wide Ctrl+wheel zoom (`zoom.ts`) does not also fire while the pointer is over the graph. Drag-to-pan stays and moves
the same two scroll positions. Selecting or revealing a card scrolls the least that puts it below the frozen header;
the pane's `scroll-padding-top` is the header's height so keyboard focus does the same. The Beads list's toggle is
frozen too, and switching between the list and the graph starts at the top.

**Alternatives.** A box that fills the pane and scrolls inside (built first, and replaced on the human's choice: it
left the header in place but used only the box's height, half the pane in the test window). Keep the transform camera
and make the plain wheel pan it (no scrollbar, no native trackpad momentum, no visible end to scroll to). Drop graph
zoom and rely on the page zoom (that also scales the ledger, the list and the toolbar).

Revisit if: Ctrl+wheel page zoom over the graph is missed, the epic list should stay in view while the graph scrolls,
or a minimap/overview is wanted instead of zoom.

## An over-cap sling queues instead of refusing; the wait queue starts the oldest bead once a slot frees (2026-10-11, bw-hjrn.3)

**Context.** `bw-vczt.1` had already decided waiting-for-capacity is `dispatch-queued` plus metadata `dispatch_wait_reason`
(no new label); nothing yet wrote either. The launcher's cap check (`doLaunch`) just refused the sling (`reason: 'cap'`),
leaving the bead untouched and open, so an over-cap Sling did nothing durable and nothing ever started it once a slot
freed — the human had to notice and re-sling by hand.

**Chosen.** `Launcher.launch` still checks the cap, but a cap hit now calls a new `enqueue` path instead of `refuse`:
it stamps `dispatch_wait_reason: sessions` (the only reason this bead writes; a pool or budget reason is later work,
same key), adds `dispatch-queued`, sets `in_progress`, then writes the sling record exactly as a real launch does.
`LaunchResult` gains an optional `queued: true` on the `launched: true` branch rather than a new refusal variant: the
sling had a real, durable effect on the bead, so treating it as a plain refusal (as `reason: 'cap'` would have) is the
wrong shape for callers that branch on `!result.launched` to show an error toast. A new `WaitQueue`
(`src/dispatch/waitQueue.ts`), structured like `MergeQueue` (one pass at a time, a call mid-pass queues one trailing
pass over the newest snapshot, oldest-first), runs on the same snapshot-change hook as the merge queue. It re-checks
eligibility before starting a bead — with the bead's own `dispatch-queued` label stripped first, since
`checkEligibility` flags *any* `dispatch-*` label and every queued bead carries one by definition; without stripping
it, every queued bead would always fail its own re-check. Starting calls a new `Launcher.startQueued(id)`, which adds
`dispatch-running` before removing `dispatch-queued` (the usual add-before-remove), creates the workspace and session
exactly as a fresh launch does, but does **not** rewrite the sling record: it still says when the bead was first
slung, not when it finally started. `beadweaver.dispatch.waitAlertMinutes` (default 120) is new: a bead waiting that
long joins Needs You as "still queued" (`NeedsYouKind: 'queue-stale'`), the same pattern as stale `yours`.

**`DispatchPrefs.waitAlertMinutes` is optional, defaulting inside `derive()`.** Nineteen test files construct a
`DispatchPrefs` literal; making the field required would have touched every one of them for a value none of those
tests cares about. `DEFAULT_WAIT_ALERT_MINUTES` (120, matching the setting's own default) applies when the field is
absent, so only the tests that actually exercise the wait-alert behaviour need to set it.

**Rollback is now parameterised.** `Launcher`'s private `rollBack` undid exactly one shape (remove `dispatch-running`,
reopen the bead) because only one path ever called it. It now takes which label was added and, optionally, which
label to restore after removing it (`dispatch-queued`, for a failed `enqueue` or a failed `startQueued`), and the
workspace parameter is optional (`enqueue` creates no workspace). The `open`-on-failure status restore is unchanged
and correct for both `doLaunch` and `enqueue` (both start from an open bead); `startQueued` never calls `setStatus` at
all, since a queued bead is already `in_progress`, so that branch of rollback is simply never reached for it.

**Not done.** The card text "Queued `<age>`" vs "Waiting for `<reason>`" (`dispatch-views-rev4` §5) is approximated —
`dispatchPanelModel.reasonOf` shows the existing "Slung: waiting for a session slot" text for the `sessions` reason and
`Waiting for <reason>` for anything else, with no age computed (the view layer is given no clock). A richer card is
left for whichever bead first needs a second wait reason (pools, bw-hjrn.4; budget windows, bw-hjrn.1/.2).

Revisit if: a pool or budget wait reason needs eligibility re-checked differently than a plain label strip, or the
approximate card text above is visibly wrong once bw-hjrn.6's demo is built.

## Critical path and downstream keep hue: orange and purple stay (2026-10-10, bw-zbrq)

**Context.** The rev-4 design principle is "hue answers one question only" (whose move), which would leave the
built critical-path outline (orange, `.card.critical`/`.edge.critical`) and downstream glow (purple,
`.card.on-downstream`) as colour used for a second question, left open to decide
([dispatch-views.md §5](../../design/dispatch-views.md#the-graph-canvas-rev-4-bw-vczt4): "the card glows keep their
yellow / purple (bw-zbrq decides those hues)"). This bead built both renderings behind a session-local "Path hue"
toggle in the graph header: hue on (today's behaviour) and hue off (critical path as a dashed foreground-colour
outline/stroke instead of solid orange, downstream as a thicker neutral glow instead of purple, both still 3px
stroke / box-shadow weight so the highlight is not lost). Screenshots of both, in Light Modern and Dark Modern,
against the complex `bw-demo` seed's `demo-rel` chain epic (critical path on, a card selected for its downstream):
`docs/demos/dispatch-cockpit/screenshots/path-hue-{light,dark}-hue-{on,off}.png`. Caveat: `demo-rel` is one linear
chain, so critical path and the selected card's downstream are nearly the same set of cards in these screenshots —
they show the hue/no-hue treatment clearly, not a case where only one of the two applies to a card.

**Chosen.** Keep hue (the user's choice, shown both renderings). Orange critical path and purple downstream stay
as built. The toggle, its no-hue CSS and the capture script were removed after the decision (the losing rendering
is not shipped as a setting); the screenshots stay as the record.

**Alternatives.** Drop hue entirely (dashed/weight-only, strictly following "hue answers one question only").
Ship the toggle permanently as a user setting (not chosen: no one asked for it, and it would be two render paths
to maintain for a comparison that is now decided).

Revisit if: a colour-vision-deficiency or contrast complaint is raised about the orange/purple hues specifically
(the yellow on-path glow and the red/green/blue state hues are a separate, settled question, not part of this
decision).

## A worktree folder without its own `.git` is a leftover: clean, and deleted as plain files (2026-10-11, bw-ezvg)

**Context.** On Windows a locked file (seen: `.vscode-test\...\node_modules.asar`) makes the queue's
`git worktree remove --force` drop the worktree from git while the folder stays on disk without its `.git` link.
R3 (bw-rzuv.4) then never finished: `QueueGit.worktreeDirty` ran `git status` in that folder, git walked up to the
main checkout, whose untracked files read as dirty, so R3 skipped for good; and `removeWorktree` would have failed
anyway with "is not a working tree". Six merged beads sat with `dispatch-cleanup-pending` on 2026-10-11 and were
cleaned by hand.

**Chosen.** In `mergeGit.ts`, `worktreeDirty` and `removeWorktree` treat `<dir>/.git` as the test of "this folder is a
worktree". Without it, the folder is not dirty and `removeWorktree` deletes it with `fs.rm` (5 retries); with it,
behaviour is unchanged. A lock that outlasts the retries makes `retryCleanup` throw, the label stays, and a later
tick finishes once the lock is gone.

**Alternatives.** Compare `git rev-parse --show-toplevel` with the folder (rejected: Windows path case and slash
normalisation for no extra safety). Retry the folder delete inside the first cleanup longer (rejected: does not fix a
lock held for minutes, which is what was seen).

**Residual.** A leftover folder can hold edits nothing can see once git has forgotten it; they are deleted. The bead
was merged and its worktree already removed with `--force`, so this discards nothing the earlier step had not.

## A session's questions are answered in one editor-tab form, not a quick pick per question or the Claude Code panel (2026-10-11, bw-kahf)

**Context.** A dispatched session's `AskUserQuestion` was answered one QuickPick per question, with an input box for
*Other…* (the `askQuestions` loop before this bead). The user disliked answering in that "super-bar": one question at a
time, and each option's `description` and `preview` were dropped by `parseQuestions`, so the context the session wrote
never reached the human.

**Options considered.**
- *Open the session in a Claude Code tab.* Rejected: the session is a live headless `claude -p` blocked on the
  permission server; a second process on its transcript is what Connect already refuses (bw-eekp,
  `src/dispatch/launcher.ts:164`), and the answer must go back through the broker. (bw-nekn separately found that a
  Claude tab cannot open a worktree-recorded session at all.)
- *A section of the bead panel* (precedent: merge review, 47f6c88). Rejected: an ask is transient and per tool call, a
  bead can hold more than one, and the bead panel re-renders from bead state that knows nothing of pending asks.
- **Chosen: one editor tab per pending ask** (`src/views/askFormPanel.ts`, page `src/views/askFormHtml.ts`). Every
  question at once, radio/checkbox per `multiSelect`, descriptions, previews, an *Other* field per question.

**Rules kept from bw-qjxw.2.** The page is not trusted: `answersFrom` (`src/views/askPrompt.ts`) re-checks the submission
(an answer per question, one for a single-select, labels must be options) and the refusal is posted back to the page.
Closing the tab answers nothing, like closing the notification. The answer wire shape is unchanged except that several
labels are joined in option order (the page has no pick order), Other text last. The tab closes itself when the ask
stops pending.

**Scope found during the bead.** Asks reach the broker only from a background session: since bw-zfkb.2 (416ac32) the
default `beadweaver.lite.sessionMode` is `terminal`, whose interactive session asks in its own terminal and is launched
without `--mcp-config` (`src/dispatch/launcher.ts` `commandFor`, `flagSession` undefined in terminal mode). So this form
serves background-mode sessions. The same change had silently broken `npm run demo:ask` (its scripted session exited
before its first ask for want of `--mcp-config`); the runner now pins `sessionMode: background`.

**Revisit if** Claude Code exposes a way for an extension to render a running SDK/`-p` session's question in its own
panel, or permission asks (bw-wubr) need a different surface than this form.

## Connect stays a terminal: a Claude Code tab cannot resume a worktree-recorded session (2026-10-11, bw-nekn)

**Question.** Could Connect… (`src/dispatch/launcher.ts` `connect`, today `claude --resume <session>` in a terminal in the
bead's worktree) open the bead's session in a Claude Code editor tab instead? Claude Code 2.1.296 registers
`claude-vscode.editor.open(sessionId, prompt, …)` and a `vscode://anthropic.claude-code/open?session=` handler.

**Finding (static read of the 2.1.296 bundle, `~/.vscode/extensions/anthropic.claude-code-2.1.296-win32-x64`; full
offsets in bw-nekn's notes).**
- Transcripts are stored by the cwd the session started in: a dispatched session's lives under
  `~/.claude/projects/<worktree slug>/`.
- The Claude tab's host cwd and session-list scope are the **first workspace folder** (`workspaceFolders?.[0]?.uri.fsPath`),
  and it lists sessions with `sessionListOptions(){return{dir:this.cwd,includeWorktrees:!1,…}}` (`extension.js`).
- Opening a session id only resumes ids that list contains; otherwise the webview starts a fresh, empty conversation.
  So with the main checkout open, `editor.open(<bead session>)` opens a blank chat, not the bead's session.
- Even if it resumed, the tab runs tools in the workspace folder (not the worktree) and with its own permission handling,
  without the launcher's `--disallowedTools`/`--permission-prompt-tool` (`src/dispatch/permissions.ts`).

**Decision.** Won't do. Connect stays a terminal in the worktree. Alternatives considered and not adopted: adding the
worktree as a workspace folder (the list uses only the first folder); running dispatched sessions in the main checkout
(breaks worktree isolation); opening the worktree in a new VS Code window and letting the user pick the session from that
window's Claude list (plausible, but a different design, and the `/open` URI cannot be aimed at that window).

**Revisit if** Claude Code's session list includes worktree sessions (`includeWorktrees` true) or its open command takes a
cwd, or a user asks for the new-window variant.

## Permission asks and Input needed answers move into editor tabs too; no dispatched-session answer uses a quick pick or input box (2026-10-11, bw-wubr)

**Context.** After bw-kahf moved a session's questions into a form, two answer paths still used the quick-pick bar: a
permission ask from its Needs You entry (a pick list, then an input box for the `;`-separated session prefixes) and
*Input needed…* (an input box whose prompt cut the question at 600 characters).

**Chosen.**
- A permission ask uses the same tab as a question (`AskFormPanel.showPermission`, page `renderPermissionForm`): the whole
  command, one radio per choice, and one editable field per session prefix instead of one `;`-separated string. The
  notification's *Allow once* and *Deny* still answer directly; its *Allow for this session* opens the form with that
  choice checked, so a session grant is still never silent. The prefix rule moved to a pure `prefixError`, checked by the
  panel (refusal shown on the page) and again by the prompter before it grants.
- *Input needed…* and *Send back…* use a text-answer tab (`textAnswerPanel.ts`): the full text, a multi-line answer, a
  blank answer refused. Send back was not required by the bead; it shares the component and had the same input box.
- Remaining `showQuickPick`/`showInputBox` calls in `dispatchCommands.ts` and `extension.ts` are not answers to a session
  (palette bead/epic pickers, priority band, Set aside, the Dolt password).

**Revisit if** users want to answer from the notification without opening a tab (a session grant there would need its
prefixes shown somewhere first).

## The dispatch-needs-merge state is called "Ready to merge" everywhere (2026-10-11, bw-vcua)

Context: one state, two names. Needs You (`src/views/needsYouModel.ts`) and the graph (`src/views/dispatchGraphModel.ts`)
said "Ready to merge"; the Dispatch tree (`dispatchTreeModel.ts`), the panel tile (`dispatchPanelModel.ts` `STATE_LABEL`),
the Open diff and Merge… refusals, the empty Open diff picker and the stale-days setting description said "Awaiting merge",
as did conventions.md, architecture.md and dispatch-views.md.

Decided by the user: **Ready to merge**. It says what the human can do now, where "awaiting merge" only says the bead is
waiting. Every user-visible string and the living spec pages now use it, and `src/test/suite/views/readyToMerge.test.ts`
fails if "awaiting merge" reappears anywhere in `src/` (tests excepted) or `package.json`.

Not renamed: the internal state id `awaiting-merge` (`DispatchState`, not shown to users; renaming it is churn across the
model, views and tests), `docs/design/source/` (the frozen v2 design and rev-4 handoff), and earlier dated decision entries,
which are history.

**Revisit if** the state's meaning changes (e.g. merge stops needing a human), so that "ready" no longer describes it.
## A trailing merge-queue pass never re-reports a bead it already finished (2026-10-11, bw-hfhc)

**Context.** A demo capture (bw-hahj, screenshot `06-merged-and-closed.png`) showed the toast `demo-cli2: merged
to main in <sha>` immediately followed by `Merge queue: demo-cli2 failed: no longer queued`, although the bead
had in fact closed with "Merged to main in `<sha>` by the merge queue". `MergeQueue.process()` runs one pass at
a time; a second call while a pass is running queues one trailing pass over *that caller's* snapshot
([conventions.md#merge-queue-bw-rdcs6](../../design/conventions.md#merge-queue-bw-rdcs6)). That snapshot can be
stale for a bead the running pass is about to finish — read before the running pass's close and label removal
landed. `pass()`'s filter used only `status`/labels from the snapshot it was given, so the stale trailing
snapshot let the already-finished bead back into `queued`; `one()` then re-reads it fresh, correctly sees it
closed and unlabelled, and returns `{kind: 'error', message: 'no longer queued'}` — technically true, but shown
right after the success toast as if the merge had failed.

**Chosen.** `process()` now tracks every bead id given an outcome earlier in the *same* call (`done`, a
`Set<string>` threaded through each pass) and `pass()` excludes any id already in it, regardless of what the
snapshot says about that id. A bead is evaluated by at most one pass per `process()` call; a trailing pass only
ever adds beads that pass hasn't already resolved. Covered by `mergeQueue.test.ts`'s "a trailing pass queued
with a snapshot read before the first pass finished never re-reports an already-merged bead".

**Alternatives.** Re-read the bead inside `pass()`'s filter before queuing it (an extra `show()` per bead per
pass, and still racy against a close that lands between the filter and `one()`'s own re-read). Soften the
wording of the `'error'`/`'no longer queued'` outcome instead of suppressing it (it would still fire a second,
redundant toast for every such race, just a less alarming one).

Revisit if: a future caller needs `process()` to re-evaluate a bead already handled this call (none does today —
cleanup retries and crash recovery go through `merged_commit`, not a second queue pass).

## A repo with no `origin` remote skips the session-exit push too, no warning (2026-10-11, bw-hfhc)

**Context.** The same demo capture showed a warning toast `push of demo-eng7 failed: git push -u origin
bead/demo-eng7 failed` when a dispatched session ended in a repo with no `origin` remote (`beadWorkspaces.ts`'s
`push`, called from `sessionExit.ts`'s `finishSession` after every session exit,
[conventions.md](../../design/conventions.md)). The merge queue's own push already has this exact case covered:
`gitQueueGit.land` and `.removeBranch` ([mergeGit.ts](../../../src/dispatch/mergeGit.ts)) check `hasOrigin()` first
and skip the push (or the remote branch delete) entirely when there is none — "a repo with no `origin` skips the
push" ([bw-rdcs.6](#merge-queue-lands-work-from-a-temporary-worktree-and-moves-local-main-only-after-the-push-2026-10-07-bw-rdcs6)).
The session-exit push had no such check, so every session end in a remote-less repo (a local demo workspace,
for instance) warned about a push that could never have succeeded and was never the point.

**Chosen.** `gitBeadWorkspaces(...).push` now checks `hasOrigin()` (`git remote get-url origin`) the same way
`gitQueueGit` does, and returns without pushing when there is none — no warning, no attempt. `finishSession`
and its warning path are unchanged: a push that fails for any *other* reason (auth, network, a rejected
non-fast-forward) still warns, verify still always runs. `beadWorkspaces.test.ts`'s "push rejects when there is
no origin" became "push is a no-op when there is no origin".

**Alternatives.** Keep warning (treat the no-remote repo as misconfigured and tell the human every time) — rejected
as pure noise for a legitimate setup (a local-only demo or scratch workspace) and inconsistent with the merge
queue's own precedent for the identical condition. Suppress only this one message's text while still calling it a
warning — rejected, since the push attempt itself is pointless work, not just a wording problem.

Revisit if: a workspace legitimately wants to know its bead branches aren't being backed up anywhere (a different,
opt-in signal, not a per-session-exit warning).
## Batch merge queue built and tested, not wired in (2026-10-11, bw-bqxx)

The bead's own text called this "later... not needed while merges run one at a time" — still true of the live queue
(`mergeQueue.ts` processes `dispatch-merging` beads strictly one at a time) — so a first pass handed it back `blocked`,
quoting that precondition. The human's answer was "try again," so it was built: a standalone `MergeBatch`
(`src/dispatch/mergeBatch.ts`), not wired into `extension.ts` in place of `MergeQueue`. Nothing today drives several
beads into `dispatch-merging` at once, so flipping the live queue over has no observable effect yet and stays a
separate, later decision; this bead's job was to prove the mechanism against a scratch repo (AC3).

**Shape.** Each candidate first passes the cheap per-bead checks — handoff, acceptance, rebase onto main,
test-integrity — via `checkBead` with a new `skipRerun` option (`verify.ts`) that holds back just the expensive
build/test step. Survivors are squash-merged onto one chain in a single temporary worktree and the configured
commands run **once** against the chain's tip (AC1): on pass, the whole chain lands as one push, each bead keeping
its own squash commit as `merged_commit`. On failure, `resolve()` bisects: it retests shrinking sub-chains, a passing
sub-chain becomes the base for the next, and a subset with no bad bead in it always passes its first check — so one
bad bead among `n` costs about `2*log2(n)+1` checks (worse than one-per-bead for a very small batch, far fewer once
the batch is large) and ends up isolated while everyone else merges (AC2). A squash that conflicts with the batch
(not a test failure) excludes that bead immediately, the same way a rebase conflict already excludes a bead from the
live queue.

**Reused, not duplicated.** `dependencyDir` and `runCommand` (`verifyWorkspace.ts`) are now exported so the batch's
own staging checkout links `node_modules` and runs commands the same way the single-bead path does; the git side
(squash, push, move local main, cleanup) is real, not ported/mocked, matching `mergeGit.ts`'s own choice — only the
`backend` (bd) is faked in tests, consistent with `mergeQueue.test.ts`.

**Tests** (`mergeBatch.test.ts`, scratch repo + local bare origin, same harness as `mergeQueue.test.ts`): the batch
command runs once for three beads, not three times; an 8-bead batch with one bad bead isolates it in fewer than 8
checks while the other 7 land; a bead failing its cheap checks, and a bead whose squash conflicts with another bead
in the batch, are each excluded without blocking the rest; beads without `dispatch-merging` are left alone.

Revisit if: the live queue is actually asked to batch several beads per check (the original trigger this bead named)
— then `extension.ts` swaps `MergeQueue` for `MergeBatch`, or the two are merged into one class.
## The running+stalled card word is "Stalled", not the rev-4 mockup's "Silent" (2026-10-11, bw-vfgr)

**Context.** `cardLook` (`src/views/dispatchGraphModel.ts:333`) carried the word straight from the rev-4 handoff's
state table (`docs/design/source/dispatch-views-rev4/README.md:81`, "running, stalled → Silent 34m"). Everywhere else
the concept reached the model, the code or the UI — `DispatchItem.stalled`, `StallMonitor`, `stalledIds`, the
Needs-you `stalled` kind (bw-aujf) — it is called *stalled*, so the card was the one place a user could see a bead
described two different ways for the same state.

**Chosen.** The card word for `state === 'in-session' && stalled` is now `Stalled`, matching the rest of the
codebase. The rev-4 mockup bundle under `docs/design/source/` (its README and the `.dc.html` prototype) is left as
written: it is a frozen handoff snapshot from a past revision, kept for fidelity checks against what was actually
asked for, not a living spec — the convention already followed when terminology moved on before (e.g. bw-aujf,
bw-erm touched only the top-level `docs/design/*.md` pages). The living spec, `docs/design/dispatch-views.md`, never
named "Silent" to begin with, so it needed no change.

**Revisit if** the rev-4 mockup bundle is ever treated as a living reference rather than a historical snapshot, which
would argue for updating its wording too.

## Submitted: a new dispatch state for a manual bead's handoff (2026-10-11, bw-rdcs.19)

**Context.** A manual `/bead` bead (`dispatch-human`, `claude_session_id`, no `dispatch_sling` or `dispatch_session`)
had no code path to `dispatch-needs-merge`: `handBackToSystem` refused it as not-dispatched, and verify acted only
on `dispatch-running`, `dispatch-retrying` or `dispatch-verifying`
([conventions.md](../../design/conventions.md#verify)). Handing off is meant to always be an explicit last step; for a
manual session that step is the kit's `Submit` (bw-rdcs.20), which needs to leave the bead in a state the extension
can pick up and verify.

**Chosen.** A new label, `dispatch-submitted`: a held, system-owned state with no session slot — the Lifecycle
table's second exception to "set only by the dispatcher," beside `dispatch-human`. The extension starts verify on
it as soon as it sees the label (store watch and activation), with no grace period: the reconciler's new R5
`submitted-verify` rule applies unconditionally once no verify is already in flight for the bead, unlike R1/R4,
which wait out a grace period because they are deciding whether a *session* is really gone. `verifyFinishedSession`
accepts it as a from-label the same way it accepts `dispatch-running`/`dispatch-retrying`, add-before-remove into
`dispatch-verifying`. A bead with no `git_worktree_path`, or a handoff that is missing or not `done`, has no session
to retry, so it goes straight to `dispatch-failed` with the reason in `failure_reason` — it is never left
`dispatch-submitted`. A failed manual bead keeps no retry (it has no usable `dispatch_session`: a manual session's
own `claude_session_id` cannot be resumed in the worktree a retry would run in —
[bw-nekn](#connect-stays-a-terminal-a-claude-code-tab-cannot-resume-a-worktree-recorded-session-2026-10-11-bw-nekn)),
and its Needs You row, and the refusals of *Send back…* and *Input needed…*, now say to take over and run `/bead`
again instead of offering a resume that cannot work.

**Alternatives.** Reuse `dispatch-verifying` directly from `Submit` — rejected: it would claim a verify is already
running when none has started, so reconciler R4 (`resume-verify`) would wait out its grace period and then report
the no-op as a repair, instead of starting verify at once. Detect "manual bead, handoff present" structurally with
no new label — rejected: every reader (the reconciler, the model, every view, Take over, Set aside…) would have to
re-derive "ready to verify" from handoff metadata instead of one clear label, and it would not compose with the
"carries a `dispatch-*` label" checks those verbs already make.

Revisit if: a third "handed off, needs verify" source appears that cannot reuse this same label (for example, a
Gas City formula step with its own handoff shape).
## A manual claim is distinguished from a taken-over bead by its sling/session metadata, and loses two verbs (2026-10-11, bw-vsnu)

**Context.** `dispatch-human` is the one label for two different things (`docs/decisions/archive/process.md#manual-claims-carry-dispatch-human-the-merge-gate-keys-on-the-sling-record-2026-10-05-bw-zywh4`):
a bead `/bead` claimed directly, which the dispatcher never touched, and a bead the dispatcher slung and a human
then took over (`doTakeover`, `src/dispatch/launcher.ts`, swaps the label but keeps the sling/session metadata). Both
rendered as the same "Yours" tile with a person icon and the same menu. Seen 2026-10-10 on bw-uupd: the human agreed
to "claim it and run the capture now?" in chat, then found the resulting card in the Dispatch graph with no sign a
chat session held it, and a menu offering Hand back to system (always refuses on a manual claim: `actions.ts`'s
`handBackToSystem` requires `dispatch_sling`/`dispatch_session`, which a manual claim never has) and Take over (focuses
a dispatcher terminal that was never opened for it, so it is a silent no-op). Reported at least three times.

**Chosen.** `manualClaim` on `DispatchItem` (`src/dispatch/model/dispatch.ts`): true only for `yours` with neither
`dispatch_sling` nor `dispatch_session` metadata — the same test `handBackToSystem` already used to refuse. Its card,
row and tree description say "In chat" plus a short prefix of the owning `claude_session_id` instead of "Yours",
without hover; `sessionDead` (its `claude_session_id` matches nothing in the `liveSessions` set `attributeSessions`
already assembles from Claude Code's own session files) adds "· ended" and moves it into Needs you at once as a new
kind, `session-dead`, rather than waiting on `staleAfterDays` — a day threshold is the wrong tool for "the owning
process is gone right now". `VerbSpec.hideWhenManual` (`src/views/beadContext.ts`) drops Hand back to system and Take
over from a manual claim's menu everywhere it is offered (the webview context menu, via a new `beadManual` context
key; the Sessions tree, via a `session.yours-manual` contextValue instead of `session.yours`; both command-palette
quickpicks). Set aside… is the one verb left, and is how the claim is released — no new command was added for that,
since Set aside already applied to `yours` and already clears the label.

**Alternatives.** A separate dispatch state for a manual claim (rejected: every `HELD`/`HATCHED`/`needsYou` rule, the
Sessions tree's state order and the package.json `beadState` menus are keyed on `DispatchState`, and "handed to a
human" is still one state; only the menu and the display differ). An `unclaim` command that resets the bead to open
without deferring or closing it (rejected for scope: Set aside's `later`/`never` choice already covers "release it",
and the bead's own description did not ask for a third disposition).

Revisit if: a taken-over bead's own session liveness turns out to need the same instant, non-stale signal `sessionDead`
gives a manual claim (it currently relies on `staleAfterDays` alone, same as before this bead).

## A view detail may move to mouseover only when it is secondary to that view, and only when a non-hover channel already shows its category (2026-10-12, bw-reme.3)

**Context.** bw-reme.3 built `StateBar` (`webview/dispatch/stateBar.tsx`): a proportional bar whose segments are much
narrower than the standalone legend chips they replaced, so a segment's count and word do not always fit the space.
The bead's own description asked for a scoped "exception" naming this one component, to "tooltips do not count"
(`colour-never-the-only-signal`, [dispatch-views.md](../../design/dispatch-views.md) §5). Put to the user as a
needs-input question, the answer was: don't carve a named exception. "Hover is always technically available" is true
of every piece of text, so a growing list of named exceptions would eventually let any component hide anything. The
actual dividing line is whether hiding a given piece of text costs the viewer something they needed at a glance —
and that is a property of the view and the data point together, not of the component.

**Chosen.** "Colour is never the only signal" is unchanged: every state or category still needs a non-colour,
non-hover channel (word, icon, shape, pattern, position) for its identity. Within that, a component may move a
*secondary* piece of text to mouseover under space pressure, but only when both hold: (1) a non-hover channel other
than that text already lets the viewer tell the categories apart at a glance (so nothing becomes identifiable only
via hover), and (2) the hidden text is elaboration or exact magnitude the viewer seeks once they have already
noticed something via (1), not the only way to distinguish one data point from another. Whether a given piece of
text is primary (must stay visible) or secondary (may hide) is a per-view judgment the component's author makes and
records in that component's own spec's "Why" (`docs/design/*.md`), not a global list in the house rule — the same
data point can be primary in one view (a detail built to show it) and secondary in another (a dense overview where
only the category matters until the viewer looks closer).

In `StateBar`: icon, colour and segment position are the non-hover channel (test 1) and stay visible at every width;
the exact count and the word are the secondary detail (test 2) and move to mouseover only once the segment has no
room for them.

**Alternatives.** A scoped exception naming `StateBar` (bw-reme.3's original proposal) — rejected: it answers "is
this one hard-coded case allowed" instead of "how do we decide the next case," and would need a new entry every time
another component wanted the same latitude. A blanket allowance ("any text may move to hover under space pressure")
— rejected: it would quietly erode "tooltips do not count" everywhere, since almost any text can be called "detail"
by the component that wants to hide it.

Revisit if: a component's "secondary" text turns out to be something viewers reliably need at a glance (reported
confusion, repeated support questions) — fix that component (stop hiding the text, or redesign so it fits), not
this rule.
