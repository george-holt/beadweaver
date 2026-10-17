# Handoff: Beadweaver dispatch views, revision 4

The bead graph, live state, actions and capacity.

## Overview

This revision answers the brief "showing what dispatched work is doing, and what needs me" (rev 3) and replaces revision 2's held-state treatment. It covers:

1. **A visual system**: one channel, one job. It applies to every dispatch surface.
2. **The bead graph**, rebuilt:
   - attention by weight;
   - a Needs planning band;
   - arcs that never cross a card;
   - spotlight by epic and state, which combine;
   - an all-epics canvas plus a single-epic view.
3. **Card actions**: a right-click menu with every lifecycle verb, Peek, and keyboard shortcuts on the hovered card.
4. **Motion** for "system working": Breathe (recommended), plus three alternatives.
5. **Capacity**: replace slots with a budget (5-hour window, weekly cap, heavier-model cap, or API spend) and **pools** (sessions, GPU, test cluster).
6. **Planning sessions**: Plan verbs with profiles, three planning states, inline questions or a spec document, review, a separate planning pool and a review cap.

## About the design files

The files in this bundle are **design references built in HTML**. They are prototypes that show the intended look and behaviour, not production code to copy.

The task is to recreate them in the Beadweaver extension's existing environment:
- the Dispatch panel webview (Preact, its own esbuild entry, `webview/dispatch/`);
- the model in `src/dispatch/model/`;
- sidebar trees through the VS Code TreeView API;
- theming through `--vscode-*` CSS variables. Hex values below are the Light Modern and Dark Modern equivalents, used for fidelity checks only.

Open `Dispatch Graph v4.dc.html` in a browser; it loads `data/scenario-v3.json`. The rev-3 exploration (four directions plus a full state table) is in `reference/`.

## Fidelity

**High fidelity** for the graph, cards, legend, Peek, the context menu, motion and capacity meters. Recreate the sizes, spacing, type and colour roles exactly, mapped to theme variables.

**Medium fidelity** for capacity section 3, which is a spec board. Its meters are hi-fi; its numbers are illustrative.

---

## 1. The visual system (applies everywhere)

Each visual channel answers exactly one question, the same way in every view: the graph, the sidebar strip, the trees and the status bar.

| Channel | Answers | Rule |
|---|---|---|
| **Position** | *When* can it happen | Left → right: **Ready → In flight → Next → Later**. Needs planning sits off the axis in its own band. Within a column, sort by attention level, then urgency, then rank. |
| **Weight** | *How much attention* | 3 levels (below). Weight is the strongest peripheral cue, so it carries the most important message. |
| **Hue** | *Whose move* | Red: you must act. Blue: the system has it. Green: ready. Grey: waiting. Neutral foreground: yours, by hand. Never the only signal. |
| **Icon + word** | *Exactly what* | Codicon plus a sentence-case word, always first on the card and the only semibold text. |
| **Line style** | *Real or provisional* | Solid means committed. Dashed means not real yet: queued, draft, needs planning, waiting for capacity. Dotted means outside the dispatcher. |
| **Motion** | *The system is working now* | Only for running+working, retrying+working and merging. |
| **Opacity** | *Your focus* | Reserved for spotlight (25%). No state ever dims itself. |
| **Size** | *Which view* | Card, chip and tree row share one anatomy (state → title → id) at three scales. Within a view, every card is the same size. |

### Attention levels

| Level | States | Card treatment |
|---|---|---|
| **Act now** | needs input, failed (stuck), awaiting merge, session lost, cleanup pending, running+stalled, yours+stale, merged-unverified | fill `color-mix(red 7%, raised)` (dark: 14%); `2px solid` red border; shadow `0 1px 2px rgba(0,0,0,.06), 0 6px 16px rgba(0,0,0,.09)` (dark: `0 1px 2px rgba(0,0,0,.45), 0 8px 22px rgba(0,0,0,.5)`); text in foreground |
| **Glance** | running, retrying, merging, queued (dashed), yours (border = muted fg), outside (dotted grey) | fill = surface; `1px` border in the hue; no shadow |
| **Ignore** | ready, blocked by 1 / 2+, draft, gated | transparent fill; `1px` hairline (`bd2`), dashed for draft/gated; title in muted fg (≥ 4.5:1 still holds) |

Stale `yours` moves out of Yours and into Needs you, so it is counted once.

