# Promo video

A short promo video for Beadweaver, built with [Remotion](https://www.remotion.dev/) in this
directory. It is its own package (own `video/package.json`); the root extension build,
`tsconfig.json` and CI do not touch it.

Two 30fps compositions share one ~58s "Core" sequence (`src/Core.tsx`) and differ only in their
ending: `ProductCut` (~65s, for the product) and `HiringCut` (~89s, for hiring). The beat-by-beat
timing and every line of on-screen text are read-only facts for this file; they live in
`src/timeline.ts` and `src/copy.ts` (see "Beat timings and copy" below) and are driven by the
epic's beat sheet (`bw-vzhd`'s description).

## Setup

Prerequisites: Node (tested with v22) and `ffmpeg`/`ffprobe` on `PATH` (the `-square` crop
targets and `render:gif`/`verify:renders` shell out to them directly).

From `video/`:

```
npm ci
```

Then sanity-check the install:

```
npm run typecheck
```

`npm test` (the `vitest` suite) should also be run, but one pre-existing case,
`src/copy.test.ts`'s "on-screen text stays in copy.ts" check, currently fails on a clean checkout
for a reason unrelated to footage, the event log, or rendering (tracked as `bw-fnsp`) — don't
read that one failure as a broken setup.

## Adding a shot

Each shot is a folder under `docs/demos/promo/<shot>/` at the repo root (sibling to `video/`, not
inside it), named `shot1` through `shot8` to match the beat sheet's eight shots. It is gitignored
(`docs/demos/promo/**/recording.mp4` and the whole render output directory, `out/` under
`video/` — you won't see it until the first render creates it — are in `.gitignore`), so
dropping files in never touches git.

Shots 2-5, 7 and 8 come from the capture rig (scripted scenarios at the repo root, outside `video/`) and
each carry three files:

| File | Written by | Shape |
| --- | --- | --- |
| `recording.mp4` | you provide (capture rig) | real-time H.264, 3840x2100, 30fps |
| `recording-meta.json` | you provide (capture rig) | `{ "startedAt": <ISO 8601>, "width", "height", "fps", "source" }` — see "events.json" below |
| `events.json` | you provide (capture rig export) | `[{ t, kind, beadId }, ...]` — see "events.json" below |

Shots 1 (eight-window chaos) and 6 (the real dogfood dependency graph) are recorded by hand in
OBS instead: plain `recording.mp4` at the same 3840x2100, 30fps — **no `events.json`**, since
there is no scripted run to log events from.

Every shot also gets a hand-authored `zoom.json` (see "zoom.json" below) — the rig emits no node
coordinates, so zoom rectangles are always specified by eye against the real recording, never
generated.

A shot's crop, trim and speed-up are code, not footage-folder files: `src/shots/schema.ts`'s
`ShotConfig` (`sourceWidth`/`sourceHeight`, `cropOffsetX`/`cropOffsetY`, `startOffsetSec`,
`speedRanges`) is the typed, checked-in half of a shot's setup. `src/shots/shot-sample.ts` is a
worked example, paired with the test fixtures at `video/fixtures/shot-sample/` and the synthetic
clip `video/fixtures/test-3840x2100.mp4` (regenerate it with `scripts/make-test-video.sh`, which
needs `ffmpeg`). `shot-sample` is a test fixture, not one of the six real shots — it exists so
`Footage`, `Counter` and the loaders can be exercised without real footage.

The `Footage` component (`src/components/Footage.tsx`) is what actually plays a shot: it falls
back to a "Footage missing" placeholder slate whenever `src` doesn't resolve (checked with a HEAD
request), so a missing or not-yet-dropped-in `recording.mp4` degrades gracefully instead of
breaking a render.

## events.json

Loaded and validated by `src/lib/events.ts`'s `parseEventLog`, which throws on a malformed entry
and otherwise returns the events sorted by `t`. Each event is:

```json
{ "t": 20, "kind": "running", "beadId": "bw-aqzt" }
```

