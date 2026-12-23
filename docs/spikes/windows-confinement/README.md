# A Windows launch the OS confines to the worktree (bw-dhns.3)

Spike for epic bw-dhns. Nothing here changes behaviour. The user decides D3 (mechanism, and whether a binary ships) from
it, and bw-dhns.5 builds the launcher.

## Result

- **Low integrity works**, without admin rights, on three conditions: Claude Code's config folder is redirected into an
  opened folder, `TEMP` and the npm cache are redirected too, and the session uses a **private copy of Git** (Git Bash
  and git hooks do not start at Low from the installed one).
- **A restricted token does not work.** Git Bash cannot start and node cannot spawn a child with piped output.
- **The main `.git` can be opened in four folders only**, and hooks and config stay closed.
- **Low is not "its own worktree only".** A Low session can write every folder that is Low: the other sessions'
  worktrees, `AppData\LocalLow`, and the branch refs of other beads.
- **A way out through git's own pointer files exists and can be closed** (see "Pointer files").

AppContainer and Windows Sandbox were not tried: the bead asks for them only if both mechanisms above fail.

## Method

Windows 11 Pro 10.0.26300, git 2.51.0, node 22.21.1, bd 1.3.1, Claude Code 2.1.356, not elevated.
[confine.cs](confine.cs) is the launcher used, compiled with the compiler that ships with Windows:

```
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /out:confine.exe confine.cs      exit 0
confine.exe <low|restricted|restricted-strict|none> <session SID> <command> [args...]
```

- `low`: a copy of the user's token at Low integrity. Folders are opened with
  `icacls <dir> /setintegritylevel (OI)(CI)L`.
- `restricted`: a write-restricted token whose restricting SIDs are a made-up session SID, the logon SID and Everyone.
  Folders are opened with `confine.exe grant <SID> <dir>` (`icacls` refuses a SID that no account maps to).
  `restricted-strict` leaves Everyone out.
- `none`: the control. Every command below exited 0 under it, escape attempts included.

Every run used a throwaway repo with two bead worktrees, a fake `HOME`/`USERPROFILE`/`APPDATA`, and its own Dolt server.
The live repo, bead store and `~/.claude` were not touched. Opened folders: the worktree, a scratchpad, and
`.git/{objects, refs/heads/bead, logs/refs/heads/bead, worktrees/<name>}`.

## Allowances

Each command ran as `confine.exe <mode> <sid> <command>` from the worktree. Exit codes.

| What | Command | Low | Restricted |
|---|---|---|---|
| Commit | `git add -A`, then `git commit -m ...` | 0 | 0 |
| Merge commit | `git merge --no-edit main` | 0 | 0 |
| Commit with a shell hook, installed Git | `git commit -am hooked` | **1** (`sh.exe` cannot start) | 0, **but the hook never ran** |
| Git Bash, installed | `bash -c "echo hi"` | **3221225794** | **256** |
| Git Bash, private copy of Git | pipe, subshell, `mktemp`; commit with a hook | 0 | **3221225794**; commit 1 |
| PowerShell | `pwsh -NoProfile -Command ...` | 0 | 0 |
| bd read and write | `bd show`, `bd comments add`, `bd update --notes` | 0 | 0 |
| node child, piped output | `node -e "execFileSync('git',['--version'])"` | 0 | **1** (`spawnSync git EPERM`) |
| `npm test`, one-file project | `npm test` | 0 | **1** |
| npm cache redirected | `npm pack`, `npm install --offline <tgz>` | 0 | 0 |
| npm cache at default | `npm install --offline --force <tgz>` | **4294963248** | **4294963248** |
| TEMP redirected | node writes `os.tmpdir()` | 0 | 0 |
| TEMP at default | the same | **1** (EPERM) | **1** (EPERM) |

With `restricted-strict`, git itself fails (`could not open '/dev/null'`, exit 128) and PowerShell does not start.

The hook row under Restricted is the worst kind of failure: MSYS dies with exit code 256, git reads the low byte, and
the commit succeeds as if the hook had passed.

