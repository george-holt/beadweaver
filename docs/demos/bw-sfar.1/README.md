# bw-sfar.1: cursor overlay from a click log

Scripted demos click through DevTools, so their takes show no pointer. `scripts/demo/shared/cursor/overlay.js`
renders a `clicks.json` as a transparent overlay (VP9 with alpha, `overlay.webm`) and composites it over a take.

Made with:

```
node scripts/demo/shared/cursor/overlay.js --fixture scripts/demo/shared/cursor/fixture --out docs/demos/bw-sfar.1
```

The fixture take (`scripts/demo/shared/cursor/fixture/recording.mp4`) is 5 s of a still 3840x2100 screenshot of the
decision screen (`docs/demos/bw-btfj/screenshots/01-merge-review-decision-screen.png`). Its `clicks.json` holds three
clicks, with each control's rect measured off that screenshot: **Sling #1 demo-cli2** at 1.0 s, **Merge** at 2.6 s and
**Reject with reason...** at 3.8 s.

- `composited.mp4`: the take with the overlay on top. **Review this:** does the ring land on each clicked control?
- `overlay.webm`: the overlay on its own (alpha; Remotion plays it as a layer).
- `screenshots/`: stills cropped to the top-left 1000x700 starting at y=450: the Sling click (1.1 s), mid-glide toward
  Merge (2.2 s), the Merge click (2.7 s) and the Reject click (3.9 s).

What this does not show: a `clicks.json` written by `src/test/demo/clickLog.ts` during a live scenario. No scenario
calls it yet. Its consumers are bw-vzhd.24 and bw-dbjw.5/.6.
