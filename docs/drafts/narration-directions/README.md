# Narration directions: research and plan (2026-10-24)

Reference for any session working on narration delivery: what the current tooling can't do, what
was tried, what worked, the settings the human chose, and the plan. Findings are also on bead
**bw-sukq** (comments, 2026-10-24); the epic, once created, points here.

## The problem

The narration is Kokoro-82M (`bm_george`, British) driven by our markup
([../../demos/narration-directing.md](../../demos/narration-directing.md)). Pauses work: `(beat x)`
splices exact silence into one Kokoro pass (bw-byby, bw-cubk). Expressiveness doesn't: the human
could not make the voice lean on a word or end a phrase the way they meant it. The test case is
Dale beat 01, "George was a software developer. Or he had been." Kokoro reads "had been" as
unfinished ("...had been *to the store*"); the human wants it to land, with "had" up and "been"
falling to a stop.

## What was ruled out, and why

| Tried | Result |
|---|---|
| **Voice conversion** (Seed-VC, the human's own read converted to `bm_george`) | Timing survives (within ~0.4s per sentence) but so does the reader's **American accent**: conversion changes the voice's sound, not its pronunciation. Wrong tool for "my timing, British accent". |
| **Text-only tricks**: stress marks (`[been](-2)`), punctuation (`had. Been.`, `!`), a `{rate 1:}` span to force a sentence-final fall | All sounded odd to the human. The span did measure a fall (185→89 Hz) but still sounded wrong. Each trick changes what Kokoro *reads*, so it re-plans the sentence and loses naturalness elsewhere. |
| **In-model pause** (lengthening the space token after "Or") | Added 0.4s but only 0.13s was silence; the rest was stretched sound. The human: "awful, stuttering". **Pauses stay spliced.** |
| **A hired voice actor** with the human's read as a guide track | Deferred by the human, not ruled out (every script change means booking again). |

Also found: plain misaki gives "had been" as `had bˌiːn`, with "had" **unstressed**. The wrong
reading starts at the text stage, before any audio.

## What worked: editing Kokoro's own plan inside one pass

Kokoro (StyleTTS2-based) predicts per-phoneme **durations**, then a **pitch curve** (`F0_pred`)
and an **energy curve** (`N_pred`), then decodes audio. All three are in
`KModel.forward_with_tokens` (`kokoro/model.py:87-119` in the tts venv: durations at :109,
`F0Ntrain` at :115). A copy of that function with hooks (word → phoneme → frame mapping) can
rewrite them for one word without touching the rest of the line. With no edits, the copy matches
stock Kokoro (same length; max sample difference 0.076, the decoder's own noise).

Spike code: [spike/](spike/) (`spike2_lib.py` is the patched forward pass; `spike3.py` the pitch
shape and energy helpers; `spike5.py` one variant from the command line; `measure.py` and
`f0cmp.py` pitch measurement with librosa pyin). Run the renderers with the tts venv
(`~/.beadweaver/tts-venv/Scripts/python -X utf8 spike5.py <out.wav> <had_hz> <been_hz> <been_len>`,
cwd = spike/); measurement needs librosa, which the tts venv does not have yet.

Mapping facts: a token's phoneme-character range +1 is its `input_ids` index (leading pad);
40 duration frames per second (25ms); F0/N frames are 2× duration frames
(`k = F0.shape[-1] / total_frames`).

## The winner (the human's pick, iteration 23 "len 0.7, target 30")

Line, one Kokoro pass: `George was a software developer. Or he [had](+2) been. He wasn't coding anymore.`

- **had**: misaki stress `[had](+2)` (gives `hˈad`); pitch scaled so the measured peak is
  **~182 Hz** (model-side target 167 Hz; the model's own peak was 186); energy `N_pred` +1.0
  over the word, eased over 4 frames.
- **been**: every phoneme duration ×0.7 (0.53s → 0.35s); an **early fall**: the semitone drop
  reaches its bottom halfway through the word and holds, no ease-out, depth
  `12·log2(median F0 of been's second half / 30)`. A 30 Hz target is below where this voice holds
  a pitch: it goes into **creak**.

For reference, the human's own read: "had" peaks ~168 Hz against a 117 Hz beat median (10th–90th
percentile 97–158 Hz), and "been" is unpitched creak (audible, but pyin finds no pitch even at
a 40 Hz floor). So the creak is what makes it sound final.

The path there: the fall on "been" was the first thing that sounded right; then "had" needed
weight (stress mark and energy did more than length); then deeper/earlier falls; then the human's Hz targets
(had 150→180, been 60→65→50→creak) and a shorter "been".

## Lessons the tool must build in

1. **Hz targets need closed-loop correction**: render, measure, adjust, repeat. Model-side
   targets and measured output differ by 5–15%.
2. **Measure finely**: pyin with ~5ms hop. 0.1s-median slices understated a peak by 17 Hz (155
   reported vs 172 real) and misled one round.
3. **Below ~60 Hz a number means nothing** for this voice: pushing lower makes pyin report
   *higher* values (octave errors). Offer it as a named shape (`fall creak`), not an Hz value.
4. **Durations are whole 25ms frames.** Short phonemes floor at one frame (×0.5 on "been" only
   reached ×0.57; ×1.8 and ×2.2 on "had" rounded identically). Lengthen the **vowel**, not h/d.
5. **Shorter words fall less far** in the same shape; short and low needs a steeper fall.
6. **Stress first, then pitch.** Pitch edits fight misaki's stress if it's wrong.

## Proposed syntax

```
Or he [had](+2){pitch 180hz, gain +1} [been]{len 0.7, fall creak}.
```

| Write | Means |
|---|---|
| `[w]{pitch +3}` / `{pitch 180hz}` | relative semitones / an absolute peak (closed-loop) |
| `[w]{fall}` `{rise}` `{peak}` `{flat}` `{fall creak}` | named shapes |
| `[w]{len 0.7}` | duration ×, vowel first |
| `[w]{gain +1}` | energy curve lift, in the model (not a post-gain span) |
| `[a phrase]{fall}` | the same over a phrase |
| `[engineering]{3: len 1.5}` | one syllable (misaki's split) |
| `[w](+2){…}` / `[w](/ph/){…}` | combines with misaki's marks |
| `{pause …}` | **rejected**, pointing at `(beat x)` (in-model pauses stutter) |

## Plan (proposed to the human 2026-10-24, awaiting go-ahead)

New epic, four children:

1. **Directions syntax + parser** (`scripts/demo/run-narrate.js`, `narrate.test.js`,
   `narration-directing.md`): the forms above into the render `parts`; `{pause}` rejected.
2. **In-model renderer** (`scripts/demo/tts/render.py`, new `directions.py`, `requirements.txt`,
   cache key in `run-narrate.js`): duration/F0/N hooks, shapes, closed-loop Hz; clips without
   directions keep their cache keys (no re-render of the three films). Blocked by 1.
3. **Guide read → suggested `(beat x)` marks** (bw-sukq re-scoped; new `guide-read.js`,
   `tts/guide.py`, `package.json`): faster-whisper word timings + silence detection (≥0.2s
   gaps), script words always win. Proven by hand on beat 01: every pause within ~0.02s.
   Shares `requirements.txt` with 2 → same size-1 pool.
4. **Demo** in its own folder `docs/demos/narration-directions/` (not the Dale script, which has
   uncommitted changes in the main checkout): beat 01 stock / with the human's pauses / pauses +
   the "had been" fix, A/B file and a measured pitch report. Blocked by 1, 2, 3.

Proposed decision (outside constraint): narration audio is always synthesized; a human recording
only directs it (timing, pitch shapes), never supplies the audio. Rejected: voice conversion
(keeps accent), a voice actor (re-booking per script change; deferred), text-only tricks.

Untracked paths: the tts venv `~/.beadweaver/tts-venv`, HF model caches, and the human's guide read
`D:\OneDrive\Documents\VoiceOver\Dale-take-1.wav` (beats 01–04 only; read-only, never commit it,
tests use Kokoro-generated fixtures).