- `t` — seconds since the recording started (`recording-meta.json`'s `startedAt`), >= 0.
- `kind` — one of the eight contract kinds: `dispatched`, `running`, `needs-input`, `conflict`,
  `conflict-resolved`, `verify-pass`, `verify-fail`, `merged`.
- `beadId` — the bead the event is about.

A real excerpt (`video/fixtures/shot-sample/events.json`), one bead's full lifecycle:

```json
[
  { "t": 0, "kind": "dispatched", "beadId": "bw-aqzt" },
  { "t": 20, "kind": "running", "beadId": "bw-aqzt" },
  { "t": 300, "kind": "verify-pass", "beadId": "bw-aqzt" },
  { "t": 320, "kind": "merged", "beadId": "bw-aqzt" }
]
```

`recording-meta.json` anchors `t = 0`; the capture rig
(`scripts/demo/promo/realtime-recorder.js`) writes the full capture metadata, of which only the
start time matters here:

```json
{ "startedAt": "2026-10-15T13:00:00.000Z", "width": 3840, "height": 2100, "fps": 30, "source": { "kind": "region", "x": 0, "y": 0 } }
```

(`src/lib/events.ts`'s `parseRecordingMeta` accepts either `startedAt` (the rig's field) or
`recordingStart` (for hand-made fixtures like `video/fixtures/shot-sample/recording-meta.json`),
and requires whichever is present to parse as an ISO 8601 timestamp.)

The `Counter` overlay (`src/components/Counter.tsx`, mounted only on the Shot 3 time-lapse beat)
reads an events array plus the shot's speed ranges and renders three numbers: beads merged
(`kind: "merged"` count so far), interventions (`needs-input` and `conflict` count so far — the
two kinds that mean the autonomous pipeline stopped and needed a person), and an accelerated
elapsed clock. `src/lib/timelapse.ts`'s `computeCounterState` is the pure function behind it, and
`npx remotion still src/index.ts CounterPreview out/counter-preview.png` (see "Preview") renders it
standalone over `fixtures/shot-sample/` for a quick visual check.

## zoom.json

Loaded and validated by `src/lib/footage.ts`'s `parseZoomJson`, which returns the zoom ranges
sorted by `atSec`. Each entry is hand-specified against the real `recording.mp4`, in source
pixels at the shot's native 3840x2100 (never normalized or relative):

```json
[
  { "atSec": 2, "durationSec": 2, "rect": { "x": 1200, "y": 600, "w": 1280, "h": 720 } }
]
```

- `atSec` / `durationSec` — the hold window, in source seconds (the same clock as `events.json`'s
  `t`, before any shot speed-up is applied): `transformAtSec` eases in over the 0.4s before
  `atSec` and eases back out over the 0.4s after `atSec + durationSec`.
- `rect` — `{ x, y, w, h }` in source pixels. **`w`/`h` must be exactly 16:9** (`w / h` within
  0.01 of `16 / 9`, e.g. `1280x720`, `1920x1080`) — `computeZoomTransform` throws otherwise rather
  than letterboxing a mis-shaped rect, since a wrong-aspect rect in a hand-written `zoom.json` is a
  mistake to fix at the source. The rect must also stay inside the shot's `sourceWidth` x
  `sourceHeight`.

Shot 1's zoom lands on the buried "waiting 14 minutes" question; shot 6's on the region of the
real dependency graph worth zooming into; the others as the beat sheet needs. An empty `[]` is a
shot with no zoom at all (every output frame stays at the identity transform).

## Speed-ups

A shot's `speedRanges` (`src/shots/schema.ts`'s `ShotConfig.speedRanges`, same shape as
`src/lib/timelapse.ts`'s `SpeedRange`) are piecewise constant-rate stretches of source time:

```ts
{ fromSec: 0, toSec: 60, rate: 10 }
```

