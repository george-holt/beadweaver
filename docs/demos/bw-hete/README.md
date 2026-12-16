# Demo: first run in a clean repo (bw-hete)

Last child of [bw-thax](../../design/clean-install.md) (clean install). It shows what a customer sees the first time
Beadweaver meets a repo that is not the author's: bead ids start with `acme` instead of `bw-`, there is no `.claude/`
folder, no `bd-id` hook, no author policy.

**Re-run it:** `npm run compile:tests`, then `node scripts/demo/run-bw-hete-demo.js`. It makes a throwaway repo and a
fake config dir under the OS temp folder, runs the extension's own compiled code and the real `bd`, and removes
everything afterwards. It never touches a real repo, `~/.claude` or the live bead store.

**Where the media is.** Per the user's decision on bw-hete (2026-12-13), the recorded output is not committed: the
runner writes `transcript.md` to `.beads/bw-media/bw-hete/` in the main checkout (`node scripts/demo/media-dir.js bw-hete`).
This page is the committed text; the transcript below is that file, from the run on 2026-12-16 (bd 1.3.1, Windows).

**What it does not show.** It drives the code paths, not the VS Code window: there are no screenshots of the cockpit,
and no real Claude session (a session needs a signed-in account; the sling step stops at the branch and worktree).
The window-level proof of the same flow is the hermetic run of bw-xyye, which was not merged when this was made.

## What the user can do now that they could not before

1. **See what could stop a launch before it fails.** On a clean machine preflight finds nothing. When IT has added managed
   settings, or the user keeps their own `CLAUDE.md`, or sets `CLAUDE_CONFIG_DIR`, preflight names each file and says
   Beadweaver did not touch it (bw-memb, bw-ddda).
2. **Use their own id prefix.** Setup takes the prefix; `bd create` mints `acme-…` ids with no `--id` and no hook (bw-bsks).
3. **Sling without littering `git status`.** The branch `bead/acme-…` and the worktree under `.beads/worktrees/` are made,
   and `git status` stays empty (bw-rggx).

One thing the run showed that the bead text did not say: in this flow the worktree is hidden by the `.beads/` rule that
setup already put in `.git/info/exclude`. The dispatcher's own `.beads/worktrees/` rule (bw-rggx,
`ensureWorktreesIgnored` in `src/dispatch/beadWorkspaces.ts`) only adds a line when that is not already so, for example
when the store lives outside the repo, so this run does not exercise that line.

## Transcript

### 1. Prerequisites: git, bd, Claude Code on PATH

All three found: git, bd, claude.

### 2. Preflight on a clean machine

No findings: a launch would go ahead.

### 3. Preflight after IT adds managed settings, a personal CLAUDE.md and a config-dir override

- [notice] managed-settings: `<tmp>\managed\managed-settings.json` sets hooks and permissions; managed policy cannot be overridden, so dispatch may be refused by it. Beadweaver did not touch it.
- [notice] user-claude-md: `<tmp>\claude-config\CLAUDE.md` exists; dispatched sessions exclude it. Beadweaver did not touch it.
- [notice] config-dir-override: CLAUDE_CONFIG_DIR is set; sessions inherit it and Beadweaver reads `<tmp>\claude-config`. Sign-in lives there.

### 4. Set up Beadweaver with the prefix `acme`

```
$ git status --short
(no output)
```

Clean after setup: the store is excluded and nothing of Beadweaver is tracked.

### 5. Create beads: ids follow the repo's own prefix

```
$ bd create "Add a cart total to the checkout page" --acceptance "..."
created acme-9ut  (task, P2, open)
$ bd create "Fix the broken product search link" --acceptance "..."
created acme-7b1  (task, P2, open)
$ bd list
○ acme-7b1 P2 Fix the broken product search link
○ acme-9ut P2 Add a cart total to the checkout page
```

### 6. Sling: a branch and a worktree for the first bead

```
Branch:   bead/acme-9ut
Worktree: .beads/worktrees/acme-9ut
$ git worktree list
<tmp>/acme-shop                            2a2f73d [main]
<tmp>/acme-shop/.beads/worktrees/acme-9ut  2a2f73d [bead/acme-9ut]
```

### 7. The worktree is not shown as untracked

```
$ git status --short
(no output)
$ git check-ignore -v .beads/worktrees/acme-9ut/README.md
.git/info/exclude:8:.beads/	.beads/worktrees/acme-9ut/README.md
$ git ls-files --others --exclude-standard
(no output)
$ git log --stat --oneline
2a2f73d first commit
 README.md | 1 +
```
