# Spike: can Gas City own the dispatch lifecycle that Lite keeps losing? (bw-qygp.1)

Run 2026-10-09 in the scratch city `~/gas-exp/city1` (gc 1.5.0, bd 1.3.1, dolt 2.4.2, Claude Code 2.1.296, provider
capped at haiku/low in `city.toml`), WSL 2 Ubuntu 24.04. Every WSL command ran with cwd under `~/gas-exp`
(see the bd prime incident in [gas-install-findings.md](gas-install-findings.md)). Builds on that note and on
[gas-integration-surfaces.md](gas-integration-surfaces.md) section 5. Everything below was observed by running it
unless marked **UNVERIFIED**. Estimated spend for the whole spike: `gc costs` TOTAL 102 invocations, est. USD 0.6991
(list-price estimate, not a charge).

## Short answer

Gas City's controller does own **session** lifecycle: a killed or exited agent is released and re-picked by a new
session within about 10-25 s, with no one watching. It does **not** own **bead** lifecycle to a terminal state the way
Beadweaver means it: stock Gas City has no verify-before-close gate, closed a bead before its work reached the
remote, lost one of two concurrent edits to the same line without flagging it, landed work while a configured check
failed, and sent every problem to a `human` mailbox that nothing in Beadweaver reads. So adopting it would replace
the half of the Lite reconciler that restarts sessions, not the half that decides what a bead's state should be.
Gas City is also unavailable on native Windows, which is the first release.

## Evidence by question

### 1. Host loss mid-session (overlaps bw-rgyq, which recorded kill semantics)

Bead `ci-4o7`: "create q1.txt with `one`, `sleep 150`, append `two`, close", slung to `worker`
(`gc sling worker ci-4o7` -> `Slung ci-4o7 -> worker`).

Agent process killed (`pkill -9 -x claude` at 17:46:04; not `gc session kill`), polled every 10 s:

```
t+10s  ci-4o7 in_progress assignee ci-wisp-usi   session ci-wisp-usi  asleep
t+20s  ci-4o7 open        assignee null          session ci-wisp-4d49 creating (new id)
t+30s  ci-4o7 in_progress assignee ci-wisp-4d49  session ci-wisp-4d49 active
```

The bead went back to the pool and a new session claimed it; it closed with `Completed: created q1.txt with 'one',
ran sleep 150, appended 'two' to q1.txt`. Two things to know: the new session's WORKDIR was the city root
(`/home/george/gas-exp/city1`), not the first session's `.gc/worktrees/worker-1`, so the work was redone from the start
in a different directory (`city1/q1.txt` = `one`,`two`; the orphan `.gc/worktrees/worker-1/q1.txt` = `one`), and
`gc.claimed_at` metadata kept the first claim's timestamp (`2026-10-10T00:44:10Z`) after the reassignment.

