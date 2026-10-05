# Handoff: BeadWeaver cockpit, dispatch views (revision 2)

## Overview
This is the VS Code cockpit George (the mayor) uses to decide **what to dispatch next**, while keeping parallel sessions efficient and free of collisions. It covers:
- **Native VS Code presence:** sidebar tree views, a status bar item, commands, settings and terminals.
- **A Dispatch editor tab** containing:
  - the **dispatch bar**;
  - an **epic priority picker**;
  - a **bead graph** (a skill tree per epic);
  - an **epic map**;
  - a **bead panel**;
  - a **slot planner**.

The spec is `BeadWeaver Technical Design v2.md`, included here. Use spec terminology in the UI:
- eligible, blocked, held, footprint, pool, effective priority, blocker count, unblock count, sling;
- **in session** (live session) vs **in flight, no session** (held, parked).

## About the design files
The `.dc.html` files are **design references built in HTML**, not production code. Open them in a browser over a local server (`npx serve .`), with `support.js` next to them; they fetch `data/beads.json`.

Rebuild them in the cockpit's environment:
- a **TypeScript VS Code extension**;
- native **TreeViews** for the sidebar;
- **one WebviewPanel** for the Dispatch tab, plus a small **WebviewView** for the sidebar dispatch strip.

## Fidelity
- **The live prototype (`Bead Dispatch Live.dc.html`) is mid-to-high fidelity** for layout, information hierarchy, state grammar and interactions. Its warm light palette is a placeholder. In the webview, map every colour to a `--vscode-*` theme variable (see Tokens) so it follows the user's theme, including high contrast.
- **The VS Code shell (`VS Code Shell.dc.html`) is a reference for placement.** Use stock VS Code UI: TreeItems, codicons, QuickPick and the Settings editor. Don't restyle them.

## Build order
1. **The model module** (`src/model/dispatch.ts`): pure and unit-tested. See Shared model.
2. **Data adapters:**
   - bd for beads;
   - terminals (lite mode) or the Gas City supervisor for **live sessions**;
   - footprint metadata.
3. **Native surfaces:** sidebar trees, status bar, commands, settings and the first-run walkthrough.
4. **The Dispatch webview:**
   - dispatch bar;
   - epic picker;
   - bead graph;
   - bead panel;
   - slot planner;
   - epic map.
5. **Later:** a FileDecorationProvider for files in in-flight footprints.

---

## Shared model (derive once; every surface renders its output)
Port this from the logic class in `Bead Dispatch Live.dc.html`, the `renderVals()` top half.

**Work items** are open beads of type task, bug, feature, chore, spike or decision. Epics, outcomes and milestones are containers, not work.

