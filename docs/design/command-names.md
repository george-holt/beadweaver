# Command names: precedence and shadowing

Beadweaver ships one project slash command in `.claude/commands/`, and the dispatcher launches
it. (A second, the draft-planning variant of `/plan-epic`, was removed in bw-pyyk:
[decision](../decisions.md#command-names-are-bw-prefixed-and-checked-before-launch-2026-10-05-bw-gmak).) Claude Code picks a command **by name**, and a same-named user command, skill or plugin
can silently win. This page records what was observed, the naming rule that follows, and what
detects a shadow. Why the choices were made: [decision](../decisions/archive/process.md#command-names-are-bw-prefixed-and-checked-before-launch-2026-10-05-bw-gmak).

## The commands

| name | file | used by |
|---|---|---|
| `/beadweaver-kit:bw-dispatch <bead-id>` | [.claude/commands/bw-dispatch.md](../../.claude/commands/bw-dispatch.md) is the source; `scripts/kit/build-plugin.js` copies it to `plugin/commands/bw-dispatch.md` | the launcher, Shared and Stealth alike (Stealth: `bw-dispatch-stealth`): `claude "/beadweaver-kit:bw-dispatch <id>"` ([launcher.ts](../../src/dispatch/launcher.ts), `dispatchCommandName` in [stealth.ts](../../src/backend/stealth.ts)) |

The name is a constant in [conventions.ts](../../src/dispatch/conventions.ts)
(`DISPATCH_COMMAND`); rename the file and the constant together.

**Slash-command arguments are numbered from `$0`, not `$1` (bw-awzr).** `bw-dispatch.md` had read
the bead id as `$1` and the handoff script path as `$2`, so every dispatched session was told the
handoff path was its bead id — found by an end-to-end test, not by inspection. Probed directly
against Claude Code 2.1.293 (`claude -p "/probe bw-xxxx second third"`): `$0`=`bw-xxxx`,
`$1`=`second`, `$2`=`third`, and `$ARGUMENTS[0]`=`bw-xxxx` too. A reusable finding beyond this one
file: any project slash command here is numbered the same way, so a future command with more than
one placeholder should probe this before assuming `$1` is the first argument. Also noted in the
same probe: a Windows path passed as an argument must not go through Git Bash, which rewrites and
splits it.

## Installing the commands

**Nothing is installed any more (bw-aqmr).** Every launch loads the extension's bundled plugin with `--plugin-dir`
(bw-jhhv.1) and runs the command from it, in Shared as in Stealth, so a bead branch cut before a repo committed
`.claude/commands/bw-dispatch.md` can no longer start a session that prints `Unknown command: /bw-dispatch`
(seen in a Shared repo, 2026-11-07; the stale cut is bw-fegj). Install Commands (`SHIPPED_COMMANDS` in
[installCommands.ts](../../src/dispatch/installCommands.ts)) now has an empty set and writes nothing. A copy a repo already
committed is inert, not harmful: a project command is not namespaced, so it does not shadow `beadweaver-kit:bw-dispatch`
(and a user-level `bw-dispatch` cannot shadow it either); delete it when convenient. The missing-command check
(`findPluginCommandProblems`) looks at the built `plugin/commands/` and reads nothing in the workspace. This repo keeps its
own copy because it is the plugin's source file. The text below describes the retired behaviour.

The file ships inside the `.vsix` (`.vscodeignore` re-includes `.claude/commands/*.md`), so a
workspace that is not this repo has no copy until it installs one. **Beadweaver: Install Commands**
(`beadweaver.installCommands`) copies it from the extension into `<workspace>/.claude/commands/`
([installCommands.ts](../../src/dispatch/installCommands.ts)). A missing file is written; an
identical one is left alone; a differing one is the user's edit and is replaced only after a modal
Overwrite / Keep Mine prompt. The startup warning and the refused-launch warning each carry an
*Install Commands* button when the problem is a missing file (not a shadow, which an install
cannot fix). Tests: [installCommands.test.ts](../../src/test/suite/dispatch/installCommands.test.ts).

## Observed precedence

Claude Code **2.1.195**, Windows 11, `claude -p "/zzcollide" --model haiku` (non-interactive),
a throwaway command/skill named `zzcollide` whose body says to reply with one distinguishing token.
"Won" is the token the model replied with. Run counts include earlier ad-hoc runs of the same fixtures; the script reproduces each row once per repeat. Reproduce with
`bash scripts/command-collisions/run.sh [repeats]` (it temporarily writes and removes
`~/.claude/commands/zzcollide.md` and `~/.claude/skills/zzcollide/`).

| same name defined as | winner | runs |
|---|---|---|
| project command + project skill | **skill** | 2/2 |
| project command + user command | **user command** | 8/8 |
| project command + user skill | **user skill** | 2/2 |
| project skill + user command | **project skill** | 2/2 |
| project skill + user skill | **user skill** | 2/2 |
| user command + user skill | **user skill** | 2/2 |
| plugin (command + skill) + project command, bare `/name` | **varies: project command 6, plugin 4** | 10 |
| plugin + user command, bare | **varies: user command 6, plugin 2** | 8 |
| plugin + project skill, bare | project skill | 2/2 |
| plugin + user skill, bare | user skill | 2/2 |
| plugin alone, bare `/name` | `Unknown command` | 4/4 |
| plugin alone, namespaced `/plugin:name` | plugin command | 2/2 |
| plugin + project command, namespaced `/plugin:name` | plugin command | 1/1 |

What follows from it, as observation:

- A **project command never beats** a same-named user command, user skill, or project skill. A
  project command is the weakest definition of a name.
- Skills beat commands at the same or a lower level; user level beats project level.
- A plugin's bare name resolved to the plugin in some runs and to the project/user command in
  others with identical setup, so plugin-vs-command precedence is **not deterministic** here.
- A global command's wording that "a project `.claude/commands/<name>.md` overrides the global
  one" (`~/.claude/commands/bead.md`) is **contradicted for same-named commands**: the user-level
  one won 8/8.

Not tested: interactive mode, a plugin installed from a marketplace (only `--plugin-dir`), enterprise
or managed skills, command files in subdirectories (namespaced), other Claude Code versions or OSes.
Re-run the script when the Claude Code version changes.

## Naming rule

Every command Beadweaver ships or launches is `bw-`-prefixed. Because a project command loses every
collision above, the only protection is a name nobody else defines; the prefix (the project's bead id
prefix) makes an accidental collision unlikely. **Residual risk:** someone deliberately or by
coincidence defining `bw-dispatch` as a user command, skill or plugin
command still wins. That is what the check below is for.

## Detection

[commandShadow.ts](../../src/dispatch/commandShadow.ts) `findCommandProblems(name, {home, workspace}, fs)`
reports, by reading the filesystem, any of:

- our `<workspace>/.claude/commands/<name>.md` is missing;
- `~/.claude/commands/<name>.md`, `~/.claude/skills/<name>/SKILL.md` or
  `<workspace>/.claude/skills/<name>/SKILL.md` exists;
- an `installPath` listed in `~/.claude/plugins/installed_plugins.json` has `commands/<name>.md` or
  `skills/<name>/SKILL.md` (an unparseable registry is reported, not skipped).

It runs (a) **before every launch**: the launcher refuses with reason `command-shadowed` and the
message names the competing file, writing no label and opening no terminal; and (b) **at
activation**, as one warning, so a missing or shadowed command is reported before the first launch
is refused.

Limits: it cannot see enterprise/managed skills, a plugin missing from the registry, or a definition
that appears after the check. The registry's schema was not observed (no plugin was installed on the
test machine), so the plugin branch is covered by tests against a guessed shape (any `installPath`
string at any depth) only.
