# Spike: repo adoption and worktree visibility for a Gas City rig (bw-vafr)

Run 2026-10-11, scratch-only (method: never this repo's `.beads`; disposable Dolt stores and scratch
git repos only, cleaned up at the end). Reused the existing shared spike city `~/gas-exp/city1`
(gc 1.5.0, bd 1.3.1, dolt 2.4.2; [gas-lifecycle.md](gas-lifecycle.md)) rather than building a fresh one.
Follow-up to [gas-city-bridge.md](../design/gas-city-bridge.md)'s "Not established" section, which asked:
(1) can `gc rig add` target a repo that already has a `.beads` in managed-Dolt server mode (this repo's
shape) without the bd-prime incident path; (2) which branch/worktree a rig worker commits to, and is it
visible to Windows git; (3) does `scripts/dispatch/handoff.js` write to the city-store bead from a
worker's context. The store-topology guard's one-time confirmation (`bd init`, `dolt init`, `dolt sql
write`, `dolt sql-server`, `shell write to .beads store`, `bd rename-prefix`) was granted by the human for
this session, scoped to disposable scratch stores only; the live store (127.0.0.1:3308) and this repo's
`.beads` were never touched.

## Short answer

1. **No.** `gc rig add --adopt` refuses a pre-existing `dolt_mode: "server"` (externally-managed)
   workspace — exactly this repo's shape — with `managed Dolt server unreachable ... refusing to
   force-reinitialize (data-safety)`, even though the server is reachable over plain SQL. `--adopt`
   expects a store it can itself treat as managed; it is not a path onto this repo's live store.
2. **The rig's own checkout root, directly on the configured base branch — no feature branch, no
   `.gc/worktrees` isolation.** (A *city*-scoped agent, by contrast, does get a nested
   `.gc/worktrees/worker-N` directory — reconfirmed here.) For a rig on `/mnt/c`, that checkout root
   **is** the Windows working tree, so the commit is visible to native Windows `git` immediately, with
   no push, pull or bridge involved.
3. **Yes.** `handoff.js` is store-agnostic in practice: it shells out to whatever `bd` resolves on `PATH`,
   inheriting `process.cwd()`, and `bd` auto-discovers the nearest `.beads` upward from there. Run with
   cwd inside a rig's checkout, it updates the rig's own bead; run from a nested city worktree two levels
   deep, it updates the city's own bead. Confirmed both ways; no Windows-specific code path was needed
   for either — the `bdCommand()` Windows-shim lookup (`handoff.js:201-215`) is simply unused in WSL.

## 1. `gc rig add --adopt` against a pre-existing managed-Dolt server workspace

Built a scratch repo (`~/gas-exp/vafr-q1/repo`) with `.beads/metadata.json` matching this repo's own
shape read directly from `.beads/metadata.json` (`dolt_mode: "server"`, `dolt_database`, no
`dolt_mode: "proxied-server"`), pointed at a disposable `dolt sql-server --host 127.0.0.1 --port 33995`
(never port 3308), via `bd init -p vq1 --server --external --server-host 127.0.0.1 --server-port 33995
--database vafrq1 --non-interactive --role maintainer`. Compare with this repo's actual
`.beads/metadata.json`: `{"database":"dolt","backend":"dolt","dolt_mode":"server","dolt_database":
"beadweaver","project_id":"..."}` — the test workspace is the same shape.

**Without `--adopt`:** `gc rig add ~/gas-exp/vafr-q1/repo --name vafrq1-noadopt` refused cleanly —
`/home/george/.../vafr-q1/repo/.beads already contains a beads store; use --adopt to register it, or
remove ... to reinitialize` — and touched nothing (`metadata.json` byte-identical after, `git status`
clean). So the non-adopt path is safe by construction: it never silently reinitializes an existing store.

**With `--adopt`:** `gc rig add --help` says "Use --adopt to register a directory that already has a
fully initialized `.beads/` directory (must include both metadata.json and config.yaml). For
managed-Dolt rigs, runs an idempotent config sync ... never destructively reinitializes." In practice it
needed two more prerequisites the help text doesn't mention, both satisfied before the real test:
- `config.yaml` must carry an uncommented `issue_prefix:` line. A vanilla `bd init` does not write one
  there (`bd config set issue-prefix` is refused — "cannot be set via 'bd config set'" — and `bd
  rename-prefix vq1` updates the live database but still didn't add the line); it had to be appended by
  hand (`printf "issue_prefix: vq1\n" >> .beads/config.yaml`, under the store-guard's "shell write to
  .beads store" confirmation). Without it: `add: --adopt requires a valid issue_prefix in .beads/config.yaml`.
- `.beads/dolt-server.port` (the file `bd` now treats as authoritative over `metadata.json`'s
  `dolt_server_port`, per its own deprecation warning) must exist and match.
- `--prefix` must be passed explicitly and match the store's real prefix, or `gc rig add` derives its own
  guess from the directory name (`vafrq1` → `va`) and refuses the mismatch: `rig "vafrq1" already has
  bead prefix "vq1" (requested "va")`.

With all three satisfied (`gc rig add ~/gas-exp/vafr-q1/repo --name vafrq1 --prefix vq1 --adopt`), the
command still failed, consistently across two attempts:

```
add: --adopt: rig "vafrq1" already has bead prefix "vq1" (requested "va"); use --prefix vq1 ...   # before --prefix was added
gc rig add: exec beads init: managed Dolt server unreachable while inspecting existing store 'vafrq1';
refusing to force-reinitialize (data-safety). retry once the Dolt server is reachable.             # after
```

The Dolt server *was* reachable the whole time (`ss -ltnp` showed it listening on 33995 throughout;
`city.toml` was never appended with a `vafrq1` rig entry on either attempt, so nothing partial was left
behind). The city's own working rigs (`proj1`, and `city1` itself) use `dolt_mode: "proxied-server"` —
a store `bd`/`gc` started and manages itself — not `dolt_mode: "server"` pointed at an external process.
`--adopt`'s health check appears to require the former; it has no flag analogous to `bd init`'s
`--external` to tell it "this Dolt is managed by someone else, don't expect to administer it directly."

**Implication for bw-hs8:** a repo whose `.beads` already looks like this one's (managed-Dolt, server
mode, externally run) is **not** a drop-in `gc rig add --adopt` target, even on a disposable copy of the
exact same shape. The gas-city-bridge design's assumption that the city/rig side is always a separate
store the bridge creates (never this repo's own) is the only configuration confirmed to work; adopting
this repo's live store directly is additionally blocked by `--adopt`'s own health check, independent of
the already-known bd-prime-incident and store-topology-guard reasons not to try it on the real thing.

## 2. Branch, worktree, and Windows-git visibility for a rig worker

Built a second scratch repo on the **Windows filesystem** (this session's own scratchpad, under
`/mnt/c/...`, not this repo): `git init`, one commit on `master`, a bare `origin` remote (also on
`/mnt/c`). Added it as a plain (non-adopted) rig — `gc rig add /mnt/c/.../vafr-q2-repo --name vafrq2
--default-branch master --allow-ephemeral` (the `/mnt` filesystem triggers the same "cannot verify it
survives a restart" warning as the earlier `winrig` test in gas-lifecycle.md; harmless for a scratch rig).
Filed a bead directly in the rig's own store (`bd create` there, prefix `va`; `gc sling` refuses a
cross-store route exactly as gas-install-findings.md already found: "bead ... prefix \"ci\" ... does not
belong to ... rig prefix \"va\""), then slung it with the worktree-isolating formula used throughout
gas-lifecycle.md section 3: `gc sling vafrq2/claude va-vq2a --on mol-polecat-commit --var base_branch=master`.

`gc session list` while it ran: `ci-wisp-nt8u  vafrq2/claude  active  ... vafrq2/claude-1  WORKDIR
/mnt/c/.../vafr-q2-repo` — the WORKDIR **is the rig's own checkout root**, not a subdirectory. Contrast
with the city-scoped `worker` agent's leftover state in the same city: `~/gas-exp/city1/.gc/worktrees/
worker-1/` holds `q1.txt`, `q2.txt`, `hello.txt` from earlier spikes — a dedicated nested worktree per
session. After the bead closed, `git -C <rig> worktree list` showed exactly one entry, the rig root
itself on `master`; `git -C <rig> log --oneline` showed the new commit (`04c3d07 feat: append line to
shared.txt (va-vq2a)`) directly on `master`, no feature branch. The formula's own description confirms
this is by design, not a bug: `mol-polecat-commit` is "the direct-commit variant ... worktree on
base_branch, no feature branch ... commits directly to base_branch" (its stored description via `gc bd
show`), "for small installations where merge review is unnecessary."

**Windows-git visibility, checked without going through WSL at all** — plain `git -C
"C:/Users/.../vafr-q2-repo" log --oneline` from this Windows session's own Bash tool:

```
04c3d07 feat: append line to shared.txt (va-vq2a)
96b9412 bd init: initialize beads issue tracking
9e41465 init
```

Identical to the WSL-side view. For a rig on `/mnt/c`, "visible to Windows git" is not a separate
property to engineer: the worker's checkout **is** the Windows working tree (same files, same
filesystem, 9p mount aside), so there is nothing to bridge for this topology specifically. This differs
from the city-scoped case (`~/gas-ex9/city2/.gc/worktrees/worker-1`, gas-lifecycle.md:250), which lives
purely under WSL `/home` and has no Windows-side path at all.

**A second, independent finding, surfaced by the same run:** the bead closed (`status: closed,
close_reason: "Closed"`) while the formula's push step was still failing. `gc mail inbox` to `human`
showed four separate escalations across four different sessions (`HELP: Push conflict after 3 retries.
Issue: va-vq2a. Cannot push to master.`) — i.e. the bead got re-picked and retried the push repeatedly
even though it already reported closed. Root cause, reproduced by hand: `git push origin master` from
WSL against the bare origin failed with `fatal: '/C:/Users/.../vafr-q2-origin.git' does not appear to be
a git repository` — WSL's (Linux) git does not translate a `C:`-drive-letter path the way Windows git
does, and `bd init`'s own remote-URL auto-detection had required the origin be written as
`file:///C:/...` in the first place (a bare `C:/...` URL earlier made `bd`'s Dolt-remote sync choke with
`unsupported git dbfactory scheme "git+c"`). Rewriting the same remote as a WSL-native path
(`/mnt/c/Users/.../vafr-q2-origin.git`) made the identical `git push` succeed immediately. This is
orthogonal to question 2's main answer (the commit was visible to Windows git with zero pushes, the
whole time) but is a concrete trap for anything that configures a rig's `origin` to a Windows-style path
and expects a WSL-run polecat to push to it: use a WSL-native path (or a non-filesystem remote) for any
rig the city itself will push from, even when the rig directory is on `/mnt/c`.

