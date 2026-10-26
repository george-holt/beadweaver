# Directing the narration: cheat sheet

How to write a demo's `script.md` so `npm run demo:narrate -- <demo>` reads it the way you want.
The voice is Kokoro-82M; its phonemizer, misaki, turns text into phonemes first, and the
stress and pronunciation marks below are misaki's own. Pause, rate and volume marks are ours
(`scripts/demo/run-narrate.js`, `scripts/demo/tts/render.py`). Background and setup: the
"Demo narration" section of [../testing.md](../testing.md).

Every phoneme column below is what misaki actually produced for `bm_george` (2026-10-23, bw-fzuj),
not a guess. Durations are whole-clip lengths from the same renders.

## The loop

1. Edit a `>` line in the script.
2. `npm run demo:narrate -- <demo>`. Only the clips whose text changed re-render; the timing report
   flags any beat that overruns its window.
3. Check what misaki made of your marks: each clip's `"phonemes"` in `narration/manifest.json`
   (or `take-N/narration/manifest.json`).
4. Listen to the clip (`NN-<slug>.wav` beside the manifest).

Audition another voice without editing the script: `npm run demo:narrate -- <demo> --voice af_heart`.
Render into a specific take (and mix `recording-narrated.mp4`): `--take <n>`.

## Script layout

| Write | Means | Example |
|---|---|---|
| `voice: <id>` before the first heading | the script's voice; the first letter is the language (`b` British, `a` American) | `voice: bm_george` |
| `## N. Title (m:ss–m:ss)` | a section and its time range | `## 3. The team (2:10–3:25)` |
| `**Screen (m:ss–m:ss):**` | starts a beat with its own window | `**Screen (2:25–2:45):** the cursor drifts…` |
| `**Screen:**` | a beat that takes the section's range | `**Screen:** VS Code, the sidebar open…` |
| `**Narration:**` then `>` lines | what is spoken for that beat; consecutive `>` lines join into one clip | `> Dale had four agents.` |
| a `**Screen:**` with no `**Narration:**` after it | an un-narrated shot (a title card); no clip | `**Screen:** title card…` |

## Pauses and punctuation

| Write | Effect | Example |
|---|---|---|
| `*(beat)*` or `(beat)` | a held 1.5s silence, not spoken; any case | `He did not run it. *(beat)* He did not.` |
| `(beat 0.4)` | exactly that many seconds of silence between the words, not spoken; any positive number | `George... (beat 0.4) eagerly, tried.` |
| `.` | a sentence break, about 0.2–0.35s of silence | `Nothing happened.` |
| `,` | a short phrase break | `Dale, eager, tried to dispatch the work at once.` |
| `—` (em dash) | a cut-off | `leaned back, closed his laptop, and—` |
| `...` | a trailing-off pause; attached to a word it shows in the captions (`real...`), standing alone it is hidden (`main. ... It`, bw-eapt) | `and... No.` |
| `?` | question intonation | `Did he run it? No.` |
| a blank `>` line | nothing; lines in one Narration block join with a space | |

The same sentence with only the punctuation changed, to compare:

| Line | Clip length |
|---|---|
| `He leaned back, closed his laptop, and— No.` | 3.48s |
| `He leaned back. Closed his laptop. And. No.` | 3.67s |
| `He leaned back, closed his laptop, and... No.` | 3.92s |

A beat's length is the whole silence between the words: Kokoro's own ~0.25s lead-in and ~0.5s tail
on the speech either side are trimmed (bw-cubk), so `(beat 0.2)` is a real 0.2s, shorter than a
`...`. Unlike `...`, a beat never shows in the Dale film's captions. The line is still voiced in one
piece, so the phrasing carries across a beat (bw-byby): the silence is spliced in afterwards, at the
word boundary. Only a `{rate}`/`{gain}` span restarts the intonation.

**Pauses from a recorded read (bw-zdzd.8).** Rather than writing beats by hand, read the script
aloud once and let `npm run demo:guide-read -- <demo> --wav <recording> --write` write every pause
of 0.2s or more as a `(beat x)` at the word it falls after (faster-whisper word timings plus ffmpeg
silencedetect; the script's words are never replaced by the transcript's). Then voice it as usual.
The recording supplies timing only. The explainer film is voiced this way
([explainer/README.md](explainer/README.md)).

## Stress (misaki markup)

Write `[word](mark)`. Stress marks in the output: `ˈ` primary, `ˌ` secondary, none = unstressed.

