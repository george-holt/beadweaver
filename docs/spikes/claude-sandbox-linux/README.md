# Spike bw-dhns.4: the Claude Code sandbox, switched on from the launch settings (Linux, WSL2)

Run 2026-12-22 in the Linux lane image (`scripts/linux/Dockerfile`) plus [Dockerfile](Dockerfile), on temp repos laid
out as Beadweaver lays them out (main checkout, bead worktree under `.beads/worktrees/`). Claude Code 2.1.356,
bd 1.3.1, Dolt 2.9.0, bubblewrap 0.12.0, socat 1.7.4.4, WSL2 kernel 6.6.87.2 (Docker Desktop's).

## Result

- **The sandbox keys work through `--settings`,** and a bead commit needs no extra write path. Hooks and config of the
  main `.git` stay read-only.
- **A sandbox that cannot start does not always stop the launch.** A missing program does; a blocked user namespace
  does not. Beadweaver needs its own check before it records that a session has a boundary.
- **Switching the keys on is not enough for bw-dhns.7.** Four things break or leak and need a choice there: `bd`
  against a Dolt server, `git add -A`, merging main when it changed a protected file, and settings files in the repo
  widening the sandbox.

## How it was tested

`node docs/spikes/claude-sandbox-linux/run.js` (repo root, Docker) rebuilds the images and reruns every probe. Every
command, its output and exit code are in [results.txt](results.txt); the scenarios are in [probe.js](probe.js).

Claude Code is the real one. The model is not: [stub.js](stub.js) stands in for the API and asks for a fixed list of
Bash calls, so no credentials were used and each run asks for the same calls. Refusals that matter were tested with
writes made **from inside a script**, so only the OS could refuse them: a plain `echo x > path` is often stopped by
Claude Code's permission check first, which says nothing about the sandbox. Sessions ran with `-p` and permission mode
`default` (the interactive terminal was used only for the launch checks).

Settings used unless a row says otherwise: `{"sandbox": {"enabled": true, "failIfUnavailable": true}}`, plus
`--setting-sources "project,local"` as `src/dispatch/isolation.ts` passes it.

## 1. Do the keys work through `--settings`, and does a missing sandbox stop the launch?

Yes to the first. `enabled`, `failIfUnavailable`, `allowUnsandboxedCommands`, `filesystem.allowWrite`,
`filesystem.denyWrite`, `excludedCommands` and `network.allowAllUnixSockets` each changed behaviour when passed this
way (scenarios `start`, `boundary`, `commit`, `loosen`, `bdserver`).

With no allowance, a script could not write to `$HOME`, the main checkout, another worktree or `~/.claude`
(`boundary`, `loosen`: `EROFS`, and the files absent when read from outside).

| Launch | Sandbox cannot start because | What happens |
|---|---|---|
| `failIfUnavailable: true` | `bwrap` or `socat` not installed | **exit 1**, "Refusing to start" (`-p` and terminal) |
| `failIfUnavailable: false` | `bwrap` or `socat` not installed | starts, warns, **commands run unsandboxed** |
| either value | user namespaces blocked | **starts** (exit 0); every Bash command fails with a `bwrap` error |

In the last row nothing escapes, but the session is useless. `-p` prints a warning; the terminal showed none at launch
(`tui`: `sandbox warning on screen: false`). `enableWeakerNestedSandbox` did not change it.

**For bw-dhns.7:** set `failIfUnavailable: true`, and decide `session_boundary` from Beadweaver's own check (for
example `bwrap --ro-bind / / true`, plus `socat` on the path), not from the launch having succeeded.

### Can the session loosen it?

| Attempt | Result |
|---|---|
| `dangerouslyDisableSandbox: true` on a call | asks for permission; with `allowUnsandboxedCommands: false` the call stays sandboxed |
| A script writes the worktree's `.claude/settings*.json`, `~/.claude/*`, or the launch settings file | refused by the OS |
| A repo or local settings file sets `enabled: false`, `filesystem.disabled` or `excludedCommands` | no effect (tried with `allowUnsandboxedCommands: false`) |
| A repo or local settings file sets `filesystem.allowWrite` | **the path becomes writable** |
| The same, with `allowUnsandboxedCommands: false` in `--settings` | no effect |

So pass `allowUnsandboxedCommands: false`. Without it, a `.claude/settings.json` committed to the repo (or a
`settings.local.json` in the main checkout) adds write paths to every dispatched session (`merge`). Whether the Edit
tool can write those files was not tested: Edit and Write do not run inside this sandbox.

## 2. Extra write paths, and can the main `.git` stay protected?

