# Decisions

Why things are the way they are, including paths considered and rejected. The
rationale is the point — a decision without its reason gets helpfully "fixed"
later.

This file is the **standing reference**: the few decisions that shape
everything else, stated briefly, each linking to the dated entry that records
how it was reached. It changes rarely. Nothing here is settled forever;
question it when it stops making sense, but read the linked rationale before
reversing anything.

What the extension *is* — the spec — lives in [docs/design/](design/index.md).
This file records *why*.

## Product

**The v2 technical design governs.** Beadweaver is a dispatcher: a VS Code
cockpit plus a Gas City pack, over a *lite* (beads-only) backend and a *Gas
City* backend that share one set of bead conventions. The first release is
Lite v0 on Windows. Merge mode is `human` (default), `auto`, or `ask` (the
dispatched session never merges either way; `ask` just lets an attended
session type the commands for you after an explicit yes). —
[product.md](decisions/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv),
[process.md](decisions/process.md#dispatcher-merge-mode-gains-ask-confirm-but-the-agent-types-the-commands-2026-10-06-bw-xbqu)

**Beads users broadly is a lower-priority audience, not dropped.** Onboarding
for strangers and the generic `bd` UI follow the dispatcher's needs.
Publishing is on hold (see Process). —
[product.md](decisions/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv),
superseding the emphasis of
[product.md](decisions/product.md#audience-jobs-and-mvp-2026-10-01-bw-c5g)

**No "outcome" work-item type or outcome layer.** Only the built-in Beads
types (epic, feature, task, bug, chore, spike, decision). —
[process.md](decisions/process.md#no-outcome-layer-2026-10-01-bw-c5g)

## Architecture

**Views go through a backend interface; lite first, then Gas City and a
turn-key Gas Town backend.** Gas Town users must not need to know Gas City
particulars, so Gas Town keeps its own backend even if it reuses Gas City's
underneath. —
[product.md](decisions/product.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-bw-c5g),
narrowed by
[product.md](decisions/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)

**Rollout phase 2 is a working Gas City setup, not a migration of development to WSL.** The
v2 row "Migrate to WSL 2" is narrowed: a Linux runtime is needed, relocating development is not;
where development runs is decided later, on evidence. —
[product.md](decisions/product.md#phase-2-is-a-working-gas-city-setup-moving-development-to-wsl-is-decided-later-on-evidence-2026-10-09-bw-gesb1)

**WSL networking is mirrored** (2026-10-10): `%USERPROFILE%\.wslconfig` sets `networkingMode=mirrored`, so WSL reaches the shared Dolt at 127.0.0.1:3308 and Windows reaches the WSL supervisor at 127.0.0.1:8372. —
[product.md](decisions/product.md#wsl-networking-is-mirrored-2026-10-10-bw-gesb7)

**Development stays on Windows; the Gas City city lives in WSL with its own stores** (user decision 2026-10-10): answers
the deferred question above; the cockpit reads across both stores via the Gas City backend, bridge design is bw-puhq. —
[product.md](decisions/product.md#development-stays-on-windows-the-gas-city-city-lives-in-wsl-with-its-own-stores-2026-10-10-bw-gesb3)

**Gas Town backend: the Gastown pack on Gas City first; a standalone-`gt` adapter is deferred** (user decision 2026-10-10): narrows
bw-wurv's "turn-key for existing Gas Town users" to pack users until revisit triggers fire. —
[product.md](decisions/product.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-a-standalone-gt-adapter-is-deferred-2026-10-10-bw-vshv)

**Dispatch conventions run as project-local hooks; the author's `~/.claude` hooks moved into the per-repo kit (bw-rcxh).** The extension depends on bead data only, never on which hooks
wrote it. The pack lives in this repo. —
[product.md](decisions/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)

## Process

**Each protection has one owning namespace.** Topology is declared in the repo, never in global
bd config; agent-scope guards are the kit's project hooks (`.claude/kit/`, bw-rcxh); dispatch conventions are project; preflights
are the extension; detectors ask bd for the effective value. —
[process.md](decisions/process.md#placement-rule-which-namespace-owns-which-protection-2026-10-07-bw-akka)

**The repo stays private and the extension is not published until the user
explicitly asks.** Not to the VS Code Marketplace, not to Open VSX, not
anywhere. The eventual targets are both marketplaces, MIT-licensed. —
[process.md](decisions/process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-bw-c5g)

**Git profile is Autonomous-local.** Agents commit, merge a finished bead
branch into `main` and push `main` without asking; force-push and rewriting
pushed history are forbidden. —
[process.md](decisions/process.md#git-profile-autonomous-local-2026-10-01-bw-c5g)

**Verification discipline, a sharded decisions log and a spec wiki, adopted
from an earlier project.** —
[process.md](decisions/process.md#process-docs-adopted-from-an-earlier-project-2026-10-01-bw-c5g)

**Epics end in a demo and close only on an explicit human yes.** —
[process.md](decisions/process.md#epics-end-in-a-demo-and-close-on-a-human-yes-2026-10-01-bw-c5g)

## Chronological log

Dated, per-bead entries live under [docs/decisions/](decisions/index.md),
one file per area, so concurrent beads don't all append to the end of one
file and collide.

**Where to write a new entry:** append it to the shard matching the area your
bead touches — `docs/decisions/product.md`, `process.md`, or a new
`docs/decisions/<area>.md` if none fits (then list it in
[index.md](decisions/index.md)). Add a line to `index.md` for every new
entry. Change this file only when a decision becomes standing reference.

**Entry format:** a heading of the form
`## <the decision, as a sentence> (<YYYY-MM-DD>, <bead-id>)`, then the
context, the options considered, what was chosen and why, and what would make
it worth revisiting. Cite per [docs/verification.md](verification.md).
