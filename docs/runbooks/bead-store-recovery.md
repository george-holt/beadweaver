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

## The push fails with an integrity-check (fsck) timeout

**Symptom.** `bd dolt push` (or the kit's automatic push; session start says "the last automatic Dolt
push FAILED because bd's pre-push integrity check (dolt fsck) timed out") prints `pre-push integrity
check timed out`. Seen 2026-11-04 on a 1.9 GB store (bw-usxe). The kit now runs its push with
`BEADS_FSCK_TIMEOUT=8m` (kept if already set), so this means the store is bigger or slower than that.
Store size and fsck time follow commit count, not data (bw-vctn); the cause of the growth was bw-kszn.

Three different failures look alike. Check which one you have:

1. **Integrity-check timeout** (this section's message). Shrink the store with a server-side GC, then retry.
2. **Transfer timeout.** The message is `unknown push error; connection was closed`, bd's transfer timeout
   (5m) is in `.beads/dolt-server.log`. A GC does not fix it: the backup on origin (`refs/dolt/data`) had
   grown to 1,653 MB of old table files no push removes, and every push copied all of it
   (2026-12-02). Rebuild the remote (steps in bw-ehyg.4's notes; the backup went to 8.7 MB and the push
   to default timeouts). `BEADS_CLI_TRANSFER_TIMEOUT` is its override, but raising it only hides the growth.
3. **The `DOLT_CLI_PASSWORD` trap**, below: a push (or a `dolt` call) that fails for a password reason.

**Fix for the fsck timeout.**

1. **Garbage-collect through the running server.** `bd sql` disconnects after about 10 s and the server
   cancels a full GC, so connect with the dolt client instead. Take the port from `bd dolt status`:

   ```
   DOLT_CLI_PASSWORD='' dolt --host 127.0.0.1 --port <port> --no-tls --user root --use-db beadweaver sql -q "CALL DOLT_GC('--full')"
   ```

   2026-11-05 freed about 240 MB of 1,346; 2026-12-02 took the database from 2,928 MB to 75 MB and fsck
   from 15.3 s to 1.3 s. Run it with no writers (stop the dispatcher), and give it minutes.
2. **Clear `DOLT_CLI_PASSWORD` from the shell afterwards** (the trap). Step 1 sets it empty for that one
   command; if it stays exported in the shell (`export DOLT_CLI_PASSWORD=`, or `$env:DOLT_CLI_PASSWORD` in
   PowerShell), `bd dolt push` fails with `When a password is provided, a user must also be provided`.
   Unset it (`unset DOLT_CLI_PASSWORD`; `Remove-Item Env:DOLT_CLI_PASSWORD`) before step 3.
3. **Retry the push.** `bd dolt push`. If the check still times out, give it longer once:
   `BEADS_FSCK_TIMEOUT=15m bd dolt push` (worked 2026-11-05; the format is a Go duration). If it now fails
   with the connection closed, you have failure 2.
4. **Confirm** the next session start no longer warns, and `bd dolt push` prints `Push complete.`

**Verified:** steps 1-3 on 2026-11-05 and 2026-12-02. **Not verified:** that the 8m the kit sets is
enough for any given store; that is a guess from the 15 minutes that worked once.

## Why this page exists

The cause of the 2026-10-19 deletion is unknown: no transcript touched `.beads/dolt` in the window and
the server log of the time held only the post-restart start. Detection, the log archive and the trailing
push came from that incident (bw-tcdq; `kit/POLICY.md` "Bead store health",
[architecture.md](../design/architecture.md) "A missing database").
