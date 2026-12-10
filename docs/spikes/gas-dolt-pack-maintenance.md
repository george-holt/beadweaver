# Spike: would Gas City's dolt pack and dog pool help Beadweaver's store reliability? (bw-wmjz)

**Answer: skip.** Pointing Beadweaver's own store at Gas City's dolt pack as-is is not a zero-implementation
path, and the pack would have neither prevented nor repaired either known incident. Two of its ideas are worth
copying as small checks inside Beadweaver (see "Recommendation"). No decision-log entry comes from this spike.

Governed by the reframe in the bead's notes: Beadweaver's value is the UX and its control policies on top of a
backend, so the question is whether the pack can be adopted *unchanged*. It cannot, for the reasons under
"Cost of adopting it as-is".

**Method.** Read upstream source with `gh api` against `gastownhall/gascity` `main` on 2026-12-09: every file under
`examples/bd/dolt/` (`pack.toml`, `orders/*.toml`, `formulas/mol-dog-stale-db.toml`, `agents/dog/agent.toml`,
`commands/{health,health-check,sync,compact}`, `assets/scripts/{runtime,proxied_scope,mol-dog-doctor}.sh`).
Paths below are relative to `examples/bd/dolt/` in that repo. Nothing was installed or run; no `gc` city was
started, and this repo's `.beads` was only read. Line-level claims were read, not executed. Local tool versions:
`dolt 2.4.0`, `bd 1.3.1`.

## 1. What the pack does

The bead's premise "the dog pool maintains Dolt" is mostly wrong in one respect: **of the seven orders, six run
as plain shell inside the controller with no LLM and no agent.** Only `mol-dog-stale-db` is a formula routed to
the `dog` pool (`orders/mol-dog-stale-db.toml`: `formula = ...`, `pool = "dog"`; the other six use `exec =`). The
dog agent (`agents/dog/agent.toml`) is `min_active_sessions = 0`, `max_active_sessions = 2`, `idle_timeout = 2h`:
the Claude sessions seen in [gas-lifecycle.md:133](gas-lifecycle.md) are that one order's wisp.

| Order | Trigger | What it does | Detects / repairs |
|---|---|---|---|
| `dolt-health` | every 30 s | `gc dolt health --json \| gc dolt health-check`. Server running, reachable, latency, per-database commit counts, backup freshness, orphan DBs, compaction quarantine markers, zombie Dolt processes. | Detects only. Exits nonzero when `server.reachable` is false so the order records `order.failed`. "Without restarting it" (`orders/dolt-health.toml`). |
| `mol-dog-doctor` | every 5 min | Read-only: SQL probe, `PROCESSLIST` count against `max_connections` (warn at 80%), latency over 1 s, disk, orphan DBs, backup artifact age (warn at 12 h). | Detects; sends a deduplicated `[MEDIUM]` advisory, or a CRITICAL mail when the server is unreachable (`assets/scripts/mol-dog-doctor.sh`). |
| `dolt-remotes-patrol` | every 15 min | `gc dolt sync`: fetch, classify each database against its remote, push **only fast-forward** (`commands/sync/run.sh` usage text). A behind or diverged database is refused, never force-pushed. | Detects divergence; repairs nothing. |
| `mol-dog-backup` | every 6 h | `bd backup status/init/sync` per bead scope, then an optional rsync offsite. | Produces a restore point. |
| `mol-dog-compactor` | every 2 h | `gc dolt compact`: flatten history once a database has 2,000 new commits, verify row counts and table hashes, then `DOLT_GC('--full')`. | Repairs growth. **Skips any database that has a Dolt remote** (`commands/compact/help.md`, "Databases with a remote are never flattened"), running a bare GC instead. |
| `mol-dog-phantom-db` | hourly | Filesystem scan: directories with `.dolt/` but no `noms/manifest`, and retired replacements. | Detects; escalates, moves or deletes nothing. |
| `mol-dog-stale-db` | every 4 h (cron) | The only dog-pool order. Runs `gc dolt-cleanup --json --probe`, drops stale databases up to 20 (more: escalates), kills orphan `dolt sql-server` processes **only** under the test-config allowlist (`/tmp/Test*`, `os.TempDir()/Test*`, `~/.gotmp/Test*`). Never drops a database named by a registered rig. | Repairs one class: leaked test databases and test servers. |

Plus the lifecycle verbs (`gc dolt start|restart|recover|rollback|cleanup|logs|sql|status`) and a doctor check
that fails closed below Dolt 2.6.0 (`pack.toml` header).

**What triggers it.** The Gas City controller runs these on a clock (cooldown or cron). Nothing reacts to an
event such as a failed write or a changed config file.

