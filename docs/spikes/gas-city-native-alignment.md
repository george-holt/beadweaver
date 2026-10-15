# Gas City-native alignment: hands-on checks (bw-dtsm)

Hands-on follow-up to bw-dtsm's source-only research (findings in the bead's own design field).
Everything below was run against a disposable scratch city, `~/gas-dtsm` in WSL (own supervisor,
own port; built with `scripts/gas/setup-city.sh`, pins gc 1.5.0 / bd 1.3.1 / dolt 2.4.2 / jq
1.7.1 -- the same pins checked against upstream on 2026-10-09), with a scratch rig `rig1`
registered against a throwaway git repo under this session's own scratchpad directory (a path
under this machine's temp dir, **not** this repo, not `bw-demo`, not `~/.claude`, not the live
store on :3308). Windows-native `bd` used below is this machine's installed `bd 1.3.1
(c1c4b642a)` -- the same build the scratch city pins, so the comparisons are apples-to-apples.
Native Claude Code in WSL is `2.1.296`, logged in, matching the version the scratch city's
agents launch (`claude --dangerously-skip-permissions --effort low --model
claude-haiku-4-5-20251001 ...`, confirmed on the process command line below).

Everything here is disposable and was torn down at the end of the session
(`scripts/gas/teardown-city.sh ~/gas-dtsm --rm`; the Windows-side scratch rig directories were
deleted too). No decision is recorded by this doc -- the bead's own instructions reserve that
for the human -- only a recommendation at the end.

## What this session could not run, and why

Two permission layers blocked parts of the plan outright, and a dispatched session does not seek
a way around either (same stance as bw-jwcu, which hit the first one earlier):

1. **This repo's store-topology guard** (`.claude/kit/hooks/bd-store-guard.js`, PreToolUse hook)
   denies, by literal text match on the Bash command, every `bd init`, `bd dolt start/stop/set`,
   `bd dolt remote` (any subcommand, including `list`) and `bd bootstrap`, and any raw shell
   command that references a `.beads` path, regardless of which store the command targets -- it
   cannot tell a scratch rig from the live one, so it fails closed on all of them (it parses
   through a `wsl` wrapper correctly; it is target-blind, not wrapper-blind). Most of the
   hands-on work below went through `gc`/`bd <read-only-subcommand>` instead, to avoid asking for
   a live confirm mid-session; this is the root cause bw-wxbb was later filed and fixed against
   (the guard now recognizes a non-protected target directory and does not fire at all in that
   case -- not yet merged/installed as of this spike). In a follow-up session the human did
   confirm `bd dolt remote`, `bd init`, `bd bootstrap` and `shell write to .beads store` live
   (`confirm <label>`, each typed standalone in chat per the guard's own instructions), which is
   what let criterion 2's raw push/pull mechanism and criterion 1's Windows-first proxied cold
   start both actually get run (and torn down afterward) -- see sections (1) and (2) below, each
   run against a disposable scratch rig, never this repo's own worktree or the live store.
2. **This session's own auto-mode command classifier** denied `gh repo create` (reason: "Public
   Data-Sharing Upload") and a `bd create` whose description text contained an `rm -rf
   "$VAR"/...` pattern (reason: "Unverifiable Deletion Target") before either left this process;
   separately, in the follow-up session, it denied every attempt to obtain a git credential for
   WSL (`gh auth status`, checking for an SSH key) as "Credential Materialization"/"Credential
   Exploration". The `gh repo create` denial turned out to be session/context-dependent -- the
   same command succeeded cleanly in the follow-up session (see section (6)) -- but the credential
   denials held firm across every rephrasing tried, and were not routed around, per their own
   instruction to stop and let the human decide; the human chose to settle criterion 6 without
   that step. The `rm -rf "$VAR"/...` denial was an attempt to reproduce the known "Dangerous rm
   on a possibly-empty variable path" approval prompt (docs/spikes/gas-lifecycle.md:98) for
   criterion 5's positive case; it was not retried with an obscured pattern, since that is exactly
   the kind of command the classifier is right to
   refuse.

Both are precise, nameable blockers, not vague caution -- the human can unblock either with a
single explicit action (listed in the Recommendation section).

## (1) Windows bd against a proxied rig; a Gas-City-managed server-mode store

**Proxied, already-running: no conflict, confirmed both directions.** `gc rig add` (WSL)
registered `rig1` (a git repo under this session's Windows-side scratchpad, i.e. on `/mnt/c` from
WSL's view) with the default proxied store and started its Dolt proxy. Windows-native `bd dolt
show --json` run from inside that same directory, and WSL `bd dolt show --json` run from inside
it too, both reported the **identical** live connection:
```
{"backend":"dolt","connection_ok":true,"database":"r1","embedded":false,
 "host":"127.0.0.1","port":37691,"shared_server":false,"schema_version":1}