### State → icon + word

| State (model) | Codicon | Word on card |
|---|---|---|
| draft | `edit` | Draft · approve |
| gated (no criteria / gate label) | `lock` | No criteria · Needs design · Needs decision |
| ready (eligible) | `circle-large-outline` | Ready |
| blocked | `circle-slash` | Blocked by 1 · Blocked by N |
| queued | `clock` | Queued 2m |
| waiting for capacity *(new)* | `clock` | Waiting for gpu · Waiting for window · 17:10 |
| running, working | `sync` (spins) | Working 23m |
| running, quiet | `sync` | Running |
| retrying | `refresh` (spins while working) | Retry 1/1 |
| verifying | `beaker` | Verifying |
| merging | `git-merge` | Merging 1/1 |
| running, stalled | `watch` | Silent 34m |
| session lost | `debug-disconnect` | Session lost |
| needs input | `question` | Question |
| failed | `error` | Stuck |
| awaiting merge | `git-pull-request` | Ready to merge |
| cleanup pending | `trash` | Cleanup |
| yours, stale | `person` (yellow) | Stale 5d |
| yours | `person` | Yours 3h 20m |
| outside the dispatcher | `link-external` | Outside |

Durations: `<60m` → `23m`; `<24h` → `3h 20m`; otherwise `5d`.

---

## 2. Screen: Dispatch panel → bead graph

Panel width in the prototype: **1600px**. A real editor tab is usually 1200–2000px. Below about 1400px, drop the right-hand inspector, since Peek covers it. Below about 1100px, the epic list becomes a dropdown.

### Layout (top to bottom)

1. **Tab strip** (35px). It is VS Code's own.
2. **Ledger row**: padding `14px 18px`, bottom border `1px bd`, flex with wrap, gap 8.
   - **Legend chips**, 7 of them, in this order: Needs you · System working · Queued · Yours · Ready · Blocked · Needs planning.
     - Each chip is 30px high, padding `0 11px`, radius 7, gap 7: icon 14px, then the count (600), then the label.
     - Each chip is drawn **at its attention level**, so the legend teaches the weight system.
     - Pinned: `outline: 2px solid btn; outline-offset: 2px`.
     - While another chip is spotlighted: opacity .45.
   - "Clear spotlight" (codicon `close`): shown only while a spotlight is active.
   - Flexible spacer.
   - **Capacity cluster** (§6): Window and Week mini-meters (128px wide), a pools chip, and the unused-capacity warning (`warning`, yellow).
   - **Sling…** button: 28px, radius 3, `btn` background.
3. **Body grid**: `232px | 1024px | 1fr`, gap 16, padding `16px 18px 20px`.
   - **Epic list (left)**:
     - Row 1 is "All epics", then one row per epic in epic order, then "No epic".
     - Rows have padding `8px 8px 8px 10px`, radius 7 and a `1px bd` border.
     - Line 1: the name (600, ellipsis).
     - Line 2: counts, each a codicon plus a number: `bell-dot` red (need you), `sync` blue (system + queue), `person` (yours), then "N ready".
     - Right: a 26px icon button `arrow-right`, which opens the single-epic view (`arrow-left` returns).
     - Spotlighted row: border `btn`, background `color-mix(btn 10%, bg)`.
     - Other rows while an epic is spotlighted: opacity .55.
   - **Canvas (centre)**: 1024px wide, background `canvas`, `1px bd` border, radius 10, height computed.
   - **Inspector (right)**: the pinned record of the selected bead. Contents:
     - the state line;
     - the title (15/600);
     - `bw-id · Epic · P2`;
     - the reason (`why`);
     - the session line;
     - verb buttons (the first one primary);
     - "Waiting on · N" and "Unblocks · N" lists (24px rows, clickable to select).

### Canvas geometry

| Thing | Value |
|---|---|
| Column x (left edge) | Ready **16** · In flight **238** · Next **524** · Later **810** |
| Card | **208 × 52**, radius 8, padding `0 10px` |
| Vertical step | 60 (8px gap) |
| Column headers | y = 12. "Ready · can start", "In flight · now", "Next · blocked by 1 step", "Later · 2+ steps" (12/600 + 12 muted) |
| Lane | starts at y = 40; `1px bd` top border; header at +10: epic name 13/600 + `bw-id · P1 · N open · N done · N deferred` (12 muted). Cards start at lane y + 40 |
| Needs planning band | lane y + columns height + 6. Left 10, width 1002, `1px dashed bd2`, radius 9. Header at +8: `checklist` icon + "Needs planning" (12/600) + "N · reasons" (muted). Its cards sit **in the same four column x's**, at band y + 32, wrapping every 4. Height = 32 + rows × 60 + 4 |
| Lane height | to the band bottom + 16, or the columns bottom + 8 if there is no band |

