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
