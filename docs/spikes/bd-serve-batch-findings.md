# Replacing per-call `bd` spawns: `bd serve`, `bd batch`, direct SQL (bw-bjsp)

Spike run 2026-11-10 with `bd version 1.3.1 (c1c4b642a)` on Windows 11, on a **scratch copy**
of the store only: `bd export` (1,596 issues) imported into a throwaway workspace in the
session scratchpad with its own managed Dolt server (port 53307, server mode like the real
store, not 54182). The live store was never written. The copy was stopped afterwards.
Premise checked: `bdBackend.ts:808-814` does spawn `bd` via `execFile` with
`shell: process.platform === 'win32'`.

## 1. What `bd serve` and `bd batch` can carry

`bd serve --addr 127.0.0.1:47831` ran against the copy. `GET /v0/beads/context` advertises
capabilities including `issues.list`, `ready.list`, `issues.get`, `issues.update`,
`issues.addComment`, `issues.casMetadata`, `issues.batchApply`; it does **not** list a comment-read
capability. Each call the extension makes, probed with curl:

| bd call (bdBackend.ts) | serve | evidence |
|---|---|---|
| `ready --json --exclude-type=epic,decision --limit 0` (:162) | yes, `GET /ready?limit=N` (paged, `has_more`); the type exclusion is not a verified parameter, filter client-side | 322 ready, `ready:count` agrees |
| `list --all --json` (:149) | yes, `GET /issues?limit=5000&status=all` (without `status=all` closed beads are omitted: 1.06 MB vs 10.07 MB; the CLI prints 10.56 MB) | 1,596 total |
| `comments add <id> -f - --json` (:569) | yes, `POST /issues/{id}/comments` `{author,text}` | returned the new comment |
| `comments <id> --json` (:575) | **no**: `GET /issues/{id}/comments` is 404; `show` carries only `comment_count` and `comments_omitted` | probe |
| `update --set-metadata k=v` (:293) | yes, `PATCH /issues/{id}` `{actor,patch:{metadata:{set:{k:v}}}}` (also `merge`, `replace`, `unset`) | `changed:true`, metadata read back |
| `update` status/priority/assignee/labels, `show` | yes (`patch`, `GET /issues/{id}`) | priority patch and show probed; others not |
| `create --graph`, `defer`, `update --metadata @file` | not probed; no route found for `--graph` | |

`bd batch` (stdin, one transaction, one Dolt commit) accepts only `close`, `update`
(`status`, `priority`, `title`, `assignee`, `force`), `create`, `dep add/remove`. It cannot do
metadata, labels, comments, parent or reads, so it cannot carry the launch steps
(`comments add`, `--set-metadata`) at all.

Behavioural differences from the CLI, from `bd serve --help`: bd hooks do not fire on HTTP
mutations (a CLI claim runs `on_update`, an HTTP claim does not); per-command auto-commit
does not run (each request commits in its own transaction); the actor is caller-asserted;
`--readonly` refuses to start serve; no auth on loopback.

## 2. Measurement

Harness: `bench.js` (scratchpad, not landed). **Deviation:** `hostbusy.js` reads a VS Code
CPU trace of a real launch, which would drive the live store; instead the extension-host
thread was modelled by a node process whose 1 ms ticker records stalls (a gap over 25 ms,
past Windows' 15.6 ms timer tick; the stall is the gap minus 15.6 ms). Each call is
timed with response parsing included, after one warm-up, n runs sequential. "Stall" is the
blocked time per call; max gap is the longest single stall.

| call | mode | n | wall avg / p95 ms | stall avg / p95 ms | max gap ms |
|---|---|---|---|---|---|
| ready | CLI execFile | 15 | 559 / 809 | 67.6 / 224.6 | 240 |
| ready | serve GET | 15 | 130 / 159 | 0 / 0 | 0 |
| list --all | CLI execFile | 8 | 739 / 1145 | 117.1 / 199.6 | 201 |
| list --all | serve GET | 8 | 250 / 273 | 0 / 0 | 0 |
| comments add | CLI execFile | 15 | 430 / 538 | 43.7 / 179.0 | 195 |
| comments add | serve POST | 15 | 18 / 24 | 0 / 0 | 0 |
| set-metadata | CLI execFile | 15 | 493 / 724 | 60.9 / 204.3 | 220 |
| set-metadata | serve PATCH | 15 | 44 / 54 | 0 / 0 | 0 |
| 5 priority updates | 5 CLI execFile | 8 | 2433 / 2531 | 264.9 / 387.4 | 218 |
| 5 priority updates | 1 `bd batch` spawn | 8 | 542 / 1063 | 51.9 / 186.8 | 202 |

Reading: each CLI call stalls the host once, 190-240 ms at worst (the spawn), 44-117 ms on
average; no serve call stalled above the 25 ms floor. Serve also cuts wall time (about 25x for writes). Batch
removes only N-1 of N spawns. Limits: one machine, a busy-free node process rather than the
real host, serve's JSON parse of the 10 MB list is below the floor but not isolated, and the
copy was a fresh store (same size, no Dolt history). Direct Dolt SQL reads were **not
measured** (they need a MySQL driver in the bundle and couple the extension to bd's schema).

## 3. Recommendation: adopt `bd serve`, reads and the writes it supports; keep the CLI for the rest

Not batch alone (cannot carry the launch writes; still one spawn per batch), and not direct
SQL (schema coupling, no extra gain over serve for reads). Rationale: serve removes the
spawn from every hot call in bw-augu's capture (ready, list --all, comments add, update).
Costs to carry: a supervised long-lived process per workspace, port and lifecycle on
Windows, no comment read (stays on the CLI), no bd hooks on writes, and an unverified
`ready` type filter.

Follow-up beads to file (not created by this session):
1. Extension-side `bd serve` supervisor: start on activation, fixed port, health probe via
   `/v0/beads/ready?limit=1`, stop on dispose, fall back to the CLI when down.
2. Route `ready`, `list --all`, `show`, `comments add`, `update`/set-metadata through serve in
   `BdBackend` behind a setting, with the CLI path as fallback; paging via `has_more`.
3. Audit what depends on bd hooks firing on `update` before moving writes to serve.
4. Re-measure with `hostbusy.js` on a real launch trace once (2) lands.