**Columns by depth:**
- depth 0 = Ready or In flight;
- depth 1 = Next: every blocker is depth 0;
- depth ≥ 2 = Later.

`depth(b) = 1 + max(depth(blocker))` over open blockers. Cycles are guarded by a 20-step limit.

Within Next and Later, sort by the minimum y of the bead's blockers, to cut crossings.

### Card anatomy

```
[icon 14] [State word 12/600, ellipsis] ··· [id 12, muted]   ← line 1, 16px line-height
[Title 13/400, one line, ellipsis]                          ← line 2, 18px line-height
```

- The id is shown **without** the `bw-` prefix on cards (`rep.3`), and with it in the inspector and Peek.
- Selected card: `outline: 2px solid btn; outline-offset: 2px`.
- Text sits on `z-index: 1` above the motion layer.

### Edges

**Rule:** as smooth as possible, but **an edge never crosses a card**.

- **Endpoints:** start at the blocker's right edge, mid-height; end at the dependent's left edge, mid-height, with a 3px dot.
- **Adjacent columns:** one cubic with horizontal tangents: `M sx,sy C sx+dx,sy tx−dx,ty tx,ty`, where `dx = max(8, (tx−sx)·0.5)`.
- **Skipping columns:** for each intermediate column, pick a free y in that column:
  - try the current y first;
  - otherwise try each card's top − 4 or bottom + 4;
  - take the nearest candidate that is outside every card (4px margin).

  Then run flat through the column (`L`) between `cx−6` and `cx+CW+6`, joined by horizontal-tangent cubics. Only the four real column x's are waypoint columns.
- **Cross-lane edges:** these cross lanes inside a single gutter, which holds no cards because band cards are column-aligned.
- **Convergence:** edges into one bead converge on its dot, so they bundle naturally.
- **Default stroke:** `edge` colour, 1.25px.
- **Selection path:** the transitive blockers and dependents of the selected bead are drawn in `fg` at 2px, on top.
- **Spotlight:** an edge whose two ends aren't both visible drops to opacity .2.

### Spotlight

- **Triggers:**
  - **Click a legend chip:** pins a state group; click it again to unpin.
  - **Hover a chip:** a temporary look that overrides the pinned state while hovered.
  - **Click an epic row:** pins an epic, in the all-epics view.
- **Combining:** epic AND state.
- **Effect:** non-matching cards, lanes and edges go to **opacity .25** (transition .2s). Positions never change.
- **Needs planning band:** dims unless the state spotlight is `plan` or empty, and the epic matches.

### Single-epic view

The same layout with one lane, selected with the epic row's arrow. "All epics" or the arrow returns. Spotlighting an epic is not available in this view.

---

## 3. Card actions

### Context menu: right-click any card

In production use VS Code's **native webview context menu**: `webview/context` contributions with a `data-vscode-context` attribute per card, as decided in bw-jxcp. The prototype draws a look-alike:
- 236px wide, padding 4;
- items 24px, padding `0 10px`, radius 4;
- hover: `#0078d4` background with white text;
- separators 1px with `6px` side margins;
- key hints at 11px, opacity .7.

**Groups, in order:**

1. **State verbs**, all from the lifecycle contract:

| State | Verbs |
|---|---|
| ready | **Sling** |
| draft | **Approve** |
| running, quiet, retrying | **Connect…** |
| running + stalled | **Connect…**, Send Back… |
| needs input | **Answer Questions…**, Connect… |
| failed | **Connect…**, Send Back…, Set Aside… |
| awaiting merge | **Merge**, Merge…, Open Diff, Send Back… |
| session lost | **Relaunch**, Hand Back… |
| yours, yours + stale | **Open Worktree**, Hand Back… |
| queued, merging, cleanup pending, outside, gated, blocked | none |

Verb convention: "Merge" acts at once; "Merge…" opens an interactive step first.

