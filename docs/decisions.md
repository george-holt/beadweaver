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

**Audience is Beads users broadly, not one developer.** The extension is
built to be published eventually, so onboarding, robustness and docs matter.
Publishing itself is on hold (see Process). —
[product.md](decisions/product.md#audience-jobs-and-mvp-2026-10-01-beadweaver-c5g)

**Four long-term jobs; the MVP is the first one.** (1) a human-friendly UI
for `bd`; (2) supervising AI agents' work through Beads; (3) planning views;
(4) code ↔ issue linking. The first release does (1) only. —
[product.md](decisions/product.md#audience-jobs-and-mvp-2026-10-01-beadweaver-c5g)

**No "outcome" work-item type or outcome layer.** Only the built-in Beads
types (epic, feature, task, bug, chore, spike, decision). —
[process.md](decisions/process.md#no-outcome-layer-2026-10-01-beadweaver-c5g)

## Architecture

**Gas Town and Gas City shape the architecture now, though they are built
later.** Everything the views need goes through a backend/provider interface;
`bd` is the first implementation. —
[product.md](decisions/product.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-beadweaver-c5g)

## Process

**The repo stays private and the extension is not published until the user
explicitly asks.** Not to the VS Code Marketplace, not to Open VSX, not
anywhere. The eventual targets are both marketplaces, MIT-licensed. —
[process.md](decisions/process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-beadweaver-c5g)

**Git profile is Autonomous-local.** Agents commit, merge a finished bead
branch into `main` and push `main` without asking; force-push and rewriting
pushed history are forbidden. —
[process.md](decisions/process.md#git-profile-autonomous-local-2026-10-01-beadweaver-c5g)

**Verification discipline, a sharded decisions log and a spec wiki, adopted
from an earlier project.** —
[process.md](decisions/process.md#process-docs-adopted-from-an-earlier-project-2026-10-01-beadweaver-c5g)

**Epics end in a demo and close only on an explicit human yes.** —
[process.md](decisions/process.md#epics-end-in-a-demo-and-close-on-a-human-yes-2026-10-01-beadweaver-c5g)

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
