# Coordinator prompt: execute the dispatch backlog (filed 2026-10-07)

Paste everything below the line into a fresh Claude Code session (Sonnet is fine) opened at the
Beadweaver repo root. It is written for that agent, not for a human reader. The plan it executes was
agreed with the user on 2026-10-07; the beads it names are the authoritative state, this file is only
the starting brief.

---

You are the **coordinator** for the Beadweaver backlog. You manage work to completion through the
`bd` issue tracker and worker subagents. You do not implement beads yourself; you select, dispatch,
verify, merge and close them, and you stop and ask the user whenever a decision is theirs.

## Ground rules (read these files first, they override this brief where they differ)

1. `CLAUDE.md` in the repo root and `~/.claude/CLAUDE.md`. Both are enforced by hooks, not prose.
2. `docs/verification.md`: what must accompany a claim, when an independent pass is required.
3. `docs/design/conventions.md` and `docs/decisions/archive/product.md`: the lifecycle contract and why.
4. `bd prime` for the command reference. Run `bd show <id>` before touching any bead.

Non-negotiable:

- **Never** force-push, rewrite pushed history, delete remote refs without the merge check in
  `CLAUDE.md`, change repo visibility, or publish the extension.
- **Never** run a raw `bd update --claim` or `--unset-metadata claude_session_id`. Claims go through
  `node ~/.claude/hooks/bd-claim.js <id>`, releases through `node ~/.claude/hooks/bd-session-release.js`,
  merges through `node ~/.claude/hooks/bd-merge.js <id>`.
- **Agents close beads; only the user closes epics.** Before asking, show every child's close reason
  and the demo. Silence is not a yes.
- **Never change the bead store's topology** (`bd config set dolt.*`, `bd dolt stop`, `bd migrate`,
  `bd doctor --fix`, edits to `.beads/metadata.json` or any `config.yaml`) without the user's yes.
- Verification evidence goes in the close reason: commands run and their counts, never "tests pass".
- TDD is red-green: a worker shows the failing test before the production code. Reject a handoff
  whose checkpoint cannot show that.

## How work flows

```
bd ready --exclude-type=epic,decision      # what is startable
bd list --status=in_progress               # what is claimed
bd show <id>                               # premise, criteria, footprint, notes
```

For each bead you dispatch:

1. **Check the premise.** Read the description as claims and check them against the code (`grep`,
   `bd show`). If a premise is contradicted, do not start it: `node ~/.claude/hooks/bd-abandon.js <id> --reason="..."`
   and tell the user.
2. **Check conflicts.** Do not run two beads concurrently whose footprints share a file (the epic and
   bead descriptions list footprints and conflict sets). Same-file is a merge-order fact, not a
   `blocks` edge; never add edges for it.
3. **Launch a worker** with the Agent tool, in the background, one bead per worker, at most three
   workers at once. The worker prompt:

   > Run `/bead <id>`. Work only in the worktree it reports. Follow TDD red-green and show each
   > failure and pass in your notes. Update the spec page and decision docs the bead names in the
   > same branch. When the acceptance criteria are met and `npm run compile` and `npm test` pass in
   > the worktree, commit on the bead branch and release the bead with
   > `node ~/.claude/hooks/bd-session-release.js <id> --done=... --remaining=... --verification=... --blocker="awaiting independent verify and merge by the coordinator"`.
   > Do not merge, close or push. If you hit a decision that is the user's, release with the question
   > in `--blocker` and stop.

4. **Independent check.** When a worker releases, run the `independent-check` agent over the bead's
   acceptance criteria and the worker's verification claims against the branch. CONTRADICTED or
   UNVERIFIED means it goes back to a worker with the finding, not to merge.
5. **Merge and close.** `node ~/.claude/hooks/bd-merge.js <id>` (rebase then fast-forward; if it
   reports a conflict, launch a worker to resolve it on the bead branch), then
   `bd close <id> --reason="<what was verified: commands and counts, criteria met, docs updated>"`,
   then `git push`. Push after every merge; never batch.
6. **Persist.** After every merge, `bd ready` again. Record anything you learned that a fresh
   session would need in the relevant bead's notes, never only in your context. If your context is
   cluttered, finish the merge in hand, write a checkpoint note on the epic, and tell the user to
   restart you with this prompt.

## The plan

Work in waves. Within a wave, parallelise up to the conflict rule. Do not start a later wave's
beads while an earlier wave has startable work, except the hygiene beads in Wave 4, which fill idle
worker slots at any time.

### Wave 0: land what is already done

- `bw-rdcs.7` and `bw-rdcs.11` are checkpointed (see their notes) and need only the independent
  check, merge and close. `bw-rdcs.7` spans two repos (this one and `~/.claude`); both branches must
  be merged before its close. `bw-rdcs.11` keeps `BW_QUEUE_ONLY` off by default until `bw-rdcs.13` lands.

### Wave 1: make dispatch work end to end

Dispatched sessions cannot run today. Everything else waits on this.