| Mark | What it does | Example | Phonemes (plain → marked) |
|---|---|---|---|
| *(none)* | misaki's default reading | `He did not run it.` | `hˌiː dˈɪd nˌɒt ɹˈʌn ɪt.` |
| `(+1)` | an unstressed word gets secondary stress | `He did not run [it](+1).` | `ɪt` → `ˌɪt` |
| `(0.5)` | same as `+1` for an unstressed word | `He did not run [it](0.5).` | `ɪt` → `ˌɪt` |
| `(+2)` | an unstressed word gets primary stress | `He did not run [it](+2).` | `ɪt` → `ˈɪt` |
| `(+2)` | a secondary-stressed word is promoted to primary | `He did [not](+2) run it.` | `nˌɒt` → `nˈɒt` |
| `(+2)` | the same, at the start of a line | `[He](+2) did not run it.` | `hˌiː` → `hˈiː` |
| `(+2)` | **no change** on a word that already has primary stress | `Dale opened [another](+2) epic.` | `ənˈʌðə` unchanged |
| `(-1)` | primary is demoted to secondary | `He did not [run](-1) it.` | `ɹˈʌn` → `ɹˌʌn` |
| `(-0.5)` | same as `-1` | `He did not run it, [Dale](-0.5) said.` | `dˈAl` → `dˌAl` |
| `(-2)` | all stress removed | `He did not [run](-2) it.` | `ɹˈʌn` → `ɹʌn` |
| `(-2)` | | `He did [not](-2) run it.` | `nˌɒt` → `nɒt` |

**Making a word stand out.** Stress here is which syllables are stressed, not how loud or high
they are. To lean on a word that is already primary, take the stress off its neighbours with
`(-2)`, or give the phrase a `{rate}`/`{gain}` span (below). `+n`/`-n` only work on words in
misaki's dictionary; an unknown word ignores them (give it phonemes instead).

## Pronunciation (misaki markup)

| Write | What it does | Example | Phonemes |
|---|---|---|---|
| `[word](/phonemes/)` | says the word exactly as written between the slashes | `[Either](/ˈIðə/) way.` | `ˈIðə wˈA.` |
| | put `ˈ` or `ˌ` before the syllable to stress | `The [narrator](/nˈaɹətə/) checked.` | default `nəɹˈAtə` → `nˈaɹətə` (stress moved to the first syllable) |

misaki's phoneme alphabet is IPA-like with some single-letter diphthongs, e.g. `A` (the "ay" in
*Dale*, *way*), `I` (the "eye" in *either*), `Q` (the "oh" in *closed*, *No*), and `ᵊ` (a
near-silent schwa, *opened* `ˈQpᵊnd`). The easy way to write one: render the line once,
copy the word's phonemes from the manifest, and edit them.

misaki also takes `[number](#flags#)` for how numbers are read; not used or tested here.

## Rate and volume (our spans)

| Write | Effect | Example |
|---|---|---|
| `{rate 0.8: phrase}` | that phrase at 0.8× speed (above 1 is faster) | `{rate 0.8: Nothing happened.}` |
| `{gain -3: phrase}` | that phrase 3 dB quieter | `{gain -3: He did not.}` |
| `{gain +3: phrase}` | 3 dB louder, clamped at full scale | `{gain +3: but is it right.}` |
| `{rate 0.9, gain -4: phrase}` | both, comma-separated, either order | `{rate 0.9, gain -4: Of course he did.}` |
| stress or `(beat)` inside a span | both work | `{rate 0.7: He [did](-2) not. *(beat)* He did not.}` |

Rough scale: -6 dB halves the amplitude, +6 dB doubles it (sounding about a third quieter or louder);
-3/+3 is a noticeable nudge. A rate of 0.6 made "He did not run it." over 1.3× longer.

- A span is voiced separately and joined back, so its intonation restarts at its edges: start and
  end it at punctuation. The join is trimmed to a 0.3s sentence gap.
- Even so, a short phrase on its own reads a bit slower: a directed line ran 0.4–0.9s longer than
  the same line unmarked in [bw-fzuj/](bw-fzuj/script.md).
- Volume is applied to the span's own words, so editing the line keeps it on the same phrase.
- Spans do not nest.

## Other things the parser does

| Write | Effect |
|---|---|
| `*word*` (markdown emphasis) | asterisks dropped; the voice reads *word* plainly. Emphasis does not change delivery; use the marks above. |
| marks in captions | the Dale film's captions show only the words: no `[ ]( )`, `{ }`, `*`, `(beat)` or standalone `...` (one not attached to the end of a word). |

## Errors

The run stops with `bad narration marker` rather than reading braces aloud when:

| Mistake | Example |
|---|---|
| an unknown setting | `{slow 0.8: …}` |
| a rate of 0 or below | `{rate 0: …}` |
| a missing colon | `{rate 0.8 phrase}` |
| an unmatched brace | `a } b` |

## What you can't control

Pitch, intonation contour, emotion or style; the length of a single syllable; volume on part of a
phrase without splitting it into a span.
