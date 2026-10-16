# Gas City bridge: the user's store and the city's stores

*(design, not built; bw-puhq, 2026-10-10)* What the Gas City backend ([bw-hs8](../decisions/archive/product.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-a-standalone-gt-adapter-is-deferred-2026-10-10-bw-vshv))
does about the fact that the user's beads and the city's beads live in different stores. Why this shape:
[decision](../decisions/archive/product.md#gas-city-bridge-the-user-bead-stays-canonical-the-city-bead-is-a-work-order-2026-10-10-bw-puhq).
Every "X does Y" below is a code line or a recorded command; everything else is marked **design** (intended, nothing
enforces it yet) or **UNVERIFIED**.

## The situation

- Development stays on Windows; the city runs in WSL with **its own** stores
  ([decision](../decisions/archive/product.md#development-stays-on-windows-the-gas-city-city-lives-in-wsl-with-its-own-stores-2026-10-10-bw-gesb3)).
  The user's store is a Windows Dolt on `127.0.0.1:3308`, prefix `bw` (`.beads/dolt-server.port` = 3308, gas-lifecycle.md:165 and the mirrored-networking read of `bw-gesb*` beads there).
- A city store is one Dolt database per scope. Observed in the scratch city (`wsl --cd '~'`, read-only `cat`):
  `~/gas-exp/city1/.beads/metadata.json` has `"dolt_mode": "proxied-server"`, `"dolt_database": "hq"`;
  `~/gas-exp/proj1/.beads/metadata.json` (a rig of that city) has `"dolt_database": "pr"`.
- Routing is a file of prefix to **directory**, not to a server. Observed: `city1/.beads/routes.jsonl` =
  `{"prefix":"ci","path":"."}` and `{"prefix":"pr","path":"../proj1"}`; `proj1/.beads/routes.jsonl` mirrors it.
  Inference (**design**, not tested): a route can only reach a store that has a `.beads` workspace directory visible to the city.
- `gc sling` refuses a cross-store route: "a bead filed in a rig store cannot go to a city-scoped agent; file it in the
  city store" ([gas-install-findings.md:74-75](../spikes/gas-install-findings.md)). A user-store bead can therefore never be
  the thing a city worker is slung.
- A city can use an external Dolt: `gc init --beads-target external --dolt-host --dolt-port --dolt-database` ran init,
  start, create, sling, claim and close against a disposable Dolt ([gas-lifecycle.md:234-251](../spikes/gas-lifecycle.md)).
  It writes the target database (the full bd schema, then `custom_types`), and a city worker pulls ready beads from its
  store, so it is not pointed at the live store (:227-230 of the same page, restated in the gesb.3 decision).
- Why the two sides can reach each other's loopback ports at all: `%USERPROFILE%\.wslconfig` sets
  `networkingMode=mirrored`, which shares the loopback namespace between Windows and WSL, so `127.0.0.1:3308` (the user's
  Dolt) and `127.0.0.1:8372` (a city's supervisor) resolve across the boundary without port-forwarding rules. The default
  NAT mode cannot reach Windows loopback at all ([bw-gesb.7](../decisions/archive/product.md#wsl-networking-is-mirrored-2026-10-10-bw-gesb7)).
  A consequence that bites the bridge directly: a fixed port is now *one* namespace, so a listener on either side blocks
  the same port on the other — ports used by a scratch city must stay ephemeral.

## 1. Identity: the user bead is canonical, the city bead is a work order

**Design.** The cockpit **copies once and links both ways**; it neither mirrors nor shares.

| | user bead `U` (`bw-xxxx`) | city bead `C` (`ci-xxx`, or the rig's prefix) |
|---|---|---|
| lives in | Windows Dolt, the user's store | the city store (or a rig store the city can route to) |
| owns | identity, title, spec, acceptance criteria, dependencies, priority, every `dispatch-*` label, the `verify` record, `merged_commit`, terminal state | the execution: routing to an agent, claim, session, `gc.work_outcome`, the worker's raw handoff |
| created by | the user / planner | the bridge, at sling time, from `U` (title, description, acceptance criteria copied as a snapshot) |
| points at the other by | metadata `gas_city_bead=<C id>` (value fits the adapter's character set `[A-Za-z0-9._:/@+-]`, [architecture.md](architecture.md#the-bd-adapter)) | metadata `bw_origin=<U id>` |
| lifetime | permanent | disposable; a failed attempt's `C` is closed and a new one made (below) |

Why not the alternatives. *Mirror* (keep fields in sync): two writers on the same fields, and `U`'s fields are what verify,
merge and the dispatch views read. *Share one store*: rejected by the gesb.3 decision. *Reference only* (no `C`): impossible,
sling refuses it. The cockpit, graph and Needs You show only `U` ids; `C` ids appear in a bead's detail as "city work order".

**Prefixes.** Nothing needs a mapping. `bw` appears in no `routes.jsonl` observed (the three files under `~/gas-exp`; other cities unchecked); city prefixes (`ci`, `hq`, a rig's) only
have to differ from `bw` so a human cannot confuse the two id spaces (bw-gwze/bw-qscg already treat a shared prefix on one
shared server as a collision hazard, [architecture.md](architecture.md#the-bd-adapter)). Whether `routes.jsonl` can route to a Windows-hosted
store is **bw-jwcu's question and is still open** (bw-jwcu `status: open`, `bd show bw-jwcu --json`, 2026-10-10): this design does not need the
answer. The route format above (a directory path) says it could only be done through a directory holding a `metadata.json`
that names `127.0.0.1:3308`, which WSL `bd` accepted for a scratch workspace (gas-lifecycle.md:213-225) but which was never
tried through `gc`/routes; that stays with bw-jwcu.

## 2. Status: one writer per field

**Design.** Only the bridge (running in the Windows extension host) writes `U`'s `dispatch-*` labels, so the single state
machine of [conventions.md](conventions.md#lifecycle) is unchanged. The city never writes `U`.

Cockpit to city (each is an existing, observed Gas City operation):

| cockpit action | city operation | evidence |
|---|---|---|
| sling `U` | create `C` in the city store, then `gc sling <agent> <C>` | `gc sling worker ci-cpt` -> "Slung ci-cpt -> worker" (gas-lifecycle.md:249) |
| soft cancel | `POST /v0/city/{c}/session/{id}/stop` | gas-integration-surfaces.md:36 (Soft cancel row) |
| abandon | close the session, set `gc.work_outcome=abandoned` on `C`, close `C` | gas-integration-surfaces.md:177-178, :182 |
| answer / nudge | `POST .../session/{id}/messages` | gas-integration-surfaces.md:34 (Nudge / answer row) |

Why `stop` is the only soft cancel the cockpit offers, and `kill`/`close`-session alone are not: live-city runs showed
`stop` leaves the session and `C` untouched, while `kill` only restarts the session (the bead stays routed) and closing
the session alone causes the reconciler to re-dispatch the still-routed bead to a new session — neither actually cancels
the work. Real cancellation needs the abandon sequence (close the session, set `gc.work_outcome=abandoned`, close `C`)
([bw-rgyq](../decisions/archive/product.md#gas-city-cancel-stop-is-the-soft-cancel-that-it-interrupts-a-running-turn-is-not-established-abandoning-means-closing-the-session-and-the-bead-the-cockpit-calls-the-supervisor-directly-from-windows-2026-10-09-bw-rgyq)).
Whether `stop` actually interrupts an in-flight turn is not established either way.

City to cockpit (the bridge reads `C` and the session list; **design** mapping, observed inputs):

| observed on `C` | observed where | effect on `U` |
|---|---|---|
| `open`, routed, unclaimed | `open, open, open` poll, gas-lifecycle.md:249 | `dispatch-queued` |
| `in_progress`, assignee is a session | `in_progress (t=34s)`, same line | `dispatch-running`; `dispatch_started_at` stamped |
| back to `open`/unassigned, or a new session after a kill | gas-integration-surfaces.md section 5, kill and close-session rows | **no change**: Gas City re-picks it. Only a `C` that stays unclaimed past a bound, or whose city is unreachable, becomes Session lost |
| `closed`, `gc.work_outcome` `shipped` or `no-op`, a handoff present | `closed (t=44s)`, :249; outcome set from gas-integration-surfaces.md:177-178 | copy the handoff keys (below), then Verifying |
| `closed` with `blocked` or `abandoned`, or closed without a handoff | same | Needs input / Failed / Ended without a handoff (conventions.md:443), the existing rows |

**The return copy.** The worker writes the handoff (`outcome`, `summary`, `question`, `handoff`, `ac_evidence`, `tests_touched`,
`handoff_at`, conventions.md:225-235) on `C`, because that is the bead it was given. The bridge copies exactly those keys to `U`,
reads them back (verification.md), and only then lets the existing reconciler/verify run on `U`. After the copy, `U` holds
the same inputs a Lite session leaves, so verify, the merge queue and Needs You need no Gas City knowledge.
`handoff.js` is store-agnostic as long as it runs with cwd inside the worker's own worktree and some working `bd` is on
`PATH` — both already true of a `gc`-launched agent's session by default (confirmed for a rig-root cwd and a nested
city worktree cwd, [gas-rig-adoption.md](../spikes/gas-rig-adoption.md), bw-vafr); no `gc bd update --set-metadata`
fallback is needed.

## 3. Closure: the city closes `C`, Beadweaver closes `U`

**Design.** `C` closing means "the run ended", never "the work is accepted". `U` closes only through the existing path:
verify passes, the human merges, the merge queue squashes and stamps `merged_commit` on `main`
(conventions.md:22-38, the `Merged` row; the table sits under "Lifecycle", :17). This is item 3 of the
[lifecycle entry](../decisions/archive/product.md#who-owns-the-dispatch-lifecycle-keep-the-lite-reconciler-gas-city-runs-sessions-only-proposed-2026-10-09-bw-qygp1):
"keep Beadweaver's verify gate, merge queue and Needs You rules as the arbiter of terminal state; the gate must be
controller-side". **That entry is still PROPOSED** (its heading and "Status: proposed, for the human to decide"), so this
section stands or falls with it; the bead's description cites it as if decided.

Where the gate sits. `scripts/dispatch/merge-gate.js` is a Claude `PreToolUse` hook on `bd close <id>` / `bd-merge.js <id>`
that treats a bead as dispatched if it has a `dispatch_sling` record or a `dispatch-*` label other than `dispatch-human`
(merge-gate.js:5-12). Consequences:
- On `U` it keeps working unchanged (the bridge sets the labels and a `dispatch_sling` record when it slings).
- On `C` it does nothing, and should not: `C` has neither (by construction: the bridge never sets a `dispatch_sling` record or `dispatch-*` label on it), and the worker's `gc bd close` runs in WSL, where Windows
  `~/.claude` hooks may not reach (bw-jwcu notes, "UNVERIFIED"). So **the city cannot close `U` and nothing in the city can
  bypass verify**: `U` has no path to `Merged` except through Beadweaver's verify and merge.
- Verify runs on Windows against a git branch (verify makes a detached worktree at the branch `HEAD`, conventions.md:288-291).
  The work must therefore arrive as a branch the Windows checkout can see. A rig on `/mnt/c` produced `win.txt` in the
  Windows repo (gas-lifecycle.md:150-151); **UNVERIFIED**: on which branch, and whether the worker's worktree is under the
  Windows tree or in WSL (`~/gas-ex9/city2/.gc/worktrees/worker-1` for a city-scoped agent, :249-250). See follow-up below.

## 4. Failure: `U` is the recovery point

Rule: **`U` wins for spec and terminal state; `C` wins only for execution facts** (session, claim time, outcome). The
bridge is level-triggered like `reconcile.ts` (pure function of the two beads' current state, safe to re-run), not event-driven.

| failure | what the bridge does (design) |
|---|---|
| city store/WSL unreachable (supervisor 8372 or `wsl.exe` fails) | `U` keeps its label; after a bound the bead shows Session lost with a "city unreachable" reason. No `U` data is lost: spec, labels and verify record are in the user's store |
| city store lost for good (distro reset, city deleted; note `gc stop` also *unregisters* the city, gas-lifecycle.md:142, which is not loss) | `gas_city_bead` resolves to nothing: Session lost; the human re-slings, which makes a new `C'` and overwrites the pointer, the old id going into the bead's notes. Unpushed work in the dead worktree is lost; a pushed branch is not |
| crash between creating `C` and writing `gas_city_bead` | an orphan `C` with `bw_origin` set. The bridge's reconcile pass lists city beads with `bw_origin`, adopts one that matches a `U` with a queued label and no pointer, and closes any other as abandoned |
| `U` edited after sling | not propagated; flagged "spec changed since sling" (the snapshot rule), the human re-slings if they care |
| `U` closed, deferred or set aside while `C` runs | the abandon sequence in section 2, then `C` closes with `abandoned` |
| `C` closed but `U` not updated (bridge was down) | next pass sees `closed` and a handoff and does the return copy; the same rule as R1/R4 catching a missed exit |
| `C` reopened/re-claimed by Gas City | ignored; no label change |
| two `C` for one `U` | the pointer is single-valued; the older `C` is closed as abandoned. **UNVERIFIED**: the bridge has no lock, so concurrent cockpits are possible |

## 5. What the read path must expose

Today, per code: one `StorageProfile` per **workspace folder** read from `metadata.json`/`config.yaml`
(src/backend/storageProfile.ts:61), with modes `embedded | local-service | remote-service` (:6). Any `dolt_mode` other than
`server` is classified `embedded` (:70), and the observed city metadata says `proxied-server`, so pointing the existing
detector at a city directory would silently mislabel it. Errors are a fixed union with no city-side kind
(src/backend/types.ts:58). `IssueBackend` (types.ts:33) is the read/write surface views use.

What the Gas City backend must add (**design**; none exists):

1. **A second, read-mostly store, not a second profile of the same kind.** A `CityStore` reached through the supervisor
   (HTTP on `127.0.0.1:8372`, reachable from Windows, gas-integration-surfaces.md section 5) and `wsl.exe --cd <city> -e gc bd ... --json`
   for bead reads. The per-city Dolt port is ephemeral (the city1 Dolt was on 35575 and a scratch one on 37xxx, gas-lifecycle.md:202) and the observed city1/proj1 stores are `proxied-server`, so the cockpit does not connect to
   the city Dolt directly. Latency of the `wsl.exe` path: **not measured**. `127.0.0.1:8372` is only the *machine's*
   default supervisor port; `scripts/gas/setup-city.sh` gives every scratch city its own supervisor on its own loopback
   port, under a per-`GC_HOME` systemd unit, so it never collides with or depends on the shared `gascity-supervisor` unit
   ([bw-ddnm](../decisions/archive/process.md#scratch-cities-run-their-own-supervisor-not-the-machines-gascity-supervisor-unit-2026-10-10-bw-ddnm)).
   The bridge therefore cannot hardcode 8372 for an arbitrary city — it must read the port the target city was actually
   set up with.
   `wsl.exe --cd <city> -e gc ...` execs `gc` directly with no login shell, so it is never on that bare `PATH`
   (confirmed against a real scratch city, bw-fxdj): `gc`/`bd`/`dolt`/`jq` live only in
   `scripts/gas/setup-city.sh`'s own `<target>/bin`, next to (not inside) the city directory, and a login shell
   (`-e bash -lc 'gc ...'`) fails the same way, since that script never writes to `.bashrc`/`.profile`, only to its own
   `env.sh`. Both the read side (`CityStore.status()`) and the write side (`gasCityWriter.ts`, bw-hs8.13, which hit this
   first) go through the same `wslArgs` helper (`cityStore.ts`): a fixed, argument-free `bash -c` script that puts the
   city's own `bin/` on `PATH` before `cd`-ing into the city and exec-ing the real command, with the bin directory, city
   path and command passed as separate argv entries, never string-interpolated.
2. **Join at the model, not in the views.** The dispatch model takes `U` beads plus `C` beads (those with `bw_origin`) and
   exposes city facts as fields on the `U` row (session id, activity, claimed-at, outcome). Views keep seeing `bw-` ids only.
3. **Two read times.** Each store's read carries its own timestamp; the join tolerates skew (a `C` newer than its `U` is
   normal) and shows staleness per store, extending the snapshot staleness the shared read already handles
   ([architecture.md](architecture.md#one-shared-read-bw-bhmc1)).
4. **A distinct failure kind** (`city-unreachable`) beside `unreachable`, so "WSL is off" is not reported as "the Dolt server is down".
5. **Writes to `C` only through the bridge** (create, set metadata, close). The generic `IssueBackend` write verbs stay `U`-only.

## Deviation from v2

[v2](source/technical-design-v2.md) says "The extension host runs inside WSL, next to Gas City" (:385) and assumes one store
(the sling order selects the user's bead directly). The gesb.3 decision puts the host on Windows with two stores, so this page
supersedes that paragraph for the Gas City backend.

## Not established, and follow-ups

- Whether `gc rig add` can be pointed at the user's real repo, which already has a `.beads` directory with a Windows server
  config. **Answered by [gas-rig-adoption.md](../spikes/gas-rig-adoption.md) (bw-vafr): no.** `gc rig add --adopt`, on a
  disposable scratch workspace built to the same shape (`dolt_mode: "server"`, externally-managed), refuses with
  `managed Dolt server unreachable ... refusing to force-reinitialize (data-safety)` even though the server is reachable —
  `--adopt`'s health check expects a store it manages itself (`dolt_mode: "proxied-server"`, as every working rig/city in
  these spikes actually uses), not an externally-run one. So the bridge's city/rig store must always be one `gc`/`bd`
  creates and manages, never this repo's own `.beads`, confirming the gesb.3/gesb.8 avoidance was never optional.
  Same spike also answered the follow-up questions below.
  - Which branch/worktree a worker's commits land on, and whether Windows verify can see them: for a **rig**-scoped agent
    (as opposed to city-scoped), the worker runs directly in the rig's own checkout root — no nested `.gc/worktrees`
    isolation, no feature branch (`mol-polecat-commit` commits straight to the configured base branch by design). For a
    rig on `/mnt/c`, that checkout root *is* the Windows working tree, so a Windows-side `git log` sees the commit
    immediately with no push, pull or bridge step — "visible to Windows" is automatic for this topology, not something to
    build. (A city-scoped agent's worktree still lives purely under WSL `/home`, per gas-lifecycle.md:250; unchanged.)
  - Whether `handoff.js` writes to the city/rig bead from a worker's context: yes, confirmed for both a rig-root cwd and a
    nested city worktree cwd two levels deep — it inherits `process.cwd()` and shells out to whatever `bd` is on `PATH`,
    which is exactly what a `gc`-launched agent's session already gives it. No code change needed for this.
- Bridge build: part of bw-hs8 (this page is its design input).
- Not measured: `wsl.exe gc bd` call latency, the 9p cost of a `/mnt/c` rig (gesb.3 decision, "Not measured").
