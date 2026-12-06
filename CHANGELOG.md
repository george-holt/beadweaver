# Changelog

All notable changes to Beadweaver are recorded here, newest first.

## Versioning

Beadweaver is a **Preview**. Every version is `0.x` until the user decides it is ready for 1.0.0;
expect rough edges, and expect behavior to change between 0.x versions. Each published version has a
`## <version>` entry below, and the release command refuses to publish a version that has none.

## 0.1.0

First Preview release.

### What Beadweaver does today

Beadweaver is a VS Code extension for engineers and PMs who want to delegate work to AI agents
without supervising the machinery. It sits on top of [Beads](https://github.com/steveyegge/beads)
(`bd`) and uses the **Lite** engine: beads only, with Claude Code sessions launched from VS Code.

- Turns an idea into work items (beads), each stating its customer value and its definition of done.
- Runs several beads in parallel, each on its own branch and worktree, under a concurrency cap.
- Checks every finished bead against its acceptance criteria before it reaches the user.
- Brings the user only the decisions that are theirs: questions, failures, merge-ready work and stalls.
- Holds finished work at a merge gate; the user merges from the cockpit, and Beadweaver pushes and
  closes the bead.

### What is not built yet

- The **Gas City** engine (WSL 2) and the **Gas Town** target: planned, not available.
- A general-purpose `bd` UI for Beads users who are not using Beadweaver's method.
- Sessions and timers end when VS Code closes; there is no background service.

### Known limits

- **Windows only.** This release is built and tested on Windows; macOS and Linux are not supported.
- Requires [`bd`](https://github.com/steveyegge/beads) on the user's `PATH`, and Git.
- Pull requests are not yet accepted; problems go to GitHub Issues.