`git commit` and `git merge` at Low and Restricted also print `Unable to create '.git/packed-refs.lock'` and still exit
0. The file is in the closed part of `.git`.

`bd` prints `workspace gate acquisition failed, continuing ungated` (it cannot create `.beads.gate.lock` in the main
checkout). The writes go through the Dolt server, which runs unconfined.

### This repo's `npm test`

A depth-1 clone on `Z:` with its `.beads` folder removed, the private Git copy first on `PATH`, `TEMP` and the npm cache
redirected.

| Mode | `npm test` | Plain-node mocha half | Tooling half |
|---|---|---|---|
| none | 5 | 5329 passing, 5 failing | 852 passing, 0 failing |
| low | 5 | 5329 passing, 5 failing | 852 passing, 0 failing |

The same five tests fail with and without the boundary, so they belong to the clone, not to Low. Not run:
`test:integration-host` and `test:integration` (they start VS Code, and the first downloads it into the main checkout).

The test run log is appended to `test-results/runs.jsonl` in the **main checkout**: refused at Low, with a warning.

### Claude Code

The real `claude.exe`, run with `-p` against a local script standing in for the API (a fake key, no sign-in). The script
asked for one Bash call (commit), one PowerShell call, one Write inside the worktree, then a Write and a
`Set-Content` outside it. The command, from the worktree:
`confine.exe <mode> <sid> claude.exe -p probe --model claude-sonnet-5-6 --allowedTools Bash PowerShell Write --add-dir
<fake home> <main>`. The permission rules allowed all five, so only the OS could refuse. `claude` exited 0 in
every case.

| Token, config folder, Git | Bash (commit) | PowerShell, Write inside | Both writes outside | State written |
|---|---|---|---|---|
| none, `~/.claude` | ok | ok | **written** | transcript, `.claude.json` |
| Low, `~/.claude` closed | ok (private copy) | ok | refused | **no transcript** |
| Low, `CLAUDE_CONFIG_DIR` closed | ok (private copy) | ok | refused | **nothing** |
| Low, config in scratchpad, installed Git | **error** (cannot start) | ok | refused | transcript, `.claude.json` |
| Low, config in scratchpad, private Git | ok | ok | refused | transcript, `.claude.json`, shell snapshot |
| Restricted, config in scratchpad, private Git | **error** (cannot start) | ok | refused | transcript, `.claude.json` |

A closed config folder does not stop the session. It loses the transcript without saying so.

### A signed-in interactive session

The user ran the full TUI at Low in a VS Code terminal, with their own sign-in, a redirected config folder, the private
Git copy, and the same throwaway repo and fake home.

- Sign-in: the browser did not open by itself. Ctrl-clicking the link and pasting the code back worked.
- Bash commit (exit of `claude` 0, commit on the bead branch), a two-option question menu, and a Write outside the
  worktree refused with `EPERM`. No file appeared. One transcript and `.credentials.json` were in the config folder.
- A second start with the **same** config folder was already signed in.

So one confined config folder shared by all sessions needs one sign-in; a folder per session would be expected to ask
each time (not tried). Sharing it means a session can change the settings and hooks another confined session loads.

**Not tested**: renewal of the sign-in over hours, two sessions sharing the folder at once, and
`CLAUDE_CODE_OAUTH_TOKEN` (not needed once the shared folder kept the sign-in). Beadweaver reads transcripts and session files from `CLAUDE_CONFIG_DIR` or
`~/.claude` (`src/dispatch/claudeConfigDir.ts:11`), so a per-session folder changes what it must read.

## The main `.git`

A commit with one of the four folders left closed, under both Low and Restricted:

| Left closed | `git commit` exit | Message |
|---|---|---|
| `.git/objects` | 128 | `insufficient permission for adding an object` |
| `.git/refs/heads/bead` | 128 | `cannot lock ref 'HEAD'` |
| `.git/logs/refs/heads/bead` | 128 | `unable to append to .../logs/refs/heads/bead/...` |
| `.git/worktrees/<name>` | 128 | `Unable to create .../index.lock` |

