# Cold open prototype (bw-ysqd)

A 23 s film of its own: product footage on one left-to-right camera move, voiced in the explainer's narrator
(`bm_george`). It opens the explainer: `scripts/demo/explainer/assemble.js` joins it before the title card on every take
(bw-fjvz, [explainer README](../explainer/README.md)), and the explainer is drawn at its 60 fps. It is still built on
its own (below) and nothing under `docs/demos/explainer` is written by building it. Script: [script.md](script.md). Film: `film.mp4`, built by the command below and not tracked. Stills (one per shot at its
cue, the camera at rest at Merge, frames in and around every dissolve): [stills/](stills/), listed with their times in
[film.json](film.json).

```
npm run demo:narrate -- cold-open     # the voice (cache in narration/), 20.8 s
npm run demo:cold-open                # film.mp4, stills/, film.json
npm run demo:cold-open-spec -- --scene spec --record       # re-film shot 1 (see "The footage"); --scene questions for shot 2
node --test scripts/demo/cold-open/plan.test.js    # the assembly test
```

## The footage

Shots 1 and 2 are the film's own recordings (`footage/spec/`, `footage/questions/`, scenarios
`src/test/demo/coldOpenSpec.demo.ts` and `coldOpenQuestions.demo.ts`, runner `scripts/demo/cold-open/record.js`): the spec as
its **preview alone, full width** (the explainer's take shows the editor and the preview side by side, which read as two
things at once), and the agent's questions in a terminal drawn at font size 30 (the explainer's take is small type in the
window's corner that its follow camera zooms to 1.6x; at this film's one steady 1.4x it could not be read). `--record` films
the primary screen, so nothing else may be in front of it: the first questions take had a VLC window over it.

Shots 3 to 5 are `footage/sections457`, the only footage of the explainer's takes the film uses, filmed for this film
with the new emphasis looks (`src/test/demo/emphasis.ts`: the rest dimmed and a warm wash for blocks, a marker band for text, a
fading ring for buttons) in place of the old gold outline: `node scripts/demo/explainer/run.js --section 4,5,7 --record --out
docs/demos/cold-open/footage/sections457`. `HIGHLIGHT` (beatCues.ts) now draws those looks, so the next explainer take has
them too; the explainer's recorded takes and film are untouched. The recording includes a slow walk down the decision page
(`BW_COLD_OPEN_WALK=1` in front of that command; the scenario's block is marked and off for the explainer's own take) and
holds the graph with the beads running unlit for five more seconds (`BW_COLD_OPEN_RUNNING_HOLD=5`, also off by default); the
command is `BW_COLD_OPEN_WALK=1 BW_COLD_OPEN_RUNNING_HOLD=5 node scripts/demo/explainer/run.js ...`. Marks
`running-hold` and `walk-top` to `walk-end` are in `beats.json`: the graph held from 59.6 s (the cards lit from 64.6 s), the walk at 194.2 s, Merge clicked at 217.7 s. (Refilmed 2026-12-01, bw-fjvz: the walk no longer lights the Acceptance criteria heading, whose scroll-into-view jumped the page back up at the end of the scroll.)

## How it is built

`scripts/demo/cold-open/plan.js` is pure: `words.json` (faster-whisper's timings of the voiced clip) -> cues -> clips ->
dissolves -> the camera's path. `build.js` runs ffmpeg on it: one crop of its recording per clip, `xfade` for each dissolve,
the narration delayed 1 s (the spec is on screen first), a one-second fade out.

| Shot | Cue | Footage (recording, second) |
|---|---|---|
| 1 | "a small spec" | `footage/spec` 0.8 s: the spec's preview, full width |
| 2 | "your agent asked a few questions" | `footage/questions` 14.5 s: the features question up, its boxes ticked one by one by 17.3 s; only 3.25 s of the take is used and its last frame is held, because the take scrolls at about 18 s |
| 3 | "broke it down into pieces", "three agents building", "some finished work to review" | sections457 58.4 s: the Dependencies graph with the three pieces running, their bars moving, one shot of about 5.8 s (58.4 s is after Beadweaver's own zoom-to-fit on opening the tab has settled; 5.6 s of the take is used and its last frame held, because the take lights the cards from 64.6 s). The Ready graph and the Now board are not shown: the graph is only on screen while the beads are working |
| 4 | "and merge" | sections457 215.5 s: the decision screen's evidence and Merge, the pointer gliding on to Merge, pressed at 217.7 s (reached by a dip through the dark from the graph) |
| 5 | "Every change comes with a purpose and proof that it works" to the end | sections457 from 194.7 s: the walk down the decision page, the camera still (a dip in from the Merge shot): one slow, steady scroll of 6.2 s (1 s ramps at each end) from the page's top, through the Customer value and the Checks (5 of 5 and the run) to the Acceptance criteria, where it stops with nothing lit and the Checks and the first criterion's evidence in view, held for 3.5 s before the fade |

## The camera

One velocity profile in `plan.js`, `panD(T, moves)`: each move eases in (0.6 s), travels at 3.2% of the frame width a second
(87.8 source px/s) at a 1.4x crop, and eases out (0.8 s). There is one move, from the start to rest 0.45 s before Merge, and the camera stays at rest through the walk down the decision
page (`moves` in `plan.js` is a list so that a stop could be added; there is none, the one that was there existed only for a
transition that is gone). Every clip's crop is `x0 + panD(T) - panD(clip
start)`, so a clip moves at that speed whatever surrounds it, and in a dissolve both clips are moving at it: the explainer's
crossfade (assemble.js "lends its last frame") freezes the outgoing frame and would stop the pan, so this film does not use
it. The film is 60 fps, and the pan is cropped from the recording scaled up 2x so it moves in half source pixels (a whole-pixel crop at 30 fps shimmered on text). Dissolves are 20 frames (0.333 s) each (the questions to the graph, the graph to the decision screen and the decision screen to the walk dip through the dark, `fadeblack`, because crossfading text over text is two busy layouts at once).

Where the bead's description and the footage differ:

- **Left-aligned pages open on padding.** The spec, the terminal and the Now board's first column all start at the window's
  left edge, and the camera only moves right, so those clips open left of the recording, on 360 px of the page's own dark
  (`#101114`), and the pan carries the text into the middle without ever cropping its left edge (the assembly test checks).
- **Merge is at the window's far left edge** (recording x 45), so the camera can only be there at rest if it started left of
  the recording: shot 5 pads the same way.
- **Shot 6 does not show the bar moving the piece to Merged.** Take 22's recording ends 2.8 s after Merge ("Queued for
  merge" toast), so shot 6 holds that last frame. Showing Merged needs a longer recording.
