# Manual test workspace

Beadweaver needs a real folder with real beads to point the cockpit at while developing —
opening it in VS Code, dispatching its beads, watching the queue/inbox/graph views react. That
workspace is **`bw-demo`**, a sibling directory next to this repo
(`~\source\bw-demo`, not nested inside beadweaver's own git tree), decided in
[decisions/process.md](decisions/process.md#manual-test-workspace-bw-demo-replaces-jastudy-2026-10-04-bw-dphy).

## What it is

- A trivial, disposable CLI (`greet.py`, `test_greet.py`, `README.md`) — there is nothing to
  build or ship there; the app exists only to give beads something to point at.
- Its own git repo (`git init`, its own history) and its own `bd` (Dolt) database, independent
  of beadweaver's.
- Seeded with beads that exercise the cockpit's views: an epic (`bw-dedd`) with two children (one
  closed, one `in_progress`), standalone beads covering `open`, `blocked` and `closed`, and a
  footprint overlap — `bw-dedd.3`, `bw-kaut` and `bw-tzpc` all declare `metadata.footprint =
  ["greet.py"]`, so eligibility/footprint checks (once built) have something to refuse.

Run `bd list` from inside `bw-demo` to see current state; it changes as beads there get worked.

## Opening it with the extension

Open **this repo** (`beadweaver`) in VS Code and press F5. [.vscode/launch.json](../.vscode/launch.json)'s
`Run Extension` config launches an Extension Development Host with `beadweaver` installed as an
unpacked extension (`--extensionDevelopmentPath=${workspaceFolder}`) **already opened on
`bw-demo`** — a hardcoded absolute path (`~\source\bw-demo`), fine for this
single-developer repo ([decisions/process.md](decisions/process.md#git-profile-autonomous-local-2026-10-01-bw-c5g)).
No manual Open Folder step. The cockpit's views (Issues tree/list, queue, inbox) read whichever
folder is open ([architecture.md](design/architecture.md)) — `bw-demo`'s beads, not beadweaver's
own. We aren't self-hosting beadweaver on itself yet
([bw-jstz](decisions/process.md#f5-opens-bw-demo-not-beadweaver-itself-2026-10-04-bw-jstz)); when
that changes, this default will need revisiting.

## Why not jastudy

`bw-demo` replaces an earlier arrangement that pointed manual testing and the dispatch demo
(`bw-rfyv`) at `jastudy`, an unrelated, pre-existing personal project — borrowed history and
purpose that had nothing to do with beadweaver. See the decision entry above for the full
rationale.
