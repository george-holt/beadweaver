# Store compaction

*(built, bw-dsca; epic bw-kxaq)* How an old bead store is kept small: the user runs **Beadweaver: Compact
store…**, confirms, and Beadweaver squashes the Dolt history and overwrites the backup. Nothing runs on its own.

## What it does

`bd compact --days 7 --force` squashes every Dolt commit older than 7 days into one and runs a full Dolt GC.
Beads and comments are untouched; only history goes. The store's size and its integrity-check time follow the
commit count (bw-vctn: 1,561 MB at 69k commits, 336 MB after a compact), so a compact is what keeps a long-lived
project's store behaving like a new one. Code: [src/dispatch/storeCompaction.ts](../../src/dispatch/storeCompaction.ts).

## Why it is manual, and why a force push

The trial ([bw-pqvw](../investigations/bw-pqvw-compact-push-roundtrip.md)) found that after a compact a plain
`bd dolt push` is rejected as non-fast-forward: only `bd dolt push --force` updates the backup, and every compact
needs one. The project forbids force pushes from agent sessions, so the force push is made only by the extension
host, only after the user confirms, and the user decides when. There is no timer, no commit-count trigger and no
setting that pre-approves it (decided with the user, bw-dsca). The frequency is how often the user chooses to run
it; between compactions pushes are ordinary fast-forwards again.

## The command

`beadweaver.compactStore` ("Beadweaver: Compact store…", command palette only) runs, in order, and stops at the
first refusal before anything is written:

1. **Refuse while busy.** A session is running (`terminals.terminalSessions()`) or the merge queue is running
   (`mergeQueue.busy()`): a message says which, and nothing else happens. Checked again after the dialog, which
   can stay open.
2. **Measure** the store: commits, beads, comments, bytes (`bd compact --dry-run`, `bd list --all --json`, the
   size of `.beads/` minus `worktrees/` and `bw-events/`).
3. **Check the backup remote.** With an `origin` remote, fetch it (`dolt_fetch('origin')`) and require that the
   remote's `main` is contained in the local `main` (`dolt_merge_base`). A remote holding commits the local store
   lacks (work pushed from another machine) aborts with nothing changed: a force push would delete them. No remote
   configured means compact only, nothing pushed.
4. **Confirm.** A modal dialog states the commit count and size, that history older than 7 days is squashed, that
   the backup will be overwritten by a force push, and what other clones must do. Declining changes nothing.
5. **Compact**, then **force push** last. A failed compact stops before the push; a failed push leaves a compacted
   store and a stale backup, and the message says so.

## What other clones must do

Every other clone or machine must resync after a compact: `dolt fetch origin`, `dolt reset --hard origin/main`,
then `dolt gc --full`. A plain `bd dolt pull` merges the old and new histories, keeps all the old commits and would
put them back on the remote at the next push. Unpushed work on that clone is lost by the reset, so push or export
it first. (Measured in bw-pqvw; `bd bootstrap` failed on Windows paths.)

## The journal

Each run that reaches the compact appends one line to `<beads dir>/bw-store-journal.jsonl`, on this machine like
`bw-events/`: `{v, at, kind:"compact", ok, before:{commits,beads,comments,bytes}, after, durationMs, pushed,
keepDays, error?}`. A declined or refused run writes nothing. `readStoreJournal` reads it back.

## Where it may run

Only in the extension host. A test ([storeCompaction.test.ts](../../src/test/suite/dispatch/storeCompaction.test.ts))
scans `src/`, `kit/`, `scripts/`, `.claude/`, `plugin/` and `pack/` and fails when any file other than the module,
the command registration and its catalogue entries references it, so no session, hook, kit or script path can invoke
it. The kit's store guard stays as it is.

## Why

- **`bd sql` is not used for measuring**: it is unsupported on an embedded store, and a Windows shell splits an
  unquoted statement. Only the remote check uses SQL (server mode, where a remote exists), as fixed statements
  quoted by `sqlArg`.
- **The remote check is containment, not "last pushed"**: after a compact `remotes/origin/main` is pruned, so the
  question that survives is whether the backup holds anything the local store lacks.
- **Not built**: batch commit (the trial found no write-time gain), a threshold setting or a "consider compacting"
  hint, and the resync of other clones.
