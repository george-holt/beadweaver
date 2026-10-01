# Product

[Spec index](index.md) · Rationale: [decisions/product.md](../decisions/product.md)

## What it is

A VS Code extension for working with [Beads](https://github.com/steveyegge/beads)
(`bd`) issue tracking from inside the editor, for **Beads users broadly**.
Later, the same extension should also work with Gas Town and Gas City.

## The four jobs

| # | job | what it means | status |
|---|---|---|---|
| 1 | **Human-friendly bd UI** | browse, filter, create, edit and close issues without the CLI | MVP — epic `beadweaver-1vx` *(not built)* |
| 2 | **Supervise AI agents** | see which agents have claimed which beads, their progress and notes, stale claims; steer (release, reprioritize, comment) | later — epic `beadweaver-lam` *(not built)* |
| 3 | **Planning views** | dependency graph, epic progress, ready work, status board | later — epic `beadweaver-1wr` *(not built)* |
| 4 | **Code ↔ issue linking** | link beads to branches, worktrees, commits and files; jump between them; show the current branch's bead | later — epic `beadweaver-983` *(not built)* |

Gas Town support (`beadweaver-n4c`) and Gas City support (`beadweaver-hs8`)
come after the research spike `beadweaver-7hi`.

## Who it must work for

Strangers, not just the author. So it must handle, without confusion:

- `bd` not installed, or not on `PATH`;
- a folder with no `.beads/` workspace;
- multi-root workspaces;
- other editors built on VS Code (Cursor, Windsurf, VSCodium) — the eventual
  Open VSX target.

## Non-goals

- **No outcome layer.** Beadweaver works with built-in Beads types; it does
  not add an outcome type above epics.
- **Not a replacement for `bd`.** It drives `bd`; it does not reimplement
  Beads storage or sync.
- **Not published yet.** No marketplace release until the user explicitly
  asks ([decision](../decisions/process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-beadweaver-c5g)).
