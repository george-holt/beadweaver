# Leftovers in Claude Code's synced skills folder (bw-vyuy)

Claude Code's claude.ai skill sync leaves folders and temp files under
`~/.claude/skills/synced/<account>/`. It is not Beadweaver code. Measured on the user's machine on
2026-12-26, before any cleanup. Times are local.

## Counts and dates

- `.staging/`: 133 folders, named by process id, 2,916 files, 66 MB. 111 hold no files.
- Folders by last-changed day: 11-27: 1, 12-02: 1, 12-04: 3, 12-05: 10, 12-06: 69, 12-07: 18,
  12-08: 9, 12-14: 6, 12-21: 3, 12-22: 7, 12-23: 6. The newest is 12-23 17:16.
- Two temp files: `manifest.json.tmp.42f48ad1` (12-05 22:48, 15 skills) and
  `manifest.json.tmp.4a22a484` (12-21 15:09, 16 skills). Both are complete JSON that was never
  renamed over `manifest.json`. Each has a `.staging/` folder from the same minute (39340, 4080).

## What writes them

Claude Code's skill sync. Its executable (2.1.358) contains the folder names used here
(`.replaced-`, `.last-complete-round`) beside its `skills_sync_*` log messages; `.replaced-<pid>-*`
is the previous copy of a skill, moved aside into the sync's staging folder before the new copy is
moved in. Anthropic's issue tracker has a report of `.staging/<pid>/` left behind when the process
exits mid-sync, for plugin sync on Windows:
[anthropics/claude-code#117845](https://github.com/anthropics/claude-code/issues/117845) (open).
That an interrupted process is the cause of every folder here is not confirmed.

## Do they still grow

Yes, though not with every sync. After the counts above, a sync at 12-26 20:21 wrote a new copy of
`iphone-widget-builder` and left the old one in `.staging/83788/`. Process 83788 was no longer
running at 22:39. This happened with Claude Code 2.1.358 installed (12-23 23:20). `manifest.json`
was rewritten again at 22:39 and that round added no folder.

## What happens to them

The user chose on 2026-12-26 to clean them up rather than report them or leave them. Only the
`.staging/` folders last changed before 12-24 and the two temp files are to be removed, by a command
the user runs. The user ran it; at 12-26 22:39 both temp files and all 133 counted folders were gone,
leaving only `.staging/83788/`. Removing them does not stop the sync from leaving new ones.