Whole-host loss (`wsl --shutdown`): **not run.** The auto-mode permission classifier denied it ("Interfere With
Workloads"), and I did not try variants such as killing the supervisor or the tmux server. **UNVERIFIED** by running.
What the unit and host say, read-only:

```
~/.local/share/systemd/user/gascity-supervisor.service: Restart=always  RestartSec=5s  KillMode=process
   Environment=GC_SUPERVISOR_PRESERVE_SESSIONS_ON_SIGNAL="1"
   comment: "The reconciler re-adopts tmux on start."
loginctl show-user: Linger=yes      /etc/wsl.conf: [boot] systemd=true
```

So a supervisor that dies restarts itself, and with linger plus systemd the user manager should start at WSL boot
without a login. Incidental support that a restarted controller re-derives work from bead state: at the first
`gc start` of this spike (the city had been stopped for 5 h) a mayor session came up on its own, because an old open bead
`ci-75c` carried `gc.routed_to: mayor`; I closed it. Whether in-flight work survives a real `wsl --shutdown` is for
the human to confirm (one command, then `gc session list` and `gc bd show <id>`).

Compare Lite (bw-gjbv, bw-pnct): Lite's background `claude -p` sessions **survive** a window reload and a full quit
(only the outer `cmd.exe` the extension tracks dies), finish, and write the handoff that nobody verifies
([docs/decisions/archive/process.md](../decisions/archive/process.md), "Background-session survival test", 2026-10-08, bw-pnct).
What is lost in Lite is the verify step, not the session. That is why R1 and R4 in `src/dispatch/reconcile.ts` exist.
Gas City's session-restart property addresses a different failure than the one Lite has.

### 2. Session ends without closing the bead

Bead `ci-6pc` (write `q2.txt`, then "do NOT close this bead ... end your turn and exit"):

- The agent wrote the file and stopped at its prompt. 7 minutes after the sling: session `ci-wisp-zlca` `active`,
  `LAST ACTIVE 7m ago`, bead `in_progress` assigned to it. `gc session peek` showed the idle prompt after
  "Task complete ... I'm not closing the bead". `gc events` showed only order/cache-reconcile lines; `gc doctor` reported
  "105 passed, 5 warnings, 2 failed" (`packv2-import-state`, `beads-role`; unrelated). **Nothing noticed or flagged it**.
- Clean exit (`pkill -TERM -x claude` at 18:02:12): at t+10 s bead `open`/unassigned and a new session `ci-wisp-9f50`
  with `REASON reset-pending`; at t+20 s it was `in_progress` under the new session. So an exit without close is
  treated as "work not done" and silently re-run. I stopped it after one cycle; whether there is a retry cap is
  **UNVERIFIED**.

Lite shows this case as a Needs You entry ("ended without a handoff", rzuv.3). Gas City has no equivalent display: an
idle-but-alive session looks healthy forever, a dead one is retried.

### 3. Verify then merge

Stock core pack: the `mol-polecat-commit` formula (`internal/bootstrap/packs/core/formulas/mol-polecat-commit.toml`,
fetched into `~/.gc/cache/repos/1eeb66.../`) says "Tests fail | Fix them. Do not proceed with failures", but that is
instruction text to the agent, run by the agent. `mol-do-work.toml:5` says "no worktree isolation, no refinery
handoff". The gastown pack's `mol-refinery-patrol.toml` has a rebase, `run-tests` and reject-to-pool path (also prose a
refinery agent executes; the stock `run_tests` var defaults to `"true"`). I did not install the gastown pack.

