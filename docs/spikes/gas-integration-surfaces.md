# Spike: Gas City and Gas Town integration surfaces (bw-7hi)

Read-only research from upstream source. **Nothing was run**: `gc` and `gt` are not installed
here (`which gc gt` finds neither), Gas City has no native-Windows install path
(its install table lists macOS and Linux only,
`docs/getting-started/installation.md:24-34`), and WSL has only stopped distros. Every
"X does Y" below is from reading code at the cited commit, not from running it. Live
verification waits for the WSL migration (bw-gesb).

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

- Supervisor port, endpoints and soft-cancel were read, never called. Behaviour under real load,
  the exact JSON of `pending`/`respond`, and whether `stop` leaves a bead `in_progress` are UNVERIFIED.
- `gt` JSON shapes were not captured; only flag existence.
- Not checked: Gas City `GET .../pending` payload; `runs/{id}/cancel` semantics; whether a
  Gastown-pack city can be distinguished from a plain city by API (pack metadata is under
  `/v0/city/{cityName}/packs`, not read).
- Gas City's `bd` coupling: it links beads as a Go library as well as shelling to `bd`
  (`deps.env:41-45`, "go.mod's library pin and the bd on PATH be the same beads"), so a bd
  upgrade on a city is a coordinated change.

## Follow-ups

- **bw-vshv**: decide the Gas Town backend target (standalone `gt` vs Gastown pack). Needs a human call; gates bw-n4c's scope.
- **bw-rgyq**: live-verify the section 1 routes once Gas City runs in WSL (blocked on bw-gesb).
- **bw-qntb**: re-baseline the docs and version-sensitive checks from bd 1.2.2 to the installed 1.3.1.