## 3. Does `handoff.js` resolve `bd` to the worker's own store?

Read first (`scripts/dispatch/handoff.js:201-222`): every call goes through `bd([...])`, which does
`spawnSync(cmd, [...pre, ...args], {cwd: undefined, ...})` — no explicit `cwd`, so it inherits
`process.cwd()`. On `win32`, `bdCommand()` hunts `PATH` for an npm-installed `bd.cmd` shim and runs its
`bd.js` directly with `node`; on every other platform it just returns `['bd', []]`, i.e. whatever `bd`
resolves on `PATH`. Since `bd` itself discovers its workspace by walking up from cwd to find `.beads`,
the design doc's open question — "whether `handoff.js` is store-agnostic only if it runs in a context
where `bd` resolves to the city store" — reduces to: is cwd inside the right tree, and is some working
`bd` binary on `PATH`. Tested both:

**Rig-scoped** (`cwd` = the rig's own checkout root, `va-vq2a` bead, same rig as question 2, `PATH`
pointed at the WSL-pinned `bd` 1.3.1 — not the Windows npm shim):

```
$ cd ~/gas-exp/vq2repo && PATH=~/gas-exp/bin:~/.local/bin:/usr/bin:/bin \
    node /mnt/c/.../scripts/dispatch/handoff.js va-vq2a vafr-q3-handoff.json
Handoff written to va-vq2a and read back (outcome, summary, tests_touched, handoff, ac_evidence, handoff_at).
```

