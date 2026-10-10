# Spike: Gas City and Gas Town integration surfaces (bw-7hi)

Read-only research from upstream source. **Nothing was run**: `gc` and `gt` are not installed
here (`which gc gt` finds neither), Gas City has no native-Windows install path
(its install table lists macOS and Linux only,
`docs/getting-started/installation.md:24-34`), and WSL has only stopped distros. Every
"X does Y" below is from reading code at the cited commit, not from running it. Section 1's routes were
later called live (section 5, bw-rgyq); the rest of the document is still source-reading only.

Sources (shallow clones, 2026-10-08):

| Repo | Commit | Commit date |
| --- | --- | --- |
| gastownhall/gascity | `20e2c3d` | 2026-10-07 |
| gastownhall/gastown | `649b832` | 2026-07-23 |

Paths below are relative to each repo.

## 1. Gas City: supervisor API for cancel and nudge

The supervisor serves a typed OpenAPI 3.1 contract
(`docs/reference/schema/openapi.json`, 128 paths) on `127.0.0.1:8372` by default
(`internal/supervisor/config.go:143`, "PortOrDefault returns the API port, defaulting to
8372"; bind defaults to 127.0.0.1, `docs/reference/config.md:70`). Every mutation needs an
`X-GC-Request` header with any non-empty value (`docs/reference/api.md:63-71`). Errors are RFC 9457
with a stable `code`; branch on `code`, not prose (`api.md:98-105`).

Session routes live under `/v0/city/{cityName}/session/{id}/...` (singular `session`; list and
create are plural `/sessions`). `internal/api/server.go:331-337` also registers unscoped `/v0/session/{id}/...` routes; the
supervisor spec (the contract to build on) lists only the city-scoped paths.

| Beadweaver action | HTTP | CLI | What it really does |
| --- | --- | --- | --- |
| **Nudge / answer** | `POST .../session/{id}/messages` (async, 202) | `gc session nudge <id> <msg> [--delivery immediate\|wait-idle\|queue]` | Types the text into the session. `docs/reference/cli.md:4271-4272`: "equivalent to typing the message into the session's terminal". |
| **Nudge with intent** | `POST .../session/{id}/submit` body `intent` | `gc session submit <id> <msg> --intent default\|follow_up\|interrupt_now` | Runtime picks wake, inject or queue. `interrupt_now` (`internal/session/submit.go:44-46`) "interrupt[s] the current run and deliver[s] the replacement message immediately". |
| **Soft cancel (stop the turn)** | `POST .../session/{id}/stop` | **none** (no `gc session stop`; list at `cli.md:4106-4124`) | `Manager.StopTurn` "issues a provider-appropriate interrupt for the currently running turn" (`internal/session/chat.go:1097-1100`). Session and bead survive. |
| **Hard cancel** | `POST .../session/{id}/kill` | `gc session kill <id> [--force]` | Force-kills the runtime; **the reconciler restarts it** and "hooks, assignments, and work still point at the same session bead" (`cli.md:4156-4164`). It is not a cancel of the work. |
| **End the conversation** | `POST .../session/{id}/close` | `gc session close <id>` | Stops runtime, closes the session bead (`cli.md:4142`). |
| Pause | `POST .../suspend`, `.../wake` | `gc session suspend`, `wake` | Bead persists, runtime stops. |
| Fresh restart | `POST .../reset` | `gc session reset <id>` | Restart, keep bead, alias, queued work. |
| Answer a pending prompt | `GET .../pending`, `POST .../respond` | none found | Maps to the ask path (bw-qjxw). Not read further. |
| Observe | `GET .../stream` (SSE), `GET .../transcript`, `GET /v0/city/{c}/events/stream`, `GET /v0/events/stream` | `gc session peek`, `logs -f`, `gc events --follow` | |
| Dispatch | `POST /v0/city/{c}/sling` | `gc sling <target> <bead>` (`--nudge`) | |
| Workflow run cancel | `POST /v0/city/{c}/runs/{run_id}/cancel` | not looked up | A formula run, not a session. Not read further. |

Consequences for the Gas City backend:

- **"Cancel dispatch" has no single call.** A soft cancel is `stop`; stopping the *work* also means
  the bead must be unhooked or closed, otherwise the reconciler can pick it up again after `kill` (inference from `cli.md:4158-4162`, not tested).
  What a dispatch cancel should do to the bead is a Beadweaver product decision, not an API fact.
- The HTTP API is a superset of the CLI here (soft cancel is HTTP-only), so a backend that shells
  `gc` cannot soft-cancel. Prefer HTTP for the cockpit; the design's "client of the supervisor API
  and gc CLI" (`docs/design/source/technical-design-v2.md:383`) holds.
- `messages`/`submit` return 202 with a `request_id` and an `event_cursor`; success or failure
  arrives as an event on the stream (`internal/api/huma_handlers_sessions_command.go:746-763`).
  The backend has to correlate by `request_id`; the 202 is not delivery.
- Both honour an `Idempotency-Key` (`huma_handlers_sessions_command.go:705,773`), which makes
  retrying a nudge safe if the key is reused.

## 2. Minimum bd version

- Gas City's floor is **bd 1.0.4**; tested **1.3.1**. `docs/getting-started/installation.md:30`:
  "1.0.4 minimum; 1.3.1 tested". CI pins in `deps.env:23,52` (`BD_VERSION=v1.3.1`,
  `BD_PREV_VERSION=v1.0.4`). Dolt must be 2.1.0 or newer (`installation.md:36`).
- **The bead's "our bd 1.2.2" is stale.** The installed bd is `bd version 1.3.1 (c1c4b642a)`
  (`bd --version` in this worktree), which equals Gas City's tested pin and `BD_CURRENT_REF`
  (`deps.env:54`). The repo's docs still record 1.2.2 as the measured version
  (e.g. `docs/spikes/dolt-storage-modes.md:21`, `docs/design/architecture.md:80,119`); those
  measurements were real at the time but are one minor version behind.
- Upstream warns about 1.2.2 to 1.3.x on a shared database: it needs `bd migrate schema` (schema 53
  to 66) and "Older clients cannot use the migrated schema" (`installation.md:50-57`). Relevant
  if Beadweaver, Gas City and other bd clients ever share a store.
- **Gas Town's floor is different and far lower**: `MinBeadsVersion = "0.57.0"`
  (`gastown internal/deps/beads.go:19`). Gas Town and Gas City do not agree on a bd version.

## 3. Gas Town: what an existing install exposes

**The premise that Gas Town "now runs as a pack on Gas City" is only half true, and it matters for
bw-n4c.** Two different things share the name:

1. **Standalone `gt`** (gastownhall/gastown, Go): its own CLI, tmux roles, town directory and
   daemon. Its own docs say "Gas Town is being succeeded by Gas City"
   (`docs/agent-provider-integration.md:541`) and the last commit in the clone is 2026-07-23, 11
   weeks before Gas City's. This is what "people already running Gas Town" have.
2. **The Gastown pack on Gas City** (`examples/gastown` in the gascity repo): the same roles
   re-expressed as Gas City configuration (`docs/getting-started/coming-from-gastown.md:8,14`).
   Users on this are Gas City users and already have the supervisor API of section 1.

For a standalone install there is **no supervisor and no OpenAPI**. Its surfaces:

- **CLI**, the only stable-looking one. Machine-readable output exists on `gt status --json`
  (`internal/cmd/status.go:56`) and on `gt polecat list|status|git-state|check-recovery|stale --json`
  (`internal/cmd/polecat.go:329-355`). Most other commands were not checked for `--json`.
- **Nudge**: `gt nudge <target> [message]`, `--mode wait-idle|queue|immediate`, `--stdin`,
  `--force` (ignores DND) (`internal/cmd/nudge.go:65-76`).
- **Soft cancel**: `gt session stop <rig>/<polecat>` "Attempts graceful shutdown first (Ctrl-C),
  then kills the tmux session" (`internal/cmd/session.go:69-75`). The same graceful-then-kill
  shape as Gas City's `stop` then `kill`, in one command.
- **Hard remove**: `gt polecat nuke <rig>/<polecat>` destroys session, worktree, branch and agent
  bead (`polecat.go:172-173`; `--force` "LOSES WORK", `polecat.go:348`). **Freeze everything**:
  `gt estop` (`estop.go:28-30`).
- **Dispatch**: `gt sling <bead-or-formula> [target]` (`sling.go:26-29`).
- **Dashboard**: `gt dashboard --port 8080` (`dashboard.go:48`). Its `/api/*` is an allowlisted
  `gt` command runner for the browser (`internal/web/commands.go:25-29`, `api.go:111-145`: `/run`,
  `/commands`, mail, issues, `/session/preview`), CSRF-gated on POST. It is a UI backend, not a
  versioned integration API; do not build on it.
- **Windows**: README says full tmux-backed workflows need WSL and native Windows is "minimal
  CLI-only" (`README.md:191`). A turn-key Gas Town backend therefore runs where `gt` runs, in WSL,
  same as Gas City.
- Dolt topology (server per town, port 3307, `hq` plus one database per rig, `routes.jsonl`) is
  bw-jwcu's question and is not repeated here.

What turn-key means in practice: for standalone Gas Town the backend is **a `gt` CLI adapter** (JSON
where it exists, plain text parsing elsewhere) plus `bd` reads through the town's Dolt. It cannot
share the Gas City HTTP client. For the Gastown pack on Gas City it is the Gas City backend with
a pack-aware agent naming layer. These are two backends, not one with two settings.

## 4. Open and not checked

- Section 1's session routes are now verified live (section 5). Still unverified: behaviour under
  real load; a non-empty `pending` payload and a successful `respond` (the scratch worker never asked
  for permission, because it runs with permissions bypassed).
- `gt` JSON shapes were not captured; only flag existence.
- Not checked: `runs/{id}/cancel` semantics; whether a
  Gastown-pack city can be distinguished from a plain city by API (pack metadata is under
  `/v0/city/{cityName}/packs`, not read).
- Gas City's `bd` coupling: it links beads as a Go library as well as shelling to `bd`
  (`deps.env:41-45`, "go.mod's library pin and the bd on PATH be the same beads"), so a bd
  upgrade on a city is a coordinated change.

## 5. Live verification (bw-rgyq, 2026-10-09)

Fresh scratch city from `scripts/gas/setup-city.sh` (gc 1.5.0, bd 1.3.1; city name `city`, supervisor
`127.0.0.1:8372`, haiku/low), one bead `ci-ebm` slung to `worker` with a task that sleeps for minutes, so a
session had work to interrupt. Calls were made with `curl -H 'X-GC-Request: bw'`, first from WSL and then
from Windows. The city was torn down with `teardown-city.sh --rm` afterwards. `<S>` is the worker session id.

**Evidence strength.** Run 1 (bw-rgyq) recorded several responses only as prose or truncated. The bw-gesb.4
audit asked for the full bodies, so a **second run** on 2026-10-10 (fresh `~/gas-rgyq-2`, bead `ci-za7`, session
`ci-wisp-ryv`, same pinned gc 1.5.0 / bd 1.3.1, haiku/low, torn down with `--rm`) re-captured them; the table below shows run 2's
full bodies. Both runs are one city on one machine. Counts of runs are stated per claim below; "observed once" means once. In run 2 the
worker was `activity: idle` (not mid-`sleep`) when the table's calls were made, which matters for the stop and respond rows.

| Route | Request | Live response |
| --- | --- | --- |
| `GET /v0/city/city/sessions` | none | 200 `{"items":[{"id":"ci-wisp-ryv","kind":"agent","template":"worker","state":"active","running":true,"activity":"idle","pool":"worker","agent_kind":"pool","model":"claude-haiku-4-5-20251001","submission_capabilities":{"supports_follow_up":true,"supports_interrupt_now":true},...},{"id":"ci-wisp-8d5","template":"bd.dog",...}],"total":2}` (run 2, trimmed to the fields of interest; items also carry `title`, `provider`, `session_name`, `work_dir`, `created_at`, `last_active`, `attached`, `context_pct`, `context_window`, `options`). Run 1 showed `active_bead` once the worker claimed; run 2 did not record it. |
| `POST .../session/<S>/messages` | `{"message":"Status check, reply briefly."}` | 202 `{"status":"accepted","request_id":"req-38a8439dd15cd066373545b4","event_cursor":"86"}` (run 2; run 1 returned the same keys). An empty body `{}`: 422 `expected required property message to be present`. |
| `POST .../session/<S>/submit` | `{"message":"follow up note","intent":"follow_up"}` | 202 `{"status":"accepted","request_id":"req-0adfabcd526bfde80abf590e","event_cursor":"86"}` (run 2). In run 1 the text was seen in the transcript as a user turn; run 2 did not check the transcript. |
| `GET .../session/<S>/pending` | none | 200 `{"supported":true}` when nothing is pending (no `interaction` key); run 1 and run 2, WSL and Windows. A session with a pending interaction was never observed. |
| `POST .../session/<S>/respond` | `{"action":"approve"}` | **409** `{"type":"urn:gascity:error:session-conflict","title":"Session State Conflict","status":409,"detail":"no_pending: session has no pending interaction","code":"session-conflict"}`. Body `{"text":"yes"}`: **422** `{"type":"urn:gascity:error:validation-failed","title":"Validation Failed","status":422,"detail":"validation failed","errors":[{"message":"expected required property action to be present","location":"body","value":{"text":"yes"}}],"code":"validation-failed"}`. So `action` is required. **The success path (a respond that resolves a real pending interaction) was never exercised**; see section 4. |
| `POST .../session/<S>/stop` | none | 200 `{"status":"ok","id":"ci-wisp-ryv"}` (run 2; the id echoes the session). |
| `POST .../session/<S>/kill` | none | 200 `{"status":"ok","id":"ci-wisp-ryv"}` (run 2). |
| `POST .../session/<S>/close` | none | 200 `{"status":"ok"}` (no id; run 2). |
| any POST without `X-GC-Request` | | 403 `{"title":"Forbidden","status":403,"detail":"csrf: X-GC-Request header required on mutation endpoints"}` |

What each does to the bead (observed with `gc bd show ci-ebm --json` and `gc session list`, polled every ~10 s):

- **stop** (run 1 twice, idle and in-turn; run 2 once from WSL and once from Windows, both while `activity: idle`): session stays `active` and `running`, the bead stays
  `in_progress` with the same assignee (`{"status":"in_progress","assignee":"ci-wisp-ryv"}` read right after the run 2 stop). **Stop does not
  change the bead or end the session.** **Whether stop interrupts an in-flight turn is not established**: in run 1 the session showed `activity: in-turn`
  again within seconds, and in run 2 the session was idle. This is an open item.
- **kill**: three runs, two outcomes. Run 1a, session `ci-wisp-n4h`: `asleep`/`runtime-missing` for about 50 s, then
  `creating`, then `active` again as the **same session id**, bead `in_progress` throughout with the same assignee; the restarted
  worker's transcript resumed the task ("I'll execute the task: run `sleep 240`..."). Run 2 (issued from WSL): `ci-wisp-ryv`
  went `asleep`/`running:false` within 8 s, stayed so for about 50 s, then `active` again as the **same session id**, bead `in_progress`
  with the same assignee throughout (polled every ~8 s for ~120 s). Run 1b, session `ci-wisp-i20`, killed seconds after it started: it stayed
  `asleep`/`runtime-missing`, the bead went to `open`/unassigned, and about 40 s later a **new** session (`ci-wisp-e3g`, `worker-2`) claimed it
  and the bead became `in_progress` again. So the outcome **diverged**: same-session restart with the bead untouched in two runs, bead
  released and a new session in one (the one killed very early after start). The cause of the divergence is not established (timing is a
  guess). What all three share: the work was resumed or re-dispatched without anyone asking. kill is a restart, not a cancel; this claim
  rests on three runs on one city.
- **close session** (two runs; run 2, 8 s polling: `sessions=[]` with the bead still `in_progress` at ~19 s, `open`/unassigned by ~27 s, new session `ci-wisp-7dt` `creating` at ~63 s and holding the bead by ~71 s): the session vanished at once; the bead stayed
  `in_progress` assigned to the dead session for about 20-30 s, then went `open`/unassigned, and a new worker session started
  and claimed it. The bead's metadata (`gc.routed_to: worker`) is what keeps it dispatchable.
- **Cancel dispatch, what works** (observed in one run only, run 1; run 2 did not repeat it): close the *bead*. `gc bd close ci-ebm --reason ...` on an `in_progress` bead
  assigned to a live session is refused (`assignee is "ci-wisp-e3g", actor is "george"; reclaim or use --force`). After the
  close-session step released the bead to `open`, `gc bd update --set-metadata gc.work_outcome=abandoned` then `gc bd close`
  succeeded (without the outcome it only warns: "missing gc.work_outcome (want one of shipped|no-op|blocked|abandoned)").
  A pool worker still spawned about 12 s later (cause not established; "demand lag" is a guess), found no work, went `draining`, then `asleep`, then
  gone within about 45 s; the bead stayed `closed`.
- **Proposed semantics** for Beadweaver "cancel dispatch" on a Gas City bead: (1) `stop` for "interrupt, keep the
  work"; (2) for "abandon the work": `close` the session, then set `gc.work_outcome=abandoned` and close the bead
  (the cockpit should expect an empty worker to spawn and drain once). `kill` must never be offered as cancel. A product
  decision on whether abandoned beads close or reopen unrouted is left to the cockpit design; the API supports both.

Windows side (same supervisor, `curl.exe` and node `fetch`, no `.wslconfig` change; this machine's WSL was
already forwarding): `curl.exe http://127.0.0.1:8372/v0/cities` returned 200
`{"items":[{"name":"city","path":"/home/george/gas-rgyq-1/city","running":true}],"total":1}`. From PowerShell,
`GET .../pending` 200 `{"supported":true}`; `POST .../messages` 202 `req-bb09...`; `POST .../submit` 202; `POST .../respond` 409
`no_pending`; `POST .../stop` 200; `POST .../kill` 200; POST without the header 403; node
`fetch(url,{method:'POST',headers:{'X-GC-Request':'bw',...}})` to `.../messages` 202. Run 1 recorded these by status code and prose only. Run 2 (node `fetch`, Windows
to the WSL supervisor, full bodies): `POST /messages {"message":"Windows status check"}` 202 `{"status":"accepted","request_id":"req-5d4f740c8b9d468625353081","event_cursor":"125"}`;
`POST /submit {"message":"win follow up","intent":"follow_up"}` 202 `{"status":"accepted","request_id":"req-dbb3a6a0297d6ce2d2f2ea3c","event_cursor":"125"}`;
`GET /pending` 200 `{"supported":true}`; `POST /respond {"action":"approve"}` 409 with the same body as in the table (`no_pending: session has no pending interaction`);
`POST /stop` 200 `{"status":"ok","id":"ci-wisp-ryv"}`; `POST /messages` without `X-GC-Request` 403 `{"title":"Forbidden","status":403,"detail":"csrf: X-GC-Request header required on mutation endpoints"}`;
`curl.exe .../v0/cities` 200 `{"items":[{"name":"city","path":"/home/george/gas-rgyq-2/city","running":true},{"name":"city1","path":"/home/george/gas-exp/city1","running":true}],"total":2}`.
The status codes and bodies match the WSL ones except request ids and event cursors (a comparison of the recorded bodies, not a byte-level diff). Kill and close were issued
from WSL in run 2, so their Windows evidence is run 1's status code only. So the cockpit can use `127.0.0.1:8372` directly from Windows (WSL2 localhost forwarding, default
mode); no `.wslconfig` was edited or needed. Caveat: localhost forwarding depends on the WSL networking mode (NAT default), which
was not changed or varied here.

## Follow-ups

- **bw-vshv**: decide the Gas Town backend target (standalone `gt` vs Gastown pack). Needs a human call; gates bw-n4c's scope.
- **bw-rgyq**: done, section 5.
- **bw-qntb**: re-baseline the docs and version-sensitive checks from bd 1.2.2 to the installed 1.3.1.
