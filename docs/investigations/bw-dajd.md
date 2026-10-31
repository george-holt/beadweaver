# bw-dajd: queue re-verify failure on bw-zwmx.4 that the session could not reproduce

**Cause.** The 08:22Z re-verify ran all 3948 tests green and the extension host exited 0, then
`src/test/runTest.ts` failed on the sealed-run leak check:
`test run changed the real machine (1): modified ~\.beads\last-touched`, so
`npm test` exited 1 with zero failing tests (verify log
`.git/beadweaver/verify-logs/bw-zwmx.4/2026-10-31T08-22-31-157Z.log`, lines 5763, 5792, 5796-5802).
`scripts/test-env.js` `snapshotLeaks` compares size and mtime of every file directly in `~/.beads`;
`last-touched` is rewritten by any `bd` command in any concurrent session, so a verify that overlaps
one fails. The passing 08:14Z run (same 3948, exit 0) simply had no `bd` call land in its window.

**Not determined.** The "97 failing" in the queue's event: `verify.ts` `counts()` sums every
`<n> failing|failed` in the output, but the saved log has no such text. The earlier "exit -1"
at 08:08Z is also unexplained (its saved log is compile-only, exit 0).

**Fix.** bw-vafg: exclude bd-owned volatile files from the leak check's stats.
