# Gas City and Gas Town: hands-on install in WSL (bw-nfjx)

Spike run 2026-10-09 in the existing Ubuntu 24.04 WSL 2 distro (31 GB RAM), on scratch
projects only (`~/gas-exp`). Nothing touched this repo's `.beads` and no development was
migrated. Everything below was observed by running it, except where marked *(not run)*.

## Answers

**1. What does a working install need?**

- WSL had `tmux git flock lsof pgrep curl make gcc` but not `jq dolt bd gc gt go brew`.
  `sudo` needs a password, so apt and brew were unavailable. The Windows `bd` is visible
  through `/mnt/c` and `bd` warns about duplicate binaries.
- Upstream release binaries into `~/gas-exp/bin` worked with no sudo: `gc` 1.5.0 (sha256
  checked against the release `checksums.txt`), `gt` 1.2.1, `bd` 1.3.1, `dolt` 2.4.2, `jq` 1.7.1.
  Gas City's docs say bd 1.0.4 minimum, 1.3.1 tested, Dolt 2.1.0 or newer.
- **bd version split.** `gt install` (gt 1.2.1) **fails with bd 1.3.1 and bd 1.2.2**
  (`pending schema migrations alter pre-existing dirty tables`, beads#4566) and **succeeds
  with bd 1.0.4**. Upstream tracks it as gastown#4789: released gt pairs beads v1.0.5 while
  `bd@latest` migrates to schema v53. Gas Town's README says `go install bd@latest`; that is
  wrong for the released gt. So one shared `bd` cannot serve both: Gas City wants 1.0.4+
  (1.3.1 tested), Gas Town 1.2.1 needs about 1.0.x. A Windows bd at 1.3.1 (this repo) cannot
  be assumed to read a gt-created store.
- `gt install` leaves its Dolt server running when it fails (orphan on the `--dolt-port`).

**2. Can each start and hold a bead?**

- Gas City: `gc init` then `gc start` worked. A bead was created in the city (prefix `ci`).
  The supervisor installs a **systemd user service** (`gascity-supervisor`), a persistent
  side effect. `gc start` was blocked until `dolt config --global user.name/user.email` was set.
- Gas Town: `gt install` with bd 1.0.4 worked (`--dolt-port 3308`); a bead was created
  (prefix `hq`). `gt up`, the mayor and `gt rig add` were *(not run)*. Note gastown#4789
  says `gt rig add` births a dirty database.
- The first Gas City trial (`gc sling` to the mayor) stalled because the mayor does not pull
  work; a bead did land through a **worker agent** later (see "Landing a bead"). Gas Town has not
  landed one.

**3. Side by side?** Yes. City and town ran together with separate Dolt servers (city on an
ephemeral port, town on 3308) and no conflict. City: `bd dolt show --json` reports
`shared_server: false`, i.e. a per-city managed server, not bd's shared-server (this answers
bw-jwcu question 1 for that case). Supervisor API listens on 127.0.0.1:8372.

**4. What did upstream docs get wrong or omit?**

- Gas Town README `bd@latest` (above). Gas City needs a Dolt author identity before start
  (reported clearly by the error).
- `gc init --template gascity --default-provider claude` fails readiness in WSL when the only
  `claude` on PATH is the Windows npm shim under `/mnt/c`: "Claude Code: is not installed".
  `--skip-provider-readiness` bypasses it.

**5. Agents in WSL.**

- **Cost trap.** With readiness skipped, the city launched real agents by itself (the mayor
  and a Dolt-maintenance pool) running the Windows `claude.exe` via WSL interop with
  `--dangerously-skip-permissions --effort max`. That spent account quota unprompted.
- A native Claude Code (2.1.296) installs in WSL with the official installer and runs
  (`claude -p` returned a reply). It needs its own login.
- The Claude provider is tunable per city in `city.toml`:
  `[providers.claude] option_defaults = { model = "haiku", effort = "low" }`. The launched
  command line then showed `--model claude-haiku-4-5-20251001 --effort low`. Permissions are
  still bypassed (`--dangerously-skip-permissions`), so keep scratch cities away from real data.

