# Explainer film: should it be delivered above 1080p? (bw-nrdr)

The film is drawn from 3840-wide recordings and delivered at 1920x1080, 60 fps, libx264 crf 20
([frame.js](../../../../scripts/demo/explainer/frame.js) `OUTPUT`,
[assemble.js](../../../../scripts/demo/explainer/assemble.js) `-crf 20`). This page compares what a viewer receives
at three delivery sizes and what each costs the camera.

## 1. Where it is published, and what viewers are served

Published on **YouTube** (the user's answer to Agent's question, 2026-12-12; the repo itself never named a host).
The film is already levelled to YouTube loudness ([assemble.js:1273](../../../../scripts/demo/explainer/assemble.js)).

| Figure | Value | Source |
|---|---|---|
| Upload recommendation, SDR, 60 fps, 1080p | 12 Mbit/s | [YouTube Help: recommended upload encoding settings](https://support.google.com/youtube/answer/1722171) |
| Upload recommendation, SDR, 60 fps, 1440p | 24 Mbit/s | same |
| Upload recommendation, SDR, 60 fps, 2160p | 53 to 68 Mbit/s | same |
| Our delivered file today | 1920x1080, 60 fps, about 0.58 Mbit/s video | `ffprobe` of `take-1/Explainer v2.mp4` (bit_rate 581387) |
| Sizes YouTube serves | it re-encodes every upload into a ladder up to the uploaded size, so a 2160p upload is offered at 2160p, 1440p, 1080p and below | third-party guides, not YouTube; see caveat |
| Bitrates YouTube serves (VP9) | roughly 1080p 2.5 to 5, 1440p 6 to 13, 2160p 15 to 25 Mbit/s | third-party estimates ([Ant Media](https://antmedia.io/video-bitrate/), [vidpickr](https://vidpickr.com/blog/complete-guide-youtube-video-quality-2026)); no measurement method given |

**Caveat, stated plainly:** YouTube publishes what it *recommends uploading*, not what it *serves*. The served
bitrates above are estimates from third-party pages and disagree with each other. Measured numbers need
`yt-dlp -F <url>` on the published film, which cannot be run before it is uploaded.

## 2. Frames as a viewer receives them

Source: the 3840x1776 recording `take-1/sections457/recording.from-bw-fjvz.mp4`, 30 s from 95 s (the Now board,
dense card text). For each size: scaled from the recording (lanczos, whole screen, zoom 1), encoded as the film is
(libx264 crf 20, 60 fps), then re-encoded the way a platform would, VP9 at the third-party served estimate
(4, 9 and 18 Mbit/s targets; on this nearly static screen VP9 used 0.77, 1.10 and 1.87 Mbit/s). Frame at 10 s into the stretch,
native pixels, no resampling after.

| Delivery size | Full frame | Small-text crop (card text, same screen area) |
|---|---|---|
| 1920x888 picture (1080p film) | [received-1080-full.png](received-1080-full.png) | [received-1080-crop.png](received-1080-crop.png) (652 px wide) |
| 2560x1184 (1440p film) | [received-1440-full.png](received-1440-full.png) | [received-1440-crop.png](received-1440-crop.png) (870 px wide) |
| 3840x1776 (2160p film) | [received-2160-full.png](received-2160-full.png) | [received-2160-crop.png](received-2160-crop.png) (1306 px wide) |

At 1080p the 11 px card description ("hello.py reads --name, --lang...") is readable but soft; at 2160p it is crisp,
with clean edges on the ring icon and the status text. 1440p is in between. The gain is real on a screen that shows
the film at native size or larger; on a 1080p display every size is scaled down to the same pixels.

## 3. What each size costs the camera

`zoomCap = max(1, canvas.width / OUTPUT.width)` ([camera.js:37](../../../../scripts/demo/explainer/camera.js));
the take's canvas is 3840 wide (`canvasOf`, assemble.js:203). A framing below `minZoom` 1.15 becomes the whole screen
(camera.js `framing`).

| Film size | Zoom cap | What the camera can do |
|---|---|---|
| 1920x1080 | 3840 / 1920 = **2.0x** | full push-ins; a 2x push-in shows text at 4K sharpness |
| 2560x1440 | 3840 / 2560 = **1.5x** | push-ins shallower by a quarter |
| 3840x2160 | 3840 / 3840 = **1.0x** | no push-in at all: every framing is under 1.15 and falls back to the whole screen |

The film plan ([film-plan.from-bw-fjvz.json](../take-1/film-plan.from-bw-fjvz.json)) asks for zooms of 1.2 to 3,
with 2.7, 2.37, 1.9 and 1.76 among them. Those above 1.5 would be clamped at 1440p, and all of them at 2160p. Going to 2160p
without recording larger gives up the camera's whole job of pointing at the thing being talked about.

## 4. Recommendation (for the user to judge; criterion 4 is [review])

**Stay at 1080p.** The 2x push-in already delivers 4K-sharp text exactly where narration points at it; 2160p
removes those push-ins to buy sharpness on screens that were not the problem. If sharper whole-screen text is
wanted, 1440p keeps 1.5x push-ins and is the cheapest step; going to 2160p needs the takes recorded at 5760 wide
or more (a different bead). The re-encode did not starve this film at any size on a static screen (under 2 Mbit/s even at 2160p).

## 5. Film checks (no size change was made)

- `node --test scripts/demo/explainer/assemble.test.js scripts/demo/explainer/camera.test.js`: exit 0, 90 passed, 0 failed.
- `loudness.js` on `Explainer v2.mp4`: -14 LUFS, true peak -1.3 dBTP, within bounds.
- `gaps.js` on `Explainer v2.mp4`: exit 1, 9 gaps break their bound. This is the delivered 1080p take, unchanged by this bead, so
  it is not caused by a size change; the pacing it reports belongs to the film's own beads.
