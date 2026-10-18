/**
 * Pure config and math for the background music track. No Remotion imports here
 * so this module is testable without a render environment.
 */

export interface MusicConfig {
  /** Path under video/fixtures/ (Remotion's configured public dir; see staticFile()). */
  trackPath: string;
  /** Base volume, 0..1, before fade-out is applied. */
  volume: number;
  /** Output-timeline second where the chaos-to-calm change lands (beat sheet 0:13). */
  cuePointSec: number;
  /** Track-time second that should be playing at cuePointSec. */
  cueInTrackSec: number;
  /** Fade-out duration at the end of a composition, in seconds. */
  fadeOutDurationSec: number;
}

export const MUSIC_CONFIG: MusicConfig = {
  trackPath: 'music/theme.mp3',
  volume: 1,
  cuePointSec: 13,
  cueInTrackSec: 13,
  fadeOutDurationSec: 2,
};

export interface AudioPlacement {
  /** Frames after composition start 0 where the Audio tag's own timeline should begin. */
  sequenceFromFrames: number;
  /** Frames to trim off the start of the source track (Audio's trimBefore). */
  trimBeforeFrames: number;
}

/**
 * Where to mount the audio so that track time `cueInTrackSec` lines up with
 * output time `cuePointSec`. If the track needs more lead-in than the output
 * has elapsed, the Audio tag's start is delayed instead of trimming negative
 * track time.
 */
export const computeAudioPlacement = (
  cueInTrackSec: number,
  cuePointSec: number,
  fps: number,
): AudioPlacement => {
  const offsetSec = cueInTrackSec - cuePointSec;
  if (offsetSec >= 0) {
    return { sequenceFromFrames: 0, trimBeforeFrames: Math.round(offsetSec * fps) };
  }
  return { sequenceFromFrames: Math.round(-offsetSec * fps), trimBeforeFrames: 0 };
};

/**
 * Volume at `frame` (absolute frame within the composition), linear fade-out
 * over the last `fadeOutDurationFrames` frames of `totalDurationFrames`, down
 * to exactly 0 at the final frame (`totalDurationFrames - 1`).
 */
export const computeFadeOutVolume = (
  frame: number,
  totalDurationFrames: number,
  fadeOutDurationFrames: number,
  baseVolume = 1,
): number => {
  if (fadeOutDurationFrames <= 0) {
    return frame < totalDurationFrames ? baseVolume : 0;
  }

  const fadeStartFrame = totalDurationFrames - fadeOutDurationFrames;
  if (frame < fadeStartFrame) {
    return baseVolume;
  }

  const framesIntoFade = frame - fadeStartFrame;
  const denominator = fadeOutDurationFrames - 1;
  const fraction = denominator <= 0 ? 0 : 1 - framesIntoFade / denominator;
  return baseVolume * Math.min(1, Math.max(0, fraction));
};