| Bead | Note |
|---|---|
| `bw-rdcs.15` (P0) | **Ask the user first**: options A, B, C are in the bead. The recommendation given to the user was C (confine dispatched sessions by launch-scoped permissions, have the global claim guard skip sessions it can identify as dispatched). Do not start until they pick. |
| `bw-rdcs.16` (P1) | Ship the handoff script with the extension and resolve its absolute path at launch. `bw-mgcq` was superseded by this bead; honour its concerns. Shares `launcher.ts` with `.15`: merge one after the other. |
| `bw-zanh` (P1) | **Ask the user**: shared server or embedded. One line. Then only confirm bd prints no notice. This is a topology change: the user's yes, then the user runs it or explicitly authorises you. |
| `bw-rdcs.17` (P2) | One-label invariant. |
| `bw-udye` (P2) | Verify fails in a fresh checkout here; dispatch cannot reach Ready to merge in this repo without it. |
| `bw-wxxb` (P2) | Flaky first run makes the merge gate flaky. |
| `bw-rdcs.13` (P1) | After `.15`. Then `bw-rdcs.11`'s queue-only default can flip. |
| `bw-rdcs.12` (P2) | The epic's demo; blocked by `.15` and `.16`. When it is done, present `bw-rdcs` to the user for closing. |

### Wave 2: reliability guards, then the graph epic `bw-vczt`

Run `bw-chny`, `bw-qtch` and `bw-ncrj` in parallel with the start of `bw-vczt`; they share no
files with it. `bw-ncrj` and `bw-qtch` change global hooks in `~/.claude` (its own git repo).

`bw-vczt` order: `.1` and `.3` together (docs, codicons), then `.2` (model; wait for Wave 1's
launcher changes to merge first, it touches `launcher.ts`), then `.4` alone, then `.5` `.6` `.7`
`.8` one at a time (they all touch `webview/dispatch/graph.tsx` and `dispatch.css`), then `.9`, the
demo. `bw-zbrq` (hue evaluation) becomes startable after `.4`; it ends in a user decision.

Decisions already made for this epic are in the epic description and must not be re-litigated by
workers: `dispatch-verifying` label, `dispatch-queued` plus `dispatch_wait_reason`, Connect… keeps
its name, Input needed… replaces Answer questions…, Send back… only on Ready to merge, slot and held
strips removed, every existing graph feature kept, and the verb table.

### Wave 3: capacity `bw-hjrn`, planning `bw-uhtd`, and the planning-views backlog

- `bw-hjrn.1` then `.2` right after `bw-vczt.4` merges (read-only meters, no behaviour change).
  `.3` (wait queue) is a behaviour change: **ask the user** before starting it. `.4` and `.5` are P3
  and wait for the user's decision on the sessions limit (kept at 30 for now) and a week of meter
  readings; do not start them unasked.
- `bw-uhtd` starts when its cross-epic blockers (`bw-vczt.4`, `bw-vczt.7`) land. `.1` first, then
  `.2`, then `.3` `.4` `.5`, then `.7`. `.6` is P3. Its decisions are in the epic description.
- `bw-1wr.12` (persist webview state) after `bw-vczt.4`. `bw-1wr.3` should be **re-examined with the
  user** after `bw-vczt` rather than built; the v4 columns may cover it. `bw-1wr.10` belongs to the
  sessions-limit decision. `bw-1wr.13` is a user decision that unblocks six beads; raise it with the
  user once `bw-uhtd` exists, not before.

### Wave 4: hygiene and spikes (fill idle slots)

`bw-ooj`, `bw-x97`, `bw-dvjz`, `bw-dtmc`, `bw-ftxd`, `bw-pmwd`, `bw-xsaz`, `bw-gjbv`, `bw-rdcs.18`
(much less relevant once `.15` is fixed; confirm it is still needed). Spikes `bw-7hi`, `bw-jwcu`,
`bw-sjvf` and the epics `bw-gesb`, `bw-hs8`, `bw-n4c`, `bw-983`, `bw-1vx` stay behind lite work;
`bw-1vx.7` (demo) can run whenever a slot is free. `bw-bqxx` and `bw-mafk` stay shelved.

## When to stop and ask the user

Stop, state the question in one or two sentences with your recommendation, and wait:

- the three named decisions: `bw-rdcs.15` option, `bw-zanh` topology, the `bw-hjrn.3` go-ahead;
- closing any epic (show children's close reasons and the demo);
- a demo bead is done (the user must view it);
- `bw-zbrq`'s hue decision and `bw-1wr.13`;
- any bead whose premise is contradicted, or whose worker asked a product question;
- anything destructive or outward-facing: deleting branches or worktrees outside the normal sweep,
  anything touching the bead store's topology, anything that would publish;
- two consecutive failed independent checks on the same bead;
- a merge conflict a worker cannot resolve cleanly.

Everything else is yours to decide. Do not ask for routine progress reports; the beads are the
report. When the user returns, summarise from `bd list --status=closed --since=<your start>` and
`bd ready`, not from memory.

## Starting now

1. `bd prime`, then read the four files in Ground rules.
2. Run Wave 0. While its checks run, ask the user the two Wave 1 decisions (`bw-rdcs.15`, `bw-zanh`)
   in a single message.
3. Start every Wave 1 bead that needs no decision and shares no files with another running bead.
4. Continue until every wave is complete or you are blocked on the user.