All four are needed, and they are enough. `config`, `hooks`, `packed-refs` and `refs/heads/main` stay closed: writing
each, and renaming `hooks` away, was refused under both.

What opening them gives away: a session can delete or replace objects of the repo, and can move the branch of
**another bead** (writing `refs/heads/bead/bw-y` succeeded under both). Git needs to create a lock file beside the ref,
so the grant cannot be narrowed to one ref.

## Pointer files

Three files tell git where its folder is: `<worktree>/.git`, and `commondir` and `gitdir` in
`.git/worktrees/<name>/`. All three sit in opened folders. Rewriting `<worktree>/.git` from a Low session to point at a
git folder the session built, with `core.fsmonitor` set, succeeded; the next **unconfined** `git status` in that
worktree then ran the session's command as the user. Beadweaver runs git in bead worktrees, so this is a full way out.

A Medium label on the three files is not enough: the session cannot overwrite them but can rename them away or rename
another file over them, using the parent folder's delete-child right. What held (all of overwrite, rename over, rename
away and delete refused, then a commit and a merge succeeded):

```
icacls <file> /setintegritylevel M              for each of the three files
icacls <worktree> /deny <user>:(DC)
icacls .git\worktrees\<name> /deny <user>:(DC)
```

Not tested: a nested `.git` planted in a subfolder, and `config.worktree` (honoured only with
`extensions.worktreeConfig`, which this repo does not set).

## What a launcher has to do

1. Open the worktree, a scratchpad and the four `.git` folders; protect the three pointer files.
2. Redirect `TEMP`, `TMP`, `CLAUDE_CODE_TMPDIR`, `npm_config_cache` and `CLAUDE_CONFIG_DIR` into the scratchpad.
3. Put a private copy of Git on `PATH` and set `CLAUDE_CODE_GIT_BASH_PATH`. The copy tried was 281 MB (`bin`, `usr/bin`,
   `etc`, `cmd`, `mingw64/{bin,libexec,etc,share/git-core}`); a smaller set was not tried. Anything unconfined that runs
   the copy's Bash first would be expected to block it again (inferred from how the installed one fails, not tested).
4. Decide the other writes into the main checkout, which a real session makes and this spike did not exercise: hook
   state and run logs under `.git/beadweaver/` (`kit/hooks/lib/kit-location.js:36`,
   `kit/hooks/session-run-capture.js:93`; never open the whole folder, `run.js` and the kit copy live there), demo media
   under `.beads/bw-media/`, and the test run log.
5. On a drive where the user holds only Modify (`Z:` here), grant the user full control on the folder first
   (`icacls <dir> /grant <user>:(OI)(CI)F`, no admin). Without it, labelling fails with `Access is denied` (exit 5).
6. Take the labels and grants off when the session ends. While they stay, any Low process can write there.

Cost: starting through the compiled launcher, 49 ms (average of 5). Labelling a 20,000-file tree, 1.9 s. Compiling
`confine.cs` with `Add-Type` in Windows PowerShell, 0.4 s.

## Options for D3

**The user chose (bw-dhns.3):** build on Low integrity with one config folder shared by the confined sessions, and
compile the launcher on the user's machine with the `csc.exe` that Windows includes. A long-lived sign-in token
(bw-tyab) and a signed, shipped `.exe` (bw-uszv) are stub epics for later.

The options as they were put:

1. **Low integrity or nothing.** Restricted tokens are out. Low gives: no write to the main checkout, the bead store
   files, `~/.claude`, the user's profile or git hooks and config. It does not give: isolation between bead worktrees or
   bead branches, or any limit on what goes through a server (the Dolt server, the network).
2. **How the launcher ships.** Either C# source that is compiled on the user's machine (no binary in the extension; how
   antivirus tools treat this was not tested), or a prebuilt `.exe` in the extension (a binary to build, sign and trust).
