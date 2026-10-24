# Product

[Spec index](index.md) · Rationale:
[decisions/product.md](../decisions/archive/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)
· Source: [v2 §Overview](source/technical-design-v2.md#overview)

## What it is

A **dispatcher** for running ready, well-specified beads concurrently with AI agents: a VS Code
**cockpit** plus a Gas City **pack**, over one of two backends that share the same bead
conventions ([conventions.md](conventions.md)), plus a turn-key Gas Town backend:

- **Lite** — needs only `bd`; the extension launches `/bead` sessions in VS Code terminals.
  Runs anywhere, including native Windows. Interactive only: sessions and timers end when VS
  Code closes.
- **Gas City** — in WSL 2; Gas City's controller runs agent sessions (polecats) and the pack
  adds what Gas City lacks.
- **Gas Town** — its own backend and epic (`bw-n4c`). First target: the Gastown pack on Gas City,
  reusing the Gas City backend plus a pack-aware agent-naming layer, turn-key for pack users. A
  standalone-`gt` adapter (people running `gt` without Gas City) is deferred, so those users are not
  served yet
  ([decision](../decisions/archive/product.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-a-standalone-gt-adapter-is-deferred-2026-10-10-bw-vshv); earlier turn-key wording:
  [bw-wurv](../decisions/archive/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)).

The user chooses which backend runs a project's new beads (`beadweaver.backend`); when a city
becomes reachable the extension suggests switching but never switches by itself, and a running
bead finishes on the backend that launched it *(the setting and the per-bead record are built,
bw-hs8.6 -- see "Backend choice" in [conventions.md](conventions.md#lifecycle); the suggestion's
reachability probe is not yet wired to a real city -- that needs a configured city address, a
later bead;
[decision](../decisions.md#backend-choice-is-explicit-a-bead-finishes-on-the-backend-that-launched-it-2026-10-14-bw-nqdy),
superseding v2's "Gas City when a supervisor is reachable")*.

## Goals

- Run ready beads concurrently — 2 at first, toward 5–10 — without file or GPU collisions.
- Surface only what needs the human: questions, failures, merge-ready work, stalls.
- Rank work by dependency structure plus judged end-user value and flywheel effect.
- Let the human dive into, or take over, any agent session.
- Stay compatible with Gas Town and Gas City concepts, terminology and data.

## Non-goals (v1)

- AI creating or restructuring beads without review — AI-planned beads land as `draft`.
- Unattended or scheduled work in lite mode.
- Gas City on native Windows; lite covers Windows.
- Building our own orchestrator.
- An outcome layer above epics; replacing `bd` or reimplementing its storage.
- Publishing — no marketplace release until the user explicitly asks
  ([decision](../decisions/archive/process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-bw-c5g)).

v2 lists "an automated refinery; George merges" as a non-goal. This repo refines it: merge mode
is `human` by default with `auto` supported ([conventions.md](conventions.md#merge-mode)).

## Audience

The primary user is the author, acting as the human orchestrator (Gas City's *mayor*). **Beads
users broadly** remain an audience but a lower priority: the generic `bd` UI
([bd-ui.md](bd-ui.md)) and stranger-proofing (`bd` missing, no `.beads/`, multi-root, Cursor /
Windsurf / VSCodium) are backlog. Design choices should not foreclose them — in particular the
extension depends only on bead data, not on the bead-workflow kit's hooks (installed per repo; the kit's claim script, not the extension, stamps a manual claim `dispatch-running` — conventions.md).

## Rollout

From [v2 §v1 scope and rollout](source/technical-design-v2.md#v1-scope-and-rollout); each phase
is gated on evidence before the next starts.

| # | phase | gate |
|---|---|---|
| 1 | **Lite v0 on Windows** — [lite-v0.md](lite-v0.md) | a week of parallel beads launched from the cockpit, no collisions |
| 2 | **A working Gas City setup** in WSL: a reproducible scratch city, live supervisor responses including from Windows; development stays on Windows and the city keeps its own stores in WSL ([decision](../decisions/archive/product.md#development-stays-on-windows-the-gas-city-city-lives-in-wsl-with-its-own-stores-2026-10-10-bw-gesb3); it narrowed the earlier [conditional move](../decisions/archive/product.md#phase-2-is-a-working-gas-city-setup-moving-development-to-wsl-is-decided-later-on-evidence-2026-10-09-bw-gesb1)) | one bead landed through stock Gas City |
| 3 | Stock Gas City by hand | five beads landed; attach, peek, reset are comfortable |
| 4 | Pack v1 and the Gas City backend | a week of parallel work, no collisions, no change to bead data |
| 5 | Resource pools (`pool:local-model`) | no GPU contention |
| 6 | Advisors, ranking, `bead-reviewed`, retry | recommendations the human would mostly have chosen |
| 7 | Validation tiers (opt-in) | one heavy run no later merge invalidated |

## The earlier four jobs

The pre-v2 framing (2026-10-01) had four jobs: (1) a human-friendly `bd` UI, (2) supervising AI
agents, (3) planning views, (4) code ↔ issue linking. v2 makes (2) the product; (3) survives as
the cockpit's graph, queue and drafts views; (4) as "open the code" and the merge watcher; (1)
is [bd-ui.md](bd-ui.md).
