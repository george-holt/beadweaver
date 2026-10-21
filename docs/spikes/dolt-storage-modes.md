# Spike: Dolt storage modes for Phase 0 — embedded, local service, remote service (bw-gwze)

Sibling to [dolt-server-reliability.md](dolt-server-reliability.md) (bw-eyrh), which measured one
project on native Windows. This page covers what that spike did not: several repos, a shared
server, a remote server, prefix collisions, worktrees, and what the adapter must expose.

**Answer in one paragraph.** The bw-eyrh *read-path* choice (read bd's exported JSONL snapshot,
writes through spawned `bd`) **stands**, because `export.auto` writes the snapshot identically in
all four setups tested (embedded, per-repo server, shared server, remote server) and worktrees
share one. Three amendments are needed: the snapshot is throttled to one refresh per 60 s unless
`export.interval` is lowered; it cannot see writes made by *another* client, so a remote (or
otherwise multi-client) database needs a spawned-`bd` reconcile; and "not a Dolt server" no longer
describes the product scope — Phase 0 must *support* local and remote services, not only recommend
against them. Local-service and remote modes each bring a hazard the extension must handle
(shared-server has no auto-start and a fixed port 3308; a prefix collision locks the *original*
project out; the password env var applies to every spawn). Decision entry:
[product.md](../decisions/archive/product.md#storage-modes-the-snapshot-read-path-stands-the-not-a-server-scope-is-narrowed-2026-10-05-bw-gwze).

## Method and environment

Windows 11 Pro 10.0.26200, `bd 1.2.2` (`C:\nvm\nodejs\node_modules\@beads\bd\bin\bd.exe`), `dolt
1.83.1` (the version-sensitive checks were re-run on bd 1.3.1:
[Re-measured on bd 1.3.1](#re-measured-on-bd-131-bw-qntb)). Every experiment ran in scratch projects under `C:\bwspike\`, with `USERPROFILE`/`HOME`
pointed at `C:\bwspike\home` so bd's user-level `~/.beads/shared-server` was an isolated copy; this
repo's `.beads` and the real `~/.beads` were not touched. Timings are wall time of one spawned
`bd` (bash `date +%s%N`), n=12–15 per cell, same machine, with other `dolt.exe` servers running, so
**differences under ~20% are noise** — in particular the embedded numbers here (577–632 ms) are
higher than bw-eyrh's 425 ms for the same operation on a quieter machine.

**The "remote" service is simulated**: a second `dolt sql-server` on `127.0.0.1:3407` with a
password user and its own data dir, addressed by host/port. Loopback has no network latency, no
firewall, no real certificate authority and no real drops; those are listed under *Unverified*.

Seeded projects: 5 per mode × 200 beads (the bw-eyrh seed, ~1.4 KB each) for the multi-repo runs;
10–17-row projects elsewhere.

## Q1. Local service topologies

How each is created (verified by `bd init` output and `.beads/metadata.json`):

| Topology | Create | `dolt_mode` | Process / port |
|---|---|---|---|
| Embedded | `bd init` | `embedded` | none; engine in the `bd` process, data in `.beads/embeddeddolt` |
| One server per repo | `bd init --server` (no host/port flags) | `server` | one `dolt.exe` per repo, **ephemeral port, new on every start** (60087, 58625; after restart 62391), data in `.beads/dolt` |
| Shared server | `bd init --shared-server` | `server` + `dolt.shared-server: true` in `.beads/config.yaml` | **one** `dolt.exe` for all repos, fixed port **3308**, data in `<home>/.beads/shared-server/dolt`, one database per project (`aa`, `bb`, `beads_global`) |

Note `bd init --server` with no host/port flags started a managed per-repo server on an
ephemeral port, not on the 3307 that `bd init --help` lists as the `--server-port` default.

**Discovery.** `bd dolt show --json` returns `{host, port, database, embedded, shared_server,
user, connection_ok, data_dir}` (shown in all modes; `data_dir` for embedded). `.beads/dolt-server.port`
holds the port in both server modes (`60087`; `3308`). `.beads/metadata.json` holds `dolt_mode`,
`dolt_database`, `project_id`, and `dolt_server_host/port/user` when set. **Bead worktrees have
`metadata.json` and `config.yaml` (tracked) but no `dolt-server.port` and no data dir** (listing of
`w_srv_wt1/.beads`: `.gitignore README.md config.yaml interactions.jsonl metadata.json`), yet
`bd dolt show --json` there returns the main checkout's port — so the file is only reliable in the
main checkout; ask `bd dolt show --json` (≈330 ms) or resolve the git common dir first.

**Read latency, `bd list --json --all -n 0`, 200 beads per repo:**

| Mode | 1 repo sequential, p50 (max) | 5 repos in parallel, p50 / p95 / max (60 calls) |
|---|---|---|
| Embedded | 577 (703) ms | 736 / 776 / 809 ms |
| Per-repo server | 383 (448) ms | 500 / 643 / 725 ms |
| Shared server | 373 (430) ms | 510 / 828 / 883 ms |

Server modes are ~35% faster per call than embedded; five repos at once cost each mode
~+150 ms. Shared has the worst tail (p95 828 vs 643) but the same median as per-repo. Neither
approaches the 1.4 ms snapshot read.

**Memory, native Windows, after importing 5 × 200 beads:** five per-repo servers 213–221 MB each
(≈1.08 GB together); one shared server 519–550 MB.

**Start/stop ownership — the two server modes differ.**

| Event | Per-repo server | Shared server |
|---|---|---|
| `taskkill /F` the server, then a plain `bd` read | read succeeded, **1867 ms**, new ephemeral port 62391 | read **failed in 305 ms**: `Dolt server unreachable at 127.0.0.1:3308 … Try: bd dolt start`; 0 rows |
| `bd dolt stop`, then a plain read | read succeeded, **1743 ms** (auto-restart) | failed in 352 ms, same message; stayed failed on a second read |
| Explicit `bd dolt start` | — | `Dolt server started (PID 83172, port 3308)`; reads returned 200 rows |
| `BEADS_DOLT_AUTO_START=0` while down | — | failed in 288 ms with "auto-start is disabled" |

So **bd auto-starts a per-repo server but did not auto-start the shared one** in three attempts
(l3, l5 A/B/C); whoever opens a shared-server project must run `bd dolt start` first. `bd dolt
stop` from one project stopped the one server for every shared project (its output: "Flushed working
set for 5 database(s) before server stop"; `bd dolt status` from another shared project then said "not running"). Servers are detached: the ones started in earlier tool
calls outlived their shells (they were still running at the start of each later call), same as
bw-eyrh. What stops them on editor close is **UNVERIFIED** here (no extension host ran them).

**Hazard — the fixed port is a singleton.** With `BEADS_SHARED_SERVER_DIR=C:\bwspike\sd_dir` a new
project started a second shared server serving *that* directory on 3308. Projects of the first
directory then failed `database "hd" not found on Dolt server at 127.0.0.1:3308 … The server is
serving a different data directory`, while `bd dolt status` in the same projects said
`Dolt server: not running`. So `bd dolt status` is not proof of what is listening on 3308; the
extension must not vary `BEADS_SHARED_SERVER_DIR` per workspace without a distinct port.

"Across VS Code windows" was **not** exercised literally; separate processes were: 5 parallel
`bd` loops, plus 9 concurrent creates from three checkouts (Q4), all succeeded.

## Q2. Remote service

**Connection (verified).**
`BEADS_DOLT_PASSWORD=… bd init --server --external --server-host 127.0.0.1 --server-port 3407
--server-user bwuser --prefix rr` created `rr` on the external server; no local server started
(dolt process count unchanged). `.beads/metadata.json` then holds `dolt_mode: server,
dolt_server_host, dolt_server_port, dolt_server_user, dolt_database` — **no password**; a search
of `.beads` for the password string found nothing. `bd` warned on later runs:
`dolt_server_port in metadata.json is deprecated (can cause cross-project data leakage)`.
Environment variables present in `bd.exe` (searched with `grep -a -o`): `BEADS_DOLT_SERVER_HOST`,
`_PORT`, `_USER`, `_DATABASE`, `_MODE`, `_SOCKET`, `_TLS`, `BEADS_DOLT_PASSWORD`,
`BEADS_DOLT_AUTO_START`, `BEADS_DOLT_SHARED_SERVER`, `BEADS_SHARED_SERVER_DIR`.
The `proxied-server-external-*` flags in `bd init --help` are **[EXPERIMENTAL]** and were not used.

**Auth.**

| Case | Result |
|---|---|
| Wrong password at init | `Error 1045 (28000): Access denied for user 'bwuser'`, init failed |
| Right password | works; `bd dolt show --json` → `connection_ok: true, user: bwuser` |
| No password / wrong password on a later read | same `Access denied`; no fallback |
| **`BEADS_DOLT_PASSWORD` exported globally** | every project's `bd` sends it, including the local no-password servers, which then rejected it (my rerun of the snapshot test returned 0 rows until I scoped it) — **the password must go only into the spawn environment of the workspace that needs it** |

**Secrets.** Nothing in `.beads/` carries the password, so the extension keeps it in VS Code
`SecretStorage` and injects `BEADS_DOLT_PASSWORD` into that workspace's spawn env only. Host and
user *are* written to `metadata.json`, which is tracked in git (`git ls-files .beads` lists it): a
remote host name will be committed unless the user keeps those fields out; `BEADS_DOLT_SERVER_HOST`
env is the alternative (not tested as a replacement for the persisted fields).

**TLS.** Server started with `require_secure_transport: true` and a self-signed cert (openssl, SAN
localhost/127.0.0.1):

| Client | Result |
|---|---|
| no TLS setting | `server does not allow insecure connections, client must use SSL/TLS` |
| `BEADS_DOLT_SERVER_TLS=true` | `tls: failed to verify certificate: x509: certificate signed by unknown authority` |
| `…TLS=true` + `SSL_CERT_FILE=<the cert>` | same x509 error — **`SSL_CERT_FILE` is not honoured on Windows** |

So TLS needs a certificate that chains to the Windows trust store. A **trusted** cert was not
tested (importing a root would change this machine's trust base) — **UNVERIFIED**; no skip-verify
option was found. Also: `bd dolt show --json` printed `connection_ok: true` at a moment a plain
read failed with the x509 error, so **`bd dolt show` is not a health check for reads**; probe with
a real read.

**Latency per spawned `bd` call (loopback only):** remote `list` p50 374 ms, `show` 367 ms, in the
same run as per-repo server 330 ms, shared 308 ms, embedded 632 ms (n=15). A spawned call to a
remote server costs about what a local server does *on loopback*; a real network adds its round
trips (several per `bd` call, not measured). Pooled SQL over the network was **not** measured;
bw-eyrh's 2.6 ms is loopback and needs a SQL driver the extension does not have.

**Network-drop behaviour (verified for two drops):**

| Drop | Time to fail | Message | Side effects |
|---|---|---|---|
| Server killed (connection refused) | 330 ms read, 401 ms write | `Dolt server unreachable at 127.0.0.1:3407 … connectex: … actively refused` | no local server started (dolt procs 3 → 3); port file unchanged |
| Blackholed host `10.255.255.1` | 828 ms | `dial tcp 10.255.255.1:3407: i/o timeout` | none |

Fast, typed failures; a write while down fails and is not queued. A client-side circuit breaker
logged `127.0.0.1:3407/rr: closed → open (tripped after 5 failures in 19.598s)` and later `open →
closed (active probe succeeded)` — so repeated polling of a down server is damped by bd itself.
A mid-flight drop (connection lost during a write) and an idle-connection timeout through a NAT
were **not** tested.

## Q3. Prefix collisions

Two shared-server projects, both `--prefix aa`: `g1` (initialised first, 1 bead `aa-test1`) and
`g3`.

| Step | Observed |
|---|---|
| `bd init --shared-server --prefix aa` in `g3` | exit 0, no warning that database `aa` exists; its `metadata.json` got a *new* `project_id` (`ea20e7b9…` vs `g1`'s `a422a0fd…`) |
| `bd list` in `g3` | returned `g1`'s bead `aa-test1` — `g3` **adopted `g1`'s data** |
| `bd create` in `g3` | worked (`aa-3v0`, `aa-grb`) |
| `bd list` / `bd create` in `g1` afterwards | **`PROJECT IDENTITY MISMATCH — refusing to connect`**: local project ID `a422a0fd…`, database project ID `ea20e7b9…` |

**Changed in bd 1.3.1** (see [Re-measured on bd 1.3.1](#re-measured-on-bd-131-bw-qntb)): the second
`init` no longer re-stamps the database, so the *second* project is the one refused and the first
keeps working. The rest of this section is the 1.2.2 record.

So in 1.2.2 the outcome is not silent interleaved corruption: the *second* project silently
re-stamps the database and the **first project is locked out** (refused, not corrupted), while the
second reads and writes the first's data. Nothing at `init` time warns. Escape: `bd init
--database aa_g4 --prefix aa` gave `g4` its own database (`Database: aa_g4`, own bead `aa-4gs`,
did not see `g3`'s `aa-*` beads; `g1` stayed locked out). Per-repo servers and
embedded mode cannot collide this way (separate data dirs; no shared server).

**Must Beadweaver detect it? Yes, cheaply and without spawning bd:** in a multi-root workspace,
read each folder's `.beads/metadata.json` (`dolt_mode`, `dolt_database`, `project_id`,
`dolt_server_host/port`) and `config.yaml` (`dolt.shared-server`); warn when two folders resolve
to the same (server, database) with different `project_id`s, and map `PROJECT IDENTITY MISMATCH`
from a read to a specific message instead of a generic `command-failed`. Unverified: whether an
`aa-` vs `AA-`-style near-collision or a data-less first project behaves differently.

## Q4. Worktrees

Scratch repo per mode, `git worktree add` ×2, `bd` run from main and both worktrees:

| Mode | Worktree resolves to | Rows visible from all 3 checkouts | 9 concurrent creates (3 checkouts × 3) |
|---|---|---|---|
| Embedded | main's `.beads\embeddeddolt` (`data_dir` identical in `bd dolt show`) | 1 / 1 / 1 | 9/9 ok, 1091–2206 ms each; 10 rows after |
| Per-repo server | main's server (port 58625 from all three) | 1 / 1 / 1 | 9/9 ok, 471–576 ms each; 10 rows |
| Shared server | database `wh` on 3308 from all three | 1 / 1 / 1 | 9/9 ok, 470–639 ms each; 10 rows |

Same database in every mode. Embedded serialises writers (the 3-way run took up to 2.2 s per
create vs ≤0.64 s on servers; bw-eyrh row 7 saw 10.4 s with 8 writers) — it did not fail. The real
repo agrees: this bead's worktree has no `embeddeddolt` directory, yet `bd dolt show --json`
there returned `data_dir: ~\source\beadweaver\.beads\embeddeddolt`. The adapter's
`.beads` existence check (`src/backend/bdBackend.ts:110`) passes in a worktree because the tracked
`.beads` files are present.

## Snapshot behaviour across modes (decides Q6)

`bd config set export.auto true`, then creates:

| Setup | Snapshot after create #1 | After create #2 seconds later | After a create from a worktree |
|---|---|---|---|
| Embedded | written (11 rows) | **not refreshed** (db 12 rows) | main checkout's `.beads/issues.jsonl` only; the worktree has none |
| Per-repo server | written | not refreshed | same |
| Shared server | written | not refreshed | same |
| Remote | written | not refreshed | — |

- **Throttle.** `bd init --help` states "throttled to once per 60s"; observed as above. `bd config
  set export.interval 1s` removed it: three rapid creates → snapshot 16 rows = db 16, then a
  worktree create → 17 = 17. `export.interval` is stored in `config.yaml` (tracked).
- **Another client's write is invisible.** Client B (a second directory with a copy of the
  metadata) created a bead on the remote database: db rows 5, client A's snapshot stayed at 4
  until A itself wrote. The snapshot is the *local writer's* export, not a mirror of the database.
- **Worktrees share one snapshot** (the main checkout's), so there is one file to watch.

## Q5. Proposed adapter storage-mode shape (not built)

Built from the evidence above, and consistent with the architecture rules (views see only
`IssueBackend`; the adapter drives `bd --json`; the interface is extended for what a feature
needs — [architecture.md:42-50](../design/architecture.md)). Today `BdBackend` takes `(root, run)`
and `BdRunner` is `(args, cwd, stdin?)` with no environment
([bdBackend.ts:10,28-31](../../src/backend/bdBackend.ts)); `execBd` inherits `process.env`
([bdBackend.ts:142](../../src/backend/bdBackend.ts)).

```ts
type StorageMode = 'embedded' | 'local-service' | 'remote-service';

/** Resolved per workspace folder by reading .beads/metadata.json + config.yaml; no spawn needed. */
interface StorageProfile {
  mode: StorageMode;
  root: string;            // the MAIN checkout (a worktree resolves via the git common dir)
  database: string;        // metadata.json dolt_database — identity with projectId, for collision checks
  projectId: string;
  service?: {
    topology: 'per-repo' | 'shared' | 'external';
    host?: string; user?: string; tls?: boolean;   // port deliberately absent: discover at connect
  };
}

interface StorageDriver {
  detect(folder: string): StorageProfile;
  /** embedded: no-op. local per-repo: no-op (bd auto-starts). shared: `bd dolt start` if down.
   *  remote: a real read as the probe (bd dolt show can say ok while reads fail). */
  ensureReady(p: StorageProfile): Promise<void>;
  /** Spawn env, per workspace only: BEADS_DOLT_PASSWORD (from SecretStorage), BEADS_DOLT_SERVER_TLS,
   *  BEADS_DOLT_AUTO_START. Never process-global. */
  spawnEnv(p: StorageProfile): Record<string, string>;
  /** Snapshot is a trustworthy mirror only when this extension's bd instances are the only writers. */
  snapshotAuthority(p: StorageProfile): 'local-writers-only' | 'may-miss-foreign-writes';
}
```

- `BdRunner` gains an `env` argument (the only change to existing code).
- **Read path** = an ordered strategy per profile, behind the existing read interface
  (`SnapshotSource`, bw-bhmc.1): `snapshot` (stat the file, parse, ≈1–2 ms) → `spawn`
  (`bd list --json`). Embedded and local service: snapshot with `export.interval` set low, spawn
  as the fallback (file missing, stale, a field missing — comment bodies, `ready`). Remote:
  snapshot for responsiveness **plus a periodic spawned reconcile**, because foreign writes are
  invisible. Pooled SQL is not in the first shape: it needs a SQL driver, the evidence does not
  require it, and its remote numbers are unmeasured.
- **Preflight (cheap, per folder):** collision check across folders (Q3); a worktree-aware port
  lookup; surface `PROJECT IDENTITY MISMATCH`, `database not found on Dolt server`, `Dolt server
  unreachable`, `Access denied` and `x509` as distinct `BackendError` kinds (today everything
  non-ENOENT is `command-failed`, `bdBackend.ts:121`).
- **Gas Town / Gas City** plug in as *other `IssueBackend` implementations*, not as storage modes:
  they own their server topology (bw-jwcu). `StorageProfile` stays the `bd` adapter's concern.

## Q6. Does anything change bw-eyrh or bw-kyww?

- **bw-eyrh's read-path choice stands**: reads from the exported snapshot, writes and anything the
  snapshot lacks through spawned `bd`. The snapshot works in every setup tested.
- **Amended:** (a) `export.interval` must be set (default 60 s throttle leaves reads one or more
  writes behind); (b) remote and other multi-client databases need a spawned reconcile; (c) the
  decision's "not a Dolt server" no longer bounds scope — local and remote services are supported
  modes, not rejected ones, though embedded + snapshot remains the lowest-cost default.
- **The facts bw-eyrh used about servers are incomplete, not wrong:** shared mode removes the
  "one 90–340 MB process per project" cost (one 519–550 MB process for five), but adds the
  no-auto-start and port-3308 singleton hazards above.
- **bw-kyww** is not obsoleted. Its note "Dolt server mode decided against for Lite v0" must be
  replaced by: mode-independent snapshot read, `export.interval` set, remote reconcile. It can
  proceed after the storage-profile bead, or in parallel behind the same read interface.

## Re-measured on bd 1.3.1 (bw-qntb)

2026-10-21, same machine, `bd version 1.3.1 (c1c4b642a)`, `dolt version 2.4.0`. The checks the adapter
depends on are now a repeatable test, `src/test/integration/bdVersionFacts.test.ts` (run by
`npm run test:integration`, in its sealed HOME). The remote server is a scratch `dolt sql-server` on a
free loopback port, with user `root` and no password. Each row is one test, and all of them pass on 1.3.1:

| Check | 1.3.1 result |
|---|---|
| `bd list --json` outside any workspace | exit 0, `[]` (unchanged) |
| Embedded `bd init` metadata | `backend, database, dolt_database, dolt_mode, project_id`; `detectStorageProfile` → `embedded`; `bd dolt show --json` parses; no store mismatch |
| `bd list --json` with no `--limit`, 60 issues | 60 (no truncation at 50; unchanged) |
| `bd init --server` (per-repo) metadata | `dolt_mode: server`, **no `dolt_server_host`** (unchanged) → `local-service`/`per-repo` |
| `bd init --server --external …` metadata | `dolt_server_host/port/user` written, no password → `remote-service` |
| Wrong password | `Error 1045 (28000): Access denied for user 'root'` → `access-denied` |
| `BEADS_DOLT_SERVER_DATABASE` names a missing database | `database "nosuchdb" not found on Dolt server at 127.0.0.1:<port>` → `database-not-found` |
| `BEADS_DOLT_SERVER_HOST=10.255.255.1` | `Dolt server unreachable at 10.255.255.1:<port>: dial tcp …: i/o timeout`, ~0.7 s → `unreachable` |
| Server stopped | `Dolt server unreachable … actively refused it … Try: bd dolt start` → `unreachable` |
| Second project, same prefix, same server | **changed:** the *second* project (`g3`) gets `PROJECT IDENTITY MISMATCH — refusing to connect`; the first still reads its bead → `identity-mismatch` |

The message bd 1.3.1 prints for an identity mismatch also says "Do NOT run 'bd init' — your data likely
exists, just on a different server". The `dolt_server_port in metadata.json is deprecated` warning is
still printed.

**Not re-measured on 1.3.1:** the shared-server topology (its fixed port 3308 is machine-wide, and the
bead forbids touching shared stores), the TLS rows (they need a certificate), and the latency, memory and
snapshot tables.

## Unverified

- Real network: latency per spawned `bd`, pooled SQL over a network, mid-write drops, NAT idle
  timeouts, firewalling. Only loopback and two synthetic drops were run.
- TLS with a certificate that chains to the Windows trust store; any client-side CA or
  skip-verify option; mTLS (`--proxied-server-external-tls-*` flags are experimental, not used).
- `BEADS_DOLT_SERVER_HOST/PORT` env as a *replacement* for persisted `dolt_server_*` fields.
- What stops a local server when VS Code closes; sleep/resume; a literal second VS Code window.
- Prefix-collision variants (case, a data-less first project); behaviour on bd versions other
  than 1.2.2 and dolt other than 1.83.1, apart from the checks re-run on 1.3.1 / dolt 2.4.0 above.
- Large databases (>200 beads per repo) for the multi-repo latency table.

## Reproduce

Scratch layout: `C:\bwspike\{g1,g2,g3,g4}` (collision), `w_{emb,srv,sh}` + `_wt1/_wt2`
(worktrees), `m_{emb,srv,sh}{0..4}` (multi-repo), `r1` (remote client), `remote` + `remote.yaml`
(`listener.port: 3407`, `bwuser`/`secret123`, created with `dolt sql -q "CREATE USER …"` before
starting `dolt sql-server --config`). Set `USERPROFILE=C:\bwspike\home` first. The scripts were
throwaway shell in the session scratchpad; the commands that matter are in the tables above.