2. **Peek** (Space) and **Open Bead** (Enter).
3. **Spotlight Epic** and **Spotlight State** (the state group of this card).
4. **Copy Bead ID**, plus **Copy Session ID** when the bead has a session.

Right-clicking also selects the card.

### Keyboard on the hovered card (no travel)

| Key | Action |
|---|---|
| **S** | Sling, if the bead is ready |
| **Space** | Toggle Peek |
| **Enter** | Select (Open Bead) |
| **Esc** | Close the menu and Peek |

These are ignored while the focus is in an input. In production, also support the focused card, `tabindex` with roving focus, for keyboard-only use.

### Peek

**Triggers:** Space on the hovered card, a double-click, or Peek in the menu. Space, Esc, the × or a click outside closes it.

**Popover:**
- 340px wide, padding `14px 16px`, radius 10;
- background `raised`, border `1px bd2`, shadow `0 12px 32px rgba(0,0,0,.22)`;
- placed **beside the card**: x = card.x + 216 when card.x < 560, otherwise card.x − 348; y = card.y − 8, clamped to the canvas.

**Content, top to bottom:**
- the state line + "· Act now/Glance/Ignore" + ×;
- the title (15/600);
- `bw-id · Epic · P2`;
- the reason;
- the session line;
- two columns, "Waiting on" and "Unblocks";
- verb buttons;
- the hint "Space or Esc closes · Enter opens the bead".

**Do not** use hover-expand: it fires on every pass and covers neighbouring cards.

**Not in scope:** a picture-in-picture session window was prototyped and dropped. Connect… opens the session's terminal as it does today.

### Verbs mutate state (the prototype only demos this)

| Verb | Demo transition |
|---|---|
| Sling | → queued, then running after 2.5s |
| Merge / Merge… | → merging, then merged after 4s; dependents drop the blocker and become ready when it was their last |
| Answer Questions…, Relaunch | → running |
| Send Back… | → retrying |
| Set Aside… | → deferred |
| Hand Back… | → ready, or gated without criteria |
| Approve | → ready, or gated without criteria |

In the real build, these go through `DispatchActions`. The model re-derives on the next snapshot; the webview never derives state.

---

## 4. Motion for "system working"

- **Applies to any agent activity, meaning anything spending tokens:**
  - running with `session.working`;
  - retrying with `session.working`;
  - **verifying**;
  - merging;
  - **planning**.

  Never queued, quiet (no output now), stalled, waiting for capacity, or any act-now state.
- **New system state, verifying:** `dispatch-running` with session phase `verifying`, shown with a `beaker` icon and the word "Verifying". It is the verify step running in the refinery checkout after the session exits. Demo: Sling → Queued (2.5s) → Working (6s) → Verifying (4s) → Ready to merge.
- **Layer:** an absolutely positioned layer, `inset: 0`, `border-radius: inherit`, `pointer-events: none`, `z-index: 0`, with the card text at `z-index: 1`.
- **Phase:** all cards share **one phase**: the animation delay is `−(epoch % period)`, computed once at mount.

| Option | Spec |
|---|---|
| **Breathe** (default, recommended) | Layer background `color-mix(blue 10%, transparent)`; `opacity` 0.2 → 1 → 0.2, **5s ease-in-out infinite**. A single flat tint, so no banding. |
| Glow | Two blobs, each 60% wide, top/bottom −40%, radius 50%, background blue, opacity .13, `filter: blur(16px)`; `translateX(-100%)` → `translateX(167%)`, 5s linear, offset 2.5s from each other so one is always on the card. |
| Edge | A 300%-square `conic-gradient(transparent 0 62%, blue@70% 82%, transparent)` rotating at 5s linear, masked by an inner `inset: 1.5px` surface, plus a 5% blue tint. A light travels the border. |
| Wave | A repeating 200%-wide linear gradient at 8% blue, `translateX(-50%→0)`, 5s linear. Kept for reference; it bands on 8-bit displays. |

- **Spin:** the sync and refresh icons use `codicon-modifier-spin`, only while working.
- **`prefers-reduced-motion`:** every option becomes a static `color-mix(blue 6%, transparent)` layer, the spin stops, and the word ("Working 23m") remains.

---

## 5. Lifecycle additions for `conventions.md`

**New label:** `dispatch-waiting`. It is held, `in_progress`, and **holds no slot**.