`rate` source-seconds elapse per output second over `[fromSec, toSec)` of the recording. Omit
`speedRanges` (or pass `[]`) to play a shot at 1x. `src/lib/timelapse.ts`'s `pickTimelapseSpeed(durationSec, slotSec)`
picks the constant rate that fits a recording of `durationSec` into an output slot of `slotSec`
seconds (`Math.ceil(durationSec / slotSec)`): for the Shot 3 time-lapse's 8s slot
(`src/timeline.ts`'s `{ id: 'timelapse', startSec: 32, endSec: 40 }`), a shot running to
`events.json`'s last `t` of e.g. 3170s needs `pickTimelapseSpeed(3170, 8) === 397`, i.e.
`speedRanges: [{ fromSec: 0, toSec: 3170, rate: 397 }]`.

`src/shots/shot-sample.ts` is a worked example at a smaller scale: a 60s synthetic recording sped
up 10x into a 6s output (`speedRanges: [{ fromSec: 0, toSec: 60, rate: 10 }]`).

## Beat timings and copy

Every beat's timing lives in one place, `src/timeline.ts`'s `CORE_BEATS` (plus the two endings'
own beat arrays below it): a flat, ordered table of `{ id, startSec, endSec, ... }` in seconds
from the top of Core (`0:00`). Retiming a beat is one edit to its `startSec`/`endSec` there — every
duration constant (`CORE_DURATION_FRAMES`, `PRODUCT_DURATION_FRAMES`, `HIRING_DURATION_FRAMES`) is
derived from the table, not hand-maintained.

Every on-screen string lives in `src/copy.ts`, one file, keyed by beat (`copy.core.*`,
`copy.endingA.*`, `copy.endingB.*`); `timeline.ts` only ever references `copy.*.text`, never a
literal string. Changing a line of dialogue is one edit to `copy.ts`; it shows up everywhere that
beat's text is used without touching `timeline.ts` or the components.

## Music

No licence has been chosen yet, so no track is committed (`video/fixtures/music/*` is gitignored
except its own `README.md`). `src/components/Music.tsx` checks for the file with a HEAD request
and renders silently (no `<Audio>` tag, just a console warning) when it's missing, so an empty
`fixtures/music/` is a safe default, not a broken render.

To drop in the real track:

1. Save it to `video/fixtures/music/theme.mp3` (you provide the track; no licence has been chosen
   yet, so none is committed) — or point `src/lib/music.ts`'s
   `MUSIC_CONFIG.trackPath` at a different name under `video/fixtures/`, Remotion's configured
   public dir — see `Config.setPublicDir('fixtures')` in `video/remotion.config.ts`).
2. Record its licence/source in `video/fixtures/music/README.md`.
3. Set `MUSIC_CONFIG.cueInTrackSec` (`src/lib/music.ts`) to the track-time second where the calm
   section begins, so it lands on `MUSIC_CONFIG.cuePointSec` (0:13, the chaos-to-calm title card)
   in the output. `computeAudioPlacement` works out where to mount the `<Audio>` tag so that
   second lines up; `computeFadeOutVolume` fades it to exactly 0 on each ending's final frame.

Until a track is dropped in, `npm run verify:renders` (see "Render targets") will report every
`.mp4` target as missing its expected audio stream — that failure means "no music file yet", not
a broken render.

## Preview

```
npx remotion studio src/index.ts
```

opens Remotion Studio, which lists every composition in the sidebar and lets you scrub the
timeline live: `ProductCut` and `HiringCut` are the two real compositions; `Gallery` is the stills
source; `CounterPreview` and `FootagePreview` are standalone test harnesses (not part of either
cut) for checking the Counter overlay and the Footage component in isolation.

For a single frame instead of a live preview, `npx remotion still src/index.ts <composition-id> <output.png>`
renders one still — this is how `still:gallery-16x9`/`still:gallery-1x1` (see "Render targets")
and the Counter/Footage test harnesses are checked without a full render, e.g.:

```
npx remotion still src/index.ts CounterPreview out/counter-preview.png
```

