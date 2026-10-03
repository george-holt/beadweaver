# Beadweaver

A VS Code cockpit for running [Beads](https://github.com/steveyegge/beads) (`bd`) work
concurrently with AI agents — launch ready beads, keep parallel work from colliding, and surface
only what needs a human: questions, failures, merge-ready work and stalls.

It drives the `bd` CLI; it does not replace it or reimplement Beads storage or sync.

## What it is meant to do

- **Lite backend** (first): beads only, on any OS including native Windows. The extension
  launches `/bead` sessions in VS Code terminals, under a concurrency cap, after an eligibility
  and file-footprint check.
- **Gas City backend** (later, WSL 2): the same cockpit as a client of
  [Gas City](https://github.com/gastownhall/gascity), with a pack that adds footprints, draft-gated
  planning and advisors.
- **Gas Town backend** (later): turn-key for people already running
  [Gas Town](https://github.com/gastownhall/gastown) — no Gas City setup to learn.
- A human merge gate by default, with automated merging as an option.

A friendly general-purpose `bd` UI for all Beads users is a later, lower-priority goal.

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
