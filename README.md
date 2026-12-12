<img src="docs/images/beadweaver-banner.jpg" alt="BeadWeaver: a woven sheet of blue beads on dark thread">

# Beadweaver

Beadweaver lets engineers and PMs delegate work to AI agents without supervising the machinery.
It turns an idea into work items that each state their customer value and their definition of
done, runs them in parallel, checks every one, and brings the user only the decisions that are
theirs: questions, failures, merge-ready work and stalls.

A VS Code extension over [Beads](https://github.com/steveyegge/beads) (`bd`). It drives the `bd`
CLI; it does not replace it or reimplement Beads storage or sync.

## What it is meant to do

- **The method**: capture intent as customer value, set real quality standards (manual first,
  automated as each judgment settles), and put cost beside value at every decision. AI-planned
  work lands as a draft; finished work waits at a merge gate the user holds, with automated
  merging as an option.
- **Engines**, interchangeable under the method:
  - **Lite** (now): beads only, on any OS including native Windows. The extension launches
    sessions in VS Code terminals under a concurrency cap.
  - **Gas City** (later, WSL 2): the same cockpit as a client of
    [Gas City](https://github.com/gastownhall/gascity), with a pack that adds draft-gated
    planning and what else Gas City lacks.
  - **Gas Town** (secondary): the Gastown pack on Gas City, for people already running
    [Gas Town](https://github.com/gastownhall/gastown).

A friendly general-purpose `bd` UI for all Beads users is a later, lower-priority goal.

The full spec is in [docs/design/](docs/design/index.md).

## Status

Early development, pre-release. Nothing is published to any marketplace. Work is tracked in Beads
in this repo — run `bd ready` to see what's next, or `bd list` for everything.

## Reporting problems and contributing

- **Found a problem?** Open a GitHub issue using the
  [problem report template](.github/ISSUE_TEMPLATE/bug_report.md). Issues are welcome, and GitHub
  Issues is where support happens.
- **Found a security problem?** Report it privately; see [SECURITY.md](SECURITY.md).
- **Want to contribute?** Pull requests are not yet accepted, and
  [CONTRIBUTING.md](CONTRIBUTING.md) says why.

## Development

```bash
npm install
npm test      # runs the extension-host tests
```

Press F5 in VS Code to launch an Extension Development Host.

## Install from a .vsix (self-hosted)

Build an installable package locally; nothing is published anywhere.

```bash
npm install
npm run package          # compiles, then vsce -> beadweaver-<version>.vsix in the repo root
code --install-extension beadweaver-0.0.1.vsix
```

Or in VS Code: Extensions view → `…` menu → **Install from VSIX…**. Reload the window if asked.

**Update:** pull, run `npm run package` again and install the new file the same way. A newer
`version` in package.json replaces the installed one; to reinstall the same version add `--force`
to `code --install-extension`. The `.vsix` is gitignored. `.vscodeignore` limits the package to
`dist/`, `media/`, `resources/`, the manifest, README and LICENSE.

## Prerequisites

- [VS Code](https://code.visualstudio.com/)
- [`bd`](https://github.com/steveyegge/beads) on the user’s `PATH`
- [Node.js](https://nodejs.org/) with `npm`, to build the `.vsix` (`npm run package`)
- [`git`](https://git-scm.com/) on the user’s `PATH`; beads run on branches and worktrees
- [Claude Code](https://docs.claude.com/en/docs/claude-code) on the user’s `PATH`, signed in to a
  Claude account. Sign-in is the one piece of `~/.claude` Beadweaver relies on; see
  [clean-install.md](docs/design/clean-install.md)

### Before the first sling

1. Every bead needs acceptance criteria. Beadweaver checks the work against them, and a session
   has nothing to be done against without them.
2. Set `beadweaver.lite.verifyCommands` (VS Code settings) to the commands that build and test
   the project, such as `npm test`. They must be set before the first merge: verification runs
   them on each bead before it lands.
3. Open the repo in VS Code, create a bead with acceptance criteria, and sling it from the
   Beadweaver view. The bead's session works on its own branch and stops at **Ready to merge**;
   the user merges it from the cockpit.

What a clean machine needs from `~/.claude`, and what Beadweaver does not inherit from it, is in
[docs/design/clean-install.md](docs/design/clean-install.md).

## License

[MIT](LICENSE)