## Landing a bead (second session, same day)

All WSL commands ran with cwd `~/gas-exp` (see "Incident" below).

**Gas City: landed.** Why the first sling stalled: `gc sling` to the **mayor** only routes the
bead (`gc.routed_to: mayor`); the mayor is a conversational coordinator that sits at a prompt
("What's the first task?") and does not pull work. A worker agent is needed:
`gc agent add --name worker`, a short `prompt.template.md` (claim with
`gc hook --claim --drain-ack --json`, do the task, `gc bd close`), then `gc sling worker <id>`.
Result: bead `ci-4sy` was claimed, `hello.txt` ("landed") was written in the worker's own git
worktree (`.gc/worktrees/worker-1/`), and the bead closed with a reason, about 40 s after the
sling, on `claude-haiku-4-5` at low effort. Gotchas: `gc sling` refuses a **cross-store route**
(a bead filed in a rig store cannot go to a city-scoped agent): file it in the city store;
rig-scoped agents are defined in pack config, not by `gc agent add`.

**Gas Town: not landed.** With bd 1.0.4 and a capped default agent
(`gt config agent set cheap-claude "claude --model haiku --effort low --dangerously-skip-permissions"`
then `gt config default-agent cheap-claude`):
- `gt install` and `gt rig add proj2 file:///...` worked. 
- **Prefix mismatch:** the rig config and the town's `routes.jsonl` say prefix `pr`, but the
  rig's own bd database used `proj2`. Beads created in the rig (`proj2-aqx`) were not routable
  and `gt sling` said "not a valid bead". `bd config set issue_prefix` is refused; `bd
  rename-prefix pr-` inside the rig fixed it.
- `gt sling pr-aqx proj2 --merge=local` then reported "Created polecat: rust ... session start
  deferred. Warning: daemon is not running", failed to nudge the witness (no tmux pane), and
  created a convoy; it stopped on an error whose text I did not capture.
- `gt daemon start` immediately started four LLM agents unprompted (deacon, boot, mayor,
  refinery; all on the capped model), but `gt polecat list proj2` showed **no polecats** and
  the bead stayed open for 100 s with no `hello.txt`. I ran `gt down` (stops everything cleanly,
  including Dolt) rather than keep spending quota. Cause of the missing polecat not found.

## Incident (for anyone repeating this)

Running `claude -p` in WSL with the bw-nfjx worktree as cwd fired the project's SessionStart hook
(`bd prime`) under a WSL-native bd 1.3.1. That started a Dolt server and a local `dolt/` store inside
the worktree's own `.beads`, after which `bd` in the worktree failed with "legacy Dolt server
workspace detected" while the shared store (and other sessions) were fine. Fixed by stopping that
server and moving the six untracked artifacts (`dolt/`, `dolt-server.*`) out. **Always `cd` to
`~/gas-exp` (or use `wsl --cd ~`) before any WSL tool.** Also: the scratch town must not use port
3308, which this repo's Windows Dolt already holds (used 3399 the second time).

## Not tested

Gas Town landing a bead via a polecat; local models in WSL; Gas City on Windows (unsupported
upstream); `gt up` as a whole; anything using this repo's store.

## Recommendation

- **bw-gesb (WSL migration) is not a prerequisite for experiments.** Stock Gas City and Gas
  Town both install and start in WSL without moving development there. Reword or drop the
  bw-hs8 -> bw-gesb dependency, and plan bw-gesb only once a bead has landed through stock
  Gas City.
- **Decide the bd story before building Gas Town support (bw-vshv).** The bd split is the
  real constraint: Gas Town 1.2.1 needs about bd 1.0.x, Gas City tests 1.3.1, and Beadweaver
  docs baseline 1.2.2 / installed 1.3.1.
- **bw-gesb's gate is met in miniature:** one bead landed through stock Gas City in WSL, so plan
  bw-gesb with real knowledge (worker agent needed, cross-store routing, capped provider).
- **Next experiment:** find why Gas Town spawned no polecat (start with `gt up` as a whole and
  `gt polecat list`, and the sling error I did not capture), still with bd 1.0.4 and the capped agent.
