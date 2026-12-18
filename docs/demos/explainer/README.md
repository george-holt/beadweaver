# Explainer film: the author's timing in the narrator's voice (bw-zdzd.8)

The film speaks in Kokoro's `bm_george`, Dale's narrator, with the author's own timing: the author
read [script.md](script.md) (as edited 2026-10-25) aloud once, and every pause in that read is now
a `(beat x)` mark in the script, so `npm run demo:narrate -- explainer` voices the narrator with
the reader's pauses. The recording supplies timing only; it is never mixed into the film and never
voice-converted (conversion kept the reader's American accent, 2026-10-24, bw-sukq).

```
npm run demo:guide-read -- explainer --wav D:\OneDrive\Documents\VoiceOver\Explainer.wav --write
npm run demo:narrate -- explainer
```

## A new take in one command (bw-kvgr)

```
npm run demo:explainer-take             # reuse every input still current, regenerate what is stale or missing
npm run demo:explainer-take -- --force  # regenerate every narration clip, word timing and slide first
```

Either builds a new `take-<n>/` holding `film.mp4`, `film-review.mp4`, `film-pacing.json`, `film-plan.json` and the cold
open as a video of its own, `cold-open/film.mp4` (bw-djga), running narration, word timings, slides, the three screen takes,
the cold open's two scenes, the cold open, assembly and the review film in that order. It prints one line
per input saying reused or regenerated and why: narration clips against `script.md` (the manifest's key), word timings
against each clip's sha256 in `narration/words.json`, slides against the plan `script.md` gives `slides.json`. The screen
takes are always filmed fresh (nothing records which app state a recording is current against); to reuse a recorded
take, `npm run demo:explainer -- --assemble <take-dir> --review`. A failing step stops the run, names the step and
keeps the take folder it began as `take-failed-<n>/` (logs, screenshots, recordings; the error names it and the
`--assemble` command to assemble its recordings again without filming, bw-crxk). It is not `take-<digits>`, so the failed
take uses up no number: the next take is `take-<n>` again. A take folder with no file in it is removed. A time-out
waiting for the agent's question says whether the terminal panel was on screen, what each terminal showed, and names
`question-timeout.png`. Record in the main checkout,
not a bead worktree. The step plan is `planTake` in `scripts/demo/explainer/take.js`.

## Python for the take (bw-harn)

The sections 4,5,7 take (`--section 4,5,7`) commits a working `hello.py` and `test_args.py` for piece 1 (Parse
arguments; `scripts/demo/explainer/hello-app.js`) and verify runs `python -m pytest -q` in the bead's worktree, so the
decision screen's Checks shows six passing and a real duration. The take therefore needs **`python` on PATH with
`pytest` installed** (`python -m pip install pytest`; checked 2026-11-22 with Python and pytest on Windows). Without
it the Checks fail and the take's assertion on the pytest row stops it.

## Where the recording lives

`D:\OneDrive\Documents\VoiceOver\Explainer.wav` (550.1s, 52,807,526 bytes; the Audacity project
`Explainer.aup4` beside it), **referenced in place, never copied into the repo**: it is the
author's own file and 50 MB. What the repo keeps is derived from it and records its sha256:
[guide-words.json](guide-words.json) (faster-whisper's word timings, so a rerun on the same take
skips transcription) and [voiceover.json](voiceover.json) (each beat's span in the take). Not
`take-N/`: that is where a filmed take goes. `npm run demo:narrate -- explainer` writes its clips to
[narration/](narration/), never into a take, because no explainer take has a `recording.mp4`
(bw-hdqt).

## How the pauses become marks (`scripts/demo/guide-read.js`)

1. **Words:** faster-whisper `small.en` (`scripts/demo/tts/words.py`, in the tts venv; `npm run
   demo:tts-setup` installs it) times every word of the read.
2. **Pairing:** the script's own words are aligned to the transcript's, so "nineteen" in the script
   and "19" in the transcript still pair, and the script's word is always the one kept.
3. **Pauses:** ffmpeg `silencedetect` (-38 dB, 0.12s) finds them; each of 0.2s or more becomes a
   `(beat <its length>)` at the word boundary it falls on, replacing the beat's hand-written marks.
   Never inside a `*...*` or `**...**` run, which would leave a stray asterisk in what Kokoro reads.
4. **Where the read gives no timing,** the script's own mark stays: the transcript misheard "the
   long conversation" (beat 02), and the read skips beat 06's last line ("Beadweaver calls a work
   item a *bead*. That is the only piece of jargon you need."), which Kokoro still voices.

This is bw-sukq's level 1, first proven by hand on Dale beat 01 (2026-10-24) and built here.
Level 2, the read's length for each word (not only its pauses), is still a spike
([../../drafts/narration-directions/](../../drafts/narration-directions/README.md)).

## Timing (2026-10-26)

Each beat's length, in seconds, as read and as now voiced:

| Beat | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Read | 16.7 | 34.7 | 46.1 | 26.0 | 9.6 | 46.7 | 28.4 | 24.7 | 9.6 | 19.1 | 8.7 | 23.0 | 38.7 | 29.5 | 53.0 | 38.1 | 44.8 |
| Kokoro | 18.7 | 32.0 | 43.0 | 25.4 | 10.6 | 50.8 | 28.0 | 25.0 | 11.2 | 20.3 | 10.2 | 24.5 | 39.8 | 30.3 | 53.6 | 40.7 | 47.6 |
| Window | 25 | 26 | 33 | 18 | 8 | 35 | 20 | 25 | 15 | 20 | 10 | 25 | 20 | 35 | 15 | 35 | 30 |

Voiced, the narration totals 511.7s (about 8:32), against 400.9s before the marks and the script's
6:45; read, 497.4s. Every beat is within about 3s of the read, except beat 06 (+4.1s), which also
voices the line the read skips. 11 of 17 beats now overrun their windows, which were set before any
read-through; as before, overruns are reported, not trimmed, and re-timing is the edit's call
(bw-zdzd.7). Section 5 is the outlier (beats 13 and 15, +58.4s together); the script's own cut order
names the same two paragraphs first.

## For the assembly (bw-zdzd.7)

`voicedBeats()` in `scripts/demo/explainer/align.js` returns the script's beats with each clip's
`file` and `duration` in `narrationDir`, the shape Dale's assembler takes from its `narratedBeats`
(`scripts/demo/dale/assemble.js`). By default that is the Kokoro clips in [narration/](narration/),
refused if any is stale against script.md. `voicedBeats(dir, { source: 'voiceover' })` is the
recording itself, cut per beat by `npm run demo:align-voiceover` into `voiceover/` (gitignored),
for listening against the narrator or if the film ever uses the author's own voice.

A line the user wants out is cut from the recorded clip rather than re-recorded (bw-xnsz):
[voiceover-edits.json](voiceover-edits.json) names the beat and the words, and
`npm run demo:voiceover-edits` removes them (a 30 ms crossfade at the join), writes the clip, its
`voiceover.json` entry (with an `edit` record, so a second run does nothing) and its word times.
`npm run demo:align-voiceover` re-cuts every clip from the take and drops the edits: run
voiceover-edits again after it. The script must already lack the words. Beat 13's "because we
planned it that way" is cut this way.

## The takes move with the words (bw-zdzd.9)

The screen takes for sections 2–5 do each step on the phrase it illustrates, not at the start
of its beat. That means a bead's purpose lit on "each with a purpose", Sling on "We started all", Merge
on "You're steering". Each take lists its phrases in order (`CUES` in `sections23.js` and
`sections457.js`). `scripts/demo/explainer/cues.js` times every word of every clip: the clip's
faster-whisper word timings (`scripts/demo/tts/words.py`), matched to the script's own words,
cached by each clip's sha256 in [narration/words.json](narration/words.json). A re-voiced clip
is transcribed again on the next run. The scenarios wait for each phrase
(`src/test/demo/beatCues.ts`), and any step that reaches its phrase more than 0.5s late is
listed in the take's `sections23.json` / `sections457.json` under `lateCues`.

What cues cannot do is speed up a session: its question, its verify and the merge queue keep their
own pace and are only started in time. The edit makes up for it instead (`waitCuts` in assemble.js,
2026-11-21): each step a take reached late (its `lateCues`) has the wait between its words and the
app catching up cut from the footage, so the step lands on its words without filming again. On
take-1 that cut 18 s of Sling epic starting and the minute before the agent's question went up.

**Framing by hand (2026-11-21).** Each screen-take scene carries `frames` in assemble.js's
`BEAT_SOURCES`: a region of the recorded screen (`x`, `y` its centre as a share of the screen, `z` how
far in), each later one reached `on` the words that name it. They follow the narration in reading
order: the request, the questions, down the spec's preview, the user's line, `/plan-epic` typed, the
plan, the README piece, the yes, the launch preview from its title to Confirm. The user's rule: frame
the element the narration is describing, and push in only as far as keeps the scene readable. The
follow camera (clicks.json) frames only the decision screen, whose page scrolls under the pointer. The
regions are measured from take-1's recordings; a take filmed at another window size needs them
measured again. So after a script edit, rerun
`node --test scripts/demo/explainer/sections23.test.js scripts/demo/explainer/sections457.test.js`.
Those tests fail if a phrase a take acts on is no longer spoken, or is now spoken out of order.

**Never cut the left edge (bw-gkpj, the user, 2026-11-23).** Every hand framing's view starts exactly at
the recorded window's left edge: not right of it (that cut the start of every line: "File" read "ile"),
and not left of it (the canvas's black padding, the strip down the long conversation). `leftEdgeView`
(assemble.js) pins each frame there and keeps the push-in only as far as leaves its centre `x` in view
(the view at least 1.3 x across, or the whole width), so content on the right pulls the camera back
instead of off the left edge. It replaces the old estimate that moved the `x`s for the closed sidebar
(`SIDEBAR_SHARE` still does for `x`; the pin makes the result exact). `z` is relative to the canvas, which
is padded wider than the take when the picture's shape differs (the long conversation's 3840x2088 on a
2:1 canvas); the camera's `cx` counts from the take's left, past that padding. A region framed `anchor:
'top'` (State) starts exactly at the region's top, so the border of the fields above is off frame. Where
the narration needs the whole screen (the plan on "an epic, broken into eight pieces") the frame is
`z: 1`. Checked by assemble.test.js ("no screen-take shot cuts off the left edge"); frames from a
re-assembled take are in docs/demos/bw-gkpj/.

## Pacing by the viewer (bw-jtrb)

The app is no longer what sets a beat's length; the viewer's time to take the screen in is.
`scripts/demo/explainer/pacing.js` (pure, `pacing.test.js`) states the rule, and `planFilm` applies it.

**The viewer's minimum** for what a segment shows:
`max(1.5 s, words / 3.5 + elements × 0.8 s)`.

- *words* are the words on screen: a slide's text (`slides.json`), or the labels of the pointer targets a take logs
  in that stretch (`clicks.json`); *elements* are the slide's lines of text (a picture with no text is one) or the
  take's pointer targets.
- Typed text counts no words, neither as typed nor in its "Type ..." label: the viewer reads it as the cursor types
  it, and the footage already holds that time. Counted (twice, as it was), take 12 froze on the typed request for
  16 s after its narration ended (bw-jkvc).
- 3.5 words/s is 210 wpm, under the usual 240 because the text is figures and names; 0.8 s is the time to find and
  register each new element.
- Something the viewer has already read (a recall, a variant, a slide carried on or shown again, the BASIS word
  whole) counts as one element and no words.

**Slide entrances (bw-mcqv).** A slide's lines are one picture (`slides.js`), so a slide enters as one piece, not line by
line on the narration's words; entering line by line would need a render per line and is left out. On its first showing
(`planFilm`'s `entered` set, by slide family: a variant, a slide carried on, shown again or recalled never moves again) a
slide with text or a diagram gets one entrance, `assemble.js` `ENTRANCE`/`entranceFilter`, chosen by the slide itself
(`slides.json` `entrance`, bw-xevr): a slide without the art band (the stat, quote and figure slides, the diagram) *rises* 48 px
into place on outExpo over its own paper, and a slide with the band across its top (the title, the chapter cards, the closing card)
*fades* in, since lifting a full-bleed band would leave a gap above it. Both fade in over 0.45 s and settle in 0.7 s (mcut's
curves, `skills/mcut-editing/references/animation.md`). The cut's crossfade
is the previous element's one exit. Picture slides (the Mona Lisa) and the terminals' zoom keep their own motion. The text
is at rest only after the entrance, so such a slide's viewer minimum is the minimum plus 0.7 s; no beat's length changes
(assemble.test.js: the clips and cuts keep their starts and lengths). Frames of two entrances (start, middle, end) are in
`docs/demos/explainer/entrances/` (`node scripts/demo/explainer/entrance-frames.js`). A caption (a figure, a quote, a failure on
the close) rises 24 px as it fades in (`CAPTION_RISE`).

**The tail depends on the cut (bw-acee).** `TAIL` below is `tailAfter(beats, i)` in `assemble.js`: `HARD_TAIL` 0.3 s
when the next beat is in the same section (a hard cut, no crossfade between the beats), `BREATH_TAIL` 1.5 s at a
section boundary (crossfaded), so the silences are not one metronome length; the Mona Lisa reroll keeps its own
`REROLL_HOLD` of 3 s (5 s until bw-abkd). `node scripts/demo/explainer/gaps.js <take>/film.mp4` lists every silence with its kind of cut
(from the take's `film-plan.json`) and exits 1 when one breaks its bound: inside a section under 0.8 s, at a boundary
1.2 s or more, the reroll about 3 s. The Dale film keeps its single `TAIL`.

**The rule.** A beat's last segment lasts `target = max(narration's clip + TAIL, viewer minimum)`; a take's
footage of `f` seconds is fitted to it:

| Footage against `target` | The film |
|---|---|
| `f < target` (app faster) | holds the last frame for `target − f` |
| `f ≤ target + 1 s` | plays as filmed |
| `f > target + 1 s` (app slower) | plays the wait faster by `min(3, f / target)`; past 3× the end of the footage is trimmed to fit |

A push-in segment, the whole long conversation and a segment that is not its beat's last are never retimed (their
length is the take's, the script's or the clip's); a slide under its minimum is lengthened to it.

**The lead-in (bw-uxha).** The opening title card is on screen, silent, for its own viewer minimum before the first
narration word (4.457 s for `opening-title`; take 7's narration began at 0:00). It is a rule in `planFilm` (`leadIn`:
the first slide's viewer minimum, carried as `lead` on the beat's first segment, which lasts `lead + clip + TAIL`), not
silence in the narration wav; the clip starts at `lead` and every later beat shifts by it. `assemble.test.js` fails if
section 0's narration starts before that minimum.

**The user's recorded voice is the film's default (bw-fjvz, made the default in bw-teyu).** The films use the recording
(`explainer v3.wav`, 2026-11-30) unless `BW_NARRATION=kokoro` asks for the generated voice. `node
scripts/demo/explainer/align.js --cold-open --wav "<path>"` cuts the read into `voiceover/` (gitignored, so it exists only
in the main checkout: the cold open's own line as `00-cold-open.wav`, then the script's 20 beats; `voiceover.json` holds
the timings). `npm run demo:cold-open` builds the cold open from that line (26 s instead of the generated voice's 23: the
read runs 23.4 s; its captions are written to `film.srt`), and `npm run demo:explainer -- --assemble take-N --review`
assembles the take with the beats' recorded lengths driving the pacing. `npm run demo:explainer-take` checks the
recording first and stops before filming, with the command that fixes it, if it is missing or no longer matches
`script.md`; it never switches to Kokoro by itself, and it generates no Kokoro clip with the recorded voice, `--force`
included. Why the default matters: the voice sets the timing of the screen recordings, so the wrong voice costs a whole
refilm, not just a new soundtrack.

**The cold open in front (bw-fjvz).** Every take's `film.mp4` opens with the [cold open](../cold-open/README.md), built
from the take's own recordings into `take-<n>/cold-open/` (bw-djga); a take filmed before that has none and opens with the
standalone `docs/demos/cold-open/film.mp4` (`coldOpenOf` in `assemble.js`). After
it (23 s: the product working, its own narration in `bm_george`, a one-second fade out) come the title card with its silent
lead-in above, then the film in its usual order. `assemble()` renders the explainer alone to `film-work/film-body.mp4`,
then `joinArgs` puts the cold open in front: the sound is concatenated (the cold open's exactly its picture's length,
0.1 s of fade each side of the seam, so no gap, pop or overlap) and levelled once over the whole film to YouTube's
-14 LUFS by two loudnorm passes (`measureArgs`, then one straight gain: a single dynamic pass over the explainer alone left
its first minute at -24 LUFS). **Captions are soft:** one switchable English subtitle track for the whole film (the cold
open's cues, then the explainer's moved by its length: `joinedCaptions`), not burned into the picture (bw-fjvz; they were
burned in from take 2). The caption band below the picture stays clear for the player's captions. `withColdOpen` moves every time in `film-plan.json` by the cold open's length, so `gaps.js`,
`loudness.js` and the review film read film time. A take needs no extra step: `--assemble <take-dir>`
builds its cold open again before joining it. **Frame rate:** the whole film is 60 fps (`frame.js` `OUTPUT`),
the cold open's rate, so its camera pan, and the explainer's own camera moves and dissolves, are drawn at 60; the Dale
film keeps 30. The recordings are screen captures and keep their own rate.
**Motion blur (bw-dsgg).** While the camera moves, the picture is blurred along the move, as a film camera's shutter would;
at rest it is not. `camera.js` `cameraFilter` draws a segment whose path moves `BLUR.samples` (8) times per film frame
(zoompan `d=8` at 8 x 60 fps, each sub-frame at its own instant across a `BLUR.shutter` (0.5, a half-frame shutter) of the
frame), averages them with `tmix` and keeps one in eight; a segment whose path is held is drawn once, as before, so text at
rest is exactly as sharp. Both numbers are the one `BLUR` constant in `camera.js`; `samples: 1` turns it off.
The technique is mcut's (`packages/compositor/src/motion-blur.ts`). It costs the zoompan's work `BLUR.samples` times over
on a moving segment only: on a synthetic 4K input, a 4 s moving segment took 4.2 s to render against 1.2 s without
(about 3.5 x on that segment; held segments are unchanged), so a whole assembly takes longer by the share of its time
spent in moving segments. `camera.test.js` fails a moving path rendered without it, and a held one rendered with it.
**Every camera move uses it (bw-tfpx).** The user saw some pans smooth and some not: the terminals' zoom-out, the push-in
and the cold open's pan each had their own filter, drawn once per frame. They now draw through the one `shutter(fps)` in
`camera.js` (the sub-frame's instant, and the average back to the film's rate), as `cameraFilter` does; the cold open's
crop sees each film frame `BLUR.samples` times (`cold-open/plan.js` `clipFilter`). A wait played faster is retimed to the
film's frames before its camera is drawn, and the path's times are divided by the speed: retimed afterwards, only one
blurred frame in `speed` was kept, each blurred for a move `speed` times slower than the one on screen. On take 25's
recordings the cold open built in 70 s, and an 8 s zoom-out of the 4K terminals take rendered in 15 s. The recordings stay
30 fps: a 60 fps capture of the film's 3840x2016 region held 39 real frames a second on the recording machine
(54.5 with repeats, 2026-12-18), which would look worse than a clean 30.

**The report.** Every assembly logs, and writes to `take-<n>/film-pacing.json`, one row per beat: the app's own time
(seconds of take footage it shows; `-` for a beat of slides), the narration's, the viewer minimum, the time shown,
and `SHORT of the viewer minimum` where the time shown is under it (a non-last part of a beat, whose length the
script fixes, is the one place that can happen).

## The review film (bw-aweq)

For reviewing and debugging the cut, not for publishing: `take-<n>/film-review.mp4` is `film.mp4` widened to
2400x1080, with the picture unscaled at the left and a 480px panel to its right. The panel shows the section's user
story, its high-level steps with the one whose phrase was spoken last lit (gold), and the film's timecode and beat
number, so a review note can say "beat 11 @ 3:42: ...". Capture sizes and `film.mp4` are unchanged.

```
npm run demo:explainer -- --review docs/demos/explainer/take-<n>     # from that take's film.mp4, about 20s
npm run demo:explainer -- --assemble <take-dir> --review             # assemble, then the review film
npm run demo:explainer -- --record --review                          # record, assemble, then the review film
```

The descriptors are paragraphs in [script.md](script.md), inside each numbered section:

```
**UserStory:** As an engineer, I want ...
**Step (on "Now we run them"):** Sling twice: two pieces start, no terminal opens
```

One UserStory per section; a Step is lit from the moment its section's narration says its phrase (timed as the
takes' cues are, on the clip's heard words in `narration/words.json` when they belong to the clip on disk, else by
characters). A Step whose phrase is never said, or a film whose beat count no longer matches the script, is refused.
Neither the narration nor the slides read these lines (`scripts/demo/explainer/descriptors.test.js` holds that).
The Steps describe what each take's `CUES` (in `sections23.js` and `sections457.js`) make happen; the two are kept
in step by hand for now.

## The new cut: take-5 (2026-11-14, bw-dnkp)

The re-recorded film, with the Gates beat (section 5's second beat, beat 12), the pointer on every visible action, the
follow camera and viewer-based pacing. Recorded with `npm run demo:explainer -- --record`; all three screen takes
(terminals, sections 2-3, sections 4-5-7) passed.

- **Folder:** `docs/demos/explainer/take-5/`: `film.mp4`, `film-pacing.json`, `film-plan.json` and the three takes.
  Takes are gitignored (`.gitignore`: `docs/demos/explainer/take-*/`), so the film stays on the machine that recorded it.
- **Length:** 373.2 s (6:13) against the 6:30 target (390 s): 16.8 s under.
- **Follow camera** checked on the film itself at 186.1 s, 306.5 s and 360.1 s (2.00x each).

Per-beat pacing (seconds; `film-pacing.json`; `-` is a beat of slides). No beat is short of the viewer's minimum:

| Beat | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| App | - | 23.2 | - | - | - | - | - | 10.1 | 12.7 | 16.4 | 59.2 | 17.9 | 9.6 | 32.2 | 20.6 | 31.9 | - | 19.1 |
| Narration | 17.9 | 26.6 | 20.3 | 14.0 | 21.3 | 22.9 | 12.6 | 11.3 | 11.9 | 18.3 | 14.2 | 17.1 | 10.8 | 9.9 | 15.2 | 16.5 | 13.2 | 18.3 |
| Viewer min | 4.5 | 7.6 | 8.4 | 1.5 | 7.0 | 9.0 | 1.5 | 1.5 | 1.5 | 8.9 | 12.3 | 6.7 | 1.5 | 5.3 | 3.3 | 2.5 | 5.5 | 4.5 |
| Shown | 18.7 | 38.4 | 21.1 | 14.8 | 25.3 | 23.7 | 13.4 | 12.1 | 12.7 | 19.1 | 61.2 | 17.9 | 11.6 | 10.7 | 16.0 | 17.3 | 14.0 | 19.1 |

Beat 11 (the app's 59.2 s, shown at 61.2 s) is the one beat the app, not the narration, sets: the take's own wait.

Fixed on the way (bw-dnkp): the follow-camera check mapped a target in a sped-up wait to the wrong film time
(`targetInFilm` ignored `speed`); the 4-5-7 take's question could go up before both Slings were read when recording
(`MIN_ASK_AFTER` in `sections457.js`); `SCRIPTED_CLICKS` was 15 where the take logs 16.

## For the listen (criterion 5)

Play each Kokoro clip in `narration/` against the same beat of the read in `voiceover/` (rebuild
those with `npm run demo:align-voiceover`; the current cut is committed, bw-vbsy.5), and check the pauses fall
where the read's do and no clip is cut off. Marks that come from the read's hesitations rather than
its punctuation are the ones to judge, since they are kept as read: "Every (beat 0.42) plan"
(07), "weakened to (beat 0.2) pass" (13), "the judgment is (beat 0.28) yours" (13), "The
(beat 0.47) guardrails stay" (15), "This (beat 0.36) narrows" (16). Delete or edit any in
script.md and rerun `npm run demo:narrate -- explainer`; only that beat re-voices.

The take's beats, for finding a line in `voiceover/`:

| Beat | In the take | Starts | Ends |
|---|---|---|---|
| 01 | 1.9–18.9s | "You may remember George." | "and what to do instead." |
| 02 | 20.6–55.6s | "There are three ways it goes wrong" | "twenty percent faster." |
| 03 | 58.9–105.3s | "The second is the many windows." (now "Many, many AI chat sessions.", bw-yrpj) | "what you know they are doing." |
| 04 | 107.4–133.7s | "The third is the dice roll." | "almost right, but not quite." |
| 05 | 136.7–146.7s | "Put the three together" | "working for it." |
| 06 | 149.1–196.1s | "Here's what actually happened to George." | "now costs almost nothing." (the last line is not read) |
| 07 | 199.7–228.4s | "Instead of one long conversation" | "with great confidence." |
| 08 | 231.7–256.7s | "What the AI planned arrives as a proposal." | "only a person can judge." |
| 09 | 260.5–270.3s | "Confirmed, they become ready work." | "The plan remembers." |
| 10 | 273.3–292.7s | "Now the pieces can be built" | "never share a desk." |
| 11 | 295.6–304.6s | "The researchers found five habits" | "each habit is a feature." |
| 12 | 307.1–330.5s | "The terminals are out of sight." | "not the only one." |
| 13 | 332.5–371.5s | "When an agent says it's finished" | "the judgment is yours." |
| 14 | 374.1–403.8s | "Then you decide" | "You're steering." |
| 15 | 406.0–459.3s | "Most people hear guardrails" | "Because the record does." |
| 16 | 461.9–500.2s | "Which brings us to the real shape" | "the next thing we're building." |
| 17 | 502.2–547.3s | "So, three things." | "use Beadweaver yourself." |

These spans come from the take's pauses alone (`align.js`), and the transcript confirms each one:
every beat's first and last word fall inside its span (`npm run demo:guide-read` prints the read's
span per beat). That includes the 16/17 boundary, which the pause-only aligner had to choose over a
longer pause later in the close.

## Spec-driven development: sections 3 and 4 as one sequence (take-1 of 2026-11-18, bw-yhez)

Script draft 1.4 replaces sections 3 (Intent) and 4 (State) with one section, "Intent and State: spec-driven
development" (22 narration beats in all, was 18): the user's request, two clarifying questions, the spec, the user's own
line, `/plan-epic from docs/spec.md`, the epic created on `yes`, and Sling epic. The source is the redraft agreed with the user,
`docs/drafts/explainer-spec-driven.md`.

- **The scripted session** is `scripts/demo/explainer/spec-chat.js` (data in `spec.js`): no model runs, so every take films the
  same request, questions and spec. The take (`explainerSections23.demo.ts`) names one stage at a time on the narration's words
  and logs a pointer click for each answer; the runner types the README line into `docs/spec.md` in the editor and saves; the
  plan is planned from the spec as saved and refuses without that line.
- **The lower third** "Spec-driven development" is drawn into the VS Code window by the take for four seconds, on the words
  that say it. Piece 4 (the line just added) is ringed in the terminal on "the line you just added".
- **The strip** lights the I through the plan beats and the first S beside it (`strip-3-2`) for the State and Sling epic beats.
- **sections457** films Sling epic once, where it slung twice. Since bw-ddse the user is seen doing it: the pointer moves onto
  the ⋯ button at the right of the epic's header on the Dependencies graph and rests there (a `hover` entry in clicks.json: the
  pointer moves, no click ring), the menu opens beneath it, Start Epic… is picked, the preview's list is read, and Confirm is
  pressed with the buttons in frame (`src/test/demo/contextMenu.ts`, shared with bw-ekvv's Show Session). The menu is VS Code's
  own, drawn in the page: `frame.js` sets `window.menuStyle: custom`, because with the native title bar Windows draws a
  native menu outside the page (the take saw no menu at all, though the webview got the right-click), and
  `window.customTitleBarVisibility: never` to hide the 43 px title bar that setting brings. The ⋯ is new on the epic header
  (`webview/dispatch/epicBox.tsx`, as a card has, bw-hnwp). The beat's footage opens at the menu, not at the preview's paint
  (`PAINT_MARKS` no longer names it). Pieces 1 and 3
  Working, 2 and 4 Blocked. Piece 3 asks; piece 1 is merged (its decision screen has no `[review]` criterion, so no Accept and
  defer: that one is piece 4's).
- **Takes that no longer ran on main, fixed on the way:** the per-epic bar went in bw-qsau (the take reads the ledger bar); the
  reconciler moves a bead to Waiting on you only on its 60 s poll (bw-mjzh.5), so the question goes up 64 s before its beat
  (`ASK_EARLY`; this was take 11's failure); and the scripted ask now writes a transcript ending on its question, which
  bw-tagp needs to read a `waiting` session as asked.

Film length 350.2 s (5:50) against take 7's 308 s (5:08) and the 6:30 target; `film-pacing.json` shows no short beat (0 of 22).
The takes are gitignored (`docs/demos/explainer/take-1/`: `film.mp4`, `film-review.mp4`, `film-pacing.json`, `film-plan.json`).

## A bigger plan, a held graph, a slower handoff (take-7 of 2026-11-20, bw-kcmp)

The user's note on take 12: the spec to `/plan-epic` to graph transition moved too fast, the graph was too simple, and the viewer
needed at least 3 s with it.

- **The plan is eight pieces** (`spec.js`): three roots (1 Parse arguments, 2 Greetings by language, 3 Say goodbye), a diamond
  (1 → 4 and 1 → 5, with 2 → 5, then 4 → 6 and 5 → 6, with 3 → 6) and a chain after it (6 → 7 → 8, the README as the `[review]`
  piece). Three pieces start on Sling epic, so the explainer's session cap is 3 (`seed.js SESSION_CAP`; Dale's stays 2). The spec
  gained `--lang`, tests and packaging lines, and the second question a third answer, Choose a language.
- **The plan beat shows two marks** (`BEAT_SOURCES`: `plan`, then `blocks`). Both are held for an equal share of the one clip
  (`footageHolds`, `cues.js footageCues`). `plan` prints the plan and rings the README piece; `blocks` puts the camera on the printed
  Blocks lines (a logged pointer target, so the follow camera pushes in), holds them, and only then types `yes`.
- **The Dependencies tab is drawn and held.** After `yes` the take opens Dispatch, clicks Dependencies and waits for all eight
  cards and their edge paths, then holds it alone for `GRAPH_HOLD_MS` (3 s) before opening the README piece's panel
  (`sections23.json`: `graphDrawn` `[8, 14]`, `graphHeldMs` 3930).
- **Sling epic plays at the speed it ran.** Its narration is long enough to cover the three-session start (clip 31.2 s), and the
  take ends its hold `SLING_OVERSHOOT_S` early so the footage is not played faster: take 7's beat 14 shows 32.0 s of 30.5 s of app.
  The wait itself varies between takes (take 6: 42 s), so a slow take needs another run.
- **The Active Beads list is longer than its pane** with eight pieces (queued pieces are listed under Working), so the take opens every
  group from the bottom and the top and reads a row into view before it points at it.

Take 7: 366.5 s (6:07); `film-pacing.json` shows no short beat (0 of 22). Beat 12 (plan and Blocks) shows 21.0 s, beat 13 (the graph)
14.1 s, beat 14 (Sling epic) 32.0 s.

## The recording frame: sidebar out, a caption band, readable framing (take 3, bw-vjme)

Take 2 had three framing faults: the camera sliced through the sidebar (fragments like "ed the user · 0 ready"), the burned-in
captions sat on UI the viewer had to read, and the State and graph beats were framed on empty dropdowns and 9 px card text.

- **The frame is three bands** (`frame.js`): the strip (72 px) on top, the picture, and a caption band of about 11 percent
  (`CAPTION_BAND`, 120 of 1080 px) below it. `CAPTION_STYLE` (`assemble.js`) puts the two-line captions inside the band, so none
  lands on UI.
- **The takes record a window shaped to the picture** (`frame.js windowSize`, the harness's `shape`, `screen-helper.js` places it
  restored, not maximized): 3840x1776 at 4K, which the film shows at exactly half size (1920x888 under the strip). Nothing is
  scaled afterwards: `filmArgs` draws a take's camera at that size (`viewOf`) and pads the band beneath (`intoFrame`).
- **The sidebar is closed and the activity bar hidden** for both screen takes (`closeSidebar` in each scenario, `FRAME_SETTINGS`).
  The sidebar rows sections457 used to light and click are the Now board's cards instead: Boundaries lights the three running root
  cards on the Dependencies graph, and the right-click on the asking card (then Show Session) and Merge… land their pointer on the
  bead's card in the Needs the user column (`pointer-targets.js` refuses a sidebar target in the source and in a take's `clicks.json`).
- **A right-click menu is drawn by the page** (`window.menuStyle: custom` in `FRAME_SETTINGS`, bw-ekvv): with the native title bar the
  default menu is Windows', outside the page, so the take could neither click it nor the film show it. `src/test/demo/contextMenu.ts
  rightClickPick` right-clicks a target with real mouse events, asserts the menu shows the item, holds it, and picks it; each click is a
  `clicks.json` entry. It never draws a stand-in: a menu that does not open fails the take. bw-ddse (Start Epic…) reuses it.
- **The Now board is framed at the window's whole width** from the Dispatch panel's return after the Gates page (the take logs the paint
  `Dispatch panel back from Gates`; a frame's `afterPaint` in `assemble.js`) through the ask beat's menu and pick; the camera then goes to
  the terminal on "You can answer".
- **State and the graph are framed on regions the take measures** (`explainerRegions.ts`, written to `sections23.json` as
  `regions`; `assemble.js regionFrame`): Description and Acceptance criteria for "This is State" (the view starts at the Description
  label, so Type to Size are off frame); the three root cards from "which work can start right away", then the whole plan on "wait
  on a dependency". A take with no measured regions keeps the part's own z, x, y.
- **Other hand framings** were set for a window with the sidebar open; their x is moved by `SIDEBAR_SHARE` (an estimate, 0.12). Their
  y and z are as before. Re-record and check each beat in the film (`npm run demo:explainer -- --record`) before trusting them.

### The window title (bw-mxgh, fixed in take 4 by bw-dwuv)

**Take 3 showed the title.** `FRAME_SETTINGS` set `window.titleBarStyle: custom` with `window.customTitleBarVisibility: never`, which has
no effect on Windows: both screen takes showed "[Extension Development Host] Beadweaver Dispatch - bw-demo - Visual Studio Code" and the
File, Edit menu (about 3:17 to 3:30). The pointer-log check (`pointer-targets.js HIDDEN_CHROME`) did not catch it, because nothing clicks the title.

**From take 4 the title is not recorded.** The window has a native title bar (`window.titleBarStyle: native`, the menu hidden with
`window.menuBarVisibility: hidden`), which is outside the page, and the recorder films only the client area under it:

- `screen-helper.js fitClientArea` grows the window by its title bar and frame so the client area is exactly the picture (3840x1776 at 4K, `frame.js windowSize`), its top-left
  at the placed rect's x, and reports where that area lies (`clientRect`, in the placement file). The window is never maximized.
- `capture-and-export.js` records that `clientRect`, and throws if it is missing or not the picture's size, so nothing is scaled or
  letterboxed and a title never slips in.
- Both scenarios assert it (`TITLE_BAR_HIDDEN`, `promoUi.ts`): the page draws no title bar, menu bar or command center, and no "Extension Development
  Host" text. This runs in the dry run too (`npm run demo:explainer -- --section 2,3`, `-- --section 4,5,7`). A dry run is parked off screen and
  writes no `recording-meta.json`, so the recorded size is checked in a recorded take: its `recording-meta.json` and `window-placement.json` `clientRect`.

**The menu strip (bw-eudp).** Take 4 to take 19 still showed a white strip of File, Edit, Selection, View, Go, Run, Terminal, Help
along the top of every full-width shot, although both scenarios set `window.menuBarVisibility: hidden` and `TITLE_BAR_HIDDEN` passed.
Why: Electron draws that menu bar *inside the client area* (`GetMenu` on the window is 0, `GetMenuBarInfo` finds none, and
`GetClientRect` is unchanged by it), not as part of the page, so (1) the recorder, which films the client area, filmed it, and
(2) the page-side check could not see it. The page showed it indirectly: `innerHeight` was 804 css px at a device pixel ratio of
2.16 (1737 of the 1776 rows), the strip being the other ~40. `hidden` did not hide it on this VS Code; `window.menuBarVisibility:
toggle` does (`innerHeight` 822, the whole 1776), and the menu comes back only on Alt, which no take presses (a take that sent Alt
would show it again, and the check below would fail it). What removed it: `frame.js FRAME_SETTINGS`.

The check looks at the recording, not the page: `scripts/demo/explainer/menu-strip.js` samples six frames across a recording and
fails when the top rows of one are white (the strip on a dark screen). `assemble.js` runs it on each screen take before the take
goes into a film; by hand, `node scripts/demo/explainer/menu-strip.js <take>/sections457/recording.mp4` (exit 1 with the strip).
Run on the recordings: take-19 `sections457` and a `hidden` recording of this bead, strip at every sample; the `toggle` recording, none.
`docs/demos/bw-eudp/` keeps a frame of each. `menu-strip.test.js` covers it with a fixture frame with the strip (refused) and one without.
No explainer take sets `window.menuStyle` (bw-ddse, bw-ekvv: right-click menus); if one does, record it and run the check.

## Take 3: the rendered film (bw-kjyw)

Recorded 2026-11-22 with `npm run demo:explainer -- --record --review` into `take-3/` (gitignored, as every take is): `film.mp4`
(5:44) and `film-review.mp4` (8 sections, 34 steps). `docs/demos/bw-kjyw/` keeps a contact sheet (one frame every 20 s) and two
frames from the film, since the take itself is not committed.

Checked from the take's own evidence: integrated loudness -14.1 LUFS, true peak -1.5 dBFS (ffmpeg ebur128); the Dispatch bar reads
`3 working, 0 queued` on "three pieces start"; the decision screen's Checks read `pytest -q: 6 passed`; no `[scripted session]`
line in `sections457/session.log`; no sidebar in the contact sheet. Each fix shows in the film: bw-vjme (no sidebar, caption band),
bw-mxgh (no status-bar badge; its window-title setting did not work, see "The window title" below), bw-rzbq and bw-sdhr (the bar), bw-harn (real checks and handoff), bw-urga (the gates diagram).

Known, for the judge of AC1: this take's decision screen Summary still reads "Scripted session committed hello.py". The source is
fixed (`BW_FAKE_SUMMARY`, `sections457.js`), but no take shows it yet.

**Recording hazards seen while making this take:**
- The recording films a fixed screen region, so any other VS Code window in front of it ends up in the film (the first full take
  showed another session's 300-bead dev host with its sidebar) or stalls the take. Close every other `Extension Development Host`
  window first.
- Even on a clear screen, the sections 2-3 take fails about half the time at "Open demo-hello.8": the bead panel's webview stays
  blank (empty body, extension host flipping unresponsive/responsive) for the whole 60 s. Reopening the panel did not help (tried,
  reverted). Re-run; this is the same family as bw-gzbt.

## Take 4: the rendered film (bw-jxua)

Recorded 2026-11-24 with `npm run demo:explainer -- --record --review` into `take-7/` (gitignored; the folder number counts every
run, failed ones included, so epic bw-cykt's take 4 is `take-7`): `film.mp4` (5:34, 20 beats) and `film-review.mp4` (8 sections, 34
steps). `docs/demos/bw-jxua/` keeps a frame at each point of the user's 2026-11-23 review, since the take itself is not committed.
The frames are at `take-7` film times (the film is shorter than take 3, so the review's own timestamps moved):

| Review point | Frame |
|---|---|
| 0:33 no black strip | `01-0-33-no-black-strip.png` (33 s) |
| Mona Lisa pause 3 s | `02-mona-lisa-reroll-held.png` (93.5 s; `gaps.js` reads the reroll hold within 2.5 to 4 s) |
| 2:42 whole left side | `03-2-42-left-side-whole.png` (160 s) |
| 2:57 no border above Description | `04-2-57-no-border-above-description.png` (175 s) |
| Start preview held, then the board briefly | `05-start-preview-held.png` (200 s), `06-board-brief-after-start.png` (216 s) |
| The shots from 3:17 on keep the left side | `07-gates-page-top-left-side-whole.png` (240 s), `08-awareness-left-side-later.png` (255 s), `12-no-window-title-decision-screen.png` (275 s) |
| Gates page opens at its top, scrolls slowly | `07-gates-page-top-left-side-whole.png` (240 s, the page's top), `10-gates-page-scrolled.png` (246 s, partway down); `09-gates-diagram.png` (226 s) is the diagram before it. The slowness of the scroll is not shown by a still: it rests on the take's scroll step (bw-rzpw), not on a frame |
| Closing slide, five habits evenly | `11-closing-slide-five-habits.png` (322 s) |
| No window title | none in the twelve frames (frames 03, 08 and 12 show a menu bar, no title) |

Checked: `node scripts/demo/explainer/gaps.js take-7/film.mp4` exit 0 (every gap within its bound); `node scripts/demo/explainer/loudness.js
take-7/film.mp4` exit 0 (-14.1 LUFS, true peak -1.5 dBTP). One click ring at a time and the "several agents" narration rest on the
unit tests (`pointerClicks`, bw-tuhx AC3; the narration text, bw-xggm), and the caption on frame 09 reads "several agents can work at once".

**What this take needed beyond the review's fixes.** `gaps.js` failed the first complete take (12 in-section silences of 1.1 s, bound
0.8 s). The Kokoro clips end on about 0.5 s of silence and open on about 0.3 s, so the 0.3 s hard tail (`HARD_TAIL`) alone made every
hard cut about 1.1 s. `voicedBeats(dir, { trimmed: true })` (`align.js`) now cuts each clip's duration back to its last word plus
0.1 s (`KEEP_TRAILING`); the assembly, the section holds and the cues use it, so the footage is filmed to the same lengths, and the
audio chain `atrim`s each clip. Only trailing silence is trimmed, since word times inside a clip (captions, cuts) count from its
start. Re-assembling take 6 alone was not enough: five gaps sat on beats whose footage had been filmed to the old, longer lengths.

**Recording hazards seen while making this take:** the sections 2-3 take failed three times in a row at "Open demo-hello.8" (blank
bead panel, as above) before the fourth run passed it; the sections 4-5-7 take then failed on a check duration of `0s`, which bw-ntmj
(on main) fixes, so this branch carries a cherry-pick of it (`6f5a98ae`).

Known, for the judge of AC1: Intent and Dispatch shots show a thin white menu bar (File, Edit, Selection...) under the strip (frames
03, 08, 12). It is not a window title and was not in the review's list. The Dispatch shots (06, 08, 12) also crop the right edge of
the board (the Week meter, the Done column), which the review's "left side" point does not cover.

## Take 5: the rendered film (bw-txry)

Recorded 2026-11-28 with `npm run demo:explainer -- --record --review` into `take-5/` (gitignored; the folder number counts every
run, failed ones included, and by chance matches epic bw-eayu's take 5): `film.mp4` (5:34, 20 beats) and `film-review.mp4` (8
sections, 34 steps). `docs/demos/bw-txry/` keeps a frame at each point of the user's 2026-11-24 review of take-19, at `take-5` film times:

| Review point | Frame |
|---|---|
| `/plan-epic` typed at the prompt, large and readable | `01-plan-epic-typed.png` (155 s) |
| "Create the epic and these 8 beads? (yes / no)" and the typed yes | `02-create-question-and-yes.png` (166 s) |
| The epic's ⋯ menu open, Start Epic… first | `03-epic-menu-open.png` (199 s), `04-start-epic-picked.png` (201 s) |
| The Start preview's buttons, Confirm | `05-start-preview-buttons-confirm.png` (210 s) |
| The Now board at full width, no pan, after the Gates page | `06-now-board-full-width.png` (253 s) |
| The card right-clicked, Show Session picked, then the terminal | `07-card-right-clicked-show-session.png` (262 s, mid-dissolve into the beat), `08-terminal-after-show-session.png` (266 s) |
| No File, Edit menu strip | none of the eight frames shows one |

Checked: `node scripts/demo/explainer/gaps.js take-5/film.mp4` exit 0; `node scripts/demo/explainer/loudness.js take-5/film.mp4` exit 0
(-14.1 LUFS, true peak -1.5 dBTP).

**What this take needed beyond the siblings' fixes** (the first assembly refused the take, and the take itself failed twice):
- `assertActionsInView` named four typed actions outside the camera: `/plan-epic` and `yes` (the plan frames sat 5 px short of the terminal
  line's centre: z 2 is now 1.9), and Open Dispatch typed into the palette after Confirm and after the Gates page (the camera was framed
  low for the board). A piece that starts after a wait cut now opens on the last frame whose words were already spoken (`handFraming`), and
  the Sling beat has a frame on the Confirm words wide enough for Confirm and the palette.
- `gaps.js` failed two in-section silences of about 1.9 s. The plan question's read-time now counts from "including the line you just
  added", where the question is already on screen (it was counted from "Nothing starts until you say yes", past the narration). The Steering
  verify beat's timelapse gives back what the decision screen's own viewer minimum needs (never below 6 s). `pacing.js SLACK` is 0.1 s,
  not 1 s: a take that ran 1.5 s long left that as silence.
- The sections 2-3 take was refused by the extension's store-empty guard: `spec.js clearBeads` emptied the store but left the fixture's
  100 rows in `.beads/issues.jsonl`. It now empties the export too.
- Takes 1 and 2 were unusable: other VS Code windows (two Extension Development Hosts, bw-demo) sat over the recorded screen from the
  Gates page on. Close them first, as "Recording hazards" above says.

## The film's rule: the user acts through a control they have, in frame (epic bw-eayu)

Every action the user takes in the film is done through a control a user has, and that control is in frame while it happens: a
command is typed at a prompt that is visible and large enough to read, a question is answered by the typed answer on screen, a
button is clicked with the pointer on it. A step is never performed off screen or by the film's own machinery, and a shot never
cuts to the result before the viewer has seen the action. Each sibling bead of the epic applies it to one beat.

### The plan beat (bw-zpxm, from the review of take 19)

In take 19 the viewer did not see the user ask for the plan or approve it: `/plan-epic from docs/spec.md` was typed small at the
left edge and the plan printed within a second; the question "Create the epic and these 8 beads? (yes / no)" was one small line in
a full-width shot, the `yes` framed only at the very end. Now:

- **The command is held at the prompt.** `spec-chat.js` has a stage of its own for typing the command (`STAGE.command`, 9) and one
  for printing the plan (`STAGE.plan`, 10). The take types the command on "turns the spec into a plan" and prints the plan on
  "an epic, broken into eight pieces" (`CUES.plan.print`), so the film shows the command typed and then sitting at the prompt.
- **The prompt line is large and in frame** (`BEAT_PARTS`, the plan beat's first frame, z 2 from the window's left edge) until the
  camera goes whole width as the plan prints. `assemble.test.js` samples the camera for the prompt's region over that time.
- **The question and the typed `yes` fill the frame** (z 2, the window's bottom-left) from "Nothing starts until you say yes" until
  the epic is created, for at least the question's viewer minimum (`holdAfter` on that part: 9 words and 1 element = 3.37 s). The
  `yes` is typed on "until you say yes", a moment after the question is in frame. The beat runs about a second past its narration
  for this, and `footageHolds` films the take that long, so no frame is frozen.
- Kept: the whole-width plan on "an epic, broken into eight pieces", the README piece on "the line you just added", and the rule
  that no shot cuts the window's left edge (`leftEdgeView`, bw-gkpj).

The two frames in `docs/demos/bw-zpxm/` are crops of take 19's own recording (`typed-command.png`: the first frame's view of the
command at the prompt; `question-and-yes.png`: the question frame's view with `yes` typed and the epic created). Take 19 predates
the held command, so its footage has the command on screen for under a second; a fresh take (bw-txry) films the hold.

## Every action the user takes in the film (bw-baqd)

The rule: every action the user takes is done through a control a user has (a key typed, a button, a menu item, the command palette)
and is in frame while it happens. The table is one row per pointer entry the two takes log (`clicks.json`): 18 in sections23
(`SCRIPTED_CLICKS` in `sections23.js`) and 18 in sections457 (`sections457.js`), 36 in all. "Seen" is whether the viewer sees it done
(the control in frame, the pointer on it unless noted).

| # | Section | Take | Entry (clicks.json label) | Control the user has | Seen done |
|---|---------|------|---------------------------|----------------------|-----------|
| 1 | 3 Intent | sections23 | Type the request | keys typed into the chat terminal | yes; pointer not drawn (`NO_POINTER`, George 2026-11-21) |
| 2 | 3 Intent | sections23 | Pick Command line | a click on the question's option | yes; pointer not drawn |
| 3 | 3 Intent | sections23 | Tick Greet by name | a click on the option | yes; pointer not drawn |
| 4 | 3 Intent | sections23 | Tick Choose a language | a click on the option | yes; pointer not drawn |
| 5 | 3 Intent | sections23 | Tick Say goodbye | a click on the option | yes; pointer not drawn |
| 6 | 3 Spec | sections23 | Preview docs/spec.md | the editor's Open Preview to the Side button (VS Code's own command, not Beadweaver's) | yes |
| 7 | 3 Review | sections23 | Type the README line | keys typed into the spec in the editor | yes |
| 8 | 3 Review | sections23 | Type Ctrl+S | the save key | yes |
| 9 | 3 Plan | sections23 | Type /plan-epic | keys typed into the chat terminal | yes |
| 10 | 3 Plan | sections23 | Type yes | keys typed into the chat terminal | yes |
| 11 | 3 State | sections23 | Type >Beadweaver: Open Dispatch | command palette, typed | yes (was not filmed: the take ran `beadweaver.openBead` out of sight) |
| 12 | 3 State | sections23 | Beadweaver: Open Dispatch | command palette, row picked | yes |
| 13 | 3 State | sections23 | Dependencies tab | the tab button | yes |
| 14 | 3 State | sections23 | Right-click the README piece | right-click on its card | yes; the menu is on screen |
| 15 | 3 State | sections23 | Open Bead (README piece) | the card menu's Open Bead item | yes |
| 16 | 3 Graph | sections23 | Type >Beadweaver: Open Dispatch | command palette, typed | yes |
| 17 | 3 Graph | sections23 | Beadweaver: Open Dispatch | command palette, row picked | yes |
| 18 | 3 Graph | sections23 | Dependencies tab | the tab button | yes |
| 19 | 5 Sling epic | sections457 | Point at the epic menu | the pointer moved onto the epic's ⋯ (hover entry, no ring) | yes |
| 20 | 5 Sling epic | sections457 | Open the epic menu | click on the ⋯ | yes |
| 21 | 5 Sling epic | sections457 | Start Epic… | the epic menu's item | yes |
| 22 | 5 Sling epic | sections457 | Confirm | the preview's Confirm button | yes |
| 23 | 5 Sling epic | sections457 | Type >Beadweaver: Open Dispatch | command palette, typed (was `landed`, a command run out of sight, bw-baqd) | yes |
| 24 | 5 Sling epic | sections457 | Beadweaver: Open Dispatch | command palette, row picked | yes |
| 25 | 5 Sling epic | sections457 | Dependencies tab | the tab button | yes |
| 26 | 5 Gates | sections457 | Type >Beadweaver: Show Gates | command palette, typed | yes |
| 27 | 5 Gates | sections457 | Beadweaver: Show Gates | command palette, row picked | yes |
| 28 | 5 Awareness | sections457 | Type >Beadweaver: Open Dispatch | command palette, typed (was a command run out of sight, bw-baqd) | yes |
| 29 | 5 Awareness | sections457 | Beadweaver: Open Dispatch | command palette, row picked | yes |
| 30 | 5 Ask | sections457 | Right-click the asking piece | right-click on its card | yes; the menu is on screen |
| 31 | 5 Ask | sections457 | Show Session | the card menu's item | yes |
| 32 | 5 Ask | sections457 | Type the answer | keys typed into the session's terminal | yes |
| 33 | 5 Ask | sections457 | Close the panel | the panel's close control (Ctrl+J); VS Code's command, not Beadweaver's | yes |
| 34 | 6 Steering | sections457 | Right-click piece 1 | right-click on its card | yes; the menu is on screen (`docs/demos/bw-baqd/`) |
| 35 | 6 Steering | sections457 | Merge… | the card menu's item (was a command run with a ring on the card, bw-baqd) | yes |
| 36 | 7 Decision | sections457 | Merge | the decision screen's button | yes |

How it is kept true:

- `pointer-targets.js directCommandActions` fails `pointer-targets.test.js` for a take line that logs a user action
  (`clicks.around/typed/landed`) and runs an `executeCommand('beadweaver.…')` in the same line. Palette rows and the VS Code
  commands above run `workbench.*` and `markdown.*` commands, which a button or key also runs.
- `assemble.js actionsOutOfView` (called by `assemble()` before the film is cut): at each logged action's time the follow
  camera's view must contain the action's target. An action out of view stops the assembly, named. An action in footage the film
  cuts is logged as "setup, not filmed" (the take's `// setup:` lines are not entries at all). `assemble.test.js` covers both.
- A hand frame (`BEAT_SOURCES` `frames`) that would leave a control about when it is pressed is timed on the press, not only on
  the narration (`assemble.js onActions`, bw-puvc): `afterAction: '<label start>'` holds the frame's glide until 0.3 s after
  that action lands (later still if its words or paint are later); `beforeAction` reaches the frame 0.6 s before the action.
  Why: the take's actions drift against the words from one take to the next (Start Epic… landed 4.12 s into one take and
  4.50 s into take 25, against a glide starting at 4.35 s), and take 25 stopped on three of them: Start Epic…, Open Bead, and
  Close the bead form (pressed at the window's top while the camera was on the Description). The three frames that wait are
  the Sling beat's list, the State beat's bead panel, and a pull-back to the whole window before the form is closed.
- Row 14 scrolls the Dependencies graph across to the README card first (the end of the chain sits off to the right), as a user would;
  `contextMenu.ts rightClickPick` right-clicks again, once, when the page was swapped out under the first right-click (no menu, or the
  webview's own Cut/Copy/Paste menu), and fails if the item is still not shown.
- State's footage no longer waits for the bead panel's paint (`PAINT_MARKS` is empty): it opens on the Dispatch panel, whole window,
  and the camera frames the fields once the take logs `State: bead panel`.

## No blank or empty shots (bw-znuy, from the picture review's four `cut` rows and the title card)

Narration is never cut; the picture is changed under it (`assemble.js` `BEAT_PARTS`, `planFilm`):

- **Opening title card** (was 22.4 s static): the card keeps its silent lead-in (and the 0.7 s its entrance took), about 5 s,
  then the narration plays over a quote slide (bw-bhnp): Andrej Karpathy's "Expectation: the age of the IDE is over" as the first
  sentence is spoken, and "Reality: we’re going to need a bigger IDE" on "We don't agree", with his name and the month as the
  source (his post on X, 11 March 2026, linked in `script.md`). The slide is the quote template the second failure uses, its
  variants `opening-quote`, `-1` and `-2` of `opening-title`, so the wording is read from the title's direction in the script.
  Why not footage: bw-znuy put the Now board here (the Awareness footage, reused), and the user found it did not fit: the
  paragraph argues a position and the board illustrates none of its claims, straight after a cold open that has already
  shown the product.
- **Empty prompt** (0:48): the long conversation opens `CHAT_SKIP` (0.9 s) into the recording, on its first typed word; its framing's
  `at` times and the sound's trim are moved by the same amount.
- **Blank quotes slide and the close** (1:33, 5:54): `firstAtStart` shows the first caption at once, not on its words (up to 6.7 s
  early); the others stay on their words.
- **The five things' empty stage** (2:24): the five words are drawn dimmed (`dim` in `slides.js`, no text to read) until each is spoken.

Checked on a re-assembly of take-1's Nov 30 inputs (`BW_NARRATION=voiceover`, 389.0 s as before); contact sheets of the four
spans were viewed and not kept. To regenerate them after a re-record, grab one frame per span from the new film with
`ffmpeg -ss <seconds> -i <film.mp4> -frames:v 1 -vf scale=960:-1 <out>.jpg` at about 0:33 (title card, then board), 0:49 (chat
opening on typed text), 1:36 (first quote up), 2:20 (five words dimmed) and 5:52 (close opening on its first failure); each
timestamp moves with the plan, so take it from `film-plan.json`. `freezedetect` still reports text slides and held footage as static, as it
did in the review; the blank spans are gone.

## Transitions polished (bw-pekz, 2026-12-16)

Every cut of the film (take-after's recordings, the cold open refilmed, the user's recorded voice) was checked frame by frame
at each segment boundary (`film-plan.json`). Two jarred and are fixed in `assemble.js`; the rest dissolve or cut cleanly.

- **A zoom that snapped inside a beat.** The request and its questions (beat 7) are two parts of one run of footage; the
  request has its own crop (bw-myte) and the questions do not, so the view jumped from 1.76x to 1.6x in one frame at 173.8 s.
  `glideIntoCuts` opens a shot that carries straight on from the shot before it, in the same beat, on the framing that shot
  ended on and glides to its own in `CUT_GLIDE` (0.5 s). A beat's first shot is left alone: it opens already framed on what
  the user does there (bw-zpxm), and the cut between beats is the topic's change (bw-acee).
- **Slide text laid over slide text.** A slide dissolving into a slide showed both texts together for 0.7 s (the close, 379 s:
  the failures, the five words and the title at once). A slide into a slide now dissolves in `SLIDE_CROSSFADE` (0.3 s).
- **Left as designed:** the hard cuts between beats of one section where the camera goes from a close framing to the whole
  window (183.8, 193.9 and 215.3 s). The scene changes there (the questions are answered, the spec opens, the bead panel opens).

Wording that reads awkwardly aloud is not edited here, since any edit makes the user's recording stale for that beat:
[polish-punch-list.md](polish-punch-list.md) lists each line, a suggestion and why, for the user to rerecord.

**A take needs the cold open's own recordings.** The standalone `docs/demos/cold-open/film.mp4` carried over from an earlier
checkout had 14.5 s of picture under 26 s of narration, so the joined film ran 11.5 s short of the plan (video 377.5 s, audio
381.6 s). `npm run demo:cold-open-take` refilms it (about 4 minutes, takes over the screen); the footage under
`docs/demos/cold-open/footage/*/recording.mp4` and `docs/demos/explainer/footage/long-conversation.mp4` are gitignored, so a
fresh worktree needs them copied or refilmed before `--assemble` runs.

## Slides in Cobalt Paper, replacing the Dark Modern slides (bw-xevr)

From the user's own slide template, "Cobalt Paper" ([docs/design/beadweaver-slide-template](../../design/beadweaver-slide-template/README.md):
warm cream paper, near-black ink, the logo's one blue, IBM Plex, a band of woven beads on the title, chapter and closing slides).
**It reverses bw-zdrm's slide look, below.** bw-zdrm drew the slides from VS Code Dark Modern so they matched the takes; the user
now wants the slides to carry the product's identity (the beads, the logo, the blue) and not the editor's, and the takes are not
touched: they stay Dark Modern (bw-cajp records why a lighter theme was rejected for the product screens), so the film now alternates
cream slides and dark footage on purpose. Only the slides' own palette is reversed; the fade-through, the strip's job, the question on
the five things' stage and easeOutExpo below still hold.

**How a slide is drawn now.** Each slide is an HTML page built from the template's own CSS and assets (`slide-pages.js`; `template.css`
is the one source of every position, size and colour), shot by one headless Edge or Chrome at 1920x1080 (`shoot.js`, over its DevTools
port, since headless `--dump-dom` prints nothing on Windows). A caption is the same page on a transparent background. The words are
still read from this folder's `script.md` by `planSlides`, and a slide direction with no slide planned for it is still an error. The
logo is the template's svg lockup, never typed. `npm run demo:explainer-slides` also measures every page after its fonts load and
**refuses a render with any text under 32px or any line below y = 930** (`MIN_TEXT_PX`, `TEXT_BOTTOM`; the Mono terminal art is set at
32px too, not the template's 24px, so no glyph on a slide is under 32px).

**Which slide became which template type** (ids as in `slides.json`; the template's README names slides from a contact sheet, so this is
by content):

| Slide(s) | Template type | How |
|---|---|---|
| `opening-title`, `title-card` | 1 Title | Art band, lockup, the script's tagline. |
| `failure-long-conversation` | 5 Stat (zoom end), the terminal alone | The mock terminal (art, from the template) in the left column; the stat's place is kept empty. The terminal's text is not narration. |
| `figure-slower`, `figure-faster` | 5, the stat lines | "19% slower" and its source, then "believed 20% faster", rising in on their words. |
| `terminals-zoom` | none: footage | The poster still of the terminals take, Dark Modern, unchanged. |
| `failure-many-windows`, `-1`, `-2` | 7 Quote | The mark on the alternate paper; the first quote and the source; the second quote. |
| `failure-dice-roll`, `-reroll`, `-text` | 6 Figure stat | The picture left (its own 2:3 shape, so the film's push-in lands on what is drawn), "66%" huge, the line, the source. The reroll is the same layout with the sideways picture (the README suggested a bare image; the film plays the reroll as the picture alone anyway). `-text` is the figure and source alone, to fade out over the push. The figure's colon is dropped as drawn. |
| `failures-together` | 2 Chapter (failures), all three rows on | Label "Three failures". Each row keeps the line the slide said under its name, as a 32px sub-line, since those are the slide's words. |
| `five-0` ... `five-4`, `five-things` | 3 Chapter (answers) | Rows on cumulatively (none, Intent, Intent and State, ...). The question sits where the label would, in place of "Five answers" (the template allows dropping the label). |
| `gates-flow`, `gates-flow-merge` | not in the template | Tokens applied and the drawing re-laid out for video: `gates-flow.svg` is now 1792x540 at 1:1, Plex Mono labels at 32px, names only (the descriptions under each gate no longer fit; they are in the svg's `<desc>` and the narration), the bead's path and the user's gates in the blue, stage labels muted. |
| `gates-marker-verify`, `-merge` | not in the template | A paper card top right under the strip: the line of gates on the bead branch, the lit one ringed and named at 32px. The product's own diagram cropped to a corner could not hold 32px names. |
| `title-blank`, `close-failure-1` ... `3`, `close-answers` | 8 Closing | The band alone; one failure row per caption in the left column ("Three failures" with the first); then the arrow, "Five answers" and all five rows. The old layout put each failure beside the answers that answer it; the template's two columns and arrow replace that. |
| `strip-*` | not in the template | A 72px paper strip with the template's blue rule, the five words in Plex Sans 36px, the lit ones with a filled blue dot (the chapter cards' language). |

The only new words are the template's labels, "Three failures" and "Five answers" (`slides.json` `labels`, not counted in `text`, so no
slide's reading time changed). "Failure N of 3" and "Answer N of 5", for the optional cards between demo segments, are not built.

**The caption band.** The template keeps text above y = 930; the Dark Modern slides were held above 840 for a band burned in at the bottom.
Captions have been a soft subtitle track since bw-fjvz (`CAPTION_STYLE`): their first line starts at `captionTop()` (about 967 at two
lines). So slide text is held to 930 (`TEXT_BOTTOM`, tested against `captionTop()`), clear of any caption. `CAPTION_TOP` (840) stays for
footage only: the terminals poster and the zoom-out are fitted above it.

**Cream next to dark.** Slides sit on their own paper (`slides.json` `background`: `#F3EBDD`, the quote slide `#ECE2D0`), which is what
an entrance rises over and what a slide is padded with under the strip. Footage is still padded with Dark Modern's `#1f1f1f`. A cut
with a slide on either side fades through a **paper plate with the template's blue rule** (`throughPlate(true)`), so a slide leaves to and
arrives from its own paper; a cut between two pieces of footage keeps bw-zdrm's dark plate, so footage never fades through a flash of cream.
A slide into a slide still dissolves in 0.3 s.

**Motion, as far as one still per slide allows.** Done: the stat lines, quotes and close rows rise in as they fade (`CAPTION_RISE`); the
stat, quote and figure slides rise and the banded slides fade in (`ENTRANCE`); the chapter cards' highlight moves because consecutive
cards crossfade in 0.3 s. Not done: the title's staged arrival (band, then lockup at 300 ms, then tagline at 550 ms) and the stat
zoom's camera move from the full-frame terminal to the left column. Both need a slide in layers or a move between two stills, which a
slide that is one PNG cannot do; the title fades in as one piece and the stat slide opens at its end state.

**Where the old slides' code went.** `slides.js` no longer draws with ffmpeg `drawtext` in Segoe UI (no `C:/Windows/Fonts`, no `FRAME_BOXES`,
no `COLORS` from `THEME`); `frame.js`'s `THEME` stays for the footage (the zoom-out's canvas, the takes' padding, the dark plate).

## Slides from Dark Modern, a fade-through, easeOutExpo everywhere (bw-zdrm)

From the user's review of the polished film. The code is `frame.js` (`THEME`, `FRAME_SETTINGS`), `slides.js`, `camera.js` and `assemble.js`.
**The slide palette below was replaced by Cobalt Paper (bw-xevr, above); the takes' theme and the rest stand.**

- **One theme, Dark Modern, from the first frame.** `FRAME_SETTINGS['workbench.colorTheme']` is `Default Dark Modern`, so a take is never
  recorded in whatever theme the machine uses; a lighter theme was tried and rejected ("it just doesn't look like VS Code when it's
  too light"). Re-recording the takes in it is bw-cajp's job. The slides, the 4K canvas fill, the strip and the in-between frame
  took their colours from `THEME` (editor background `#1f1f1f`, panels `#181818`, focus blue `#0078d4`), and every full slide
  had a blue rule along its top and a border hairline above the captions (`FRAME_BOXES`), instead of flat black. (Now: the slides and the
  strip are Cobalt Paper; `THEME` colours the footage's canvas, its padding and the dark plate between footage.)
- **The chat goes away, the slide takes over.** On "nineteen percent" the long conversation cuts (`cutOn`) to its own slide, a
  blank panel on the theme, and the two figures fade in centred on it as they are spoken. They used to share the screen with the console.
  (Now the stat slide: the terminal on the left and the figures on the right.)
- **The question is on screen.** The five things' stage opens with "What should the IDE do, so that you don't have to?" over the
  dimmed words, from the failures' crossfade on; the close shows all five answers together on "keeping your agents focused".
- **A scene change fades through a frame, not a crossfade.** `THROUGH` (0.8 s): the last frame fades out to a plate in the theme's
  panel grey with a short focus-blue rule across it (`throughPlate`), and the new shot fades in from it (a paper plate beside a slide, bw-xevr). A slide into a slide still
  dissolves in 0.3 s. The film is not lengthened.
- **easeOutExpo for every camera move that is not meant to be linear.** The push-ins were smoothstep and are now `expoStep`, the
  same curve as `camera.js`. A pan that must be steady says so: a keyframe's `ease: 'linear'` (a hand framing's `linear: true`),
  default `expo`. The user chose three to stay linear: the terminals' zoom-out steps on "Four" and "Eight" (`zoomChain`,
  `linearStep`), the camera reaching the spec's "Standards the agent added" on "before anyone writes code" (the beat's last frame,
  `linear: true`; the script directed that move, the code had none, so it is placed from the preview's layout), and the cold open's
  pan, which `cold-open/plan.js` already draws at a constant speed (`SPEED`) with a short ease at each end, so it needs no change.
- **Slower, and smoother.** `CAMERA.glide/push/out` 1.5/1.8/1.4 s (were 0.9/1.2/0.9), `GLIDE` 1.4 s (was 0.8), `ZOOM.ease` 1.1 s (was
  0.7). The Mona Lisa's push-in already ran through `cameraFilter`, so it was blurred; what read as rough was zoompan placing its
  crop on whole pixels through the ease-out's long tail, so its canvas is enlarged first (`PICTURE_SUPERSAMPLE`, `cameraFilter`'s
  `supersample`) and the path is scaled with it.

## Framed window: decided against (bw-vabd, 2026-12-12)

The film keeps the recorded window edge to edge on the near-black canvas (`frame.js`, `intoFrame` in `assemble.js`). It does
not inset the window with rounded corners, a shadow and a background.

- **Looks compared.** Edge to edge (BEFORE) and an inset window at 87% on a lighter coloured canvas (A) were mocked side by side
  on four take-1 shots: 0:09 graph, 2:39 five words, 4:21 graph and 5:09 board
  ([mock-compare-9s.jpg](picture-review/mock-compare-9s.jpg), [159s](picture-review/mock-compare-159s.jpg),
  [261s](picture-review/mock-compare-261s.jpg), [309s](picture-review/mock-compare-309s.jpg)). No take or assembly code was
  changed to make them. The 0:09 and 5:09 shots are full-width with small text.
- **Choice: edge to edge.** The user answered no on 2026-12-12 (recorded in [picture-review/findings.md](picture-review/findings.md),
  "Decision").
- **Reason.** The film is mostly reading. The inset scales the text down to 87% and the window itself stays dark, so it makes
  small text smaller and does not fix the dark, flat picture. Tighter framing (bw-myte) makes the same text 1.2 to 1.5 times
  larger and removes the empty lower third, which is what the picture needs.
- **Not applicable.** The smallest-text list for an inset window and the `assemble.test.js` check that no shot cuts the window's
  left edge apply only if the inset is picked. It was not.
