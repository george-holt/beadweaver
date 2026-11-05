# Demo: working on `main` in your own clone (epic bw-mjzh, bead bw-mjzh.11)

Design: [docs/design/main-authority.md](../../design/main-authority.md). Customer problem (the epic's value line): a developer
who works on `main` in their own clone, on a small repo that pushes straight to `main`, could not use Beadweaver without a
dirty `main` stalling a land, every "is this on main" read being a network fetch, every bead branch needing a rebase and a
force-push, and no way to choose merge commits or share settings through the repo.

Regenerate: `npm run demo:capture -- main-authority`. It builds (`compile:tests`, then `compile:demo`), opens the demo workspace in
VS Code and runs [capture-main-authority.ts](../../../scripts/demo/capture-main-authority.ts), which drives the scenes in
[main-authority-scenes.js](../../../scripts/demo/main-authority-scenes.js). Nothing is staged: each scene runs the product's own
merge queue, verify workspace and settings reader over real git, with a real bare origin and a second clone standing for a
teammate. `npm run demo:capture -- main-authority` writes here; `node scripts/demo/run-main-authority-scenes.js` runs the scenes
alone, headless, and prints the transcripts.

[main-authority.gif](main-authority.gif) is every screenshot below in order.

| scene | files | the customer problem it answers |
|---|---|---|
| 1. Your `main` is dirty and a bead lands anyway | `01-dirty-main.png`, `.txt` | **A dirty `main` checkout can fail or stall a land.** You have an uncommitted edit to `shared.txt`; a bead changing the same file lands through the queue with no warning. What landed is in `refs/beadweaver/main`, origin has it, your checkout and your edit did not move. |
| 2. A direct push to origin `main`, absorbed | `02-direct-push.png`, `.txt` | **A small repo that pushes straight to `main` cannot use the tool.** A teammate pushes a hotfix by hand. Catch-up (what activation, the slow timer and *Sync with origin* run) takes it in; the next bead is verified on top of it and lands; origin holds the hotfix and the bead. |
| 3. A conflict, resolved once | `03-conflict-resolved-once.png`, `.txt` | **A bead branch must be rebased to catch up, so a resolved conflict can reopen.** Two beads change one line; the second conflicts. Its session merges the ref in and resolves once; the queue lands it. The branch's first commit is still an ancestor and its reflog has no rebase. |
| 4. One bead lands as a squash, the next as a merge | `04-squash-and-merge.png`, `.txt` | **A project cannot choose merge commits over squashes.** `landStrategy` flips between two lands: one commit with one parent, then a merge commit with two, on the same ref, with no migration. |
| 5. A repo setting takes effect only after it lands | `05-repo-setting.png`, `.txt` | **A project cannot share its settings through the repo.** A bead edits `.beadweaver/settings.json` to `landStrategy: merge`. Its own land still runs on the base's setting (squash); after it lands the setting reads `merge` (from `repo`) and the next bead lands as a merge commit. No working tree was read. |
| 6. The cockpit: `main` N behind, Update main, Sync with origin | `06a`-`06f-*.png`, `statusbar.txt` | **The human's `main` is theirs, and the tool says how far it is behind.** The status bar reads *main 11 behind what landed, Update main blocked by 1 changed file* (`06b`). Update main is refused, naming the hand edit scene 1 left (`06c`), then fast-forwards once the file is clean (`06d`, `06e`); *Sync with origin* is the one place origin is read on request (`06f`). |

## What the recording does not cover

- **No network reads.** The "no fetch on any read" property is measured, not filmed: the unit and integration tests
  ([landedRef](../../../src/test/integration/landedRef.test.ts)) and the idle-network metric (bw-mjzh.10) carry it.
- **A direct push that lands *between* a bead's verify and its push.** Scene 2 runs the catch-up first, as the slow timer would.
  If the push arrives in the window after verify has started, the land absorbs a commit that was not part of the verified tree
  and the queue stops the bead as Stuck (*"was not verified as landed ... the ref moved after the check"*); the code is on origin
  and nothing is lost, and Retry is the way out. That is a gap against design section 4.3 ("the bead's re-check runs again on
  the new base"), found while building this demo and deferred, not fixed here.
