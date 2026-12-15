# Store restore

*(built, bw-egej.9; epic bw-egej)* How the user gets the bead store back from a backup, and gets out of it again:
**Beadweaver: Restore store from backup…** replaces the whole store with a backup, after saving the current one, and
**Beadweaver: Undo restore** puts the saved one back. Nothing runs on its own. Code:
[src/dispatch/storeRestore.ts](../../src/dispatch/storeRestore.ts).

## What it does

`bd backup restore --force <backup>` replaces the database with the backup's contents. It never merges: a bead made
after the backup is gone, and a bead the backup has that the store lacks is back. The backup is any folder `bd backup
sync` wrote (a copy of a store the extension itself saved, or one the user made by hand) **or a Dolt remote**: the
address Back up store pushes to ([store-backup.md](store-backup.md), bw-wwvx). A remote is turned into a backup folder
first, in a scratch directory, so the same replace, save-first and undo steps serve both.

## The command

`beadweaver.restoreStore` (command palette only) asks where to restore from: the backup destination setting when it is
a remote address, a typed address, or a backup folder. A remote is read into a scratch git repo with
`bd init --remote <url>`, written out with `bd backup sync` into a folder, and that folder is what the steps below use;
the scratch directory is removed when the restore ends however it ends. Its age shows as unknown (a remote has no
file times). The steps run in order and stop at the first refusal before anything is written:

1. **Refuse while busy.** A session is running (`terminals.terminalSessions()`) or the merge queue is running
   (`mergeQueue.busy()`): a message says which and nothing else happens. Checked again after the dialog.
2. **Read the backup folder.** An empty or missing one is refused ("not a bead store backup").
3. **Confirm.** A modal dialog names the backup's age (its newest file, in the user's local time), says every change
   made to the store since then is replaced and nothing is merged, that the current store is saved first, and that use
   of one store by more than one person is untested and can lose data. Declining changes nothing.
4. **Save the current store**, then **replace**. If saving fails, nothing is replaced. If the replace fails, the message
   names the saved copy and Undo restore puts it back.

`beadweaver.undoRestoreStore` restores the saved copy of the newest restore that has not been undone. It goes through
the same steps (busy check, confirmation, save the current store first), so an undo can itself be undone: a second
undo is a redo.

## Where things are kept

Saved copies are `bd backup` folders under `<beads dir>/bw-restore-snapshots/<local time>/`, on this machine. Each
restore or undo appends one line to `<beads dir>/bw-restore-journal.jsonl` (`{v, at, kind, ok, from, saved,
beadsBefore, beadsAfter, reverts?, error?}`); the journal is how undo finds the copy.

## After a restore

A bead marked in progress that has no session behind it needs no new code: `dispatch-running` with no live session,
past the start grace, is `session-lost` (Needs you), and a manual claim with no session is `sessionDead`
([dispatch.ts `heldStateOf`](../../src/dispatch/model/dispatch.ts)). The integration test restores a store holding such a
bead and reads it through `deriveDispatch`.

## Why

- **The snapshot is a `bd backup`, not a Dolt history point.** `restore --force` replaces the database, history
  included, so a commit or tag inside the store goes with it. A `bd backup` folder lives outside the store and is
  the one form `bd backup restore` reads back, so the same code restores a backup and undoes a restore.
  `bd backup init` repoints the store's configured backup at the snapshot, so the previous one is put back afterwards
  (or removed, when there was none).
- **A remote is read in a scratch store, never into the real one.** `bd` has no replace-from-remote verb (`bd dolt pull`
  merges), so the remote is cloned beside the store and the existing `bd backup restore --force` does the replacing.
  The clone runs with git's `core.longpaths` set in its environment ([`LONG_PATHS_ENV`](../../src/dispatch/storeRestore.ts)):
  git's remote cache sits about 200 characters below the store, and on Windows its pack files otherwise fail with
  "Filename too long" (bw-wwvx). It does not help a store whose own git dir passes about 220 characters: git refuses that.
- **Refusing while a session runs is correctness; proceeding is policy.** A running session writes to the store, and
  records restored under it could not be left true. Everything else (the age, the multi-person warning, the journal) warns,
  records and proceeds: no reconcile engineering for use by more than one person.
- **Only the extension host.** No session, hook, kit or script runs it; the user starts it.