- It means slung, but a pool or the budget has no room right now.
- **Metadata:** `dispatch_wait_reason`:
  - `pool:<name>`;
  - `window:<resetISO>`;
  - `week:<resetISO>`;
  - `heavy:<resetISO>`;
  - `api:month`.
- **Leaves:** when the constraint clears, the launcher starts it and it becomes `dispatch-running`.
- **Shown as:** the system's move, dashed blue, `clock`, "Waiting for gpu", "Waiting for window · 17:10".
- **Never in Needs you,** unless it waits longer than `dispatch.waitAlertMinutes`.
- **Alternative:** if you would rather not add a label, keep `dispatch-queued` and add `dispatch_wait_reason` to it. Either way, the UI is the same.

---

## 6. Capacity: budget, not slots

### Model

Replace `lite.maxSessions` as the main control with a **budget** and **pools**.

**Budget meters.** Each has `used`, `projected` (by its reset, at the current burn rate), `reserve`, `pace` and `resetAt`.

| Plan | Meters |
|---|---|
| Subscription, Pro | 5-hour window (rolling) · weekly (all models) |
| Subscription, Max | the above + **heavier-model weekly cap** |
| API | monthly spend vs. budget (pace = day/days) · tokens-per-minute rate limit (a throttle, not a budget: sessions back off) |

**Dispatcher rule, in priority order:**

1. Never spend into a reserve.
2. Stay at or under the weekly pace line; for API, the monthly pace.
3. Within that, **fill the current window before it resets** (use it or lose it). Near a reset, prefer beads that finish quickly.
4. Pick the model by need, then by whichever cap has room. For example, planning and hard beads go to the heavier model when its cap is under pace.
5. Start a bead only if **every pool** it needs has room.

**Reserve defaults** (recommended): **15% of each window** and a **10% weekly floor**.
- After about a week, suggest a tuned value. The dispatcher measures its own spend, so everything else in the shared pool is the user's own use. For example: "you use about 9% of a window yourself; lower the reserve to 10%?"
- The user accepts or ignores the suggestion; never auto-apply it.

**Pools** (`pool:*` labels, eligibility rule 4, already in the spec):

| Pool | Meaning | Example |
|---|---|---|
| `sessions` | concurrent sessions you can review; replaces `maxSessions` | 8 |
| `gpu`, `test-cluster`, `staging-db`… | real shared resources | 1, 3, 1 |

- Settings: `beadweaver.pools`, a map of name to size.
- A bead with `pool:gpu` needs a free gpu unit, and so on.
- When the window would go unused, the warning names the shortfall, e.g. "Sling 3 more to use it". If the `sessions` pool is the limit, it offers to raise it.

**Data sources (verify first):**
- the window and week percentages and reset times, as shown in Claude's usage view (`reference/claude-usage-view.png`);
- per-bead spend from each session's usage report (`claude -p --output-format json`);
- for API, the account's spend and rate-limit headers.

If a percentage isn't readable, estimate it from measured spend and label it "estimated".

### UI

**Ledger, compact** (superseded bw-rnhf; see that bead's pace-projection spec for the current design — no
reserve zone, no pace tick, 176px wide, a four-row stack with a used mark and a projected mark on the bar).
Original rev-4 design, kept for history:
- two mini-meters, each 128 wide: the label (11px muted) and the value (11/600) above a 6px bar, radius 3;
- **used** fill blue;
- then **projected**, `color-mix(blue 35%, track)`;
- **reserve** at the right end: background = bg, `2px` muted left border;
- **pace tick**, week only: 2px foreground, overhanging by 1px;
- tooltip: the full sentence;
- then a pools chip (`server-process` icon, "Sessions 4/8 · gpu 1/1 · test-cluster 2/3");
- then the yellow `warning` with "13% of this window goes unused at this pace · 19 ready".

**Full meters** (Settings or the capacity view, section 3a/3b):
- a row: label (13/600, no wrap) + descriptor (muted, ellipsis) + value (600) + unit;
- a 10px bar, radius 5;
- a status row: reset time on the left; status text on the right, with an icon:
  - `warning` yellow: will expire unused;
  - `check` green: under pace;
  - `arrow-down` yellow: ahead of pace, throttling;
- legend: used · projected by reset · your reserve · pace.

**Status bar:** `$(pulse) Window 46% · Week 62% · 7 need you`, with the warning background when the window will go unused while ready work waits.

---

## 7. Planning sessions

Planning keeps the runway full: slinging spends ready beads, and planning makes more of them. A planning session is a second kind of session, using the same visual grammar as execution.

