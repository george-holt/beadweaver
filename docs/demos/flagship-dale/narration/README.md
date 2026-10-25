# Narrated cut (codename Dale; protagonist George): narration, voiced before any take (bw-dbjw.7)

One clip per Screen/Narration beat of [../script.md](../script.md), voiced by Kokoro's `bm_george`
(the script's `voice:` line) with `npm run demo:narrate -- flagship-dale`. There is no take yet,
so the clips live here and nothing is mixed; once a take exists the same command renders into
`take-N/narration/` and mixes `recording-narrated.mp4`. `manifest.json` is the render cache.

The `*(beat)*` in section 3 ("He did not run it. *(beat)* He did not.") is a 1.5s held silence in
`09-the-team.wav`, not a spoken word (`speechParts` in `scripts/demo/run-narrate.js`).

## Section 2 restaged (2026-10-25, bw-vjtr)

Section 2 is now "The plan", three beats instead of four: the early Sling beat (old 05) is cut,
so the film has 11 clips. Clip 04 kept its text and was only renamed (`04-the-drafts.wav` to
`04-the-plan.wav`); 05 and 06 were re-voiced for their new lines ("Each bead had…", "And nothing
would exist until he said yes.", "He said yes…"); the section 3 and 4 clips were renumbered
(08–12 to 07–11) without re-rendering. Cache keys cover text, voice and engine, not the file name,
so `npm run demo:narrate -- flagship-dale` reported 9 cache hits and rendered 2.

```
  04 the-plan                 25.9s / 23.0s window  OVERRUN +2.9s
  05 the-plan                 18.5s / 14.0s window  OVERRUN +4.5s
  06 the-plan                 20.1s / 18.0s window  OVERRUN +2.1s
```

The reports below predate this change and number the clips as they were then.

## Directed re-render (2026-10-23, bw-fzuj)

Four spots now carry delivery marks in the script (`{rate ...: }`, `{gain ...: }`; docs/testing.md
"Demo narration"): "Nothing happened." (05), the second "He did not." (09), "but is it right." (11)
and "Of course he did." (12). The other eight clips have no marks and re-rendered (the `ENGINE`
bump) to exactly their previous lengths; the bytes differ slightly, as GPU renders do.

```
  05 the-drafts               28.9s / 10.0s window  OVERRUN +18.9s   (was 26.0s)
  09 the-team                 35.1s / 20.0s window  OVERRUN +15.1s   (was 34.3s)
  11 the-team                 34.7s / 20.0s window  OVERRUN +14.7s   (was 33.7s)
  12 ending                   49.3s / 35.0s window  OVERRUN +14.3s   (was 48.6s)
```

Beat 12 was also the one clip hit by an encoding bug: render.py read its input in Windows' ANSI code
page, so the em dash in "and—" reached Kokoro as "â€”". Fixed in the same bead; every clip
re-rendered, and only beat 12's length changed.

Before/after of each spot in isolation: [../../bw-fzuj/](../../bw-fzuj/script.md).

## Timing report (2026-10-22, first render)

```
  01 cold-open                21.1s / 20.0s window  OVERRUN +1.1s
  02 the-terminals            48.9s / 30.0s window  OVERRUN +18.9s
  03 the-terminals            24.8s / 25.0s window
  04 the-drafts               17.3s / 13.0s window  OVERRUN +4.3s
  05 the-drafts               26.0s / 10.0s window  OVERRUN +16.0s
  06 the-drafts               16.1s / 14.0s window  OVERRUN +2.1s
  07 the-drafts               18.2s / 18.0s window  OVERRUN +0.2s
  08 the-team                 20.3s / 15.0s window  OVERRUN +5.3s
  09 the-team                 34.3s / 20.0s window  OVERRUN +14.3s
  10 the-team                 26.7s / 20.0s window  OVERRUN +6.7s
  11 the-team                 33.7s / 20.0s window  OVERRUN +13.7s
  12 ending                   48.6s / 35.0s window  OVERRUN +13.6s
```

Read aloud, the narration runs about 5:36 against the script's 4:00 estimate; 11 of 12 beats
overrun. Overruns are reported, not trimmed: the script's "Voice and staging" says the comedy is
in the pauses, so the fix is the edit's call (re-time the windows, or the script's own cut order
under "Timing risk"), not the tool's.