```
Same port both sides -- Windows bd found the already-running proxy (via the metadata it reads
before deciding whether to spawn one) and reused it; it did not spawn a second, conflicting proxy
on a different port. This directly answers the bead's INFERRED hazard ("a Windows bd reading
metadata.json proxied-server may try to spawn its own proxy") for the case where WSL created the
store first: **it does not duplicate the proxy when one is already live.**

**Proxied, Windows-first cold start: confirmed clean, in a follow-up session with the human's live
guard confirm.** Windows-native `bd init --proxied-server --db .beads/dolt` was run as the
genuine first touch on a never-before-existing directory (`--db` forced a local path -- plain `bd
init` on this machine resolves to the pre-existing shared `~/.beads/embeddeddolt` store by
default, confirmed separately and avoided entirely here). Result: a single proxy process spawned,
scoped to the scratch directory's own `.beads/dolt/` (its own `proxy.pid`/`proxy-child.pid`,
`server.log`, Dolt data -- nothing written outside the scratch dir), `bd dolt show --json` reported
`"embedded": false, "shared_server": false, "connection_ok": true` on its own freshly-assigned
port, and a `bd create` wrote successfully. A side finding: a read-only `bd dolt show` after the
proxy process was killed reported `"connection_ok": false` and did **not** respawn it, but the
next write (`bd create`) did, transparently, reusing the same port with no conflicting second
proxy -- so the proxy is not kept alive by mere diagnostics, only by actual use, and self-heals on
the next real command either way. **Confirmed: no duplicate-proxy hazard on first touch either**,
completing the answer section (1)'s already-running case started.

**Gas City-managed server mode: not reachable with the current `gc`.** `gc rig add --help` has
no `--beads-target` / `--beads-transport` selector (those exist only on `gc init`, for the
city's own ledger); a rig is always initialized proxied-local by `gc rig add`. The only way found
to put a *rig's* store into the "legacy" server mode the design doc describes would be a manual
`bd init --dolt-host ... --dolt-port ...` followed by `gc rig add --adopt` -- again a guarded `bd
init`. **UNVERIFIED**; the "Gas City-managed server mode" comparison in the bead's framing may
apply more cleanly to a *city's* ledger (which `gc init` can select into external/direct mode;
bw-gesb.9 already ran that case end-to-end) than to a rig's, which this session could not
establish without the guard's say-so.

## (2) Push and pull of a rig store to a Dolt remote

**Proxied mode: confirmed non-functional, by direct observation, not just by reading the design
doc.** `gc dolt sync --dry-run` against `rig1` (still proxied) returned:
```
dolt lifecycle is owned by bd for proxied scopes; nothing to do
```
This is gc's own sync command declining to act, matching (and now hands-on-confirming, not just
INFERRED-from-source) "proxied mode refuses bd sync... pushing to refs/dolt/data from a proxied
scope is doubtful."

**Raw `bd dolt remote add` / `push` / `pull` (the literal mechanism, non-proxied embedded mode):
confirmed working end to end, with the human's explicit per-action confirmation** (`confirm bd
dolt remote`, `confirm bd init`, `confirm bd bootstrap` -- the store-topology guard's own confirm
mechanism, typed by the user in chat, per `.claude/kit/POLICY.md`). Run against a disposable
embedded-mode rig (pinned `bd`/`dolt` binaries fetched and checksum-verified fresh in WSL, scoped
to its own throwaway `$HOME` so bd's embedded engine could not touch the shared
`~/.beads/embeddeddolt` store -- see the note below on why Windows-native `bd` could not be used
for this at all):
- `bd dolt remote add origin file://<scratch>/remote/scrr` then `bd dolt remote list` -- added and
  listed cleanly.
- A bead created in rig1, `bd dolt push origin main` -- "Push complete."; the remote directory
  afterward holds real Dolt chunk-store content (`manifest`, content-addressed chunk files,
  `.darc` files, 412K), not an empty no-op target.
