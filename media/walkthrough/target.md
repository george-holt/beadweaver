# Choose the branch beads land on

Most repositories land finished beads on their default branch, and you can skip this step. If your team works on a long-lived feature branch, name it here.

- New beads start from the target branch and verify against it.
- Merge squashes into the target and pushes it. In Stealth, the pull request is opened against it.
- The default branch is never moved by a bead.
- The branch must already exist here or on origin; a name that does not exist is refused, and nothing is saved.

The setting is kept in your home folder, never in the repo. It is also on the setup page (**Choose Setup…**), and you can change it at any time with **Set Target Branch…**. Leave it empty to land on the default branch.
