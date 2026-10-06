# Manual test workspace

Beadweaver needs a real folder with real beads to point the cockpit at while developing —
opening it in VS Code, dispatching its beads, watching the queue/inbox/graph views react. That
workspace is **`bw-demo`**, a sibling directory next to this repo
(`~\source\bw-demo`, not nested inside beadweaver's own git tree), decided in
[decisions/process.md](decisions/process.md#manual-test-workspace-bw-demo-replaces-jastudy-2026-10-04-bw-dphy).

## What it is

- A trivial, disposable CLI (`greet.py`, `test_greet.py`, `README.md`) — there is nothing to
  build or ship there; the app exists only to give beads something to point at.
- Its own git repo (`git init`, its own history) and its own `bd` (Dolt) database, independent
  of beadweaver's.
- Seeded by [scripts/seed-bw-demo.js](../scripts/seed-bw-demo.js) with four ready beads built for
  the parallel-dispatch demo ([bw-rfyv](decisions/process.md)). All are `open`, unblocked and
  prefix `demo`:

  | Bead | Priority | What it demonstrates |
  |---|---|---|
  | `demo-shout` — Add a `--shout` flag to greet | P1 | A quick, finishable bead with acceptance criteria. Touches `greet.py` / `test_greet.py`. |
  | `demo-bye` — Add a farewell function | P1 | A second independent quick bead: new files only (`farewell.py`, `test_farewell.py`), so it runs in parallel with `demo-shout` and merges without conflict. |
  | `demo-lang` — Greet in the visitor's language | P2 | Needs input: the languages and the flag-vs-env choice are deliberately unspecified, so a session should stop with a `question` handoff and land in the attention inbox. |
  | `demo-readme` — Tidy the README | P3 | No acceptance criteria: ineligible for launch and flagged for the human instead (`acceptance` rule, [conventions.md](design/conventions.md#eligibility)). |

Run `bd list` from inside `bw-demo` to see current state; it changes as beads there get worked.

## Resetting it

```bash
node scripts/seed-bw-demo.js                      # the basic seed above; defaults to ~/source/bw-demo
node scripts/seed-bw-demo.js --scenario complex   # the large dependency graph below
node scripts/seed-bw-demo.js [--scenario ...] <path>   # another location
```

One command, run before each demo. **It destroys everything in `bw-demo`**: every bead is deleted
(including anything else there, e.g. the earlier `demo-6vd` text-adventure epic), every `bead/*`
branch and bead worktree is removed, and `main` is `git reset --hard` to the `seed-baseline` tag
(created at `HEAD` on the first run; it points at the trivial `greet` app) — so beads that were
worked and merged leave nothing behind. The beads are then recreated with the fixed ids above.
It refuses any directory that is not a beads workspace with prefix `demo`, and never touches a
remote. Close editors/terminals with a bead worktree open first (Windows will not delete a
directory in use). Test: `node --test scripts/seed-bw-demo.test.js` (builds a throwaway repo).

## The complex seed (`--scenario complex`)

For the graph, epic and queue views, not for dispatching: ~70 fixture beads around the greet app,
shaped after the machineTranslate beads in `jastudy` (908 beads there: blocks chains up to 11
deep, ~190 cross-epic blocks edges beside ~220 within-epic ones, epics of 16-52 children). The
beads have nothing to implement; the basic seed is the one to dispatch. Data:
[scripts/seed-bw-demo-complex.js](../scripts/seed-bw-demo-complex.js). It takes a few minutes
(one `bd` call per bead and edge).

| Structure | Where | What it shows |
|---|---|---|
| **24-bead ordered chain** `1 <- 2 <- … <- 24` | `demo-rel01` … `demo-rel24` (epic `demo-rel`, "Release ladder") | A long linear dependency: 1-6 closed, 7 is the frontier, 8-24 blocked in sequence. `bd ready` still lists none of it: the whole epic is blocked (next row), and bd treats children of a blocked epic as blocked. |
| **Cross-epic child dependencies** | `demo-rel12` ← `demo-i18n7`, `demo-rel13` ← `demo-doc6`, `demo-rel18` ← `demo-eng7`; `demo-i18n1` ← `demo-eng2`; `demo-cli3` ← `demo-i18n1`; `demo-doc2` ← `demo-i18n3` … | Blocks edges between children of different epics, so an epic's children are blocked from outside it. |
| **Joins across epics** | `demo-i18n3` ← `demo-i18n2` + `demo-eng4`; `demo-cli3` ← `demo-cli1` + `demo-i18n1` | One bead waiting on two epics at once. |
| **Epic-to-epic dependencies** | `demo-i18n` ← `demo-eng`; `demo-doc` ← `demo-eng`; `demo-rel` ← `demo-i18n` + `demo-cli` + `demo-doc` | A diamond (`eng` → `i18n`/`doc` → `rel`) and a three-way fan-in. bd only allows epic↔epic blocks, never task↔epic. Blocking is inherited: every child of `demo-i18n`, `demo-doc` and `demo-rel` is out of `bd ready` while its epic is blocked, whatever its own edges say (e.g. `demo-doc5`, which has none). |
| **Fan-out / fan-in inside an epic** | `demo-eng1` → `eng2`/`eng3`/`eng4` → `eng5`; `demo-doc6` ← four docs | Wide ready sets and merge points. |
| **Independent epic** | `demo-obs` | A small graph with no epic-level dependency; mostly ready. |
| **Mixed states** | `eng3` in progress; closed heads in `eng`, `cli`, `rel`; `cli6` deferred; `cli4` `draft`; `eng4` `dispatch-needs-input`; `cli6` and `doc5` without acceptance criteria | Every status, label and flag the views render. |
| **Non-blocking links, standalone beads** | `demo-bug1`/`bug2` `discovered-from` an `eng` bead; `obs3`/`spike1` `related` | Edges that must *not* count as blockers; beads with no epic. |

## Opening it with the extension

Open **this repo** (`beadweaver`) in VS Code and press F5. [.vscode/launch.json](../.vscode/launch.json)'s
`Run Extension` config launches an Extension Development Host with `beadweaver` installed as an
unpacked extension (`--extensionDevelopmentPath=${workspaceFolder}`) **already opened on
`bw-demo`** — a hardcoded absolute path (`~\source\bw-demo`), fine for this
single-developer repo ([decisions/process.md](decisions/process.md#git-profile-autonomous-local-2026-10-01-bw-c5g)).
No manual Open Folder step. The cockpit's views (Issues tree/list, queue, inbox) read whichever
folder is open ([architecture.md](design/architecture.md)) — `bw-demo`'s beads, not beadweaver's
own. We aren't self-hosting beadweaver on itself yet
([bw-jstz](decisions/process.md#f5-opens-bw-demo-not-beadweaver-itself-2026-10-04-bw-jstz)); when
that changes, this default will need revisiting.

## Why not jastudy

`bw-demo` replaces an earlier arrangement that pointed manual testing and the dispatch demo
(`bw-rfyv`) at `jastudy`, an unrelated, pre-existing personal project — borrowed history and
purpose that had nothing to do with beadweaver. See the decision entry above for the full
rationale.
