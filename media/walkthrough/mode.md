# Choose how Beadweaver lives in this repo

Pick once per repository. The choice is saved in the user’s home folder, never in the repo, and the user can change it later from the same page.

## Stealth off

Beadweaver leaves visible traces in the project’s history. The bead store itself stays on the user’s machine.

- The bead store is on this machine only: .beads/ is hidden with .git/info/exclude, has no remote and is never committed.
- Bead ids appear in commit subjects, which is how a merged bead is found again.
- Merge squashes onto main and pushes main for the user.

**A teammate would see:**

- bead/* branches on the remote.
- Commits whose subjects end in a bead id.
- No .beads/ folder and no bead data.

## Stealth on

Beadweaver is the user’s alone: nothing of it is in the project, on its remote or in its history.

- Nothing is added to the working tree: .beads/ is hidden with .git/info/exclude (a file inside .git, not shared).
- No git hooks are installed and no git config is changed.
- Merge opens a pull request instead of pushing main; the pull request carries no bead id.
- Backups of the user’s beads stay on the user’s machine.

**A teammate would see:**

- An ordinary pull request from the user.
- No .beads/ folder, no tool files, no bead branches, no bead ids.

Select **Choose Setup…** to read the comparison and make a choice. Nothing changes until the user does.