- **Clean up** the scratch environment when done: `gascity-supervisor` systemd user unit,
  town1 Dolt server, `~/gas-exp`.

## Gas Town, why no polecat and one bead landed (bw-ftff, 2026-10-10)

Fresh town `~/gt-ftff` in WSL (not `~/gas-exp`; the machine's gascity-supervisor was untouched), gt 1.2.1,
bd 1.0.4, dolt 2.4.2, native claude 2.1.296, agent `claude --model haiku --effort low
--dangerously-skip-permissions`, Dolt on 3399 (3308/8372 never used), WSL mirrored networking. Binaries were
copied from `~/gas-exp` (bd 1.0.4 tarball sha256 `643e602e...127eb05` matched upstream `checksums.txt` of
v1.0.4; dolt matched the pin in `scripts/gas/setup-city.sh`; the gt 1.2.1 tarball sha256 `cc81f0a5...3e5`
could NOT be checked because gastown v1.2.1 serves no `checksums.txt` at that URL: UNVERIFIED against
upstream). Most output was teed to `~/gt-ftff/logs/*.log` (local to the WSL box, not in git). Some
observations were seen only in the live command output and were not saved to a log; those are marked
*(live output only)*. The independent check found no saved log for them, so treat them as one observer's
report, not re-checkable evidence (the town was torn down; the experiment must be rerun to re-check).

**Verdict: gt can land a bead on this setup, but only after three workarounds, none of which is a gt
setting.** Bead `pr-9os` was closed by polecat `obsidian` (haiku/low): `hello.txt` containing `landed\n` was
committed as 686365b on `polecat/obsidian/pr-9os@mv2ua0uq` (`--merge=local` keeps it on that branch, not on
`main`, by design). Observed: `bd show pr-9os` -> `CLOSED`, `gt polecat list proj` -> `obsidian idle`.

**Q2. The uncaptured sling error.** `gt sling <bead> proj --merge=local` fails at "Auto-applying
mol-polecat-work" with `{"error": "'pr-18k' not found (not an issue ID or formula name)"}` twice, then
`Formula instantiation failed, rolling back spawned polecat obsidian ... Cleaned up orphaned polecat`. So the
earlier "Created polecat: rust" was **rolled back**, which is why `gt polecat list` showed none: there was never
a surviving polecat. Root cause, isolated by changing one env var at a time on gt's exact command line: gt runs
`bd mol bond mol-polecat-work <bead> --json --ephemeral ...` with `BEADS_DOLT_DATA_DIR=<town>/.dolt-data` (a
shim recorded cwd=rig and `BEADS_DIR=<rig>/.beads`; the full env list is in `gt-bd-env.txt`, which includes
`BEADS_DOLT_DATA_DIR`). Hypothesis: **with that variable set, bd 1.0.4's `mol bond` cannot find the bead**.
Evidence: *(live output only)* a one-variable-at-a-time loop over gt's 14 env vars on a `--dry-run` bond gave
`notfound=1` only for `BEADS_DOLT_DATA_DIR` (0 for the other 13); `bd show`/`bd list` with the variable still
work (`15-datadir-hypothesis.log`); a real bond run by hand from the rig without the variable worked
(`13-real-bond.log`, `pr-wisp-*` children). Caution: `11-bond-debug2.log` also shows the bond failing from the
town cwd and working with `BEADS_DIR=<rig>`, so cwd/BEADS_DIR matter as well; the DATA_DIR-only causation rests
on the unsaved loop. The same not-found error appears in a rig whose prefix equals its database name (rig `qq`,
`15-datadir-hypothesis.log`), so it does not depend on the Q3 mismatch. Workaround (experiment only, not a gt
change): a `bd` shim earlier on PATH that unsets `BEADS_DOLT_DATA_DIR` when the first argument is `mol`. Note
`12-`/`14-sling-shim*.log` ran with a log-only shim and still failed; the success is `18-sling-up.log` (shim
with the unset): `Formula wisp created`, `Formula bonded`, `Work attached to hook`, `Starting session`. That run
changed two things at once from the failures (the unset shim and `gt up` first), so which one fixed it is not
cleanly isolated by the logs; the unsaved loop points at the shim.

**Q1. Does `gt up` start the polecat where `gt daemon start` did not?** No, and the question was mis-posed:
the daemon was never the blocker. Without the Q2 workaround, `gt sling` rolls the polecat back regardless of
whether the daemon is up (the "Warning: daemon is not running" line disappears after `gt up`; the bond error
does not). `gt up` itself works: daemon, Dolt, deacon, mayor and a witness and refinery per rig (nine tmux
sessions on the `-L town-<hash>` socket; plain `tmux ls` shows none, so a default-socket check looks empty).
With the Q2 workaround the polecat was created and its session started under `gt up`. Not tested: whether
`gt daemon start` alone would also start it once the bond works (UNVERIFIED).

**Two more blockers after the bond, both unattended-run problems.**
- *Claude's folder-trust dialog.* The mayor and refinery (`20-agent-panes.log`) and the polecat sat on
  "Is this a project you created or one you trust? ... Yes, I trust this folder" because
  `--dangerously-skip-permissions` does not skip it in a never-seen directory. So the "four LLM agents started"
  in bw-nfjx were most likely idle at that prompt, not working (UNVERIFIED for that run; observed for this
  one for the mayor, refinery and polecat). I accepted it for the polecat only with
  `tmux -L <socket> send-keys -t pr-obsidian Down` then `Enter`. gt did not accept it. Pre-trusting the paths in
  WSL's `~/.claude.json` is an untested alternative.
- *`gt done` refused*: `Error: cannot complete: uncommitted changes would be lost` plus
  `auto-commit: git commit failed`. The polecat's worktree had untracked `.beads/ .claude/ .runtime/
  CLAUDE.md`, which gt itself creates; the scratch origin repo had no `.gitignore`. After appending those four
  patterns to the rig's `.repo.git/info/exclude` (the edit itself is not in a saved log), `gt done` succeeded (witness notified, bead closed). A real
  project repo may or may not already ignore them; UNVERIFIED for a repo that does. The exact reason the
  auto-commit exits 1 was not captured (a manual `git commit --dry-run` showed only untracked files).
The polecat did the work in 1 m 18 s on haiku/low and filed an escalation about the `gt done` failure by itself.

**Q3. Is the prefix mismatch a `gt rig add` bug, and does `--prefix` help?** It is a gt 1.2.1 x bd 1.0.4
incompatibility, reproduced, and `--prefix` does **not** fix it. `gt rig add proj` prints `Initialized beads
(prefix: pr)` then `Warning: Could not set issue_prefix on rig database: ... issue_prefix cannot be set via 'bd
config set'` (bd 1.0.4 refuses the call gt makes); the rig's `.beads/config.yaml` says `prefix: pr` but the
Dolt database is named `proj` and beads are created as `proj-xxx`. `gt rig add projb --prefix pb` behaved the
same (`config.yaml` `pb`; *(live output only)* `bd list` in the rig showed `projb-d30`; the saved log shows only
`pb-projb-witness` agent beads), and `gt doctor --fix` reports but does not repair the
`database-prefix` warning. Running `bd rename-prefix pr-` inside the rig fixed it (`Renaming 3 issues from prefix
'proj' to 'pr'`); it is a required step after every `gt rig add`. A rig named the same as its prefix (`qq`) avoids
the mismatch but then fails `Could not create agent beads: ... prefix mismatch: database uses 'hq-'` for the
witness and refinery beads (a second defect, not investigated).

**Q4. Landed.** Sequence that worked: `gt install ~/gt-ftff/town --dolt-port 3399 --git`; set the capped
agent; `gt rig add proj file://...`; the prefix rename in the rig; `gt up`; file a bead in the rig;
`gt sling pr-9os proj --merge=local` (with the bd shim); accept the trust dialog; wait ~80 s; `gt done`
(with the exclude entries). Steps outside gt: the shim, the trust key presses, the exclude entries.

**bd 1.3.1 (optional variable): inconclusive, not a clean test.** Pointing bd 1.3.1 at the same 1.0.4-schema
store with the same env: `mol bond --dry-run` -> `'qq-cqh' not found as issue or formula`, but so does
`bd show qq-cqh` (`34 schema migration(s) pending ... not auto-applying`, `Issue qq-cqh not found`), so the
failure is schema mismatch, not evidence about the bond bug. A real test needs a store gt created under 1.3.1,
which `gt install` cannot do (gastown#4789, above). UNVERIFIED.

**Other observations.** `gt down` stopped Dolt, daemon, mayor, deacon, witnesses and refineries but left the
polecat tmux session and its `claude` process running; `tmux -L <socket> kill-server` was needed. A warning
`no route found for prefix "gt-" (bead gt-rig-proj)` appears on every sling (harmless here). A `bd` shim that
captures stdout into a variable makes gt's Dolt health check loop (my shim bug); a pass-through shim is fine.

**Teardown (verified):** `gt down` plus `tmux -L town-4bc06b kill-server`; afterwards `ps` showed no
claude, dolt, tmux or gt process from the town, nothing listened on 3399, and the gascity-supervisor and
city1 processes were untouched. `~/gt-ftff` is left on disk (logs); delete it when no longer needed.

### Revised recommendation

Gas Town 1.2.1 with bd 1.0.4 is workable for a landing but not turn-key: an adapter that dispatches through
`gt sling` (bw-n4c) needs the bd `mol bond` data-dir bug fixed or shimmed, a pre-trusted-folder step, and a
prefix rename after `gt rig add`. Reporting these upstream (gastown/beads) is a human action; see the
follow-up bead recorded under bw-n4c.

## Gastown pack on Gas City, hands-on at last (bw-acuy, 2026-10-13)

Follow-up from bw-n4c.2 (2026-10-13): every finding above tested either standalone `gt` (this doc,
"Gas Town" sections) or the generic `gc init --template gascity` (above) -- never the actual **Gastown pack
running on Gas City** (`gc init --template gastown`), which is the route [bw-vshv](../decisions.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-2026-10-10-bw-vshv)
decided on and which bw-hs8 is meant to build against. This spike closes that gap. Full transcript:
[gastown-pack-on-gas-city.log](gastown-pack-on-gas-city.log). Scratch dir `~/gas-acuy` in the same WSL distro
as the other spikes on this page, pinned binaries copied from `~/gas-exp/bin` (gc 1.5.0, bd 1.3.1, dolt 2.4.2,
jq 1.7.1, the same versions `scripts/gas/setup-city.sh` pins), torn down and removed at the end
(`scripts/gas/teardown-city.sh ~/gas-acuy --rm`; verified no process or directory left).

**1. Permission mode: confirmed, and the hypothesis from reading source only was wrong.** None of
mayor/witness/refinery/polecat's `agent.toml` sets `permission_mode` (verified again here, pack version
`sha:33d3a430a67d1782ad364556cb566bdb01d0afe3` -- same conclusion as reading source, so that part held up).
But the absence of an override does **not** mean Claude's builtin auto-edit mode, as the bead's premise
guessed: it falls through to Gas City's own base default for the builtin `claude` provider, which is full
permission bypass. Observed on the actual command line (`ps aux`), in the city's own event log
(`.gc/events.jsonl`), and in Claude Code's own status line inside the tmux pane (`⏵⏵ bypass permissions on`),
for all three roles that ran (mayor, witness, polecat): `claude --dangerously-skip-permissions --effort low
--model claude-haiku-4-5-20251001 ...`. This is consistent with -- not a new risk on top of -- what bw-nfjx
and bw-ftff already found for the generic template and for standalone `gt`: every Gas City/Gas Town route
tested in this project so far runs agents with permissions fully bypassed. Any Beadweaver UI that surfaces
"how is this agent allowed to act" needs to say so regardless of which of the three routes a city uses; it is
not something the Gastown pack changes for the better or worse.

**2. One bead landed through the pack's own roles, mostly.** Registered rig `proj1` (`gc rig add`, prefix `pr`
derived cleanly -- no bd-version/prefix bug here, that was specific to `gt` x bd 1.0.4) with the pack applied
automatically from `city.toml`'s `[defaults.rig.imports.gastown]` (no `--include` needed). Filed `pr-168`;
the always-on witness (`proj1/gastown.witness`) worked through its own patrol wisp over about 2 minutes of
real time on haiku/low, routed the bead to the polecat pool, and polecat `furiosa` claimed, did the work and
closed it in 20 seconds flat (`started_at` to `closed_at`). Verified directly in the polecat's own worktree:
a real commit (`07ea63b`, `hello.txt` containing `done`), not just a status flip. **Caveat:** that commit
landed on the polecat's own branch (`gc-gastown.furiosa-<hash>`), not merged to `master` -- the scratch rig
had no `origin` remote, and the polecat's own "done sequence" gates the push-and-refinery-handoff step on a
successful `git push`. The bead closed anyway with no `halt_reason` captured; exactly why is UNVERIFIED (not
re-checked before teardown). Refinery itself never spawned in this run -- with nothing pushed, there was
nothing for it to pick up, so the chain tested is mayor(idle)/witness/polecat, not the full four roles. A
rig with a real remote is a natural next spike if the refinery leg specifically needs proving before
building against it.

