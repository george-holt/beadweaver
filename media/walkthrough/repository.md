# Choose your Beads repository

Beadweaver reads one Beads store: the `.beads` folder of a project.

A **bead** is one piece of work you hand to an agent: a task, bug or feature with a title,
acceptance criteria, and a branch where the agent does it. The store is where every bead lives.

By default that is the first folder in your workspace. If your beads live elsewhere, choose
**Select Bead Repository…** and pick the project directory (or its `.beads` folder). Beadweaver
saves it, and every view, the Dispatch tab and the sidebar strip switch to it at once.

Where it is saved depends on the mode you chose for this repo. In **Shared** mode it is saved as
`beadweaver.repository.path` in this workspace folder's settings (`.vscode/settings.json`). In
**Stealth** mode it is saved in your home folder, in `~/.beadweaver/projects/<name>.json`, so nothing
is written into the project.
