---
description: Find this repo's build and test commands, agree them with the user, and write them as the project's gate commands
argument-hint: <set-gate-commands-script>
---

Beadweaver refuses to start a bead while the project has no verification commands (`gateCommands`): verify would fail after the
work was done. Your argument is `$ARGUMENTS`: the absolute path of the one script that may write the commands. This session runs in
the repo's main checkout. The user is here to agree them with you, so ask in this conversation and wait.

Contract: `docs/design/launch-prerequisites.md` (bw-thax.3).

## What you may do

- Read: Read, Glob, Grep, `git status|diff|log|show|branch|rev-parse|ls-files`. Nothing else is listed: any other command, including
  a candidate build or test command, asks the user first. Edit and Write are denied; `git push`, `git merge` and `bd close` are denied.
- Write exactly one thing, through the script: `node <script> -- "<command>" "<command>"...` (one argument per command, each
  made only of letters, digits, spaces and `. _ : / = @ + -`; no `&&`, `;`, `|`, quotes or leading `-`). It refuses an empty list.

## 1. Read the repo's entry points

Look for how this repo builds and tests, in this order, and note what each says: `justfile`, `Makefile`, `package.json` `scripts`,
`pyproject.toml` / `tox.ini` / `noxfile.py`, `Cargo.toml`, `go.mod`, `.github/workflows/*`, and `CLAUDE.md` / `README`. CI is the best
evidence of what must pass. A repo may need more than one command (a typecheck and a test run): propose them in the order they
should run.

## 2. Confirm each candidate works, and how long it takes

Run each candidate (the user is asked to allow it) and report the exit code and the time it took. A candidate that fails on a clean
checkout, needs a service that is not running, or takes more than a few minutes is not a gate: say so and offer the next best.
Never run anything that writes outside this repo, deploys, or needs credentials.

## 3. Agree the list with the user

Ask with AskUserQuestion: the question is the proposed list in run order and what it costs in time; options are the list
(recommended, first), a shorter list, and "Something else" for the user's own. Wait for the answer. A reply that is a question is
not a go-ahead: answer it and ask again.

## 4. Write it, and read it back

Run the script with the agreed commands. It prints `gateCommands in <file>, read back:` and the list; show the user that output. If
it exits non-zero, say why and fix the list with the user. Finish by telling the user the refusal has cleared and they can start
their bead again (Beadweaver picks the new commands up without a reload).
