# Audit: what depends on bd hooks (and other CLI write side effects) when writes go through `bd serve` (bw-bjfw)

`beadweaver.lite.useBdServe` sends `update`/`set-metadata` and `comments add` to `bd serve`
(`src/backend/bdServe.ts`). `bd serve --help` (bd 1.3.1): "Hooks do not fire ... A CLI claim runs on_update; an HTTP
claim does not", and "the per-command auto-commit machinery does not run". This lists every consumer of what a CLI write
does that a serve write does not, and whether serve breaks it. Run 2026-11-11, `bd version 1.3.1 (c1c4b642a)`, Windows 11.

## 1. Consumers of bd's `on_update` hook (and `on_create`, `on_close`)

| consumer | where looked | finding | broken by serve writes? |
|---|---|---|---|
| a `.beads/hooks/on_update` script (and `on_create`, `on_close`) in this repo | `Glob .beads/hooks/on_*` in the main checkout: no files; `bd hooks list` names only the five git hooks | none exist | no |
| a global hook script | `Glob **/hooks/on_*` under `~/.beads`: no files | none exist | no |
| any code that installs or relies on such a hook | `Grep on_update\|on_create\|on_close` over the repo (src, kit, scripts, docs, pack, excluding build output): the only hit is the `package.json` description of `useBdServe` | none | no |
| bd's git hooks (`pre-commit`, `post-merge`, `pre-push`, `post-checkout`, `prepare-commit-msg`: `bd hooks run <name>`) | `.beads/hooks/*`, `bd hooks list` | triggered by git, not by a bd write; serve neither runs nor replaces them | no |
| the kit's Claude hooks (`bd-create-guard`, `bd-close-guard`, `merge-gate`, claim guards) | `kit/POLICY.md`, `.claude/settings.json` | `PreToolUse` hooks on a *Claude session's* Bash `bd ...` command; the extension host's `BdBackend` calls were never Claude tool calls, so neither route passes through them | no |

Probe (scratch server-mode store, a `.beads/hooks/on_update` script appending a line): neither a CLI `bd update` nor a
serve PATCH ran it (0 lines in both cases), so on this platform and build the hook was not observed to fire even for the
CLI; with no hook installed anywhere in this setup the question is moot, and a human who adds one must know serve writes
skip it (said in the `useBdServe` setting description).

## 2. Other side effects of a CLI write that a serve write skips

| side effect | consumer | serve write | verdict |
|---|---|---|---|
| `export.auto` re-exports `.beads/issues.jsonl` after a CLI write (config: `export.auto = true`, `export.interval = 1s`) | `src/backend/snapshotFile.ts` (the snapshot read the cockpit uses instead of spawning `bd list`); `src/backend/storageProfile.ts:301` and `kit/hooks/lib/store-health.js:65` (row count, to spot a store that read empty) | **probe: a serve PATCH did not re-export**: `issues.jsonl` mtime unchanged 6 s and 16 s after it, still without the write, even after a later CLI read; a CLI `update` re-exported within 4 s | see below |
| per-command Dolt auto-commit (`dolt.auto-commit = on`) | the store's history | each serve request commits in its own transaction (`bd serve --help`) | no |
| Dolt backup/push (`backup.enabled = false`, no `dolt.auto-push` key in `bd config show`) | n/a | not enabled for CLI writes either | no |
| bd events journal (`events-journal = false`, `events-export = false`) | n/a | off | no |
| actor in the audit trail | `created_by`, comment `author` | serve takes a caller-asserted `actor`; the router sends the CLI's own (`$BEADS_ACTOR`, else `git config user.name`) | no |
| metadata typing: CLI `--set-metadata k=12` stores a number, serve `metadata.set` stores the string `'12'` | `storedAs` in `bdBackend.ts` accepts either; `setMetadata` already sends a numeric-looking value through the JSON file where strings stay strings | integration test `a string that looks like a number stays a string through serve` | no |

**`export.auto` and the snapshot reader.** `SnapshotFileReader.noteWrite()` (every `BdBackend` write goes through
`notingWrites`, `extension.ts`) marks the file stale until it is modified after the write
(`snapshotFile.ts:135`, `fallback:stale`). A serve write never re-exports, so after the first serve write the snapshot
stays `fallback:stale` until some CLI write exports again, and the reader falls back to `BdBackend.list()`, which `bd serve`
now answers (no spawn, same result: integration test `list --all through serve equals the CLI result`). So the
effect is correctness-preserving: the cockpit reads live data from serve instead of the file; it loses only the file
read's cheapness (a serve read is about 250 ms of wall time and no host stall). `storageProfile.ts:301` and
`store-health.js:65` use the row count only to detect an *empty* store, which a lagging file cannot trigger falsely.
Residual: `issues.jsonl` lags while serve is the only writer, for anything outside this repo that reads the file
(`bv`, interchange); `bd export` refreshes it. **No fix needed for the criterion; a follow-up could debounce one
`bd export` after a burst of serve writes** (named in the bead's handoff for the human to file; it re-adds one spawn per
burst, off the hot path).

## 3. Verdict

No consumer of an `on_update` hook exists in this repo or this machine's bd configuration, so serve writes break none.
The one real difference is the stale `issues.jsonl`, which the snapshot reader already handles by falling back to a live
read. The setting stays off by default and documents the hook difference.
