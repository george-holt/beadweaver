# Beadweaver

A VS Code extension for working with [Beads](https://github.com/steveyegge/beads) (`bd`) —
browse, track, and manage issues without leaving the editor.

Beadweaver is for **Beads users broadly**, not just its author. It drives the `bd` CLI; it does
not replace it or reimplement Beads storage or sync.

## What it is meant to do

Four jobs, in order of priority:

1. **Human-friendly bd UI** — browse, filter, create, edit and close issues without the CLI.
   **This is the MVP** (epic `bw-1vx`).
2. **Supervise AI agents** — see which agents have claimed which beads, their progress and
   notes, and stale claims; steer by releasing, reprioritizing or commenting.
3. **Planning views** — dependency graph, epic progress, ready work, status board.
4. **Code ↔ issue linking** — link beads to branches, worktrees, commits and files, and jump
   between them.

### Gas Town and Gas City

Support for Gas Town and Gas City is planned, at lower priority than core Beads integration.
They already shape the architecture: views talk to a backend interface, with the `bd` CLI as its
first implementation, so those backends can plug in later.

The full spec is in [docs/design/](docs/design/index.md).

## Status

Early development, pre-release. Nothing is published to any marketplace, and this repository is
private. Work is tracked in Beads in this repo — run `bd ready` to see what's next, or `bd list`
for everything.

## Development

```bash
npm install
npm test      # runs the extension-host tests
```

Press F5 in VS Code to launch an Extension Development Host.

## Prerequisites

- [VS Code](https://code.visualstudio.com/)
- [`bd`](https://github.com/steveyegge/beads) on your `PATH`

## License

[MIT](LICENSE)