**3. A real gotcha, not pack-specific but hit by following `gc`'s own docs literally.** `gc start` registers
with "the machine-wide supervisor" (`gc`'s own words) unless `GC_HOME` is exported first. Doing `gc init
--template gastown` / `gc start` by hand the first time (no `GC_HOME`) silently registered against the
*already-running* supervisor unit owned by `~/gas-exp`'s `gc` binary -- `gc cities` showed no collision only
because nothing else happened to be registered to it at that moment. `scripts/gas/setup-city.sh` already
avoids this (per-city `GC_HOME`, its own systemd unit), and this confirms why, now specifically for
`--template gastown` rather than only `--template gascity`. A newcomer following gastownhall/gascity's own
README (which has no notion of Beadweaver's scratch-isolation convention) has no reason to know this.

**4. WSL vs. a remote Linux host over SSH+tmux: stay on WSL, decided here for this and near-term Gas City
work.** Every friction point hit in this session and the two before it (`MSYS_NO_PATHCONV=1` needed from Git
Bash, `wsl --cd ~` not reliably landing in `$HOME`, the cwd-under-`/mnt` hook-firing trap, the shared-supervisor
gotcha above, one `wsl` VM startup timeout that cleared on retry) is Windows/WSL interop friction, not
anything specific to the Gastown pack or fundamental to Gas City -- and every one of them already has a
workaround, several already encoded in `scripts/gas/*.sh` and `docs/testing.md`'s "Clean-machine
prerequisites". A remote host would trade this for a new, currently nonexistent, dependency (a machine to
provision and keep patched, SSH credentials to manage, its own egress/network setup) to solve a problem that
is a one-time, now-scripted setup cost, not a per-session one. Nothing found in this spike or bw-n4c.2 is a
reason WSL cannot keep running Gas City; `scripts/gas/setup-city.sh` plus this page's safety rails are the
reproducible path. **Revisit if:** WSL's own reliability (not path-translation friction, actual uptime --
e.g. agents needing to survive the laptop sleeping or rebooting across a multi-day dispatch) becomes the
limiting factor, which is a different question from the interop friction this spike and bw-n4c.2 catalogued.

**Verdict.** The Gastown-pack-on-Gas-City route has no blockers of its own: it installs the way `gc --help`
documents, the pack applies to a rig automatically, and a bead lands through witness-then-polecat in under a
minute of real agent time. The one fact bw-hs8's children must be planned around is #1 above (permission
bypass is the Gas City base default, not something the pack changes), which is already true for every other
route this project has tested -- so it changes nothing about *whether* to build bw-hs8, only confirms what to
document about it. The refinery leg and a real (non-scratch) remote are the one open thread this spike left
for a follow-up, not a reason to hold up planning.
