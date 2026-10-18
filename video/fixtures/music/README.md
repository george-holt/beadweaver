# Music track drop-in

No licence has been chosen yet, so no audio file is committed here (see
`.gitignore`). `Music.tsx` renders silently with a console warning when the
file is missing, so this is a safe default — not a broken state.

To add the real track:

1. Drop the file in at `video/fixtures/music/theme.mp3` (or change
   `MUSIC_CONFIG.trackPath` in `video/src/lib/music.ts` to match a different
   name/path under `video/fixtures/`, Remotion's configured public dir —
   see `Config.setPublicDir('fixtures')` in `video/remotion.config.ts`).
2. Record the licence/source of the track in this file before committing it.
3. Set `MUSIC_CONFIG.cueInTrackSec` to the track-time second where the calm
   section begins, so it lands on `MUSIC_CONFIG.cuePointSec` (the 0:13
   chaos-to-calm title card) in the output.