- A second, *independently* created rig (`bd init --remote file://<scratch>/remote/scrr`, the
  init-time clone path -- not a second `bd init` into an unrelated history, which fails exactly as
  the tool's own error explains: "Local and remote Dolt histories have diverged... no common
  ancestor") pulled 421 chunks and showed the bead created in rig1, byte-for-byte, confirming a
  real round trip rather than a local-only artifact.
- This is **embedded mode only** (`bd dolt show --json` reported `"embedded": true` throughout);
  the proxied-mode *outcome* is separately confirmed via `gc dolt sync`'s own refusal above, and
  this session did not additionally re-run the literal remote add/push/pull mechanics inside a
  proxied scope.

**Windows-native `bd` could not be used for this check at all**, independent of the guard: `bd
init` run directly on Windows resolves its embedded store through a Windows home-folder API that
ignores both `$HOME` and `%USERPROFILE%` overrides (confirmed by setting both and still landing on
the real `C:\Users\<user>\.beads\embeddeddolt`), so there was no way to sandbox it away from the
shared home-level store without the fix this bead already recommends (routing hands-on checks
through WSL-native binaries, as `scripts/gas/setup-city.sh` already does, is not just a style
choice -- for the embedded-engine case it is the only way to isolate Windows `bd` from the shared
store at all).

## (3) One slung bead: counts and store placement

Filed `r1-c10` ("Write hello.txt") directly in `rig1`'s own store, `gc sling
rig1/gc.implementation-worker r1-c10`. Closed in 33s (`open` -> `in_progress` at 17s -> `closed`
at 33s). Direct effect, by store:

- **rig1 store** (`gc bd list --rig rig1 --all --include-infra --include-ephemeral`): 2 beads --
  the work item `r1-c10` (task, closed) and one auto-convoy `r1-2im` (convoy, open). Nothing else.
- **city store** (`bd list` in the city dir, same flags): 1 new **session** bead
  (`ci-wisp-ocq`, labels `agent:rig1/gc.implementation-worker-1,gc:session`) tracking the
  rig-scoped worker's own session -- a rig-scoped agent's session bead lands in the city, not the
  rig.

The city store also held **85 other beads** at that point, but these are *not* an effect of this
one sling: they are the scratch city's own recurring background orders (gate-sweep, dolt-health,
beads-health, order-tracking-sweep x8, nudge-on-route x7, and others -- all `exec`/`order-tracking`
tasks, full breakdown by `order-run:` label captured in this session's transcript), accumulating
on their own cooldown/cron schedules since `gc start`, independent of any bead being slung. The
bead's own INFERRED estimate ("about 10-15 infrastructure beads per slung work bead") measures
something different in this setup: a plain custom `gc.implementation-worker` role (no
`mol-polecat-work` formula) materializes no molecule/step beads at all -- just the convoy, the
work item, and one session bead, i.e. **3 beads total**, not 10-15. That estimate was written for
the gastown pack's formula-based worker, which this scratch city deliberately does not run.

## (4) Exec order on `bead.updated`: timeout, payload/env, tracking bead

Added a scratch order (`orders/dtsm-verify.toml`, `on = "bead.updated"`, `exec =
"$PACK_DIR/assets/scripts/dtsm-verify.sh"`) to the city's own pack; the script dumps its argv,
cwd and full environment, then sleeps 70s.

**Payload/env: confirmed no bead id or event payload is passed**, matching the design doc. The
dumped env has `GC_STORE_ROOT`, `GC_RIG` (empty here -- fired at city scope), `GC_RIG_ROOT`,
`GC_PACK_DIR`, `BEADS_DIR`, `ORDER_DIR`, `GC_ORDER_OUTCOME_FILE`, `BEADS_ACTOR=order:dtsm-verify`,
and generic `GC_*`/`BEADS_*` config -- nothing naming which bead updated or what changed.

**Tracking bead: one `order-tracking` bead per firing**, type `task`, labelled
`exec,order-run:dtsm-verify,order-tracking,order:dtsm-verify,seq:<N>`; `open` while running,
`closed` after, labelled `exec` on success or `exec-failed` on a killed/failed run.

**Timeout: confirmed, by before/after comparison.** With no `[orders] max_timeout` set (default),
two runs completed the full 70s sleep and closed `exec` (tracking beads `ci-wisp-4iv`,
`ci-wisp-59l`). After adding `[orders]\nmax_timeout = "10s"` to `city.toml` and `gc reload`,
seven further runs (over ~20 minutes of this session's other activity) were all killed mid-sleep
-- `gc order run` itself reported `exec failed: context deadline exceeded`, the script's own log
never reached its "done sleeping" line, and every one of the 7 tracking beads closed labelled
`exec-failed`.

**No self-triggering cascade.** A tracking bead's own close is itself a `bead.updated` event, and
the order has no payload filter -- so in principle every firing could retrigger itself forever.
That did not happen: closing a tracking bead did not spawn a new run. Across the ~20 minutes this
order was live, it fired **9 times total**, each time triggered by a genuinely different bead
being updated elsewhere in this session's own work (bead creates, assigns, slings) -- consistent
with "no payload filter" (it cannot distinguish *which* update matters) but **not** a
self-sustaining loop, because `order-tracking` beads are evidently excluded from re-triggering
the orders they themselves were created to track (the same exclusion that keeps them out of
`bd ready`, per the design doc, appears to also cover this).

## (5) `session.pending` detection, and the free-text gap

**Positive case (menu-style approval prompt): not re-run here**, but already hands-on-confirmed
in this repo's own prior spike (docs/spikes/gas-lifecycle.md:98, 2026-10-10): a `bd.dog` session
under `--dangerously-skip-permissions` sat on "Dangerous rm operation on possibly-empty variable
path ... Claude Code will automatically deny this request in 1:49" -- i.e. the tmux
interaction parser does catch this class of prompt, and an unattended session is not stuck
forever (it self-denies on a timer). Reproducing it fresh in this session was blocked by this
session's own command classifier (see above) and was not attempted with an altered pattern.

**Negative case (free-text `AskUserQuestion`): reproduced fresh, and the gap is real.** Filed a
bead instructing the rig1 worker to call its `AskUserQuestion` tool with a three-option color
question and wait for the answer. Watched the city's own SSE event stream
(`curl .../v0/city/city/events/stream`, 90s capture) and polled `gc session list` / `gc bd show`
for the same window: the bead sat `in_progress` the whole time, and **no `session.pending` event
of any kind appeared in the stream** -- only ordinary `bead.updated` events for the session's own
tracking bead (cache-reconcile heartbeats), none of them an interaction-pending signal.
`gc session peek <id>` confirmed visually that the session was genuinely sitting on the question
menu the whole time:
```
● Bead claimed: r1-dpo. I need to ask you a question.
 ☐ Color
Pick a color: red, green, or blue?
❯ 1. Red   2. Green   3. Blue   4. Type something.   5. Chat about this
```
So: free-text/`AskUserQuestion`-style prompts are invisible to Gas City's own pending-interaction
detection, exactly as the design doc's "Gap" line says -- confirmed live, not just read from
source. There is consequently **no auto-deny timer either** for this class of prompt (unlike the
`rm` case above): nothing here would time it out on its own. A human (or anything with API/CLI
access) can still recover it blind, without ever being told it is stuck: `gc session nudge
<id> "1" --delivery immediate` (injecting the literal keystroke into the tmux pane) worked --
the session logged "User answered Claude's questions: ... -> Red", closed the bead, and moved
on. `POST session/{id}/respond` (the documented API path for the *detected* case) was not tried
against this session, since gc never raised the `request_id` that call needs.

## (6) Pinned private-repo pack import

**Settled as: repo creation unblocked; credential wiring deliberately out of scope, by the
human's explicit choice, not a bug.** The original session's `gh repo create --private` denial
("Public Data-Sharing Upload") did not recur in a follow-up session -- the same command succeeded
cleanly (`george-holt/bw-dtsm-scratch-pack-import`, since deleted by the human), so that blocker
was session/context-dependent, not a standing restriction on repo creation itself.

The next step -- `gc import add`/`gc import credential add` cloning that private repo over git --
needs *some* git credential reachable from WSL (where `gc` runs), and every attempt to get one
(checking for `gh` in WSL, `gh auth status`, looking for an SSH key under `~/.ssh`) was denied by
the classifier as "Credential Materialization" or "Credential Exploration". This is a different,
and correct, layer doing its job -- not routed around, per the denial's own instruction to stop
and let the human decide. Offered the human three ways to unblock it (authenticate `gh` in WSL
themselves; name an existing SSH key; or treat this as settled without it); **the human chose to
settle criterion 6 here**, without wiring the credential or completing the pin/bump/`gc import
install` mechanics. **UNVERIFIED**: the actual pinned-import mechanics (`version = "sha:<hex>"`,
re-pin behavior, what a running vs. new session loads) remain untested; what's now confirmed is
narrower -- only that creating the private repo is not itself blocked.

## (7) Unrouted beads untouched across patrol cycles

This scratch city already matches the bead's precondition without extra setup: it has no mayor
and no witness (`setup-city.sh` strips the mayor's `named_session`; this city never imported the
gastown pack, so there is no witness at all) -- the only background activity is the fixed set of
core system orders (gate-sweep, dolt-health, beads-health, order-tracking-sweep, nudge-on-route,
etc., all on 30s-15m cooldowns/events).

Filed two beads in `rig1`: `r1-3g4` (open, unassigned, no routing metadata) and `r1-zyp`
(`gc bd assign r1-zyp human`, i.e. `assignee: human`). Polled both every 60s for 10 minutes
(>15 cycles of the fastest 30s orders, >8 cycles of the 1-minute `order-tracking-sweep`, well
past "several"): `status`, `assignee`, `updated_at` and `metadata` were captured each round.
**Result: untouched, fully.** Across all 10 checks spanning t=0s to t=549s (~9.2 min), both
beads' `status`, `assignee`, `updated_at` and `metadata` were byte-identical to their values at
creation -- `r1-3g4` stayed `open`/unassigned, `r1-zyp` stayed `open`/`assignee: human`, neither
`updated_at` timestamp ever advanced past its creation time. Nothing claimed, routed, relabeled
or nudged either one. Consistent with the design doc's "Mitigation" line (no mayor/witness in
this pack, so none of the LLM-judgment or `doctor --fix` risk paths it names are present) -- now
confirmed by observation, not just by absence-of-component reasoning.

## Recommendation (for the human to decide; no decision entry written here)

**Store mode: proxied, not "Gas City-managed server" (legacy), for the rig store -- with one
real caveat, not two.**
- Proxied behaved exactly as advertised in both directions now tested: an already-running proxy
  is shared without duplication (WSL-first), and a never-touched rig cold-started cleanly by
  Windows-native `bd` also spawns exactly one proxy, scoped to its own directory, with no
  conflict (Windows-first) -- see section (1). `gc dolt sync` correctly declines in proxied mode
  rather than silently doing nothing useful or something unsafe.
- The real, confirmed caveat is sync/remote push, not reachability: proxied rigs cannot push to
  a Dolt remote by `gc`'s own sync command (confirmed above); the raw `bd dolt remote`/push/pull
  mechanism itself was separately confirmed working, but only in **embedded** mode (section (2)),
  not re-run inside a proxied scope. If `refs/dolt/data` promotion/backup over a git remote is
  load-bearing for the Gas City direction, that is the one proxied-mode gap worth weighing against
  server mode's own downsides (fixed port, lifecycle bd/gc must own explicitly) -- not the
  Windows-access hazard the bead's INFERRED note worried about, which this session did not
  reproduce in either direction.
- The true "legacy server-mode rig" case remains genuinely untested (no path found to reach it at
  all via `gc rig add`, not merely guard-blocked -- see section (1)'s original note), so this
  recommendation is made without it.

**bw-gesb.3 (one canonical store per project, U<->C bridge disappears once a project uses Gas
City): no reversal proposed.** Nothing found in this session's hands-on checks contradicts
bw-gesb.3's premise. The one new wrinkle is (3) above: a rig-scoped agent's own session bead
lands in the *city* store, not the rig's -- so "one store per project" is true for the project's
*work*, but the city still accumulates per-rig session/infrastructure bookkeeping regardless.
That is worth noting in whatever doc describes the bridge, but it is not a reason to reverse
bw-gesb.3 on its own.

**Follow-ups to file** (narrow; two of the original four were resolved in a follow-up session
with the human's live confirms, mirroring bw-hs8.1/bw-hs8.2's precedent from bw-jwcu):
- Windows-first cold-start of a proxied rig: **done**. No duplicate-proxy hazard on first touch
  (section (1)).
- Raw `bd dolt remote add`/`push`/`pull`: **done**, for the embedded-mode case -- real round trip
  verified (push then a fresh, independently-created rig pulled 421 chunks and showed the same
  bead; section (2)). Still open: the same mechanics against a proxied or a true
  legacy-server-mode rig, which this follow-up did not additionally attempt.
- Criterion 6: **settled by the human's explicit choice, not fully run**. Repo creation itself is
  confirmed unblocked; the pin/credential/`gc import install` mechanics were not completed
  (blocked by a different, correctly-functioning classifier layer around credential handling --
  see section (6)) and the human chose not to pursue unblocking it further.
- Reproducing the positive `session.pending` case fresh with `POST session/{id}/respond`, now
  that the free-text gap is confirmed and the mechanism for the detected case is understood.
