# Switching Beadweaver off for one project

**Status: built (bw-aztk).**

## What it is

A user can switch Beadweaver off for one project without uninstalling the extension and without touching their other
projects. The choice is the user's own and, like the Shared/Stealth mode ([stealth.md](stealth.md)), is recorded outside
the repo: a `disabled: true` key in `~/.beadweaver/projects/<key>/settings.json` (`writeProjectDisabled`,
`src/settings/projectSettings.ts`), beside `mode`. Nothing is written to the working tree, the remote, the history, git
hooks or git config, and the bead store is never read, moved or deleted.

## The commands

- **Beadweaver: Switch Off for This Project** (`beadweaver.disableProject`): a modal confirmation that states the policy
  below, then records the key and offers *Reload now* / *Reload later*.
- **Beadweaver: Switch On for This Project** (`beadweaver.enableProject`): removes the key and offers the same reload.
  It is also the link in the sidebar's *Active Beads* and *All Beads* views while the project is off.

Both are registered whether the project is on or off, so the command palette always offers the way back. The choice takes
effect at the next window reload, not live: the whole extension is one activation, and reloading is what stops (or
starts) all of it at once.

## What "off" means

`activate` (`src/extension.ts`) asks `activateOrDisabled` (`src/settings/disabledGate.ts`) whether the first workspace
folder's project is disabled. If so, only `activateDisabled` (`src/disabledMode.ts`) runs. Everything else, the reconciler,
merge queue, every poll, catch-up fetch and `ls-remote`, validations, the setup page and its first-open prompt, kit and
command installs, sessions, runs only inside `activateEnabled`, which a disabled project never reaches. **So a new
background job needs no check of its own, as long as it is started from `activateEnabled`**; a test
(`disableProject.test.ts`) fails if `activate` itself starts a timer or watcher.

While off, the extension is a stub: every contributed command other than the two above answers "switched off" with a
*Switch Beadweaver on* button (a keybinding is not "command not found"), the sidebar shows the welcome text, and the
Dispatch and Checks views are hidden (context key `beadweaver.disabled`). The extension returns no API (`undefined`).

## Work in flight (decided)

Switching off only records the key. Nothing is stopped, closed, merged or removed by Beadweaver.

| What | When the project is off |
|---|---|
| Live agent sessions | They end with the window reload that applies the choice (their terminals die with the window). The confirmation says so. Their beads keep their labels and branches; on switching on, the reconciler picks them up as after any crash. |
| Ready to merge beads | Stay Ready to merge. Nothing merges until the user switches on and presses Merge. |
| Pending cleanup (`dispatch-cleanup-pending`, worktrees and branches) | Left as they are; cleanup resumes on switching on. |
| The bead store | Never touched, in the checkout or under `~/.beadweaver/stores/`. |
| The recorded mode, store location, target branch, landing and other choices | Kept in the same file; switching on restores them exactly. |

## Not covered

- Outside the extension host: the `bw` command-line tool (`src/cli/bw.ts`), `bd` run by hand and a Claude session the user
  starts themselves do not read the key; "off" is about what the extension does on its own.
- A multi-root window is decided by its first folder, as the rest of the extension picks its project.
- The setup page does not offer *Switch Off*; the command palette does. A disabled project never shows the setup page.
