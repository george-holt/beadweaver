# Store backup

*(built, bw-egej.8)* A store with no remote has no copy off the machine. The user can name a backup destination;
Beadweaver then backs the bead store up there. It is never required: with no destination set nothing runs and
nothing nags. Code: `src/dispatch/storeBackup.ts`; the wiring is in `extension.ts` (search `store-backup`).

## What it does

| Part | Behaviour |
|---|---|
| Destination | `beadweaver.backup.destination`: a Dolt remote URL or a folder as `file:///...`. Empty is off. Set or cleared from **Beadweaver: Back up the bead store…** (Back up now, Choose a destination…, Stop backing up). |
| Mechanism | A Dolt remote of its own, `beadweaver-backup` (never `origin`), pushed with `bd dolt push --remote beadweaver-backup --no-adopt`. **Never `--force`.** |
| Schedule | A check every 5 minutes; a backup is due after `beadweaver.backup.intervalMinutes` (default 30) and runs only while no session is running and no merge is in progress. Never on a write. Back up now skips the schedule and the idle check. |
| Rejected push | Dolt's non-fast-forward rejection means the destination holds commits this store did not write. The backup **pauses**: later checks push nothing, everything else carries on, and a status bar item plus a warning say why, with the choices (choose another destination, stop backing up, retry after fixing the destination). Changing the destination ends the pause. |
| Other failure | Unreachable, credentials, a locked store: noted, shown in the status bar, retried on the next due check. Not a pause. |
| Code remote | A destination that is the same repository as git `origin` gets one warning and proceeds. bd refuses to add such a remote unless told, so the add carries `--allow-git-origin`. |
| What travels | Work items (the Dolt store) only. Media (`.beads/bw-media`), the event log (`.beads/bw-events`) and the store journal stay on the machine. |

## What the store is for, where a backup goes, two computers

*(decision: [A bead store belongs to one person](../decisions.md#a-bead-store-belongs-to-one-person-2026-12-06-bw-vbsy12-epic-bw-vbsy), amended bw-tunt)*

- **Purpose.** The store helps one user turn ideas into working code. In a single-user project it can and should also
  hold larger work items. Work shared with other people belongs in a shared tracker such as GitHub Issues.
- **Where a backup goes.** One destination per store, never shared with another person or another store. The
  destination is the namespace, so nothing separates two stores pointed at one place except the pause on a rejected
  push above. Use a private repo of the user's own or a synced folder, not the code remote.
- **Two computers.** One computer holds the live store at a time. To switch: back up on the first, then
  [restore](store-restore.md) on the second. Nothing syncs them, and nothing is built to.
- **Untested.** Use of one store by more than one person has never been tried. That a second person's use overwrites
  or conflicts is reasoned, not observed.

## Why

*Why a Dolt remote push and not `bd backup sync`:* `bd backup` writes a Dolt backup, which overwrites its
destination; it has no rejection, so it cannot notice that the destination holds someone else's work. A plain push
does, and the rejection is the signal to pause.

*Does the every-write auto-push explain the 161 s `bd write` latency?* Nothing here pushes on a write. bd's own
auto-backup is off in this store (`bd config get backup.enabled` is `false`), and the kit's `bd-dolt-autopush.js` is a
Stop hook, debounced to once per 15 minutes and detached. Neither runs inside a `bd` write, so the evidence does not
point at the push; this bead did not measure a write with and without a push.

*bd prints "Push complete." whether or not anything was sent*, so a repeat push reads as a success; the "already
current" outcome exists for a bd that says so but is not relied on.

## Verification

`src/test/suite/dispatch/storeBackup.test.ts` (states, schedule, idle, pause, code remote, with fake ports) and
`src/test/integration/storeBackup.test.ts` (real bd against scratch stores and a scratch destination folder: a normal
backup, a push rejected because another store already wrote to the destination, and a destination that is the code
remote).