| Work | Extra allowance needed |
|---|---|
| `git commit`, `commit --amend` in the bead worktree | **none** |
| `bd`, embedded store | `filesystem.allowWrite: ["<main>/.beads"]` |
| `bd`, Dolt server over TCP (this repo's setup) | no write path helps; see below |
| `bd`, Dolt server on a Unix socket | `network.allowAllUnixSockets: true`, no write path |
| `npm test` (this repo) | no write path; `network.allowAllUnixSockets: true` |

### Commit and the main `.git`

A commit writes `objects/`, `refs/heads/bead/<id>`, `logs/refs/heads/bead/<id>` and `worktrees/<id>/` of the main
`.git` (`strace`, scenario `commit`). Claude Code opens these itself for a linked worktree: the commit passed with no
`allowWrite`, and adding the whole `.git` to `allowWrite` changed nothing in the table below.

| Under the default | Paths |
|---|---|
| **Read-only** | `hooks/`, `config`, `worktrees/<id>/{config.worktree,commondir,gitdir}`, other worktrees' `commondir` and `config.worktree`, the worktree's `.git` file, `objects/info/alternates` |
| **Writable** | `refs/heads/main` and other branches, `packed-refs`, `info/attributes`, `modules/*/config` |

Hooks and config can stay read-only, and are by default; the `hooks` folder and `.git` cannot be renamed away either
(`refs`). **Refs are not protected:** a sandboxed script can move `main` or another bead's branch.

- `denyWrite` on `refs/heads/main`, other branches, `info/` and `worktrees/<other>` holds, and commits still work
  (`refs`). `packed-refs` stays writable there, and a junk line in it made every git command fail.
- `denyWrite` on a `packed-refs` that does not exist yet broke the commit (`couldn't read packed-refs`).
- `denyWrite` on the whole `.git` with `allowWrite` on the commit paths broke the commit: deny wins.
- Not tested: denying an existing `packed-refs`, and `refs/beadweaver/*`.

The sandbox leaves empty files behind in the main `.git` (`worktrees/<id>/config.worktree`, `objects/info/alternates`)
and an empty `.claude/.cc-writes/` in the worktree.

### bd

- **Embedded store:** works with `<main>/.beads` writable. A warning about `<main>/.beads.gate.lock` remains and was
  harmless here. That allowance also makes the whole store and its config writable.
- **Server over TCP:** the sandbox has its own network, so `127.0.0.1` there is not the user's. `allowedDomains` did
  not help. Worse, with `.beads` writable, `bd` tries to start a second server inside the sandbox, and **afterwards
  `bd` failed for the user outside too** (`bdserver`, "does a failed attempt harm the store?"). Recovery was not
  investigated. Never allow writes to the `.beads` of a server-mode store.
- **`excludedCommands: ["bd *"]`** (the form `Bash(bd *)` had no effect) makes `bd` work, also with
  `allowUnsandboxedCommands: false`. But `bd` then writes anywhere: `bd export -o ~/export.jsonl` created the file. A
  redirect (`bd list > ~/x`) stays refused.
- **Server on a Unix socket** (`bd init --server --server-socket <path> --external`): works with
  `allowAllUnixSockets: true`. That setting opens every Unix socket to the session, not only Dolt's; which others
  matter on a real machine was not tested.

### npm test

Outside the worktree, `npm test` writes `~/.npm`, the worktree's git index, `<main>/test-results/` and `/tmp` folders
(`strace`). Unsandboxed in this image it already has one failing test (`resolveClaudeExecutable`, "a real binary":
the image's global `claude`), so compare with that.

| Sandbox | Mocha result of the main suite |
|---|---|
| none | 5333 passing, 1 failing |
| no allowance | 5320 passing, **14 failing** (`connect EPERM` on Unix sockets) |
| `allowAllUnixSockets` | 5332 passing, **2 failing** |
| `allowAllUnixSockets` + `allowWrite <main>/test-results` | 5332 passing, 2 failing |

The one extra failure is `compactStore` AC2: `EACCES` opening the worktree's `.claude/launch.json`, which the sandbox
hides. `npm ci` (network and npm cache) was not tested.

### Inside the worktree: protected files (not asked for, but blocks the work)

The sandbox also guards config files **inside** the worktree (`protected`):

- **`git add -A` fails** (exit 128). Inside the sandbox, `.bashrc`, `.gitconfig`, `.mcp.json`, `.vscode`, `.idea` and
  others appear as untracked device files that git cannot add. They are gone outside. `git add <file>` works.
  `git status` shows them inside the sandbox, so anything that requires a clean worktree and runs there (such as
  `handoff.js`) would refuse. Ignoring them in `.git/info/exclude` may fix both; not tested.
- **`git merge` fails** (exit 1) when main adds or changes `.claude/settings.json`, `.claude/launch.json`,
  `.claude/commands/`, `.mcp.json`, `.vscode/` or `.gitmodules`. `CLAUDE.md` and ordinary files merge. Claude Code
  tells the session not to retry outside the sandbox. This repo tracks `.claude/settings.json`.

## 3. Can the sandbox start in the Docker lane?

Not as the lane is today. It needs packages and one `docker run` flag.

| Command (`docker run --rm …`) | Exit code |
|---|---|
| `beadweaver-linux sh -c "command -v bwrap socat claude"` | 127 (none installed) |
| `bw-sandbox-spike bwrap --ro-bind / / true` | **1** (`No permissions to create a new namespace`) |
| `--cap-add SYS_ADMIN bw-sandbox-spike bwrap …` | **1** (`pivot_root: Operation not permitted`) |
| `--security-opt seccomp=unconfined bw-sandbox-spike bwrap …` | **0** |

What the lane needs:

1. `apt-get install bubblewrap socat` in the Dockerfile, and `npm install -g @anthropic-ai/claude-code` for a test that
   launches it.
2. `--security-opt seccomp=unconfined` in `scripts/linux/run.js`. `--privileged` is not needed.
3. Also `--security-opt systempaths=unconfined` if a test uses `allowAllUnixSockets`: without it every command fails
   with `cannot open /proc/sys/user/max_user_namespaces: Read-only file system`.

Running as root works (`start` with `-u root`).

## Not covered

- A real WSL2 distribution or Linux host. The container ran on the WSL2 kernel, but Ubuntu's AppArmor rule against
  user namespaces (named in Claude Code's docs) does not apply in it. Paths under `/mnt/c` were not tried.
- Permission mode `auto`, Claude Code's default for a terminal session.
- Network rules beyond the two `bd` attempts, and hooks or MCP servers, which run outside the sandbox.
