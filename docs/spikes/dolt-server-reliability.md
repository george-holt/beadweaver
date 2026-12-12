# Spike: Dolt as a local service for the bd read path (bw-eyrh)

**Question.** Can Dolt run as a local service reliably enough, on native Windows first, to be
the read path for Beadweaver — or should embedded `bd` plus `bd export` snapshots stay it?

**Answer.** No case for server mode in Lite v0. Keep embedded `bd`, and serve the views' reads
from the JSONL snapshot `bd` can keep fresh itself (`export.auto`). Server mode is *reliable*
(see below) but costs a separate binary, a persistent per-project process and a version-skew
hazard, for a speed-up the snapshot already delivers. Decision entry:
[product.md](../decisions/archive/product.md#read-path-embedded-bd-plus-export-snapshot-not-a-dolt-server-2026-10-05-bw-eyrh).

**Update (bw-gwze, 2026-10-05).** The follow-up spike [dolt-storage-modes.md](dolt-storage-modes.md)
covers multi-repo, shared-server, remote-server, prefix-collision and worktree behaviour. The
snapshot read path below stands; the "no case for server mode" scope is narrowed: servers are
supported modes.

**Update (bw-jwcu, 2026-10-13).** The follow-up spike [gas-dolt-topology.md](gas-dolt-topology.md)
covers Gas Town and Gas City's own Dolt topologies (server per town/city, routing, prefixes) —
out of scope for this page and bw-gwze's, which only cover Beadweaver's own storage modes.

**Update (bw-wmjz, 2026-12-09).** [gas-dolt-pack-maintenance.md](gas-dolt-pack-maintenance.md) assesses Gas
City's dolt pack and dog pool as a maintenance layer for Beadweaver's own store: skip.

## Method and environment

Windows 11 Pro 10.0.26200, 64 GB RAM, `bd 1.2.2`, `dolt 1.83.1` (the installed binary; 2.4.1 was
the newest release and was used for the version-skew tests). All experiments ran in scratch
projects under `C:\bwspike\` (outside any git repo and outside `%USERPROFILE%`) or on a *copy*
of bw-demo's `.beads`. Nothing touched this repo's `.beads` or bw-demo itself.

Scratch projects: `emb` (embedded) and `srv` (server, per-project), each seeded with 500
beads (~1.4 KB each, labels, metadata) by `bd import`, so ~503–650 rows. Timings are wall time
of a spawned process (Node `spawnSync`, 20 runs, p50/p95) — the same cost the adapter pays.
Single machine, single run of each experiment: treat differences under ~20% as noise.

## (b) Read latency — same data, 500 beads

| Read path | Output | p50 | p95 |
|---|---|---|---|
| `bd list --json --all -n 0`, **embedded** | 691 KB | 425 ms | 466 ms |
| `bd list --json -n 50`, embedded | 68 KB | 420 ms | 452 ms |
| `bd ready --json`, embedded | 133 KB | 364 ms | 440 ms |
| `bd show <id> --json`, embedded | 1 KB | 417 ms | 564 ms |
| `bd list --json --all -n 0`, **server** (per-call `bd`) | 690 KB | 264 ms | 290 ms |
| `bd list --json -n 50`, server | 68 KB | 242 ms | 269 ms |
| `bd show <id> --json`, server | 1 KB | 191 ms | 264 ms |
| **Pooled SQL** to the server, `select * from issues` (500 rows) | — | **2.6 ms** | 5.8 ms |
| Pooled SQL, open+in-progress only (251 rows) | — | 1.5 ms | 2.3 ms |
| **Snapshot file**: read + `JSON.parse` of 503 rows (629 KB) | — | **1.4 ms** | 1.9 ms |
| `bd export -o snap.jsonl`, embedded (cost to *produce* a snapshot) | — | 479 ms | 499 ms |

Read as: per-call latency is ~400 ms in embedded mode regardless of result size (a process
start plus a Dolt open dominates), ~250 ms through a server, and ~2 ms for a pooled SQL
connection or a snapshot file. A first SQL connection costs ~165 ms (the connect, once).
The SQL numbers are the bare `issues` table; labels, dependencies and comments are separate
tables, so a full view model costs several queries — still single-digit ms, not measured here.

**Snapshot contents.** `bd export` rows carry `dependencies` (with `blocks` / `parent-child`
types), `dependency_count`, `dependent_count`, `comment_count`, `metadata`, status, priority
(checked on the bw-demo copy's export). Not in it: comment bodies, and the computed `ready`
set (derive from `blocks` edges).

**Snapshot freshness.** `bd config set export.auto true` made `bd` rewrite `.beads/issues.jsonl`
after a write (observed: the file appeared at 654,980 bytes after one `bd create`; the single
`bd create` took 940 ms, against ~660 ms per create earlier on a 3-bead project — different data, so
only indicative that the export is paid by the writer). Only
writes made through `bd` refresh it; a write by another path (direct SQL, a `dolt pull`) does
not. `stat` on the file is 0.05 ms, so a freshness check is free.

## (c) Server cost

| Measure | Observed |
|---|---|
| Fresh idle memory (working set) | 87–94 MB |
| After a 500-bead bulk import | 337 MB (stayed 337 MB over a 30 s idle window) |
| Two per-project servers side by side (one after the write stress, one freshly initialised and empty) | 107 MB and 153 MB |
| Idle CPU | 0.17 s of CPU over 30 s (~0.6% of one core) |
| Cold start, `bd dolt start` | 1.2 s |
| Cold start, implicit (`bd list` against a stopped server) | 1.34 s |
| `bd dolt stop` | 1.5 s |
| Processes | one `dolt.exe` per server-mode project; **shared-server** mode: one process for all projects (205 MB with two empty DBs) |

Memory is per *project*, not per workspace folder: ten open projects is ten ~100–350 MB
processes. The server is detached — it outlived every tool-call shell in this session, so it
does **not** stop when the process that started it exits. Nothing in `bd` stops it on editor
close; an extension would have to own that, and `bd dolt killall` exists for orphans.

Embedded mode needs no `dolt` binary at all: `bd count` and `bd create` succeeded with Dolt
removed from `PATH`, and no `dolt.exe` ran for the embedded project.

## (a) Setup and recovery — what was tried

Everything in this table was reproduced here unless marked **UNVERIFIED**.

| # | Scenario | Result |
|---|---|---|
| 1 | `dolt` missing from `PATH`, server project, server stopped | Clean failure in ~1 s: `Dolt server unreachable ... auto-start failed: dolt is not installed (not found in PATH)` with the install URL. Same message from `bd dolt start`. |
| 2 | `kill -9` the server (`taskkill /F`), then any `bd` call | Next call auto-restarted it (1.37 s) and returned data. `bd dolt status` between the two said "not running". |
| 3 | Stale `dolt-server.pid` naming a *live unrelated process* (`ping`) with a bogus port | `bd` did not trust or kill the pid; started a fresh server (1.36 s); the `ping` process was untouched. |
| 4 | Kill the server 2.5 s into 4 concurrent writers × 15 creates | All 60 `bd create` calls exited 0 (worst took 5.1 s while the server restarted). Row count 580 → 640, exactly the 60 acknowledged; `bd doctor`: 77 passed, 0 errors. Limit: this shows no *acknowledged* write lost; it cannot prove the kill landed mid-commit. |
| 5 | Port pinned (`bd dolt set port`) to one held by another project's server | `bd dolt start` refused clearly (`port ... is in use by another project's dolt server (PID ...)`). `bd list` then tried the *other* server and failed `database "srv2" not found` — safe only because the database names differed; `bd` itself warns the pin "can cause cross-project data leakage". Removing the pin recovered. |
| 6 | Per-project default ports | Ephemeral and **different on every start** (56881 → 52061 → 52076 …), recorded in `.beads/dolt-server.port`. The bead's "127.0.0.1:3307" is not what per-project mode does; shared-server mode used **3308**. Any direct-SQL client must re-read the port file on every connect. |
| 7 | Two concurrent writers per project | Embedded: 4×10 creates 40/40 ok, wall 15.5 s, worst 3.0 s; 8×5 → 40/40, wall 19.1 s, worst **10.4 s** (lock queueing). Server: 4×10 → 40/40, wall 3.7 s, worst 0.46 s; 8×5 → 40/40, wall 4.0 s, worst 1.9 s. No failures in either mode. |
| 8 | Dolt **2.4.1** server on data created by dolt 1.83.1, then back to 1.83.1 | Read + write fine both ways (count 640 → 641 → 641). No skew failure in this direction. |
| 9 | **Backup from the embedded engine restored into a server-mode project run by dolt 1.83.1** | **Failed**: `failed to open database: schema skew check: reading schema_migrations version: Error 1105 ... table has unknown fields`, persistently, also for `bd migrate schema`. The same data directory under dolt 2.4.1 opened fine. So data written by bd's embedded engine can be unreadable by an older stand-alone `dolt` binary. |
| 10 | Same restore under 2.4.1 | Then refused with `PROJECT IDENTITY MISMATCH` (the backup carries the source project's id) until `project_id` in `metadata.json` was aligned; after that 9/9 issues, **0 field differences** vs the source export. |
| 11 | Server log noise | Every `bd` call opens a fresh connection; the server log fills with `Cannot send HandshakeV10 packet ... connection aborted` errors (the readiness probe). 75 KB at the point it was read, from the restarts and calls since the last start; harmless but the log has no rotation seen here. |
| 12 | `bd init` in a new directory | Runs `git init` (and writes agent files) — and, with `~/.beads` present, a project created *under* `%USERPROFILE%` is refused ("already initialized") because `bd` walks up and finds the user-level workspace. Scratch projects must live outside the home directory. |
| 13 | Machine sleep/resume, VS Code window close, laptop lid | **UNVERIFIED** — not exercised (no way to sleep the host from here; and no extension host ran the server). The only related observation is that the server survives its starting shell. |
| 14 | Fresh-machine install of `dolt` (winget/MSI), wrong *old* `dolt` | **UNVERIFIED** — `dolt` was already installed (1.83.1, which warns "old version"). Only the missing-binary case (row 1) and one old binary (row 9) were seen. |

## (e) Migration, embedded ↔ server (on a copy of bw-demo's `.beads`)

There is no mode-switch command. Three approaches were tried:

- **Flip `dolt_mode` in `metadata.json`** (embedded → server): `bd` reports `database "demo"
  not found on Dolt server` — it neither migrates nor loses data; flipping back restored the
  9 issues. Safe, but not a migration.
- **`bd export` → `bd init --server` → `bd import`:** 9/9 issues, 0 field differences
  (including dependencies). Works with any dolt version. Loses Dolt commit history.
- **`bd backup sync` → `bd init --server` → `bd backup restore --force`:** keeps history but
  hits rows 9 and 10 above (needs dolt ≥ the embedded engine's version; project-id fix-up).
  `--force` is destructive to the target database.

None of this was run against a *live* project: the copy had no other writer. Treat live
migration as unsafe until a write-quiescence step exists.

## (d) Recommendation

**Adopt export snapshots for reads; keep embedded `bd` for writes and for anything the
snapshot lacks; do not adopt server mode for Lite v0.**

What decides it:

1. The speed-up is real but the snapshot gets it without the lifecycle: 1.4 ms file read vs
   2.6 ms SQL, against 420 ms per spawned embedded call. Embedded + snapshot is as fast as
   server + SQL for the views' purposes.
2. Server mode adds a separate binary the user must install (embedded needs none, row 1 and
   cost table), a persistent 90–340 MB process per project that nothing stops (cost table), and
   a version-skew failure that is unrecoverable by the user in the failing direction (row 9).
3. Server mode's recovery is good (rows 1–4: auto-restart, stale-pid safe, no acknowledged
   write lost), so this is not a reliability rejection — it is a cost/benefit one. Where
   server mode wins on its own is concurrent writers (row 7: 4× the throughput, no 10 s
   queueing); that is a dispatcher-write concern, not the read path, and is a reason to
   revisit when concurrent dispatch actually shows write stalls.
4. Gas Town needs server mode regardless of this decision; the adapter should not assume
   embedded forever. A snapshot-reading adapter keeps working under server mode.

Re-open if: measured write queueing in dispatched runs; or a view needs sub-second freshness
for writes made outside `bd`; or the snapshot proves too large (the 500-bead file is 629 KB).

Follow-up beads filed from this spike are listed in the decision entry.
