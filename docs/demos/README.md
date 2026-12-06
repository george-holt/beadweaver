# Demos

A bead's demo evidence is no longer tracked: it goes to `.beads/bw-media/<bead-id>/` in the main checkout, on the
machine that made it ([data placement](../design/data-placement.md), bw-vbsy.1). The folders that used to live here
(one per bead, and the named epic walkthroughs) were copied there, read back, and removed from the tree by
`scripts/demo/archive-demos.js` (bw-vbsy.5), so a machine that ran those beads still shows their evidence. What stays
tracked is each film's sources (scripts, plans, captions, slides, stills) and `explainer/voiceover/`, the author's own
voice; the generated narration (`narration/`) and every video (`*.mp4`, `*.webm`) are rebuilt by the runners and not
tracked. `npm run check:tree-media` fails if a tracked image, audio or video file is neither in an allowed folder nor
named by a page or test, or if a page links media that is not there. Five are longer-running video projects that
coexist, each with its own folder, runner and rule for what git tracks (rows below that mention a recording or narration
clips as tracked describe how it was; those files are no longer in the tree):

| Demo | Folder | Runner | Tracked |
|---|---|---|---|
| **promo** | `docs/demos/promo/shotN/` | `npm run demo:promo-capture` (`scripts/demo/promo/capture-all.js`; one shot: `npm run demo:promo-shotN`); edited in `video/` (Remotion) | nothing: the whole folder is gitignored (bw-vzhd.1), and the capture writes to the main checkout's copy even from a bead worktree (bw-zsvy) |
| **flagship** | `docs/demos/flagship/` | `npm run demo:flagship` (`scripts/demo/run-flagship-demo.js`) or `node scripts/demo/run-flagship-record.js` (a human drives, the window is recorded); narration: `npm run demo:narrate -- flagship` | `script.md` and every `take-N/` (recording, captions, narration clips, notes) |
| **flagship-dale** | `docs/demos/flagship-dale/` | narration: `npm run demo:narrate -- flagship-dale` (`scripts/demo/run-narrate.js`, voice `bm_george` from the script's own `voice:` line); the recording runners are being built under epic bw-dbjw | `script.md` and `narration/` (the script voiced before any take, bw-dbjw.7); `take-*/` is gitignored (bw-dbjw.2) |
| **make-tests-pass** | `docs/demos/make-tests-pass/` | `node scripts/demo/make-tests-pass/run.js` (dry run) or `--record --out <dir>` (bare VS Code window, 30fps capture, then `final.mp4` with a recorded mechanical-keyboard track (kbsim Alpaca samples, MIT) mixed from the session's keystroke log, bw-vqgf) | `script.md` only; takes go wherever `--out` points |
| **explainer** | `docs/demos/explainer/` | a new take, end to end: `npm run demo:explainer-take` (narration, word timings, slides, the three screen takes, assembly, review film; reuses each input still current, `-- --force` regenerates them all; `scripts/demo/explainer/take.js`, bw-kvgr). Parts: `npm run demo:narrate -- explainer` (`scripts/demo/run-narrate.js`, voice `bm_george` from the script's own `voice:` line; parse checked by `scripts/demo/explainer/script.test.js`) | `script.md`; `take-*/` is gitignored (bw-zdzd.1) |

**flagship** is the as-is script (the extension today, the `trip-split` project); **flagship-dale**
is the narrated "Dale" cut of the same storyline, its script moved here from `docs/drafts/` by
bw-dbjw.2. **explainer** is the longer film on why Beadweaver works the way it does, same
narrator; its script moved here from `docs/drafts/explainer/` by bw-zdzd.1 (its source material,
`value-prop.md`, stays there). A narration run reads `docs/demos/<demo>/script.md` and writes into that demo's
latest `take-N/`, or into `docs/demos/<demo>/narration/` when it has no take yet (docs/testing.md
"Demo narration").

Per-epic demos: [bw-tsjb](bw-tsjb/README.md) (the Dispatch panel shows each epic once, and the
fold controls work together; `npm run demo:capture-bw-tsjb`, bw-hgdw).

A gitignored take written inside a bead worktree is deleted with that worktree when the merge
queue lands the bead (bw-zsvy); record `flagship-dale` and `explainer` takes in the main checkout, or copy them
out before the bead lands.
