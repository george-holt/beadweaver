# Cold open prototype (bw-ysqd)

A 26 s film of its own: product footage on one left-to-right camera move, voiced by the user's recorded voice, which is
the default (bw-teyu; the read is the explainer's `voiceover/00-cold-open.wav`, cut by `npm run demo:align-voiceover --
--cold-open --wav <the read>`). `BW_NARRATION=kokoro` asks for the generated narrator (`bm_george`) instead: a 23 s film.
The film stops with the command that fixes it if the recording is missing, and never switches voice by itself. It opens the explainer: `scripts/demo/explainer/assemble.js` joins it before the title card on every take
(bw-fjvz, [explainer README](../explainer/README.md)), and the explainer is drawn at its 60 fps. Script:
[script.md](script.md). Stills (one per shot at its cue, the camera at rest at Merge, frames in and around every
dissolve): [stills/](stills/), listed with their times in [film.json](film.json).

It is made in one of two ways (bw-djga), both from one recording of the explainer's sections 4, 5 and 7:

- **With the explainer.** `npm run demo:explainer-take` films both. The cold open is cut from that take's own recordings
  and written to `docs/demos/explainer/take-<n>/cold-open/film.mp4`, a video of its own, then put at the front of the take.
- **On its own**, as `docs/demos/cold-open/film.mp4` (not tracked):

```
npm run demo:cold-open                             # from the newest footage already filmed (footage/ here, or an explainer take)
npm run demo:cold-open -- --footage <take folder>  # from that explainer take
npm run demo:cold-open-take                        # film its three recordings fresh into footage/, then build it
```

The pieces, when only one is wanted:

```
npm run demo:narrate -- cold-open                      # the generated voice (BW_NARRATION=kokoro only; cache in narration/), 20.8 s
npm run demo:cold-open-spec -- --scene spec --record   # re-film shot 1 (see "The footage"); --scene questions for shot 2
node --test scripts/demo/cold-open/*.test.js           # the tests
```

Filming records the primary screen, so it is done in the main checkout with the screen left alone.

## The footage

Shots 1 and 2 are the film's own recordings (`footage/spec/`, `footage/questions/`, or `cold-open/` in an explainer take; scenarios
`src/test/demo/coldOpenSpec.demo.ts` and `coldOpenQuestions.demo.ts`, runner `scripts/demo/cold-open/record.js`): the spec as
its **preview alone, full width** (the explainer's take shows the editor and the preview side by side, which read as two
things at once), and the agent's questions in a terminal drawn at font size 30 (the explainer's take is small type in the
window's corner that its follow camera zooms to 1.6x; at this film's one steady 1.4x it could not be read). `--record` films
the primary screen, so nothing else may be in front of it: the first questions take had a VLC window over it.

Shots 3 to 5 are cut from the explainer's recording of sections 4, 5 and 7 (`sections457`). Every such recording holds two
stretches that only this film shows (bw-djga): the graph with the pieces running, its cards unlit, for 6.5 s
(`COLD_OPEN_HOLD_S` in `sections457.js`, the marks `running-hold` to `parallel`), and a slow walk down the decision page
(`walk-setup` to `walk-end`). The explainer leaves both out (`ownMarks` in `assemble.js`), which costs a recording about 18
seconds and saves filming the sections twice. The walk lights nothing: lighting the Acceptance criteria heading scrolled the
page back up at the end (bw-fjvz).

**The cuts follow the footage (bw-djga).** Where each clip opens in its recording is read from what the recording logged,
its marks in `beats.json` and the Merge click in `clicks.json` (`footageTimes` in `plan.js`), so a new recording needs no
number changed. A recording without the marks, such as the one tracked here from 2026-12-01, is refused with the command
that films another.

## How it is built

`scripts/demo/cold-open/plan.js` is pure: `words.json` (faster-whisper's timings of the voiced clip) -> cues -> clips ->
dissolves -> the camera's path. `build.js` runs ffmpeg on it: one crop of its recording per clip, `xfade` for each dissolve,
the narration delayed 1 s (the spec is on screen first), a one-second fade out.

| Shot | Cue | Footage (recording, where it opens) |
|---|---|---|
| 1 | "a small spec" | `footage/spec` 0.8 s: the spec's preview, full width |
| 2 | "your agent asked a few questions" | `footage/questions`, 1.3 s before its `first-tick` mark: the features question up, its boxes ticked one by one; only 3.25 s of the take is used and its last frame is held, because the take scrolls soon after the last tick |
| 3 | "broke it down into pieces", "three agents building", "some finished work to review" | sections457 at `running-hold`: the Dependencies graph with the three pieces running, their bars moving, one shot of about 5.8 s (the mark is after Beadweaver's own zoom-to-fit on opening the tab has settled; 5.6 s of the take is used and its last frame held, because the take lights the cards after `parallel`). The Ready graph and the Now board are not shown: the graph is only on screen while the beads are working |
| 4 | "and merge" | sections457 up to its Merge click: the decision screen's evidence and Merge, the pointer gliding on to Merge and pressing it (reached by a dip through the dark from the graph) |
| 5 | "Every change comes with a purpose and proof that it works" to the end | sections457 from just after `walk-top`: the walk down the decision page, the camera still (a dip in from the Merge shot): one slow, steady scroll of 6.2 s (1 s ramps at each end) from the page's top, through the Customer value and the Checks (all passed, and the run) to the Acceptance criteria, where it stops with nothing lit and the Checks and the first criterion's evidence in view, held for 3.5 s before the fade |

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