`FootagePreview`'s default props point `src` at a file that doesn't exist, on purpose, to preview
the missing-footage placeholder (`src/Root.tsx`'s `FOOTAGE_PREVIEW_DEFAULT_PROPS`). To preview it
against a real file instead, don't guess a URL by hand through `--props`/Studio's Input Props
panel — Remotion resolves a static asset's actual served URL differently between Studio and a
CLI render/still (and, for a CLI render, content-hashes the filename), so a hand-typed path
reliably 404s and silently falls back to the placeholder instead of erroring. The reliable way is
to temporarily point `FOOTAGE_PREVIEW_DEFAULT_PROPS.src` in `src/Root.tsx` at
`staticFile('test-3840x2100.mp4')` (the synthetic test clip under `fixtures/`, Remotion's
configured public dir) in code, and not commit that edit, since `staticFile()` is what resolves
the right URL for whichever context (Studio or a render) it runs in. A real shot's
`docs/demos/promo/<shot>/recording.mp4` isn't under `fixtures/`, so previewing one this way isn't
possible yet — wiring a real shot into `Footage` (where `src` comes from, and whether that needs
a copy, a symlink, or a second public dir) is bw-vzhd.10's job, not decided here.

## Render targets

Every render target is an `npm run` script (run from `video/`); the `-square` crop targets read
the sibling `-1080p` file, so render that one first if running a `-square` target on its own.
Approximate times below are from a real run on placeholder footage (no real 3840x2100 source to
decode yet) on a modern dev machine — expect real footage, especially before pre-proxying (see
"Troubleshooting"), to render slower.

| Script | Output | ~Time |
| --- | --- | --- |
| `npm run render:product-1080p` | `out/product-1080p.mp4` (1920x1080) | ~45s |
| `npm run render:product-1440p` | `out/product-1440p.mp4` (2560x1440) | ~1min |
| `npm run render:product-square` | `out/product-square.mp4` (1080x1080, LinkedIn crop; needs `product-1080p.mp4`) | ~3s |
| `npm run render:hiring-1080p` | `out/hiring-1080p.mp4` (1920x1080) | ~55s |
| `npm run render:hiring-1440p` | `out/hiring-1440p.mp4` (2560x1440) | ~1.5min |
| `npm run render:hiring-square` | `out/hiring-square.mp4` (1080x1080; needs `hiring-1080p.mp4`) | ~3s |
| `npm run render:gif` | `out/timelapse.gif` (silent, 6-8s loop of the Shot 3 time-lapse) | ~20s |
| `npm run render:all` | all seven targets above, in the dependency order above; also writes `out/render-times.json` | ~4min |
| `npm run verify:renders` | no output file — asserts resolution/fps/codec/duration/audio on every target above via `ffprobe` (and the GIF's loop point and size budget); exits non-zero and says why on any mismatch | a few seconds |
| `npm run still:gallery-16x9` | `out/gallery-16x9.png` | a few seconds |
| `npm run still:gallery-1x1` | `out/gallery-1x1.png` (1080x1080) | a few seconds |

`npm run render:all` stops at the first failing target (and still writes the timings collected so
far); `npm run verify:renders` always checks every target and reports every problem it finds, not
just the first.

## Troubleshooting

**Missing footage.** A shot whose `recording.mp4` hasn't been dropped in yet (or whose path is
wrong) doesn't fail a render: `Footage` shows a "Footage missing" placeholder slate instead (see
"Adding a shot"). If a rendered shot looks like a plain colored slate with text instead of real
footage, that's this fallback, not a crash — check the file is actually at
`docs/demos/promo/<shot>/recording.mp4`.

**3840x2100 decode is slow.** The real capture-rig resolution is heavier to decode than the
1920x1080 placeholder footage the times above were measured on.

- For a render, raise `--concurrency` on the underlying `remotion render` call (edit the relevant
  `render:*` script in `package.json`) to use more parallel browser tabs/CPU cores.
- For live preview/scrubbing in Remotion Studio, decoding full-resolution 3840x2100 footage on
  every frame can make the timeline stutter. Pre-proxy the footage with `ffmpeg` to a smaller
  temporary copy for scrubbing (e.g. `ffmpeg -i recording.mp4 -vf scale=1920:-1 proxy.mp4`), point
  `FootagePreview`'s/your shot's `src` at the proxy while editing crop/zoom/timing, then switch
  back to the real file for the final render — the proxy is never what's rendered, only what's
  previewed against.
