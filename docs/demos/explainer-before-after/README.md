# The explainer, before and after (bw-pmmr)

One film, the old explainer on the left and the new one on the right, each clip the same beat on both sides.

**The film:** `.beads/bw-media/bw-pmmr/explainer-before-after.mp4` in the main checkout (61 s, 3200x970; the folder is ignored and
shared by every worktree, as the repo keeps only media its pages use). Not published anywhere (out of scope).
Rebuild it with `node scripts/demo/explainer/side-by-side.js <before.mp4> <after.mp4> <out-dir> --sound-old <as-now.mp4> --sound-new <bed.mp4>`.

## Before and after

- **Before:** `docs/demos/explainer/take-1/Explainer v2.mp4` (made 2026-11-30, 389.0 s, 1920x1080 60 fps), used unaltered.
  sha256 `e8b30e821c93ec2d2319a1acac67c475ddd5ca6fabf4441b7d39746258372a98`.
- **After:** the same recordings (take-1's `.from-bw-fjvz` set, the ones that film was made from) and the same script,
  assembled again on `main` at 20bb6734d plus the fix below: `docs/demos/explainer/take-after/film.mp4` (ignored, 357.1 s,
  `film-review.mp4` beside it). It is not a new filming: the app was not re-recorded, so only what assembly does differs.
  The narration clips on disk differ in length from those of the 2026-11-30 film, so the films drift by a few seconds a beat;
  each clip starts both sides on the same beat (beat 13 opens at 244.0 s before, 222.2 s after) and runs a few seconds.

## Clips (each built change)

| # | Clip (film time) | Beads | What to watch |
|---|---|---|---|
| 1 | 0:00 to 0:08, sling beat: Start Epic… is picked, the preview opens, the camera pushes in on its list | bw-qqtg (easing), bw-dsgg (motion blur) | The push-in departs fast and settles slowly, and is blurred while it moves; the old one is a steady smoothstep with no blur |
| 2 | 0:08 to 0:14, the opening title card | bw-mcqv | The title pops in on its first showing |
| 3 | 0:14 to 0:21, the "failures together" text slide | bw-mcqv | The slide rises into place |
| 4 | 0:21 to 1:01, sound: the old section, then the new (below) | bw-hhgk | Listen: no music, then the music bed |

## Sound (bw-hhgk)

Music cannot be shown side by side, so clip 4 plays the old section and then the new, 20 s each, from the sound trial
(`.beads/bw-media/bw-hhgk/as-now.mp4`, then `bed.mp4`: take-22, 157 s to 220 s of its film). The new side is **the trial
render, not the film**: the build bead bw-qqpq is still open, so the explainer itself has no music yet. The user liked the bed
and asked for it a little louder (bw-hhgk's review, 2026-12-12).

## Closed with nothing built in the film, so no clip

- **bw-vabd, framed window: turned down.** The user answered no on 2026-12-12: the inset scales text to 87% and the window stays
  dark, so it makes small text smaller and does not fix the flat picture ([README](../explainer/README.md), "Framed window").
- **bw-nrdr, export above 1080p: turned down.** The recommendation was to stay at 1080p: the 2x push-ins already deliver sharp
  text where narration points, and 2160p would remove those push-ins to sharpen screens that were not the problem
  ([delivery-size/README.md](../explainer/delivery-size/README.md), section 4). So there is no small-text-at-full-size clip.
- **bw-gczn, the flat picture: findings only.** It marked 32 shots and mocked three treatments; its fixes are bw-myte (crop each
  shot), bw-znuy (cut blank shots) and bw-krqn (re-lay out slides), all still open, so the film has no flat-picture clip yet
  ([findings](../explainer/picture-review/findings.md)). Treatment C (dim and ring) was not picked.
- **bw-hhgk, music: not in the film.** Only the trial exists (see Sound above); bw-qqpq builds it.

## A bug found on the way

Assembling the after film stopped at "Start Epic…": bw-qqtg's fast-start ease made the camera leave for the list frame (a 0.8 s
glide beginning 0.14 s before the click) before the click landed, so the click was out of view. Smoothstep had hidden it by
moving slowly. Fixed here by giving that frame a 0.4 s glide (`assemble.js`, the sling beat), so the camera is still while the
click lands and arrives on the same words.

## Checks

`node --test scripts/demo/explainer/assemble.test.js scripts/demo/explainer/camera.test.js scripts/demo/explainer/side-by-side.test.js`:
exit 0, 104 passed, 0 failed.
