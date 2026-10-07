# Prompt for Claude Code

Paste this into Claude Code from the Beadweaver repo root, after copying this folder to `docs/design/source/dispatch-views-rev4/`.

---

Read `docs/design/source/dispatch-views-rev4/README.md` in full. Then open `Dispatch Graph v4.dc.html` in a browser (it loads `data/scenario-v3.json`) and use it as the visual reference.

This is revision 4 of the dispatch-views design. The HTML is a **design reference**: rebuild it inside our existing code, don't copy it. Our existing code is:
- the Preact Dispatch panel (`webview/dispatch/`);
- the pure model (`src/dispatch/model/`);
- `DispatchActions`;
- the native TreeViews;
- `--vscode-*` theme variables.

Rules from our specs still hold:
- the model is pure;
- webviews never derive state;
- every write goes through `DispatchActions` / `Launcher`;
- one `dispatch-*` label per held bead.

Before writing code:
1. Compare the README's §5 (lifecycle additions), §6 (capacity) and §7 (planning) against `docs/design/conventions.md` and `docs/design/dispatch-views.md`. List every conflict and every new label, setting or metadata key.
2. Run the capacity data-source spike (README §6, "Data sources"). Can we read the 5-hour window and weekly percentages, and their reset times? Can we get per-session usage from `claude -p --output-format json`? Report what is readable, what is estimated, and how.
3. Propose the beads to file under a new epic, following the README's "Suggested build order". Put the decisions you need from me at the top.

Wait for my answers before you file beads or change code.

Fidelity: **high**. Match the sizes, spacing, type, weights and colour roles listed in the README, mapped to theme variables. The checks that matter most are:
- an edge never crosses a card: unit-test path samples against card rects;
- the attention-level and state-to-icon+word tables;
- Breathe motion with a reduced-motion fallback;
- the right-click verbs per state through native `webview/context` menus.