`bd show va-vq2a --json` immediately after shows every handoff key landed in `metadata` exactly as
written, on the rig's own `va-` prefixed store.

**City-scoped, from a nested worktree two levels deep** (`cwd` =
`~/gas-exp/city1/.gc/worktrees/worker-1`, a leftover worktree directory from an earlier spike bead — the
realistic shape for a city-scoped agent's actual session cwd — targeting a fresh bead `ci-bdp` filed
directly in city1's own store):

```
$ cd ~/gas-exp/city1/.gc/worktrees/worker-1 && PATH=~/gas-exp/bin:~/.local/bin:/usr/bin:/bin \
    node /mnt/c/.../scripts/dispatch/handoff.js ci-bdp vafr-q3-handoff.json
Handoff written to ci-bdp and read back (outcome, summary, tests_touched, handoff, ac_evidence, handoff_at).
```

Both succeeded on the first try, with no Windows-specific code in `handoff.js` exercised at all (`process.
platform` is `linux` under WSL, so `bdCommand()` took the plain-`'bd'` branch both times). **Conclusion:**
`handoff.js` needs no Gas-City-specific change to be store-agnostic; it already is, by virtue of doing
nothing more than inheriting cwd and calling whatever `bd` is on `PATH`. The one real requirement the
design doc should keep: the worker's prompt/launcher must run `node .../handoff.js` with cwd inside its
own worktree (never the Windows repo) and a working `bd` on `PATH` — exactly what a `gc`-launched agent
already gets by default (its session `WORKDIR` is already the rig/city tree, per question 2).

## Unverified / out of scope

- Whether `--adopt`'s health check can be satisfied some other way (a different `dolt_mode`, a flag not
  surfaced in `--help`, a newer `gc`) — not tried further; the two prerequisite fixes (`issue_prefix`,
  `dolt-server.port`) were the only ones discovered, and the remaining failure was reproduced twice.