**Where it shows:** every planning state stays in the **Needs planning band**, because the bead still has no "when". Weight carries the attention, as everywhere else.

### States and labels

| State | Label | Group / level | Card |
|---|---|---|---|
| Plan queued | `dispatch-planning`, plus metadata `dispatch_wait_reason: pool:planning` | queue · glance | dashed blue, `clock`, "Plan queued" |
| Planning | `dispatch-planning` | system · glance | blue, `sync`, "Planning · deep"; **Breathe** motion |
| Plan questions | `dispatch-plan-input` | you · act now | `question`, "3 plan questions". **Blocks:** planning pauses until every question has an answer |
| Plan to review | `dispatch-plan-review` | you · act now | `checklist`, "Plan to review" |
| Ready | none | ready · ignore | after **Approve Plan**: the criteria are written, gate labels and `draft` removed |

**Verbs:**

| State | Verbs |
|---|---|
| gated | **Plan · Deep**, Plan · Quick |
| draft | **Plan · Deep**, Plan · Quick, Approve |
| plan queued, planning | Cancel Plan |
| plan questions | **Answer Questions…**, Cancel Plan |
| plan to review | **Review Plan…**, Approve Plan, Send Back… |

- **Send Back…** returns the bead to Planning with your note. **Cancel Plan** restores the bead's earlier state and labels.
- **Shortcut:** hover a band card and press **P** for Plan · Deep.
- **Plan N:** a button in each band header plans every gated or draft bead in that lane.

### Decisions (the user's)

- **Manual only:** nothing starts planning automatically.
- **Runway is measured in ready beads.** Setting `dispatch.runwayTarget`, default 10. Below the target, each band header shows a yellow "Runway low: fewer than 10 ready".
- **Separate planning pool:** `pools.planning`, default 2. Extra plans queue. The ledger's pools chip shows "Planning n/2".
- **Questions block** the plan.
- **Review cap 5:** with 5 plans in Plan questions or Plan to review, Plan is refused with a ledger notice: "5 plans are waiting on you. Answer or review one before starting another."

### Profiles (my choice: the user left the dimensions open)

A profile is named in settings (`beadweaver.planning.profiles`) and sets **model, effort, agent prompt, and a spend cap per plan**. Each profile appears as a `Plan · <name>` verb.

| Profile | Model | Effort | Agent | Cap |
|---|---|---|---|---|
| Deep (default, P) | Opus | high | planner | ≤ 3% of week |
| Quick | Sonnet | medium | planner | ≤ 1% of week |

Spend counts against whichever capacity meter the model draws on (§6). Deep plans usually use the heavier-model cap.

### Two answer formats

The planner picks the format.

- **Inline:** at most 3 questions, each with fixed options. They are answered as chips inside **Peek** (400px wide when it holds questions or a review). A "Send answers and resume planning" button is enabled once every question is answered.
- **Spec document:** used when there are more than 3 questions, any open-ended question, or a `needs-design` / `needs-decision` gate. The planner writes **`.beads/plans/<id>.md`** with each question as a markdown callout.
  - **Opening it:** "Open spec to answer" opens it as an **editor tab**, which the prototype draws as a full-panel overlay with its own tab strip.
  - **Body** (max width 820, padding `36px 56px`, 14/1.6): the file path · profile, the title (26/600), the state line, then the sections (17/600 headings).
  - **"Open questions":** each question is a card. Unanswered: `2px` red border; answered: `1px bd2`. Each card has a status icon (`circle-large-outline` red, or `pass-filled` green), option chips, and a free-text textarea. A question counts as answered with an option, text, or both.
  - **Right rail** (300px): the outline ("n of N answered") and the questions with status.
  - **Tab-strip actions:** Send answers (questions mode), or Send Back… / Approve Plan (review mode).
  - Because it is a real file, questions can also be answered in any editor or another Claude session. The planner reads the callouts back.

**Callout format in the file** (proposed):

```md
> [!QUESTION] Q2. Can SSO users still sign in with a password?
> - [ ] No, SSO only
> - [ ] Yes, as a fallback
> - [ ] Admin decides per org
>
> Answer:
```

### Review

In Peek, or in the same document in review mode, show:
- **Decisions:** each question with its answer;
- **Acceptance criteria, proposed:** each line with a green `add` icon on a 9% green tint;
- **New beads, proposed:** dashed rows, from a split;
- **Dependencies, proposed:** "Blocked by …".

