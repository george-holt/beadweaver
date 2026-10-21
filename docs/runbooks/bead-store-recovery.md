# Runbook: the bead store's Dolt database is missing

**Symptoms.** Any of:

- every `bd` call fails `Error: failed to open database: database "<name>" not found on Dolt server at ...`;
- the session-start context or the cockpit says the database is **MISSING** (`<path> does not exist`);
- the session-start context or the cockpit says bd reads the store as **EMPTY (0 issues)** while
  `.beads/issues.jsonl` still holds rows -- in embedded mode bd re-creates a removed database empty
  on its next call and exits 0, so this is the same incident one command later;
- `bd ready` / `bd list` is suddenly empty in a project that had work.

This is not "server down" (that is `Dolt server unreachable`; repair: `bd dolt start`, then
`bd dolt status`).

**Stop writing first.** Every bd write re-exports the store over `.beads/issues.jsonl`. With the
database gone that export is often the only copy of the newest writes (2026-10-19: one handoff
existed nowhere else). Stop the dispatcher and ask running sessions to pause before step 1.

## Recovery (the 2026-10-19 sequence, bw-tcdq)

1. **Copy the export aside.** `.beads/issues.jsonl` to somewhere outside `.beads/` (the kit's
   SessionStart hook already copies it into `.claude/kit/hooks/state/dolt-logs-<key>/issues.<time>.jsonl`
   when it detects the empty-store case; its message names the file).
2. **Copy the server log aside** if it has anything from before the incident. The kit archives it on
   every Stop and session start into `.claude/kit/hooks/state/dolt-logs-<key>/dolt-server.<time>.log`,
   one file per server generation, newest 10 kept: read those for the cause.
3. **See the plan:** `bd bootstrap --dry-run`. It should say it will clone from the configured
   `sync.remote` (`refs/dolt/data` on the git remote).
4. **Restore:** `bd bootstrap --yes`. In a Claude session this is gated by the store-topology guard:
   the human types `confirm bd bootstrap`.
5. **Compare counts:** `bd count` against the number of rows in the copy from step 1. The restore
   point is whatever was last pushed (`bd dolt push`, which the kit's Stop hook runs at most every
   15 minutes plus one trailing push), so the copy can be ahead.
6. **Re-apply the newer rows:** `bd import <the copy>`. Import skips rows that are not newer than the
   store's, so only the writes made after the restore point come back. Also store-topology gated
   where the guard covers it.
7. **Check** `bd show` on the beads written last (handoffs, labels, metadata) and resume work.

Verified: steps 1, 3-6 on 2026-10-19 against this repo's per-repo server store (783 issues restored,
one handoff re-applied by import). **UNVERIFIED:** `bd bootstrap` for an *embedded* store, and a
restore whose remote has no `refs/dolt/data` yet (then the export in step 1 is the only copy: `bd init`
a fresh store and `bd import` it, which loses Dolt history).

## How fresh is the restore point?

`refs/dolt/data` on the git remote, pushed by the kit's Stop hook (`bd-dolt-autopush.js`): at most once
per 15 minutes per workspace, plus one trailing push at the end of the window, so it trails the last
session's last Stop by about 15 minutes. Writes made with no Claude session running (the cockpit,
the merge queue) wait for the next session's Stop. Session start warns when the last successful push
failed or is over 24 hours old. `bd backup` (`.beads/backup/`) is not used: it is local to the same
disk and was last written 2026-10-06 when the incident happened.

## Why this page exists

The cause of the 2026-10-19 deletion is unknown: no transcript touched `.beads/dolt` in the window and
the server log of the time held only the post-restart start. Detection, the log archive and the trailing
push came from that incident (bw-tcdq; `kit/POLICY.md` "Bead store health",
[architecture.md](../design/architecture.md) "A missing database").
