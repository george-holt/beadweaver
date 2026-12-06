# Untracking the bead store's files (bw-vbsy.6)

`.beads/metadata.json`, `.beads/config.yaml`, `.beads/interactions.jsonl` and `.beads/hooks/*` are no longer tracked
and are ignored (`.beads/.gitignore`). A store belongs to one person on one machine; those files say how it is
reached, so tracking them made them change with the checked-out branch and publishes them with the repo. Bead
worktrees keep reaching the store through the ignored `.beads/redirect` (`pinWorktreeStore`,
`src/dispatch/beadWorkspaces.ts`). Rule served: nothing Beadweaver relies on is read from a checked-out tracked file.

A bead branch cannot carry the machine-side steps, so the cut runbook (bw-vbsy.13) does them by hand, in this order.

## Before the merge lands in the main checkout

Landing this bead deletes the four tracked paths from the main checkout's working tree when `main` is next pulled
(`Beadweaver: Update main` or `git pull`): that is how git applies a removal. They are the live store's settings, so
copy them first (bw-vbsy.16's backup covers this):

1. In the main checkout, copy `.beads/metadata.json`, `.beads/config.yaml`, `.beads/interactions.jsonl` and
   `.beads/hooks/` to a folder outside the repo.
2. Pull `main`.
3. Copy them back. `git status` must show nothing for them (they are ignored now). If `bd list` says the database is
   not found, `metadata.json` is missing: restore it from the copy.

## Machine-side steps (once per machine)

1. **`core.hooksPath`**: `git config --unset core.hooksPath`. It pointed at `.beads/hooks`, which is no longer in the
   repo. (Observed on 2026-12-06: it was set to a different clone's `.beads/hooks`.)
2. **Uninstall bd's git hooks for this repo**: `bd hooks uninstall`. Then `bd hooks list` shows all five as not installed.
3. **Remove the store's sync to the code remote**: the Dolt remote that points at the git remote, if one is set
   (`bd dolt remote list`, then `bd dolt remote remove <name>`). Each of these `bd` commands asks the store guard for the
   user's explicit yes first. Removing the remote also comments out `sync.remote` in `.beads/config.yaml` (probed on bd
   1.3.1, bw-txvm); if `bd config get sync.remote` still prints a url, `bd config unset sync.remote`. With no Dolt remote
   and the key gone, `bd dolt push` (the Stop hook's push) pushes nothing, even when the checkout's git `origin` is the public repo: it
   prints "No remote is configured — skipping", or, where bd can derive a remote from git `origin`, exits 1 with "bd will
   not adopt one without consent" (the hook records that as a failed push; never answer it with `--yes`). The test is `scripts/public-cut-rehearsal.test.js`.

## Why bd's hooks are uninstalled (confirmed on bd 1.3.1)

Upstream's source has the `post-merge` and `post-checkout` hooks import a JSONL file when the store has no Dolt remote
(`cmd/bd/hooks.go`, `runPostMergeHook`). Probe on bd 1.3.1 (scratch repo, sealed HOME, 2026-12-06): a store with one
issue and a second issue added to `.beads/issues.jsonl` by hand, no Dolt remote; `bd hooks run post-merge 1` printed
`post-merge JSONL import warning: no Dolt remote configured` and exited 0, and `bd list --all` then showed both issues.
So a `git pull` that brings in a changed `issues.jsonl` would write another machine's issues into a single-person store.
(`issues.jsonl` is ignored here too, so the repo does not ship one, but the hook would still import whatever file is there.)
