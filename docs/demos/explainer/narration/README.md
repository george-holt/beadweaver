# Explainer film: narration, voiced with the author's timing (bw-zdzd.6, bw-zdzd.8)

> **Draft 1.2 (2026-10-28, bw-zdzd.7):** George cut the script to 18 beats; the clips here are
> now voiced from that text, about 6:22 of narration (from 8:32). Draft 1.2 replaced the
> read-through's `(beat x)` marks with George's own, so the timings and tables below describe
> draft 1.1. Once a `take-N/` exists, `npm run demo:narrate -- explainer` renders into that take;
> move it aside to re-voice these.

One clip per Screen/Narration beat of [../script.md](../script.md) (draft 1.1, as edited
2026-10-25), voiced by Kokoro's `bm_george` (the script's `voice:` line, Dale's narrator) with
`npm run demo:narrate -- explainer`. These are the film's narration. There is no take yet, so the
clips live here and nothing is mixed; once a take exists the same command renders into
`take-N/narration/` and mixes `recording-narrated.mp4`. `manifest.json` is the render cache (key
over text, voice and engine).

The script's `(beat x)` marks are spliced silences of exactly x seconds, not words (`speechParts`
in `scripts/demo/run-narrate.js`). Since bw-zdzd.8 they are the author's own pauses, measured from
their recorded read by `npm run demo:guide-read` ([../README.md](../README.md)); before that they
were written by hand. No other delivery marks are used: per
[../../../drafts/narration-directions/README.md](../../../drafts/narration-directions/README.md),
text-only stress and rate tricks were ruled out for `bm_george`, and leaning on a word waits for
the proposed in-model directions.

## Timing report (2026-10-26, voiced with the read's pauses)

```
  01 cold-open                18.7s / 25.0s window
  02 how-ai-work-goes         32.0s / 26.0s window  OVERRUN +6.0s
  03 how-ai-work-goes         43.0s / 33.0s window  OVERRUN +10.0s
  04 how-ai-work-goes         25.4s / 18.0s window  OVERRUN +7.4s
  05 how-ai-work-goes         10.6s / 8.0s window  OVERRUN +2.6s
  06 the-idea-work-items      50.8s / 35.0s window  OVERRUN +15.8s
  07 fix-one-decide-before    28.0s / 20.0s window  OVERRUN +8.0s
  08 fix-one-decide-before    25.0s / 25.0s window
  09 fix-one-decide-before    11.2s / 15.0s window
  10 fix-two-parallel-without 20.3s / 20.0s window  OVERRUN +0.3s
  11 fix-two-parallel-without 10.2s / 10.0s window  OVERRUN +0.2s
  12 fix-two-parallel-without 24.5s / 25.0s window
  13 fix-three-standards-so   39.8s / 20.0s window  OVERRUN +19.8s
  14 fix-three-standards-so   30.3s / 35.0s window
  15 fix-three-standards-so   53.6s / 15.0s window  OVERRUN +38.6s
  16 the-loop                 40.7s / 35.0s window  OVERRUN +5.7s
  17 close                    47.6s / 30.0s window  OVERRUN +17.6s
```

The narration totals 511.7s (about 8:32) against the script's 6:45 end; with the hand-written marks
it was 400.9s (6:41). The difference is the author's pacing, not Kokoro's: every beat is within
about 3s of the read (the read-vs-voiced table is in [../README.md](../README.md)). 11 of 17 beats
overrun windows that were set before any read-through. Overruns are reported, not trimmed;
re-timing is the edit's call (bw-zdzd.7). Section 5 is the outlier (beats 13 and 15), and the
script's own cut order names both of those paragraphs first: the guardrails slide, then "why not a
second AI" down to its last two sentences. Section 4 still has a 3:55–4:05 gap with no Screen and
so no narration.

## For the voice review

The study figures are written as words in the script and voiced as such: "nineteen percent
longer… twenty percent faster" (03), "Two thirds of developers" (04), "under half, to ninety-five
percent" (17). The quotes in beat 03 ("like a quarterback across three sessions", "couldn't even
remember what I had told") are read in the narrator's voice; nothing marks them as quotes aloud.
Candidates for a leaned-on word, if the read-through wants one (not attempted here, see above):
"*feels* fast" (02), "*deliberate* conversation" (07), "*proposal*" (08), "*your* attention" (15),
"*use* what you built" (16). The script's italics are dropped before voicing.
