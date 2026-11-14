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

## Where the recording lives

`D:\OneDrive\Documents\VoiceOver\Explainer.wav` (550.1s, 52,807,526 bytes; the Audacity project
`Explainer.aup4` beside it), **referenced in place, never copied into the repo**: it is the
author's own file and 50 MB. What the repo keeps is derived from it and records its sha256:
[guide-words.json](guide-words.json) (faster-whisper's word timings, so a rerun on the same take
skips transcription) and [voiceover.json](voiceover.json) (each beat's span in the take). Not
`take-N/`: that is where a filmed take goes, and `npm run demo:narrate` requires a
`recording.mp4` in any `take-N/` it finds.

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
own pace and are only started in time. So after a script edit, rerun
`node --test scripts/demo/explainer/sections23.test.js scripts/demo/explainer/sections457.test.js`.
Those tests fail if a phrase a take acts on is no longer spoken, or is now spoken out of order.

## Pacing by the viewer (bw-jtrb)

The app is no longer what sets a beat's length; the viewer's time to take the screen in is.
`scripts/demo/explainer/pacing.js` (pure, `pacing.test.js`) states the rule, and `planFilm` applies it.

**The viewer's minimum** for what a segment shows:
`max(1.5 s, words / 3.5 + elements × 0.8 s)`.

- *words* are the words on screen: a slide's text (`slides.json`), or the labels and typed text of the pointer
  targets a take logs in that stretch (`clicks.json`); *elements* are the slide's lines of text (a picture with no
  text is one) or the take's pointer targets.
- 3.5 words/s is 210 wpm, under the usual 240 because the text is figures and names; 0.8 s is the time to find and
  register each new element.
- Something the viewer has already read (a recall, a variant, a slide carried on or shown again, the BASIS word
  whole) counts as one element and no words.

**The rule.** A beat's last segment lasts `target = max(narration's clip + TAIL, viewer minimum)`; a take's
footage of `f` seconds is fitted to it:

| Footage against `target` | The film |
|---|---|
| `f < target` (app faster) | holds the last frame for `target − f` |
| `f ≤ target + 1 s` | plays as filmed |
| `f > target + 1 s` (app slower) | plays the wait faster by `min(3, f / target)`; past 3× the end of the footage is trimmed to fit |

A push-in segment, the whole long conversation and a segment that is not its beat's last are never retimed (their
length is the take's, the script's or the clip's); a slide under its minimum is lengthened to it.

**The report.** Every assembly logs, and writes to `take-<n>/film-pacing.json`, one row per beat: the app's own time
(seconds of take footage it shows; `-` for a beat of slides), the narration's, the viewer minimum, the time shown,
and `SHORT of the viewer minimum` where the time shown is under it (a non-last part of a beat, whose length the
script fixes, is the one place that can happen).

## For the listen (criterion 5)

Play each Kokoro clip in `narration/` against the same beat of the read in `voiceover/` (rebuild
those with `npm run demo:align-voiceover`; they are not committed), and check the pauses fall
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
| 03 | 58.9–105.3s | "The second is the many windows." | "what you know they are doing." |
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
