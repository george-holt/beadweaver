# Explainer film: narration, voiced before any take (bw-zdzd.6)

One clip per Screen/Narration beat of [../script.md](../script.md) (draft 1.1), voiced by Kokoro's
`bm_george` (the script's `voice:` line, Dale's narrator) with `npm run demo:narrate -- explainer`.
There is no take yet, so the clips live here and nothing is mixed; once a take exists the same
command renders into `take-N/narration/` and mixes `recording-narrated.mp4`. `manifest.json` is
the render cache (key over text, voice and engine).

The script's `(beat x)` marks are spliced silences of exactly x seconds, not words (`speechParts`
in `scripts/demo/run-narrate.js`). No marks were added or changed for this render, and no other
delivery marks are used: per [../../../drafts/narration-directions/README.md](../../../drafts/narration-directions/README.md),
text-only stress and rate tricks were ruled out for `bm_george`, and leaning on a word waits for
the proposed in-model directions.

## Timing report (2026-10-26, first render)

```
  01 cold-open                15.8s / 25.0s window
  02 how-ai-work-goes         26.1s / 26.0s window  OVERRUN +0.1s
  03 how-ai-work-goes         33.1s / 33.0s window  OVERRUN +0.1s
  04 how-ai-work-goes         19.7s / 18.0s window  OVERRUN +1.7s
  05 how-ai-work-goes         9.3s / 8.0s window  OVERRUN +1.3s
  06 the-idea-work-items      41.1s / 35.0s window  OVERRUN +6.1s
  07 fix-one-decide-before    22.4s / 20.0s window  OVERRUN +2.4s
  08 fix-one-decide-before    21.1s / 25.0s window
  09 fix-one-decide-before    8.7s / 15.0s window
  10 fix-two-parallel-without 16.5s / 20.0s window
  11 fix-two-parallel-without 8.8s / 10.0s window
  12 fix-two-parallel-without 19.7s / 25.0s window
  13 fix-three-standards-so   31.2s / 20.0s window  OVERRUN +11.2s
  14 fix-three-standards-so   24.4s / 35.0s window
  15 fix-three-standards-so   40.5s / 15.0s window  OVERRUN +25.5s
  16 the-loop                 27.3s / 35.0s window
  17 close                    35.1s / 30.0s window  OVERRUN +5.1s
```

Read aloud, the narration totals 400.8s (about 6:41) against the script's 6:45 end. Draft 1.1's own
note expected about 7:00, so overall length is not the problem; 7 of 17 beats overrun because the
windows split the time unevenly. Overruns are reported, not trimmed; re-timing is the edit's call
(bw-zdzd.7):

- **Section 5 is the outlier.** Beat 15 (the guardrails-by-phase slide, three paragraphs) needs
  40.5s against a 15s window; beat 13 (verify log, plus the "why not a second AI" paragraph)
  needs 31.2s against 20s. Beat 14 (decision screen) leaves 10.6s spare. Net, section 5 runs
  about 26s over its 70s. The script's own cut order names both overrunning paragraphs first:
  the guardrails slide, then "why not a second AI" down to its last two sentences.
- **Section 2** (beat 06) is 6.1s over; section 3 nets out under (beats 07–09 total 52.2s against 60s).
- **Section 4** has a 3:55–4:05 gap with no Screen and so no narration; beats 10–12 leave 10s spare too.
- **Section 1** sits on its windows (each within 1.7s), as its word-count split intended.

## For the voice review (criterion 2)

The study figures are written as words in the script and voiced as such: "nineteen percent
longer… twenty percent faster" (03), "Two thirds of developers" (04), "under half to ninety-five
percent" (17). The quotes in beat 03 ("like a quarterback across three sessions", "couldn't even
remember what I had told") are read in the narrator's voice; nothing marks them as quotes aloud.
Candidates for a leaned-on word, if the read-through wants one (not attempted here, see above):
"*feels* fast" (02), "*deliberate* conversation" (07), "*proposal*" (08), "*your* attention" (15),
"*use* what you built" (16). The script's italics are dropped before voicing.
