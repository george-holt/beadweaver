# The cut: making the repo public (bw-vbsy.13)

The cut is a one-way door: once the repo is public, whatever is in its history is public. Every step below says
**who** does it, how to **confirm** it and how to **go back**. Steps marked **USER** are the user's alone (the repo's
visibility and GitHub settings are never changed by an agent). Spec: [public-history](../design/public-history.md).

## Rehearse first

```
node scripts/public-cut-rehearsal.js --source <the repo's url> --private <private.json> --scratch <empty private repo>
     --store <dir holding the live .beads> --report <dir> [--decisions <file>] [--verify "<cmd>"]...
```

It runs steps 3, 4 (to a scratch repo), 6 (on a copy of the store) and the clone-back checks of step 8 of the
real cut, and writes `report.md`/`report.json`. Rehearse again after any change to the scripts, the rewrite
rules or `main` that matters, until the report says **PASSED**: clone size shown, zero undecided findings, every
merged bead remapped. A rehearsal needs a new, empty private scratch repo each time (it never forces a push).
The private file (`homeUser`, `emails`, `replacementEmail`) stays outside the repo.

- **Give `--work` a short path on Windows** (`C:/bwcut`). `npm test` starts mocha with every test file's absolute path on one
  command line; from a long path that line passes Windows' limit and the run exits 1 with no output.
- **The store is copied without its server files** (`dolt-server.*`, locks, `redirect`), and the run stops if the copy
  would use the live server's port. Without that the copy talks to the live server: the first attempt (2026-12-06)
  rewrote `merged_commit` on 1,103 live beads; they were restored from `merged_commit_old`.
- **The first rehearsals found two real losses**, now in `scripts/media-rule.js`: the keyboard `.wav` samples and
  `scripts/demo/dale/toast.png` are read by tests and were dropped by the rewrite, so `npm test` failed in the clone.
  A rehearsal that fails in `verify` is telling you a file the tests need is missing from the public tree.

## The cut

| # | Step | Who | Confirm | Go back |
| --- | --- | --- | --- | --- |
| 1 | **Drain.** Stop dispatching. Merge or release every in-flight bead; no open `bead/*` branch and no bead worktree left (52 remote branches and 24 worktrees on 2026-12-04). Run bw-vbsy.16's backup of everything on this machine. | USER decides each bead; agents release (`bd-session-release.js`) | `git branch -r --list 'origin/bead/*'` is empty; `git worktree list` shows only the main checkout; the backup read back | Nothing destroyed yet; resume dispatching |
| 2 | **Machine steps from the store child** ([untrack-bead-store](untrack-bead-store.md)): `git config --unset core.hooksPath`, `bd hooks uninstall`, remove the store's Dolt remote that points at the code remote. | Agent, with the user's yes to each `bd` store command | `bd hooks list` shows all five not installed; `bd dolt remote list` lists no code remote | Reinstall: `bd hooks install`, `bd dolt remote add` |
| 3 | **Rewrite and scan.** `node scripts/public-history.js --source <origin url> --out <new dir> --private <private.json>`, then `node scripts/public-cut.js --repo <new dir> --private <private.json> --report <dir> --decisions <file>`. Every finding goes to the user, who records `accepted` with a reason, or changes the rules and the rewrite is rerun. | Agent runs; **USER decides every finding** and checks `images.txt` by eye | `public-cut.js` exits 0 and prints "ready to cut"; `size.txt` shows the size you expect | Delete `<new dir>`; nothing was pushed |
| 4 | **USER: create the new GitHub repo** (private, empty, no README) and **rename the old one** (e.g. `beadweaver-private`). Push the rewritten main: `git -C <new dir> push <new repo url> main`. | **USER** (agent may run the push when told the new url) | `git ls-remote <new repo url>` shows `main` at the rewritten head | Delete the new repo; rename the old one back |
| 5 | **Repoint this machine:** a new clone of the new repo, or `git remote set-url origin <new url>` here. Carry over the bead store (`.beads/` ignored files: `metadata.json`, `config.yaml`, `interactions.jsonl`, the Dolt data) and local media (`.beads/bw-media/`) into the new checkout. | Agent, with the user's yes | `git remote -v` names the new repo; `bd list` works; a demo still shows | Point origin back at the renamed old repo |
| 6 | **Remap `merged_commit` on the live store**, backup first (a copy of `.beads`, Dolt stopped): `node scripts/rewrite-merged-commits.js --repo <store repo> --map <commit-map.txt>` as a dry run, then with `--apply`. | Agent, with the user's yes (a store write) | Exit 0, no bead listed; `node scripts/dispatch/check-merged-commits.js --repo <new checkout>` reports none missing | Restore the backup (each bead also keeps `merged_commit_old`) |
| 7 | **USER: branch protection** on `main` (no force-push, no deletion), then **make the repo public**. | **USER** | Settings page shows both rules; the repo opens signed out | Make it private again (anything already cloned stays cloned) |
| 8 | **Checks after.** Clone it fresh and measure the size (matches the rehearsal report); README images render signed out; work one bead end to end (`/bead`, handoff, Merge). | Agent runs; USER looks at the README | Size within the rehearsal's; the bead lands and closes | If the repo has leaked something, make it private and stop: tell the user |

## Why it is ordered this way

- The drain comes first because a bead branch carries pre-rewrite ids that cannot be merged into the new history.
- The scan is a gate, not a report: `public-cut.js` exits 1 while any finding is undecided, and a reasoned
  `accepted` is the only decision that counts.
- The remap on the live store is after the push, so a failed push never leaves the store pointing at ids that
  exist nowhere; the rehearsal proves it on a copy first.
- Visibility is last and the user's: before it, every earlier step is undone by deleting the new repo.
