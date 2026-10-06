# Decisions log index

Every dated entry in `docs/decisions/`, by shard, in the order written. Add a
line here whenever you add an entry. The standing reference is
[../decisions.md](../decisions.md).

## Product and architecture (product.md)

- [Audience, jobs and MVP (2026-10-01, bw-c5g)](product.md#audience-jobs-and-mvp-2026-10-01-bw-c5g)
- [Gas Town and Gas City shape the backend interface now (2026-10-01, bw-c5g)](product.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-bw-c5g)
- [bd adapter: .beads/ check first, shell on Windows (2026-10-02, bw-1vx.2)](product.md#bd-adapter-beads-check-first-shell-on-windows-2026-10-02-bw-1vx2)
- [Issues tree view: refresh by watching .beads, ignoring our own reads (2026-10-02, bw-1vx.3)](product.md#issues-tree-view-refresh-by-watching-beads-ignoring-our-own-reads-2026-10-02-bw-1vx3)
- [BeadWeaver v2 technical design is the governing spec (2026-10-03, bw-wurv)](product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)
- [No bead reaches needs-merge or closes without verify (2026-10-03, bw-napq)](product.md#no-bead-reaches-needs-merge-or-closes-without-verify-2026-10-03-bw-napq)
- [Footprint format: JSON array of globs, any overlap refuses (2026-10-03, bw-ctfp)](product.md#footprint-format-json-array-of-globs-any-overlap-refuses-2026-10-03-bw-ctfp)
- [Launches are serialized per host; the dispatch-running label is the cap counter (2026-10-03, bw-phfp)](product.md#launches-are-serialized-per-host-the-dispatch-running-label-is-the-cap-counter-2026-10-03-bw-phfp)
- [Merge detection: reflog tells "merged" from "fresh" (2026-10-04, bw-zywh.1)](product.md#merge-detection-reflog-tells-merged-from-fresh-2026-10-04-bw-zywh1)
- [Queue ranks on graph inputs from `blocks` edges, age from created_at (2026-10-04, bw-1vx.4)](product.md#queue-ranks-on-graph-inputs-from-blocks-edges-age-from-created_at-2026-10-04-bw-1vx4)
- [Read path: embedded bd plus export snapshot, not a Dolt server (2026-10-05, bw-eyrh)](product.md#read-path-embedded-bd-plus-export-snapshot-not-a-dolt-server-2026-10-05-bw-eyrh)
- [Footprints are shelved: no file-contention concept or enforcement for now (2026-10-05, bw-mafk)](product.md#footprints-are-shelved-no-file-contention-concept-or-enforcement-for-now-2026-10-05-bw-mafk)
- [One shared snapshot read behind a read interface (2026-10-05, bw-bhmc.1)](product.md#one-shared-snapshot-read-behind-a-read-interface-2026-10-05-bw-bhmc1)
- [The dispatch model derives readiness and held states from the list snapshot (2026-10-05, bw-bhmc.2)](product.md#the-dispatch-model-derives-readiness-and-held-states-from-the-list-snapshot-2026-10-05-bw-bhmc2)
- [Storage modes: the snapshot read path stands, the "not a server" scope is narrowed (2026-10-05, bw-gwze)](product.md#storage-modes-the-snapshot-read-path-stands-the-not-a-server-scope-is-narrowed-2026-10-05-bw-gwze)
- [Queue and Sessions trees: relaunch and hand back semantics (2026-10-05, bw-bhmc.4)](product.md#queue-and-sessions-trees-relaunch-and-hand-back-semantics-2026-10-05-bw-bhmc4)
- [Needs-you tree, badge, status bar and notifications (2026-10-06, bw-bhmc.5)](product.md#needs-you-tree-badge-status-bar-and-notifications-2026-10-06-bw-bhmc5)
- [Snapshot file reads with a spawned bd fallback (2026-10-05, bw-kyww)](product.md#snapshot-file-reads-with-a-spawned-bd-fallback-2026-10-05-bw-kyww)
- [Dispatch panel: Preact, one posted model, ids checked against it (2026-10-05, bw-bhmc.7)](product.md#dispatch-panel-preact-one-posted-model-ids-checked-against-it-2026-10-05-bw-bhmc7)
- [Bead graph: tiers from the model, No epic paged, the Graph tab retired (2026-10-06, bw-bhmc.8)](product.md#bead-graph-tiers-from-the-model-no-epic-paged-the-graph-tab-retired-2026-10-06-bw-bhmc8)
- [Ctrl+wheel zoom: one shared snippet, CSS zoom on the page root (2026-10-06, bw-xdgy)](product.md#ctrlwheel-zoom-one-shared-snippet-css-zoom-on-the-page-root-2026-10-06-bw-xdgy)
- [Right-click menus on beads in webviews: native `webview/context`, no messages (2026-10-06, bw-jxcp)](product.md#right-click-menus-on-beads-in-webviews-native-webviewcontext-no-messages-2026-10-06-bw-jxcp)
- [Snapshot `ready` now models `waits-for`/`conditional-blocks`; live comparison blocked by this machine's Dolt server (2026-10-06, bw-hhfj)](product.md#snapshot-ready-now-models-waits-forconditional-blocks-live-comparison-blocked-by-this-machines-dolt-server-2026-10-06-bw-hhfj)

## Process, tooling and workflow (process.md)

- [Process docs adopted from an earlier project (2026-10-01, bw-c5g)](process.md#process-docs-adopted-from-an-earlier-project-2026-10-01-bw-c5g)
- [Git profile: Autonomous-local (2026-10-01, bw-c5g)](process.md#git-profile-autonomous-local-2026-10-01-bw-c5g)
- [Repo stays private; nothing is published without an explicit ask (2026-10-01, bw-c5g)](process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-bw-c5g)
- [No outcome layer (2026-10-01, bw-c5g)](process.md#no-outcome-layer-2026-10-01-bw-c5g)
- [Epics end in a demo and close on a human yes (2026-10-01, bw-c5g)](process.md#epics-end-in-a-demo-and-close-on-a-human-yes-2026-10-01-bw-c5g)
- [Process commands live globally in `~/.claude` (2026-10-01, bw-fvh)](process.md#process-commands-live-globally-in-claude-2026-10-01-bw-fvh)
- [Extension scaffold: esbuild bundle, mocha in the extension host (2026-10-02, bw-1vx.1)](process.md#extension-scaffold-esbuild-bundle-mocha-in-the-extension-host-2026-10-02-bw-1vx1)
- [/bead starts through one tested script, bd-start.js (2026-10-02, bw-yty)](process.md#bead-starts-through-one-tested-script-bd-startjs-2026-10-02-bw-yty)
- [Manual test workspace: bw-demo replaces jastudy (2026-10-04, bw-dphy)](process.md#manual-test-workspace-bw-demo-replaces-jastudy-2026-10-04-bw-dphy)
- [F5 opens bw-demo, not beadweaver itself (2026-10-04, bw-jstz)](process.md#f5-opens-bw-demo-not-beadweaver-itself-2026-10-04-bw-jstz)
- [Sidebar strip, walkthrough and repository.path (2026-10-06, bw-bhmc.11)](product.md#sidebar-strip-walkthrough-and-repositorypath-2026-10-06-bw-bhmc11)
- [Session liveness and activity come from Claude Code's session files (2026-10-06, bw-bxru)](product.md#session-liveness-and-activity-come-from-claude-codes-session-files-2026-10-06-bw-bxru)
- [Coverage via c8, no enforced threshold yet (2026-10-06, bw-cwxg)](process.md#coverage-via-c8-no-enforced-threshold-yet-2026-10-06-bw-cwxg)
- [Dispatcher merge mode gains `ask`: confirm, but the agent types the commands (2026-10-06, bw-xbqu)](process.md#dispatcher-merge-mode-gains-ask-confirm-but-the-agent-types-the-commands-2026-10-06-bw-xbqu)
- [Placement rule: which namespace owns which protection (2026-10-07, bw-akka)](process.md#placement-rule-which-namespace-owns-which-protection-2026-10-07-bw-akka)
