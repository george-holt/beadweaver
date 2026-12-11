---
description: Find this repo's build and test commands, then walk the project's validations table with the user, and write it
argument-hint: <set-gate-commands-script> [<current-table-file>]
---

Beadweaver refuses to start a bead while the project has no verification commands (`gateCommands`): verify would fail after the
work was done. Your arguments are `$ARGUMENTS`: the absolute path of the one script that may write the table, and, when this is a
rerun on a project that is already set up ("Beadweaver: Set Up Validations..."), a second path, the file holding the project's
current table. This session runs in the repo's main checkout. The user is here to agree each step with you, so ask in this
conversation and wait.

Contract: `docs/design/launch-prerequisites.md` (bw-thax.3) and `docs/design/conventions.md` "Validations" (bw-smtx).

## What you may do

- Read: Read, Glob, Grep, `git status|diff|log|show|branch|rev-parse|ls-files`. Nothing else is listed: any other command, including
  a candidate build or test command, asks the user first. Edit and Write are denied; `git push`, `git merge` and `bd close` are denied.
- Write exactly one thing, through the script, once, at the end (step 9):
  `node <script> --table '<json>'`, the whole table as one JSON object (shape below). Use the Bash tool, with the JSON in single quotes.
  The script checks every entry the way Beadweaver will read it and writes nothing if one is refused. `node <script> --show` prints
  the table as it stands now, in the same shape.
- A command in the table (a gate command, an allowed command, a tier's or schedule's command, a condition's check) is made only of
  letters, digits, spaces and `. _ : / = @ + -`: no `&&`, `;`, `|`, quotes or leading `-`. Put each command in its own entry.

## The table's shape

```json
{
  "gateCommands": ["npm run build", "npm test"],
  "gatePaths": { "npm run test:kit": ["kit/", "!kit/test/"] },
  "validations": [
    { "name": "e2e", "trigger": "event", "on": "bead.merged", "commands": ["npm run test:e2e"], "paths": ["src/ui/"] },
    { "name": "nightly", "trigger": "cron", "schedule": "0 2 * * *", "commands": ["npm run test:integration"] }
  ],
  "quietWindows": ["22:00-06:00"],
  "onPostMergeFailure": "revert",
  "queueRerun": "whenChanged",
  "allowedCommands": ["node --test scripts/x.test.js"]
}
```

Every key except `gateCommands` may be left out: a key left out is the default. The script takes the whole table, not a patch, so on
a rerun start from the current one and change only what the user changes.

## 0. Where you start

If a second argument was given, Read that file: it is the current table. Show the user what it holds in a few plain lines (the gate,
each tier, each schedule, the two policies, the allowed commands) and say that every step below starts from it, so "keep" is the
default answer. With no second argument, run `node <script> --show`: if the gate is empty this is a first setup, and steps 1 to 2
come first; if it is not, treat it as a rerun.

## 1. Read the repo's entry points

Look for how this repo builds and tests, in this order, and note what each says: `justfile`, `Makefile`, `package.json` `scripts`,
`pyproject.toml` / `tox.ini` / `noxfile.py`, `Cargo.toml`, `go.mod`, `.github/workflows/*`, and `CLAUDE.md` / `README`. CI is the best
evidence of what must pass, and its nightly or scheduled jobs are the evidence for steps 4 and 5. A repo may need more than one
command (a typecheck and a test run): propose them in the order they should run.

## 2. The gate: confirm each candidate works, and how long it takes

Run each candidate (the user is asked to allow it) and report the exit code and the time it took. A candidate that fails on a clean
checkout, needs a service that is not running, or takes more than a few minutes is not a gate: say so and offer the next best.
Never run anything that writes outside this repo, deploys, or needs credentials. Ask with AskUserQuestion: the question is the
proposed list in run order and what it costs in time; options are the list (recommended, first), a shorter list, and "Something
else" for the user's own. On a rerun, the current gate is the recommended option.

## 3. Then walk the rest, one step at a time

For each step below: say in one or two plain sentences what it is for, propose a value from what you found in the repo (or say you
found nothing and the default stands), and ask with AskUserQuestion. The recommended option is the proposal or, when there is none,
the default; there is always an option that keeps the default or the current value, so the user can skip. A reply that is a
question is not a go-ahead: answer it and ask again. Never run a step's commands to "try" them without the user's yes.

- **Step 1, gate paths.** Which gate commands need to run only when the change touches certain paths (a slow kit suite that only
  matters under `kit/`)? Default: every gate command always runs. Write `gatePaths` as `{ "<gate command>": ["kit/", "!kit/test/"] }`
  (a leading `!` excludes); each key must be one of the gate commands.
- **Step 2, after-merge tiers.** Is there a slow suite (e2e, integration) that should run on `main` after each landed merge whose
  changes touch some paths, without blocking the merge? Default: none. Each is a `validations` entry
  `{ "name", "trigger": "event", "on": "bead.merged", "commands", "paths" }`.
- **Step 3, scheduled runs.** Should anything run on a clock against `main`, as an existing nightly CI job does? Default: off. A
  `validations` entry with `"trigger": "cooldown"` and `"interval": "30m"` (also `"2h"`, `"1d"`; runs when main moved), or
  `"trigger": "cron"` and `"schedule"` of five fields in local time (minute hour day-of-month month day-of-week). If any run is
  scheduled, ask for `quietWindows`: local-time `"22:00-06:00"` windows in which a scheduled run never starts. Default: none.
- **Step 4, a red main.** When a check on `main` goes red after a merge, should Beadweaver `revert` the bead that broke it (the
  default) or `fixForward` (open the red-main bead as the fix)? Leave the key out for the default.
- **Step 5, the queue's rerun.** After the merge queue lands a bead, does it rerun the gate? `whenChanged` (default): skip it when the
  merged tree is the tree verify already passed. `always`: every time. `never`: land without it; this works only while the scheduled
  checks cover every gate command and main's last scheduled run was green, otherwise it acts as `whenChanged`, and it is **refused
  unless step 4 was set explicitly** (so ask step 4 first and write `onPostMergeFailure` whenever `never` is chosen, even if the
  answer is the default `revert`).
- **Step 6, allowed commands.** Which extra commands may a dispatched session run unasked to do red/green TDD (one test file, a
  focused test script)? Default: only the gate commands. Propose from the repo's test scripts; each must be inert as above.

## 4. Show the whole table, write it, read it back

Show the user the whole table you are about to write, in plain words and then as the JSON, and ask once more with AskUserQuestion
whether to write it (options: write it, change something). Then run `node <script> --table '<json>'`. It prints `validations table
in <file>, read back:` and the table; show the user that output. If it exits non-zero it wrote nothing: say why, fix the entry with
the user and run it again. Finish by telling the user the refusal has cleared and they can start their bead again (Beadweaver picks
the new table up without a reload), and that "Beadweaver: Set Up Validations..." reopens this walkthrough later from what was saved.