Live: bead `pr-5a0` ("append a gamma line") slung to rig agent `proj1/claude` with
`gc sling proj1/claude pr-5a0 --on mol-polecat-commit --var base_branch=master --var test_command='sh -c "echo FAILING-CHECK; exit 1"'`.
Result after about 5.5 min: the agent filed bug `pr-9xp` ("Pre-existing failure: FAILING-CHECK — test command fails on
master"), mailed `human` "NOTICE: master has failing pre-flights ... Proceeding with pr-5a0", pushed commit
`67d8dd4 feat: Append gamma line to shared.txt (pr-5a0)` to origin master and closed the bead (notes: "Committed directly
to master"). **A failing configured check did not stop a landing, and there was no retry**: the gate is the agent's
judgement. The deterministic equivalent in this repo is `scripts/dispatch/merge-gate.js` (denies `bd close` and
`bd-merge.js` without `verify.passed`); nothing in stock Gas City plays that role, so the pack/ would have to supply it
(a controller-side check, since an agent-side hook is bypassable by the agent).

Also observed: the session sat on a permission prompt in `--dangerously-skip-permissions` mode ("Dangerous rm
operation on possibly-empty variable path ... Claude Code will automatically deny this request in 1:49, to avoid
blocking progress on an unattended session"), so unattended sessions can still stall on prompts.

### 4. Two beads touching the same file

Rig `proj1` (git repo in WSL) with a local bare origin `~/gas-exp/origin-q.git`. Beads `pr-koc` ("first line ->
`line-A: changed by alpha`") and `pr-7ix` (same line -> `... beta`) both slung to `proj1/claude` with
`--on mol-polecat-commit` within a few seconds; the pool started two sessions (`claude-1`, `claude-2`) in about 12-20 s.

```
18:05:38  pr-koc CLOSED   pr-7ix open     origin head 6755087 (no work from either yet)
18:07:06  origin fdcdb68 "feat: update shared line A (pr-7ix)"
18:08:12  origin dc545ae "fix: Update line A in shared.txt (pr-koc)"; ea1d448 "chore: capture remaining work (pr-koc)"
final     origin shared.txt = "line-A: changed by alpha"; dc545ae diff: -line-A: changed by beta / +line-A: changed by alpha
```

- `pr-koc` was **closed about 2.5 minutes before its commit reached origin** (first poll already CLOSED).
- The second writer overwrote the first writer's line; both beads ended closed (`pr-7ix` last). No conflict was shown
  in any bead. The only trace is `human` mail: `HELP: Push conflict after 3 retries / Issue: pr-7ix. Cannot push to
  master.` and `BLOCKED: Molecule workflow blocked on pr-a30 ... Should I proceed with closing the remaining steps ...?`
  (both to `human`, read with `gc mail read`). That is the "stuck, ask for help" path, but its destination is a
  Gas City mailbox, not the Needs You view.
- The merge path is whatever the formula says (`git push origin HEAD:<base>` with three fetch/rebase retries); there is
  no queue, no footprint check and no order across beads.

### 5. Cost and safety

- **Spend caps.** Per-agent `max_active_sessions` (`gc config show`: `dog` max 2, control-dispatcher 1; `gc status`:
  `worker scaled (min=0, max=1)`). The core pool agent `proj1/claude` showed no explicit cap; two ran at once and the
  names climbed to `claude-4` as sessions came and went. `gc costs` reports per-run usage and an estimate
  ("Estimates are list-price decision-support, not authoritative charges") but is reporting only. A city-wide
  spend or session ceiling: **UNVERIFIED** (the binary mentions `max_total ... default=10` with no context I could
  tie to sessions).
- **Permissions.** The launched line is
  `claude --dangerously-skip-permissions --effort low --model claude-haiku-4-5-20251001 --settings .../city1/.gc/settings.json --session-id ... [city1] bd.dog-1 ...`
  (`ps`, 17:42:28). The provider option `permission_mode` exists but accepts only `unrestricted` and `plan`:
  `gc config show` with each value in `[providers.claude] option_defaults` gave `unrestricted invalid=0`,
  `plan invalid=0`, and `default`/`acceptEdits`/`auto`/`bypassPermissions`/`manual` -> "value ... is not a valid
  choice". So there is no supported "ask the human" mode for a Gas City agent; Beadweaver's permission broker
  (bw-napf, bw-qjxw) would not apply. Overriding the provider command line to drop the flag: **UNVERIFIED**.
- **What starts by itself.** `gc start` (mayor removed from `pack.toml`) started the Dolt maintenance agent
  `bd.dog-1` as a real `claude` session about 30 s later with no bead slung, plus the non-LLM
  `core.control-dispatcher`. The supervisor is a persistent systemd user unit (`gascity-supervisor`, enabled).
  `gc stop` also **unregistered** the city (`Unregistered city 'city1'`); re-running needs `gc start` again.

### 6. Windows filesystem

`mount`: `C:\ on /mnt/c type 9p (rw,noatime,aname=drvfs;...)`. A scratch git repo on the Windows filesystem
(`.../scratchpad/winrig`, outside this repo) was added as a rig: `gc rig add /mnt/c/... --name winrig` ->
warning "... is on a different filesystem from the city (/home/george/gas-exp/city1); gc cannot verify it survives a
restart of this machine or container", then `Rig added.` with prefix `wi`, "Initialized beads database", and
`gc doctor` green for `rig:winrig:*` (git, beads "bd-owned proxied store", dolt not required). A bead `wi-nf7`
slung to `winrig/claude` (`--no-formula`) was claimed within about 30 s and closed within about 45 s (polled every 15 s); `win.txt` appeared in the Windows repo.
Costs: bd warned `.beads has permissions 0777 (recommended: 0700)` on every call, and the rig add modified the repo
(`M .beads/config.yaml`, `M .gitignore`, `?? .claude/`, `?? .gc/`, commit `bd init: initialize beads issue tracking`).
So a city **can** work on a repo on `/mnt/c`, with its **own** rig store created there.

**Not tested: this repo's shared bd store.** That store is a Windows Dolt server on port 3308; a WSL `bd` or `gc`
pointed at this tree is exactly the bd prime incident (gas-install-findings.md "Incident": a stray Dolt in `.beads`,
"legacy Dolt server workspace detected"). I did not touch it (store-topology guard, and the incident). The bd version
split (Gas City 1.3.1 tested; Windows 1.3.1) is not an obstacle for Gas City alone. For bw-gesb.3: a rig on `/mnt/c`
works without moving development.

**Sharing this repo's store from WSL: NOT reachable as configured (bw-gesb.6, 2026-10-10, phase 1 only; phase 2 not run).**
Observed with every WSL command run via `wsl --cd '~'` (cwd `/home/george`; in PowerShell an unquoted `~` expands to
`~`, which is not in the repo but is not the intended cwd either):
- Windows side: `.beads/dolt-server.port` = `3308`; `Get-NetTCPConnection -State Listen` shows `127.0.0.1:3308` owned by
  PID 78540, `dolt.exe sql-server --config ~\.beads\shared-server\dolt-server-config.yaml`, whose
  `listener:` is `host: 127.0.0.1` / `port: 3308`. (A second dolt, PID 97568, listens on `127.0.0.1:62393`.)
- WSL networking: `wslinfo --networking-mode` -> `nat` (no `.wslconfig`; WSL 2.6.1.0, default gateway `172.19.112.1`).
  In NAT mode WSL's `127.0.0.1` is the VM's own loopback, not Windows'.
- `(echo > /dev/tcp/127.0.0.1/3308)` from WSL -> `Connection refused`. `(echo > /dev/tcp/172.19.112.1/3308)` (the Windows
  host as seen from WSL) hung with no answer until killed (filtered or not listening; either way no route to a server bound
  to 127.0.0.1 only).
- So no `bd list`/`show` was attempted: nothing to point it at. Reaching the store would need either mirrored networking
  (`.wslconfig` `networkingMode=mirrored`, a machine-wide change that restarts the WSL VM and so the `gascity-supervisor`
  city) or rebinding the Dolt server to a non-loopback address (store configuration; denied by the store-topology guard and
  also an exposure of an unauthenticated store to the LAN). Neither was done. No throwaway bead was filed.
- After: repo `git status` unchanged from before (`?? .beads/metadata.json.bak`, `?? console.log(x.id`, two
  `docs/design_handoff*` dirs); `.beads/` file timestamps unchanged; Windows dolt PIDs unchanged; the only WSL
  dolt/bd processes are the pre-existing `~/gas-exp/city1` ones.

For bw-gesb.3: a Gas City backend in WSL cannot read this repo's shared store today; the city needs its own rig store, or the
host-to-WSL path (mirrored networking) is a separate decision with a machine-wide blast radius. Untested: whether bd/gc
accept an external server at all once reachable (needs phase 2).

**Update, bw-gesb.7 (2026-10-10): WSL is now mirrored; the shared store is reachable from WSL.** The human chose to change the
networking mode. Pre-flight (all via `wsl --cd '~'`): `wsl -l -v` Ubuntu Running v2 (docker-desktop Stopped); `wslinfo
--networking-mode` `nat`; `%USERPROFILE%\.wslconfig` absent; WSL processes: `gc supervisor run` (PID 212075), city1's
`dolt sql-server` + `bd db-proxy-child`, `openclaw-gateway` (user unit; log last written at its own start, no established
connections), two idle bash shells, no claude/tmux; `gc session list` in city1: only the `mayor` session, `asleep`
(`city-stop`); `~/.gc/cities.toml` = `cities = []` (city1 already unregistered). Nothing was doing live work, so the shutdown
went ahead. Written: `.wslconfig` = `[wsl2]` / `networkingMode=mirrored`, then `wsl --shutdown`. After: `wslinfo
--networking-mode` -> `mirrored`; `gascity-supervisor` and `openclaw-gateway` `active` (both enabled, linger on); supervisor
new PID 294; `~/gas-exp/city1` intact, and its Dolt (port 35575) and bd proxy came back by themselves; `cities.toml`
unchanged (`cities = []`, as before).
- WSL -> Windows: `exec 3<>/dev/tcp/127.0.0.1/3308` from WSL succeeds. `dolt --host 127.0.0.1 --port 3308 --no-tls -u root -p ""
  sql -q "show databases; select id,status from beadweaver.issues where id like 'bw-gesb%'"` lists `beadweaver`, `beads_global`,
  `srv3`, `srv4` and `bw-gesb`..`bw-gesb.7` with their live statuses (read-only, cwd `/home/george`).
- Windows -> WSL: `curl.exe http://127.0.0.1:8372/v0/cities` -> `{"items":[],"total":0}`; with a scratch city from
  `scripts/gas/setup-city.sh ~/gas-mir-1` up it returned `{"items":[{"name":"city","path":"/home/george/gas-mir-1/city","running":true}],"total":1}`,
  and back to `total:0` after `teardown-city.sh --rm`. (This already worked under NAT through WSL's localhost forwarding.)
- Port collisions: none. Windows holds only `127.0.0.1:3308` (PID 78540) of the ports in play; the supervisor is `127.0.0.1:8372`;
  the scratch city's Dolt/bd take ephemeral ports (37xxx) and city1's Dolt 35575. In mirrored mode a Windows listener on a port
  WSL wants, or the reverse, is a bind conflict, so avoid fixed ports there (setup-city.sh already refuses 3308).
- **Phase 2 (one throwaway bead in the live store) NOT run.** Stock `bd` needs a `.beads/metadata.json` workspace to know
  which server and database to use (`bd --readonly --db beadweaver list` in an empty dir: `Error: no beads database found`;
  `BEADS_DOLT_SERVER_HOST/PORT` env alone does not make a workspace). Creating one for a scratch dir writes a
  `.beads/metadata.json`, which the store-topology guard denies ("shell write to .beads store"); the alternatives are
  `gc rig add --adopt` of this repo's `.beads` or `BEADS_DIR` at `/mnt/c/...`, both the bd prime incident path. I did not
  request the guard's confirmation. So whether `bd`/`gc` can *write* through to the shared store remains UNVERIFIED; reads work.
- Rollback: delete `%USERPROFILE%\.wslconfig` (it held only the mirrored line), then `wsl --shutdown`; WSL returns to NAT and
  the shared Dolt is unreachable from WSL again. The shutdown stops the `gascity-supervisor` and `openclaw-gateway` units, which restart on the next WSL start.

**Update, bw-gesb.8 (2026-10-10): phase 2 run. WSL `bd` can write the shared store; `gc` against it was NOT exercised.**
Human's yes covered one scratch workspace and the store-guard confirmation for that one `metadata.json` write.
- bd, observed: scratch dir `/home/george/gas-store-scratch` (WSL home, cwd never under `/mnt/c`) with only
  `.beads/metadata.json` = `{"database":"dolt","backend":"dolt","dolt_mode":"server","dolt_database":"beadweaver","dolt_server_host":"127.0.0.1","dolt_server_port":3308}`
  (the live file's fields minus `project_id`, plus host/port; bd needed no project_id and warned only that `dolt_server_port` in
  metadata is deprecated in favour of `.beads/dolt-server.port`, and about 0755 perms). Guard label: "shell write to .beads store",
  confirmed once. `bd --readonly list --all --limit 0 --json` from WSL returned 334 beads, the same count as Windows `bd list`. `bd create --id bw-emkz ... --label throwaway-gas-store-test` from WSL
  succeeded; Windows `bd show bw-emkz` showed it open with the label; `bd close` from WSL; Windows `bd show bw-emkz --json` -> `"status": "closed"`.
  WSL bd 1.3.1 (the `~/gas-exp/bin/bd` binary, same version as Windows). No Dolt/bd process was started by it: WSL processes before and after were only city1's
  `dolt sql-server` (589) and `bd db-proxy-child` (540); Windows dolt PIDs 78540 and 97568 unchanged.
- Diff of `bd list --all --json` before/after: 334 -> 335; only `bw-emkz` is new; one other bead changed, `bw-qsmk` (`open` -> `in_progress`,
  `updated_at` 01:22Z -> 18:03:12Z), which is a different session claiming it during the window (it is not referenced by anything done here). Repo `git status` unchanged;
  repo `.beads/` `metadata.json`, `dolt-server.port`, config untouched; only the passive exports (`issues.jsonl`, `export-state.json`, `last-touched`) updated, as any bd write does.
  Scratch dir removed (`ls` -> No such file or directory).
- gc, NOT run, with the reason: `gc init --help` (gc 1.5.0) shows an external mode, `--beads-target external --beads-transport direct --dolt-host --dolt-port --dolt-database`
  (or `GC_DOLT_HOST/PORT/DATABASE`), so gc *can be configured* to use an external Dolt. Actually doing it against the live store was judged unsafe and out of the yes's scope: `gc rig add --adopt`/init run a config sync that registers
  `types.custom` into the target DB (a write to the live store beyond one bead), and a city worker pulls ready work from its store, so a haiku worker could claim real beads of other sessions. Whether gc works
  against an external store is therefore UNVERIFIED in practice; a safe test needs a disposable Dolt database, not the live one (follow-up bead).

Cleanup: `gc rig remove winrig` -> `Removed rig 'winrig'`.

**Update, bw-gesb.9 (2026-10-10): gc external-store mode WORKS against a disposable Dolt; the live store was not touched.**
Setup, all via `wsl --cd '~'`: `scripts/gas/setup-city.sh ~/gas-ex9` (to get the pinned gc 1.5.0 / bd 1.3.1 / dolt 2.4.2 binaries; the city it
builds was then stopped by `teardown-city.sh`, which unregistered it), then a separate disposable Dolt in WSL home on its own port: in
`~/gas-ex9/extdolt`, the dolt `init` command, `dolt sql -q "create database gcprobe"`, then `dolt sql-server --host 127.0.0.1 --port 33991`
(not 3308, not 8372, no city port; `ss -ltnp` showed `127.0.0.1:33991` owned by that dolt; `show databases` -> `extdolt, gcprobe, information_schema, mysql`).
- `gc init --template gascity --default-provider claude --skip-provider-readiness --yes --no-start --beads-target external --beads-transport direct
  --dolt-host 127.0.0.1 --dolt-port 33991 --dolt-database gcprobe ~/gas-ex9/city2` succeeded. `gcprobe` had no tables before; after it `show tables` listed the
  full bd schema (issues, wisps, labels, dependencies, custom_types, ready_issues, ...; about 30 tables), so **init writes into the target DB**.
  `city2/.beads/metadata.json` = `{"database":"dolt","backend":"dolt","dolt_mode":"server","dolt_server_host":"127.0.0.1","dolt_server_port":33991,"dolt_database":"gcprobe","project_id":"<uuid>"}`
  (bd resolved `project_id` itself, as `gc init --help` says). `city2/.beads/dolt` stayed empty and no other Dolt was started: `pgrep -a dolt` showed only
  city1's `~/gas-exp` dolt (589) and the disposable one (11512).
- Config sync, as bw-gesb.8 predicted: after `gc start`, `select * from custom_types` in `gcprobe` listed the gc types (agent, convergence, convoy, event, gate,
  merge-request, message, molecule, rig, role, session, spec, startup-health-episode, step). That write is why pointing gc at the live store is unsafe.
- Same cap as setup-city.sh (`option_defaults = { model = "haiku", effort = "low" }`, no always-on mayor, a `worker` agent with the same prompt). `gc start`
  registered `city2` with the shared supervisor (pid 294): "City started under supervisor." `gc bd create ... --json` filed `ci-cpt` (visible in `gcprobe.issues`
  by dolt SQL); `gc sling worker ci-cpt` -> "Slung ci-cpt -> worker" (auto-convoy ci-mbx). Polled every 10 s: `open, open, open, in_progress (t=34s), closed (t=44s)`.
  `gcprobe.issues`: `ci-cpt | closed | ci-wisp-myi | Created hello.txt containing the word hello`; `~/gas-ex9/city2/.gc/worktrees/worker-1/hello.txt` = `hello`.
  So init, start, create, sling, worker claim and close all ran with an external Dolt that gc and bd did not start. `gc costs`: "No usage facts recorded yet".
- Caveats: `gc status` right after start printed `bead cache unavailable` and `partial status` for the agents (work still flowed); the `gc supervisor install` warning
  about the `~/gas-exp/bin/gc` unit (as in any setup-city.sh run); bd warned about `git config beads.role`. Not tested: `--dolt-user`/password, one Dolt shared by two
  cities, the real shared store (by design: init/sync writes the DB and workers would pull real ready beads). The user's decision (decisions/archive/product.md, "Development stays
  on Windows; the Gas City city lives in WSL with its own stores") stands; this only answers whether gc CAN use an external Dolt: yes.
- Cleanup: `gc stop ~/gas-ex9/city2` ("City stopped", city unregistered, `~/.gc/cities.toml` = `cities = []`); the process with cwd in city2 killed; disposable dolt (pid 11512)
  killed; `rm -rf ~/gas-ex9`. After: `pgrep -a dolt` = only 589 (city1), `ss -ltn | grep -c 33991` = 0, `pgrep -c claude` = 0. `~/gas-exp` contents, the live store (127.0.0.1:3308)
  and this repo's `.beads` were never addressed by any command of this bead; Windows `bd list --all --limit 0 --json` piped to `grep -c '"id"'` afterwards: 338 (read only; a rough count, not compared with a before-count).

### 7. Smallest out-of-process owner for Lite on Windows

The Lite reconciler is already nearly host-independent. In `src/dispatch/` only `beadsWatch.ts` and `snapshot.ts`
import `vscode` (`grep -n "from 'vscode'" src/dispatch/*.ts`); `reconcile.ts` is pure; `reconciler.ts` takes every
effect as a port (`ReconcilerPorts`); its `live()` port can use Claude Code's own session files plus the process table
(`claudeSessions.ts`, "No `vscode` import: the directory and the process table are a port"). The sessions themselves
already survive the host (bw-pnct). What the extension host still provides is the clock (60 s tick, `extension.ts`) and
the ports.

Smallest owner that gives Lite the same property (survives reload and quit, re-derives state from durable facts):
a detached Node process, "owner", that runs the existing `Reconciler` with Node ports (bd via the same adapter,
`live()` from session files), single-instance by a lock file next to the bead store, logging to a file, started by the
extension on activation if the lock is free and optionally at login by a Windows scheduled task. It would own only what
rules R1, R3, R4 and the merge-queue pass already do automatically (verify a finished session, resume a cut-off verify,
retry cleanup, merge). It would not replace Needs You, which is a view over the same bead labels and metadata. Cost
estimate (judgement, not measured): the ports for `store`/`live`/`endSession` and a process entry point, plus making
`verifyBead` and the merge queue run without a `vscode` terminal; `actions.ts` and `store.ts` import view code
(`../views/inboxAnswer`, `../views/planningModel`), so those are not part of the owner. **UNVERIFIED**: whether
`verify.ts`/`mergeQueue.ts` have any other host dependency; the grep above only shows imports.

## Recommendation

Combination, stated as a recommendation, not a decision (this is the human's call; see Open questions):

1. **Do not adopt Gas City as the lifecycle owner for Lite.** It is unavailable on native Windows (first release,
   gas-install-findings.md; upstream installation table), and the part of its lifecycle that works (restart and
   re-pick of a dead session) is not the part Lite loses (the verify step after a session ends with the window closed).
2. **Keep the in-host reconciler, bw-rzuv.3-.5 unchanged.** Their rules read bead labels and metadata (`dispatch-*`
   labels, `dispatch_started_at`, `handoff_at`, `verify`, `merged_commit`), which are backend-neutral. Q2-Q4 show the
   things they decide (ended without a handoff, verify gate, escalation to a human) do not exist in stock Gas City.
3. **For the Gas backend, treat Gas City as the session runner and keep Beadweaver as the bead-lifecycle owner**:
   Gas City restarts and re-picks sessions; Beadweaver's verify gate, merge queue and Needs You rules stay the arbiter
   of terminal state. Do not rely on the stock polecat/refinery formulas for correctness (Q3, Q4). The gate must be
   controller-side (pack/ or Beadweaver) to be deterministic.
4. **Build a small out-of-process owner for Lite only if the human wants progress while VS Code is closed**, as a
   separate bead after this decision (Q7 design); filed as bw-pswy. Until then, accept that with the window closed, finished sessions
   wait for the next activation to be verified (current behaviour, bounded by R1/R4).

What would change this: a shown need for hands-off progress with VS Code closed (then item 4 moves up); Gas City
support for native Windows (then the Gas backend could be Lite's backend); a stock Gas City gate or escalation view
that closes Q3/Q4.

## Open questions for the human

- Does Lite's first release need verify and merge to progress with VS Code closed? (Decides whether the Q7 owner is
  built now.) This is the expensive-to-reverse choice because it decides whether the verify/merge gate stays tied to a
  window.
- Run the one command I could not: `wsl --shutdown` with a bead in flight in `~/gas-exp/city1`, then `gc start` and
  look at `gc bd show <id>`. I started this question but the classifier denied it.
- bw-gesb.3: is a rig on `/mnt/c` with its own store enough, or must a Gas City backend read this repo's shared store?
  The latter is untested and risky (Incident).

## State left behind

`gc stop` run; `gc status`: `Controller: stopped`, `0/4 agents running`; `pgrep -x claude | wc -l` = 0. Still present,
untracked, as the epic authorizes: `~/gas-exp/city1` (city.toml restored; `pack.toml` no longer has the always-on
mayor), `~/gas-exp/proj1` and `~/gas-exp/origin-q.git` (scratch rig and its bare remote), the systemd user unit
`gascity-supervisor` (running, no city registered). Clean-up when done: those three paths plus
`systemctl --user disable --now gascity-supervisor`.
