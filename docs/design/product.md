# Product

[Spec index](index.md) · Rationale:
[decisions.md](../decisions.md#the-method-is-the-product-v2-is-source-for-the-engines-two-engines-by-decision-2026-10-26-bw-udnu)
· Sources: [explainer value proposition](../drafts/explainer/value-prop.md);
`docs/drafts/how-i-operate/raw-material.md` and `docs/drafts/design-review/01-product-purpose.md`
(George's answers, §5), both untracked drafts as of 2026-10-26, so not linked;
[v2 technical design](source/technical-design-v2.md) (the engines)

## Purpose

**Beadweaver lets engineers and PMs delegate work to AI agents without supervising the
machinery.** It turns an idea into work items that each state their customer value and their
definition of done, runs them in parallel, checks every one, and brings the user only the
decisions that are theirs. The engine room is replaceable; the method, the guardrails and the
cost-and-value view are the product.

Secondary purpose: the project is also the author's evidence of the method, for a product
leadership role or for revenue (George, 2026-10-26).

## The journey

The purpose was reached in three stages, and the product is at the second. In George's words
(2026-10-26): "We started with an engine room, because that's where my thinking started. I was in
the engine room and wanted to make it a better experience. Then I decided that I didn't actually
want to be in the engine room, but I couldn't trust that things would go well in there without my
supervision. So now we're on a journey to make sure the engine room doesn't need direct
supervision. Which makes the product accessible to engineers and PMs who want to delegate but
must not be required to understand the machinery, including non-developer PMs."

| Stage | What the engine room is | Who can use it | Status |
|---|---|---|---|
| 1 | The author's own workplace, made a better experience: a cockpit over `bd` and `/bead` sessions | The author | Done (2026-10-01..14: epics bw-1vx, bw-zywh, bw-bhmc, bw-vczt) |
| 2 | **Supervised.** Every gate is user-decided; each check earns trust on evidence (the verify step, `[review]` criteria judged at Merge, the merge queue as the only path to `main`, the decision screen with the bill) | The author; an engineer who runs agents and can read the machinery | **Now** (bw-rdcs, bw-jmqz, bw-msxj and the reliability epics) |
| 3 | **Unsupervised.** Checks graduate from user judgment to deterministic or sampled checks as the judgment stops varying; the user decides only what is theirs: what to build, what good means, what it was worth | Engineers and PMs, including non-developer PMs, who never need to open the engine room | The goal; see "Rollout" |

Stage 3 is the thesis of the essay drafts ("the gate is scaffolding, not policy"): a check that
retires itself on evidence. Purpose and thesis are the same thing.

## Goals

Three pillars, from the explainer's value proposition (2026-10-24):

- **Intent.** Capture user intent as customer value delivered, not as implementation. Every
  epic states who it is for and what problem it solves (`/plan-epic`, bw-ermd); every work item
  has acceptance criteria; AI-planned work is approved by the user in chat before any bead is created.
- **Guardrails.** Real quality standards across the whole lifecycle, from the idea to the merge to
  what is learned in use: manual first, automated as each judgment settles. The AI keeps the
  checklist, but it does not tick its own boxes: deterministic checks and the user verify its
  claims. Run work in parallel, and surface only what needs the user: questions, failures,
  merge-ready work, stalls.
- **Cost and value.** The machine knows what each piece cost; only the user knows what it was
  worth. Put them side by side at every decision.

Standing constraints, not goals: durable state lives in beads (no side database); the engines'
concepts, terminology and data stay compatible with Gas Town and Gas City; the user can dive
into, or take over, any agent session.

## Non-goals

- AI creating or restructuring beads without review: planning is confirmed in chat before any bead is created.
- Scheduled work in lite mode: sessions and timers end when VS Code closes. The wait queue
  (`src/dispatch/waitQueue.ts`) and the merge queue (`src/dispatch/mergeQueue.ts`) run while VS
  Code is open; that is dispatch, not scheduling.
- Rebuilding what an engine already provides. Discovery on Lite is legitimate when what it
  finds is written down engine-neutral (how-i-operate §3); building Lite features that Gas City
  has, for their own sake, is not.
- Preventing file collisions up front: footprints are shelved
  ([decision](../decisions.md#footprints-are-shelved-no-file-contention-concept-or-enforcement-for-now-2026-10-05-bw-mafk));
  conflicts are caught at verify and merge. Pool labels for work that must not run together are
  a future epic (bw-sstr).
- The bare-metal developer experience: other people are extremely focused on it (George,
  2026-10-26). Beadweaver's work is the UX and the product-management technique above the engines.
- Other IDEs or a host other than VS Code: for the future, if ever; stay very focused now.
- An outcome layer above epics; replacing `bd` or reimplementing its storage.
- Publishing by anything but the user: Beadweaver is published to the VS Code Marketplace and Open
  VSX by the user running one release command on the user's machine, with tokens from the
  environment; no workflow or agent publishes, no token is stored in GitHub, and only the user
  changes the repo's visibility
  ([decision](../decisions.md#the-repo-is-public-only-the-user-changes-its-visibility-and-publishes-by-running-the-release-command-2026-10-01-bw-c5g-amended-2026-12-06-bw-vbsy12-and-bw-egej14-epics-bw-vbsy-and-bw-egej)).
- Sharing a bead store between people: a store belongs to one person; work with other people
  lives in a shared tracker
  ([decision](../decisions.md#a-bead-store-belongs-to-one-person-2026-12-06-bw-vbsy12-epic-bw-vbsy)).

## Audience

In order, when a design choice serves one and costs another:

1. **PMs who delegate to AI**, including technical PMs who are not developers. They set
   guardrails and judge results without understanding the machinery.
2. **Engineers who run agents.** The product must make sense to them, and they may want to see
   more of the machinery than a PM does.
3. **The hiring or buying audience** is served by the same work, never by work that serves only
   it.

Not the target: Gas Town and Gas City "bare metal" operators. Beads users broadly remain a
lower-priority audience, as before: the generic `bd` UI ([bd-ui.md](bd-ui.md)) and
stranger-proofing (`bd` missing, no `.beads/`, multi-root, other editors) are backlog, and design
choices should not foreclose them. The author is the first user and the dogfood, not a tier.

**What the user sees of the machinery** (George, 2026-10-26): "abstract when it isn't important or
helpful to the user's goals." How much a customer needs to know is still being worked out, and
may depend on which engine dependencies are taken (a Gas Town refinery, say). The vocabulary
(bead, sling, handoff and the rest) "made sense to me at the time" and is to be rationalized
thoughtfully, without rush.

**Feedback.** The product demo comes first; a clean install on a stranger's machine (bw-thax) is
a means to feedback on how the product actually works, not an end. The only external evidence so
far is one technical PM's reaction to the Dale film (value-prop.md, "First signal").

## Engines

The method runs on one of two engines, chosen per project (`beadweaver.backend`), sharing one set
of bead conventions ([conventions.md](conventions.md)). Both are engines by decision, and the
method sits above both: retiring Lite would be an upside, not a plan (how-i-operate §2).

- **Lite**: needs only `bd`; the extension launches sessions in VS Code terminals. Runs anywhere,
  including native Windows. Interactive only: sessions and timers end when VS Code closes. The
  demo path today, and possibly permanent.
- **Gas City**: in WSL 2; Gas City's controller runs agent sessions (polecats) and the pack
  (`pack/`) adds what Gas City lacks. The bet: better reliability and more features, if it proves
  extensible enough for the workflow. To be A/B tested against Lite with criteria written first.
- **Gas Town**: a secondary goal, kept because its refinery may be useful. First target: the
  Gastown pack on Gas City, reusing the Gas City backend plus a pack-aware agent-naming layer. A
  standalone-`gt` adapter is deferred
  ([decision](../decisions/archive/product.md#gas-town-backend-target-the-gastown-pack-on-gas-city-first-a-standalone-gt-adapter-is-deferred-2026-10-10-bw-vshv)).

When a city becomes reachable the extension suggests switching but never switches by itself, and
a running bead finishes on the backend that launched it *(the setting and the per-bead record are
built, bw-hs8.6; the reachability probe is not yet wired to a real city;
[decision](../decisions.md#backend-choice-is-explicit-a-bead-finishes-on-the-backend-that-launched-it-2026-10-14-bw-nqdy))*.
Merge mode is `human` by default with `auto` supported ([conventions.md](conventions.md#merge-mode)).

## Rollout

Phases 1 to 4 are v2's; 5 to 7 replace v2's pools, advisors and validation tiers with the trust
graduation that stage 3 needs. Each phase is gated on evidence before the next starts. v2's own
later topics stay source material, taken up only when evidence asks for them. v2's advisors (its
rollout step 6) were dropped with this rewrite; the value ranking they were to feed is now
user-judged, stage-3 work, and the order in which execution-order work proceeds is recorded in
[decisions.md](../decisions.md#v2s-advisors-are-dropped-the-human-judges-value-per-epic-execution-order-work-runs-measurement-first-2026-10-31-bw-ccep).

| # | phase | gate |
|---|---|---|
| 1 | **Lite v0 on Windows**: [lite-v0.md](lite-v0.md) | a week of parallel beads launched from the cockpit, no collisions: met by dogfood, October 2026 |
| 2 | **A working Gas City setup** in WSL: a reproducible scratch city, live supervisor responses from Windows; development stays on Windows ([decision](../decisions/archive/product.md#development-stays-on-windows-the-gas-city-city-lives-in-wsl-with-its-own-stores-2026-10-10-bw-gesb3)) | one bead landed through stock Gas City |
| 3 | Stock Gas City by hand | five beads landed; attach, peek, reset are comfortable |
| 4 | Pack v1 and the Gas City backend | a week of parallel work, no collisions, no change to bead data |
| 5 | **The gate records its judgments**: every user decision at Merge, approvals and rejections with a reason, is durable bead data | a month of decisions on record; the first criterion whose judgment never varied is visible; evidence: [review-history-2026-10.md](../metrics/review-history-2026-10.md) |
| 6 | **The first check graduates**: one `[review]` criterion becomes a deterministic check or sampled review at a stated rate, on that record | no later merge invalidated by the graduated check; the human's attention per landed bead falls |
| 7 | **A stranger runs one loop**: plan, dispatch, answer, decide, on their own repo, without the author present | one external user completes the loop and the feedback is recorded |

## The earlier framings

Kept so the drift is legible. 2026-10-01 (bw-c5g): four jobs, with a user-friendly `bd` UI as
the MVP. 2026-10-03 (bw-wurv): the v2 technical design, a cockpit that runs ready, well-specified beads
concurrently with AI agents, primary user the author as Gas City's mayor.
2026-10-24 (value-prop.md): the method for engineers and PMs. 2026-10-26: the journey above, which
contains all three.
