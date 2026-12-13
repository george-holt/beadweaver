# Beadweaver design spec

What Beadweaver is and how it is meant to work, as a set of linked pages —
one topic per page — rather than one large document. Why each choice was made
lives in the [decisions log](../decisions.md); this spec states *what*, and
links to the *why*.

**Purpose:** [product.md](product.md) states what Beadweaver is for, who it is for and the
journey it is on; every other page serves that
([decision](../decisions.md#the-method-is-the-product-v2-is-source-for-the-engines-two-engines-by-decision-2026-10-26-bw-udnu)).
**Source:** [BeadWeaver — Technical Design (v2)](source/technical-design-v2.md), kept verbatim,
is source material for the engines (backends, lifecycle, verification, pools, advisors,
validation tiers), not the governing spec. The pages below are the maintained spec: they restate
the parts in near-term scope, record this repo's refinements of v2 (merge mode, hooks, where the
pack lives), and say what is built. For engine topics no page has taken over, v2 is the only
written design, taken up on evidence.

**Status:** each page marks what is built and what is not; [lite-v0.md](lite-v0.md)'s table is
the live status of the first release, and the bead store is authoritative for every row. Per
[verification.md §1](../verification.md#what-the-claim-is-about-is-a-second-axis), a page here
proves what the design intends, never what the system does.

## Pages

| page | covers |
|---|---|
| [product.md](product.md) | purpose, the three-stage journey, goals (intent, guardrails, cost and value), non-goals, audience, engines, rollout |
| [conventions.md](conventions.md) | the shared bead contract: lifecycle labels, handoff metadata, merge mode, hooks |
| [notifications.md](notifications.md) | *(built, bw-cbxp)* which conditions raise a persistent alert (capacity running out, Backup paused), why they use error severity, and the once-per-occurrence rule |
| [data-placement.md](data-placement.md) | *(built, bw-turs)* where every bead metadata key and event kind lives (bead, journal or coordination), the rule for choosing, and the test that fails on an unassigned one |
| [backup.md](backup.md) | *(built, bw-vbsy.16)* one command copies the repo folder, every git ref, the bead store and `~/.beadweaver` to another drive, reads them back and writes a dated record; run before anything is deleted |
| [public-history.md](public-history.md) | *(built, bw-vbsy.7)* the script that turns a fresh clone into the public history: media and bead-store files removed, home path and email replaced, deterministic, with an old-to-new commit table and size report; and *(built, bw-vbsy.8)* the secret and personal-detail scan whose undecided findings stop the cut; and *(built, bw-vbsy.13)* the rehearsal of the whole cut against a private scratch repo, with the runbook for the real one ([runbooks/public-cut.md](../runbooks/public-cut.md)) |
| [release.md](release.md) | *(built, bw-0mc)* `npm run release`: the one command the user runs to publish to the VS Code Marketplace and Open VSX; `--dry-run` packages and validates without publishing; refuses without tokens or with a failing release check |
| [release-check.md](release-check.md) | *(built, bw-egej.12)* `npm run release:check`: one command that runs every release-bar check (four epics closed, no latency breach, clean Windows install, outside trial, public repo, changelog, network check) and names every blocker |
| [status-bar.md](status-bar.md) | *(built, bw-gtxu)* Beadweaver's one status bar item: off by default behind `beadweaver.statusBar.show`, dispatch, metric alerts and Backup paused as its segments, never a highlight colour; capacity going unused moved to the Active Beads tooltip |
| [store-backup.md](store-backup.md) | *(built, bw-egej.8)* the bead store optionally backs itself up to a destination the user names: a plain push on a schedule while idle, paused with a standing notice if the destination holds changes it did not write, never forced |
| [store-compaction.md](store-compaction.md) | *(built, bw-dsca)* Compact store…: the user squashes the bead store's Dolt history and overwrites the backup with a force push, after a confirmation, never while a session runs or a merge is in progress, with a remote-contains-nothing-lost check and a journal line |
| [store-restore.md](store-restore.md) | *(built, bw-egej.9)* Restore store from backup…: the user replaces the whole bead store from a backup (never a merge) after the current one is saved, and Undo restore puts it back; refused while a session runs or a merge is in progress |
| [command-names.md](command-names.md) | why the shipped slash commands are `bw-`-prefixed: observed name-collision precedence and the shadow check |
| [clean-install.md](clean-install.md) | what Beadweaver needs from `~/.claude`, what it must not inherit, and the conflict policy for a customer's global config |
| [launch-prerequisites.md](launch-prerequisites.md) | *(built, bw-thax.3)* A launch is refused while the project has no gate commands; "Set up verification" opens a Claude session that agrees them with the user and writes them through one script |
| [disable.md](disable.md) | Switching Beadweaver off for one project: where the choice is recorded, what stops, and what happens to work in flight |
| [stealth.md](stealth.md) | Shared or Stealth: the user's recorded choice of how Beadweaver lives in a repo, the setup flow, what `bd init --stealth` really writes, and the leak inventory with its owning bead |
| [lite-v0.md](lite-v0.md) | the first release: lite backend on Windows, its features mapped to beads |
| [architecture.md](architecture.md) | backends, the backend interface, the `bd` adapter, the built views, the pack |
| [bd-ui.md](bd-ui.md) | the generic user-friendly `bd` UI (lower priority since v2) |
| [dispatch-views.md](dispatch-views.md) | *(proposal, not built)* the dispatch cockpit's views from the design handoff, reconciled with this spec, plus the first layer of its technical design. Current input: design handoff **revision 4**, kept verbatim in [source/dispatch-views-rev4/](source/dispatch-views-rev4/README.md); revision 2 stays in [source/dispatch-views-handoff/](source/dispatch-views-handoff/README.md) |
| [dependency-graph.md](dependency-graph.md) | *(options, decided 2026-10-17; building as epic bw-uczr)* seven ways to show what blocks what and what unlocks what — fix the columns, a dependency canvas with semantic zoom, an unblock list, a focus view, a matrix, a projected timeline, outline trees — scored against the three questions, with a recommendation (bw-pwtv) |
| [layout-invariants.md](layout-invariants.md) | *(built, bw-veex)* the standing layout rules (epic boxes one per row, dependencies left to right, ...), each with the test that holds it; a test fails if one is deleted |
| [planning-views.md](planning-views.md) | *(partly built)* the Planning panel: Progress (with burn-up), Goal-back, Board and Lanes tabs, kept across reloads; the value ledger, option cards and opportunity-cost view are not built |
| [progress.md](progress.md) | *(mostly not built, bw-ajwn)* every phase, test pass and step a bead goes through, with durations: reported vs. observed, `<AC>.<behavior>` numbering, the three surfaces it feeds |
| [gas-city-bridge.md](gas-city-bridge.md) | *(design, not built)* the Gas City backend's bridge between the user's store and the city's stores: identity, status, closure, failure, and what the read path must expose |
| [bead-mentions.md](bead-mentions.md) | *(partly built, epic bw-suxd)* acting on a bead from wherever its id is mentioned: what is decorated where, the resolve-only rule, verbs at click time, why the Claude Code chat panel is out of reach |
| [closeout.md](closeout.md) | *(not built, epic bw-msxj)* evidence per acceptance criterion, shown so it can be judged at a glance: the epic close-out review, and its bead-sized Merge-flow variant (readable evidence cards on the decision screen, no automated analysis; bw-msxj.13) |
| [main-authority.md](main-authority.md) | *(design, not built, epic bw-mjzh)* where `main` lives: a queue-owned local integration ref with origin as a mirror, append-only bead branches (nothing rebases), the per-project land strategy (squash or merge), and settings in three layers (user, project, local) |
| [delivery-metrics.md](delivery-metrics.md) | *(partly built, epic bw-zttx)* the honesty layer every delivery metric prints through — definition, data gaps, speed/quality pairs, frozen weeks — plus deploy log, flow, DORA, experience rating and thresholds as each child bead lands |
| [validation-loop.md](validation-loop.md) | *(partly built, epic bw-tfwx)* an agent asks Beadweaver to run a validation on its latest commit and gets the result: `bw validate`, what it refuses, how a result is reused, and what is journaled |
| [gates.md](gates.md) | *(partly built, epic bw-uvke)* where a bead's work is checked between plan and closed: each checkpoint's checks, who decides, when, where enforced and how configured today, a lifecycle diagram, what nothing checks, the vocabulary (gate, mode, validation type, area, layer) the rest of the epic uses, and the read-only Gates page (`Beadweaver: Show Gates`) that draws today's lifecycle |
| [checks.md](checks.md) | *(partly built, epic bw-xtbk)* every check and run the user sees, in five terms: where each run's record and full log are kept (`<git-common-dir>/beadweaver/runs/`), what they hold, how a Red main bead and a culprit name them, and the rule that prunes old ones; and *(finding, bw-yqdj)* that a hook can run an agent's test command through a wrapper to keep its log and true exit code, in Bash and PowerShell, foreground and background; and *(finding, bw-krkw)* that a finished run's failed tests can be shown in Test Results with no run profile |
| [ui-review.md](ui-review.md) | *(built, epic bw-hnew)* Claude Desktop reviewing a screen: the local MCP server over a warm, isolated VS Code window, its tools, install command, the screen registry and how to add a screen or fixture |
| [runtime-performance.md](runtime-performance.md) | *(built, bw-dkuz)* the opt-in wall-clock trace of the extension host (Perfetto-loadable): what is traced, how to capture and open it, and the measured per-call cost of the Windows `shell:true` `bd` shim |
| [criteria-language.md](criteria-language.md) | *(built rubric and measure, epic bw-cwtp)* what a readable acceptance criterion is: five rubric questions, the two error kinds (hard to read but right vs unclear and missed), the one-line rewrite format, and the language measure with its baseline |
| [action-latency.md](action-latency.md) | *(partly built, epic bw-pjwd)* time to your next step: how long from a command being invoked until every visible view shows its real result and is usable — the clocks, marks, outcomes, sample file, and the rule that measuring never causes a render |

## How to maintain this spec

- **One topic per page.** When a page grows past a few screens or mixes two
  topics, split it and add the new page to the table above.
- **Link, don't repeat.** A fact lives on exactly one page; others link to it.
  Rationale lives in `docs/decisions/`, not here.
- **Change the spec in the same bead as the code.** A bead that changes
  behaviour updates the page that describes it, so the spec and the code
  don't drift.
- **Mark the unbuilt.** Anything described but not implemented is labelled
  *(not built)* so nobody reads intent as status.
- **Don't edit the source document.** Deviations from v2 are recorded on the
  topic pages and in the decisions log.