**What it cannot see.** Every script resolves `GC_DOLT_PORT` for *the city's* server and reads rig databases from
the city's and each rig's `.beads/metadata.json` (`commands/health/run.sh`, `metadata_files`). It watches one
server and the databases that server's city knows about.

## 2. Would it have caught or prevented the two incidents?

### Incident A: the 2026-10-06 topology split (bw-akka, bw-qtch). **No.**

A global `~/.beads/config.yaml` flag (`dolt.shared-server: true`) redirected every repo's `bd` to the shared
server while the repo's own `.beads/metadata.json` still said `embedded`. The shared copy was seeded stale, so
writes landed in two stores, each individually healthy
([bw-akka](../decisions/archive/process.md#placement-rule-which-namespace-owns-which-protection-2026-10-07-bw-akka)).

- Each store passed every check the pack runs: reachable, low latency, no orphan or phantom database, backup
  fresh. The fault was **which store `bd` resolved to versus which one the repo declared**, a fact the pack never
  compares. It has no notion of a repo's declared topology.
- The one pack-adjacent mechanism that looks at identity is Gas City core, not the pack: `gc` reads the serving
  `@@datadir` of its managed server (`cmd/gc/dolt_identity.go`) and has a project-id guard. Those protect a city's
  own server from being confused with another. They do not apply to a bd-owned store outside the city, and this
  spike did not exercise them.
- Where the pack is not neutral: `mol-dog-stale-db` drops databases the registered rigs do not name. A Beadweaver
  database on a server that Gas City manages, but is not a registered rig, is the shape that cleanup treats as a
  candidate. That is a hazard of adoption, not a benefit. (Read from the formula's safety text; not run.)
- What actually closed the gap is already built: the preflight comparing bd's effective store with the declared
  one (bw-chny) and the topology guard (bw-qtch). Both are prevention at the point of change, which a 30 s to 6 h
  poll cannot be.

### Incident B: the 2026-10-13 non-fast-forward automatic push. **No to preventing; partial to detecting.**

The kit's Stop hook `bd-dolt-autopush.js` pushes the store to `refs/dolt/data` on the git remote
([bead-store-recovery.md](../runbooks/bead-store-recovery.md)). The repo does not record the root cause of the
2026-10-13 failure, so this answer holds for any cause that makes origin's copy not an ancestor of the local one.
Known causes in this repo: another writer pushed, or the local history was rewritten
([bw-pqvw](../investigations/bw-pqvw-compact-push-roundtrip.md): after `bd compact`, a plain push is rejected as
non-fast-forward).

- **Prevent: no.** The pack's sync is fast-forward-only by design, so for a diverged database it does exactly what
  the hook did: refuse. It does not reconcile. The refusal is the correct behaviour and it is the same outcome.
- **Detect: partial.** Sync would classify the database `behind` or `diverged` every 15 minutes and report it,
  where the hook reports at the next session start. But Beadweaver already detects it: the hook records the
  failure and session start warns, and [store-backup.md](../design/store-backup.md) pauses the backup on a rejected
  push with a status bar item and the choices to resolve it. The pack adds a faster clock, not a new signal.
- **A mismatch in remotes.** By default sync pushes only to a `file://` remote and **skips** a database whose
  candidates are not `file://`, "regardless of how many remotes are configured, including exactly one"
  (`commands/sync/run.sh`, "Remote resolution"). Beadweaver's remote is a git URL, so the order would do nothing for
  the store until `GC_DOLT_REMOTE_<DB>` is set per database.
- **It pulls the opposite way on compaction.** The compactor refuses to flatten any database with a remote, because
  a flatten would have to be force-pushed. Beadweaver's own [store-compaction.md](../design/store-compaction.md)
  flattens and force-pushes from the extension host after a threshold, because bw-vctn measured 1,561 MB at 69k
  commits. Under the pack's policy that store would only ever get a bare GC, and the growth that caused the fsck
  timeouts would stay.

## 3. Cost of adopting it as-is

There is no zero-implementation path. Each item is something Beadweaver would have to build, hand over or accept:

1. **A Gas City city must be running.** The orders belong to a city's controller; Beadweaver's Lite engine has none.
   That is the whole of the Gas City backend (bw-hs8), a larger decision than store maintenance, and this spike
   would be its first and only consumer.
2. **WSL.** The scripts are POSIX shell (`stat -c`, `find -print0`, `run_bounded`) and run in WSL 2. The store is a
   Windows `dolt.exe`. [gas-dolt-topology.md](gas-dolt-topology.md) proved `gc` can drive a Windows-hosted server
   from WSL over mirrored networking (bw-hs8.2), but then the pack's process checks (zombie detection, `managed_runtime_server_pid`)
   look at Linux processes and would not see the Windows server's PID or data directory (inferred from the scripts, not run).
3. **No lifecycle, which is what the bead wanted.** Server lifecycle (start, restart, recover) works only for a
   server `gc` manages. For an external endpoint, and for the default bd-owned `proxied-server` mode, every lifecycle
   verb is a typed no-op (`assets/scripts/proxied_scope.sh`: "Every managed-Dolt verb in this pack is a typed no-op
   there"). To make `gc` manage Beadweaver's store, `gc` would have to own the server Beadweaver's cockpit, dispatcher and
   `bd` start today. That moves the store's lifecycle into the orchestrator, which is the placement bw-akka
   decided against for protections that must cover sessions the orchestrator did not launch.
4. **Dolt 2.6.0.** The pack's doctor check fails closed below it. This machine has `dolt 2.4.0`; the bd-bundled
   engine is separate. A required Dolt upgrade across every user's machine is a product-level change.
5. **A second writer to the store.** Compaction and backup (`bd backup`, local to the same disk, which
   [the recovery runbook](../runbooks/bead-store-recovery.md) already rejected as a restore point) write through
   or beside the live store while dispatched sessions write to it. That is the concurrency surface the incidents
   came from, widened.
6. **Surfacing it.** Pack findings arrive as mail and `order.failed` events. Showing them in the cockpit needs a
   reader for that event stream, which is new Beadweaver code, the thing the reframe asked to avoid.

## 4. What Beadweaver already has, and the gaps

| Pack check | Beadweaver equivalent | Gap |
|---|---|---|
| Server reachable and latency (30 s) | `ensureReady` starts a down server ([product.md](../decisions/archive/product.md#shared-server-lifecycle-ensureready-starts-a-down-server-nothing-stops-it-on-editor-close-2026-10-06-bw-gmdc)); the delivery metrics record `bd_write` latency | No periodic probe while idle; nothing stops the server on editor close (a recorded, accepted decision) |
| Backup age (12 h) | Backup status bar item, push failure warning at session start, "over 24 hours old" ([runbook](../runbooks/bead-store-recovery.md)) | None material |
| Divergence from remote | Backup pause on rejected push ([store-backup.md](../design/store-backup.md)) | None |
| History growth | Threshold compaction ([store-compaction.md](../design/store-compaction.md)) | None; pack's policy is the opposite |
| Zombie and orphan Dolt processes | Test-harness reaping ([testing.md](../testing.md), bw-qsgz, bw-fdkp) | Covers only test servers, as does the pack's |
| Phantom database (`.dolt/` with no manifest) | Missing-database detection under epic bw-pbpt | Open: this is the pack's one idea with no Beadweaver counterpart yet |
| Connection saturation (`PROCESSLIST` against `max_connections`) | none | Not seen as an incident here |

## Recommendation

**Skip adopting the pack; adapt nothing wholesale.** Reasons, in order of weight: it would have changed neither
known incident's outcome (section 2); it needs a city, WSL and Dolt 2.6.0 that Lite does not have (section 3); and
two of its policies (never flatten a store with a remote; push only to `file://`) contradict decisions Beadweaver
has already measured its way to (section 2, incident B).

Two small pieces are worth taking as ideas, each smaller than a bead of its own until someone asks:

1. **Phantom-database check** (a database directory with `.dolt/` and no `noms/manifest`) as one of the detections
   epic bw-pbpt already plans for "a missing or broken Dolt database". The pack's scan is a pure filesystem read, so
   it ports as a few lines of Node with no orchestrator.
2. **Dedup of repeated advisories by signature** (`advisory_state.sh`): one rolling alert for a persistent
   condition rather than one per tick. Worth reusing in the status bar and warning logic if a periodic store probe is
   ever added.

**What would reopen this.** Beadweaver adopts Gas City as a dispatch backend (bw-hs8) *and* wants its store managed
by that city: then the lifecycle and `gc dolt health` are free to evaluate, and the questions here (remote policy,
compaction, bd-owned versus gc-managed) become real choices rather than conflicts.

## Not established

- Whether `mol-dog-stale-db`'s cleanup would actually drop a non-rig Beadweaver database on a gc-managed server:
  read from the formula's safety text, not run.
- The root cause of the 2026-10-13 push failure; the repo does not record it.
- Behaviour of any of this on a real `gc` city against a Windows-hosted Dolt: no city was started in this spike.
- Gas City core's own identity guards (`cmd/gc/dolt_identity.go`, `dolt_project_id.go`) were not read past their
  top-level comments.
