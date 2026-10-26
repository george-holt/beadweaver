# Explainer film, sections 2 and 3: the take (bw-zdzd.4)

`npm run demo:explainer -- --section 2,3 --record --out docs/demos/bw-zdzd.4` (scripts/demo/explainer/run.js →
sections23.js → src/test/demo/explainerSections23.demo.ts), recorded 2026-10-26 on the 4K screen at 3840x2088, 30 fps.
Judge it against [docs/demos/explainer/script.md](../explainer/script.md), sections 2 (1:50–2:25) and 3 (2:25–3:25).

| File | What it is |
|---|---|
| recording.mp4 | the take, about 95 s: section 2 from 0 s, section 3 from 35 s |
| beats.json | where each beat starts in the take: `idea` 0 s, `plan` 35 s, `read` 55 s, `confirm` 80 s |
| clicks.json | the four scripted clicks for the film's pointer (Open Dispatch, Dispatch tab, `yes`, Open Dispatch) |
| sections23.json | what the scenario read off the screen and from bd: the plan, its Customer value and `[review]` lines, the bar, `bd ready`, `bd blocked` |
| frame-01..05.png | stills at 4, 20, 45, 70 and 92 s (half size) |

## Frames against the Screen directions

1. **frame-01 (4 s), section 2:** the Beadweaver sidebar, nothing planned.
2. **frame-02 (20 s), section 2:** the Dispatch panel on its Dispatch tab, "No open beads": the epic's row and its bar
   only appear once section 3's `yes` creates the epic (the human's call, 2026-10-26: an empty panel rather than a
   second, pre-seeded epic).
3. **frame-03 (45 s), 2:25:** the planning chat opening on the epic's "Customer value:" paragraph.
4. **frame-04 (70 s), 2:45:** the rest of the plan: each piece with its criteria, `2. [review] the README reads well…`,
   the one blocks edge, and the question. Nothing exists yet.
5. **frame-05 (92 s), 3:10:** after `yes`, the Dispatch panel: the new epic's bar reads 2 Ready, 1 Blocked.

## Deviations from the bead's first wording

- **No Drafts page and no Approve.** The bead asked for "Drafts (3)" and Approve on each row; nothing has made drafts
  since bw-pyyk, and script draft 1.1 replaced them with the planning chat's `yes`. The human chose to follow the
  script (2026-10-26).
- **2:25 and 2:45 show the same screen.** The planning chat prints the whole plan at once (dale/plan-chat.js), so the
  frame does not change between "opens on the Customer value" and "the rest of the plan"; the edit can zoom or
  highlight the paragraph each beat names.
- The sidebar's Views list still shows **Drafts** (dormant until bw-qktp removes it).
- The status bar's **"2 metric alerts (1d old)"** comes from the capture machine, not from the workspace (as in
  bw-dbjw.5's take).
