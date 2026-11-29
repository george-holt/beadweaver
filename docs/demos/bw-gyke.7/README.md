# bw-gyke.7: click each action with a slowed backend and see every surface answer

`npm run demo:capture -- actions-acknowledged` runs an isolated VS Code on a fresh seeded demo workspace with a `bd` that waits 9 seconds
before every write (`scripts/demo/slow-bd.js`, switched on per click). The Dispatch panel, the Active Beads sidebar and the status bar are
all in every frame. `recording.mp4` is the whole run; `surfaces.json` is what each surface said at each step, read by the script.

| Scene | Click | At the click (all within about 2 s, against a 9 s write) |
|---|---|---|
| Start (`01-`..`03-`) | Start Bead | panel Working, sidebar "Starting…" |
| Merge (`04-`..`07-`) | Merge | panel Merging, sidebar "Merging…", count 8 → 7 |
| Verify now (`08-`..`10-`) | Verify Now | panel Verifying, sidebar "Verifying…" |
| Close, backed out (`11-`, `12-`) | Close, Escape at the reason | nothing changes anywhere |
| Close, confirmed (`13-`..`15-`) | Close, Enter | panel Done, sidebar "Closing…", count 7 → 6 |
| Failed Start (`16-`, `17-`) | Start, the write fails after 9 s | panel: under Needs the user with the reason; count 6 → 7; error toast |
| Reload during a Start (`18-`..`20-`) | Start, Reload Window 1 s later | after the reload the panel and sidebar still say Starting… |

## What the demo found, and what was fixed in this bead

- **Close was acknowledged in the sidebar only.** The panel card stayed "Ready to merge" and the count stayed at 7 for the whole slowed
  write. Fixed: a pending Close now shows the bead as closed on every view (`DispatchStore.withPendingStarts`), and its Done row keeps
  "Closing…" (`dispatchTreeModel.ts`).
- **Merge waited on a bd read before marking.** `Beadweaver: Merge` read the bead (for Merge with override) before the pending mark, so
  the mark could be 2 s late. Fixed: the mark starts at the click and is taken back (`PendingActions.cancel`) only if a prompt is needed.

## Still not right in the recording (for the user to judge)

- **A failed Start is missing from the sidebar's Needs the user group**, although the panel and the status bar count it
  (`surfaces.json`, "failed start / after": sidebar `(no row for demo-fail)`, count 6 → 7). The reason is also not on the sidebar row.
- **The sidebar tree sometimes draws a moment after the panel.** In some runs the sidebar still read the old state at the screenshot,
  and caught up within seconds; the final run was consistent at every click.
- The reload scene's Start did not finish in the slowed window (the backend was still 9 s per write), so it ends on "Starting…".