- Whether a *city*-scoped (not rig-scoped) agent on `/mnt/c` behaves the same as the rig case in section 2
  — out of scope here (city-scoped worktrees were already shown to live under WSL `/home` regardless of
  where the city root is, gas-lifecycle.md:250); not re-tested.
- The push-failure trap in section 2 was fixed by hand for this spike only; no change was made to any
  `pack/` formula or to `gc rig add`'s own remote-URL handling.
- Whether `handoff.js` would need the Windows-shim `bdCommand()` branch for a Windows-native (not WSL)
  worker process talking to a city store over the supervisor HTTP API — out of scope; both tests here ran
  entirely inside WSL.

## State left behind

Everything created for this spike was removed: `vafrq2` rig removed from `city1` (`gc rig remove
vafrq2`), the disposable Q1 Dolt server (port 33995) killed, `~/gas-exp/vafr-q1` and the `vq2repo` symlink
removed, the two bd-proxy/dolt processes `gc rig remove` left running against the removed rig's own
`.beads/dolt` killed by hand (`gc rig remove` does not stop a rig's managed Dolt, same caveat
teardown-city.sh documents for cities), the Windows-side scratch repo and bare origin (this session's own
scratchpad) deleted, and the two city1 test beads (`ci-kh8`, `ci-bdp`) closed. `gc stop` run against
`city1` afterward (unregistered again, matching its state at the start of every prior spike run); only
`city1`'s own long-lived `dolt`/`bd db-proxy-child` pair remained after cleanup, matching the baseline
documented in gas-lifecycle.md. `proj1` and `city1` itself were not modified. This repo's `.beads` and the
live port-3308 store were never touched.