**Approve Plan** writes them to the bead or beads and makes the bead Ready.

**Future, not built:** draw the proposed beads and edges as dashed ghosts on the graph while a review is open.

---

## Design tokens (prototype values; map to theme variables)

| Role | Light Modern | Dark Modern | Suggested variable |
|---|---|---|---|
| bg | `#ffffff` | `#1f1f1f` | `--vscode-editor-background` |
| canvas | `#f6f6f6` | `#181818` | `--vscode-sideBar-background` |
| surface (glance card) | `#ffffff` | `#232323` | `--vscode-editorWidget-background` |
| raised (act card base, Peek) | `#ffffff` | `#2a2a2a` | `--vscode-editorHoverWidget-background` |
| fg | `#2b2b2b` | `#e2e2e2` | `--vscode-foreground` |
| mut | `#616161` | `#a0a0a0` | `--vscode-descriptionForeground` |
| bd | `#e5e5e5` | `#2b2b2b` | `--vscode-panel-border` |
| bd2 | `#cfcfcf` | `#444444` | `--vscode-widget-border` |
| edge | `#c2c2c2` | `#4d4d4d` | `--vscode-editorIndentGuide-background` |
| blue: system | `#1a85ff` | `#3794ff` | `--vscode-charts-blue` |
| red: you | `#e51400` | `#f14c4c` | `--vscode-charts-red` |
| green: ready | `#388a34` | `#89d185` | `--vscode-charts-green` |
| yellow: idle/stale | `#bf8803` | `#cca700` | `--vscode-charts-yellow` |
| grey: waiting | `#8a8a8a` | `#8b8b8b` | `--vscode-disabledForeground` |
| button | `#005fb8` | `#0078d4` | `--vscode-button-background` |
| secondary button | `#e5e5e5` / fg `#2b2b2b` | `#313131` / fg `#e2e2e2` | `--vscode-button-secondaryBackground` |
| menu | `#ffffff`, border `#d4d4d4` | `#1f1f1f`, border `#454545` | native |

Purple (downstream of the selection) and orange (critical path) are unchanged from rev 2, and unused in this revision.

**Type:**
- font: `--vscode-font-family` (Segoe UI on Windows);
- sizes **12** (meta, state word) and **13** (titles, body); 15 for inspector and Peek titles;
- weights **400 / 600** only;
- sentence case; `font-variant-numeric: tabular-nums`.

**Radii:** card 8 · chip 7 · band 9 · popover 10 · button 3 · menu item 4.

**Spacing:** card gap 8 · column gutters 14 (Ready→In flight) and 78 · panel padding 18.

**Icons:** codicons only.

---

## Files

| File | What it is |
|---|---|
| `Dispatch Graph v4.dc.html` | **The design.** From the top: Turn 4, Planning · Turn 3, Capacity · Turn 2, Motion options · Turn 1, the visual system plus the live graph. Tweaks: theme, motion, reduced motion. |
| `data/scenario-v3.json` | The 62-bead scenario from the rev-3 brief, with explicit `state` per bead. "Now" = 2026-10-06 15:00 UTC. |
| `support.js` | The runtime that makes `.dc.html` files open in a browser. Not part of the product. |
| `reference/Dispatch States v3.dc.html` | The rev-3 exploration: directions A–D in light and dark, with a state-by-state table. The graph-first direction (A) evolved into v4. |
| `reference/claude-usage-view.png` | The usage readout the capacity meters must read from. |

## Suggested build order

1. **Model**: add `attention` (act/glance/ignore), `group` (the legend key) and `depth` per bead to `DispatchModel`. Add `dispatch-waiting`. Pin the derivations with unit tests against `scenario-v3.json`.
2. **Graph**: column layout, lanes, the planning band, card anatomy and weights. Then edges and the routing rule; test that no path sample falls inside a card rect.
3. **Spotlight** and selection path.
4. **Context menu** (native `webview/context`), keyboard shortcuts and Peek.
5. **Motion** (Breathe) plus the reduced-motion fallback.
6. **Capacity**: data-source spike first, then meters, then pools and the dispatcher rule in the launcher.
7. **Planning**: the three labels and states, profiles in settings, the planning pool and review cap, inline questions in Peek, then the plan-file format, its editor tab, and review.