| Field | Rule |
|---|---|
| `epic` | Follow `parent-child` (or `parent`) up through spikes and decisions to the first `epic`. Otherwise "No epic". |
| `outcome` | The epic's `tracks` link. Shown as the epic capstone. |
| `unmet` | `blocks` deps whose target is an open work item. Ignore `related`, `discovered-from` and `relates-to`. |
| `held` | **Target:** has a `dispatch-*` label. **Today (inferred):** has a worktree or `started_at`. |
| `inSession` | **Target:** a live session exists (lite: a BeadWeaver terminal is open for the bead; Gas City: the supervisor reports the polecat session). **Today (inferred):** held and updated in the last 24 hours. |
| `parked` | held and not in session. Holds its worktree and footprint, but **does not consume a slot**. |
| `stale` | parked, and started more than `staleDays` ago. |
| `wait` | 0 if `unmet` is empty. Otherwise the max over unmet deps of: 1 for a held dep, `wait(dep)+1` otherwise. Cycle-guarded. |
| `tier` | held → 0. Otherwise `min(3, 1+wait)`. Tier 1 is the ready frontier. |
| gates, in order | **deps** (wait = 0) · **label** (none of `gateLabels`, default `needs-design`, `needs-decision`) · **footprint** (no file shared with a held bead's footprint; if `requireFootprint` is on, it must also have one) · **criteria** (`acceptance_criteria` present) |
| `status` | `inflight` · `waiting` (blocked) · `gated` (wait 0 but a gate fails; record which gate) · `ready` (eligible) |
| `dn` / unblock count | transitive open dependents |
| blocker count | transitive unfinished blockers. This is the badge on blocked tiles. |
| `eff` | min priority over the bead and `dn`. Show "↑ from P3 via X" when it's inherited. |
| `score` | the spec formula. With no planner judgments, value and flywheel default to 3 and are shown as **unjudged**. Age = days since creation (target: days eligible). |
| `rank` | over eligible beads only. **Epic order first:** epic rank, then eff, then score. **Priority first:** eff, then epic rank, then score. |
| capacity | `free = cap − inSession`. Parked beads don't count against the cap. |

**Footprints:** use real footprint metadata once the format is settled (open question in the spec). Until then, `tools/export-beads.mjs` infers footprints from file paths mentioned in the description, design, criteria and notes, excluding `docs/`. Label this as **inferred** in the UI.

## Data contract
Run `node tools/export-beads.mjs .beads/issues.jsonl > data/beads.json` to regenerate the prototype data from any repo. Real extension sources:

| Need | Source |
|---|---|
| beads, deps, labels, criteria | `bd list --json` / `issues.jsonl`, watched for changes |
| held state | `dispatch-*` labels, written only by the pack (spec) |
| live sessions | lite: the extension's own terminal registry. Gas City: the supervisor event stream at `127.0.0.1:8372` |
| footprint | bead metadata, resolved against `docs/beads/contention.yaml` |
| progress / question | closed formula steps; the handoff `question` metadata |

---

## Surfaces

### 1. Activity bar + badge
One BeadWeaver view container. The badge counts **needs-you** items: stale parked beads, gate-label beads, questions, failures and ready-to-merge beads. It never counts eligible work.

### 2. Sidebar (native TreeViews, top to bottom)
1. **Dispatch** (WebviewView, about 110px tall):
   - a mini dispatch bar;
   - a session slot strip;
   - the text "5/10 sessions · 7 parked · 107 eligible";
   - buttons **Sling #1 ‹id›** and **Open**.
2. **Needs you:**
   - stale parked beads ("Resume or hand back …");
   - beads gated by a label ("Resolve needs-design: …");
   - a summary node, "N beads need acceptance criteria".
3. **Sessions (n/cap):**
   - in-session beads (`codicon-terminal`) first, then parked ones (`codicon-circle-large-outline`).
   - Inline actions: Attach, Open worktree, Diff.
4. **Queue:** the top eligible beads, labelled `#rank P‹eff› ‹id›` with the title as the description.
   - Inline action: Sling.
5. **Epics:** in epic-priority order, with the description `●n ◌n · n eligible`.
   - Expanding an epic lists its beads.
   - Context menu: Focus in Dispatch, Move up, Move down.

Rows follow the TreeItem label + description + icon pattern. The theme handles colour, except state icons, which use `ThemeColor` (`charts.blue`, `charts.green`, `charts.red`, `charts.yellow`).

### 3. Status bar item
- Shows `$(pulse) 5/10 · 7 parked · 3 need you`.
- Clicking it opens Dispatch.
- It uses the warning background when slots are idle while eligible work is waiting.

### 4. Commands (all prefixed `BeadWeaver:`)
- Open Dispatch (Ctrl+Alt+D)
- Sling Next Eligible Bead (Ctrl+Alt+S)
- Sling Bead…
- Show Bead… (Ctrl+Alt+B)
- Focus Epic…
- Attach to Session…
- Resume Parked Bead…
- Hand Back Bead…
- Answer Question…
- Reorder Epic Priority…
- Toggle Ranking Mode
- Select Bead Repository…
- Refresh
- Open Settings

Every command that takes a bead opens a **QuickPick of ranked candidates**, using the same icon and description as the trees. Everything must be doable without the webview.

### 5. Settings (`beadweaver.*`)
| Setting | Default | Notes |
|---|---|---|
| `repository.path` | — | Points to the `.beads` folder. Can be set per workspace folder (resource scope). The first-run walkthrough asks for it. |
| `backend.mode` | `auto` | `auto` · `lite` · `gascity` |
| `sessions.maxConcurrent` | 10 | |
| `sessions.staleAfterDays` | 5 | |
| `sessions.terminalLocation` | `panel` | |
| `dispatch.requireFootprint` | false | Turn this on once footprints are real. |
| `dispatch.gateLabels` | `["needs-design","needs-decision"]` | |
| `footprint.excludeGlobs` | `["docs/**"]` | |
| `ranking.epicMode` | `epicFirst` | |
| `ranking.weights` | equal | Edited in settings.json. |
| `notifications.notifyOn` | `["needs-input","failed","slot-free"]` | Everything else goes only to the badge. |

The **epic order** is persisted per repository, in workspace state or bead metadata. It is not a setting.

### 6. Terminals = sessions
- Each live session is a terminal named `bead ‹id›`, with its cwd set to the worktree.
- **Attach** focuses that terminal.
- **Resume** (for a parked bead) creates a terminal in the worktree.
- **Hand back** clears held state through the pack.

### 7. Dispatch webview (`Bead Dispatch Live.dc.html`)
- **Dispatch bar** (full width, top). This is a bar of five segments, sized by count:
  - in session (solid blue);
  - in flight, no session (blue hatch);
  - eligible (green);
  - one step away / gated (red);
  - blocked 1 and blocked 2+ (greys).

  Below it:
  - **slot strip:** `cap` cells; in-session cells are solid, idle cells have a dashed gold border;
  - **parked strip:** one hatched cell per parked bead; click one to select it;
  - **headline:** "N of cap session slots idle · N eligible beads not started";
  - **sub-line about parked beads;**
  - **gated breakdown:** no criteria · gate label · footprint clash.
- **Three-column grid:** 300px | flexible | 340px.
  - **Left: Epic priority picker.**
    - Ranked rows with ▲▼ buttons (use drag-reorder in production).
    - Each row shows `●n` (in session) and `◌n` (parked), plus "n eligible · n open · n done".
    - Clicking a row focuses that epic.
    - A segmented toggle switches between Epic order first and Priority first.
  - **Centre:** a toggle between **Beads in epic** and **All epics**.
    - **Bead graph (skill tree):**
      - **Tiers, top to bottom:** BLOCKED 2+, BLOCKED 1, READY, IN FLIGHT. The tier 0 row ends with a **done** summary tile.
      - **Capstone pill** at the top shows the outcome the epic `tracks`.
      - **Tiles:** 132×84, radius 10. The number of tiles per row comes from the measured container width (a ResizeObserver).
      - **Tile states:**
        - eligible: 2px green border plus a 4px soft glow, labelled `ELIGIBLE · #rank`;
        - gated: 2px red border, labelled `NO CRITERIA`, `NEEDS DESIGN` or `FOOTPRINT CLASH`;
        - blocked: dashed grey with a **blocker-count badge**;
        - **in session:** 2px solid blue on a light blue fill, labelled `● IN SESSION`;
        - **in flight, no session:** 2px dashed blue (gold if stale), labelled `◌ NO SESSION · Nd`;
        - blocker outside this epic: dashed border in that epic's colour, labelled `OUTSIDE · ‹EPIC›`.
      - **Edges** are vertical béziers from blocker to blocked; cross-epic edges are dashed.
      - **Selecting a bead** draws its unblock path in **gold**.
    - **Epic map:**
      - Cards in priority order (auto-fill, minimum 250px), each with: rank, name, outcome (italic), a mini dispatch bar (done · in session · parked · eligible · gated · blocked), `● n in session` / `◌ n parked`, counts, and cross-epic "needs …" / "unblocks …".
      - Border: solid blue if the epic has a live session, dashed blue if it only has parked beads.
      - Filters: All · In flight · Has eligible.
      - Clicking a card opens that epic in the bead graph.
  - **Right: Bead panel.** Contains:
    - priority, with inheritance;
    - state chip;
    - id, type and epic;
    - title;
    - 4-segment gate strip;
    - reason line;
    - description excerpt;
    - **inferred footprint** chips (red when a held bead holds the file, with a tooltip naming it);
    - unblock path, grouped Start now / In flight / Gated / Also blocked;
    - Opens, Unblocks, Labels and Score (marked unjudged);
    - an **action that names the fix**: Sling now · Write acceptance criteria · Resolve: needs-design · Wait for X · Open X · Attach to session · Resume session or hand back.
- **Slot planner** (below):
  - **Slot cards:** in-session beads, then the batch, then free slots.
  - **Parked cards** in a separate row: dashed, with the age shown.
  - **Candidate table:** the top 18 eligible beads by rank. Columns: rank, P, id, title, epic, inferred footprint files, status against batch + in-flight, Add/Remove.
  - **Suggested batch:** greedy over rank, skipping file overlaps, up to the number of free slots.
  - **CTA:** Sling N.
  - **Clicking any slot or card** selects the bead and focuses its epic in the graph. **Keep this; George liked it.**
- **"How this data was derived" card:** shown while any field is inferred.

## Interactions & state
- **Webview state:** `selectedBeadId`, `focusEpicId`, `view` (beads|epics), `epicFilter`, `epicOrder[]`, `rankMode`, `batch[]`. Persist it with `getState`/`setState`, and keep epic order per repository.
- **Selection** is shared between the trees, the webview and QuickPicks. "Show Bead…" reveals the bead in all three.
- **Live updates:** watch `issues.jsonl` (or the bd daemon) and the session registry. Recompute the model on each change, then post a diff to the webview. Keep sort keys stable so tiles don't jump.
- **Motion:** opacity changes over 150ms only.

## Design tokens → VS Code theme variables
| Prototype | Meaning | Map to |
|---|---|---|
| `oklch(0.22 0.01 80)` ink / `oklch(0.99 0.003 80)` paper | text / surface | `--vscode-foreground` / `--vscode-editor-background` |
| `oklch(0.88 0.006 80)` line | borders | `--vscode-panel-border` / `--vscode-widget-border` |
| `oklch(0.5 0.01 80)` muted | secondary text | `--vscode-descriptionForeground` |
| `oklch(0.56 0.13 255)` blue | in session | `--vscode-charts-blue` |
| blue hatch | parked | `--vscode-charts-blue` at 40% in a hatch pattern |
| `oklch(0.58 0.12 150)` green | eligible | `--vscode-charts-green` |
| `oklch(0.56 0.16 28)` red | gated / collision | `--vscode-charts-red` / `--vscode-errorForeground` |
| `oklch(0.68 0.14 75)` gold | unblock path, stale, idle slot | `--vscode-charts-yellow` |
| greys | blocked | `--vscode-disabledForeground` |
| epic hues | identity | the six `--vscode-charts-*` colours, cycled. Never use red or green for an epic identity. |
| IBM Plex Sans / Mono | type | `--vscode-font-family` / `--vscode-editor-font-family` |

## Success metrics (instrument from day one)
- **Idle slots while eligible work waits.** This is the primary metric, and it should trend to 0.
- **Parked time:** median days a bead sits in flight with no session.
- **Collisions:** concurrent sessions touching the same file. The target is 0.
- **Time to first sling** after opening VS Code: under 1 minute.
- **Override rate:** how often George slings something other than #1.
- **Eligible share of open work, and beads merged per day.**

## Files
- `Bead Dispatch Live.dc.html`: the Dispatch webview reference, using real data.
- `VS Code Shell.dc.html`: placement of the native surfaces. Press Ctrl+Shift+P to see the commands, and use the Settings tab for the settings.
- `Bead Cards.dc.html`: earlier explorations (cards, graph treatments, opportunity cost). These are background only.
- `data/beads.json`: a slimmed export of George's repo (908 beads). `tools/export-beads.mjs` regenerates it.
- `support.js`: the runtime that opens the `.dc.html` references.
- `BeadWeaver Technical Design v2.md`: the spec.

## Suggested Claude Code prompt
> Read `design_handoff_bead_dispatch_views/README.md` and the spec. Plan first. Then implement `src/model/dispatch.ts` as pure functions with unit tests against `data/beads.json` as a fixture. Assert these counts: 304 open work items, 12 held, the gated breakdown, and a deterministic rank order. Next, build the native surfaces (trees, status bar, commands, settings and walkthrough), with sessions backed by VS Code terminals. Finally, build the Dispatch webview to match `Bead Dispatch Live.dc.html`, themed with `--vscode-*` variables. Stop after each phase so I can review.
